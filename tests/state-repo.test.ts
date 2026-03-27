import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { StateRepo } from "../src/state/StateRepo";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("StateRepo", () => {
  it("stores notebooks and artifact states for resume flow", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "notebooklm-state-"));
    tempDirs.push(rootDir);

    const repo = await StateRepo.open(path.join(rootDir, "state.sqlite"));
    await repo.upsertNotebooks([
      {
        id: "nb_001",
        title: "Alpha",
        url: "https://notebooklm.google.com/notebook/alpha"
      }
    ]);
    await repo.upsertArtifacts([
      {
        id: "nb_001_audio_001",
        notebookId: "nb_001",
        type: "audio",
        title: "默认播客",
        orderIndex: 1,
        status: "pending"
      }
    ]);
    await repo.upsertArtifactGroups([
      {
        notebookId: "nb_001",
        type: "audio",
        status: "pending",
        itemCount: 1,
        reason: null
      },
      {
        notebookId: "nb_001",
        type: "slide",
        status: "skipped",
        itemCount: 0,
        reason: "no_artifacts"
      }
    ]);

    let resumeTargets = await repo.listNotebooks("resume");
    expect(resumeTargets).toHaveLength(1);

    const groups = await repo.listArtifactGroupsForNotebook("nb_001");
    expect(groups).toHaveLength(2);
    expect(groups[1]?.status).toBe("skipped");

    await repo.updateArtifactResult("nb_001_audio_001", "done", "D:/out/audio.m4a", null, "audio.m4a");
    await repo.markNotebookExportStatus("nb_001", "done");

    resumeTargets = await repo.listNotebooks("resume");
    expect(resumeTargets).toHaveLength(0);

    const artifacts = await repo.listArtifactsForNotebook("nb_001");
    expect(artifacts[0]?.status).toBe("done");

    await repo.close();
  });

  it("prunes stale artifacts for a notebook type", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "notebooklm-state-"));
    tempDirs.push(rootDir);

    const repo = await StateRepo.open(path.join(rootDir, "state.sqlite"));
    await repo.upsertNotebooks([
      {
        id: "nb_002",
        title: "Beta",
        url: "https://notebooklm.google.com/notebook/beta"
      }
    ]);
    await repo.upsertArtifacts([
      {
        id: "nb_002_audio_old",
        notebookId: "nb_002",
        type: "audio",
        title: "旧音频",
        orderIndex: 1,
        status: "done"
      },
      {
        id: "nb_002_audio_new",
        notebookId: "nb_002",
        type: "audio",
        title: "新音频",
        orderIndex: 2,
        status: "pending"
      },
      {
        id: "nb_002_slide_001",
        notebookId: "nb_002",
        type: "slide",
        title: "保留幻灯片",
        orderIndex: 1,
        status: "pending"
      }
    ]);

    await repo.pruneArtifactsForNotebookType("nb_002", "audio", ["nb_002_audio_new"]);

    const artifacts = await repo.listArtifactsForNotebook("nb_002");
    expect(artifacts.map((artifact) => artifact.id)).toEqual(["nb_002_audio_new", "nb_002_slide_001"]);

    await repo.close();
  });
});
