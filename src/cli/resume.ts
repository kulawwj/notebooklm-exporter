import { launchBrowserSession } from "../browser/launchContext";
import type { CliCommonOptions } from "../config/appConfig";
import { ExportOrchestrator } from "../services/ExportOrchestrator";
import { createCommandRuntime } from "./runtime";

export interface ResumeCliOptions extends CliCommonOptions {
  url?: string;
  limit?: number;
}

export async function runResumeCommand(options: ResumeCliOptions): Promise<void> {
  const runtime = await createCommandRuntime("resume", options);
  const session = await launchBrowserSession(runtime.config);
  const orchestrator = new ExportOrchestrator(runtime.config, runtime.selectors, runtime.logger);

  try {
    await orchestrator.run(session.page, session.context, {
      mode: "resume",
      url: options.url,
      limit: options.limit
    });
  } finally {
    await session.context.close();
  }
}
