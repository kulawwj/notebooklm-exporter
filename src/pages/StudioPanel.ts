import type { Locator, Page } from "playwright";

import type { ArtifactHandle, ArtifactType } from "../domain/models";
import { shortHash } from "../utils/hash";
import type { NotebookLmSelectors } from "../selectors/loadSelectors";
import { findFirstMatching, pickCollectionLocator, waitForAnyMatching } from "../selectors/loadSelectors";

export class StudioPanel {
  constructor(
    private readonly page: Page,
    private readonly selectors: NotebookLmSelectors
  ) {}

  async getRoot(): Promise<Locator> {
    return waitForAnyMatching(this.page, this.selectors.notebook.studioRoot);
  }

  async listArtifacts(notebookId: string, type: ArtifactType): Promise<Array<ArtifactHandle & { locator: Locator }>> {
    const studioRoot = await this.getRoot();
    const collection = await pickCollectionLocator(
      studioRoot,
      type === "audio" ? this.selectors.notebook.audioCards : this.selectors.notebook.slideCards
    );
    const count = await collection.count();
    const artifacts: Array<ArtifactHandle & { locator: Locator }> = [];

    for (let index = 0; index < count; index += 1) {
      const locator = collection.nth(index);
      const title = await this.readArtifactTitle(locator);
      const details = await this.readArtifactDetails(locator);
      const fingerprint = this.buildArtifactFingerprint(type, title, details);

      artifacts.push({
        id: `${notebookId}_${type}_${fingerprint}`,
        notebookId,
        type,
        title,
        orderIndex: index + 1,
        status: "pending",
        locator
      });
    }

    return artifacts;
  }

  private async readArtifactTitle(locator: Locator): Promise<string | null> {
    const heading = await findFirstMatching(locator, this.selectors.notebook.artifactTitle);
    if (heading) {
      const title = (await heading.textContent())?.trim();
      if (title) {
        return title;
      }
    }

    const text = (await locator.textContent())?.trim() ?? "";
    if (!text) {
      return null;
    }

    return text.slice(0, 80).replace(/\s+/g, " ");
  }

  private async readArtifactDetails(locator: Locator): Promise<string | null> {
    const detailsLocator = await findFirstMatching(locator, this.selectors.notebook.artifactDetails);
    const details = (await detailsLocator?.textContent())?.trim();
    return details ? details.replace(/\s+/g, " ") : null;
  }

  private buildArtifactFingerprint(type: ArtifactType, title: string | null, details: string | null): string {
    const signature = [type, title ?? "", details ?? ""].join("|");
    return shortHash(signature, 12);
  }
}
