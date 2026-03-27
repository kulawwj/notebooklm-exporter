import type { BrowserContext, Page } from "playwright";
import { chromium } from "playwright";

import type { AppConfig } from "../config/appConfig";

const CHROME_STEALTH_ARGS = ["--disable-blink-features=AutomationControlled"];

export interface BrowserSession {
  context: BrowserContext;
  page: Page;
}

export async function launchBrowserSession(config: AppConfig): Promise<BrowserSession> {
  const context = await chromium.launchPersistentContext(config.paths.profileDir, {
    acceptDownloads: true,
    channel: config.browserChannel,
    downloadsPath: config.paths.tempDownloadsDir,
    headless: config.headless,
    ignoreDefaultArgs: ["--enable-automation"],
    args: CHROME_STEALTH_ARGS,
    viewport: {
      width: 1440,
      height: 960
    }
  });

  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", {
      configurable: true,
      get: () => undefined
    });

    Object.defineProperty(navigator, "languages", {
      configurable: true,
      get: () => ["zh-CN", "zh", "en-US", "en"]
    });

    Object.defineProperty(navigator, "plugins", {
      configurable: true,
      get: () => [{ name: "Chrome PDF Plugin" }, { name: "Chrome PDF Viewer" }, { name: "Native Client" }]
    });

    const windowWithChrome = window as Window & { chrome?: { runtime?: object } };
    windowWithChrome.chrome ??= { runtime: {} };
  });

  context.setDefaultTimeout(config.timeoutMs);
  const page = context.pages()[0] ?? (await context.newPage());
  return { context, page };
}
