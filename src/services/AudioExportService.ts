import type { Locator, Page } from "playwright";

import { captureDownload } from "../browser/downloadManager";
import type { ArtifactDownloadResult, ArtifactHandle } from "../domain/models";
import { findFirstMatching, waitForAnyMatching } from "../selectors/loadSelectors";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";
import type { Logger } from "../utils/logger";
import { runInlineDownload, runMenuDrivenDownload } from "./artifactDownload";

export class AudioExportService {
  constructor(
    private readonly page: Page,
    private readonly selectors: NotebookLmSelectors,
    private readonly logger: Logger
  ) {}

  async exportArtifact(
    artifact: ArtifactHandle & { locator: Locator },
    resolveTargetPath: (suggestedFilename: string) => string
  ): Promise<ArtifactDownloadResult> {
    await artifact.locator.scrollIntoViewIfNeeded();
    const inlineDownloadButton = await findFirstMatching(
      artifact.locator,
      this.selectors.notebook.artifactInlineDownloadButton
    );
    if (inlineDownloadButton) {
      return runInlineDownload(
        async () => {
          const download = await captureDownload(this.page, async () => {
            await inlineDownloadButton.click();
          });
          return download.saveAs(resolveTargetPath(download.suggestedFilename));
        },
        {
          artifactId: artifact.id,
          artifactLabel: "Audio Overview"
        },
        this.logger
      );
    }

    const moreButton = await findFirstMatching(artifact.locator, this.selectors.notebook.artifactMoreButton);
    if (!moreButton) {
      throw new Error(`未找到 Audio Overview 更多菜单按钮：${artifact.id}`);
    }

    return runMenuDrivenDownload(
      {
        openMenu: async () => {
          await moreButton.click();
        },
        findMenuItem: async () => {
          const menuRoot = await waitForAnyMatching(this.page, this.selectors.notebook.menuRoot, 5_000);
          return findFirstMatching(menuRoot, this.selectors.notebook.artifactDownloadMenuItem);
        },
        triggerDownload: async (menuItem) => {
          const download = await captureDownload(this.page, async () => {
            await menuItem.click();
          });
          return download.saveAs(resolveTargetPath(download.suggestedFilename));
        },
        dismissMenu: async () => {
          await this.page.keyboard.press("Escape").catch(() => undefined);
        }
      },
      {
        artifactId: artifact.id,
        artifactLabel: "Audio Overview"
      },
      this.logger
    );
  }
}
