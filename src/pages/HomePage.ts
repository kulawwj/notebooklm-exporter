import type { Page } from "playwright";

import type { NotebookScanResult } from "../domain/models";
import type { Logger } from "../utils/logger";
import { shortHash } from "../utils/hash";
import { withRetry } from "../utils/retry";
import {
  collectSelectorMatchCounts,
  findFirstMatching,
  pickCollectionLocator,
  waitForAnyMatching,
  type SelectorMatchCount
} from "../selectors/loadSelectors";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";

function normalizeNotebookUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  url.search = "";
  url.hash = "";
  return url.toString();
}

export type HomePageState = "ready" | "empty" | "signed_out" | "unknown";
export type HomeScanStrategy = "links" | "navigation" | "empty";

export interface HomeDiagnostics {
  state: HomePageState;
  recommendedScanStrategy: HomeScanStrategy;
  url: string;
  pageTitle: string;
  signedOutDetected: boolean;
  signedInDetected: boolean;
  readyDetected: boolean;
  notebookLinkCount: number;
  notebookCardCount: number;
  notebookCardButtonCount: number;
  notebookCardTitleCount: number;
  bodyTextSample: string | null;
  selectors: {
    signedOutIndicators: SelectorMatchCount[];
    signedInIndicators: SelectorMatchCount[];
    ready: SelectorMatchCount[];
    notebookLinks: SelectorMatchCount[];
    notebookCards: SelectorMatchCount[];
    notebookCardButton: SelectorMatchCount[];
    notebookCardTitle: SelectorMatchCount[];
  };
}

export function shouldUseDirectLinkScan(notebookCardCount: number, linkedNotebookCount: number): boolean {
  if (linkedNotebookCount === 0) {
    return false;
  }

  if (notebookCardCount === 0) {
    return true;
  }

  return linkedNotebookCount >= notebookCardCount;
}

export class HomePage {
  constructor(
    private readonly page: Page,
    private readonly selectors: NotebookLmSelectors,
    private readonly logger: Logger,
    private readonly baseUrl: string
  ) {}

  async goto(): Promise<void> {
    await this.page.goto(this.baseUrl, { waitUntil: "domcontentloaded" });
  }

  async waitUntilLoaded(timeoutMs = 15_000): Promise<HomeDiagnostics> {
    await this.page.waitForLoadState("domcontentloaded");

    const deadline = Date.now() + timeoutMs;
    let lastDiagnostics = await this.inspectDiagnostics();

    while (Date.now() < deadline) {
      lastDiagnostics = await this.inspectDiagnostics();
      if (lastDiagnostics.state === "signed_out") {
        throw new Error("当前浏览器 profile 未登录 NotebookLM。请先运行 login。");
      }
      if (lastDiagnostics.state !== "unknown") {
        return lastDiagnostics;
      }

      await this.page.waitForTimeout(250);
    }

    throw new Error(
      `未识别出 NotebookLM 首页状态：${JSON.stringify({
        url: lastDiagnostics.url,
        readyDetected: lastDiagnostics.readyDetected,
        signedInDetected: lastDiagnostics.signedInDetected,
        signedOutDetected: lastDiagnostics.signedOutDetected,
        notebookLinkCount: lastDiagnostics.notebookLinkCount,
        notebookCardCount: lastDiagnostics.notebookCardCount
      })}`
    );
  }

  async scanAllNotebookCards(): Promise<NotebookScanResult[]> {
    const diagnostics = await this.inspectDiagnostics();
    if (diagnostics.state === "empty") {
      await this.logger.info("NotebookLM 首页已就绪，但当前账号下没有可扫描的 notebook。", {
        url: diagnostics.url
      });
      return [];
    }

    await this.expandNotebookGrid();

    const notebookCardCount = await this.countNotebookCards();

    const linkedNotebooks = await this.scanNotebookCardsFromLinks();
    if (shouldUseDirectLinkScan(notebookCardCount, linkedNotebooks.length)) {
      await this.logger.info("通过链接完成 notebook 扫描。", { notebookCount: linkedNotebooks.length });
      return linkedNotebooks;
    }

    if (linkedNotebooks.length > 0 && notebookCardCount > linkedNotebooks.length) {
      await this.logger.warn("链接扫描结果少于 notebook 卡片数，回退到逐卡片导航扫描。", {
        linkedNotebookCount: linkedNotebooks.length,
        notebookCardCount
      });
    }

    const clickedNotebooks = await this.scanNotebookCardsByNavigation();
    await this.logger.info("通过逐卡片导航完成 notebook 扫描。", { notebookCount: clickedNotebooks.length });
    return clickedNotebooks;
  }

  async inspectDiagnostics(): Promise<HomeDiagnostics> {
    await this.page.waitForLoadState("domcontentloaded");

    const [signedOutIndicators, signedInIndicators, ready, notebookLinks, notebookCards, notebookCardButton, notebookCardTitle] =
      await Promise.all([
        collectSelectorMatchCounts(this.page, this.selectors.auth.signedOutIndicators),
        collectSelectorMatchCounts(this.page, this.selectors.auth.signedInIndicators),
        collectSelectorMatchCounts(this.page, this.selectors.home.ready),
        collectSelectorMatchCounts(this.page, this.selectors.home.notebookLinks),
        collectSelectorMatchCounts(this.page, this.selectors.home.notebookCards),
        collectSelectorMatchCounts(this.page, this.selectors.home.notebookCardButton),
        collectSelectorMatchCounts(this.page, this.selectors.home.notebookCardTitle)
      ]);

    const signedOutDetected = signedOutIndicators.some((item) => item.count > 0);
    const signedInDetected = signedInIndicators.some((item) => item.count > 0);
    const readyDetected = ready.some((item) => item.count > 0);
    const notebookLinkCount = Math.max(0, ...notebookLinks.map((item) => item.count));
    const notebookCardCount = Math.max(0, ...notebookCards.map((item) => item.count));
    const notebookCardButtonCount = Math.max(0, ...notebookCardButton.map((item) => item.count));
    const notebookCardTitleCount = Math.max(0, ...notebookCardTitle.map((item) => item.count));
    const state = this.classifyState({
      signedOutDetected,
      signedInDetected,
      readyDetected,
      notebookLinkCount,
      notebookCardCount
    });

    return {
      state,
      recommendedScanStrategy:
        state === "empty"
          ? "empty"
          : shouldUseDirectLinkScan(notebookCardCount, notebookLinkCount)
            ? "links"
            : "navigation",
      url: this.page.url(),
      pageTitle: await this.page.title(),
      signedOutDetected,
      signedInDetected,
      readyDetected,
      notebookLinkCount,
      notebookCardCount,
      notebookCardButtonCount,
      notebookCardTitleCount,
      bodyTextSample: await this.readBodyTextSample(),
      selectors: {
        signedOutIndicators,
        signedInIndicators,
        ready,
        notebookLinks,
        notebookCards,
        notebookCardButton,
        notebookCardTitle
      }
    };
  }

  private async scanNotebookCardsFromLinks(): Promise<NotebookScanResult[]> {
    const linkCount = await this.countNotebookLinks();
    if (linkCount === 0) {
      return [];
    }

    const locator = await pickCollectionLocator(this.page, this.selectors.home.notebookLinks);
    const rawItems = await locator.evaluateAll((elements) => {
      return elements
        .map((element) => {
          if (!(element instanceof HTMLAnchorElement)) {
            return null;
          }

          const title =
            element.getAttribute("aria-label")?.trim() ||
            element.getAttribute("title")?.trim() ||
            element.textContent?.trim() ||
            "Untitled Notebook";

          return {
            title,
            url: element.href
          };
        })
        .filter(Boolean);
    });

    const items = rawItems.filter((value): value is { title: string; url: string } => Boolean(value));
    const uniqueNotebooks = new Map<string, NotebookScanResult>();

    for (const item of items) {
      if (!item.url.includes("/notebook/")) {
        continue;
      }

      const normalizedUrl = normalizeNotebookUrl(item.url);
      uniqueNotebooks.set(normalizedUrl, {
        id: shortHash(normalizedUrl, 12),
        title: item.title,
        url: normalizedUrl
      });
    }

    return Array.from(uniqueNotebooks.values());
  }

  private classifyState(input: {
    signedOutDetected: boolean;
    signedInDetected: boolean;
    readyDetected: boolean;
    notebookLinkCount: number;
    notebookCardCount: number;
  }): HomePageState {
    if (input.signedOutDetected) {
      return "signed_out";
    }

    if (input.readyDetected || input.signedInDetected || input.notebookLinkCount > 0 || input.notebookCardCount > 0) {
      if (input.notebookLinkCount === 0 && input.notebookCardCount === 0) {
        return "empty";
      }

      return "ready";
    }

    return "unknown";
  }

  private async scanNotebookCardsByNavigation(): Promise<NotebookScanResult[]> {
    const totalCards = await this.countNotebookCards();
    const uniqueNotebooks = new Map<string, NotebookScanResult>();

    for (let index = 0; index < totalCards; index += 1) {
      if (index > 0) {
        await this.returnToHome();
        await this.expandNotebookGrid();
      }

      const card = await this.getNotebookCard(index);
      const title = await this.readNotebookCardTitle(card);
      const url = await this.openNotebookCardAndCaptureUrl(card, index);
      uniqueNotebooks.set(url, {
        id: shortHash(url, 12),
        title,
        url
      });
    }

    return Array.from(uniqueNotebooks.values());
  }

  private async expandNotebookGrid(): Promise<void> {
    let stableIterations = 0;
    let previousCount = 0;

    while (stableIterations < 3) {
      const currentCount = await this.countNotebookCards();
      if (currentCount === previousCount) {
        stableIterations += 1;
      } else {
        stableIterations = 0;
        previousCount = currentCount;
      }

      await this.page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      await this.page.waitForTimeout(1_000);
    }
  }

  private async countNotebookLinks(): Promise<number> {
    const locator = await pickCollectionLocator(this.page, this.selectors.home.notebookLinks);
    return locator.count();
  }

  private async countNotebookCards(): Promise<number> {
    const locator = await pickCollectionLocator(this.page, this.selectors.home.notebookCards);
    return locator.count();
  }

  private async getNotebookCard(index: number) {
    const cards = await pickCollectionLocator(this.page, this.selectors.home.notebookCards);
    const card = cards.nth(index);
    await card.scrollIntoViewIfNeeded();
    return card;
  }

  private async readNotebookCardTitle(card: Awaited<ReturnType<HomePage["getNotebookCard"]>>): Promise<string> {
    const titleLocator = await findFirstMatching(card, this.selectors.home.notebookCardTitle);
    const title = (await titleLocator?.textContent())?.trim();
    if (title) {
      return title;
    }

    const fallback = (await card.textContent())?.trim();
    if (fallback) {
      return fallback.slice(0, 80).replace(/\s+/g, " ");
    }

    return "Untitled Notebook";
  }

  private async openNotebookCardAndCaptureUrl(
    card: Awaited<ReturnType<HomePage["getNotebookCard"]>>,
    index: number
  ): Promise<string> {
    const button = (await findFirstMatching(card, this.selectors.home.notebookCardButton)) ?? card;
    const startUrl = normalizeNotebookUrl(this.page.url());

    await withRetry(
      async () => {
        await button.scrollIntoViewIfNeeded();
        await Promise.all([
          this.page.waitForURL(
            (url) => {
              const current = normalizeNotebookUrl(url.toString());
              return current.includes("/notebook/") && current !== startUrl;
            },
            { timeout: 15_000 }
          ),
          button.click()
        ]);
      },
      {
        retries: 1,
        delayMs: 1_000,
        onRetry: async (error, attempt) => {
          await this.logger.warn("点击 notebook 卡片失败，准备重试。", {
            index,
            attempt,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      }
    );

    await this.page.waitForLoadState("domcontentloaded");
    return normalizeNotebookUrl(this.page.url());
  }

  private async returnToHome(): Promise<void> {
    await withRetry(
      async () => {
        if (this.page.url().startsWith(this.baseUrl)) {
          await this.page.goto(this.baseUrl, { waitUntil: "domcontentloaded" });
        } else {
          await this.page.goBack({ waitUntil: "domcontentloaded" });
        }
        await this.waitUntilLoaded();
      },
      {
        retries: 1,
        delayMs: 1_000,
        onRetry: async (error, attempt) => {
          await this.logger.warn("返回 NotebookLM 首页失败，准备重试。", {
            attempt,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      }
    );
  }

  private async readBodyTextSample(): Promise<string | null> {
    const bodyText = await this.page.evaluate(() => document.body?.innerText ?? "");
    const normalized = bodyText.replace(/\s+/g, " ").trim();
    return normalized ? normalized.slice(0, 240) : null;
  }
}
