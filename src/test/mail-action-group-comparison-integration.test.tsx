import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMailComparisonInspectionProps,
  renderWorkspaceSurfaceForPlan,
  resolveMailComparisonThreadId,
} from "@/components/workspace/WorkspaceStage";
import { deriveWorkspaceSemanticEcho } from "@/components/workspace/WorkspaceSemanticEcho";
import {
  MAIL_ACTION_GROUP_COMPARISON_INSPECT_ACTION_ID,
  rankMailCommandCenterActionGroups,
  withMailActionGroupComparisonMetadata,
} from "@/email-intelligence/mail-action-group-comparison";
import { stableMailActionAlternativeId } from "@/email-intelligence/mail-action-ranking";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { useEmailDashboardPresentationStore } from "@/stores/useEmailDashboardPresentationStore";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
} from "@/surface-compiler";
import {
  validateEmailDashboardSurfaceProps,
  type EmailDashboardSurfacePropsV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";
import {
  EmailDashboardSurface,
  resolveEmailDashboardSelectedThreadId,
} from "@/surfaces/email-dashboard/EmailDashboardSurface";

describe("production Mail action-group comparison", () => {
  beforeEach(() => {
    useSurfaceStore.getState().clearWorkspace();
    useSurfaceStore.getState().updateSettings({
      modelIntentRoutingEnabled: false,
    });
    useEmailDashboardPresentationStore.setState({ dashboards: {} });
  });

  it("routes real command-center groups through objective, producer, compiler, and allowlisted renderer", async () => {
    const utterance = "Compare today's Mail action groups.";
    useSurfaceStore.getState().receiveVoiceFinal(utterance);

    await vi.waitFor(() => {
      expect(useSurfaceStore.getState().controlPlane.phase).toBe("succeeded");
    });

    const state = useSurfaceStore.getState();
    const objective = state.objectives.find((item) => item.id === state.activeObjectiveId) ?? null;
    const surface = state.workspaceSession.surfaces.find((item) => (
      item.id === "control-plane-inbox-triage"
    ));
    expect(surface).toBeDefined();
    if (!surface) throw new Error("Expected the Mail command-center surface.");

    expect(objective).toMatchObject({
      kind: "compare_mail_action_groups",
      status: "active",
      userGoal: utterance,
      primarySurfaceId: surface.id,
      plannedActions: [],
    });
    expect(objective?.requiredContext.length).toBeGreaterThan(2);
    expect(objective?.requiredContext.every((requirement) => requirement.status === "available")).toBe(true);
    expect(validateEmailDashboardSurfaceProps(surface.props)).toEqual({ ok: true, errors: [] });
    expect(surface.props.surfaceCompilerMetadata).toBeDefined();

    const input = adaptWorkspaceToCompilerInput(state.workspaceSession, objective, {
      requestId: "mail-comparison-integration",
      revision: 1,
      previousPlan: null,
      requestedGrammar: null,
      representationNeed: null,
      precisionRequirement: null,
      densityPreference: null,
      familiarity: "occasional",
      interruption: "new",
      reducedMotion: false,
    });
    const plan = compileCognitiveSurface(input);
    const rankCriterion = plan.comparison?.criteria.find((criterion) => (
      criterion.id === "mail-attention-rank"
    ));
    const rankOne = plan.comparison?.alternatives.find((alternative) => (
      alternative.values["mail-attention-rank"] === 1
    ));

    expect(plan).toMatchObject({
      goal: { label: utterance },
      workflow: { objectType: "decision", lifecycleOperation: "compare" },
      cognitiveGrammar: "compare",
      activeOperationLabel: "Comparing alternatives",
      representation: { kind: "comparison_matrix" },
      approval: { required: false },
    });
    expect(rankCriterion).toMatchObject({ direction: "minimize", weight: 100 });
    expect(plan.comparison?.recommendation?.objectId).toBe(rankOne?.id);
    expect(plan.sourceBindings.every((binding) => binding.status === "available")).toBe(true);
    expect(plan.sourceBindings.every((binding) => binding.objectIds.length > 0)).toBe(true);
    expect(plan.actions[0]).toMatchObject({
      id: MAIL_ACTION_GROUP_COMPARISON_INSPECT_ACTION_ID,
      label: "Inspect review candidates",
      referentId: surface.id,
      controlSurfaceId: surface.id,
      capabilityRef: null,
      requiresApproval: false,
    });

    const markup = renderToStaticMarkup(
      createElement(() => renderWorkspaceSurfaceForPlan(surface, plan)),
    );
    expect(markup).toContain('data-mail-comparison-workspace="true"');
    expect(markup).toContain('data-representation="comparison_matrix"');
    expect(markup).toContain('aria-label="Mail comparison context"');
    expect(markup).toContain("Mail remains unchanged");
    expect(markup).toContain("Attention rank");
    expect(markup).toContain("Latest received");
    expect(markup).toContain("Recommended");
    expect(markup).toContain('data-source-status="available"');
    expect(markup).toContain(`data-compiler-action-id="${MAIL_ACTION_GROUP_COMPARISON_INSPECT_ACTION_ID}"`);
    expect(markup).toContain("data-comparison-selection-control");
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('aria-label="Mail comparison inspection"');
    expect(markup).not.toContain("Invoice 472 needs approval");
    expect(markup).not.toContain("finance@example.test");
  });

  it("lets the user select one stable alternative without creating action authority", async () => {
    useSurfaceStore.getState().receiveVoiceFinal("Compare today's Mail action groups.");
    await vi.waitFor(() => {
      expect(useSurfaceStore.getState().controlPlane.phase).toBe("succeeded");
    });

    const initial = useSurfaceStore.getState();
    const surface = initial.workspaceSession.surfaces.find((item) => (
      item.id === "control-plane-inbox-triage"
    ));
    const metadata = surface?.props.surfaceCompilerMetadata as {
      comparison?: { alternatives?: Array<{ id: string }> };
    } | undefined;
    const alternatives = metadata?.comparison?.alternatives ?? [];
    const selectedId = alternatives[1]?.id ?? alternatives[0]?.id;
    if (!surface || !selectedId) throw new Error("Expected a selectable Mail comparison alternative.");

    expect(initial.selectMailComparisonAlternative(selectedId)).toBe(true);
    expect(useSurfaceStore.getState().selectMailComparisonAlternative("mail-action:unknown")).toBe(false);

    const updated = useSurfaceStore.getState();
    const objective = updated.objectives.find((item) => item.id === updated.activeObjectiveId) ?? null;
    const alternativeIds = new Set(alternatives.map((alternative) => alternative.id));
    expect(objective?.activeObjectIds.filter((id) => alternativeIds.has(id))).toEqual([selectedId]);
    expect(objective?.plannedActions).toEqual([]);
    expect(updated.lastCapabilityAction).toBeNull();
    expect(updated.lastApprovalRequired).toBe(false);

    const plan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      updated.workspaceSession,
      objective,
      {
        requestId: "mail-comparison-user-selection",
        revision: 1,
        previousPlan: null,
        requestedGrammar: null,
        representationNeed: null,
        precisionRequirement: null,
        densityPreference: null,
        familiarity: "occasional",
        interruption: "continuation",
        reducedMotion: false,
      },
    ));
    expect(plan.selectedObjectIds).toContain(selectedId);

    const markup = renderToStaticMarkup(
      createElement(() => renderWorkspaceSurfaceForPlan(surface, plan)),
    );
    const escapedId = selectedId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const selectedControl = markup.match(new RegExp(
      `<input[^>]*data-comparison-selection-control="${escapedId}"[^>]*>`,
    ))?.[0];
    expect(selectedControl).toContain('type="radio"');
    expect(selectedControl).toContain('checked=""');

    const dashboardProps = surface.props as unknown as EmailDashboardSurfacePropsV1;
    const selectedThreadId = resolveMailComparisonThreadId(dashboardProps, selectedId);
    expect(selectedThreadId).not.toBeNull();
    const inspectionProps = createMailComparisonInspectionProps(dashboardProps);
    expect(validateEmailDashboardSurfaceProps(inspectionProps)).toEqual({ ok: true, errors: [] });
    expect(inspectionProps.presentation).toEqual({ mode: "detailed", commandCenter: null });
    expect(inspectionProps.surfaceCompilerMetadata).toBeUndefined();
    expect(inspectionProps.threads.map((thread) => thread.threadId)).toEqual(
      dashboardProps.threads.map((thread) => thread.threadId),
    );
    if (!selectedThreadId) throw new Error("Expected the selected alternative to map to a Mail thread.");
    useEmailDashboardPresentationStore.getState().selectThread(surface.id, selectedThreadId);
    const selectedThread = inspectionProps.threads.find((thread) => thread.threadId === selectedThreadId);
    const evidence = inspectionProps.evidence.find((item) => item.threadId === selectedThreadId);
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    let localStorageReads = 0;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: Object.defineProperty({}, "localStorage", {
        configurable: true,
        get: () => {
          localStorageReads += 1;
          throw new Error("Read-only comparison inspection must not access local correction storage.");
        },
      }),
    });
    let inspectionMarkup = "";
    try {
      inspectionMarkup = renderToStaticMarkup(createElement(EmailDashboardSurface, {
        surfaceId: surface.id,
        props: inspectionProps,
        allowCorrections: false,
        selectionSync: { key: selectedId, threadId: selectedThreadId },
      }));
    } finally {
      if (previousWindow) {
        Object.defineProperty(globalThis, "window", previousWindow);
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
    }
    expect(localStorageReads).toBe(0);
    expect(inspectionMarkup).toContain("Why and evidence");
    expect(inspectionMarkup).toContain('role="status"');
    expect(inspectionMarkup).toContain('aria-live="polite"');
    expect(inspectionMarkup).toContain('aria-atomic="true"');
    expect(inspectionMarkup).toContain(`Evidence view updated for ${selectedThread?.subject}.`);
    expect(inspectionMarkup).toContain(selectedThread?.subject ?? "__missing_selected_subject__");
    expect(inspectionMarkup).toContain(evidence?.excerpt ?? "__missing_selected_evidence__");
    expect(inspectionMarkup).toContain(
      "Assessment corrections are unavailable in this read-only comparison inspection.",
    );
    expect(inspectionMarkup).not.toContain("Correct this assessment");
    expect(inspectionMarkup).not.toContain("What was wrong?");

    const ordinaryDashboardMarkup = renderToStaticMarkup(createElement(EmailDashboardSurface, {
      surfaceId: surface.id,
      props: inspectionProps,
      selectionSync: { key: selectedId, threadId: selectedThreadId },
    }));
    expect(ordinaryDashboardMarkup).toContain("Correct this assessment");

    const nextAlternative = alternatives.find((alternative) => alternative.id !== selectedId);
    const nextThreadId = nextAlternative
      ? resolveMailComparisonThreadId(dashboardProps, nextAlternative.id)
      : null;
    if (!nextAlternative || !nextThreadId) {
      throw new Error("Expected a second comparison alternative for selection synchronization.");
    }
    expect(resolveEmailDashboardSelectedThreadId({
      presentationSelectedThreadId: selectedThreadId,
      selectionSync: { key: nextAlternative.id, threadId: nextThreadId },
      appliedSelectionSyncKey: selectedId,
    })).toBe(nextThreadId);
    expect(resolveEmailDashboardSelectedThreadId({
      presentationSelectedThreadId: selectedThreadId,
      selectionSync: { key: nextAlternative.id, threadId: nextThreadId },
      appliedSelectionSyncKey: nextAlternative.id,
    })).toBe(selectedThreadId);
  });

  it("selects and corrects a Mail comparison referent by bounded voice ordinals", async () => {
    useSurfaceStore.getState().receiveVoiceFinal("Compare today's Mail action groups.");
    await vi.waitFor(() => {
      expect(useSurfaceStore.getState().controlPlane.phase).toBe("succeeded");
    });

    const initial = useSurfaceStore.getState();
    const surface = initial.workspaceSession.surfaces.find((item) => (
      item.id === "control-plane-inbox-triage"
    ));
    const metadata = surface?.props.surfaceCompilerMetadata as {
      comparison?: { alternatives?: Array<{ id: string; label: string }> };
    } | undefined;
    const alternatives = metadata?.comparison?.alternatives ?? [];
    if (alternatives.length < 2) throw new Error("Expected two Mail comparison alternatives.");
    const pendingApprovalBefore = initial.foundationCommandMemory.pendingApproval;

    initial.receiveVoiceFinal("Select the second option.");
    let selectedState = useSurfaceStore.getState();
    let objective = selectedState.objectives.find((item) => item.id === selectedState.activeObjectiveId) ?? null;
    const alternativeIds = new Set(alternatives.map((alternative) => alternative.id));
    expect(objective?.activeObjectIds.filter((id) => alternativeIds.has(id))).toEqual([
      alternatives[1].id,
    ]);
    expect(selectedState.foundationCommandMemory.pendingApproval).toEqual(pendingApprovalBefore);
    expect(selectedState.lastCapabilityAction).toBeNull();
    expect(selectedState.lastApprovalRequired).toBe(false);

    selectedState.receiveVoiceFinal("Actually, the first one.");
    selectedState = useSurfaceStore.getState();
    objective = selectedState.objectives.find((item) => item.id === selectedState.activeObjectiveId) ?? null;
    expect(objective?.activeObjectIds.filter((id) => alternativeIds.has(id))).toEqual([
      alternatives[0].id,
    ]);

    const plan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      selectedState.workspaceSession,
      objective,
      {
        requestId: "mail-comparison-voice-selection",
        revision: 1,
        previousPlan: null,
        requestedGrammar: null,
        representationNeed: null,
        precisionRequirement: null,
        densityPreference: null,
        familiarity: "occasional",
        interruption: "continuation",
        reducedMotion: false,
      },
    ));
    expect(plan.selectedObjectIds).toContain(alternatives[0].id);
    const semanticEcho = deriveWorkspaceSemanticEcho(
      plan,
      selectedState.workspaceSession,
    );
    expect(semanticEcho.selectedReferentId).toBe(alternatives[0].id);
    expect(semanticEcho.usingLabels[0]).toBe(alternatives[0].label);
  });

  it("asks one constrained Mail-option question and consumes its exact bounded answer", async () => {
    useSurfaceStore.getState().receiveVoiceFinal("Compare today's Mail action groups.");
    await vi.waitFor(() => {
      expect(useSurfaceStore.getState().controlPlane.phase).toBe("succeeded");
    });

    useSurfaceStore.getState().receiveVoiceFinal("Select that option.");
    const clarifying = useSurfaceStore.getState();
    const question = clarifying.workspaceSession.surfaces.find((surface) => (
      surface.props.adapter === "workspace_voice_referent"
    ));
    const objectiveBeforeAnswer = clarifying.objectives.find((item) => (
      item.id === clarifying.activeObjectiveId
    ));
    const comparison = clarifying.workspaceSession.surfaces.find((surface) => (
      surface.id === "control-plane-inbox-triage"
    ));
    const alternatives = (comparison?.props.surfaceCompilerMetadata as {
      comparison?: { alternatives?: Array<{ id: string }> };
    } | undefined)?.comparison?.alternatives ?? [];
    const alternativeIds = new Set(alternatives.map((alternative) => alternative.id));

    expect(question).toMatchObject({
      kind: "command_error",
      role: "supporting",
      zone: "rightRail",
      status: "active",
      props: {
        summary: "Which numbered option should I select?",
        detail: { sideEffect: "none" },
      },
    });
    expect(objectiveBeforeAnswer?.activeObjectIds.filter((id) => alternativeIds.has(id))).toEqual([]);

    clarifying.receiveVoiceFinal("the second one");
    const resolved = useSurfaceStore.getState();
    const objectiveAfterAnswer = resolved.objectives.find((item) => item.id === resolved.activeObjectiveId);
    expect(resolved.workspaceSession.surfaces.some((surface) => (
      surface.props.adapter === "workspace_voice_referent"
    ))).toBe(false);
    expect(objectiveAfterAnswer?.activeObjectIds.filter((id) => alternativeIds.has(id))).toEqual([
      alternatives[1]?.id,
    ]);
  });

  it("preserves a selected Mail alternative through Context Capsule resumption", async () => {
    useSurfaceStore.getState().receiveVoiceFinal("Compare today's Mail action groups.");
    await vi.waitFor(() => {
      expect(useSurfaceStore.getState().controlPlane.phase).toBe("succeeded");
    });

    const beforeSelection = useSurfaceStore.getState();
    const surface = beforeSelection.workspaceSession.surfaces.find((item) => (
      item.id === "control-plane-inbox-triage"
    ));
    const metadata = surface?.props.surfaceCompilerMetadata as {
      comparison?: { alternatives?: Array<{ id: string }> };
    } | undefined;
    const selectedId = metadata?.comparison?.alternatives?.[1]?.id
      ?? metadata?.comparison?.alternatives?.[0]?.id;
    if (!selectedId) throw new Error("Expected a selectable Mail comparison alternative.");

    beforeSelection.receiveVoiceFinal("Select the second option.");
    expect(useSurfaceStore.getState().objectives.find((item) => (
      item.id === useSurfaceStore.getState().activeObjectiveId
    ))?.activeObjectIds).toContain(selectedId);
    useSurfaceStore.getState().clearWorkspace();
    const capsule = useSurfaceStore.getState().contextCapsules[0];
    if (!capsule) throw new Error("Expected a Context Capsule for the Mail comparison.");

    expect(capsule.semantic.selectedSemanticIds).toContain(selectedId);
    expect(capsule.semantic.focusedSemanticId).toBe(selectedId);
    expect(useSurfaceStore.getState().resumeContextCapsule(capsule.id)).toBe(true);

    const resumed = useSurfaceStore.getState();
    const resumedObjective = resumed.objectives.find((item) => item.id === resumed.activeObjectiveId) ?? null;
    expect(resumedObjective?.activeObjectIds).toContain(selectedId);
    const resumedPlan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      resumed.workspaceSession,
      resumedObjective,
      {
        requestId: "mail-comparison-context-capsule-resume",
        revision: 1,
        previousPlan: null,
        requestedGrammar: null,
        representationNeed: null,
        precisionRequirement: null,
        densityPreference: null,
        familiarity: "occasional",
        interruption: "resumption",
        reducedMotion: true,
      },
    ));
    expect(resumedPlan.selectedObjectIds).toContain(selectedId);
  });

  it("leaves ordinary daily Mail triage on the existing command-center representation", async () => {
    useSurfaceStore.getState().receiveVoiceFinal("What happened in today's Mail?");

    await vi.waitFor(() => {
      expect(useSurfaceStore.getState().controlPlane.phase).toBe("succeeded");
    });

    const state = useSurfaceStore.getState();
    const activeObjective = state.objectives.find((item) => item.id === state.activeObjectiveId) ?? null;
    const surface = state.workspaceSession.surfaces.find((item) => (
      item.id === "control-plane-inbox-triage"
    ));

    expect(activeObjective?.kind).not.toBe("compare_mail_action_groups");
    expect(surface?.props.surfaceCompilerMetadata).toBeUndefined();
    expect(JSON.stringify(surface?.props)).toContain("command_center");
  });

  it("preserves columns and selection while explaining an authoritative rank change", async () => {
    useSurfaceStore.getState().receiveVoiceFinal("Compare today's Mail action groups.");
    await vi.waitFor(() => {
      expect(useSurfaceStore.getState().controlPlane.phase).toBe("succeeded");
    });

    const state = useSurfaceStore.getState();
    const objective = state.objectives.find((item) => item.id === state.activeObjectiveId);
    const surface = state.workspaceSession.surfaces.find((item) => (
      item.id === "control-plane-inbox-triage"
    ));
    if (!objective || !surface) throw new Error("Expected a ready Mail comparison.");

    const initialProps = surface.props as unknown as EmailDashboardSurfacePropsV1;
    const initialRanking = rankMailCommandCenterActionGroups(initialProps);
    if (initialRanking.length < 2) throw new Error("Expected two ranked Mail groups.");
    const initialLeaderId = stableMailActionAlternativeId(initialRanking[0].threadIds[0]);
    const challengerThreadId = initialRanking[1].threadIds[0];
    const challengerId = stableMailActionAlternativeId(challengerThreadId);
    const selectedObjective = {
      ...objective,
      activeObjectIds: [surface.id, initialLeaderId],
    };
    const initialPlan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      state.workspaceSession,
      selectedObjective,
      {
        requestId: "mail-comparison-delta-initial",
        revision: 1,
        previousPlan: null,
        requestedGrammar: null,
        representationNeed: null,
        precisionRequirement: null,
        densityPreference: null,
        familiarity: "occasional",
        interruption: "continuation",
        reducedMotion: false,
      },
    ));

    const revisedBase = structuredClone(initialProps);
    const comparedThreadIds = new Set(initialRanking.flatMap((group) => group.threadIds));
    revisedBase.revision += 1;
    revisedBase.generatedAtMs += 60_000;
    revisedBase.threads = revisedBase.threads.map((thread) => (
      comparedThreadIds.has(thread.threadId)
        ? { ...thread, priorityScore: thread.threadId === challengerThreadId ? 100 : 90 }
        : thread
    ));
    const revisedProps = withMailActionGroupComparisonMetadata(
      revisedBase,
      { comparisonMode: "action_groups" },
    );
    expect(validateEmailDashboardSurfaceProps(revisedProps)).toEqual({ ok: true, errors: [] });
    const revisedSurface = {
      ...surface,
      updatedAt: surface.updatedAt + 60_000,
      props: revisedProps as unknown as Record<string, unknown>,
    };
    const revisedSession = {
      ...state.workspaceSession,
      surfaces: state.workspaceSession.surfaces.map((item) => (
        item.id === revisedSurface.id ? revisedSurface : item
      )),
    };
    const revisedPlan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      revisedSession,
      selectedObjective,
      {
        requestId: "mail-comparison-delta-revised",
        revision: 2,
        previousPlan: initialPlan,
        requestedGrammar: null,
        representationNeed: null,
        precisionRequirement: null,
        densityPreference: null,
        familiarity: "occasional",
        interruption: "continuation",
        reducedMotion: false,
      },
    ));

    expect(initialPlan.comparison?.alternatives.map((item) => item.id)).toEqual(
      revisedPlan.comparison?.alternatives.map((item) => item.id),
    );
    expect(revisedPlan.comparison?.recommendation?.objectId).toBe(challengerId);
    expect(revisedPlan.selectedObjectIds).toContain(initialLeaderId);
    expect(revisedPlan.delta).toMatchObject({
      changed: true,
      recommendationChanged: true,
    });
    expect(revisedPlan.delta.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "recommendation_changed",
        previousValue: initialLeaderId,
        currentValue: challengerId,
      }),
      expect.objectContaining({
        objectId: initialLeaderId,
        field: "values.mail-attention-rank",
      }),
      expect.objectContaining({
        objectId: challengerId,
        field: "values.mail-attention-rank",
      }),
    ]));
  });

  it("rejects the matrix before render when the underlying Mail dashboard is invalid", async () => {
    useSurfaceStore.getState().receiveVoiceFinal("Compare today's Mail action groups.");
    await vi.waitFor(() => {
      expect(useSurfaceStore.getState().controlPlane.phase).toBe("succeeded");
    });

    const state = useSurfaceStore.getState();
    const objective = state.objectives.find((item) => item.id === state.activeObjectiveId) ?? null;
    const surface = state.workspaceSession.surfaces.find((item) => (
      item.id === "control-plane-inbox-triage"
    ));
    if (!surface) throw new Error("Expected the Mail comparison surface.");
    const invalidProps = structuredClone(surface.props) as Record<string, unknown> & {
      coverage: { discovered: number };
    };
    invalidProps.coverage.discovered += 1;
    const invalidSurface = { ...surface, props: invalidProps };
    const invalidSession = {
      ...state.workspaceSession,
      surfaces: state.workspaceSession.surfaces.map((item) => (
        item.id === invalidSurface.id ? invalidSurface : item
      )),
    };
    const input = adaptWorkspaceToCompilerInput(invalidSession, objective, {
      requestId: "mail-comparison-invalid-domain",
      revision: 1,
      previousPlan: null,
      requestedGrammar: null,
      representationNeed: null,
      precisionRequirement: null,
      densityPreference: null,
      familiarity: "occasional",
      interruption: "continuation",
      reducedMotion: false,
    });
    const plan = compileCognitiveSurface(input);
    const markup = renderToStaticMarkup(
      createElement(() => renderWorkspaceSurfaceForPlan(invalidSurface, plan)),
    );

    expect(input.comparison).toBeNull();
    expect(markup).toContain("Inbox dashboard unavailable");
    expect(markup).not.toContain('data-representation="comparison_matrix"');
  });
});
