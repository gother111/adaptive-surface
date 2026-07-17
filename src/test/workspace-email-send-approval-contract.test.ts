import { beforeEach, describe, expect, it } from "vitest";
import { getActionDockPresentation } from "@/components/workspace/WorkspaceGrid";
import { isPendingApprovalBoundToCurrentSurface } from "@/local-context/approval-binding";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
} from "@/surface-compiler";
import {
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  WORKSPACE_EMAIL_SEND_ACTION_ID,
  WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
} from "@/workspace/email-draft-contract";
import { readEditableWorkspaceEmailDraftSurface } from "@/workspace/email-draft-state";

function compileCurrentWorkspace(revision: number) {
  const state = useSurfaceStore.getState();
  const objective = state.objectives.find((candidate) => candidate.id === state.activeObjectiveId) ?? null;
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(state.workspaceSession, objective, {
    requestId: `request:email-send:${revision}`,
    revision,
    previousPlan: null,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: null,
    reducedMotion: true,
  }));
}

describe("voice email send approval compiler contract", () => {
  beforeEach(() => {
    useSurfaceStore.getState().clearWorkspace();
  });

  it("binds one typed approval review in the Action Dock and clears it after correction", () => {
    const store = useSurfaceStore.getState();
    store.receiveVoiceFinal("write an email to Lina saying the review is Friday");

    const beforePlan = compileCurrentWorkspace(1);
    expect(beforePlan.approval.required).toBe(false);
    expect(useSurfaceStore.getState().lastApprovalRequired).toBe(false);

    useSurfaceStore.getState().receiveVoiceFinal("send it");
    const pendingState = useSurfaceStore.getState();
    const pending = pendingState.foundationCommandMemory.pendingApproval;
    const objective = pendingState.objectives.find(
      (candidate) => candidate.id === pendingState.activeObjectiveId,
    );
    const companion = pendingState.workspaceSession.surfaces.find(
      (surface) => surface.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
    );

    expect(pending?.kind).toBe(WORKSPACE_EMAIL_SEND_ACTION_ID);
    expect(pending && isPendingApprovalBoundToCurrentSurface(
      pending,
      pendingState.workspaceSession,
    )).toBe(true);
    expect(companion).toMatchObject({
      kind: "approval",
      role: "temporary",
      zone: "bottomDock",
      status: "active",
    });
    expect(objective).toMatchObject({
      status: "needs_approval",
      primarySurfaceId: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      plannedActions: [{
        id: WORKSPACE_EMAIL_SEND_ACTION_ID,
        capabilityId: "mail.draft",
        label: "Open in Mail for review",
        requiresApproval: true,
      }],
    });
    expect(pendingState.lastApprovalRequired).toBe(true);

    const pendingPlan = compileCurrentWorkspace(2);
    expect(pendingPlan.approval).toMatchObject({
      required: true,
      actionId: WORKSPACE_EMAIL_SEND_ACTION_ID,
    });
    expect(pendingPlan.actions[0]).toMatchObject({
      id: WORKSPACE_EMAIL_SEND_ACTION_ID,
      capabilityRef: "mail.draft",
      controlSurfaceId: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
      requiresApproval: true,
      authority: "presentation_only",
    });
    const actionDock = getActionDockPresentation(
      pendingState.workspaceSession.surfaces.filter((surface) => surface.zone === "bottomDock"),
      pendingPlan,
      "standard",
    );
    expect(actionDock).toMatchObject({
      primary: { id: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID },
      reviewAction: null,
      bindingStatus: "bound",
    });

    useSurfaceStore.getState().receiveVoiceFinal(
      "Stop. Don't send that. Change Friday to Monday.",
    );
    const canceledState = useSurfaceStore.getState();
    const canceledObjective = canceledState.objectives.find(
      (candidate) => candidate.id === canceledState.activeObjectiveId,
    );
    expect(canceledState.foundationCommandMemory.pendingApproval).toBeUndefined();
    expect(canceledState.workspaceSession.surfaces.some(
      (surface) => surface.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
    )).toBe(false);
    expect(canceledObjective).toMatchObject({
      status: "active",
      plannedActions: [{
        capabilityId: "mail.draft",
        requiresApproval: false,
      }],
    });
    expect(canceledState.lastApprovalRequired).toBe(false);
    expect(compileCurrentWorkspace(3).approval.required).toBe(false);
  });

  it("clears the draft approval marker and stale status on an ordinary transformation", () => {
    useSurfaceStore.getState().receiveVoiceFinal("write an email to Lina saying Friday works");
    useSurfaceStore.getState().receiveVoiceFinal("send it");
    useSurfaceStore.getState().receiveVoiceFinal("make it warmer");

    const state = useSurfaceStore.getState();
    const draft = state.workspaceSession.surfaces.find(
      (surface) => surface.id === WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
    );
    if (!draft) throw new Error("Expected the ordinary email draft.");

    expect(state.foundationCommandMemory.pendingApproval).toBeUndefined();
    expect(state.workspaceSession.surfaces.some(
      (surface) => surface.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
    )).toBe(false);
    expect(draft.props).toMatchObject({
      approval: undefined,
      statusLabel: undefined,
      statusDetail: undefined,
    });
    expect(readEditableWorkspaceEmailDraftSurface(draft)).not.toBeNull();
    expect(compileCurrentWorkspace(6)).toMatchObject({
      representation: { kind: "document_editor" },
      approval: { required: false },
    });
  });

  it("keeps the exact typed send review across an in-memory Context Capsule resume", () => {
    useSurfaceStore.getState().receiveVoiceFinal("write an email to Lina saying Friday works");
    useSurfaceStore.getState().receiveVoiceFinal("send it");
    useSurfaceStore.getState().clearWorkspace();
    const capsuleId = useSurfaceStore.getState().contextCapsules[0]?.id;
    if (!capsuleId) throw new Error("Expected a pending-send Context Capsule.");

    expect(useSurfaceStore.getState().resumeContextCapsule(capsuleId)).toBe(true);
    const resumed = useSurfaceStore.getState();
    const objective = resumed.objectives.find((candidate) => candidate.id === resumed.activeObjectiveId);
    expect(resumed.foundationCommandMemory.pendingApproval?.kind).toBe(WORKSPACE_EMAIL_SEND_ACTION_ID);
    expect(resumed.lastApprovalRequired).toBe(true);
    expect(objective).toMatchObject({
      status: "needs_approval",
      plannedActions: [{
        id: WORKSPACE_EMAIL_SEND_ACTION_ID,
        capabilityId: "mail.draft",
        requiresApproval: true,
      }],
    });
    expect(compileCurrentWorkspace(4).approval.required).toBe(true);
  });

  it("expires a mismatched resumed email preview and restores the normal draft action", () => {
    useSurfaceStore.getState().receiveVoiceFinal("write an email to Lina saying Friday works");
    useSurfaceStore.getState().receiveVoiceFinal("send it");
    useSurfaceStore.getState().clearWorkspace();
    const state = useSurfaceStore.getState();
    const capsuleId = state.contextCapsules[0]?.id;
    const snapshot = capsuleId ? state.contextCapsuleSnapshots[capsuleId] : undefined;
    if (!capsuleId || !snapshot) throw new Error("Expected a pending-send Context Capsule snapshot.");
    useSurfaceStore.setState({
      contextCapsuleSnapshots: {
        ...state.contextCapsuleSnapshots,
        [capsuleId]: {
          ...snapshot,
          workspaceSession: {
            ...snapshot.workspaceSession,
            surfaces: snapshot.workspaceSession.surfaces.map((surface) => (
              surface.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID
                ? { ...surface, status: "hidden" as const }
                : surface
            )),
          },
        },
      },
    });

    expect(useSurfaceStore.getState().resumeContextCapsule(capsuleId)).toBe(true);
    const resumed = useSurfaceStore.getState();
    const objective = resumed.objectives.find((candidate) => candidate.id === resumed.activeObjectiveId);
    expect(resumed.foundationCommandMemory.pendingApproval).toBeUndefined();
    expect(resumed.lastApprovalRequired).toBe(false);
    expect(resumed.workspaceSession.surfaces.some(
      (surface) => surface.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
    )).toBe(false);
    expect(objective).toMatchObject({
      status: "active",
      plannedActions: [{ capabilityId: "mail.draft", requiresApproval: false }],
    });
    expect(compileCurrentWorkspace(5).approval.required).toBe(false);
  });

  it("does not advance an exact pending objective timestamp for an unrelated foundation result", async () => {
    useSurfaceStore.getState().receiveVoiceFinal("write an email to Lina saying Friday works");
    useSurfaceStore.getState().receiveVoiceFinal("send it");
    const before = useSurfaceStore.getState();
    const beforeObjective = before.objectives.find((candidate) => candidate.id === before.activeObjectiveId);
    if (!beforeObjective) throw new Error("Expected an active draft objective.");

    await before.executeFoundationCommand("show recent notes", "supporting");
    const after = useSurfaceStore.getState();
    const afterObjective = after.objectives.find((candidate) => candidate.id === after.activeObjectiveId);
    expect({
      validBefore: before.foundationCommandMemory.pendingApproval
        ? isPendingApprovalBoundToCurrentSurface(
            before.foundationCommandMemory.pendingApproval,
            before.workspaceSession,
          )
        : false,
      validAfter: after.foundationCommandMemory.pendingApproval
        ? isPendingApprovalBoundToCurrentSurface(
            after.foundationCommandMemory.pendingApproval,
            after.workspaceSession,
          )
        : false,
      statusBefore: beforeObjective.status,
      statusAfter: afterObjective?.status,
      primaryBefore: beforeObjective.primarySurfaceId,
      primaryAfter: afterObjective?.primarySurfaceId,
      activeBefore: beforeObjective.activeObjectIds,
      activeAfter: afterObjective?.activeObjectIds,
    }).toEqual({
      validBefore: true,
      validAfter: true,
      statusBefore: "needs_approval",
      statusAfter: "needs_approval",
      primaryBefore: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      primaryAfter: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      activeBefore: [WORKSPACE_EMAIL_DRAFT_SURFACE_ID],
      activeAfter: [WORKSPACE_EMAIL_DRAFT_SURFACE_ID],
    });
    expect(afterObjective?.updatedAt).toBe(beforeObjective.updatedAt);
    expect(afterObjective?.plannedActions).toEqual(beforeObjective.plannedActions);
    expect(after.foundationCommandMemory.pendingApproval?.kind).toBe(WORKSPACE_EMAIL_SEND_ACTION_ID);
    expect(after.lastApprovalRequired).toBe(true);
  });
});
