import type { ArtifactDownloadResult } from "../domain/models";
import type { Logger } from "../utils/logger";

export type ArtifactDownloadPhase = "inline_download" | "menu_open" | "menu_item" | "download_event";

export interface ArtifactDownloadRetryOptions {
  menuOpenRetries?: number;
  menuItemRetries?: number;
  downloadRetries?: number;
  inlineDownloadRetries?: number;
  delayMs?: number;
}

export interface MenuDrivenDownloadFlow<TMenuItem> {
  openMenu: () => Promise<void>;
  findMenuItem: () => Promise<TMenuItem | null>;
  triggerDownload: (menuItem: TMenuItem) => Promise<ArtifactDownloadResult>;
  dismissMenu?: () => Promise<void>;
}

export interface ArtifactDownloadContext {
  artifactId: string;
  artifactLabel: string;
}

const DEFAULT_RETRY_OPTIONS: Required<ArtifactDownloadRetryOptions> = {
  menuOpenRetries: 2,
  menuItemRetries: 2,
  downloadRetries: 1,
  inlineDownloadRetries: 1,
  delayMs: 500
};

export class ArtifactDownloadError extends Error {
  constructor(
    readonly phase: ArtifactDownloadPhase,
    readonly artifactId: string,
    readonly attempts: number,
    message: string,
    readonly cause?: unknown
  ) {
    super(`[${phase}] ${message}`);
    this.name = "ArtifactDownloadError";
  }
}

export async function runInlineDownload(
  action: () => Promise<ArtifactDownloadResult>,
  context: ArtifactDownloadContext,
  logger: Logger,
  options: ArtifactDownloadRetryOptions = {}
): Promise<ArtifactDownloadResult> {
  const config = resolveRetryOptions(options);
  let failures = 0;

  while (true) {
    try {
      return await action();
    } catch (error) {
      failures += 1;
      if (failures > config.inlineDownloadRetries) {
        throw createPhaseError("inline_download", context, failures, error);
      }

      await logger.warn("下载事件未成功捕获，准备重试。", {
        artifactId: context.artifactId,
        phase: "inline_download",
        attempt: failures,
        error: formatUnknownError(error)
      });
      await wait(config.delayMs);
    }
  }
}

export async function runMenuDrivenDownload<TMenuItem>(
  flow: MenuDrivenDownloadFlow<TMenuItem>,
  context: ArtifactDownloadContext,
  logger: Logger,
  options: ArtifactDownloadRetryOptions = {}
): Promise<ArtifactDownloadResult> {
  const config = resolveRetryOptions(options);
  const failures: Record<Exclude<ArtifactDownloadPhase, "inline_download">, number> = {
    menu_open: 0,
    menu_item: 0,
    download_event: 0
  };

  while (true) {
    try {
      await flow.openMenu();
    } catch (error) {
      failures.menu_open += 1;
      await flow.dismissMenu?.().catch(() => undefined);
      if (failures.menu_open > config.menuOpenRetries) {
        throw createPhaseError("menu_open", context, failures.menu_open, error);
      }

      await logger.warn("下载菜单打开失败，准备重试。", {
        artifactId: context.artifactId,
        phase: "menu_open",
        attempt: failures.menu_open,
        error: formatUnknownError(error)
      });
      await wait(config.delayMs);
      continue;
    }

    try {
      const menuItem = await flow.findMenuItem();
      if (!menuItem) {
        throw new Error(`未找到 ${context.artifactLabel} 下载菜单项。`);
      }

      try {
        return await flow.triggerDownload(menuItem);
      } catch (error) {
        failures.download_event += 1;
        if (failures.download_event > config.downloadRetries) {
          throw createPhaseError("download_event", context, failures.download_event, error);
        }

        await logger.warn("下载事件未成功捕获，准备重试。", {
          artifactId: context.artifactId,
          phase: "download_event",
          attempt: failures.download_event,
          error: formatUnknownError(error)
        });
        await wait(config.delayMs);
      }
    } catch (error) {
      if (error instanceof ArtifactDownloadError) {
        throw error;
      }

      failures.menu_item += 1;
      if (failures.menu_item > config.menuItemRetries) {
        throw createPhaseError("menu_item", context, failures.menu_item, error);
      }

      await logger.warn("下载菜单项未就绪，准备重试。", {
        artifactId: context.artifactId,
        phase: "menu_item",
        attempt: failures.menu_item,
        error: formatUnknownError(error)
      });
      await wait(config.delayMs);
    } finally {
      await flow.dismissMenu?.().catch(() => undefined);
    }
  }
}

function resolveRetryOptions(options: ArtifactDownloadRetryOptions): Required<ArtifactDownloadRetryOptions> {
  return {
    ...DEFAULT_RETRY_OPTIONS,
    ...options
  };
}

function createPhaseError(
  phase: ArtifactDownloadPhase,
  context: ArtifactDownloadContext,
  attempts: number,
  cause: unknown
): ArtifactDownloadError {
  const reason = formatUnknownError(cause);
  return new ArtifactDownloadError(
    phase,
    context.artifactId,
    attempts,
    `${context.artifactLabel} 下载失败，artifact=${context.artifactId}，phase=${phase}，attempts=${attempts}，原因：${reason}`,
    cause
  );
}

function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}
