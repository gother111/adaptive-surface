import { describe, expect, it } from "vitest";
import type { IntentDetection } from "@/intent/types";
import {
  createWorkspaceStructuralSnapshot,
  deriveWorkspaceContinuity,
  deriveWorkspaceDelta,
  deriveWorkspaceInteractionState,
  formatReviewOnlyPrimaryActionLabel,
  getActionDockPresentation,
  getImmediatelyVisibleApprovalSurfaceIds,
  getJudgeResponsiveRailState,
  getWorkspaceRailState,
  normalizeWorkspaceDensity,
  resolveCompiledSurfaceZone,
  resolveWorkspaceProtectedFocusState,
  resolveWorkspaceRailScrollKey,
  resolveWorkspaceDensity,
  resolveWorkspaceTransitionContinuityHints,
  resolveWorkspaceVerticalKeyboardScroll,
  reconcileProtectedApprovalCompilerPresentation,
  reconcileProtectedComparisonSelection,
  mergeProtectedSurfaceContent,
  selectImmediateApprovalSurfaceIds,
  selectStructurallyAcceptedCompilerPlan,
  selectStructurallyAcceptedWorkspaceSnapshot,
  shouldAnimateWorkspaceRelocation,
  shouldEnableWorkspaceLayoutAnimations,
  shouldRevealCapabilityInspector,
  workspaceSurfaceIdForEventTarget,
} from "@/components/workspace/WorkspaceGrid";
import { getFloatingMicPresentation } from "@/components/voice/FloatingMicButton";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import {
  createWorkspaceEmailDraftSurfacePropsV1,
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  WORKSPACE_EMAIL_SEND_ACTION_ID,
  WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
} from "@/workspace/email-draft-contract";
import { readEditableWorkspaceEmailDraftSurface } from "@/workspace/email-draft-state";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { SurfaceInstance } from "@/workspace/types";

const baseWorkspaceInteraction = {
  commandOpen: false,
  dragging: false,
  editing: false,
  focusedSurface: false,
  listening: false,
  listeningRequested: false,
  partialTranscript: "",
};

function workspaceSurface(id: string, updatedAt = 1): SurfaceInstance {
  return {
    id,
    kind: "approval",
    role: "temporary",
    zone: "bottomDock",
    status: "active",
    createdAt: 1,
    updatedAt,
    props: { title: id },
  };
}

function approvalPreviewSurface(
  id = WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
  actionId = WORKSPACE_EMAIL_SEND_ACTION_ID,
): SurfaceInstance {
  return {
    ...workspaceSurface(id, 2),
    props: {
      title: "Approval required",
      status: "needs_approval",
      adapter: actionId,
      approval: {
        actionId,
        label: actionId.replaceAll("_", " "),
        preview: { to: "Lina", subject: "Launch review", body: "Friday" },
        previewRevision: "approval-preview:2",
      },
    },
  };
}

function structuralPlan(
  planId: string,
  supportZone: "context" | "inspector",
  actionReferentId: string,
  density: "focus" | "standard" | "dense" = "standard",
): CompiledSurfacePlanV1 {
  return {
    planId,
    density,
    focalObjectId: null,
    supportGroups: [{
      id: `support:${planId}`,
      label: "Supporting context",
      disclosure: supportZone === "context" ? "supporting" : "inspection",
      itemIds: ["support"],
      priority: 1,
      zone: supportZone,
      collapsedByDefault: supportZone === "inspector",
    }],
    actions: [{
      id: `action:${planId}`,
      role: "primary",
      referentId: actionReferentId,
      controlSurfaceId: actionReferentId,
    }],
  } as CompiledSurfacePlanV1;
}

function testIntent(overrides: Partial<IntentDetection> = {}): IntentDetection {
  return {
    intent: "quick_note",
    confidence: 0.84,
    surfaceKind: "note",
    title: "Quick note",
    topic: "launch",
    slots: {
      entities: [],
      actionWords: [],
    },
    rationale: "test",
    ...overrides,
  };
}

describe("fluid motion workspace gates", () => {
  it("keeps review-only next-action labels explicit without repeating review", () => {
    expect(formatReviewOnlyPrimaryActionLabel("Review evidence")).toBe("Review evidence");
    expect(formatReviewOnlyPrimaryActionLabel("Confirm action")).toBe("Review next step: Confirm action");
  });

  it("maps rail booleans to stable data attributes", () => {
    expect(getWorkspaceRailState({ contextOpen: true, inspectorOpen: false })).toEqual({
      context: "open",
      inspector: "closed",
    });
    expect(getWorkspaceRailState({ contextOpen: false, inspectorOpen: true })).toEqual({
      context: "closed",
      inspector: "open",
    });
  });

  it("reveals a newly refreshed capability inspector without reopening persisted results on mount", () => {
    expect(shouldRevealCapabilityInspector(null, null)).toBe(false);
    expect(shouldRevealCapabilityInspector("foundation-capability_status:1", "foundation-capability_status:1")).toBe(false);
    expect(shouldRevealCapabilityInspector("foundation-capability_status:1", "foundation-capability_status:2")).toBe(true);
  });

  it("keys rail scroll to the accepted session and cognitive scope", () => {
    const base = {
      sessionId: "session-1",
      goalId: "goal:launch-plan",
      focalObjectId: "plan-b",
      mainSurfaceId: "surface:comparison",
    };

    expect(resolveWorkspaceRailScrollKey({ ...base, zone: "context" })).toBe(
      "workspace:session-1:scope:goal:launch-plan:rail:context",
    );
    expect(resolveWorkspaceRailScrollKey({ ...base, zone: "inspector" })).toBe(
      "workspace:session-1:scope:goal:launch-plan:rail:inspector",
    );
    expect(resolveWorkspaceRailScrollKey({
      ...base,
      focalObjectId: "plan-c",
      mainSurfaceId: "surface:updated-comparison",
      zone: "context",
    })).toBe("workspace:session-1:scope:goal:launch-plan:rail:context");
    expect(resolveWorkspaceRailScrollKey({
      ...base,
      sessionId: "session-2",
      zone: "context",
    })).not.toBe(resolveWorkspaceRailScrollKey({ ...base, zone: "context" }));
    expect(resolveWorkspaceRailScrollKey({
      sessionId: "session-1",
      goalId: "goal:other",
      zone: "context",
    })).toBe("workspace:session-1:scope:goal:other:rail:context");
    expect(resolveWorkspaceRailScrollKey({
      sessionId: "session-1",
      focalObjectId: "plan-b",
      zone: "context",
    })).toBe("workspace:session-1:scope:plan-b:rail:context");
    expect(resolveWorkspaceRailScrollKey({
      sessionId: "session-1",
      mainSurfaceId: "surface:comparison",
      zone: "context",
    })).toBe("workspace:session-1:scope:surface:comparison:rail:context");
    expect(resolveWorkspaceRailScrollKey({ sessionId: "", goalId: "goal", zone: "context" })).toBeNull();
    expect(resolveWorkspaceRailScrollKey({ sessionId: "session-1", goalId: " ", zone: "context" })).toBeNull();
  });

  it("keeps the primary stage available when judge actions cross the wide breakpoint", () => {
    expect(
      getJudgeResponsiveRailState({
        bottomDockCount: 1,
        rightRailCount: 1,
        wideWorkspace: false,
      }),
    ).toEqual({ contextOpen: false, inspectorOpen: false });
    expect(
      getJudgeResponsiveRailState({
        bottomDockCount: 1,
        rightRailCount: 1,
        wideWorkspace: true,
      }),
    ).toEqual({ contextOpen: true, inspectorOpen: true });
    expect(
      getJudgeResponsiveRailState({
        bottomDockCount: 0,
        rightRailCount: 0,
        wideWorkspace: false,
      }),
    ).toBeNull();
  });

  it("allows relocation FLIP only outside protected interaction windows", () => {
    expect(deriveWorkspaceInteractionState(baseWorkspaceInteraction)).toBe("idle");
    expect(shouldAnimateWorkspaceRelocation(baseWorkspaceInteraction)).toBe(true);

    expect(deriveWorkspaceInteractionState({ ...baseWorkspaceInteraction, commandOpen: true })).toBe("typing");
    expect(shouldAnimateWorkspaceRelocation({ ...baseWorkspaceInteraction, commandOpen: true })).toBe(false);

    expect(deriveWorkspaceInteractionState({ ...baseWorkspaceInteraction, editing: true })).toBe("typing");
    expect(shouldAnimateWorkspaceRelocation({ ...baseWorkspaceInteraction, editing: true })).toBe(false);

    expect(deriveWorkspaceInteractionState({ ...baseWorkspaceInteraction, listening: true })).toBe("dictating");
    expect(shouldAnimateWorkspaceRelocation({ ...baseWorkspaceInteraction, listening: true })).toBe(false);

    expect(deriveWorkspaceInteractionState({ ...baseWorkspaceInteraction, dragging: true })).toBe("dragging");
    expect(shouldAnimateWorkspaceRelocation({ ...baseWorkspaceInteraction, dragging: true })).toBe(false);

    expect(deriveWorkspaceInteractionState({ ...baseWorkspaceInteraction, focusedSurface: true })).toBe("selecting");
    expect(shouldAnimateWorkspaceRelocation({ ...baseWorkspaceInteraction, focusedSurface: true })).toBe(false);
  });

  it("reserves structural layout motion for stable structural or idle transitions", () => {
    expect(shouldEnableWorkspaceLayoutAnimations(baseWorkspaceInteraction, "structural", false)).toBe(true);
    expect(shouldEnableWorkspaceLayoutAnimations(baseWorkspaceInteraction, "idle", false)).toBe(true);
    expect(shouldEnableWorkspaceLayoutAnimations(baseWorkspaceInteraction, "in_place", false)).toBe(false);
    expect(shouldEnableWorkspaceLayoutAnimations(baseWorkspaceInteraction, "deferred", false)).toBe(false);
    expect(shouldEnableWorkspaceLayoutAnimations(baseWorkspaceInteraction, "static", false)).toBe(false);
    expect(shouldEnableWorkspaceLayoutAnimations(baseWorkspaceInteraction, "structural", true)).toBe(false);
    expect(shouldEnableWorkspaceLayoutAnimations(
      { ...baseWorkspaceInteraction, editing: true },
      "structural",
      false,
    )).toBe(false);
  });

  it.each([
    ["typing", { ...baseWorkspaceInteraction, commandOpen: true }],
    ["editing", { ...baseWorkspaceInteraction, editing: true }],
    ["dictating", { ...baseWorkspaceInteraction, listening: true }],
    ["dragging", { ...baseWorkspaceInteraction, dragging: true }],
    ["focused selection", { ...baseWorkspaceInteraction, focusedSurface: true }],
  ])("retains the accepted structural plan while %s", (_label, interaction) => {
    const acceptedPlan = structuralPlan("accepted", "context", "action-old");
    const latestPlan = structuralPlan("latest", "inspector", "action-new");
    const selectedPlan = selectStructurallyAcceptedCompilerPlan(
      acceptedPlan,
      latestPlan,
      interaction,
    );
    const support = {
      ...workspaceSurface("support"),
      kind: "document" as const,
      role: "supporting" as const,
      zone: "leftRail" as const,
    };
    const dockSurfaces = [workspaceSurface("action-old"), workspaceSurface("action-new")];

    expect(selectedPlan).toBe(acceptedPlan);
    expect(resolveCompiledSurfaceZone(support, selectedPlan)).toBe("leftRail");
    expect(getActionDockPresentation(dockSurfaces, selectedPlan).primary?.id).toBe("action-old");
  });

  it("accepts the latest structural plan immediately after protected interaction ends", () => {
    const acceptedPlan = structuralPlan("accepted", "context", "action-old");
    const latestPlan = structuralPlan("latest", "inspector", "action-new");
    const selectedPlan = selectStructurallyAcceptedCompilerPlan(
      acceptedPlan,
      latestPlan,
      baseWorkspaceInteraction,
    );
    const support = {
      ...workspaceSurface("support"),
      kind: "document" as const,
      role: "supporting" as const,
      zone: "leftRail" as const,
    };
    const dockSurfaces = [workspaceSurface("action-old"), workspaceSurface("action-new")];

    expect(selectedPlan).toBe(latestPlan);
    expect(resolveCompiledSurfaceZone(support, selectedPlan)).toBe("rightRail");
    expect(getActionDockPresentation(dockSurfaces, selectedPlan).primary?.id).toBe("action-new");
  });

  it("defers backend primary and zone replacement until protected interaction ends", () => {
    const acceptedPlan = {
      ...structuralPlan("accepted", "context", "action-old"),
      focalObjectId: "main-old",
    };
    const latestPlan = {
      ...structuralPlan("latest", "inspector", "action-new"),
      focalObjectId: "main-new",
    };
    const acceptedSession = {
      ...createInitialWorkspaceSession(),
      id: "workspace:structural-snapshot",
      primarySurfaceId: "main-old",
      surfaces: [
        {
          ...workspaceSurface("main-old"),
          kind: "document" as const,
          role: "primary" as const,
          zone: "main" as const,
          props: { title: "Old primary" },
        },
        {
          ...workspaceSurface("support"),
          kind: "document" as const,
          role: "supporting" as const,
          zone: "leftRail" as const,
          props: { version: 1 },
        },
        workspaceSurface("action-old"),
      ],
    };
    const latestSession = {
      ...acceptedSession,
      primarySurfaceId: "main-new",
      surfaces: [
        {
          ...acceptedSession.surfaces[1]!,
          zone: "rightRail" as const,
          updatedAt: 2,
          props: { version: 2 },
        },
        {
          ...workspaceSurface("main-new"),
          kind: "document" as const,
          role: "primary" as const,
          zone: "main" as const,
          props: { title: "New primary" },
        },
        workspaceSurface("action-new"),
      ],
    };
    const acceptedSnapshot = createWorkspaceStructuralSnapshot(
      acceptedSession,
      acceptedPlan,
    );
    const latestSnapshot = createWorkspaceStructuralSnapshot(latestSession, latestPlan);

    const frozenSnapshot = selectStructurallyAcceptedWorkspaceSnapshot(
      acceptedSnapshot,
      latestSnapshot,
      latestSession,
      { ...baseWorkspaceInteraction, focusedSurface: true },
    );
    expect(frozenSnapshot).toMatchObject({
      mainSurfaceId: "main-old",
      focalSurfaceId: "main-old",
      leftRailSurfaceIds: ["support"],
      rightRailSurfaceIds: [],
      actionDockSurfaceIds: ["action-old"],
    });
    expect(frozenSnapshot.surfaces.find((surface) => surface.id === "support")).toMatchObject({
      zone: "leftRail",
      updatedAt: 1,
      props: { version: 2 },
    });
    expect(frozenSnapshot.surfaces.map((surface) => surface.id)).toContain("action-old");
    expect(frozenSnapshot.surfaces.map((surface) => surface.id)).not.toContain("main-new");

    const adoptedSnapshot = selectStructurallyAcceptedWorkspaceSnapshot(
      acceptedSnapshot,
      latestSnapshot,
      latestSession,
      baseWorkspaceInteraction,
    );
    expect(adoptedSnapshot).toBe(latestSnapshot);
    expect(adoptedSnapshot).toMatchObject({
      mainSurfaceId: "main-new",
      focalSurfaceId: "main-new",
      leftRailSurfaceIds: [],
      rightRailSurfaceIds: ["support"],
      actionDockSurfaceIds: ["action-new"],
    });
    const confidenceFrozenSnapshot = selectStructurallyAcceptedWorkspaceSnapshot(
      acceptedSnapshot,
      latestSnapshot,
      latestSession,
      baseWorkspaceInteraction,
      true,
    );
    expect(confidenceFrozenSnapshot).toMatchObject({
      mainSurfaceId: "main-old",
      focalSurfaceId: "main-old",
      leftRailSurfaceIds: ["support"],
      rightRailSurfaceIds: [],
    });
  });

  it("keeps a protected ordinary V1 draft editor eligible while pending metadata changes", () => {
    const acceptedDraft: SurfaceInstance = {
      id: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      kind: "email_draft",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      props: { ...createWorkspaceEmailDraftSurfacePropsV1({
        to: "Lina",
        subject: "Launch review",
        body: "The review is Friday.",
        tone: "warm",
        statusLabel: "Draft ready",
      }) },
    };
    const pendingDraft: SurfaceInstance = {
      ...acceptedDraft,
      updatedAt: 2,
      props: { ...createWorkspaceEmailDraftSurfacePropsV1({
        to: "Lina",
        subject: "Updated launch review",
        body: "The review is still Friday.",
        tone: "warm",
        statusLabel: "Send ready for approval",
        statusDetail: "No mail has been sent.",
        safetyChecklist: ["Review the exact draft."],
        approval: {
          actionId: WORKSPACE_EMAIL_SEND_ACTION_ID,
          previewRevision: "approval-preview:2",
        },
      }, {
        contentRevision: 2,
        editedFields: ["subject", "body"],
      }) },
    };

    const protectedDraft = mergeProtectedSurfaceContent(acceptedDraft, pendingDraft);
    expect(readEditableWorkspaceEmailDraftSurface(protectedDraft)).toMatchObject({
      contentRevision: 2,
      subject: "Updated launch review",
      body: "The review is still Friday.",
      editedFields: ["subject", "body"],
      statusLabel: "Draft ready",
    });
    expect(protectedDraft.props.approval).toBeUndefined();
    expect(protectedDraft.updatedAt).toBe(acceptedDraft.updatedAt);

    const correctedDraft: SurfaceInstance = {
      ...pendingDraft,
      updatedAt: 3,
      props: { ...createWorkspaceEmailDraftSurfacePropsV1({
        to: "Lina",
        subject: "Updated launch review",
        body: "The review is Monday.",
        tone: "warm",
        statusLabel: "Send canceled",
        statusDetail: "No mail has been sent.",
      }, {
        contentRevision: 3,
        editedFields: ["subject", "body"],
      }) },
    };
    const correctedPresentation = mergeProtectedSurfaceContent(
      acceptedDraft,
      correctedDraft,
    );
    expect(readEditableWorkspaceEmailDraftSurface(correctedPresentation)).toMatchObject({
      contentRevision: 3,
      body: "The review is Monday.",
      statusLabel: "Send canceled",
    });
    expect(correctedPresentation.props.approval).toBeUndefined();
  });

  it("reconciles a bound approval overlay immediately without replacing the focal presentation", () => {
    const draftSurface: SurfaceInstance = {
      id: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      kind: "email_draft",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      props: { ...createWorkspaceEmailDraftSurfacePropsV1({
        to: "Lina",
        subject: "Launch review",
        body: "Friday",
        tone: "warm",
      }) },
    };
    const approvalSurface = approvalPreviewSurface();
    const acceptedPlan = {
      ...structuralPlan("draft", "context", "review-draft"),
      revision: 1,
      focalObjectId: draftSurface.id,
      representation: { kind: "document_editor", reason: "Revise the draft." },
      stableAnchors: [{ id: "anchor:draft", objectId: draftSurface.id }],
      approval: { required: false, reason: null, actionId: null, planRevision: 1 },
    } as CompiledSurfacePlanV1;
    const approvalPlan = {
      ...acceptedPlan,
      planId: "plan:approval",
      revision: 2,
      representation: { kind: "consequence_preview", reason: "Review the consequence." },
      stableAnchors: [{ id: "anchor:approval", objectId: approvalSurface.id }],
      actions: [{
        id: WORKSPACE_EMAIL_SEND_ACTION_ID,
        label: "Open in Mail for review",
        role: "primary",
        consequenceSummary: "Open this exact draft in Mail.",
        capabilityRef: "mail.draft",
        referentId: draftSurface.id,
        controlSurfaceId: approvalSurface.id,
        requiresApproval: true,
        authority: "presentation_only",
      }],
      approval: {
        required: true,
        reason: "External hand-back requires approval.",
        actionId: WORKSPACE_EMAIL_SEND_ACTION_ID,
        planRevision: 2,
      },
    } as CompiledSurfacePlanV1;
    const acceptedSession = {
      ...createInitialWorkspaceSession(),
      id: "workspace:immediate-approval",
      primarySurfaceId: draftSurface.id,
      surfaces: [draftSurface],
    };
    const approvalSession = {
      ...acceptedSession,
      surfaces: [draftSurface, approvalSurface],
    };
    const acceptedSnapshot = createWorkspaceStructuralSnapshot(acceptedSession, acceptedPlan);
    const latestSnapshot = createWorkspaceStructuralSnapshot(approvalSession, approvalPlan);
    expect(selectImmediateApprovalSurfaceIds(
      approvalSession.surfaces,
      approvalPlan,
    )).toEqual([approvalSurface.id]);

    const protectedInteraction = { ...baseWorkspaceInteraction, listening: true };
    const protectedSnapshot = selectStructurallyAcceptedWorkspaceSnapshot(
      acceptedSnapshot,
      latestSnapshot,
      approvalSession,
      protectedInteraction,
    );
    expect(protectedSnapshot).toMatchObject({
      mainSurfaceId: draftSurface.id,
      focalSurfaceId: draftSurface.id,
      actionDockSurfaceIds: [approvalSurface.id],
      immediateApprovalSurfaceIds: [approvalSurface.id],
    });
    const protectedPlan = reconcileProtectedApprovalCompilerPresentation(
      acceptedPlan,
      approvalPlan,
      latestSnapshot.immediateApprovalSurfaceIds,
      true,
    );
    expect(protectedPlan).toMatchObject({
      focalObjectId: draftSurface.id,
      representation: acceptedPlan.representation,
      stableAnchors: acceptedPlan.stableAnchors,
      approval: approvalPlan.approval,
      actions: approvalPlan.actions,
    });

    const protectedDockSurfaces = protectedSnapshot.actionDockSurfaceIds.flatMap((surfaceId) => {
      const surface = protectedSnapshot.surfaces.find((candidate) => candidate.id === surfaceId);
      return surface ? [surface] : [];
    });
    const focusDock = getActionDockPresentation(
      protectedDockSurfaces,
      protectedPlan,
      "focus",
    );
    expect(focusDock.orderedVisible.map(({ surface }) => surface.id)).toEqual([
      approvalSurface.id,
    ]);
    expect(focusDock.hidden).toEqual([]);
    expect(getImmediatelyVisibleApprovalSurfaceIds(focusDock)).toEqual([
      approvalSurface.id,
    ]);
    const ordinaryPrimaryControl: SurfaceInstance = {
      ...workspaceSurface("review-control"),
      kind: "command_error",
    };
    const focusWithOrdinaryPrimary = getActionDockPresentation(
      [approvalSurface, ordinaryPrimaryControl],
      {
        ...acceptedPlan,
        actions: [{
          ...approvalPlan.actions[0]!,
          id: "review-control",
          controlSurfaceId: ordinaryPrimaryControl.id,
          requiresApproval: false,
        }],
      },
      "focus",
    );
    expect(focusWithOrdinaryPrimary.orderedVisible.map(({ surface }) => surface.id)).toEqual([
      approvalSurface.id,
      ordinaryPrimaryControl.id,
    ]);
    expect(focusWithOrdinaryPrimary.hidden).toEqual([]);
    expect(getImmediatelyVisibleApprovalSurfaceIds(focusWithOrdinaryPrimary)).toEqual([
      approvalSurface.id,
    ]);

    const correctedPlan = {
      ...acceptedPlan,
      planId: "plan:corrected",
      revision: 3,
      approval: { required: false, reason: null, actionId: null, planRevision: 3 },
    } as CompiledSurfacePlanV1;
    const correctedSnapshot = createWorkspaceStructuralSnapshot(
      acceptedSession,
      correctedPlan,
    );
    const removedOverlaySnapshot = selectStructurallyAcceptedWorkspaceSnapshot(
      latestSnapshot,
      correctedSnapshot,
      acceptedSession,
      protectedInteraction,
    );
    expect(removedOverlaySnapshot.mainSurfaceId).toBe(draftSurface.id);
    expect(removedOverlaySnapshot.actionDockSurfaceIds).toEqual([]);
    expect(removedOverlaySnapshot.immediateApprovalSurfaceIds).toEqual([]);
    expect(removedOverlaySnapshot.surfaces.some(
      (surface) => surface.id === approvalSurface.id,
    )).toBe(false);
    const removedOverlayPlan = reconcileProtectedApprovalCompilerPresentation(
      approvalPlan,
      correctedPlan,
      [],
      true,
    );
    expect(removedOverlayPlan).toMatchObject({
      focalObjectId: approvalPlan.focalObjectId,
      representation: approvalPlan.representation,
      stableAnchors: approvalPlan.stableAnchors,
      approval: correctedPlan.approval,
      actions: correctedPlan.actions,
    });
  });

  it("releases a stale editor freeze after the focused input unmounts", () => {
    const draftSurfaceId = "workspace-email-draft";
    const approvalSurfaceId = "workspace-email-approval";
    const acceptedPlan = {
      ...structuralPlan("draft", "context", "action-old"),
      focalObjectId: draftSurfaceId,
    };
    const latestPlan = {
      ...structuralPlan("approval", "context", approvalSurfaceId),
      focalObjectId: draftSurfaceId,
    };
    const acceptedSession = {
      ...createInitialWorkspaceSession(),
      id: "workspace:approval-transition",
      primarySurfaceId: draftSurfaceId,
      surfaces: [{
        ...workspaceSurface(draftSurfaceId),
        kind: "email_draft" as const,
        role: "primary" as const,
        zone: "main" as const,
        props: { subject: "Launch review" },
      }],
    };
    const latestSession = {
      ...acceptedSession,
      surfaces: [
        {
          ...acceptedSession.surfaces[0]!,
          updatedAt: 2,
          props: {
            subject: "Launch review",
            approval: { actionId: "open_mail_compose", previewRevision: "preview:2" },
          },
        },
        workspaceSurface(approvalSurfaceId, 2),
      ],
    };
    const acceptedSnapshot = createWorkspaceStructuralSnapshot(acceptedSession, acceptedPlan);
    const latestSnapshot = createWorkspaceStructuralSnapshot(latestSession, latestPlan);
    const focusedInput = {
      isContentEditable: false,
      tagName: "INPUT",
      closest: (selector: string) => selector === "[data-surface-id]"
        ? { getAttribute: () => draftSurfaceId }
        : null,
    } as unknown as EventTarget;

    const liveFocus = resolveWorkspaceProtectedFocusState(focusedInput, true);
    expect(liveFocus).toEqual({
      fieldEditing: true,
      focusedSurfaceId: draftSurfaceId,
    });
    const protectedInteraction = {
      ...baseWorkspaceInteraction,
      editing: liveFocus.fieldEditing,
      focusedSurface: liveFocus.focusedSurfaceId !== null,
    };
    expect(selectStructurallyAcceptedWorkspaceSnapshot(
      acceptedSnapshot,
      latestSnapshot,
      latestSession,
      protectedInteraction,
    ).actionDockSurfaceIds).toEqual([]);
    expect(selectStructurallyAcceptedCompilerPlan(
      acceptedPlan,
      latestPlan,
      protectedInteraction,
    )).toBe(acceptedPlan);

    const releasedFocus = resolveWorkspaceProtectedFocusState(focusedInput, false);
    expect(releasedFocus).toEqual({
      fieldEditing: false,
      focusedSurfaceId: null,
    });
    const releasedInteraction = {
      ...baseWorkspaceInteraction,
      editing: releasedFocus.fieldEditing,
      focusedSurface: releasedFocus.focusedSurfaceId !== null,
    };
    expect(selectStructurallyAcceptedWorkspaceSnapshot(
      acceptedSnapshot,
      latestSnapshot,
      latestSession,
      releasedInteraction,
    )).toBe(latestSnapshot);
    expect(latestSnapshot.actionDockSurfaceIds).toEqual([approvalSurfaceId]);
    expect(selectStructurallyAcceptedCompilerPlan(
      acceptedPlan,
      latestPlan,
      releasedInteraction,
    )).toBe(latestPlan);
  });

  it("projects only a known comparison selection into a structurally frozen plan", () => {
    const acceptedPlan = {
      ...structuralPlan("compare:accepted", "context", "action:accepted"),
      sessionId: "workspace:comparison",
      revision: 4,
      goal: { id: "goal:comparison", label: "Compare launch plans" },
      cognitiveGrammar: "compare",
      focalObjectId: "surface:comparison",
      selectedObjectIds: ["surface:comparison", "plan:a"],
      representation: { kind: "comparison_matrix", reason: "Compare options by criterion." },
      stableAnchors: [
        {
          id: "anchor:surface",
          objectId: "surface:comparison",
          label: "Launch plan comparison",
          zone: "stage",
          sourceBindingIds: [],
          preserve: ["identity", "selection"],
        },
        {
          id: "anchor:plan-a",
          objectId: "plan:a",
          label: "Plan A",
          zone: "stage",
          sourceBindingIds: [],
          preserve: ["identity", "selection"],
        },
        {
          id: "anchor:plan-b",
          objectId: "plan:b",
          label: "Plan B",
          zone: "stage",
          sourceBindingIds: [],
          preserve: ["identity", "selection"],
        },
      ],
      comparison: {
        criteria: [],
        alternatives: [
          { id: "plan:a", label: "Plan A", values: {} },
          { id: "plan:b", label: "Plan B", values: {} },
        ],
        evaluations: [],
        recommendation: null,
      },
    } as CompiledSurfacePlanV1;
    const latestPlan = {
      ...acceptedPlan,
      planId: "compare:latest",
      revision: 5,
      selectedObjectIds: ["surface:comparison", "plan:b"],
      actions: [{ ...acceptedPlan.actions[0]!, id: "action:latest" }],
    } as CompiledSurfacePlanV1;

    const reconciled = reconcileProtectedComparisonSelection(
      acceptedPlan,
      latestPlan,
      true,
    );
    expect(reconciled).not.toBe(acceptedPlan);
    expect(reconciled?.selectedObjectIds).toEqual(["surface:comparison", "plan:b"]);
    expect(reconciled?.planId).toBe(acceptedPlan.planId);
    expect(reconciled?.revision).toBe(acceptedPlan.revision);
    expect(reconciled?.representation).toBe(acceptedPlan.representation);
    expect(reconciled?.stableAnchors).toBe(acceptedPlan.stableAnchors);
    expect(reconciled?.actions).toBe(acceptedPlan.actions);

    expect(reconcileProtectedComparisonSelection(
      acceptedPlan,
      { ...latestPlan, selectedObjectIds: ["plan:unknown"] },
      true,
    )).toBe(acceptedPlan);
    expect(reconcileProtectedComparisonSelection(
      acceptedPlan,
      { ...latestPlan, selectedObjectIds: ["plan:b"] },
      true,
    )).toBe(acceptedPlan);
    expect(reconcileProtectedComparisonSelection(
      acceptedPlan,
      { ...latestPlan, selectedObjectIds: ["surface:comparison", "plan:a", "plan:b"] },
      true,
    )).toBe(acceptedPlan);
    expect(reconcileProtectedComparisonSelection(
      acceptedPlan,
      { ...latestPlan, goal: { ...latestPlan.goal, id: "goal:other" } },
      true,
    )).toBe(acceptedPlan);
    expect(reconcileProtectedComparisonSelection(
      acceptedPlan,
      latestPlan,
      false,
    )).toBe(acceptedPlan);
  });

  it("treats radio and checkbox focus as selection while preserving the owning surface", () => {
    const target = (type: "radio" | "checkbox" | "text") => ({
      isContentEditable: false,
      tagName: "INPUT",
      type,
      closest: (selector: string) => selector === "[data-surface-id]"
        ? { getAttribute: () => "surface:comparison" }
        : null,
    }) as unknown as EventTarget;

    expect(resolveWorkspaceProtectedFocusState(target("radio"), true)).toEqual({
      fieldEditing: false,
      focusedSurfaceId: "surface:comparison",
    });
    expect(resolveWorkspaceProtectedFocusState(target("checkbox"), true)).toEqual({
      fieldEditing: false,
      focusedSurfaceId: "surface:comparison",
    });
    expect(resolveWorkspaceProtectedFocusState(target("text"), true)).toEqual({
      fieldEditing: true,
      focusedSurfaceId: "surface:comparison",
    });
  });

  it("resolves direct top-level Stage and rail keyboard scrolling with guarded ownership", () => {
    const base = {
      clientHeight: 29,
      currentTop: 100,
      direction: "ltr" as const,
      enabled: true,
      inert: false,
      ownsScrollOwner: true,
      scrollHeight: 1_916,
    };

    expect(resolveWorkspaceVerticalKeyboardScroll({ ...base, key: "ArrowUp" })).toBe(60);
    expect(resolveWorkspaceVerticalKeyboardScroll({ ...base, key: "ArrowDown" })).toBe(140);
    expect(resolveWorkspaceVerticalKeyboardScroll({ ...base, key: "PageUp" })).toBe(60);
    expect(resolveWorkspaceVerticalKeyboardScroll({ ...base, key: "PageDown" })).toBe(140);
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      key: "PageDown",
      shiftKey: true,
    })).toBe(140);
    expect(resolveWorkspaceVerticalKeyboardScroll({ ...base, key: "Home" })).toBe(0);
    expect(resolveWorkspaceVerticalKeyboardScroll({ ...base, key: "End" })).toBe(1_887);
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      direction: "rtl",
      key: "PageDown",
    })).toBe(140);

    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      key: "PageDown",
      ownsScrollOwner: false,
    })).toBeNull();
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      altKey: true,
      key: "PageDown",
    })).toBeNull();
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      ctrlKey: true,
      key: "PageDown",
    })).toBeNull();
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      metaKey: true,
      key: "PageDown",
    })).toBeNull();
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      defaultPrevented: true,
      key: "PageDown",
    })).toBeNull();
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      enabled: false,
      key: "PageDown",
    })).toBeNull();
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      inert: true,
      key: "PageDown",
    })).toBeNull();
    expect(resolveWorkspaceVerticalKeyboardScroll({
      ...base,
      key: "ArrowRight",
    })).toBeNull();
  });

  it("resolves the stable owning surface for focused descendants", () => {
    const surface = {
      getAttribute: (name: string) => name === "data-surface-id" ? "surface:comparison" : null,
    };
    const target = {
      closest: (selector: string) => selector === "[data-surface-id]" ? surface : null,
    } as unknown as EventTarget;

    expect(workspaceSurfaceIdForEventTarget(target)).toBe("surface:comparison");
    expect(workspaceSurfaceIdForEventTarget({} as EventTarget)).toBeNull();
    expect(workspaceSurfaceIdForEventTarget(null)).toBeNull();
  });

  it("announces a pending update without claiming the deferred morph occurred", () => {
    const latestHints = {
      latestChange: "The workspace moved into comparison mode.",
      morphReason: "You are now comparing alternatives.",
      changedSurfaceIds: ["support"],
    };

    expect(resolveWorkspaceTransitionContinuityHints(latestHints, "deferred")).toEqual({
      latestChange: "Update ready; layout preserved while you finish editing.",
      morphReason: null,
      changedSurfaceIds: [],
    });
    expect(resolveWorkspaceTransitionContinuityHints(
      latestHints,
      "deferred",
      "Interpretation uncertain; layout preserved.",
    )).toEqual({
      latestChange: "Interpretation uncertain; layout preserved.",
      morphReason: null,
      changedSurfaceIds: [],
    });
    expect(resolveWorkspaceTransitionContinuityHints(latestHints, "structural")).toBe(latestHints);
  });

  it("freezes automatic density while allowing an explicit preference to override immediately", () => {
    const acceptedPlan = structuralPlan("accepted", "context", "action-old", "focus");
    const latestPlan = structuralPlan("latest", "inspector", "action-new", "dense");
    const frozenPlan = selectStructurallyAcceptedCompilerPlan(
      acceptedPlan,
      latestPlan,
      { ...baseWorkspaceInteraction, commandOpen: true },
    );

    expect(resolveWorkspaceDensity({
      explicitPreference: null,
      structurallyAcceptedDensity: frozenPlan?.density,
      controlledDensity: latestPlan.density,
      localDensity: "standard",
    })).toBe("focus");

    expect(resolveWorkspaceDensity({
      explicitPreference: "standard",
      structurallyAcceptedDensity: frozenPlan?.density,
      controlledDensity: latestPlan.density,
      localDensity: "focus",
    })).toBe("standard");

    const releasedPlan = selectStructurallyAcceptedCompilerPlan(
      acceptedPlan,
      latestPlan,
      baseWorkspaceInteraction,
    );
    expect(resolveWorkspaceDensity({
      explicitPreference: null,
      structurallyAcceptedDensity: releasedPlan?.density,
      controlledDensity: latestPlan.density,
      localDensity: "standard",
    })).toBe("dense");
  });

  it("derives explicit cognitive continuity without inventing unresolved work", () => {
    const session = {
      ...createInitialWorkspaceSession(),
      currentGoal: "Choose a launch plan",
      mode: "researching" as const,
      recentContext: {
        surfaceContinuity: {
          latestChange: "Plan B exceeds the revised budget",
          morphReason: "Evidence collection is now comparison",
          unresolvedCount: 2,
          changedSurfaceIds: ["plan-b"],
        },
      },
    };

    expect(deriveWorkspaceContinuity(session)).toMatchObject({
      goal: "Choose a launch plan",
      operation: "Investigate",
      latestChange: "Plan B exceeds the revised budget",
      morphReason: "Evidence collection is now comparison",
      unresolvedCount: 2,
      changedSurfaceIds: ["plan-b"],
    });
    expect(deriveWorkspaceContinuity(createInitialWorkspaceSession()).unresolvedCount).toBeNull();
  });

  it("keeps one primary and at most two secondary dock surfaces without deleting overflow", () => {
    const surfaces = ["one", "two", "three", "four", "five"].map((id) => workspaceSurface(id));
    const dock = getActionDockPresentation(surfaces);

    expect(dock.primary?.id).toBe("five");
    expect(dock.secondary.map((surface) => surface.id)).toEqual(["three", "four"]);
    expect(dock.hidden.map((surface) => surface.id)).toEqual(["one", "two"]);
    expect(dock.orderedVisible.map(({ surface }) => surface.id)).toEqual(["three", "four", "five"]);
    expect([...dock.hidden, ...dock.orderedVisible.map(({ surface }) => surface)]).toHaveLength(surfaces.length);
  });

  it("uses density to change immediate action disclosure without hiding overflow", () => {
    const surfaces = ["one", "two", "three", "four"].map((id) => workspaceSurface(id));
    const focus = getActionDockPresentation(surfaces, null, "focus");
    const standard = getActionDockPresentation(surfaces, null, "standard");
    const dense = getActionDockPresentation(surfaces, null, "dense");

    expect(focus.orderedVisible.map(({ surface }) => surface.id)).toEqual(["four"]);
    expect(standard.orderedVisible.map(({ surface }) => surface.id)).toEqual(["three", "four"]);
    expect(dense.orderedVisible.map(({ surface }) => surface.id)).toEqual(["two", "three", "four"]);
    expect(focus.hidden.map((surface) => surface.id)).toEqual(["one", "two", "three"]);
    expect(standard.hidden.map((surface) => surface.id)).toEqual(["one", "two"]);
    expect(dense.hidden.map((surface) => surface.id)).toEqual(["one"]);
  });

  it("caps anomalous approval previews at two immediate secondary actions", () => {
    const surfaces = [
      approvalPreviewSurface("approval-one", "action-one"),
      approvalPreviewSurface("approval-two", "action-two"),
      approvalPreviewSurface("approval-three", "action-three"),
      workspaceSurface("ordinary-primary"),
    ];
    const plan = {
      actions: [{
        id: "ordinary-primary",
        role: "primary",
        referentId: "semantic:ordinary-primary",
        controlSurfaceId: "ordinary-primary",
      }],
    } as CompiledSurfacePlanV1;

    const dock = getActionDockPresentation(surfaces, plan, "dense");

    expect(dock.primary?.id).toBe("ordinary-primary");
    expect(dock.secondary.map((surface) => surface.id)).toEqual([
      "approval-two",
      "approval-three",
    ]);
    expect(dock.hidden.map((surface) => surface.id)).toEqual(["approval-one"]);
    expect(getImmediatelyVisibleApprovalSurfaceIds(dock)).toEqual([
      "approval-two",
      "approval-three",
    ]);
  });

  it("styles a middle compiler control as primary without changing visible control order", () => {
    const surfaces = ["one", "two", "three", "four", "five"].map((id) => workspaceSurface(id));
    const plan = {
      actions: [{
        id: "action:approve",
        role: "primary",
        referentId: "semantic:plan-four",
        controlSurfaceId: "four",
      }],
    } as CompiledSurfacePlanV1;
    const dock = getActionDockPresentation(surfaces, plan);

    expect(dock.primary?.id).toBe("four");
    expect(dock.hidden.map((surface) => surface.id)).toEqual(["one", "two"]);
    expect(dock.orderedVisible.map(({ surface, actionPriority }) => ({
      id: surface.id,
      actionPriority,
    }))).toEqual([
      { id: "three", actionPriority: "secondary" },
      { id: "four", actionPriority: "primary" },
      { id: "five", actionPriority: "secondary" },
    ]);
  });

  it("fails closed when a compiled action is not bound to a visible control surface", () => {
    const surfaces = ["one", "two", "three"].map((id) => workspaceSurface(id));
    const actionIdPlan = {
      actions: [{
        id: "two",
        role: "primary",
        referentId: "missing-referent",
        controlSurfaceId: "two",
      }],
    } as CompiledSurfacePlanV1;
    const unmatchedPlan = {
      actions: [{
        id: "missing-action",
        role: "primary",
        referentId: "missing-referent",
        controlSurfaceId: "missing-control",
      }],
    } as CompiledSurfacePlanV1;

    expect(getActionDockPresentation(surfaces, actionIdPlan).primary?.id).toBe("two");
    expect(getActionDockPresentation(surfaces, unmatchedPlan)).toMatchObject({
      primary: null,
      bindingStatus: "unbound",
    });
    expect(getActionDockPresentation(surfaces, unmatchedPlan).orderedVisible.map(({ surface }) => surface.id))
      .toEqual(["two", "three"]);
  });

  it("turns a compiler action without a control into an explicit review-only primary", () => {
    const surfaces = ["one", "two", "three"].map((id) => workspaceSurface(id));
    const reviewOnlyPlan = {
      actions: [{
        id: "action:default:investigate",
        label: "Review evidence",
        role: "primary",
        referentId: "surface:primary",
        controlSurfaceId: null,
      }],
    } as CompiledSurfacePlanV1;

    expect(getActionDockPresentation(surfaces, reviewOnlyPlan)).toMatchObject({
      primary: null,
      bindingStatus: "unbound",
      reviewAction: {
        id: "action:default:investigate",
        label: "Review evidence",
        controlSurfaceId: null,
      },
    });
    expect(getActionDockPresentation(surfaces, reviewOnlyPlan).orderedVisible.map(({ surface }) => surface.id))
      .toEqual(["two", "three"]);

    const resumePlan = {
      ...reviewOnlyPlan,
      representation: { kind: "resume_summary", reason: "Resume the saved orientation." },
      actions: [{
        ...reviewOnlyPlan.actions[0],
        id: "action:default:orient",
        label: "Continue",
      }],
    } as CompiledSurfacePlanV1;
    expect(getActionDockPresentation([], resumePlan)).toMatchObject({
      primary: null,
      reviewAction: null,
      orderedVisible: [],
    });

    const localReadPlan = {
      ...reviewOnlyPlan,
      focalObjectId: "foundation-notes_list",
    } as CompiledSurfacePlanV1;
    expect(getActionDockPresentation([], localReadPlan)).toMatchObject({
      primary: null,
      reviewAction: null,
      orderedVisible: [],
    });
  });

  it("reports stable-id deltas and accepts only the three density modes", () => {
    const previous = [workspaceSurface("stable"), workspaceSurface("changed")];
    const next = [workspaceSurface("stable"), workspaceSurface("changed", 2), workspaceSurface("added")];

    expect(deriveWorkspaceDelta(previous, next)).toMatchObject({
      addedCount: 1,
      updatedCount: 1,
      removedCount: 0,
      changedSurfaceIds: ["changed", "added"],
      summary: "Workspace updated: 1 added, 1 changed.",
    });
    expect(normalizeWorkspaceDensity("focus")).toBe("focus");
    expect(normalizeWorkspaceDensity("dense")).toBe("dense");
    expect(normalizeWorkspaceDensity("unknown")).toBe("standard");
  });
});

describe("floating mic presentation mapping", () => {
  it("keeps idle button semantics while hiding the bubble", () => {
    expect(
      getFloatingMicPresentation({
        activeIntent: null,
        error: null,
        firstPartialLatencyMs: null,
        listening: false,
        listeningRequested: false,
        partialTranscript: "",
      }),
    ).toMatchObject({
      bubbleVisible: false,
      buttonLabel: "Speak surface",
      contentKey: "no-intent:no-transcript:no-error",
      showWaveform: false,
    });
  });

  it("derives visible transcript and waveform state without keying per word", () => {
    const first = getFloatingMicPresentation({
      activeIntent: testIntent(),
      error: null,
      firstPartialLatencyMs: 118,
      listening: true,
      listeningRequested: true,
      partialTranscript: "draft a note",
    });
    const second = getFloatingMicPresentation({
      activeIntent: testIntent(),
      error: null,
      firstPartialLatencyMs: 118,
      listening: true,
      listeningRequested: true,
      partialTranscript: "draft a note about Friday",
    });

    expect(first).toMatchObject({
      announcement: "Listening.",
      bubbleVisible: true,
      buttonLabel: "Listening",
      contentKey: "intent:transcript:no-error",
      intentLabel: "Quick note",
      partialTranscript: "draft a note",
      showWaveform: true,
    });
    expect(second.contentKey).toBe(first.contentKey);
    expect(second.partialTranscript).toBe("draft a note about Friday");
    expect(second.announcement).toBe(first.announcement);
  });

  it("does not claim to be listening before the native session starts", () => {
    expect(getFloatingMicPresentation({
      activeIntent: null,
      error: null,
      firstPartialLatencyMs: null,
      listening: false,
      listeningRequested: true,
      partialTranscript: "",
    })).toMatchObject({
      announcement: "Starting microphone.",
      buttonLabel: "Starting microphone…",
      showWaveform: false,
    });
  });

  it("includes error content without changing voice-state semantics", () => {
    expect(
      getFloatingMicPresentation({
        activeIntent: null,
        error: "Microphone unavailable",
        firstPartialLatencyMs: null,
        listening: false,
        listeningRequested: true,
        partialTranscript: "",
      }),
    ).toMatchObject({
      announcement: "Dictation needs attention.",
      bubbleVisible: true,
      buttonLabel: "Starting microphone…",
      contentKey: "no-intent:no-transcript:error",
      error: "Microphone unavailable",
      showWaveform: false,
    });
  });
});
