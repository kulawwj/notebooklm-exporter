import { describe, expect, it, vi } from "vitest";

vi.mock("../src/selectors/loadSelectors", () => ({
  findFirstMatching: vi.fn()
}));

import { isSignedIn } from "../src/browser/authGuard";
import { findFirstMatching } from "../src/selectors/loadSelectors";

const mockedFindFirstMatching = vi.mocked(findFirstMatching);

describe("isSignedIn", () => {
  it("returns false when signed-out indicator exists", async () => {
    mockedFindFirstMatching.mockResolvedValueOnce({} as never);

    await expect(
      isSignedIn(
        { url: () => "https://notebooklm.google.com/" } as never,
        {
          auth: {
            signedOutIndicators: [],
            signedInIndicators: []
          }
        } as never
      )
    ).resolves.toBe(false);
  });

  it("returns false when url matches NotebookLM but signed-in selectors do not match", async () => {
    mockedFindFirstMatching.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

    await expect(
      isSignedIn(
        { url: () => "https://notebooklm.google.com/" } as never,
        {
          auth: {
            signedOutIndicators: [],
            signedInIndicators: []
          }
        } as never
      )
    ).resolves.toBe(false);
  });

  it("returns true when signed-in indicator exists", async () => {
    mockedFindFirstMatching.mockResolvedValueOnce(null).mockResolvedValueOnce({} as never);

    await expect(
      isSignedIn(
        { url: () => "https://notebooklm.google.com/" } as never,
        {
          auth: {
            signedOutIndicators: [],
            signedInIndicators: []
          }
        } as never
      )
    ).resolves.toBe(true);
  });
});
