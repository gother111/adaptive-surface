import { describe, expect, it } from "vitest";
import {
  defaultContextSources,
  defaultPersonalFileIndexPath,
  defaultTrustedFileRoots,
} from "@/lib/context-sources";

describe("portable context source defaults", () => {
  it("starts fresh installs without implicit local file access", () => {
    expect(defaultTrustedFileRoots).toEqual([]);
    expect(defaultPersonalFileIndexPath).toBe("");
    expect(defaultContextSources.find((source) => source.id === "local-files")).toMatchObject({
      status: "needs-path",
      detail: "Choose trusted folders and an optional index file. Nothing is scanned by default.",
    });
  });

  it("does not embed an owner-specific home directory", () => {
    expect(JSON.stringify({
      defaultTrustedFileRoots,
      defaultPersonalFileIndexPath,
      defaultContextSources,
    })).not.toMatch(/\/Users\//);
  });
});
