import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { toFileTimestamp } from "./time";

export async function writeJsonReport(reportDir: string, prefix: string, payload: unknown): Promise<string> {
  await mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `${prefix}-${toFileTimestamp()}.json`);
  await writeFile(reportPath, JSON.stringify(payload, null, 2), "utf8");
  return reportPath;
}
