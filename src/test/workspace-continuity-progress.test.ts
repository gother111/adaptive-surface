import { describe, expect, it } from "vitest";
import { deriveWorkspaceProgressLabel } from "@/components/workspace/workspace-continuity-progress";
import type { ObjectiveFrame } from "@/objectives/objective-types";

describe("workspace continuity progress", () => {
  it("prioritizes approvals and objective blockers over background execution state", () => {
    expect(label("active", "running", 2)).toBe("2 approvals pending");
    expect(label("needs_approval", "idle", 0)).toBe("Approval required");
    expect(label("blocked", "running", 0)).toBe("Blocked");
    expect(label("waiting_for_context", "idle", 0)).toBe("Waiting for context");
  });

  it("describes active control-plane work and bounded attention states", () => {
    expect(label("active", "routing", 0)).toBe("Routing work");
    expect(label("active", "running", 0)).toBe("Agent working");
    expect(label("active", "succeeded", 0)).toBe("Agent work complete");
    expect(label("active", "failed", 0)).toBe("Agent needs attention");
    expect(label("active", "timed_out", 0)).toBe("Agent timed out");
    expect(label("active", "fallback", 0)).toBe("Using fallback");
  });

  it("summarizes exact action evidence and stays quiet without meaningful progress", () => {
    expect(label("active", "idle", 0, 2, 1)).toBe("1 completed · 2 planned");
    expect(label("active", "idle", 0, 0, 1)).toBe("1 action completed");
    expect(label("active", "idle", 0, 2, 0)).toBe("2 actions planned");
    expect(label("active", "idle", 0)).toBeNull();
    expect(deriveWorkspaceProgressLabel({
      objective: null,
      controlPlanePhase: "idle",
      pendingApprovalCount: 0,
    })).toBeNull();
  });

  it("represents terminal and interrupted objective states directly", () => {
    expect(label("forming", "idle", 0)).toBe("Framing task");
    expect(label("paused", "idle", 0)).toBe("Paused");
    expect(label("completed", "idle", 0)).toBe("Completed");
    expect(label("active", "cancelled", 0)).toBe("Agent work cancelled");
  });
});

function label(
  status: ObjectiveFrame["status"],
  controlPlanePhase: Parameters<typeof deriveWorkspaceProgressLabel>[0]["controlPlanePhase"],
  pendingApprovalCount: number,
  plannedCount = 0,
  completedCount = 0,
) {
  return deriveWorkspaceProgressLabel({
    objective: {
      status,
      plannedActions: Array.from({ length: plannedCount }, (_, index) => ({
        id: `planned:${index}`,
        capabilityId: "mail.read" as never,
        label: `Planned ${index + 1}`,
        requiresApproval: false,
      })),
      completedActions: Array.from({ length: completedCount }, (_, index) => ({
        id: `completed:${index}`,
        capabilityId: "mail.read" as never,
        label: `Completed ${index + 1}`,
        completedAt: index + 1,
      })),
    },
    controlPlanePhase,
    pendingApprovalCount,
  });
}
