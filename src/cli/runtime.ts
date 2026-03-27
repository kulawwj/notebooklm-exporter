import path from "node:path";

import type { AppConfig, CliCommonOptions } from "../config/appConfig";
import { resolveAppConfig } from "../config/appConfig";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";
import { loadSelectors } from "../selectors/loadSelectors";
import { createLogger, type Logger } from "../utils/logger";
import { toFileTimestamp } from "../utils/time";

export interface CommandRuntime {
  config: AppConfig;
  selectors: NotebookLmSelectors;
  logger: Logger;
}

export async function createCommandRuntime(commandName: string, options: CliCommonOptions = {}): Promise<CommandRuntime> {
  const config = await resolveAppConfig(options);
  const selectors = await loadSelectors(config.selectorFilePath);
  const logger = await createLogger(path.join(config.paths.logsDir, `${commandName}-${toFileTimestamp()}.log`));
  return { config, selectors, logger };
}
