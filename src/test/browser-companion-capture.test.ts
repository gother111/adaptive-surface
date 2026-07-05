import { describe, expect, it } from "vitest";
import {
  createBoundedTextSnapshot,
  MAX_TEXT_SNAPSHOT_CHARS,
  shouldStripElementTag,
} from "../../adaptive-surface-browser/src/capture";

describe("browser companion capture helpers", () => {
  it("normalizes and bounds visible text chunks", () => {
    expect(createBoundedTextSnapshot(["  Hello   world  ", "", "Second line"], 23)).toBe("Hello world\nSecond line");
    expect(createBoundedTextSnapshot(["a".repeat(MAX_TEXT_SNAPSHOT_CHARS + 100)])).toHaveLength(MAX_TEXT_SNAPSHOT_CHARS);
  });

  it("marks non-content DOM tags for stripping", () => {
    expect(shouldStripElementTag("script")).toBe(true);
    expect(shouldStripElementTag("STYLE")).toBe(true);
    expect(shouldStripElementTag("nav")).toBe(true);
    expect(shouldStripElementTag("footer")).toBe(true);
    expect(shouldStripElementTag("main")).toBe(false);
  });
});
