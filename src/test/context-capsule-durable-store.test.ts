import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePersistableContextCapsuleV1, type ContextCapsuleV1 } from "@/context-capsules";
import {
  durableContextCapsuleCheckpointId,
  useSurfaceStore,
} from "@/stores/useSurfaceStore";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import type { WorkspaceSession } from "@/workspace/types";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const privateSurfaceBody = "PRIVATE_DURABLE_SURFACE_BODY_5817";

function capsuleFixture(): ContextCapsuleV1 {
  return parsePersistableContextCapsuleV1(JSON.parse(readFileSync(
    resolve(repoRoot, "fixtures/context-capsules/v1/valid-minimal.json"),
    "utf8",
  )));
}

function durableCapsuleFixture(): ContextCapsuleV1 {
  return parsePersistableContextCapsuleV1(JSON.parse(readFileSync(
    resolve(repoRoot, "fixtures/context-capsules/v1/valid-durable-minimal.json"),
    "utf8",
  )));
}

function activeWorkspace(): WorkspaceSession {
  const capsule = capsuleFixture();
  return {
    id: capsule.workspace.sessionId,
    active: true,
    primarySurfaceId: capsule.workspace.primarySurfaceId,
    currentGoal: capsule.workspace.currentGoal,
    mode: capsule.workspace.mode,
    surfaces: capsule.workspace.surfaces.map((surface) => ({
      ...surface,
      props: { body: privateSurfaceBody, recipient: "private@example.com" },
    })),
    transcriptHistory: [{
      id: "utterance:private",
      text: "Private spoken instruction",
      createdAt: 990,
    }],
    recentContext: {
      unresolvedQuestions: ["Confirm revised cost"],
      assumptionLabels: ["Budget remains fixed"],
    },
    debugVisible: false,
  };
}

function resetStore() {
  useSurfaceStore.setState({
    workspaceSession: createInitialWorkspaceSession(),
    workspacePatches: [],
    workspaceGeneration: 0,
    contextCapsules: [],
    contextCapsuleSnapshots: {},
    lastResumedContextCapsuleId: null,
    objectives: [],
    activeObjectiveId: null,
    objectiveHistory: [],
    lastObjectiveRoutingDecision: null,
    workObjects: {},
    relevantContextObjectIds: [],
    foundationCommandMemory: {},
    foundationCommandRequestId: null,
    approvalPresentationAcknowledgement: null,
    lastCapabilityAction: null,
    lastApprovalRequired: false,
  });
}

describe("durable Context Capsule store boundary", () => {
  beforeEach(resetStore);
  afterEach(() => {
    vi.restoreAllMocks();
    resetStore();
  });

  it("creates a stable per-workspace privacy-bounded checkpoint without mutating same-launch history", () => {
    const workspace = activeWorkspace();
    useSurfaceStore.setState({ workspaceSession: workspace });
    const now = vi.spyOn(Date, "now");
    now.mockReturnValueOnce(2_000).mockReturnValueOnce(3_000);

    const first = useSurfaceStore.getState().createDurableContextCapsuleCheckpoint();
    const second = useSurfaceStore.getState().createDurableContextCapsuleCheckpoint();

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first?.id).toBe(durableContextCapsuleCheckpointId(workspace.id));
    expect(second?.id).toBe(first?.id);
    expect(first?.capturedAt).toBe(2_000);
    expect(second?.capturedAt).toBe(3_000);
    expect(new TextEncoder().encode(first?.id).byteLength).toBeLessThanOrEqual(128);
    expect(parsePersistableContextCapsuleV1(first)).toEqual(first);
    expect(JSON.stringify(first)).not.toContain(privateSurfaceBody);
    expect(JSON.stringify(first)).not.toContain("private@example.com");
    expect(JSON.stringify(first)).not.toContain("Private spoken instruction");
    expect(useSurfaceStore.getState()).toMatchObject({
      contextCapsules: [],
      contextCapsuleSnapshots: {},
    });
  });

  it("uses typed workflow and source vocabulary while the exact same-launch snapshot stays local", () => {
    const sentinels = {
      path: ["", "Users", "private", "capsule-plan.md"].join("/"),
      email: "recipient.secret@example.com",
      subject: "SUBJECT_SENTINEL_4142",
      messageId: "MESSAGE_ID_SENTINEL_8396",
    };
    const workspace: WorkspaceSession = {
      ...activeWorkspace(),
      id: `workspace:${sentinels.messageId}`,
      primarySurfaceId: `surface:${sentinels.messageId}`,
      currentGoal: `Send ${sentinels.subject} to ${sentinels.email}`,
      surfaces: [{
        ...activeWorkspace().surfaces[0]!,
        id: `surface:${sentinels.messageId}`,
        kind: "email_draft",
        props: {
          to: sentinels.email,
          subject: sentinels.subject,
          body: `Read ${sentinels.path}`,
        },
      }],
      recentContext: {
        scopeLabels: [sentinels.path],
        filterLabels: [sentinels.subject],
        assumptionLabels: [sentinels.email],
        unresolvedQuestions: [sentinels.messageId],
      },
    };
    const objective: ObjectiveFrame = {
      id: `objective:${sentinels.messageId}`,
      kind: "draft_email",
      status: "active",
      title: sentinels.subject,
      userGoal: `Send ${sentinels.subject} to ${sentinels.email}`,
      primarySurfaceId: workspace.primarySurfaceId ?? undefined,
      activeObjectIds: [`message:${sentinels.messageId}`],
      requiredContext: [{
        id: `source:${sentinels.messageId}`,
        source: "mail",
        reason: sentinels.path,
        status: "available",
      }],
      plannedActions: [{
        id: `action:${sentinels.email}`,
        capabilityId: "mail.draft",
        label: `Draft ${sentinels.subject}`,
        requiresApproval: false,
      }],
      completedActions: [],
      utterances: [],
      slots: { subject: sentinels.subject, recipient: sentinels.email },
      createdAt: 900,
      updatedAt: 1_000,
    };
    useSurfaceStore.setState({
      workspaceSession: workspace,
      objectives: [objective],
      activeObjectiveId: objective.id,
    });

    const durable = useSurfaceStore.getState().createDurableContextCapsuleCheckpoint();
    if (!durable) throw new Error("Expected a durable Context Capsule.");
    const serialized = JSON.stringify(durable);

    for (const sentinel of Object.values(sentinels)) {
      expect(serialized).not.toContain(sentinel);
    }
    expect(durable).toMatchObject({
      taskIdentity: {
        workflowObjectKind: "message",
        objectiveKind: "draft_email",
        itemCount: 1,
        hasMore: false,
        criterionKinds: [],
        sourceKinds: ["mail"],
        resumeMode: "orientation_requires_refresh",
      },
      workspace: {
        currentGoal: "Prepare an email",
        primarySurfaceId: "surface:durable:1",
      },
      semantic: { operation: "compose", planId: null },
      continuity: {
        nextIntendedAction: { id: "action:durable:next", label: "mail draft" },
        sourceReferences: [{ id: "source:durable:mail", label: "Mail" }],
      },
    });

    useSurfaceStore.getState().clearWorkspace();
    const sameLaunch = useSurfaceStore.getState().contextCapsules[0];
    if (!sameLaunch) throw new Error("Expected a same-launch Context Capsule.");
    const taskSwitchCaptures = useSurfaceStore.getState().readDurableContextCapsuleCaptures();
    expect(taskSwitchCaptures).toHaveLength(1);
    const taskSwitchDurable = taskSwitchCaptures[0]!;
    const serializedTaskSwitchDurable = JSON.stringify(taskSwitchDurable);
    for (const sentinel of Object.values(sentinels)) {
      expect(serializedTaskSwitchDurable).not.toContain(sentinel);
    }
    expect(taskSwitchDurable).toMatchObject({
      taskIdentity: {
        workflowObjectKind: "message",
        objectiveKind: "draft_email",
        itemCount: 1,
        hasMore: false,
        criterionKinds: [],
        sourceKinds: ["mail"],
        resumeMode: "orientation_requires_refresh",
      },
      workspace: { currentGoal: "Prepare an email", primarySurfaceId: "surface:durable:1" },
      semantic: { operation: "compose", planId: null },
      continuity: {
        nextIntendedAction: { id: "action:durable:next", label: "mail draft" },
        sourceReferences: [{ id: "source:durable:mail", label: "Mail" }],
      },
    });
    expect(taskSwitchDurable.id).not.toBe(sameLaunch.id);
    expect(JSON.stringify(sameLaunch)).toContain(sentinels.subject);
    expect(useSurfaceStore.getState().contextCapsuleSnapshots[sameLaunch.id]?.workspaceSession)
      .toEqual(workspace);
    expect(useSurfaceStore.getState().resumeContextCapsule(sameLaunch.id)).toBe(true);
    expect(useSurfaceStore.getState().workspaceSession).toEqual(expect.objectContaining({
      id: workspace.id,
      currentGoal: workspace.currentGoal,
      surfaces: workspace.surfaces,
    }));

    useSurfaceStore.getState().reconcileDeletedDurableContextCapsule(taskSwitchDurable.id);
    expect(useSurfaceStore.getState().contextCapsules).toEqual([]);
    expect(useSurfaceStore.getState().contextCapsuleSnapshots[sameLaunch.id]).toBeUndefined();
  });

  it("reconstructs durable input as a fresh semantic shell and removes any exact snapshot authority", () => {
    useSurfaceStore.setState({ workspaceSession: activeWorkspace() });
    useSurfaceStore.getState().clearWorkspace();
    const exactCapsule = useSurfaceStore.getState().contextCapsules[0];
    if (!exactCapsule) throw new Error("Expected an in-memory Context Capsule.");
    expect(useSurfaceStore.getState().contextCapsuleSnapshots[exactCapsule.id]).toBeDefined();

    expect(useSurfaceStore.getState().reconstructDurableContextCapsule(exactCapsule)).toBe(true);
    const restored = useSurfaceStore.getState();

    expect(restored.workspaceSession.surfaces).toHaveLength(1);
    expect(restored.workspaceSession.surfaces[0]?.props).toEqual({});
    expect(restored.workspaceSession.transcriptHistory).toEqual([]);
    expect(restored.contextCapsuleSnapshots[exactCapsule.id]).toBeUndefined();
    expect(restored.resumeContextCapsule(exactCapsule.id)).toBe(false);
    expect(restored.objectives).toEqual([]);
    expect(restored.workObjects).toEqual({});
    expect(restored.foundationCommandMemory).toEqual({});
    expect(restored.lastApprovalRequired).toBe(false);
    expect(restored.lastCapabilityAction).toBe("context-capsule:restored-durable-semantic");
    expect(restored.workspaceSession.recentContext.contextResumeBrief).toMatchObject({
      sinceThen: "Since then: Saved context was reopened; source freshness has not yet been checked.",
      next: "Next: Resolve the remaining open question.",
    });
    expect(JSON.stringify(restored.workspaceSession)).not.toContain(privateSurfaceBody);
  });

  it("renders a fixed-vocabulary orientation brief without reconstructing source props", () => {
    const fixture = durableCapsuleFixture();
    const durable = parsePersistableContextCapsuleV1({
      ...fixture,
      taskIdentity: {
        ...fixture.taskIdentity,
        itemCount: 3,
        criterionKinds: ["cost", "time", "risk", "stakeholder_input"],
        sourceKinds: ["mail", "files"],
      },
    });

    expect(useSurfaceStore.getState().reconstructDurableContextCapsule(durable)).toBe(true);
    const restored = useSurfaceStore.getState();

    expect(restored.workspaceSession.recentContext.contextResumeBrief).toEqual({
      version: 1,
      youWere: "You were: comparing 3 decision options by cost, time, risk, and stakeholder input; source refresh is required.",
      sinceThen: "Since then: Saved context was reopened; source freshness has not yet been checked.",
      next: "Next: Refresh permitted sources before continuing.",
    });
    expect(restored.workspaceSession.surfaces[0]?.props).toEqual({});
    expect(restored.objectives).toEqual([]);
    expect(restored.workObjects).toEqual({});
  });

  it("strictly rejects a non-contract durable payload instead of projecting it into validity", () => {
    const initialWorkspace = activeWorkspace();
    useSurfaceStore.setState({ workspaceSession: initialWorkspace });
    const unsafe = {
      ...capsuleFixture(),
      renderSnapshot: { body: privateSurfaceBody },
    } as unknown as ContextCapsuleV1;

    expect(useSurfaceStore.getState().reconstructDurableContextCapsule(unsafe)).toBe(false);
    expect(useSurfaceStore.getState().workspaceSession).toEqual(initialWorkspace);
    expect(useSurfaceStore.getState().lastResumedContextCapsuleId).toBeNull();
  });

  it("reconciles durable delete and clear with local capsule identity", () => {
    const first = capsuleFixture();
    const second = { ...first, id: "capsule:second", capturedAt: 2_000 };
    useSurfaceStore.setState({ contextCapsules: [first, second] });

    useSurfaceStore.getState().reconcileDeletedDurableContextCapsule(first.id);
    expect(useSurfaceStore.getState().contextCapsules.map((capsule) => capsule.id))
      .toEqual([second.id]);

    useSurfaceStore.getState().reconcileClearedDurableContextCapsules();
    expect(useSurfaceStore.getState()).toMatchObject({
      contextCapsules: [],
      contextCapsuleSnapshots: {},
      lastResumedContextCapsuleId: null,
    });
  });
});
