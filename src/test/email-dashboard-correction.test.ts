import { describe, expect, it } from "vitest";
import {
  appendEmailDashboardCorrection,
  createEmailDashboardCorrection,
  removeEmailDashboardCorrection,
} from "@/email-intelligence/corrections";

describe("email dashboard corrections", () => {
  it("records an instance-only correction by default and supports exact undo", () => {
    const correction = createEmailDashboardCorrection({
      correctionId: "correction-1",
      dashboardId: "dashboard-1",
      dashboardRevision: 2,
      threadId: "thread-1",
      kind: "importance_up",
      targetLaneId: "attention_now",
      createdAtMs: 100,
    });

    expect(correction.generalization).toBe("instance_only");
    expect(correction.confirmedRule).toBe(false);

    const saved = appendEmailDashboardCorrection([], correction);
    expect(saved).toEqual([correction]);
    expect(removeEmailDashboardCorrection(saved, correction.correctionId)).toEqual([]);
  });
});
