import { writeFile } from "node:fs/promises";

import type { AppConfig } from "../config/appConfig";
import { HomePage } from "../pages/HomePage";
import type { NotebookScanResult } from "../domain/models";
import { StateRepo } from "../state/StateRepo";
import type { Logger } from "../utils/logger";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";
import { buildNotebookCsv } from "./scanOutputs";
import type { Page } from "playwright";

export class ScanService {
  constructor(
    private readonly config: AppConfig,
    private readonly selectors: NotebookLmSelectors,
    private readonly logger: Logger
  ) {}

  async run(page: Page): Promise<NotebookScanResult[]> {
    const homePage = new HomePage(page, this.selectors, this.logger, this.config.baseUrl);
    await homePage.goto();
    const homeDiagnostics = await homePage.waitUntilLoaded();

    const repo = await StateRepo.open(this.config.paths.stateDbPath);
    const runId = await repo.startRun("scan");
    try {
      const notebooks = await homePage.scanAllNotebookCards();
      await repo.upsertNotebooks(notebooks);
      const jsonPayload = JSON.stringify(notebooks, null, 2);
      const csvPayload = buildNotebookCsv(notebooks);
      await Promise.all([
        writeFile(this.config.paths.scanResultsPath, jsonPayload, "utf8"),
        writeFile(this.config.paths.notebooksJsonPath, jsonPayload, "utf8"),
        writeFile(this.config.paths.notebooksCsvPath, csvPayload, "utf8")
      ]);
      await this.logger.info("scan 诊断摘要。", {
        homeState: homeDiagnostics.state,
        recommendedScanStrategy: homeDiagnostics.recommendedScanStrategy,
        notebookLinkCount: homeDiagnostics.notebookLinkCount,
        notebookCardCount: homeDiagnostics.notebookCardCount
      });
      await repo.finishRun(runId, "done");
      return notebooks;
    } catch (error) {
      await repo.finishRun(runId, "failed", error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      await repo.close();
    }
  }
}
