import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Locator, Page } from "playwright";

export type SelectorCandidate =
  | { type: "css"; value: string }
  | { type: "xpath"; value: string }
  | { type: "text"; value: string; exact?: boolean }
  | { type: "role"; role: string; name: string; exact?: boolean };

export interface SelectorMatchCount {
  candidate: string;
  count: number;
  error?: string;
}

export interface NotebookLmSelectors {
  auth: {
    signedOutIndicators: SelectorCandidate[];
    signedInIndicators: SelectorCandidate[];
  };
  home: {
    ready: SelectorCandidate[];
    notebookLinks: SelectorCandidate[];
    notebookCards: SelectorCandidate[];
    notebookCardButton: SelectorCandidate[];
    notebookCardTitle: SelectorCandidate[];
  };
  notebook: {
    ready: SelectorCandidate[];
    studioTab: SelectorCandidate[];
    studioRoot: SelectorCandidate[];
    audioCards: SelectorCandidate[];
    slideCards: SelectorCandidate[];
    artifactTitle: SelectorCandidate[];
    artifactDetails: SelectorCandidate[];
    artifactMoreButton: SelectorCandidate[];
    artifactInlineDownloadButton: SelectorCandidate[];
    artifactDownloadMenuItem: SelectorCandidate[];
    menuRoot: SelectorCandidate[];
    downloadPptxMenuItem: SelectorCandidate[];
    downloadPdfMenuItem: SelectorCandidate[];
  };
}

export async function loadSelectors(selectorFilePath?: string): Promise<NotebookLmSelectors> {
  const filePath =
    selectorFilePath ??
    path.resolve(__dirname, "..", "selectors", "notebooklm.selectors.json");
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw) as NotebookLmSelectors;
}

export function candidateToLocator(scope: Page | Locator, candidate: SelectorCandidate): Locator {
  switch (candidate.type) {
    case "css":
      return scope.locator(candidate.value);
    case "xpath":
      return scope.locator(`xpath=${candidate.value}`);
    case "text":
      return scope.getByText(candidate.value, { exact: candidate.exact ?? false });
    case "role":
      return scope.getByRole(candidate.role as Parameters<Page["getByRole"]>[0], {
        name: candidate.name,
        exact: candidate.exact ?? false
      });
    default:
      throw new Error("Unsupported selector candidate.");
  }
}

export function describeSelectorCandidate(candidate: SelectorCandidate): string {
  switch (candidate.type) {
    case "css":
      return `css:${candidate.value}`;
    case "xpath":
      return `xpath:${candidate.value}`;
    case "text":
      return `text:${candidate.value}`;
    case "role":
      return `role:${candidate.role}:${candidate.name}`;
    default:
      throw new Error("Unsupported selector candidate.");
  }
}

export async function collectSelectorMatchCounts(
  scope: Page | Locator,
  candidates: SelectorCandidate[]
): Promise<SelectorMatchCount[]> {
  const results: SelectorMatchCount[] = [];

  for (const candidate of candidates) {
    try {
      const count = await candidateToLocator(scope, candidate).count();
      results.push({
        candidate: describeSelectorCandidate(candidate),
        count
      });
    } catch (error) {
      results.push({
        candidate: describeSelectorCandidate(candidate),
        count: 0,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  return results;
}

export async function findFirstMatching(scope: Page | Locator, candidates: SelectorCandidate[]): Promise<Locator | null> {
  for (const candidate of candidates) {
    const locator = candidateToLocator(scope, candidate).first();
    if ((await locator.count()) > 0) {
      return locator;
    }
  }

  return null;
}

export async function pickCollectionLocator(scope: Page | Locator, candidates: SelectorCandidate[]): Promise<Locator> {
  for (const candidate of candidates) {
    const locator = candidateToLocator(scope, candidate);
    if ((await locator.count()) > 0) {
      return locator;
    }
  }

  return candidateToLocator(scope, candidates[0]);
}

export async function matchesAny(scope: Page | Locator, candidates: SelectorCandidate[]): Promise<boolean> {
  return (await findFirstMatching(scope, candidates)) !== null;
}

export async function waitForAnyMatching(
  scope: Page | Locator,
  candidates: SelectorCandidate[],
  timeoutMs = 15_000,
  pollMs = 250
): Promise<Locator> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const locator = await findFirstMatching(scope, candidates);
    if (locator) {
      return locator;
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }

  throw new Error(`等待 selector 命中超时（${timeoutMs}ms）。`);
}
