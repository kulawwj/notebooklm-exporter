import { launchBrowserSession } from "../browser/launchContext";
import type { CliCommonOptions } from "../config/appConfig";
import { ScanService } from "../services/ScanService";
import { createCommandRuntime } from "./runtime";

export async function runScanCommand(options: CliCommonOptions): Promise<void> {
  const runtime = await createCommandRuntime("scan", options);
  const session = await launchBrowserSession(runtime.config);
  const scanService = new ScanService(runtime.config, runtime.selectors, runtime.logger);

  try {
    const notebooks = await scanService.run(session.page);
    await runtime.logger.info("scan 命令完成。", {
      count: notebooks.length,
      scanResults: runtime.config.paths.scanResultsPath,
      notebooksJson: runtime.config.paths.notebooksJsonPath,
      notebooksCsv: runtime.config.paths.notebooksCsvPath
    });
  } finally {
    await session.context.close();
  }
}
