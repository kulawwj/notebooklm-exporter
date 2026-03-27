import type { Locator, Page } from "playwright";

import { captureDownload } from "../browser/downloadManager";
import type { ArtifactDownloadResult, ArtifactHandle } from "../domain/models";
import { findFirstMatching, waitForAnyMatching } from "../selectors/loadSelectors";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";
import type { Logger } from "../utils/logger";
import { runMenuDrivenDownload } from "./artifactDownload";

export class SlideExportService {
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
    const moreButton = await findFirstMatching(artifact.locator, this.selectors.notebook.artifactMoreButton);
    if (!moreButton) {
      throw new Error(`未找到 Slide Deck 更多菜单按钮：${artifact.id}`);
    }

    return runMenuDrivenDownload(
      {
        openMenu: async () => {
          await moreButton.click();
        },
        findMenuItem: async () => {
          const menuRoot = await waitForAnyMatching(this.page, this.selectors.notebook.menuRoot, 5_000);
          const pptxMenuItem = await findFirstMatching(menuRoot, this.selectors.notebook.downloadPptxMenuItem);
          if (pptxMenuItem) {
            await this.logger.info("Slide Deck 检测到 PowerPoint 下载菜单项。", {
              artifactId: artifact.id
            });
            return pptxMenuItem;
          }

          const pdfMenuItem = await findFirstMatching(menuRoot, this.selectors.notebook.downloadPdfMenuItem);
          if (pdfMenuItem) {
            await this.logger.warn("Slide Deck 未找到 PowerPoint 菜单项，回退为 PDF 下载。", {
              artifactId: artifact.id
            });
            return pdfMenuItem;
          }

          return null;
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
        artifactLabel: "Slide Deck"
      },
      this.logger
    );
  }
}
