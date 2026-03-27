import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ArtifactGroupRecord, ArtifactRecord, NotebookManifest, NotebookRecord } from "../domain/models";
import { shortHash } from "../utils/hash";
import { sanitizePathSegment } from "../utils/sanitizePath";
import { nowIso } from "../utils/time";

export class ManifestWriter {
  constructor(private readonly exportRootDir: string) {}

  async ensureNotebookDir(notebook: Pick<NotebookRecord, "id" | "title" | "url">): Promise<string> {
    const folderName = `${sanitizePathSegment(notebook.title)}__${shortHash(notebook.url)}`;
    const outputDir = path.join(this.exportRootDir, folderName);
    await mkdir(outputDir, { recursive: true });
    return outputDir;
  }

  buildArtifactPath(
    outputDir: string,
    type: "audio" | "slide",
    orderIndex: number,
    title: string | null,
    suggestedFilename: string
  ): string {
    const extension = path.extname(suggestedFilename) || (type === "slide" ? ".pptx" : ".bin");
    const safeTitle = sanitizePathSegment(title ?? "default");
    const fileName = `${type}__${String(orderIndex).padStart(3, "0")}__${safeTitle}${extension}`;
    return path.join(outputDir, fileName);
  }

  async writeManifest(
    notebook: Pick<NotebookRecord, "id" | "title" | "url">,
    outputDir: string,
    artifactGroups: ArtifactGroupRecord[],
    artifacts: ArtifactRecord[]
  ): Promise<string> {
    const manifest: NotebookManifest = {
      notebook: {
        id: notebook.id,
        title: notebook.title,
        url: notebook.url,
        outputDir
      },
      generatedAt: nowIso(),
      artifactGroups,
      artifacts
    };
    const manifestPath = path.join(outputDir, "manifest.json");
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    return manifestPath;
  }
}
