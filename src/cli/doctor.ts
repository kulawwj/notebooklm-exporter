import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { BrowserContext, Page } from "playwright";

import { launchBrowserSession } from "../browser/launchContext";
import type { CliCommonOptions } from "../config/appConfig";
import type { NotebookScanResult } from "../domain/models";
import { HomePage } from "../pages/HomePage";
import { NotebookPage } from "../pages/NotebookPage";
import { StateRepo } from "../state/StateRepo";
import { sanitizePathSegment } from "../utils/sanitizePath";
import { writeJsonReport } from "../utils/report";
import { nowIso, toFileTimestamp } from "../utils/time";
import { createCommandRuntime } from "./runtime";
import { loadNotebookSeeds, resolveDoctorTargets } from "./doctorSupport";

export interface DoctorCliOptions extends CliCommonOptions {
  url?: string;
  limit?: number;
}

interface DoctorNotebookReport {
  id: string | null;
  title: string | null;
  url: string;
  source: string;
  diagnostics: Awaited<ReturnType<NotebookPage["inspectStudioDiagnostics"]>> | null;
  error: string | null;
  screenshotPath: string | null;
}

async function captureDoctorScreenshot(page: Page, screenshotsDir: string, label: string): Promise<string | null> {
  await mkdir(screenshotsDir, { recursive: true });
  const screenshotPath = path.join(screenshotsDir, `${sanitizePathSegment(label)}__${toFileTimestamp()}.png`);

  try {
    await page.screenshot({ path: screenshotPath, fullPage: true });
    return screenshotPath;
  } catch {
    return null;
  }
}

async function stopDoctorTrace(
  context: BrowserContext,
  tracesDir: string,
  traceStarted: boolean,
  keepTrace: boolean
): Promise<string | null> {
  if (!traceStarted) {
    return null;
  }

  if (!keepTrace) {
    await context.tracing.stop();
    return null;
  }

  await mkdir(tracesDir, { recursive: true });
  const tracePath = path.join(tracesDir, `doctor__${toFileTimestamp()}.zip`);
  await context.tracing.stop({ path: tracePath });
  return tracePath;
}

export async function runDoctorCommand(options: DoctorCliOptions): Promise<void> {
  const runtime = await createCommandRuntime("doctor", options);
  const session = await launchBrowserSession(runtime.config);
  const repo = await StateRepo.open(runtime.config.paths.stateDbPath);
  let traceStarted = false;
  let traceStopped = false;

  try {
    if (runtime.config.traceEnabled) {
      await session.context.tracing.start({ screenshots: true, snapshots: true });
      traceStarted = true;
    }

    const homePage = new HomePage(session.page, runtime.selectors, runtime.logger, runtime.config.baseUrl);
    let homeWaitError: string | null = null;
    let homeScreenshotPath: string | null = null;

    await homePage.goto();
    try {
      await homePage.waitUntilLoaded();
    } catch (error) {
      homeWaitError = error instanceof Error ? error.message : String(error);
      homeScreenshotPath = await captureDoctorScreenshot(session.page, runtime.config.paths.screenshotsDir, "doctor-home");
      await runtime.logger.warn("doctor 首页状态检查未完全通过，将继续输出结构化诊断报告。", {
        error: homeWaitError,
        screenshotPath: homeScreenshotPath
      });
    }

    const homeDiagnostics = await homePage.inspectDiagnostics();
    const repoNotebooks = await repo.listNotebooks("all");
    let notebookSeeds: NotebookScanResult[] = [];
    try {
      notebookSeeds = await loadNotebookSeeds(runtime.config.paths.notebooksJsonPath);
    } catch (error) {
      await runtime.logger.warn("doctor 读取 notebooks.json 失败，将只使用 state DB 中的 notebook。", {
        path: runtime.config.paths.notebooksJsonPath,
        error: error instanceof Error ? error.message : String(error)
      });
    }

    const resolution = resolveDoctorTargets({
      explicitUrl: options.url,
      repoNotebooks,
      notebookSeeds,
      limit: options.limit
    });

    const notebookReports: DoctorNotebookReport[] = [];

    if (resolution.targets.length > 0 && homeDiagnostics.state !== "signed_out") {
      const notebookPage = new NotebookPage(session.page, runtime.selectors, runtime.logger);

      for (const target of resolution.targets) {
        let notebookDiagnostics: Awaited<ReturnType<NotebookPage["inspectStudioDiagnostics"]>> | null = null;
        let notebookError: string | null = null;
        let screenshotPath: string | null = null;

        try {
          await notebookPage.goto(target.url);
          await notebookPage.waitUntilLoaded();
          notebookDiagnostics = await notebookPage.inspectStudioDiagnostics();
        } catch (error) {
          notebookError = error instanceof Error ? error.message : String(error);
          screenshotPath = await captureDoctorScreenshot(
            session.page,
            runtime.config.paths.screenshotsDir,
            `doctor-${target.title ?? target.id ?? "notebook"}`
          );
          await runtime.logger.warn("doctor notebook 检查失败，已保留诊断证据。", {
            notebookUrl: target.url,
            error: notebookError,
            screenshotPath
          });
        }

        notebookReports.push({
          id: target.id,
          title: target.title,
          url: target.url,
          source: target.source,
          diagnostics: notebookDiagnostics,
          error: notebookError,
          screenshotPath
        });
      }
    }

    const tracePath = await stopDoctorTrace(
      session.context,
      runtime.config.paths.tracesDir,
      traceStarted,
      Boolean(homeWaitError || notebookReports.some((report) => report.error) || runtime.config.keepSuccessTraces)
    );
    traceStopped = true;

    const reportPath = await writeJsonReport(runtime.config.paths.reportsDir, "doctor", {
      generatedAt: nowIso(),
      targetSource: resolution.source,
      tracePath,
      home: {
        ...homeDiagnostics,
        waitError: homeWaitError,
        screenshotPath: homeScreenshotPath
      },
      notebook: notebookReports[0] ?? null,
      notebooks: notebookReports
    });

    await runtime.logger.info("doctor 检查完成。", {
      homeState: homeDiagnostics.state,
      recommendedScanStrategy: homeDiagnostics.recommendedScanStrategy,
      notebookCount: notebookReports.length,
      targetSource: resolution.source,
      firstNotebookUrl: notebookReports[0]?.url ?? null,
      firstStudioFound: notebookReports[0]?.diagnostics?.studioFound ?? null,
      tracePath,
      reportPath
    });

    if (resolution.targets.length === 0) {
      await runtime.logger.warn("doctor 未找到可用 notebook；当前报告仅包含首页与登录态诊断。");
    }
  } catch (error) {
    if (!traceStopped) {
      await stopDoctorTrace(session.context, runtime.config.paths.tracesDir, traceStarted, true).catch(() => null);
      traceStopped = true;
    }
    throw error;
  } finally {
    if (!traceStopped) {
      await stopDoctorTrace(session.context, runtime.config.paths.tracesDir, traceStarted, false).catch(() => null);
    }
    await repo.close();
    await session.context.close();
  }
}
