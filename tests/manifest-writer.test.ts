import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ArtifactGroupRecord, ArtifactRecord, NotebookRecord } from "../src/domain/models";
import { ManifestWriter } from "../src/state/ManifestWriter";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("ManifestWriter", () => {
  it("creates notebook directory and manifest", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "notebooklm-manifest-"));
    tempDirs.push(rootDir);

    const writer = new ManifestWriter(rootDir);
    const notebook: NotebookRecord = {
      id: "nb_001",
      title: "机器学习: 第1讲",
      url: "https://notebooklm.google.com/notebook/abc123",
      scanStatus: "done",
      exportStatus: "pending",
      lastError: null,
      lastSeenAt: new Date().toISOString()
    };

    const outputDir = await writer.ensureNotebookDir(notebook);
    expect(path.basename(outputDir)).toContain("机器学习_ 第1讲__");

    const artifactPath = writer.buildArtifactPath(outputDir, "slide", 1, "完整版本", "deck-final.pptx");
    expect(path.basename(artifactPath)).toBe("slide__001__完整版本.pptx");

    const artifacts: ArtifactRecord[] = [
      {
        id: "slide_001",
        notebookId: notebook.id,
        type: "slide",
        title: "完整版本",
        orderIndex: 1,
        status: "done",
        localPath: artifactPath,
        error: null,
        suggestedFilename: "deck-final.pptx",
        updatedAt: new Date().toISOString()
      }
    ];

    const artifactGroups: ArtifactGroupRecord[] = [
      {
        notebookId: notebook.id,
        type: "audio",
        status: "skipped",
        itemCount: 0,
        reason: "no_artifacts",
        updatedAt: new Date().toISOString()
      },
      {
        notebookId: notebook.id,
        type: "slide",
        status: "done",
        itemCount: 1,
        reason: null,
        updatedAt: new Date().toISOString()
      }
    ];

    const manifestPath = await writer.writeManifest(notebook, outputDir, artifactGroups, artifacts);
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      notebook: { title: string };
      artifactGroups: ArtifactGroupRecord[];
      artifacts: ArtifactRecord[];
    };

    expect(manifest.notebook.title).toBe(notebook.title);
    expect(manifest.artifactGroups).toHaveLength(2);
    expect(manifest.artifactGroups[0]?.status).toBe("skipped");
    expect(manifest.artifacts).toHaveLength(1);
    expect(manifest.artifacts[0]?.localPath).toBe(artifactPath);
  });
});
