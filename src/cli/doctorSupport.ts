import { readFile } from "node:fs/promises";

import type { NotebookRecord, NotebookScanResult } from "../domain/models";

export type DoctorTargetSource = "explicit_url" | "state_db" | "scan_results";

export interface DoctorTarget {
  id: string | null;
  title: string | null;
  url: string;
  source: DoctorTargetSource;
}

export interface DoctorTargetResolution {
  source: DoctorTargetSource | "mixed" | "none";
  targets: DoctorTarget[];
}

function normalizeNotebookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return trimmed;
  }
}

function dedupeTargets(targets: DoctorTarget[]): DoctorTarget[] {
  const seen = new Set<string>();
  const deduped: DoctorTarget[] = [];

  for (const target of targets) {
    const key = normalizeNotebookUrl(target.url);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push({
      ...target,
      url: key
    });
  }

  return deduped;
}

function getResolutionSource(targets: DoctorTarget[]): DoctorTargetResolution["source"] {
  if (targets.length === 0) {
    return "none";
  }

  const sourceSet = new Set(targets.map((target) => target.source));
  if (sourceSet.size === 1) {
    return targets[0]?.source ?? "none";
  }

  return "mixed";
}

export async function loadNotebookSeeds(filePath: string): Promise<NotebookScanResult[]> {
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error("notebook seed 文件内容不是数组。");
    }

    const results: NotebookScanResult[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") {
        continue;
      }

      const candidate = item as Partial<NotebookScanResult>;
      if (typeof candidate.url !== "string" || typeof candidate.id !== "string") {
        continue;
      }

      results.push({
        id: candidate.id,
        title: typeof candidate.title === "string" ? candidate.title : candidate.id,
        url: normalizeNotebookUrl(candidate.url)
      });
    }

    return results;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export function resolveDoctorTargets(input: {
  explicitUrl?: string;
  repoNotebooks: NotebookRecord[];
  notebookSeeds: NotebookScanResult[];
  limit?: number;
}): DoctorTargetResolution {
  const limit = Math.max(1, input.limit ?? 1);
  const repoTargets = input.repoNotebooks.map<DoctorTarget>((notebook) => ({
    id: notebook.id,
    title: notebook.title,
    url: normalizeNotebookUrl(notebook.url),
    source: "state_db"
  }));
  const seedTargets = input.notebookSeeds.map<DoctorTarget>((notebook) => ({
    id: notebook.id,
    title: notebook.title,
    url: normalizeNotebookUrl(notebook.url),
    source: "scan_results"
  }));

  if (input.explicitUrl?.trim()) {
    const explicitUrl = normalizeNotebookUrl(input.explicitUrl);
    const matched = [...repoTargets, ...seedTargets].find((candidate) => candidate.url === explicitUrl);
    const targets = dedupeTargets([
      matched ?? {
        id: null,
        title: null,
        url: explicitUrl,
        source: "explicit_url"
      }
    ]);
    return {
      source: getResolutionSource(targets),
      targets
    };
  }

  const targets = dedupeTargets([...repoTargets, ...seedTargets]).slice(0, limit);
  return {
    source: getResolutionSource(targets),
    targets
  };
}
