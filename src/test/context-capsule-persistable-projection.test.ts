import { describe, expect, it } from "vitest";
import {
  DURABLE_CONTEXT_CAPSULE_MAX_ITEMS,
  DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES,
  captureContextCapsule,
  parsePersistableContextCapsuleV1,
  preparePersistableContextCapsuleV1,
} from "@/context-capsules";
import type { WorkspaceSession } from "@/workspace/types";
import type { CompilerComparisonV1 } from "@/surface-compiler";

function workspaceWithSurfaces(count: number): WorkspaceSession {
  const surfaces: WorkspaceSession["surfaces"] = [
    {
      id: "surface:debug",
      kind: "intent_debug",
      role: "debug",
      zone: "overlay",
      status: "hidden",
      createdAt: 1,
      updatedAt: 1,
      props: { privateDebugState: "must remain outside the capsule" },
    },
    ...Array.from({ length: Math.max(0, count - 2) }, (_, index) => ({
      id: `surface:support:${index + 1}`,
      kind: "document" as const,
      role: "supporting" as const,
      zone: "leftRail" as const,
      status: "active" as const,
      createdAt: index + 2,
      updatedAt: index + 2,
      props: { privateBody: `Private support ${index + 1}` },
    })),
    {
      id: "surface:primary",
      kind: "table",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: count,
      updatedAt: count,
      props: { privateBody: "Private primary state" },
    },
  ];

  return {
    id: "workspace:persistable-projection",
    active: true,
    primarySurfaceId: "surface:primary",
    surfaces,
    currentGoal: "x".repeat(161),
    mode: "reviewing",
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
}

describe("persistable Context Capsule projection", () => {
  it("preserves the primary and meaningful support while bounding every collection", () => {
    const workspace = workspaceWithSurfaces(9);
    const emojiBoundary = `${"a".repeat(159)}😀tail`;
    const capsule = captureContextCapsule(workspace, {
      capturedAt: 1_000,
      capsuleId: "capsule:persistable-projection",
      operation: "compare",
      focusedSemanticId: "surface:primary",
      selectedSemanticIds: Array.from({ length: 9 }, (_, index) => `selection:${index}`),
      scopeLabels: [emojiBoundary, ...Array.from({ length: 8 }, (_, index) => `Scope ${index}`)],
      filterLabels: Array.from({ length: 9 }, (_, index) => `Filter ${index}`),
      assumptionLabels: Array.from({ length: 9 }, (_, index) => `Assumption ${index}`),
      unresolvedLabels: Array.from({ length: 9 }, (_, index) => `Question ${index}`),
      sourceReferences: Array.from({ length: 9 }, (_, index) => ({
        id: `source:${index}`,
        label: `Source ${index}`,
      })),
      pendingApprovalIds: Array.from({ length: 9 }, (_, index) => `approval:${index}`),
      reversibleHistory: Array.from({ length: 9 }, (_, index) => ({
        id: `history:${index}`,
        actionId: `action:${index}`,
        label: `History ${index}`,
        completedAt: index,
        rollbackId: `rollback:${index}`,
        status: "available" as const,
      })),
    });
    const original = structuredClone(capsule);

    const projected = preparePersistableContextCapsuleV1(capsule);

    expect(capsule).toEqual(original);
    expect(parsePersistableContextCapsuleV1(projected)).toEqual(projected);
    expect(projected.workspace.surfaces).toHaveLength(DURABLE_CONTEXT_CAPSULE_MAX_ITEMS);
    expect(projected.workspace.surfaces.map((surface) => surface.id)).toEqual(
      Array.from({ length: 8 }, (_, index) => `surface:durable:${index + 1}`),
    );
    expect(projected.workspace.primarySurfaceId).toBe("surface:durable:8");
    expect(projected.workspace.currentGoal).toBe("Compare available information");
    expect(projected.taskIdentity).toEqual({
      workflowObjectKind: "artifact",
      objectiveKind: "unknown",
      itemCount: 0,
      hasMore: false,
      criterionKinds: [],
      sourceKinds: [],
      resumeMode: "orientation_requires_refresh",
    });
    expect(projected.continuity.scopeLabels).toEqual(["Workspace scope retained"]);

    for (const collection of [
      projected.semantic.selectedSemanticIds,
      projected.continuity.scopeLabels,
      projected.continuity.filterLabels,
      projected.continuity.assumptionLabels,
      projected.continuity.unresolvedLabels,
      projected.continuity.sourceReferences,
      projected.continuity.pendingApprovalIds,
      projected.continuity.reversibleHistory,
    ]) {
      expect(collection.length).toBeLessThanOrEqual(DURABLE_CONTEXT_CAPSULE_MAX_ITEMS);
    }
  });

  it("compacts lower-priority continuity labels when bounded input still exceeds 32 KiB", () => {
    const workspace = {
      ...workspaceWithSurfaces(2),
      currentGoal: "😀".repeat(160),
    };
    const maximumLabels = Array.from(
      { length: 8 },
      (_, index) => `${String.fromCharCode(65 + index)}${"😀".repeat(159)}`,
    );
    const capsule = captureContextCapsule(workspace, {
      capturedAt: 1_000,
      capsuleId: "capsule:plaintext-budget",
      scopeLabels: maximumLabels,
      filterLabels: maximumLabels,
      assumptionLabels: maximumLabels,
      unresolvedLabels: maximumLabels,
      lastCompletedAction: {
        id: "action:completed",
        label: maximumLabels[0],
        completedAt: 900,
      },
      nextIntendedAction: {
        id: "action:next",
        label: maximumLabels[1],
      },
      sourceReferences: maximumLabels.map((label, index) => ({
        id: `source:${index}`,
        label,
      })),
      reversibleHistory: maximumLabels.map((label, index) => ({
        id: `history:${index}`,
        actionId: `action:${index}`,
        label,
        completedAt: index,
        rollbackId: `rollback:${index}`,
        status: "available" as const,
      })),
    });
    const encoder = new TextEncoder();

    expect(encoder.encode(JSON.stringify(capsule)).byteLength)
      .toBeGreaterThan(DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES);

    const projected = preparePersistableContextCapsuleV1(capsule);

    expect(encoder.encode(JSON.stringify(projected)).byteLength)
      .toBeLessThanOrEqual(DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES);
    expect(projected.workspace.currentGoal).toBe("Compare available information");
    expect(parsePersistableContextCapsuleV1(projected)).toEqual(projected);
  });

  it("projects arbitrary user and source semantics into a closed vocabulary", () => {
    const sentinels = {
      path: ["", "Users", "private", "launch-plan.md"].join("/"),
      email: "casey.private@example.com",
      subject: "SUBJECT_SECRET_6174",
      messageId: "MESSAGE_ID_SECRET_9021",
    };
    const workspace: WorkspaceSession = {
      ...workspaceWithSurfaces(2),
      id: `workspace:${sentinels.path}`,
      primarySurfaceId: `surface:${sentinels.messageId}`,
      currentGoal: `Email ${sentinels.email} about ${sentinels.subject}`,
      surfaces: [{
        ...workspaceWithSurfaces(2).surfaces.at(-1)!,
        id: `surface:${sentinels.messageId}`,
      }],
      recentContext: {},
    };
    const capsule = captureContextCapsule(workspace, {
      capturedAt: 1_000,
      capsuleId: "context-capsule:checkpoint:0123456789abcdef",
      operation: "compose",
      semanticPlanId: `plan:${sentinels.subject}`,
      presentationId: `surface:${sentinels.messageId}`,
      focusedSemanticId: `message:${sentinels.messageId}`,
      selectedSemanticIds: [
        `message:${sentinels.messageId}`,
        `recipient:${sentinels.email}`,
      ],
      scopeLabels: [sentinels.path],
      filterLabels: [sentinels.subject],
      assumptionLabels: [sentinels.email],
      unresolvedLabels: [sentinels.messageId],
      lastCompletedAction: {
        id: `action:${sentinels.messageId}`,
        label: `Opened ${sentinels.subject}`,
        completedAt: 900,
      },
      nextIntendedAction: {
        id: `action:${sentinels.email}`,
        label: `Send ${sentinels.subject} to ${sentinels.email}`,
      },
      sourceReferences: [{
        id: `source:${sentinels.messageId}`,
        label: sentinels.path,
      }],
      pendingApprovalIds: [`approval:${sentinels.email}`],
      reversibleHistory: [{
        id: `history:${sentinels.messageId}`,
        actionId: `action:${sentinels.email}`,
        label: `Restore ${sentinels.subject}`,
        completedAt: 800,
        rollbackId: `rollback:${sentinels.path}`,
        status: "available",
      }],
    });

    const projected = preparePersistableContextCapsuleV1(capsule, {
      objectiveKind: "draft_email",
      contextSources: ["mail", "files"],
    });
    const serialized = JSON.stringify(projected);

    for (const sentinel of Object.values(sentinels)) {
      expect(serialized).not.toContain(sentinel);
    }
    expect(projected).toMatchObject({
      id: "context-capsule:checkpoint:0123456789abcdef",
      taskIdentity: {
        workflowObjectKind: "message",
        objectiveKind: "draft_email",
        itemCount: 0,
        hasMore: false,
        criterionKinds: [],
        sourceKinds: ["mail", "files"],
        resumeMode: "orientation_requires_refresh",
      },
      workspace: {
        sessionId: "workspace:durable-checkpoint:0123456789abcdef",
        currentGoal: "Prepare an email",
        primarySurfaceId: "surface:durable:1",
      },
      semantic: {
        operation: "compose",
        planId: null,
        presentationId: "surface:durable:1",
        focusedSemanticId: null,
        selectedSemanticIds: [],
      },
      continuity: {
        scopeLabels: ["Workspace scope retained"],
        filterLabels: ["Filters were active"],
        assumptionLabels: ["Assumptions need review"],
        unresolvedLabels: ["Open questions remain"],
        lastCompletedAction: {
          id: "action:durable:completed",
          label: "Previous step completed",
        },
        nextIntendedAction: {
          id: "action:durable:next",
          label: "mail draft",
        },
        sourceReferences: [
          { id: "source:durable:mail", label: "Mail" },
          { id: "source:durable:files", label: "Files" },
        ],
        pendingApprovalIds: ["approval:durable:1"],
        reversibleHistory: [{
          id: "history:durable:1",
          actionId: "action:durable:history:1",
          label: "Reversible action",
          rollbackId: "rollback:durable:1",
        }],
      },
    });
    expect(parsePersistableContextCapsuleV1(projected)).toEqual(projected);
  });

  it("derives a useful closed task identity from validated compiler metadata only", () => {
    const capsule = captureContextCapsule(workspaceWithSurfaces(2), {
      capturedAt: 1_000,
      capsuleId: "context-capsule:checkpoint:0123456789abcdef",
      operation: "compare",
    });
    const comparison = privateComparison("Casey", "ORBIT", "casey.private@example.com");

    const projected = preparePersistableContextCapsuleV1(capsule, {
      objectiveKind: "compare_options",
      contextSources: ["mail", "files"],
      compilerWorkflowObjectKind: "decision",
      compilerComparison: comparison,
    });

    expect(projected.taskIdentity).toEqual({
      workflowObjectKind: "decision",
      objectiveKind: "compare_options",
      itemCount: 3,
      hasMore: false,
      criterionKinds: ["cost", "time", "risk", "stakeholder_input"],
      sourceKinds: ["mail", "files"],
      resumeMode: "orientation_requires_refresh",
    });
    const serialized = JSON.stringify(projected.taskIdentity);
    expect(serialized).not.toContain("Casey");
    expect(serialized).not.toContain("ORBIT");
    expect(serialized).not.toContain("casey.private@example.com");
  });

  it("makes private source and object variations observationally identical", () => {
    const capsule = captureContextCapsule(workspaceWithSurfaces(2), {
      capturedAt: 1_000,
      capsuleId: "context-capsule:checkpoint:0123456789abcdef",
      operation: "compare",
    });
    const first = preparePersistableContextCapsuleV1(capsule, {
      objectiveKind: "compare_options",
      contextSources: ["mail"],
      compilerWorkflowObjectKind: "decision",
      compilerComparison: privateComparison(
        "Casey",
        "ORBIT",
        "casey.private@example.com",
      ),
    });
    const second = preparePersistableContextCapsuleV1(capsule, {
      objectiveKind: "compare_options",
      contextSources: ["mail"],
      compilerWorkflowObjectKind: "decision",
      compilerComparison: privateComparison(
        "Morgan",
        "NIGHTFALL",
        "morgan.secret@example.net",
      ),
    });

    expect(first.taskIdentity).toEqual(second.taskIdentity);
  });

  it("maps arbitrary keyword-containing criterion IDs to the same non-revealing category", () => {
    const capsule = captureContextCapsule(workspaceWithSurfaces(2), {
      capturedAt: 1_000,
      capsuleId: "context-capsule:checkpoint:0123456789abcdef",
      operation: "compare",
    });
    const first = preparePersistableContextCapsuleV1(capsule, {
      objectiveKind: "compare_options",
      compilerWorkflowObjectKind: "decision",
      compilerComparison: privateComparison(
        "Casey",
        "ORBIT",
        "casey@example.com",
        "private-budget-status-orbit",
      ),
    });
    const second = preparePersistableContextCapsuleV1(capsule, {
      objectiveKind: "compare_options",
      compilerWorkflowObjectKind: "decision",
      compilerComparison: privateComparison(
        "Morgan",
        "NIGHTFALL",
        "morgan@example.net",
        "private-cost-status-nightfall",
      ),
    });

    expect(first.taskIdentity).toEqual(second.taskIdentity);
    expect(first.taskIdentity?.criterionKinds).toEqual([
      "time",
      "risk",
      "stakeholder_input",
      "other",
    ]);
  });

  it("preserves a validated closed task identity when a durable capsule is reprojected", () => {
    const capsule = captureContextCapsule(workspaceWithSurfaces(2), {
      capturedAt: 1_000,
      capsuleId: "context-capsule:checkpoint:0123456789abcdef",
      operation: "compare",
    });
    const projected = preparePersistableContextCapsuleV1(capsule, {
      objectiveKind: "compare_options",
      contextSources: ["mail", "files"],
      compilerWorkflowObjectKind: "decision",
      compilerComparison: privateComparison("Casey", "ORBIT", "casey@example.com"),
    });

    const reprojected = preparePersistableContextCapsuleV1(projected);

    expect(reprojected.taskIdentity).toEqual(projected.taskIdentity);
  });
});

function privateComparison(
  personName: string,
  codename: string,
  email: string,
  costCriterionId = "cost",
): CompilerComparisonV1 {
  return {
    criteria: [
      criterion(costCriterionId, `Cost for ${codename}`, "number", "minimize", 1),
      criterion("deadline", `Deadline for ${personName}`, "date", "minimize", 1),
      criterion("risk", `${codename} risk`, "risk", "minimize", 1),
      criterion("stakeholder_input", `${personName}'s position`, "text", "informational", 0),
    ],
    alternatives: Array.from({ length: 3 }, (_, index) => ({
      id: `option:${codename.toLowerCase()}:${index}`,
      label: `${codename} ${index + 1} for ${email}`,
      values: {
        [costCriterionId]: 100 + index,
        deadline: `2026-09-${String(index + 1).padStart(2, "0")}`,
        risk: index === 0 ? "low" : "medium",
        stakeholder_input: email,
      },
    })),
  };
}

function criterion(
  id: string,
  label: string,
  valueType: "number" | "date" | "risk" | "text",
  direction: "minimize" | "maximize" | "informational",
  weight: number,
): CompilerComparisonV1["criteria"][number] {
  return {
    id,
    label,
    valueType,
    direction,
    weight,
    hardMinimum: null,
    hardMaximum: null,
  };
}
