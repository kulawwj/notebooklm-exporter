import { waitForManualLogin } from "../browser/authGuard";
import { launchBrowserSession } from "../browser/launchContext";
import type { CliCommonOptions } from "../config/appConfig";
import { createCommandRuntime } from "./runtime";

export async function runLoginCommand(options: CliCommonOptions): Promise<void> {
  const runtime = await createCommandRuntime("login", options);
  const session = await launchBrowserSession(runtime.config);

  try {
    await session.page.goto(runtime.config.baseUrl, { waitUntil: "domcontentloaded" });
    await waitForManualLogin(session.page, runtime.selectors, runtime.logger, 10 * 60 * 1_000);
    await runtime.logger.info("登录流程完成，profile 已保留。", {
      profileDir: runtime.config.paths.profileDir
    });
  } finally {
    await session.context.close();
  }
}
