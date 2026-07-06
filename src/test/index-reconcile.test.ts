import { describe, expect, it } from "vitest";
import { shouldReconcileIndex } from "@/context-fabric/index-reconcile";
import { PermissionLevel } from "@/context-fabric/types";

function finder(level: PermissionLevel) {
  return { effectiveLevel: level, source: { adapter: "finder" } };
}

describe("index reconcile decision", () => {
  it("indexes granted finder sources that never ran", () => {
    expect(shouldReconcileIndex(finder(PermissionLevel.Metadata), null)).toBe(true);
    expect(
      shouldReconcileIndex(finder(PermissionLevel.Content), {
        status: "failed",
        lastSummary: null,
      }),
    ).toBe(true);
  });

  it("skips ungranted, non-finder, running, and already-indexed sources", () => {
    expect(shouldReconcileIndex(finder(PermissionLevel.Detected), null)).toBe(false);
    expect(
      shouldReconcileIndex(
        { effectiveLevel: PermissionLevel.Preview, source: { adapter: "calendar.eventkit" } },
        null,
      ),
    ).toBe(false);
    expect(
      shouldReconcileIndex(finder(PermissionLevel.Metadata), {
        status: "running",
        lastSummary: null,
      }),
    ).toBe(false);
    expect(
      shouldReconcileIndex(finder(PermissionLevel.Metadata), {
        status: "completed",
        lastSummary: {
          filesSeen: 10,
          indexed: 10,
          updated: 0,
          removed: 0,
          skipped: 0,
          truncated: false,
          durationMs: 5,
        },
      }),
    ).toBe(false);
  });
});
