import { describe, expect, it } from "vitest";

import { buildNotebookCsv } from "../src/services/scanOutputs";

describe("buildNotebookCsv", () => {
  it("escapes commas, quotes and preserves column order", () => {
    const csv = buildNotebookCsv([
      {
        id: "nb_001",
        title: "标题, \"A\"",
        url: "https://notebooklm.google.com/notebook/abc"
      }
    ]);

    expect(csv).toBe(
      [
        "id,title,url",
        'nb_001,"标题, ""A""",https://notebooklm.google.com/notebook/abc'
      ].join("\n")
    );
  });
});
