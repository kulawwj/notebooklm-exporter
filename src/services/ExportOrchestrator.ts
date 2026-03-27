import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { BrowserContext, Locator, Page } from "playwright";

import type { AppConfig } from "../config/appConfig";
import type {
  ArtifactGroupRecord,
  ArtifactHandle,
  ArtifactRecord,
  ArtifactType,
  NotebookRecord,
  RunStatus,
  TaskStatus
} from "../domain/models";
import { NotebookPage } from "../pages/NotebookPage";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";
import { ManifestWriter } from "../state/ManifestWriter";
import { StateRepo } from "../state/StateRepo";
import type { Logger } from "../utils/logger";
import { LastActionTracker } from "../utils/lastActionTracker";
import { writeJsonReport } from "../utils/report";
import { sanitizePathSegment } from "../utils/sanitizePath";
import { nowIso, toFileTimestamp } from "../utils/time";
import { AudioExportService } from "./AudioExportService";
import { SlideExportService } from "./SlideExportService";

export interface ExportRunOptions {
  mode: "all" | "resume";
  url?: string;
  limit?: number;
}

interface NotebookRunReportEntry {
  notebookId: string;
  title: string;
  url: string;
  status: TaskStatus;
  outputDir: string | null;
  error: string | null;
  lastAction: string | null;
  screenshotPath: string | null;
  tracePath: string | null;
  artifactGroups: ArtifactGroupRecord[];
  artifacts: ArtifactRecord[];
}

interface FailureEvidence {
  screenshotPath: string | null;
  tracePath: string | null;
}

export class ExportOrchestrator {
  constructor(
    private readonly config: AppConfig,
    private readonly selectors: NotebookLmSelectors,
    private readonly logger: Logger
  ) {}

  async run(page: Page, context: BrowserContext, options: ExportRunOptions): Promise<void> {
    const repo = await StateRepo.open(this.config.paths.stateDbPath);
    const command = options.mode === "resume" ? "resume" : "export";
    const runId = await repo.startRun(command);
    const notebookReports: NotebookRunReportEntry[] = [];
    let successCount = 0;
    let runStatus: RunStatus = "running";

    try {
      const notebooks = await this.resolveTargetNotebooks(repo, options);
      if (notebooks.length === 0) {
        throw new Error("没有可导出的 notebook。请先执行 scan 或检查 resume 条件。");
      }

      const notebookPage = new NotebookPage(page, this.selectors, this.logger);
      const audioExportService = new AudioExportService(page, this.selectors, this.logger);
      const slideExportService = new SlideExportService(page, this.selectors, this.logger);
      const manifestWriter = new ManifestWriter(this.config.paths.exportRootDir);

      for (const notebook of notebooks) {
        let traceStarted = false;
        let outputDir: string | null = null;
        let tracePath: string | null = null;
        const actionTracker = new LastActionTracker();

        try {
          actionTracker.set(`标记 notebook 运行中: ${notebook.id}`);
          await repo.markNotebookExportStatus(notebook.id, "running");

          if (this.config.traceEnabled) {
            await context.tracing.start({ screenshots: true, snapshots: true });
            traceStarted = true;
          }

          actionTracker.set(`打开 notebook 页面: ${notebook.url}`);
          await notebookPage.goto(notebook.url);
          actionTracker.set(`等待 notebook 页面加载: ${notebook.id}`);
          await notebookPage.waitUntilLoaded();

          actionTracker.set(`准备输出目录: ${notebook.id}`);
          outputDir = await manifestWriter.ensureNotebookDir(notebook);

          actionTracker.set(`枚举 audio 产物: ${notebook.id}`);
          const audioArtifacts = await notebookPage.listArtifacts(notebook.id, "audio");
          actionTracker.set(`枚举 slide 产物: ${notebook.id}`);
          const slideArtifacts = await notebookPage.listArtifacts(notebook.id, "slide");
          const artifacts = [...audioArtifacts, ...slideArtifacts];

          actionTracker.set(`同步产物状态: ${notebook.id}`);
          await repo.upsertArtifacts(
            artifacts.map((artifact) => ({
              id: artifact.id,
              notebookId: artifact.notebookId,
              type: artifact.type,
              title: artifact.title,
              orderIndex: artifact.orderIndex,
              status: "pending"
            }))
          );
          await repo.pruneArtifactsForNotebookType(
            notebook.id,
            "audio",
            audioArtifacts.map((artifact) => artifact.id)
          );
          await repo.pruneArtifactsForNotebookType(
            notebook.id,
            "slide",
            slideArtifacts.map((artifact) => artifact.id)
          );
          await repo.upsertArtifactGroups([
            this.createInitialGroupState(notebook.id, "audio", audioArtifacts.length),
            this.createInitialGroupState(notebook.id, "slide", slideArtifacts.length)
          ]);

          const existingArtifacts = await repo.listArtifactsForNotebook(notebook.id);
          let hasArtifactFailures = false;
          for (const artifact of artifacts) {
            const existing = existingArtifacts.find((item) => item.id === artifact.id);
            if (existing?.status === "done" && existing.localPath && existsSync(existing.localPath)) {
              await this.logger.info("跳过已完成产物。", {
                artifactId: artifact.id,
                localPath: existing.localPath
              });
              continue;
            }

            actionTracker.set(`导出产物: ${artifact.id}`);
            const succeeded = await this.exportSingleArtifact(
              artifact,
              outputDir,
              audioExportService,
              slideExportService,
              repo,
              manifestWriter
            );
            hasArtifactFailures ||= !succeeded;
          }

          actionTracker.set(`汇总产物组状态: ${notebook.id}`);
          await this.syncArtifactGroupStatuses(repo, notebook.id);

          actionTracker.set(`写入 manifest: ${notebook.id}`);
          const refreshedArtifacts = await repo.listArtifactsForNotebook(notebook.id);
          const refreshedGroups = await repo.listArtifactGroupsForNotebook(notebook.id);
          await manifestWriter.writeManifest(notebook, outputDir, refreshedGroups, refreshedArtifacts);

          if (hasArtifactFailures) {
            throw new Error(`Notebook 存在导出失败产物：${notebook.id}`);
          }

          actionTracker.set(`标记 notebook 完成: ${notebook.id}`);
          await repo.markNotebookExportStatus(notebook.id, "done");
          tracePath = await this.stopSuccessTrace(context, notebook, traceStarted);
          successCount += 1;

          notebookReports.push(
            await this.buildNotebookRunReport(repo, notebook, "done", outputDir, null, actionTracker.get(), null, tracePath)
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await this.syncArtifactGroupStatuses(repo, notebook.id);
          await repo.markNotebookExportStatus(notebook.id, "failed", message);
          const evidence = await this.captureFailureEvidence(
            page,
            context,
            notebook,
            error,
            traceStarted,
            actionTracker.get()
          );
          notebookReports.push(
            await this.buildNotebookRunReport(
              repo,
              notebook,
              "failed",
              outputDir,
              message,
              actionTracker.get(),
              evidence.screenshotPath,
              evidence.tracePath
            )
          );
        }
      }

      runStatus = this.resolveRunStatus(notebooks.length, successCount);
      await repo.finishRun(runId, runStatus);

      const reportPath = await writeJsonReport(this.config.paths.reportsDir, `${command}-run`, {
        runId,
        command,
        status: runStatus,
        generatedAt: nowIso(),
        totals: this.summarizeNotebookReports(notebookReports),
        notebooks: notebookReports
      });
      await this.logger.info("导出批次报告已写入。", { runId, reportPath, status: runStatus });
    } catch (error) {
      runStatus = successCount > 0 ? "partial" : "failed";
      await repo.finishRun(runId, runStatus, error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      await repo.close();
    }
  }

  private async resolveTargetNotebooks(repo: StateRepo, options: ExportRunOptions): Promise<NotebookRecord[]> {
    if (options.url) {
      const notebook = await repo.getNotebookByUrl(options.url);
      if (!notebook) {
        throw new Error(`状态库中未找到指定 notebook：${options.url}`);
      }
      return [notebook];
    }

    const notebooks = await repo.listNotebooks(options.mode === "resume" ? "resume" : "all");
    return notebooks.slice(0, options.limit ?? notebooks.length);
  }

  private createInitialGroupState(notebookId: string, type: ArtifactType, itemCount: number): {
    notebookId: string;
    type: ArtifactType;
    status: TaskStatus;
    itemCount: number;
    reason: string | null;
  } {
    if (itemCount === 0) {
      return {
        notebookId,
        type,
        status: "skipped",
        itemCount,
        reason: "no_artifacts"
      };
    }

    return {
      notebookId,
      type,
      status: "pending",
      itemCount,
      reason: null
    };
  }

  private async syncArtifactGroupStatuses(repo: StateRepo, notebookId: string): Promise<void> {
    const artifacts = await repo.listArtifactsForNotebook(notebookId);
    const groups = await repo.listArtifactGroupsForNotebook(notebookId);
    if (groups.length === 0) {
      return;
    }

    await repo.upsertArtifactGroups(
      groups.map((group) => {
        const sameTypeArtifacts = artifacts.filter((artifact) => artifact.type === group.type);
        if (sameTypeArtifacts.length === 0) {
          return {
            notebookId,
            type: group.type,
            status: "skipped" as TaskStatus,
            itemCount: 0,
            reason: "no_artifacts"
          };
        }

        const statuses = sameTypeArtifacts.map((artifact) => artifact.status);
        let status: TaskStatus = "pending";
        if (statuses.some((value) => value === "failed")) {
          status = "failed";
        } else if (statuses.every((value) => value === "done" || value === "skipped")) {
          status = "done";
        } else if (statuses.some((value) => value === "running")) {
          status = "running";
        }

        return {
          notebookId,
          type: group.type,
          status,
          itemCount: sameTypeArtifacts.length,
          reason: null
        };
      })
    );
  }

  private resolveRunStatus(total: number, successCount: number): RunStatus {
    if (successCount === total) {
      return "done";
    }

    if (successCount > 0) {
      return "partial";
    }

    return "failed";
  }

  private summarizeNotebookReports(reports: NotebookRunReportEntry[]): {
    notebookCount: number;
    completedNotebookCount: number;
    failedNotebookCount: number;
    artifactGroupCounts: Record<string, number>;
    artifactStatusCounts: Record<string, number>;
  } {
    const artifactGroupCounts: Record<string, number> = {};
    const artifactStatusCounts: Record<string, number> = {};

    for (const report of reports) {
      for (const group of report.artifactGroups) {
        const key = `${group.type}:${group.status}`;
        artifactGroupCounts[key] = (artifactGroupCounts[key] ?? 0) + 1;
      }
      for (const artifact of report.artifacts) {
        artifactStatusCounts[artifact.status] = (artifactStatusCounts[artifact.status] ?? 0) + 1;
      }
    }

    return {
      notebookCount: reports.length,
      completedNotebookCount: reports.filter((report) => report.status === "done").length,
      failedNotebookCount: reports.filter((report) => report.status === "failed").length,
      artifactGroupCounts,
      artifactStatusCounts
    };
  }

  private async buildNotebookRunReport(
    repo: StateRepo,
    notebook: NotebookRecord,
    status: TaskStatus,
    outputDir: string | null,
    error: string | null,
    lastAction: string | null,
    screenshotPath: string | null,
    tracePath: string | null
  ): Promise<NotebookRunReportEntry> {
    return {
      notebookId: notebook.id,
      title: notebook.title,
      url: notebook.url,
      status,
      outputDir,
      error,
      lastAction,
      screenshotPath,
      tracePath,
      artifactGroups: await repo.listArtifactGroupsForNotebook(notebook.id),
      artifacts: await repo.listArtifactsForNotebook(notebook.id)
    };
  }

  private async stopSuccessTrace(
    context: BrowserContext,
    notebook: NotebookRecord,
    traceStarted: boolean
  ): Promise<string | null> {
    if (!traceStarted) {
      return null;
    }

    if (!this.config.keepSuccessTraces) {
      await context.tracing.stop();
      return null;
    }

    await mkdir(this.config.paths.tracesDir, { recursive: true });
    const tracePath = path.join(
      this.config.paths.tracesDir,
      `${sanitizePathSegment(notebook.title)}__${toFileTimestamp()}__success.zip`
    );
    await context.tracing.stop({ path: tracePath });
    return tracePath;
  }

  private async exportSingleArtifact(
    artifact: ArtifactHandle & { locator: Locator },
    outputDir: string,
    audioExportService: AudioExportService,
    slideExportService: SlideExportService,
    repo: StateRepo,
    manifestWriter: ManifestWriter
  ): Promise<boolean> {
    try {
      const result =
        artifact.type === "audio"
          ? await audioExportService.exportArtifact(artifact, (suggestedFilename) =>
              manifestWriter.buildArtifactPath(
                outputDir,
                "audio",
                artifact.orderIndex,
                artifact.title,
                suggestedFilename
              )
            )
          : await slideExportService.exportArtifact(artifact, (suggestedFilename) =>
              manifestWriter.buildArtifactPath(
                outputDir,
                "slide",
                artifact.orderIndex,
                artifact.title,
                suggestedFilename
              )
            );

      await repo.updateArtifactResult(artifact.id, "done", result.savedPath, null, result.suggestedFilename);
      await this.logger.info("导出成功。", {
        artifactId: artifact.id,
        savedPath: result.savedPath
      });
      return true;
    } catch (error) {
      await repo.updateArtifactResult(
        artifact.id,
        "failed",
        null,
        error instanceof Error ? error.message : String(error)
      );
      await this.logger.error("导出失败。", {
        artifactId: artifact.id,
        error: error instanceof Error ? error.message : String(error)
      });
      return false;
    }
  }

  private async captureFailureEvidence(
    page: Page,
    context: BrowserContext,
    notebook: NotebookRecord,
    error: unknown,
    traceStarted: boolean,
    lastAction: string
  ): Promise<FailureEvidence> {
    const timestamp = toFileTimestamp();
    const baseName = `${sanitizePathSegment(notebook.title)}__${timestamp}`;
    await mkdir(this.config.paths.screenshotsDir, { recursive: true });
    await mkdir(this.config.paths.tracesDir, { recursive: true });

    let screenshotPath: string | null = null;
    let tracePath: string | null = null;

    try {
      screenshotPath = path.join(this.config.paths.screenshotsDir, `${baseName}.png`);
      await page.screenshot({ path: screenshotPath, fullPage: true });
    } catch {
      screenshotPath = null;
    }

    if (traceStarted) {
      tracePath = path.join(this.config.paths.tracesDir, `${baseName}.zip`);
      await context.tracing.stop({ path: tracePath });
    }

    await this.logger.error("Notebook 处理失败。", {
      notebookId: notebook.id,
      notebookUrl: notebook.url,
      screenshotPath,
      tracePath,
      lastAction,
      error: error instanceof Error ? error.message : String(error)
    });

    return {
      screenshotPath,
      tracePath
    };
  }
}
