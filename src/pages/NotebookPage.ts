import type { Locator, Page } from "playwright";

import type { ArtifactHandle, ArtifactType } from "../domain/models";
import type { Logger } from "../utils/logger";
import { withRetry } from "../utils/retry";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";
import {
  collectSelectorMatchCounts,
  findFirstMatching,
  waitForAnyMatching,
  type SelectorMatchCount
} from "../selectors/loadSelectors";
import { StudioPanel } from "./StudioPanel";

export interface StudioDiagnostics {
  studioFound: boolean;
  audio: {
    artifactCount: number;
    moreButtonCount: number;
    inlineDownloadButtonCount: number;
    menuDetected: boolean;
    downloadMenuItemDetected: boolean;
  };
  slide: {
    artifactCount: number;
    moreButtonCount: number;
    inlineDownloadButtonCount: number;
    menuDetected: boolean;
    downloadMenuItemDetected: boolean;
    pptxMenuItemDetected: boolean;
    pdfMenuItemDetected: boolean;
  };
  selectors: {
    studioRoot: SelectorMatchCount[];
    audioCards: SelectorMatchCount[];
    slideCards: SelectorMatchCount[];
    artifactMoreButton: SelectorMatchCount[];
    artifactInlineDownloadButton: SelectorMatchCount[];
    artifactDownloadMenuItem: SelectorMatchCount[];
    menuRoot: SelectorMatchCount[];
    downloadPptxMenuItem: SelectorMatchCount[];
    downloadPdfMenuItem: SelectorMatchCount[];
  };
}

export class NotebookPage {
  private readonly studioPanel: StudioPanel;

  constructor(
    private readonly page: Page,
    private readonly selectors: NotebookLmSelectors,
    private readonly logger: Logger
  ) {
    this.studioPanel = new StudioPanel(page, selectors);
  }

  async goto(url: string): Promise<void> {
    await withRetry(() => this.page.goto(url, { waitUntil: "domcontentloaded" }), {
      retries: 1,
      delayMs: 1_000,
      onRetry: async (error, attempt) => {
        await this.logger.warn("打开 notebook 页面失败，准备重试。", {
          url,
          attempt,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    });
  }

  async waitUntilLoaded(): Promise<void> {
    await this.page.waitForLoadState("domcontentloaded");
    await withRetry(() => waitForAnyMatching(this.page, this.selectors.notebook.ready), {
      retries: 1,
      delayMs: 1_000,
      onRetry: async (error, attempt) => {
        await this.logger.warn("等待 notebook 页面就绪失败，准备重试。", {
          attempt,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    });
  }

  async listArtifacts(notebookId: string, type: ArtifactType): Promise<Array<ArtifactHandle & { locator: Locator }>> {
    await this.openStudioSection(type);
    const artifacts = await this.studioPanel.listArtifacts(notebookId, type);
    await this.logger.info("枚举到产物。", {
      notebookId,
      type,
      count: artifacts.length
    });
    return artifacts;
  }

  async openStudioSection(type: ArtifactType): Promise<void> {
    const studioRoot = await this.studioPanel.getRoot();
    await studioRoot.scrollIntoViewIfNeeded();

    let artifactCard = await findFirstMatching(
      studioRoot,
      type === "audio" ? this.selectors.notebook.audioCards : this.selectors.notebook.slideCards
    );

    if (artifactCard) {
      await artifactCard.scrollIntoViewIfNeeded();
      return;
    }

    const studioTab = await findFirstMatching(this.page, this.selectors.notebook.studioTab);
    if (studioTab) {
      await studioTab.click();
      await this.page.waitForTimeout(500);
      artifactCard = await findFirstMatching(
        studioRoot,
        type === "audio" ? this.selectors.notebook.audioCards : this.selectors.notebook.slideCards
      );
      if (artifactCard) {
        await artifactCard.scrollIntoViewIfNeeded();
        return;
      }
    }

    await this.page.evaluate(() => {
      const studio = document.querySelector("studio-panel");
      if (studio instanceof HTMLElement) {
        studio.scrollTop = studio.scrollHeight;
      }
    });
  }

  async inspectStudioDiagnostics(): Promise<StudioDiagnostics> {
    const selectorDiagnostics = await Promise.all([
      collectSelectorMatchCounts(this.page, this.selectors.notebook.studioRoot),
      collectSelectorMatchCounts(this.page, this.selectors.notebook.audioCards),
      collectSelectorMatchCounts(this.page, this.selectors.notebook.slideCards),
      collectSelectorMatchCounts(this.page, this.selectors.notebook.artifactMoreButton),
      collectSelectorMatchCounts(this.page, this.selectors.notebook.artifactInlineDownloadButton),
      collectSelectorMatchCounts(this.page, this.selectors.notebook.artifactDownloadMenuItem),
      collectSelectorMatchCounts(this.page, this.selectors.notebook.menuRoot),
      collectSelectorMatchCounts(this.page, this.selectors.notebook.downloadPptxMenuItem),
      collectSelectorMatchCounts(this.page, this.selectors.notebook.downloadPdfMenuItem)
    ]);

    const [
      studioRootSelectors,
      audioCardSelectors,
      slideCardSelectors,
      artifactMoreButtonSelectors,
      inlineDownloadSelectors,
      downloadMenuSelectors,
      menuRootSelectors,
      downloadPptxSelectors,
      downloadPdfSelectors
    ] = selectorDiagnostics;
    const studioRoot = await findFirstMatching(this.page, this.selectors.notebook.studioRoot);
    if (!studioRoot) {
      return {
        studioFound: false,
        audio: {
          artifactCount: 0,
          moreButtonCount: 0,
          inlineDownloadButtonCount: 0,
          menuDetected: false,
          downloadMenuItemDetected: false
        },
        slide: {
          artifactCount: 0,
          moreButtonCount: 0,
          inlineDownloadButtonCount: 0,
          menuDetected: false,
          downloadMenuItemDetected: false,
          pptxMenuItemDetected: false,
          pdfMenuItemDetected: false
        },
        selectors: {
          studioRoot: studioRootSelectors,
          audioCards: audioCardSelectors,
          slideCards: slideCardSelectors,
          artifactMoreButton: artifactMoreButtonSelectors,
          artifactInlineDownloadButton: inlineDownloadSelectors,
          artifactDownloadMenuItem: downloadMenuSelectors,
          menuRoot: menuRootSelectors,
          downloadPptxMenuItem: downloadPptxSelectors,
          downloadPdfMenuItem: downloadPdfSelectors
        }
      };
    }

    const audioCards = await this.listArtifacts("doctor", "audio");
    const slideCards = await this.listArtifacts("doctor", "slide");
    const audioMoreButtons = await this.countArtifactButtons(audioCards);
    const slideMoreButtons = await this.countArtifactButtons(slideCards);
    const audioInlineDownloads = await this.countInlineDownloadButtons(audioCards);
    const slideInlineDownloads = await this.countInlineDownloadButtons(slideCards);
    const audioMenu = await this.inspectArtifactMenu(audioCards, false);
    const slideMenu = await this.inspectArtifactMenu(slideCards, true);

    return {
      studioFound: true,
      audio: {
        artifactCount: audioCards.length,
        moreButtonCount: audioMoreButtons,
        inlineDownloadButtonCount: audioInlineDownloads,
        menuDetected: audioMenu.menuDetected,
        downloadMenuItemDetected: audioMenu.downloadMenuItemDetected
      },
      slide: {
        artifactCount: slideCards.length,
        moreButtonCount: slideMoreButtons,
        inlineDownloadButtonCount: slideInlineDownloads,
        menuDetected: slideMenu.menuDetected,
        downloadMenuItemDetected: slideMenu.downloadMenuItemDetected,
        pptxMenuItemDetected: slideMenu.pptxMenuItemDetected,
        pdfMenuItemDetected: slideMenu.pdfMenuItemDetected
      },
      selectors: {
        studioRoot: studioRootSelectors,
        audioCards: audioCardSelectors,
        slideCards: slideCardSelectors,
        artifactMoreButton: artifactMoreButtonSelectors,
        artifactInlineDownloadButton: inlineDownloadSelectors,
        artifactDownloadMenuItem: downloadMenuSelectors,
        menuRoot: menuRootSelectors,
        downloadPptxMenuItem: downloadPptxSelectors,
        downloadPdfMenuItem: downloadPdfSelectors
      }
    };
  }

  private async countArtifactButtons(artifacts: Array<ArtifactHandle & { locator: Locator }>): Promise<number> {
    let count = 0;
    for (const artifact of artifacts) {
      const button = await findFirstMatching(artifact.locator, this.selectors.notebook.artifactMoreButton);
      if (button) {
        count += 1;
      }
    }
    return count;
  }

  private async countInlineDownloadButtons(artifacts: Array<ArtifactHandle & { locator: Locator }>): Promise<number> {
    let count = 0;
    for (const artifact of artifacts) {
      const button = await findFirstMatching(artifact.locator, this.selectors.notebook.artifactInlineDownloadButton);
      if (button) {
        count += 1;
      }
    }
    return count;
  }

  private async inspectArtifactMenu(
    artifacts: Array<ArtifactHandle & { locator: Locator }>,
    expectPptxMenu: boolean
  ): Promise<{
    menuDetected: boolean;
    downloadMenuItemDetected: boolean;
    pptxMenuItemDetected: boolean;
    pdfMenuItemDetected: boolean;
  }> {
    const result = {
      menuDetected: false,
      downloadMenuItemDetected: false,
      pptxMenuItemDetected: false,
      pdfMenuItemDetected: false
    };

    for (const artifact of artifacts) {
      const moreButton = await findFirstMatching(artifact.locator, this.selectors.notebook.artifactMoreButton);
      if (!moreButton) {
        continue;
      }

      await moreButton.click();
      try {
        try {
          const menuRoot = await waitForAnyMatching(this.page, this.selectors.notebook.menuRoot, 2_000, 100);
          result.menuDetected = true;
          result.downloadMenuItemDetected =
            (await findFirstMatching(menuRoot, this.selectors.notebook.artifactDownloadMenuItem)) !== null;
          if (expectPptxMenu) {
            result.pptxMenuItemDetected =
              (await findFirstMatching(menuRoot, this.selectors.notebook.downloadPptxMenuItem)) !== null;
            result.pdfMenuItemDetected =
              (await findFirstMatching(menuRoot, this.selectors.notebook.downloadPdfMenuItem)) !== null;
          }
        } catch {
          result.menuDetected = false;
        }
      } finally {
        await this.page.keyboard.press("Escape").catch(() => undefined);
      }

      return result;
    }

    return result;
  }
}
