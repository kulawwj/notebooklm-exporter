import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NotebookLmSelectors } from "../src/selectors/loadSelectors";
import type { Logger } from "../src/utils/logger";

const mocks = vi.hoisted(() => ({
  findFirstMatchingMock: vi.fn(),
  waitForAnyMatchingMock: vi.fn(),
  runMenuDrivenDownloadMock: vi.fn()
}));

vi.mock("../src/selectors/loadSelectors", () => ({
  findFirstMatching: mocks.findFirstMatchingMock,
  waitForAnyMatching: mocks.waitForAnyMatchingMock
}));

vi.mock("../src/services/artifactDownload", () => ({
  runMenuDrivenDownload: mocks.runMenuDrivenDownloadMock
}));

vi.mock("../src/browser/downloadManager", () => ({
  captureDownload: vi.fn()
}));

import { SlideExportService } from "../src/services/SlideExportService";

function createLogger(): Logger {
  return {
    info: vi.fn(async () => undefined),
    warn: vi.fn(async () => undefined),
    error: vi.fn(async () => undefined)
  };
}

function createSelectors(): NotebookLmSelectors {
  return {
    auth: {
      signedOutIndicators: [],
      signedInIndicators: []
    },
    home: {
      ready: [],
      notebookLinks: [],
      notebookCards: [],
      notebookCardButton: [],
      notebookCardTitle: []
    },
    notebook: {
      ready: [],
      studioTab: [],
      studioRoot: [],
      audioCards: [],
      slideCards: [],
      artifactTitle: [],
      artifactDetails: [],
      artifactMoreButton: [{ type: "css", value: ".artifact-more-button" }],
      artifactInlineDownloadButton: [],
      artifactDownloadMenuItem: [],
      menuRoot: [{ type: "css", value: "[role='menu']" }],
      downloadPptxMenuItem: [{ type: "text", value: "PowerPoint", exact: false }],
      downloadPdfMenuItem: [{ type: "text", value: "PDF", exact: false }]
    }
  };
}

describe("SlideExportService", () => {
  beforeEach(() => {
    mocks.findFirstMatchingMock.mockReset();
    mocks.waitForAnyMatchingMock.mockReset();
    mocks.runMenuDrivenDownloadMock.mockReset();
  });

  it("prefers pptx menu item when available", async () => {
    const logger = createLogger();
    const selectors = createSelectors();
    const menuRoot = { kind: "menu-root" };
    const moreButton = { click: vi.fn(async () => undefined) };
    const pptxMenuItem = { kind: "pptx" };

    const artifact = {
      id: "slide_001",
      notebookId: "nb_001",
      type: "slide" as const,
      title: "Deck",
      orderIndex: 1,
      status: "pending" as const,
      locator: {
        scrollIntoViewIfNeeded: vi.fn(async () => undefined)
      }
    };

    mocks.waitForAnyMatchingMock.mockResolvedValue(menuRoot);
    mocks.findFirstMatchingMock.mockImplementation(async (_scope, candidates) => {
      if (candidates === selectors.notebook.artifactMoreButton) {
        return moreButton;
      }
      if (candidates === selectors.notebook.downloadPptxMenuItem) {
        return pptxMenuItem;
      }
      if (candidates === selectors.notebook.downloadPdfMenuItem) {
        return null;
      }
      return null;
    });

    mocks.runMenuDrivenDownloadMock.mockImplementation(async (callbacks) => {
      const menuItem = await callbacks.findMenuItem();
      return {
        savedPath: "D:/out/deck.pptx",
        suggestedFilename: menuItem?.kind === "pptx" ? "deck.pptx" : "deck.pdf"
      };
    });

    const service = new SlideExportService({} as never, selectors, logger);
    const result = await service.exportArtifact(artifact, (name) => `D:/out/${name}`);

    expect(result.suggestedFilename).toBe("deck.pptx");
    expect(logger.info).toHaveBeenCalledWith("Slide Deck 检测到 PowerPoint 下载菜单项。", {
      artifactId: "slide_001"
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("falls back to pdf when pptx menu item is absent", async () => {
    const logger = createLogger();
    const selectors = createSelectors();
    const menuRoot = { kind: "menu-root" };
    const moreButton = { click: vi.fn(async () => undefined) };
    const pdfMenuItem = { kind: "pdf" };

    const artifact = {
      id: "slide_legacy",
      notebookId: "nb_legacy",
      type: "slide" as const,
      title: "Legacy Deck",
      orderIndex: 1,
      status: "pending" as const,
      locator: {
        scrollIntoViewIfNeeded: vi.fn(async () => undefined)
      }
    };

    mocks.waitForAnyMatchingMock.mockResolvedValue(menuRoot);
    mocks.findFirstMatchingMock.mockImplementation(async (_scope, candidates) => {
      if (candidates === selectors.notebook.artifactMoreButton) {
        return moreButton;
      }
      if (candidates === selectors.notebook.downloadPptxMenuItem) {
        return null;
      }
      if (candidates === selectors.notebook.downloadPdfMenuItem) {
        return pdfMenuItem;
      }
      return null;
    });

    mocks.runMenuDrivenDownloadMock.mockImplementation(async (callbacks) => {
      const menuItem = await callbacks.findMenuItem();
      return {
        savedPath: "D:/out/deck.pdf",
        suggestedFilename: menuItem?.kind === "pdf" ? "deck.pdf" : "deck.pptx"
      };
    });

    const service = new SlideExportService({} as never, selectors, logger);
    const result = await service.exportArtifact(artifact, (name) => `D:/out/${name}`);

    expect(result.suggestedFilename).toBe("deck.pdf");
    expect(logger.warn).toHaveBeenCalledWith("Slide Deck 未找到 PowerPoint 菜单项，回退为 PDF 下载。", {
      artifactId: "slide_legacy"
    });
  });
});
