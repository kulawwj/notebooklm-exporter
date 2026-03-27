import type { Page } from "playwright";

import type { ArtifactDownloadResult } from "../domain/models";

export async function captureDownload(page: Page, trigger: () => Promise<void>, timeoutMs = 15_000): Promise<{
  suggestedFilename: string;
  saveAs: (targetPath: string) => Promise<ArtifactDownloadResult>;
}> {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: timeoutMs }), trigger()]);
  const suggestedFilename = download.suggestedFilename();
  return {
    suggestedFilename,
    async saveAs(targetPath: string): Promise<ArtifactDownloadResult> {
      await download.saveAs(targetPath);
      return {
        savedPath: targetPath,
        suggestedFilename
      };
    }
  };
}
