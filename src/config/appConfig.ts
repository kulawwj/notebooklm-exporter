import { mkdir } from "node:fs/promises";
import path from "node:path";

export interface AppPaths {
  dataDir: string;
  profileDir: string;
  tempDownloadsDir: string;
  logsDir: string;
  reportsDir: string;
  tracesDir: string;
  screenshotsDir: string;
  stateDbPath: string;
  scanResultsPath: string;
  notebooksJsonPath: string;
  notebooksCsvPath: string;
  exportRootDir: string;
}

export interface AppConfig {
  baseUrl: string;
  browserChannel: string;
  headless: boolean;
  timeoutMs: number;
  traceEnabled: boolean;
  keepSuccessTraces: boolean;
  selectorFilePath?: string;
  paths: AppPaths;
}

export interface CliCommonOptions {
  dataDir?: string;
  outDir?: string;
  selectorFile?: string;
  headless?: boolean;
  timeoutMs?: number;
  trace?: boolean;
  keepSuccessTrace?: boolean;
}

function getDefaultDataDir(): string {
  return path.join(process.cwd(), ".runtime");
}

function getDefaultExportRoot(): string {
  return path.join(process.cwd(), "exports");
}

export async function resolveAppConfig(options: CliCommonOptions = {}): Promise<AppConfig> {
  const dataDir = path.resolve(options.dataDir ?? getDefaultDataDir());
  const exportRootDir = path.resolve(options.outDir ?? getDefaultExportRoot());

  const paths: AppPaths = {
    dataDir,
    profileDir: path.join(dataDir, "profile"),
    tempDownloadsDir: path.join(dataDir, "downloads"),
    logsDir: path.join(dataDir, "logs"),
    reportsDir: path.join(dataDir, "reports"),
    tracesDir: path.join(dataDir, "traces"),
    screenshotsDir: path.join(dataDir, "screenshots"),
    stateDbPath: path.join(dataDir, "state.sqlite"),
    scanResultsPath: path.join(dataDir, "scan-results.json"),
    notebooksJsonPath: path.join(dataDir, "notebooks.json"),
    notebooksCsvPath: path.join(dataDir, "notebooks.csv"),
    exportRootDir
  };

  await Promise.all([
    mkdir(paths.dataDir, { recursive: true }),
    mkdir(paths.profileDir, { recursive: true }),
    mkdir(paths.tempDownloadsDir, { recursive: true }),
    mkdir(paths.logsDir, { recursive: true }),
    mkdir(paths.reportsDir, { recursive: true }),
    mkdir(paths.tracesDir, { recursive: true }),
    mkdir(paths.screenshotsDir, { recursive: true }),
    mkdir(paths.exportRootDir, { recursive: true })
  ]);

  return {
    baseUrl: "https://notebooklm.google.com/",
    browserChannel: "chrome",
    headless: options.headless ?? false,
    timeoutMs: options.timeoutMs ?? 45_000,
    traceEnabled: options.trace ?? true,
    keepSuccessTraces: options.keepSuccessTrace ?? false,
    selectorFilePath: options.selectorFile,
    paths
  };
}
