import { describe, expect, it } from "vitest";
import {
  buildResumeBrief,
  captureContextCapsule,
  readContextResumeBrief,
  restoreWorkspaceSession,
  type ReversibleHistoryEntryV1,
  type SourceReferenceV1,
} from "@/context-capsules";
import type { WorkspaceSession } from "@/workspace/types";

function workspaceFixture(): WorkspaceSession {
  return {
    id: "workspace:test",
    active: true,
    primarySurfaceId: "surface:comparison",
    surfaces: [
      {
        id: "surface:sources",
        kind: "document",
        role: "supporting",
        zone: "leftRail",
        status: "active",
        createdAt: 10,
        updatedAt: 11,
        props: {
          path: "/private/launch-plan.md",
          excerpt: "Private source passage",
        },
      },
      {
        id: "surface:comparison",
        kind: "table",
        role: "primary",
        zone: "main",
        status: "active",
        createdAt: 12,
        updatedAt: 13,
        props: {
          to: "private@example.com",
          body: "Private draft body",
          recipient: "Private Person",
        },
      },
    ],
    currentGoal: "Choose a launch plan",
    mode: "reviewing",
    transcriptHistory: [
      { id: "utterance:1", text: "Sensitive spoken instruction", createdAt: 14 },
    ],
    recentContext: {
      rawMail: "Sensitive recent context",
      filePath: "/private/context.json",
    },
    debugVisible: true,
  };
}

describe("context capsules", () => {
  it("round-trips through JSON and restores a privacy-safe workspace shell", () => {
    const capsule = captureContextCapsule(workspaceFixture(), {
      capturedAt: 20,
      capsuleId: "capsule:launch",
      operation: "compare",
      semanticPlanId: "plan:launch",
      presentationId: "presentation:comparison",
      focusedSemanticId: "plan:b",
      selectedSemanticIds: ["plan:a", "plan:b"],
    });

    const parsed = JSON.parse(JSON.stringify(capsule));
    expect(parsed).toEqual(capsule);

    const restored = restoreWorkspaceSession(parsed);
    expect(restored.id).toBe("workspace:test");
    expect(restored.primarySurfaceId).toBe("surface:comparison");
    expect(restored.surfaces.map((surface) => surface.id)).toEqual([
      "surface:sources",
      "surface:comparison",
    ]);
    expect(restored.surfaces.every((surface) => Object.keys(surface.props).length === 0)).toBe(true);
    expect(restored.transcriptHistory).toEqual([]);
    expect(restored.recentContext).toEqual({});
    expect(restored.debugVisible).toBe(false);
  });

  it("retains only allowlisted metadata and redacts arbitrary content", () => {
    const sourceReferences = [
      {
        id: "source:budget",
        label: "Budget record",
        uri: "/private/budget.xlsx",
        excerpt: "Secret source excerpt",
      },
    ] as Array<SourceReferenceV1 & { uri: string; excerpt: string }>;
    const reversibleHistory = [
      {
        id: "history:1",
        actionId: "action:update-budget",
        label: "Updated budget assumption",
        completedAt: 18,
        rollbackId: "rollback:1",
        status: "available",
        payload: { body: "Secret rollback payload" },
      },
    ] as Array<ReversibleHistoryEntryV1 & { payload: { body: string } }>;

    const capsule = captureContextCapsule(workspaceFixture(), {
      capturedAt: 20,
      sourceReferences,
      reversibleHistory,
    });
    const serialized = JSON.stringify(capsule);

    expect(serialized).not.toContain("Sensitive spoken instruction");
    expect(serialized).not.toContain("Sensitive recent context");
    expect(serialized).not.toContain("Private draft body");
    expect(serialized).not.toContain("private@example.com");
    expect(serialized).not.toContain("/private/");
    expect(serialized).not.toContain("Secret source excerpt");
    expect(serialized).not.toContain("Secret rollback payload");
    expect(serialized).not.toContain('"props"');
    expect(serialized).not.toContain('"transcriptHistory"');
    expect(serialized).not.toContain('"recentContext"');
    expect(capsule.continuity.sourceReferences).toEqual([
      { id: "source:budget", label: "Budget record" },
    ]);
  });

  it("builds the exact three-part resumption brief", () => {
    const capsule = captureContextCapsule(workspaceFixture(), {
      capturedAt: 20,
      operation: "compare",
      nextIntendedAction: {
        id: "action:review-recommendation",
        label: "Review the updated recommendation",
      },
    });

    expect(buildResumeBrief(capsule, { sinceThen: "Finance revised the budget" })).toEqual({
      version: 1,
      youWere: 'You were: comparing information for "Choose a launch plan".',
      sinceThen: "Since then: Finance revised the budget.",
      next: "Next: Review the updated recommendation.",
    });
  });

  it("accepts only a bounded, capsule-matched store reconciliation brief", () => {
    const capsule = captureContextCapsule(workspaceFixture(), {
      capturedAt: 20,
      operation: "compare",
      nextIntendedAction: {
        id: "action:review-recommendation",
        label: "Review the updated recommendation",
      },
    });
    const baseline = buildResumeBrief(capsule);
    const reconciled = {
      ...baseline,
      sinceThen: "Since then: The saved approval preview expired.",
      next: "Next: Request a fresh approval preview.",
    };

    expect(readContextResumeBrief(reconciled, capsule)).toEqual(reconciled);
    expect(readContextResumeBrief({ ...reconciled, version: 2 }, capsule)).toBeNull();
    expect(readContextResumeBrief({ ...reconciled, injected: "extra" }, capsule)).toBeNull();
    expect(readContextResumeBrief({ ...reconciled, youWere: "You were: doing something else." }, capsule)).toBeNull();
    expect(readContextResumeBrief({ ...reconciled, sinceThen: "Changed without a semantic label." }, capsule)).toBeNull();
    expect(readContextResumeBrief({ ...reconciled, next: "Next: unsafe\u0000copy." }, capsule)).toBeNull();
    expect(readContextResumeBrief({ ...reconciled, next: `Next: ${"x".repeat(635)}` }, capsule)).toBeNull();
  });

  it("preserves pending approval IDs and reversible history metadata", () => {
    const capsule = captureContextCapsule(workspaceFixture(), {
      capturedAt: 20,
      pendingApprovalIds: ["approval:send", "approval:publish", "approval:send"],
      lastCompletedAction: {
        id: "action:compare",
        label: "Compared launch plans",
        completedAt: 19,
      },
      reversibleHistory: [
        {
          id: "history:criteria",
          actionId: "action:criteria",
          label: "Changed decision criteria",
          completedAt: 18,
          rollbackId: "rollback:criteria",
          status: "available",
        },
      ],
    });

    expect(capsule.continuity.pendingApprovalIds).toEqual([
      "approval:send",
      "approval:publish",
    ]);
    expect(capsule.continuity.lastCompletedAction?.id).toBe("action:compare");
    expect(capsule.continuity.reversibleHistory).toEqual([
      {
        id: "history:criteria",
        actionId: "action:criteria",
        label: "Changed decision criteria",
        completedAt: 18,
        rollbackId: "rollback:criteria",
        status: "available",
      },
    ]);
  });

  it("preserves stable surface, plan, presentation, focus, and selection IDs", () => {
    const capsule = captureContextCapsule(workspaceFixture(), {
      capturedAt: 20,
      semanticPlanId: "plan:launch",
      presentationId: "presentation:decision-table",
      focusedSemanticId: "criterion:cost",
      selectedSemanticIds: ["plan:b", "plan:a", "plan:b"],
      scopeLabels: ["September launch", "September launch"],
      filterLabels: ["Approved sources only"],
      assumptionLabels: ["Budget remains fixed"],
      unresolvedLabels: ["Confirm budget", "Confirm deadline", "Confirm budget"],
    });

    expect(capsule.workspace.primarySurfaceId).toBe("surface:comparison");
    expect(capsule.semantic).toEqual({
      operation: "compare",
      planId: "plan:launch",
      presentationId: "presentation:decision-table",
      focusedSemanticId: "criterion:cost",
      selectedSemanticIds: ["plan:b", "plan:a"],
    });
    expect(capsule.continuity.unresolvedLabels).toEqual([
      "Confirm budget",
      "Confirm deadline",
    ]);
    expect(capsule.continuity).toMatchObject({
      scopeLabels: ["September launch"],
      filterLabels: ["Approved sources only"],
      assumptionLabels: ["Budget remains fixed"],
    });
  });
});
