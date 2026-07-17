import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultContextSources } from "@/lib/context-sources";
import { parsePersistableContextCapsuleV1 } from "@/context-capsules";
import type { PendingApproval } from "@/local-context/work-command-types";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import type { WorkObject } from "@/work-objects/work-object-types";
import type { WorkspaceSession } from "@/workspace/types";

const revokedFileSecret = "REVOKED_FILE_SECRET_8472";
const revokedConnectorSecret = "REVOKED_CONNECTOR_SECRET_5109";

const exactPendingApproval: PendingApproval = {
  kind: "create_reminder",
  referentId: "surface:approval-b",
  previewRevision: "approval-preview:create_reminder:context-b",
  request: { title: "Review context B", dueAt: "tomorrow at 10:00 AM" },
  utterance: "Create a reminder to review context B tomorrow",
};

const approvalWorkspaceB: WorkspaceSession = {
  id: "workspace:context-b",
  active: true,
  primarySurfaceId: exactPendingApproval.referentId,
  surfaces: [{
    id: exactPendingApproval.referentId,
    kind: "approval",
    role: "temporary",
    zone: "bottomDock",
    status: "active",
    createdAt: 20,
    updatedAt: 21,
    props: {
      title: "Approval required",
      status: "needs_approval",
      adapter: exactPendingApproval.kind,
      approval: {
        actionId: exactPendingApproval.kind,
        label: "create reminder",
        previewRevision: exactPendingApproval.previewRevision,
        preview: exactPendingApproval.request,
      },
    },
  }],
  currentGoal: "Review context B",
  mode: "reviewing",
  transcriptHistory: [],
  recentContext: {},
  debugVisible: false,
};

const staleEmailPendingApproval: PendingApproval = {
  kind: "open_mail_compose",
  referentId: "workspace-email-draft",
  previewRevision: "approval-preview:open_mail_compose:stale",
  request: {
    to: "reviewer@example.com",
    subject: "Launch review",
    body: "Please review the launch plan.",
  },
  utterance: "Send the launch review email",
};

const mismatchedEmailApprovalWorkspace: WorkspaceSession = {
  id: "workspace:mismatched-email-approval",
  active: true,
  primarySurfaceId: staleEmailPendingApproval.referentId,
  surfaces: [{
    id: staleEmailPendingApproval.referentId,
    kind: "email_draft",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 30,
    updatedAt: 31,
    props: {
      ...staleEmailPendingApproval.request,
      tone: "warm",
      approval: {
        actionId: "open_mail_compose",
        previewRevision: "approval-preview:open_mail_compose:visible",
      },
    },
  }],
  currentGoal: "Send the launch review email",
  mode: "drafting",
  transcriptHistory: [],
  recentContext: {},
  debugVisible: false,
};

const privateWorkspace: WorkspaceSession = {
  id: "workspace:capsule-store",
  active: true,
  primarySurfaceId: "surface:decision",
  surfaces: [
    {
      id: "surface:decision",
      kind: "table",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 10,
      updatedAt: 11,
      props: {
        title: "Launch options",
        privateBody: "Do not serialize this content",
        recipient: "private@example.com",
      },
    },
  ],
  currentGoal: "Choose a launch plan",
  mode: "reviewing",
  transcriptHistory: [
    { id: "utterance:private", text: "Sensitive spoken instruction", createdAt: 12 },
  ],
  recentContext: {
    unresolvedQuestions: ["Confirm revised budget"],
    scopeLabels: ["September launch"],
    filterLabels: ["Active plans"],
    assumptionLabels: ["Budget is fixed"],
    reversibleHistory: [{
      id: "history:criteria",
      actionId: "action:criteria",
      label: "Changed decision criteria",
      completedAt: 9,
      rollbackId: "rollback:criteria",
      status: "available",
      privatePayload: "must not be retained",
    }],
    privatePath: "/private/launch-plan.xlsx",
  },
  debugVisible: false,
};

const appleDerivedDraftWorkspace: WorkspaceSession = {
  ...privateWorkspace,
  id: "workspace:apple-capsule",
  primarySurfaceId: "surface:calendar-draft",
  surfaces: [
    {
      ...privateWorkspace.surfaces[0],
      id: "surface:calendar-draft",
      kind: "email_draft",
      props: {
        to: "private@example.com",
        subject: "Follow up after calendar meeting",
        body: "Private Calendar-derived draft content",
        tone: "warm",
        sourceChips: ["Calendar"],
      },
    },
  ],
};

const trustedFileWorkspace: WorkspaceSession = {
  ...privateWorkspace,
  id: "workspace:trusted-file-capsule",
  primarySurfaceId: "foundation-file_detail",
  surfaces: [
    {
      ...privateWorkspace.surfaces[0],
      id: "foundation-file_detail",
      kind: "file_detail",
      props: {
        title: "private-plan.md",
        status: "available",
        command: "Summarize the selected file",
        adapter: "read_local_file",
        detail: { path: "/trusted/project/private-plan.md" },
        body: revokedFileSecret,
      },
    },
  ],
  recentContext: {
    file_detail: {
      adapter: "read_local_file",
      path: "/trusted/project/private-plan.md",
      body: revokedFileSecret,
    },
  },
};

const trustedFileObject: WorkObject = {
  id: "file:private-plan",
  kind: "file",
  source: "finder",
  title: "private-plan.md",
  contentPreview: revokedFileSecret,
  confidence: 1,
  createdAt: 10,
  updatedAt: 11,
  metadata: {
    path: "/trusted/project/private-plan.md",
    trustedRoot: "/trusted/project",
  },
};

const trustedFileObjective: ObjectiveFrame = {
  id: "objective:trusted-file",
  kind: "summarize_file",
  status: "active",
  title: "Summarize a selected file",
  userGoal: "Summarize the selected file",
  primarySurfaceId: "foundation-file_detail",
  activeObjectIds: [trustedFileObject.id],
  requiredContext: [{
    id: "context:trusted-file",
    source: "files",
    reason: "The selected file is required",
    status: "available",
  }],
  plannedActions: [],
  completedActions: [],
  utterances: [],
  slots: {
    fileEvidence: {
      adapter: "read_local_file",
      path: "/trusted/project/private-plan.md",
      body: revokedFileSecret,
    },
    userPreference: "Keep the summary concise",
  },
  createdAt: 10,
  updatedAt: 11,
};

function objectiveFixture(overrides: Partial<ObjectiveFrame> = {}): ObjectiveFrame {
  return {
    id: "objective:capsule-fidelity",
    kind: "unknown",
    status: "active",
    title: "Capsule fidelity",
    userGoal: "Preserve the current cognitive state",
    primarySurfaceId: privateWorkspace.primarySurfaceId ?? undefined,
    activeObjectIds: [],
    requiredContext: [],
    plannedActions: [],
    completedActions: [],
    utterances: [],
    slots: {},
    createdAt: 10,
    updatedAt: 11,
    ...overrides,
  };
}

function manualTaskObject(id: string): WorkObject {
  return {
    id,
    kind: "task",
    source: "manual",
    title: id,
    confidence: 1,
    createdAt: 10,
    updatedAt: 11,
    metadata: {},
  };
}

function resetCapsuleState() {
  useSurfaceStore.setState({
    workspaceSession: createInitialWorkspaceSession(),
    contextCapsules: [],
    contextCapsuleSnapshots: {},
    lastResumedContextCapsuleId: null,
    activeObjectiveId: null,
    objectives: [],
    objectiveHistory: [],
    relevantContextObjectIds: [],
    workObjects: {},
    workspacePatches: [],
    lastRoutedAction: null,
    foundationCommandMemory: {},
    lastCapabilityAction: null,
    lastApprovalRequired: false,
    surfaceDensity: "standard",
    surfaceDensityPreference: null,
  });
  useSurfaceStore.getState().updateSettings({
    appleScriptEnabled: false,
    trustedFileRoots: [],
    personalFileIndexPath: "",
    contextSources: defaultContextSources.map((source) => ({ ...source })),
  });
}

describe("Context Capsule store lifecycle", () => {
  beforeEach(resetCapsuleState);
  afterEach(resetCapsuleState);

  it("captures a redacted capsule, clears the workspace, and resumes the exact in-memory surface", () => {
    useSurfaceStore.setState({
      workspaceSession: privateWorkspace,
    });
    useSurfaceStore.getState().setSurfaceDensity("dense");

    useSurfaceStore.getState().clearWorkspace();
    const cleared = useSurfaceStore.getState();
    const capsule = cleared.contextCapsules[0];

    expect(cleared.workspaceSession.surfaces).toEqual([]);
    expect(cleared.surfaceDensity).toBe("dense");
    expect(cleared.surfaceDensityPreference).toBe("dense");
    expect(capsule).toBeDefined();
    expect(parsePersistableContextCapsuleV1(capsule)).toEqual(capsule);
    expect(capsule.continuity.unresolvedLabels).toEqual(["Confirm revised budget"]);
    expect(capsule.continuity).toMatchObject({
      scopeLabels: ["September launch"],
      filterLabels: ["Active plans"],
      assumptionLabels: ["Budget is fixed"],
      reversibleHistory: [{
        id: "history:criteria",
        actionId: "action:criteria",
        label: "Changed decision criteria",
        completedAt: 9,
        rollbackId: "rollback:criteria",
        status: "available",
      }],
    });

    const serializedCapsule = JSON.stringify(capsule);
    expect(serializedCapsule).not.toContain("Do not serialize this content");
    expect(serializedCapsule).not.toContain("private@example.com");
    expect(serializedCapsule).not.toContain("Sensitive spoken instruction");
    expect(serializedCapsule).not.toContain("/private/");
    expect(serializedCapsule).not.toContain("must not be retained");

    expect(useSurfaceStore.getState().resumeContextCapsule(capsule.id)).toBe(true);
    const resumed = useSurfaceStore.getState();
    expect(resumed.workspaceSession.surfaces[0]?.props).toEqual(privateWorkspace.surfaces[0].props);
    expect(resumed.workspaceSession.recentContext.contextResumeBrief).toMatchObject({
      youWere: expect.stringContaining("Choose a launch plan"),
      sinceThen: "Since then: No new changes were recorded.",
      next: "Next: Resolve the remaining open question.",
    });
    expect(resumed.lastResumedContextCapsuleId).toBe(capsule.id);
    expect(resumed.lastCapabilityAction).toBe("context-capsule:restored-in-memory");
  });

  it("bounds durable semantics without reducing the exact same-launch snapshot", () => {
    const emojiBoundary = `${"a".repeat(159)}😀tail`;
    const oversizedWorkspace: WorkspaceSession = {
      ...privateWorkspace,
      primarySurfaceId: "surface:primary-nine",
      currentGoal: "x".repeat(161),
      surfaces: [
        {
          ...privateWorkspace.surfaces[0],
          id: "surface:debug-one",
          role: "debug",
          status: "hidden",
        },
        ...Array.from({ length: 7 }, (_, index) => ({
          ...privateWorkspace.surfaces[0],
          id: `surface:support-${index + 1}`,
          role: "supporting" as const,
          props: { privateBody: `Support ${index + 1}` },
        })),
        {
          ...privateWorkspace.surfaces[0],
          id: "surface:primary-nine",
          props: { privateBody: "Exact primary state" },
        },
      ],
      recentContext: {
        ...privateWorkspace.recentContext,
        scopeLabels: [emojiBoundary],
      },
    };
    useSurfaceStore.setState({ workspaceSession: oversizedWorkspace });

    const durableCapsule = useSurfaceStore.getState().createDurableContextCapsuleCheckpoint();
    if (!durableCapsule) throw new Error("Expected a durable Context Capsule projection.");
    expect(parsePersistableContextCapsuleV1(durableCapsule)).toEqual(durableCapsule);
    expect(durableCapsule.workspace.surfaces).toHaveLength(8);
    expect(durableCapsule.workspace.surfaces.map((surface) => surface.id)).toContain(
      "surface:durable:8",
    );
    expect(durableCapsule.workspace.currentGoal).toBe("Compare available information");
    expect(durableCapsule.continuity.scopeLabels).toEqual(["Workspace scope retained"]);

    useSurfaceStore.getState().clearWorkspace();
    const capsule = useSurfaceStore.getState().contextCapsules[0];
    if (!capsule) throw new Error("Expected same-launch Context Capsule.");

    expect(capsule.workspace.surfaces).toHaveLength(9);
    expect(capsule.workspace.surfaces.map((surface) => surface.id)).toContain(
      "surface:primary-nine",
    );
    expect(capsule.workspace.currentGoal).toBe(oversizedWorkspace.currentGoal);
    expect(capsule.continuity.scopeLabels).toEqual([emojiBoundary]);

    expect(useSurfaceStore.getState().resumeContextCapsule(capsule.id)).toBe(true);
    const resumed = useSurfaceStore.getState();
    expect(resumed.workspaceSession.surfaces).toHaveLength(9);
    expect(resumed.workspaceSession.surfaces.find((surface) => (
      surface.id === "surface:primary-nine"
    ))?.props).toEqual({ privateBody: "Exact primary state" });
  });

  it("fails closed when no in-memory snapshot exists", () => {
    expect(useSurfaceStore.getState().resumeContextCapsule("context-capsule:missing")).toBe(false);
    expect(useSurfaceStore.getState().workspaceSession.surfaces).toEqual([]);
  });

  it("captures the active context before completing its objective", () => {
    const objective = objectiveFixture({
      id: "objective:complete-with-context",
      kind: "compare_options",
    });
    useSurfaceStore.setState({
      workspaceSession: privateWorkspace,
      objectives: [objective],
      activeObjectiveId: objective.id,
    });

    useSurfaceStore.getState().completeObjective(objective.id);
    const completed = useSurfaceStore.getState();

    expect(completed.activeObjectiveId).toBeNull();
    expect(completed.objectives[0]?.status).toBe("completed");
    expect(completed.contextCapsules).toHaveLength(1);
    expect(completed.contextCapsules[0]?.workspace.currentGoal).toBe(objective.userGoal);
    expect(completed.contextCapsules[0]?.semantic.planId).toBe(objective.id);
    expect(parsePersistableContextCapsuleV1(completed.contextCapsules[0])).toEqual(
      completed.contextCapsules[0],
    );
  });

  it("preserves the current workspace before switching to an older capsule", () => {
    useSurfaceStore.setState({ workspaceSession: privateWorkspace });
    useSurfaceStore.getState().clearWorkspace();
    const olderCapsule = useSurfaceStore.getState().contextCapsules[0];
    if (!olderCapsule) throw new Error("Expected the first preserved context.");

    const currentWorkspace: WorkspaceSession = {
      ...privateWorkspace,
      id: "workspace:current-before-switch",
      currentGoal: "Review the revised launch budget",
      primarySurfaceId: "surface:current-before-switch",
      surfaces: [{
        ...privateWorkspace.surfaces[0],
        id: "surface:current-before-switch",
        props: { title: "Revised launch budget" },
      }],
    };
    useSurfaceStore.setState({ workspaceSession: currentWorkspace });

    expect(useSurfaceStore.getState().resumeContextCapsule(olderCapsule.id)).toBe(true);
    const switched = useSurfaceStore.getState();
    const preservedCurrent = switched.contextCapsules.find((capsule) => (
      capsule.workspace.sessionId === currentWorkspace.id
    ));

    expect(switched.workspaceSession.id).toBe(privateWorkspace.id);
    expect(switched.contextCapsules.some((capsule) => capsule.id === olderCapsule.id)).toBe(true);
    expect(preservedCurrent?.workspace.currentGoal).toBe(currentWorkspace.currentGoal);
    expect(preservedCurrent && switched.contextCapsuleSnapshots[preservedCurrent.id]).toBeDefined();
    expect(preservedCurrent && parsePersistableContextCapsuleV1(preservedCurrent)).toEqual(
      preservedCurrent,
    );
  });

  it("replaces outgoing referents with deep-cloned context-scoped objects and command memory", () => {
    const objectA: WorkObject = {
      ...manualTaskObject("object:context-a"),
      metadata: { nested: { state: "captured-a" } },
    };
    const objectiveA = objectiveFixture({
      id: "objective:context-a",
      activeObjectIds: [objectA.id, privateWorkspace.primarySurfaceId!, "object:not-captured"],
    });
    useSurfaceStore.setState({
      workspaceSession: privateWorkspace,
      workObjects: { [objectA.id]: objectA },
      objectives: [objectiveA],
      activeObjectiveId: objectiveA.id,
      relevantContextObjectIds: [objectA.id],
      foundationCommandMemory: { latestNoteId: objectA.id },
    });

    useSurfaceStore.getState().clearWorkspace();
    const capsuleA = useSurfaceStore.getState().contextCapsules[0];
    if (!capsuleA) throw new Error("Expected context A to be preserved.");
    (objectA.metadata.nested as { state: string }).state = "mutated-after-capture";

    const objectB = manualTaskObject("object:context-b");
    const analysisB = {
      sourceEmailId: objectB.id,
      subject: "Context B",
      sender: "B sender",
      mailbox: "Inbox",
      summary: "B summary",
      requestedAction: "Review B",
      relevanceJudgment: "Relevant",
      evidence: ["captured-b"],
      artifactBody: "B artifact",
    };
    const objectiveB = objectiveFixture({
      id: "objective:context-b",
      status: "needs_approval",
      activeObjectIds: [objectB.id, exactPendingApproval.referentId, "object:not-b"],
      plannedActions: [{
        id: "action:context-b",
        capabilityId: "reminders.create",
        label: "Create reminder",
        requiresApproval: true,
      }],
    });
    useSurfaceStore.setState({
      workspaceSession: approvalWorkspaceB,
      workObjects: { [objectB.id]: objectB },
      objectives: [objectiveB],
      activeObjectiveId: objectiveB.id,
      relevantContextObjectIds: [objectB.id],
      foundationCommandMemory: {
        latestEmailId: objectB.id,
        latestEmailAnalysis: analysisB,
        pendingApproval: exactPendingApproval,
      },
    });

    expect(useSurfaceStore.getState().resumeContextCapsule(capsuleA.id)).toBe(true);
    const resumedA = useSurfaceStore.getState();
    expect(Object.keys(resumedA.workObjects)).toEqual([objectA.id]);
    expect(resumedA.workObjects[objectA.id]?.metadata).toEqual({ nested: { state: "captured-a" } });
    expect(resumedA.foundationCommandMemory).toEqual({ latestNoteId: objectA.id });
    expect(resumedA.objectives[0]?.activeObjectIds).toEqual([
      objectA.id,
      privateWorkspace.primarySurfaceId,
    ]);
    expect(resumedA.lastApprovalRequired).toBe(false);

    const capsuleB = resumedA.contextCapsules.find((capsule) => (
      capsule.workspace.sessionId === approvalWorkspaceB.id
    ));
    if (!capsuleB) throw new Error("Expected context B to be preserved while switching.");
    analysisB.evidence[0] = "mutated-after-capture";

    expect(resumedA.resumeContextCapsule(capsuleB.id)).toBe(true);
    const resumedB = useSurfaceStore.getState();
    expect(Object.keys(resumedB.workObjects)).toEqual([objectB.id]);
    expect(resumedB.foundationCommandMemory).toMatchObject({
      latestEmailId: objectB.id,
      latestEmailAnalysis: { evidence: ["captured-b"] },
      pendingApproval: exactPendingApproval,
    });
    expect(resumedB.foundationCommandMemory.latestNoteId).toBeUndefined();
    expect(resumedB.objectives[0]?.activeObjectIds).toEqual([
      objectB.id,
      exactPendingApproval.referentId,
    ]);
    expect(resumedB.lastApprovalRequired).toBe(true);
  });

  it("expires a mismatched restored approval and guides the user to request a fresh preview", () => {
    useSurfaceStore.setState({
      workspaceSession: mismatchedEmailApprovalWorkspace,
      foundationCommandMemory: { pendingApproval: staleEmailPendingApproval },
    });

    useSurfaceStore.getState().clearWorkspace();
    const capsule = useSurfaceStore.getState().contextCapsules[0];
    if (!capsule) throw new Error("Expected the mismatched approval context to be preserved.");

    expect(useSurfaceStore.getState().resumeContextCapsule(capsule.id)).toBe(true);
    const resumed = useSurfaceStore.getState();
    expect(resumed.foundationCommandMemory.pendingApproval).toBeUndefined();
    expect(resumed.lastApprovalRequired).toBe(false);
    expect(resumed.workspaceSession.surfaces[0]?.props).toMatchObject({
      approval: undefined,
      statusLabel: "Approval expired",
      statusDetail: expect.stringContaining("Request a fresh preview"),
    });
    expect(resumed.workspaceSession.recentContext.contextResumeBrief).toMatchObject({
      sinceThen: "Since then: The saved approval preview expired.",
      next: "Next: Request a fresh approval preview.",
    });
  });

  it("does not resurrect a retained approval after cancellation consumes its binding", async () => {
    useSurfaceStore.setState({
      workspaceSession: approvalWorkspaceB,
      foundationCommandMemory: { pendingApproval: exactPendingApproval },
    });
    useSurfaceStore.getState().clearWorkspace();
    const capsule = useSurfaceStore.getState().contextCapsules[0];
    if (!capsule) throw new Error("Expected the approval context to be preserved.");

    expect(useSurfaceStore.getState().resumeContextCapsule(capsule.id)).toBe(true);
    await useSurfaceStore.getState().executeFoundationCommand("cancel that");
    const canceled = useSurfaceStore.getState();
    expect(canceled.foundationCommandMemory.pendingApproval).toBeUndefined();
    expect(canceled.contextCapsuleSnapshots[capsule.id]?.foundationCommandMemory.pendingApproval)
      .toBeUndefined();

    expect(canceled.resumeContextCapsule(capsule.id)).toBe(true);
    const resumedAgain = useSurfaceStore.getState();
    expect(resumedAgain.foundationCommandMemory.pendingApproval).toBeUndefined();
    expect(resumedAgain.lastApprovalRequired).toBe(false);
    expect(resumedAgain.workspaceSession.surfaces.some((surface) => (
      surface.props.approval !== undefined
    ))).toBe(false);
    expect(resumedAgain.workspaceSession.recentContext.contextResumeBrief).toMatchObject({
      next: "Next: Request a fresh approval preview.",
    });
  });

  it("discards one or every in-memory Context Capsule without changing the active workspace", () => {
    useSurfaceStore.setState({ workspaceSession: privateWorkspace });
    useSurfaceStore.getState().clearWorkspace();
    const firstCapsule = useSurfaceStore.getState().contextCapsules[0];
    if (!firstCapsule) throw new Error("Expected a preserved context.");

    const secondWorkspace: WorkspaceSession = {
      ...privateWorkspace,
      id: "workspace:second-capsule",
      currentGoal: "Choose a fallback launch date",
    };
    useSurfaceStore.setState({ workspaceSession: secondWorkspace });
    useSurfaceStore.getState().clearWorkspace();
    const secondCapsule = useSurfaceStore.getState().contextCapsules[0];
    if (!secondCapsule) throw new Error("Expected a second preserved context.");

    expect(useSurfaceStore.getState().discardContextCapsule("context-capsule:missing")).toBe(false);
    expect(useSurfaceStore.getState().discardContextCapsule(firstCapsule.id)).toBe(true);
    const afterOne = useSurfaceStore.getState();
    expect(afterOne.contextCapsules.map((capsule) => capsule.id)).toEqual([secondCapsule.id]);
    expect(afterOne.contextCapsuleSnapshots[firstCapsule.id]).toBeUndefined();
    expect(afterOne.workspaceSession.surfaces).toEqual([]);

    afterOne.discardAllContextCapsules();
    expect(useSurfaceStore.getState()).toMatchObject({
      contextCapsules: [],
      contextCapsuleSnapshots: {},
      lastResumedContextCapsuleId: null,
    });
  });

  it("returns density selection to automatic compiler control", () => {
    useSurfaceStore.getState().setSurfaceDensity("dense");
    expect(useSurfaceStore.getState()).toMatchObject({
      surfaceDensity: "dense",
      surfaceDensityPreference: "dense",
    });

    useSurfaceStore.getState().clearSurfaceDensityPreference();
    expect(useSurfaceStore.getState()).toMatchObject({
      surfaceDensity: "dense",
      surfaceDensityPreference: null,
    });
  });

  it("captures commit as the active cognitive operation for approval", () => {
    const objective = objectiveFixture({
      id: "objective:approve-email",
      kind: "draft_email",
      status: "needs_approval",
      plannedActions: [{
        id: "action:send-email",
        capabilityId: "mail.send",
        label: "Send email",
        requiresApproval: true,
      }],
    });
    useSurfaceStore.setState({
      workspaceSession: { ...privateWorkspace, mode: "composing" },
      objectives: [objective],
      activeObjectiveId: objective.id,
    });

    useSurfaceStore.getState().clearWorkspace();
    const capsule = useSurfaceStore.getState().contextCapsules[0];
    expect(capsule.semantic).toMatchObject({
      operation: "commit",
      planId: objective.id,
      presentationId: privateWorkspace.primarySurfaceId,
      focusedSemanticId: privateWorkspace.primarySurfaceId,
      selectedSemanticIds: [],
    });
    expect(capsule.continuity.pendingApprovalIds).toEqual(["action:send-email"]);
  });

  it("captures comparison from the active objective instead of workspace mode", () => {
    const objective = objectiveFixture({
      id: "objective:compare-options",
      kind: "compare_options",
    });
    useSurfaceStore.setState({
      workspaceSession: { ...privateWorkspace, mode: "composing" },
      objectives: [objective],
      activeObjectiveId: objective.id,
    });

    useSurfaceStore.getState().clearWorkspace();
    expect(useSurfaceStore.getState().contextCapsules[0].semantic).toMatchObject({
      operation: "compare",
      planId: objective.id,
      focusedSemanticId: privateWorkspace.primarySurfaceId,
    });
  });

  it.each([
    ["show_calendar", "sequence"],
    ["prepare_meeting", "sequence"],
    ["show_reminders", "orient"],
    ["catch_up", "orient"],
    ["create_decision_brief", "orient"],
    ["create_status_report", "orient"],
  ] as const)("matches compiler grammar policy for %s", (kind, expectedOperation) => {
    const objective = objectiveFixture({
      id: `objective:${kind}`,
      kind,
    });
    useSurfaceStore.setState({
      workspaceSession: { ...privateWorkspace, mode: "composing" },
      objectives: [objective],
      activeObjectiveId: objective.id,
    });

    useSurfaceStore.getState().clearWorkspace();
    expect(useSurfaceStore.getState().contextCapsules[0].semantic.operation)
      .toBe(expectedOperation);
  });

  it("captures a bounded valid selection and focuses its first active object", () => {
    const validObjectIds = Array.from({ length: 15 }, (_, index) => `object:${index}`);
    const workObjects = Object.fromEntries(
      validObjectIds.map((id) => [id, manualTaskObject(id)]),
    );
    const objective = objectiveFixture({
      id: "objective:focused-selection",
      kind: "create_status_report",
      activeObjectIds: ["", " object:0 ", "object:missing", ...validObjectIds, validObjectIds[0]],
    });
    useSurfaceStore.setState({
      workspaceSession: privateWorkspace,
      workObjects,
      objectives: [objective],
      activeObjectiveId: objective.id,
    });

    useSurfaceStore.getState().clearWorkspace();
    const semantic = useSurfaceStore.getState().contextCapsules[0].semantic;
    expect(semantic.operation).toBe("orient");
    expect(semantic.focusedSemanticId).toBe(validObjectIds[0]);
    expect(semantic.selectedSemanticIds).toEqual(validObjectIds.slice(0, 8));
    expect(semantic.selectedSemanticIds).not.toContain("object:missing");
  });

  it("retains active workflow identity when no objective frame exists", () => {
    useSurfaceStore.setState((state) => ({
      workspaceSession: { ...privateWorkspace, mode: "idle" },
      controlPlane: {
        ...state.controlPlane,
        phase: "running",
        objectiveId: null,
        graphId: "workflow:inbox-triage",
        workflowKind: "inbox_triage",
      },
    }));

    useSurfaceStore.getState().clearWorkspace();
    expect(useSurfaceStore.getState().contextCapsules[0].semantic).toMatchObject({
      operation: "monitor",
      planId: "workflow:inbox-triage",
      focusedSemanticId: privateWorkspace.primarySurfaceId,
    });
  });

  it("purges Apple-derived snapshots when Apple app access is disabled", () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    useSurfaceStore.setState({
      workspaceSession: appleDerivedDraftWorkspace,
    });

    useSurfaceStore.getState().clearWorkspace();
    const capsuleId = useSurfaceStore.getState().contextCapsules[0]?.id;
    expect(capsuleId).toBeDefined();

    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });
    const revoked = useSurfaceStore.getState();
    expect(revoked.contextCapsules).toEqual([]);
    expect(revoked.contextCapsuleSnapshots).toEqual({});
    expect(revoked.resumeContextCapsule(capsuleId!)).toBe(false);
    expect(JSON.stringify(useSurfaceStore.getState())).not.toContain("Private Calendar-derived draft content");
  });

  it("removes an active Apple-derived generic draft before it can be captured again", () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    useSurfaceStore.setState({ workspaceSession: appleDerivedDraftWorkspace });

    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });
    const revoked = useSurfaceStore.getState();
    expect(revoked.workspaceSession.surfaces).toEqual([]);
    expect(JSON.stringify(revoked)).not.toContain("Private Calendar-derived draft content");

    revoked.clearWorkspace();
    expect(useSurfaceStore.getState().contextCapsules).toEqual([]);
    expect(useSurfaceStore.getState().contextCapsuleSnapshots).toEqual({});
  });

  it("sanitizes active trusted-file state before capsule purge and prevents recapture", () => {
    useSurfaceStore.getState().updateSettings({
      trustedFileRoots: ["/trusted/project"],
    });
    useSurfaceStore.setState({
      workspaceSession: trustedFileWorkspace,
      workObjects: { [trustedFileObject.id]: trustedFileObject },
      objectives: [trustedFileObjective],
      activeObjectiveId: trustedFileObjective.id,
      objectiveHistory: [trustedFileObjective.id],
      relevantContextObjectIds: [trustedFileObject.id],
      foundationCommandMemory: { latestFilePath: "/trusted/project/private-plan.md" },
      workspacePatches: [{
        type: "STORE_CONTEXT_RESULT",
        key: "file_detail",
        value: {
          adapter: "read_local_file",
          path: "/trusted/project/private-plan.md",
          body: revokedFileSecret,
        },
      }],
      lastRoutedAction: {
        kind: "continue_current_surface",
        targetSurfaceId: "foundation-file_detail",
        instruction: "Continue the file summary",
      },
      lastCapabilityAction: "read_local_file",
    });

    useSurfaceStore.getState().clearWorkspace();
    const capsuleId = useSurfaceStore.getState().contextCapsules[0]?.id;
    expect(capsuleId).toBeDefined();
    expect(useSurfaceStore.getState().resumeContextCapsule(capsuleId!)).toBe(true);

    useSurfaceStore.getState().updateSettings({ trustedFileRoots: [] });
    const revoked = useSurfaceStore.getState();
    expect(revoked.settings.trustedFileRoots).toEqual([]);
    expect(revoked.workspaceSession.surfaces).toEqual([]);
    expect(revoked.workspaceSession.recentContext).toEqual({});
    expect(revoked.workObjects).toEqual({});
    expect(revoked.objectives[0]).toMatchObject({
      primarySurfaceId: undefined,
      activeObjectIds: [],
      requiredContext: [{ source: "files", status: "unavailable" }],
      slots: { userPreference: "Keep the summary concise" },
    });
    expect(revoked.foundationCommandMemory.latestFilePath).toBeUndefined();
    expect(revoked.workspacePatches).toEqual([]);
    expect(revoked.lastRoutedAction).toBeNull();
    expect(revoked.lastCapabilityAction).toBeNull();
    expect(revoked.contextCapsules).toEqual([]);
    expect(revoked.contextCapsuleSnapshots).toEqual({});
    expect(revoked.resumeContextCapsule(capsuleId!)).toBe(false);

    revoked.clearWorkspace();
    const afterClear = useSurfaceStore.getState();
    expect(afterClear.contextCapsules).toEqual([]);
    expect(afterClear.contextCapsuleSnapshots).toEqual({});
    expect(JSON.stringify(afterClear)).not.toContain(revokedFileSecret);
    expect(JSON.stringify(afterClear)).not.toContain("/trusted/project/private-plan.md");
  });

  it("preserves unrelated workspace state while removing revoked trusted-file content", () => {
    useSurfaceStore.getState().updateSettings({ trustedFileRoots: ["/trusted/project"] });
    const unrelatedSurface = {
      ...privateWorkspace.surfaces[0],
      id: "surface:unrelated-decision",
      props: { title: "Unrelated decision", body: "Keep this workspace content" },
    };
    useSurfaceStore.setState({
      workspaceSession: {
        ...trustedFileWorkspace,
        surfaces: [...trustedFileWorkspace.surfaces, unrelatedSurface],
      },
    });

    useSurfaceStore.getState().updateSettings({ trustedFileRoots: [] });
    const revoked = useSurfaceStore.getState();
    expect(revoked.workspaceSession.surfaces).toEqual([unrelatedSurface]);
    expect(JSON.stringify(revoked)).toContain("Keep this workspace content");
    expect(JSON.stringify(revoked)).not.toContain(revokedFileSecret);
  });

  it("fails closed for pathless file-derived state when one of several trusted roots is removed", () => {
    useSurfaceStore.getState().updateSettings({
      trustedFileRoots: ["/trusted/removed", "/trusted/retained"],
    });
    const pathlessFileSurface = {
      ...trustedFileWorkspace.surfaces[0],
      props: {
        title: "Pathless file summary",
        status: "available",
        command: "Summarize the selected file",
        adapter: "read_local_file",
        body: revokedFileSecret,
      },
    };
    const unrelatedSurface = {
      ...privateWorkspace.surfaces[0],
      id: "surface:partial-root-unrelated",
      props: { title: "Unrelated decision", body: "Keep partial-root-independent content" },
    };
    useSurfaceStore.setState({
      workspaceSession: {
        ...trustedFileWorkspace,
        surfaces: [pathlessFileSurface, unrelatedSurface],
      },
    });

    useSurfaceStore.getState().updateSettings({
      trustedFileRoots: ["/trusted/retained"],
    });
    const narrowed = useSurfaceStore.getState();

    expect(narrowed.workspaceSession.surfaces).toEqual([unrelatedSurface]);
    expect(JSON.stringify(narrowed)).not.toContain(revokedFileSecret);
    expect(JSON.stringify(narrowed)).toContain("Keep partial-root-independent content");
  });

  it("sanitizes explicitly sourced connector state when connector access narrows", () => {
    const connectedSources = defaultContextSources.map((source) => (
      source.id === "github"
        ? { ...source, accessMode: "read" as const, status: "ready" as const }
        : { ...source }
    ));
    useSurfaceStore.getState().updateSettings({ contextSources: connectedSources });
    const unrelatedSurface = {
      ...privateWorkspace.surfaces[0],
      id: "surface:connector-unrelated",
      props: { title: "Unrelated decision", body: "Keep connector-independent content" },
    };
    useSurfaceStore.setState({
      workspaceSession: {
        ...privateWorkspace,
        id: "workspace:github-revocation",
        primarySurfaceId: "foundation-capability_status",
        surfaces: [
          {
            ...privateWorkspace.surfaces[0],
            id: "foundation-capability_status",
            kind: "capability_status",
            props: {
              title: "GitHub context",
              adapter: "connector_status",
              provider: "github",
              body: revokedConnectorSecret,
              detail: { connectorId: "github" },
            },
          },
          unrelatedSurface,
        ],
        recentContext: {
          github: { provider: "github", body: revokedConnectorSecret },
          unrelated: { body: "Keep connector-independent context" },
        },
      },
      workObjects: {
        "connector:github": {
          id: "connector:github",
          kind: "task",
          source: "future_connector",
          title: "GitHub task",
          contentPreview: revokedConnectorSecret,
          confidence: 1,
          createdAt: 10,
          updatedAt: 11,
          metadata: { provider: "github" },
        },
      },
    });

    const revokedSources = connectedSources.map((source) => (
      source.id === "github"
        ? { ...source, accessMode: "disabled" as const }
        : source
    ));
    useSurfaceStore.getState().updateSettings({ contextSources: revokedSources });
    const revoked = useSurfaceStore.getState();
    expect(revoked.settings.contextSources.find((source) => source.id === "github")?.accessMode)
      .toBe("disabled");
    expect(revoked.workspaceSession.surfaces).toEqual([unrelatedSurface]);
    expect(revoked.workspaceSession.recentContext).toEqual({
      unrelated: { body: "Keep connector-independent context" },
    });
    expect(revoked.workObjects).toEqual({});
    expect(JSON.stringify(revoked)).not.toContain(revokedConnectorSecret);
    expect(JSON.stringify(revoked)).toContain("Keep connector-independent content");
  });
});
