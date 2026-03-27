import { describe, expect, it, vi } from "vitest";

import type { Logger } from "../src/utils/logger";
import {
  ArtifactDownloadError,
  runInlineDownload,
  runMenuDrivenDownload
} from "../src/services/artifactDownload";

function createLogger(): Logger {
  return {
    info: vi.fn(async () => undefined),
    warn: vi.fn(async () => undefined),
    error: vi.fn(async () => undefined)
  };
}

describe("artifactDownload", () => {
  it("retries menu open failures and eventually succeeds", async () => {
    const logger = createLogger();
    const openMenu = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("overlay click intercepted"))
      .mockResolvedValue(undefined);
    const dismissMenu = vi.fn(async () => undefined);
    const triggerDownload = vi.fn(async () => ({ savedPath: "D:/out/audio.m4a", suggestedFilename: "audio.m4a" }));

    const result = await runMenuDrivenDownload(
      {
        openMenu,
        findMenuItem: async () => ({ id: "menu-item" }),
        triggerDownload,
        dismissMenu
      },
      {
        artifactId: "audio_001",
        artifactLabel: "Audio Overview"
      },
      logger,
      {
        menuOpenRetries: 1,
        delayMs: 0
      }
    );

    expect(result.savedPath).toBe("D:/out/audio.m4a");
    expect(openMenu).toHaveBeenCalledTimes(2);
    expect(triggerDownload).toHaveBeenCalledTimes(1);
    expect(dismissMenu).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("classifies repeated menu item failures", async () => {
    const logger = createLogger();

    const promise = runMenuDrivenDownload(
      {
        openMenu: async () => undefined,
        findMenuItem: async () => null,
        triggerDownload: async () => ({ savedPath: "unused", suggestedFilename: "unused" }),
        dismissMenu: async () => undefined
      },
      {
        artifactId: "slide_001",
        artifactLabel: "Slide Deck"
      },
      logger,
      {
        menuItemRetries: 1,
        delayMs: 0
      }
    );

    await expect(promise).rejects.toBeInstanceOf(ArtifactDownloadError);
    await expect(promise).rejects.toMatchObject({
      phase: "menu_item",
      artifactId: "slide_001",
      attempts: 2
    });
  });

  it("retries download event failures by reopening the menu", async () => {
    const logger = createLogger();
    const openMenu = vi.fn(async () => undefined);
    const dismissMenu = vi.fn(async () => undefined);
    const triggerDownload = vi
      .fn<() => Promise<{ savedPath: string; suggestedFilename: string }>>()
      .mockRejectedValueOnce(new Error("download timeout"))
      .mockResolvedValueOnce({
        savedPath: "D:/out/deck.pptx",
        suggestedFilename: "deck.pptx"
      });

    const result = await runMenuDrivenDownload(
      {
        openMenu,
        findMenuItem: async () => ({ id: "pptx" }),
        triggerDownload,
        dismissMenu
      },
      {
        artifactId: "slide_002",
        artifactLabel: "Slide Deck"
      },
      logger,
      {
        downloadRetries: 1,
        delayMs: 0
      }
    );

    expect(result.suggestedFilename).toBe("deck.pptx");
    expect(openMenu).toHaveBeenCalledTimes(2);
    expect(triggerDownload).toHaveBeenCalledTimes(2);
    expect(dismissMenu).toHaveBeenCalledTimes(2);
  });

  it("classifies repeated inline download failures", async () => {
    const logger = createLogger();

    const promise = runInlineDownload(
      async () => {
        throw new Error("download timeout");
      },
      {
        artifactId: "audio_002",
        artifactLabel: "Audio Overview"
      },
      logger,
      {
        inlineDownloadRetries: 1,
        delayMs: 0
      }
    );

    await expect(promise).rejects.toMatchObject({
      phase: "inline_download",
      artifactId: "audio_002",
      attempts: 2
    });
  });
});
