import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { writeJsonReport } from "../src/utils/report";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("writeJsonReport", () => {
  it("writes structured json report under the target directory", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "notebooklm-report-"));
    tempDirs.push(rootDir);

    const reportPath = await writeJsonReport(rootDir, "doctor", {
      status: "ok",
      details: {
        studioFound: true
      }
    });

    expect(path.basename(reportPath)).toMatch(/^doctor-\d{4}-\d{2}-\d{2}T.*Z\.json$/);

    const payload = JSON.parse(await readFile(reportPath, "utf8")) as {
      status: string;
      details: { studioFound: boolean };
    };
    expect(payload.status).toBe("ok");
    expect(payload.details.studioFound).toBe(true);
  });
});
