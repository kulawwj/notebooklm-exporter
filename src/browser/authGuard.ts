import type { Page } from "playwright";

import type { Logger } from "../utils/logger";
import { findFirstMatching } from "../selectors/loadSelectors";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";

export async function isSignedIn(page: Page, selectors: NotebookLmSelectors): Promise<boolean> {
  const signedOut = await findFirstMatching(page, selectors.auth.signedOutIndicators);
  if (signedOut) {
    return false;
  }

  return (await findFirstMatching(page, selectors.auth.signedInIndicators)) !== null;
}

export async function waitForManualLogin(
  page: Page,
  selectors: NotebookLmSelectors,
  logger: Logger,
  timeoutMs: number
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isSignedIn(page, selectors)) {
      await logger.info("检测到已登录状态。");
      return;
    }

    await logger.info("等待用户手动完成 Google 登录。");
    await page.waitForTimeout(2_000);
  }

  throw new Error(`登录等待超时（${timeoutMs}ms）。`);
}
