import { Command } from "commander";

import type { CliCommonOptions } from "./config/appConfig";
import { runDoctorCommand } from "./cli/doctor";
import { runExportCommand } from "./cli/export";
import { runLoginCommand } from "./cli/login";
import { runResumeCommand } from "./cli/resume";
import { runScanCommand } from "./cli/scan";

interface CommonCliFlags extends CliCommonOptions {
  url?: string;
  limit?: string;
}

function applyCommonOptions(command: Command): Command {
  return command
    .option("--data-dir <path>", "运行时数据目录")
    .option("--out-dir <path>", "导出根目录")
    .option("--selector-file <path>", "自定义 selector JSON 路径")
    .option("--headless", "使用无头模式", false)
    .option("--timeout-ms <ms>", "单步超时毫秒数", (value) => Number(value))
    .option("--keep-success-trace", "成功样本也保留 trace", false)
    .option("--no-trace", "关闭 trace 收集");
}

function normalizeCommonOptions(options: CommonCliFlags): CliCommonOptions {
  return {
    dataDir: options.dataDir,
    outDir: options.outDir,
    selectorFile: options.selectorFile,
    headless: options.headless,
    timeoutMs: options.timeoutMs,
    trace: options.trace,
    keepSuccessTrace: options.keepSuccessTrace
  };
}

async function main(): Promise<void> {
  const program = new Command();
  program.name("notebooklm-exporter").description("NotebookLM 本地批量导出 CLI");

  applyCommonOptions(program.command("login").description("打开浏览器并保存登录态")).action(async (options: CommonCliFlags) => {
    await runLoginCommand(normalizeCommonOptions(options));
  });

  applyCommonOptions(program.command("scan").description("扫描全部 notebook 并写入状态库")).action(
    async (options: CommonCliFlags) => {
      await runScanCommand(normalizeCommonOptions(options));
    }
  );

  applyCommonOptions(program.command("export").description("导出所有已扫描 notebook"))
    .option("--url <url>", "只导出指定 notebook URL")
    .option("--limit <count>", "最多处理的 notebook 数量", (value) => Number(value))
    .action(async (options: CommonCliFlags) => {
      await runExportCommand({
        ...normalizeCommonOptions(options),
        url: options.url,
        limit: options.limit ? Number(options.limit) : undefined
      });
    });

  applyCommonOptions(program.command("resume").description("从未完成项继续导出"))
    .option("--url <url>", "只继续指定 notebook URL")
    .option("--limit <count>", "最多处理的 notebook 数量", (value) => Number(value))
    .action(async (options: CommonCliFlags) => {
      await runResumeCommand({
        ...normalizeCommonOptions(options),
        url: options.url,
        limit: options.limit ? Number(options.limit) : undefined
      });
    });

  applyCommonOptions(program.command("doctor").description("验证登录态与 selectors"))
    .option("--url <url>", "指定用于验证的 notebook URL")
    .option("--limit <count>", "最多诊断的 notebook 数量", (value) => Number(value))
    .action(async (options: CommonCliFlags) => {
      await runDoctorCommand({
        ...normalizeCommonOptions(options),
        url: options.url,
        limit: options.limit ? Number(options.limit) : undefined
      });
    });

  await program.parseAsync(process.argv);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
