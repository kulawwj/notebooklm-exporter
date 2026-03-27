import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { loadNotebookSeeds, resolveDoctorTargets } from "../src/cli/doctorSupport";
import type { NotebookRecord } from "../src/domain/models";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function buildNotebook(url: string, title = "Alpha", id = "nb_001"): NotebookRecord {
  return {
    id,
    title,
    url,
    scanStatus: "done",
    exportStatus: "pending",
    lastError: null,
    lastSeenAt: "2026-03-21T00:00:00.000Z"
  };
}

describe("loadNotebookSeeds", () => {
  it("returns empty list when seed file is missing", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "notebooklm-doctor-seeds-"));
    tempDirs.push(rootDir);

    await expect(loadNotebookSeeds(path.join(rootDir, "notebooks.json"))).resolves.toEqual([]);
  });

  it("loads normalized notebook seeds from json file", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "notebooklm-doctor-seeds-"));
    tempDirs.push(rootDir);

    const filePath = path.join(rootDir, "notebooks.json");
    await writeFile(
      filePath,
      JSON.stringify([
        {
          id: "nb_001",
          title: "Alpha",
          url: "https://notebooklm.google.com/notebook/alpha?pli=1#section"
        },
        {
          id: "invalid"
        }
      ]),
      "utf8"
    );

    await expect(loadNotebookSeeds(filePath)).resolves.toEqual([
      {
        id: "nb_001",
        title: "Alpha",
        url: "https://notebooklm.google.com/notebook/alpha"
      }
    ]);
  });
});

describe("resolveDoctorTargets", () => {
  it("uses explicit url even when state db has no matching notebook", () => {
    const resolution = resolveDoctorTargets({
      explicitUrl: "https://notebooklm.google.com/notebook/target?pli=1",
      repoNotebooks: [],
      notebookSeeds: [],
      limit: 5
    });

    expect(resolution.source).toBe("explicit_url");
    expect(resolution.targets).toEqual([
      {
        id: null,
        title: null,
        url: "https://notebooklm.google.com/notebook/target",
        source: "explicit_url"
      }
    ]);
  });

  it("falls back to scan results when state db is empty", () => {
    const resolution = resolveDoctorTargets({
      repoNotebooks: [],
      notebookSeeds: [
        {
          id: "nb_002",
          title: "Beta",
          url: "https://notebooklm.google.com/notebook/beta"
        }
      ],
      limit: 1
    });

    expect(resolution.source).toBe("scan_results");
    expect(resolution.targets[0]?.url).toBe("https://notebooklm.google.com/notebook/beta");
  });

  it("dedupes urls and supplements repo notebooks with scan seeds", () => {
    const resolution = resolveDoctorTargets({
      repoNotebooks: [
        buildNotebook("https://notebooklm.google.com/notebook/alpha", "Alpha", "nb_001")
      ],
      notebookSeeds: [
        {
          id: "nb_001_seed",
          title: "Alpha Seed",
          url: "https://notebooklm.google.com/notebook/alpha#dup"
        },
        {
          id: "nb_003",
          title: "Gamma",
          url: "https://notebooklm.google.com/notebook/gamma"
        }
      ],
      limit: 2
    });

    expect(resolution.source).toBe("mixed");
    expect(resolution.targets).toHaveLength(2);
    expect(resolution.targets[0]?.source).toBe("state_db");
    expect(resolution.targets[1]?.url).toBe("https://notebooklm.google.com/notebook/gamma");
  });
});
