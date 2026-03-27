import { describe, expect, it } from "vitest";

import { sanitizePathSegment } from "../src/utils/sanitizePath";

describe("sanitizePathSegment", () => {
  it("replaces invalid Windows characters", () => {
    expect(sanitizePathSegment('Project: "Q1" / Export?')).toBe("Project_ _Q1_ _ Export_");
  });

  it("protects reserved device names", () => {
    expect(sanitizePathSegment("CON")).toBe("CON_file");
  });

  it("falls back when input is empty", () => {
    expect(sanitizePathSegment("   ")).toBe("untitled");
  });
});
