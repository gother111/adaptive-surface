import { History, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Presence } from "@/components/motion/Presence";
import { sortContextCapsulesNewestFirst } from "@/components/workspace/ContextCapsuleResumeCard";
import {
  WorkspaceCognitiveContinuity,
  WorkspaceCognitiveInspector,
  WorkspacePrimaryActionConsequence,
} from "@/components/workspace/WorkspaceCognitiveInspector";
import { WorkspaceSemanticEcho } from "@/components/workspace/WorkspaceSemanticEcho";
import {
  WorkspacePresentationScrollProvider,
  WorkspacePresentationSurfaceScope,
  resolveWorkspacePresentationKeyboardScroll,
  type WorkspacePresentationScrollDirection,
} from "@/components/workspace/workspace-presentation-scroll";
import {
  resolveWorkspaceDisclosureRuntime,
  resolveWorkspaceSupportGroupDisclosure,
  type WorkspaceCompletedActionEvidenceSet,
  type WorkspaceDisclosureRuntimeModel,
} from "@/components/workspace/workspace-disclosure-runtime";
import {
  deriveFoundationAnnouncementCandidates,
  composeWorkspaceAnnouncement,
  isFoundationAnnouncementSurface,
  resolveWorkspaceCognitiveAnnouncementState,
  type WorkspaceCognitiveAnnouncementCategoryKeys,
  type WorkspaceAnnouncementCandidate,
} from "@/components/workspace/workspace-announcement-runtime";
import {
  WORKSPACE_TRANSITION_DEFERRED_MESSAGE,
  createWorkspaceTransitionTimeline,
  resolveWorkspaceDeltaEmphasisPlan,
  resolveWorkspaceTransitionTimelineFrame,
  resolveWorkspaceTransitionRuntime,
  scheduleWorkspaceTransitionTimeline,
  type WorkspaceTransitionTimelineFrame,
  type WorkspaceTransitionRuntimeState,
} from "@/components/workspace/workspace-transition-runtime";
import { createMotionTransition, getMotionPresetVariants } from "@/components/motion/presets";
import { buildResumeBrief, type ContextCapsuleV1 } from "@/context-capsules";
import { cn } from "@/lib/utils";
import { readExactVisibleApprovalBinding } from "@/local-context/approval-binding";
import { isProjectCatchUpJudgeMode } from "@/project-catchup/judge-workspace";
import {
  createInitialPresentationState,
  readPresentationScroll,
  recordPresentationScroll,
  shouldFreezeStructuralAdaptation,
  type InteractionState,
} from "@/surface-system/reconciliation";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { readWorkspaceEmailDraftSurfacePropsV1 } from "@/workspace/email-draft-contract";
import type { SurfaceInstance, Utterance, WorkspaceSession } from "@/workspace/types";

const moduleRelayoutTransition = createMotionTransition("module-relayout");
const railOpenTransition = createMotionTransition("rail-open");
const railCloseTransition = createMotionTransition("rail-close");
const contentUpdateTransition = createMotionTransition("content-update");
const moduleRelayoutVariants = getMotionPresetVariants("module-relayout");
const contentUpdateVariants = getMotionPresetVariants("content-update");

export type WorkspaceDensity = "focus" | "standard" | "dense";

export interface WorkspaceContinuityHints {
  goal?: string | null;
  operation?: string | null;
  workflowStep?: string | null;
  progressLabel?: string | null;
  latestChange?: string | null;
  morphReason?: string | null;
  unresolvedCount?: number | null;
  primaryActionLabel?: string | null;
  changedSurfaceIds?: string[];
}

export interface WorkspaceContinuityModel {
  goal: string;
  operation: string;
  workflowStep: string | null;
  progressLabel: string | null;
  latestChange: string | null;
  morphReason: string | null;
  unresolvedCount: number | null;
  primaryActionLabel: string | null;
  changedSurfaceIds: string[];
}

export interface WorkspaceDelta {
  addedCount: number;
  updatedCount: number;
  removedCount: number;
  changedSurfaceIds: string[];
  summary: string | null;
  announcementSummary: string | null;
  foundationAnnouncements: WorkspaceAnnouncementCandidate[];
  eventSequence: number;
}

export function resolveWorkspaceRailScrollKey(input: {
  sessionId: string;
  goalId?: string | null;
  focalObjectId?: string | null;
  mainSurfaceId?: string | null;
  zone: "context" | "inspector";
}) {
  const sessionId = input.sessionId.trim();
  const scopeId = [input.goalId, input.focalObjectId, input.mainSurfaceId]
    .find((candidate) => candidate?.trim())
    ?.trim();

  if (!sessionId || !scopeId) {
    return null;
  }

  return `workspace:${sessionId}:scope:${scopeId}:rail:${input.zone}`;
}

interface WorkspaceGridProps {
  session: WorkspaceSession;
  renderSurface: (
    surface: SurfaceInstance,
    structurallyAcceptedCompilerPlan: CompiledSurfacePlanV1 | null,
    structurallyAcceptedPrimary: boolean,
  ) => ReactNode;
  continuity?: WorkspaceContinuityHints;
  density?: WorkspaceDensity;
  onDensityChange?: (density: WorkspaceDensity) => void;
  emptyStageContent?: ReactNode;
  compilerPlan?: CompiledSurfacePlanV1 | null;
  completedActionEvidence?: WorkspaceCompletedActionEvidenceSet | null;
}

interface WorkspaceInteractionInput {
  commandOpen: boolean;
  dragging: boolean;
  editing: boolean;
  focusedSurface: boolean;
  listening: boolean;
  listeningRequested: boolean;
  partialTranscript: string;
}

interface WorkspaceRailStateInput {
  contextOpen: boolean;
  inspectorOpen: boolean;
}

interface JudgeResponsiveRailInput {
  bottomDockCount: number;
  rightRailCount: number;
  wideWorkspace: boolean;
}

export interface WorkspaceStructuralSnapshot {
  sessionId: string;
  primarySurfaceId: string | null;
  focalSurfaceId: string | null;
  mainSurfaceId: string | null;
  leftRailSurfaceIds: string[];
  rightRailSurfaceIds: string[];
  actionDockSurfaceIds: string[];
  immediateApprovalSurfaceIds: string[];
  surfaces: SurfaceInstance[];
  structuralKey: string;
}

const workspaceDensityOptions: Array<{ id: WorkspaceDensity; label: string }> = [
  { id: "focus", label: "Focus" },
  { id: "standard", label: "Standard" },
  { id: "dense", label: "Dense" },
];

const emptyWorkspaceDelta: WorkspaceDelta = {
  addedCount: 0,
  updatedCount: 0,
  removedCount: 0,
  changedSurfaceIds: [],
  summary: null,
  announcementSummary: null,
  foundationAnnouncements: [],
  eventSequence: 0,
};

export function resolveWorkspaceTransitionContinuityHints(
  hints: WorkspaceContinuityHints | undefined,
  state: WorkspaceTransitionRuntimeState,
  deferredMessage = WORKSPACE_TRANSITION_DEFERRED_MESSAGE,
): WorkspaceContinuityHints | undefined {
  if (state !== "deferred") {
    return hints;
  }

  return {
    ...hints,
    latestChange: deferredMessage,
    morphReason: null,
    changedSurfaceIds: [],
  };
}

export function formatReviewOnlyPrimaryActionLabel(label: string): string {
  const normalized = label.trim();
  return /^review\b/i.test(normalized)
    ? normalized
    : `Review next step: ${normalized}`;
}

export function WorkspaceGrid({
  session,
  renderSurface,
  continuity: continuityHints,
  density: controlledDensity,
  onDensityChange,
  emptyStageContent,
  compilerPlan,
  completedActionEvidence,
}: WorkspaceGridProps) {
  const judgeMode = isProjectCatchUpJudgeMode();
  const commandOpen = useSurfaceStore((state) => state.commandOpen);
  const listening = useSurfaceStore((state) => state.listening);
  const listeningRequested = useSurfaceStore((state) => state.listeningRequested);
  const partialTranscript = useSurfaceStore((state) => state.partialTranscript);
  const explicitDensityPreference = useSurfaceStore((state) => state.surfaceDensityPreference);
  const clearDensityPreference = useSurfaceStore((state) => state.clearSurfaceDensityPreference);
  const contextCapsules = useSurfaceStore((state) => state.contextCapsules);
  const resumeContextCapsule = useSurfaceStore((state) => state.resumeContextCapsule);
  const discardContextCapsule = useSurfaceStore((state) => state.discardContextCapsule);
  const discardAllContextCapsules = useSurfaceStore((state) => state.discardAllContextCapsules);
  const acknowledgeApprovalPresentation = useSurfaceStore(
    (state) => state.acknowledgeApprovalPresentation,
  );
  const actionDockHeadingId = useId();
  const stageRegionId = useId();
  const reducedMotion = useReducedMotion() === true;
  const [draggingSurfaceId, setDraggingSurfaceId] = useState<string | null>(null);
  const [fieldEditing, setFieldEditing] = useState(false);
  const [focusedSurfaceId, setFocusedSurfaceId] = useState<string | null>(null);
  const workspaceRootRef = useRef<HTMLElement>(null);
  const presentationStateRef = useRef(createInitialPresentationState());
  const workspaceInteraction = {
    commandOpen,
    dragging: Boolean(draggingSurfaceId),
    editing: fieldEditing,
    focusedSurface: focusedSurfaceId !== null,
    listening,
    listeningRequested,
    partialTranscript,
  };
  const transitionRuntime = useStructurallyAcceptedCompilerPlan(
    compilerPlan ?? null,
    workspaceInteraction,
    reducedMotion,
  );
  const focalCompilerPlan = transitionRuntime.acceptedPlan;
  const latestWorkspaceSnapshot = useMemo(
    () => createWorkspaceStructuralSnapshot(session, compilerPlan ?? null),
    [compilerPlan, session],
  );
  const workspaceSnapshotRuntime = useStructurallyAcceptedWorkspaceSnapshot(
    latestWorkspaceSnapshot,
    session,
    workspaceInteraction,
    transitionRuntime.frozen,
  );
  const structuralWorkspaceSnapshot = workspaceSnapshotRuntime.acceptedSnapshot;
  const protectedInteraction = shouldFreezeWorkspaceStructuralAdaptation(workspaceInteraction);
  const approvalReconciledCompilerPlan = reconcileProtectedApprovalCompilerPresentation(
    focalCompilerPlan,
    compilerPlan ?? null,
    latestWorkspaceSnapshot.immediateApprovalSurfaceIds,
    protectedInteraction,
  );
  const structuralCompilerPlan = reconcileProtectedComparisonSelection(
    approvalReconciledCompilerPlan,
    compilerPlan ?? null,
    protectedInteraction,
  );
  const disclosureRuntime = useMemo(
    () => resolveWorkspaceDisclosureRuntime(structuralCompilerPlan, completedActionEvidence),
    [completedActionEvidence, structuralCompilerPlan],
  );
  const effectiveTransitionState = workspaceSnapshotRuntime.deferred
    ? "deferred"
    : transitionRuntime.state;
  const transitionTimelineDeferred = effectiveTransitionState === "deferred"
    || shouldFreezeWorkspaceStructuralAdaptation(workspaceInteraction);
  const transitionTimelineFrame = useWorkspaceSemanticTransitionTimeline(
    focalCompilerPlan,
    reducedMotion,
    transitionTimelineDeferred,
  );
  const deltaEmphasisCompilerPlan = resolveWorkspaceDeltaEmphasisPlan(
    structuralCompilerPlan,
    transitionTimelineFrame.deltaEmphasisActive,
  );
  const activeSurfaces = structuralWorkspaceSnapshot.surfaces;
  const activeSurfaceById = new Map(activeSurfaces.map((surface) => [surface.id, surface]));
  const immediateApprovalSurfaceIds = new Set(
    structuralWorkspaceSnapshot.immediateApprovalSurfaceIds,
  );
  const mainSurface = structuralWorkspaceSnapshot.mainSurfaceId
    ? activeSurfaceById.get(structuralWorkspaceSnapshot.mainSurfaceId)
    : undefined;
  const renderStructurallyAcceptedSurface = (surface: SurfaceInstance) => (
    <WorkspacePresentationSurfaceScope surfaceId={surface.id}>
      {renderSurface(
        surface,
        immediateApprovalSurfaceIds.has(surface.id)
          ? compilerPlan ?? structuralCompilerPlan
          : deltaEmphasisCompilerPlan,
        surface.id === structuralWorkspaceSnapshot.mainSurfaceId,
      )}
    </WorkspacePresentationSurfaceScope>
  );
  const stageScrollKey = mainSurface
    ? `workspace:${structuralWorkspaceSnapshot.sessionId}:surface:${mainSurface.id}:stage`
    : null;
  const restoredStageScrollTop = stageScrollKey
    ? readPresentationScroll(presentationStateRef.current, stageScrollKey).top
    : 0;
  const leftRail = structuralWorkspaceSnapshot.leftRailSurfaceIds.flatMap((surfaceId) => {
    const surface = activeSurfaceById.get(surfaceId);
    return surface ? [surface] : [];
  });
  const rightRail = structuralWorkspaceSnapshot.rightRailSurfaceIds.flatMap((surfaceId) => {
    const surface = activeSurfaceById.get(surfaceId);
    return surface ? [surface] : [];
  });
  const capabilityInspectorRevision = latestCapabilityInspectorRevision(rightRail);
  const observedCapabilityInspectorRevisionRef = useRef(capabilityInspectorRevision);
  const contextRailScrollKey = resolveWorkspaceRailScrollKey({
    sessionId: structuralWorkspaceSnapshot.sessionId,
    goalId: structuralCompilerPlan?.goal.id,
    focalObjectId: structuralCompilerPlan?.focalObjectId,
    mainSurfaceId: structuralWorkspaceSnapshot.mainSurfaceId,
    zone: "context",
  });
  const inspectorRailScrollKey = resolveWorkspaceRailScrollKey({
    sessionId: structuralWorkspaceSnapshot.sessionId,
    goalId: structuralCompilerPlan?.goal.id,
    focalObjectId: structuralCompilerPlan?.focalObjectId,
    mainSurfaceId: structuralWorkspaceSnapshot.mainSurfaceId,
    zone: "inspector",
  });
  const bottomDock = structuralWorkspaceSnapshot.actionDockSurfaceIds.flatMap((surfaceId) => {
    const surface = activeSurfaceById.get(surfaceId);
    return surface ? [surface] : [];
  });
  const contextAvailable = leftRail.length > 0 || disclosureRuntime.hasContextContent;
  const inspectorAvailable = rightRail.length > 0 || disclosureRuntime.hasInspectorContent;
  const contextSupplement = disclosureRuntime.hasContextContent
    ? <WorkspaceCognitiveInspector model={disclosureRuntime} region="context" />
    : null;
  const inspectorSupplement = disclosureRuntime.hasInspectorContent
    ? <WorkspaceCognitiveInspector model={disclosureRuntime} region="inspector" />
    : null;
  const [localDensity, setLocalDensity] = useState<WorkspaceDensity>("standard");
  const density = resolveWorkspaceDensity({
    explicitPreference: explicitDensityPreference,
    structurallyAcceptedDensity: structuralCompilerPlan?.density,
    controlledDensity,
    localDensity,
  });
  const actionDock = getActionDockPresentation(bottomDock, structuralCompilerPlan, density);
  const immediatelyVisibleApprovalSurfaceIds = getImmediatelyVisibleApprovalSurfaceIds(actionDock);
  const immediatelyVisibleApprovalSurfaceKey = immediatelyVisibleApprovalSurfaceIds.join("\u0000");
  const observedDelta = useWorkspaceDelta(
    activeSurfaces,
    session.id,
    structuralWorkspaceSnapshot.sessionId,
  );
  const structuralPrimaryAction = structuralCompilerPlan?.actions.find((action) => action.role === "primary")
    ?? null;
  const suppressUnboundDefaultAction = isNonActionableDefaultAction(
    structuralCompilerPlan,
    structuralPrimaryAction,
  );
  const primaryActionConsequence = suppressUnboundDefaultAction
    ? null
    : disclosureRuntime.primaryActionConsequence;
  const acceptedContinuityHints = resolveWorkspaceTransitionContinuityHints(
    continuityHints,
    effectiveTransitionState,
    transitionRuntime.explanation ?? WORKSPACE_TRANSITION_DEFERRED_MESSAGE,
  );
  const continuity = deriveWorkspaceContinuity(session, structuralCompilerPlan
    ? {
        ...acceptedContinuityHints,
        goal: structuralCompilerPlan.goal.label,
        operation: structuralCompilerPlan.activeOperationLabel,
        unresolvedCount: structuralCompilerPlan.reasoningState
          ? structuralCompilerPlan.reasoningState.unresolvedQuestions.length || null
          : acceptedContinuityHints?.unresolvedCount,
        primaryActionLabel: structuralPrimaryAction && !suppressUnboundDefaultAction
          ? structuralPrimaryAction.controlSurfaceId === null
            ? formatReviewOnlyPrimaryActionLabel(structuralPrimaryAction.label)
            : structuralPrimaryAction.label
          : null,
      }
    : acceptedContinuityHints);
  const changedSurfaceIds = new Set(transitionTimelineFrame.deltaEmphasisActive
    ? [
        ...observedDelta.changedSurfaceIds,
        ...continuity.changedSurfaceIds,
        ...(structuralCompilerPlan?.transition.stages.flatMap((stage) => (
          stage.semanticOperation === "highlight_delta"
            ? stage.targetObjectIds.filter((targetId) => activeSurfaceById.has(targetId))
            : []
        )) ?? []),
      ]
    : []);
  const deltaSummary = continuity.latestChange ?? observedDelta.summary;
  const compilerAnnouncement = resolveCompilerAnnouncementEvent(structuralCompilerPlan);
  const politeAnnouncement = useWorkspacePoliteAnnouncement({
    sessionId: session.id,
    acceptedSessionId: structuralWorkspaceSnapshot.sessionId,
    surfaces: activeSurfaces,
    presentSurfaceIds: session.surfaces.map((surface) => surface.id),
    compilerEventKey: compilerAnnouncement?.key ?? null,
    compilerSummary: compilerAnnouncement?.summary ?? null,
    disclosureRuntime,
  });
  const compiledContextDefaultOpen = shouldOpenCompiledRailByDefault(structuralCompilerPlan, "context");
  const compiledInspectorDefaultOpen = shouldOpenCompiledRailByDefault(structuralCompilerPlan, "inspector");
  const [contextOpen, setContextOpen] = useStoredBoolean(
    "adaptive-surface.context-rail-open.v2",
    judgeMode || compiledContextDefaultOpen,
    !judgeMode,
  );
  const [inspectorOpen, setInspectorOpen] = useStoredBoolean(
    "adaptive-surface.inspector-rail-open.v2",
    (judgeMode && inspectorAvailable) || compiledInspectorDefaultOpen,
    !judgeMode,
  );
  const [wideWorkspace, setWideWorkspace] = useState(() => (
    globalThis.window?.matchMedia?.("(min-width: 1100px)").matches ?? true
  ));
  const layoutAnimationsEnabled =
    shouldEnableWorkspaceLayoutAnimations(
      workspaceInteraction,
      effectiveTransitionState,
      reducedMotion,
    );
  const effectiveContextOpen = contextOpen && (judgeMode || contextAvailable);
  const effectiveInspectorOpen = inspectorOpen && (judgeMode || inspectorAvailable);
  const railState = getWorkspaceRailState({
    contextOpen: effectiveContextOpen,
    inspectorOpen: effectiveInspectorOpen,
  });

  function changeDensity(nextDensity: WorkspaceDensity) {
    if (controlledDensity === undefined) {
      setLocalDensity(nextDensity);
    }
    onDensityChange?.(nextDensity);
  }

  function toggleRail(target: "context" | "inspector") {
    const next = resolveResponsiveRailToggle({
      contextOpen,
      inspectorOpen,
      target,
      wideWorkspace,
    });
    setContextOpen(next.contextOpen);
    setInspectorOpen(next.inspectorOpen);
  }

  useEffect(() => {
    const wideWorkspaceQuery = globalThis.window?.matchMedia?.("(min-width: 1100px)");
    if (!wideWorkspaceQuery) {
      return;
    }

    const synchronizeWorkspaceWidth = () => setWideWorkspace(wideWorkspaceQuery.matches);
    synchronizeWorkspaceWidth();
    wideWorkspaceQuery.addEventListener("change", synchronizeWorkspaceWidth);
    return () => wideWorkspaceQuery.removeEventListener("change", synchronizeWorkspaceWidth);
  }, []);

  useEffect(() => {
    if (wideWorkspace || !contextOpen || !inspectorOpen) {
      return;
    }
    setInspectorOpen(false);
  }, [contextOpen, inspectorOpen, setInspectorOpen, wideWorkspace]);

  useEffect(() => {
    const previousRevision = observedCapabilityInspectorRevisionRef.current;
    observedCapabilityInspectorRevisionRef.current = capabilityInspectorRevision;
    if (!shouldRevealCapabilityInspector(previousRevision, capabilityInspectorRevision)) {
      return;
    }
    if (!wideWorkspace) {
      setContextOpen(false);
    }
    setInspectorOpen(true);
  }, [
    capabilityInspectorRevision,
    setContextOpen,
    setInspectorOpen,
    wideWorkspace,
  ]);

  useEffect(() => {
    if (!judgeMode) {
      return;
    }
    const nextRailState = getJudgeResponsiveRailState({
      bottomDockCount: bottomDock.length,
      rightRailCount: rightRail.length + (disclosureRuntime.hasInspectorContent ? 1 : 0),
      wideWorkspace,
    });
    if (!nextRailState) {
      return;
    }

    setContextOpen(nextRailState.contextOpen);
    setInspectorOpen(nextRailState.inspectorOpen);
  }, [
    bottomDock.length,
    disclosureRuntime.hasInspectorContent,
    judgeMode,
    rightRail.length,
    setContextOpen,
    setInspectorOpen,
    wideWorkspace,
  ]);

  useEffect(() => {
    if (!draggingSurfaceId) {
      return;
    }

    const clearDraggingSurface = () => setDraggingSurfaceId(null);
    window.addEventListener("pointerup", clearDraggingSurface);
    window.addEventListener("pointercancel", clearDraggingSurface);
    window.addEventListener("blur", clearDraggingSurface);

    return () => {
      window.removeEventListener("pointerup", clearDraggingSurface);
      window.removeEventListener("pointercancel", clearDraggingSurface);
      window.removeEventListener("blur", clearDraggingSurface);
    };
  }, [draggingSurfaceId]);

  useEffect(() => {
    if (
      focusedSurfaceId !== null &&
      !activeSurfaces.some((surface) => surface.id === focusedSurfaceId)
    ) {
      setFocusedSurfaceId(null);
    }
  }, [activeSurfaces, focusedSurfaceId]);

  useLayoutEffect(() => {
    const workspaceRoot = workspaceRootRef.current;
    const activeElement = typeof document === "undefined" ? null : document.activeElement;
    if (!workspaceRoot) return;

    const nextFocus = resolveWorkspaceProtectedFocusState(
      activeElement,
      activeElement !== null && workspaceRoot.contains(activeElement),
    );
    if (fieldEditing !== nextFocus.fieldEditing) {
      setFieldEditing(nextFocus.fieldEditing);
    }
    if (focusedSurfaceId !== nextFocus.focusedSurfaceId) {
      setFocusedSurfaceId(nextFocus.focusedSurfaceId);
    }
  });

  useLayoutEffect(() => {
    const binding = readExactVisibleApprovalBinding(session);
    if (
      binding === null
      || !immediatelyVisibleApprovalSurfaceIds.includes(binding.controlSurfaceId)
    ) {
      return;
    }

    acknowledgeApprovalPresentation({
      actionId: binding.actionId,
      referentId: binding.referentId,
      controlSurfaceId: binding.controlSurfaceId,
      previewRevision: binding.previewRevision,
    });
  }, [
    acknowledgeApprovalPresentation,
    immediatelyVisibleApprovalSurfaceKey,
    session,
  ]);

  return (
    <WorkspacePresentationScrollProvider
      sessionId={structuralWorkspaceSnapshot.sessionId}
      stateRef={presentationStateRef}
    >
      <section
      ref={workspaceRootRef}
      data-judge-workspace={judgeMode ? "true" : "false"}
      data-workspace-density={density}
      data-cognitive-grammar={structuralCompilerPlan?.cognitiveGrammar}
      data-representation={structuralCompilerPlan?.representation.kind}
      data-complexity-level={structuralCompilerPlan?.complexity.level}
      data-approval-required={structuralCompilerPlan ? String(structuralCompilerPlan.approval.required) : undefined}
      data-transition-state={effectiveTransitionState}
      data-transition-timeline={transitionTimelineFrame.phase}
      data-transition-semantic-stage={transitionTimelineFrame.currentSemanticStage ?? "none"}
      data-transition-stage-id={transitionTimelineFrame.currentStageId ?? undefined}
      data-delta-emphasis={transitionTimelineFrame.deltaEmphasisActive ? "active" : "pending"}
      onFocusCapture={(event) => {
        setFocusedSurfaceId(workspaceSurfaceIdForEventTarget(event.target));
        if (isTextEditingTarget(event.target)) setFieldEditing(true);
      }}
      onBlurCapture={(event) => {
        setFocusedSurfaceId(workspaceSurfaceIdForEventTarget(event.relatedTarget));
        setFieldEditing(isTextEditingTarget(event.relatedTarget));
      }}
      className={cn(
        "grid h-screen min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] px-4 pt-16 sm:px-5 lg:px-6",
        judgeMode
          ? "overflow-x-hidden overflow-y-auto pb-24"
          : "overflow-hidden pb-40",
      )}
    >
      <ContinuityBar
        continuity={continuity}
        deltaSummary={deltaSummary}
        politeAnnouncement={politeAnnouncement.message}
        politeAnnouncementKey={politeAnnouncement.key}
        density={density}
        automaticDensity={explicitDensityPreference === null}
        history={session.transcriptHistory}
        contextCapsules={contextCapsules}
        judgeMode={judgeMode}
        contextAvailable={contextAvailable}
        inspectorAvailable={inspectorAvailable}
        contextOpen={effectiveContextOpen}
        inspectorOpen={effectiveInspectorOpen}
        onDensityChange={changeDensity}
        onDensityAuto={clearDensityPreference}
        onResumeContextCapsule={resumeContextCapsule}
        onDiscardContextCapsule={discardContextCapsule}
        onDiscardAllContextCapsules={discardAllContextCapsules}
        onToggleContext={() => toggleRail("context")}
        onToggleInspector={() => toggleRail("inspector")}
        semanticEcho={compilerPlan ? (
          <WorkspaceSemanticEcho
            plan={effectiveTransitionState === "deferred"
              ? structuralCompilerPlan ?? compilerPlan
              : compilerPlan}
            identityPlan={structuralCompilerPlan ?? compilerPlan}
            session={session}
          />
        ) : null}
        disclosureSummary={disclosureRuntime.hasContinuityContent ? (
          <WorkspaceCognitiveContinuity model={disclosureRuntime} />
        ) : null}
      />
      <div
        className="adaptive-workspace-grid mx-auto h-full w-full max-w-[1680px]"
        data-context={railState.context}
        data-density={density}
        data-inspector={railState.inspector}
        data-judge-mode={judgeMode ? "true" : "false"}
        data-workspace-delta={deltaSummary ? "changed" : "stable"}
      >
        <Rail
          open={effectiveContextOpen}
          title="Context"
          description="Sources, constraints, and pinned work"
          emptyLabel="No supporting context is pinned yet."
          showDescription={judgeMode}
          showEmptyState={judgeMode}
          zone="context"
          surfaces={leftRail}
          supplement={contextSupplement}
          changedSurfaceIds={changedSurfaceIds}
          layoutAnimationsEnabled={layoutAnimationsEnabled}
          onSurfacePointerDown={setDraggingSurfaceId}
          scrollKey={contextRailScrollKey}
          restoredScrollTop={contextRailScrollKey
            ? readPresentationScroll(presentationStateRef.current, contextRailScrollKey).top
            : 0}
          onScrollPositionChange={(scrollKey, scrollTop) => {
            presentationStateRef.current = recordPresentationScroll(
              presentationStateRef.current,
              scrollKey,
              { top: scrollTop, left: 0 },
            );
          }}
          renderSurface={renderStructurallyAcceptedSurface}
        />
        <m.main
          data-zone="stage"
          data-motion-path="flip"
          aria-label="Primary workspace surface"
          className="no-drag min-h-0"
          layout={layoutAnimationsEnabled}
          transition={{ layout: moduleRelayoutTransition }}
        >
          <StageViewport
            regionId={stageRegionId}
            surface={mainSurface}
            changedSurfaceIds={changedSurfaceIds}
            emptyContent={emptyStageContent}
            layoutAnimationsEnabled={layoutAnimationsEnabled}
            onSurfacePointerDown={setDraggingSurfaceId}
            scrollKey={stageScrollKey}
            restoredScrollTop={restoredStageScrollTop}
            onScrollPositionChange={(scrollKey, scrollTop) => {
              presentationStateRef.current = recordPresentationScroll(
                presentationStateRef.current,
                scrollKey,
                { top: scrollTop, left: 0 },
              );
            }}
            renderSurface={renderStructurallyAcceptedSurface}
          />
        </m.main>
        <Rail
          open={effectiveInspectorOpen}
          title="Inspector"
          description="Why, assumptions, and next action"
          emptyLabel="Inspector stays quiet until details or approval matter."
          showDescription={judgeMode}
          showEmptyState={judgeMode}
          zone="inspector"
          surfaces={rightRail}
          supplement={inspectorSupplement}
          changedSurfaceIds={changedSurfaceIds}
          layoutAnimationsEnabled={layoutAnimationsEnabled}
          onSurfacePointerDown={setDraggingSurfaceId}
          scrollKey={inspectorRailScrollKey}
          restoredScrollTop={inspectorRailScrollKey
            ? readPresentationScroll(presentationStateRef.current, inspectorRailScrollKey).top
            : 0}
          onScrollPositionChange={(scrollKey, scrollTop) => {
            presentationStateRef.current = recordPresentationScroll(
              presentationStateRef.current,
              scrollKey,
              { top: scrollTop, left: 0 },
            );
          }}
          renderSurface={renderStructurallyAcceptedSurface}
        />
        {actionDock.orderedVisible.length
        || actionDock.reviewAction
        || primaryActionConsequence ? (
          <div
            data-zone="interaction"
            data-action-dock="actions"
            data-action-binding={actionDock.reviewAction ? "review_only" : actionDock.bindingStatus}
            role="region"
            aria-labelledby={actionDockHeadingId}
            tabIndex={0}
            className={cn(
              "workspace-action-dock no-drag grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto rounded-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 xl:col-span-full",
              judgeMode
                ? "max-h-[min(35vh,22rem)] scroll-pb-3 overflow-x-hidden pb-3 min-[1100px]:max-h-[min(42vh,22rem)]"
                : "max-h-52 scroll-pb-3 overflow-x-auto pb-3",
              actionDock.secondary.length > 0 && "xl:grid-cols-[repeat(2,minmax(0,1fr))]",
            )}
          >
            <h2 id={actionDockHeadingId} className="sr-only">Action Dock</h2>
            <WorkspacePrimaryActionConsequence
              consequence={primaryActionConsequence}
            />
            {actionDock.reviewAction ? (
              <button
                type="button"
                data-action-priority="primary"
                data-compiler-action-id={actionDock.reviewAction.id}
                aria-controls={stageRegionId}
                className="surface-panel-elevated motion-control min-h-11 min-w-0 p-4 text-start focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 xl:col-span-full"
                onClick={() => document.getElementById(stageRegionId)?.focus({ preventScroll: true })}
              >
                <span className="block text-sm font-semibold text-foreground">Review next step</span>
                <span className="mt-1 block text-xs leading-5 surface-muted-text">
                  {actionDock.reviewAction.label}. Focus the current surface; no external action will run.
                </span>
              </button>
            ) : null}
            <Presence popLayout>
              {actionDock.orderedVisible.map(({ surface, actionPriority }) => (
                <WorkspaceSurfaceMotionCard
                  key={surface.id}
                  className="min-w-0"
                  surfaceId={surface.id}
                  actionPriority={actionPriority}
                  changed={changedSurfaceIds.has(surface.id)}
                  layoutAnimationsEnabled={layoutAnimationsEnabled}
                  onSurfacePointerDown={setDraggingSurfaceId}
                >
                  {renderStructurallyAcceptedSurface(surface)}
                </WorkspaceSurfaceMotionCard>
              ))}
            </Presence>
            {actionDock.hidden.length ? (
              <ActionDockOverflow
                surfaces={actionDock.hidden}
                changedSurfaceIds={changedSurfaceIds}
                layoutAnimationsEnabled={layoutAnimationsEnabled}
                onSurfacePointerDown={setDraggingSurfaceId}
                renderSurface={renderStructurallyAcceptedSurface}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      </section>
    </WorkspacePresentationScrollProvider>
  );
}

export function ContinuityBar({
  continuity,
  deltaSummary,
  politeAnnouncement,
  politeAnnouncementKey,
  density,
  automaticDensity = false,
  history,
  contextCapsules = [],
  judgeMode,
  contextAvailable,
  inspectorAvailable,
  contextOpen,
  inspectorOpen,
  onDensityChange,
  onDensityAuto,
  onResumeContextCapsule,
  onDiscardContextCapsule,
  onDiscardAllContextCapsules,
  onToggleContext,
  onToggleInspector,
  semanticEcho,
  disclosureSummary,
}: {
  continuity: WorkspaceContinuityModel;
  deltaSummary: string | null;
  politeAnnouncement?: string | null;
  politeAnnouncementKey?: number;
  density: WorkspaceDensity;
  automaticDensity?: boolean;
  history: Utterance[];
  contextCapsules?: readonly ContextCapsuleV1[];
  judgeMode: boolean;
  contextAvailable: boolean;
  inspectorAvailable: boolean;
  contextOpen: boolean;
  inspectorOpen: boolean;
  onDensityChange: (density: WorkspaceDensity) => void;
  onDensityAuto?: () => void;
  onResumeContextCapsule?: (capsuleId: string) => void;
  onDiscardContextCapsule?: (capsuleId: string) => void;
  onDiscardAllContextCapsules?: () => void;
  onToggleContext: () => void;
  onToggleInspector: () => void;
  semanticEcho?: ReactNode;
  disclosureSummary?: ReactNode;
}) {
  const continuityHeadingId = useId();
  const unresolvedLabel = continuity.unresolvedCount === null
    ? null
    : `${continuity.unresolvedCount} unresolved`;
  const latestChange = continuity.latestChange ?? deltaSummary;

  return (
    <header
      role="region"
      aria-labelledby={continuityHeadingId}
      className="workspace-continuity-bar no-drag mx-auto mb-3 flex w-full max-w-[1680px] flex-wrap items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface-1/70 px-3 py-2 shadow-[var(--shadow-surface)] backdrop-blur-md"
    >
      <h2 id={continuityHeadingId} className="sr-only">Workspace continuity</h2>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] surface-meta-text">Goal</span>
          <span className="min-w-0 text-sm font-medium">{continuity.goal}</span>
          {continuity.workflowStep ? <span className="text-xs surface-muted-text">· {continuity.workflowStep}</span> : null}
          {continuity.progressLabel ? <span className="text-xs surface-muted-text">· {continuity.progressLabel}</span> : null}
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs surface-muted-text">
          <span><span className="sr-only">Dominant operation: </span>{continuity.operation}</span>
          {unresolvedLabel ? (
            <>
              <span aria-hidden="true">/</span>
              <span>{unresolvedLabel}</span>
            </>
          ) : null}
          {latestChange ? (
            <>
              <span aria-hidden="true">/</span>
              <span className="min-w-0" title={latestChange}>Updated: {latestChange}</span>
            </>
          ) : null}
          {continuity.primaryActionLabel ? (
            <>
              <span aria-hidden="true">/</span>
              <span className="text-foreground">Next: {continuity.primaryActionLabel}</span>
            </>
          ) : null}
          {continuity.morphReason && continuity.morphReason !== latestChange ? (
            <>
              <span aria-hidden="true">/</span>
              <span title={continuity.morphReason}>Why: {continuity.morphReason}</span>
            </>
          ) : null}
          {judgeMode ? (
            <>
              <span aria-hidden="true">/</span>
              <span>Local-first scope</span>
            </>
          ) : null}
        </div>
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          <span key={politeAnnouncementKey ?? 0}>
            {politeAnnouncement === undefined ? deltaSummary ?? "" : politeAnnouncement ?? ""}
          </span>
        </div>
      </div>
      <div className="workspace-continuity-controls flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-1">
        {onDensityAuto ? (
          <select
            aria-label="Workspace density"
            className="workspace-density-mobile rounded-md border border-border-subtle bg-surface-1 px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            value={automaticDensity ? "auto" : density}
            onChange={(event) => {
              const nextDensity = event.currentTarget.value;
              if (nextDensity === "auto") {
                onDensityAuto();
              } else if (
                nextDensity === "focus"
                || nextDensity === "standard"
                || nextDensity === "dense"
              ) {
                onDensityChange(nextDensity);
              }
            }}
          >
            <option value="auto">Auto density</option>
            {workspaceDensityOptions.map((option) => (
              <option value={option.id} key={option.id}>{option.label} density</option>
            ))}
          </select>
        ) : null}
        <fieldset className="workspace-density-control" aria-label="Workspace density">
          <legend className="sr-only">Workspace density</legend>
          {onDensityAuto ? (
            <button
              type="button"
              className="workspace-density-button"
              aria-label="Automatic workspace density"
              aria-pressed={automaticDensity}
              onClick={onDensityAuto}
            >
              Auto
            </button>
          ) : null}
          {workspaceDensityOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              className="workspace-density-button"
              aria-label={`${option.label} workspace density`}
              aria-pressed={!automaticDensity && density === option.id}
              onClick={() => onDensityChange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </fieldset>
        <HistoryDisclosure
          history={history}
          contextCapsules={contextCapsules}
          onResumeContextCapsule={onResumeContextCapsule}
          onDiscardContextCapsule={onDiscardContextCapsule}
          onDiscardAllContextCapsules={onDiscardAllContextCapsules}
        />
        {judgeMode || contextAvailable ? <button
          type="button"
          data-rail-toggle="context"
          className="surface-segmented-item"
          aria-controls="workspace-context-rail"
          aria-expanded={contextOpen}
          aria-label={contextOpen ? "Collapse context rail" : "Open context rail"}
          aria-pressed={contextOpen}
          onClick={onToggleContext}
        >
          {contextOpen ? <PanelLeftClose aria-hidden="true" className="size-4" /> : <PanelLeftOpen aria-hidden="true" className="size-4" />}
        </button> : null}
        {judgeMode || inspectorAvailable ? <button
          type="button"
          data-rail-toggle="inspector"
          className="surface-segmented-item"
          aria-controls="workspace-inspector-rail"
          aria-expanded={inspectorOpen}
          aria-label={inspectorOpen ? "Collapse inspector rail" : "Open inspector rail"}
          aria-pressed={inspectorOpen}
          onClick={onToggleInspector}
        >
          {inspectorOpen ? <PanelRightClose aria-hidden="true" className="size-4" /> : <PanelRightOpen aria-hidden="true" className="size-4" />}
        </button> : null}
      </div>
      {semanticEcho ? <div className="basis-full">{semanticEcho}</div> : null}
      {disclosureSummary ? <div className="basis-full">{disclosureSummary}</div> : null}
    </header>
  );
}

function HistoryDisclosure({
  history,
  contextCapsules,
  onResumeContextCapsule,
  onDiscardContextCapsule,
  onDiscardAllContextCapsules,
}: {
  history: Utterance[];
  contextCapsules: readonly ContextCapsuleV1[];
  onResumeContextCapsule?: (capsuleId: string) => void;
  onDiscardContextCapsule?: (capsuleId: string) => void;
  onDiscardAllContextCapsules?: () => void;
}) {
  const orderedCapsules = sortContextCapsulesNewestFirst(contextCapsules);
  const totalCount = history.length + orderedCapsules.length;
  if (totalCount === 0) {
    return (
      <span className="workspace-history-trigger" aria-label="No workspace history checkpoints">
        <History className="size-3.5" aria-hidden="true" />
        0
      </span>
    );
  }

  return (
    <details className="workspace-history-disclosure relative">
      <summary
        className="workspace-history-trigger"
        aria-controls="workspace-history-list"
        aria-label={`Open workspace history, ${history.length} ${history.length === 1 ? "checkpoint" : "checkpoints"} and ${orderedCapsules.length} preserved ${orderedCapsules.length === 1 ? "context" : "contexts"}`}
      >
        <History className="size-3.5" aria-hidden="true" />
        {totalCount}
      </summary>
      <div
        id="workspace-history-list"
        className="workspace-history-panel surface-panel-elevated absolute top-12 z-50 max-h-[min(70vh,34rem)] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto p-3"
      >
        <h2 className="text-sm font-medium">Workspace history</h2>
        {orderedCapsules.length > 0 ? (
          <section aria-labelledby="workspace-preserved-contexts-heading" className="mt-3">
            <h3 id="workspace-preserved-contexts-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
              Preserved contexts
            </h3>
            <ol className="mt-2 space-y-2">
              {orderedCapsules.map((capsule) => {
                const brief = buildResumeBrief(capsule);
                return (
                  <li key={capsule.id} className="surface-row px-3 py-2">
                    <p className="text-xs font-medium text-foreground">
                      {capsule.workspace.currentGoal ?? "Preserved workspace"}
                    </p>
                    <p className="mt-1 text-xs leading-5 surface-muted-text">{brief.next}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {onResumeContextCapsule ? (
                        <button
                          type="button"
                          className="surface-segmented-item min-h-9 px-3 text-xs"
                          data-history-resume-context-capsule-id={capsule.id}
                          onClick={() => onResumeContextCapsule(capsule.id)}
                        >
                          Resume
                        </button>
                      ) : null}
                      {onDiscardContextCapsule ? (
                        <button
                          type="button"
                          className="surface-segmented-item min-h-9 px-3 text-xs"
                          data-history-discard-context-capsule-id={capsule.id}
                          onClick={() => onDiscardContextCapsule(capsule.id)}
                        >
                          Discard
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
            {onDiscardAllContextCapsules && orderedCapsules.length > 1 ? (
              <button
                type="button"
                className="mt-2 min-h-9 text-xs font-medium surface-muted-text underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                data-history-discard-all-context-capsules="true"
                onClick={onDiscardAllContextCapsules}
              >
                Discard all preserved contexts
              </button>
            ) : null}
          </section>
        ) : null}
        {history.length > 0 ? (
          <section aria-labelledby="workspace-checkpoints-heading" className="mt-3">
            <h3 id="workspace-checkpoints-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
              Command checkpoints
            </h3>
            <ol className="mt-2 space-y-2 text-xs leading-5 surface-muted-text">
              {history.slice(0, 8).map((checkpoint) => (
                <li key={checkpoint.id} className="surface-row px-3 py-2">{checkpoint.text}</li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
    </details>
  );
}

export function resolveWorkspaceVerticalKeyboardScroll(input: {
  altKey?: boolean;
  clientHeight: number;
  ctrlKey?: boolean;
  currentTop: number;
  defaultPrevented?: boolean;
  direction: WorkspacePresentationScrollDirection;
  enabled: boolean;
  inert?: boolean;
  key: string;
  metaKey?: boolean;
  ownsScrollOwner: boolean;
  scrollHeight: number;
  shiftKey?: boolean;
}): number | null {
  if (
    !input.enabled
    || input.inert
    || !input.ownsScrollOwner
    || input.defaultPrevented
    || input.altKey
    || input.ctrlKey
    || input.metaKey
    || !Number.isFinite(input.clientHeight)
    || input.clientHeight <= 0
    || !Number.isFinite(input.scrollHeight)
  ) {
    return null;
  }

  return resolveWorkspacePresentationKeyboardScroll({
    axes: "y",
    bounds: {
      maxX: 0,
      maxY: Math.max(0, input.scrollHeight - input.clientHeight),
    },
    current: { x: 0, y: input.currentTop },
    direction: input.direction,
    key: input.key,
    shiftKey: input.shiftKey,
    viewportHeight: input.clientHeight,
    viewportWidth: 0,
  })?.y ?? null;
}

function handleWorkspaceVerticalScrollKeyDown<TElement extends HTMLElement>({
  enabled,
  event,
  onScrollPositionChange,
  scrollKey,
}: {
  enabled: boolean;
  event: ReactKeyboardEvent<TElement>;
  onScrollPositionChange: (scrollKey: string, scrollTop: number) => void;
  scrollKey: string | null;
}) {
  const element = event.currentTarget;
  const browserWindow = element.ownerDocument?.defaultView;
  const direction = browserWindow?.getComputedStyle(element).direction === "rtl"
    ? "rtl"
    : "ltr";
  const nextScrollTop = resolveWorkspaceVerticalKeyboardScroll({
    altKey: event.altKey,
    clientHeight: element.clientHeight,
    ctrlKey: event.ctrlKey,
    currentTop: element.scrollTop,
    defaultPrevented: event.defaultPrevented,
    direction,
    enabled,
    inert: element.inert,
    key: event.key,
    metaKey: event.metaKey,
    ownsScrollOwner: event.target === event.currentTarget,
    scrollHeight: element.scrollHeight,
    shiftKey: event.shiftKey,
  });
  if (nextScrollTop === null) return;

  event.preventDefault();
  element.scrollTop = nextScrollTop;
  if (scrollKey) {
    onScrollPositionChange(scrollKey, element.scrollTop);
  }
}

function StageViewport({
  regionId,
  surface,
  changedSurfaceIds,
  emptyContent,
  layoutAnimationsEnabled,
  onSurfacePointerDown,
  scrollKey,
  restoredScrollTop,
  onScrollPositionChange,
  renderSurface,
}: {
  regionId: string;
  surface: SurfaceInstance | undefined;
  changedSurfaceIds: ReadonlySet<string>;
  emptyContent?: ReactNode;
  layoutAnimationsEnabled: boolean;
  onSurfacePointerDown: (surfaceId: string) => void;
  scrollKey: string | null;
  restoredScrollTop: number;
  onScrollPositionChange: (scrollKey: string, scrollTop: number) => void;
  renderSurface: (surface: SurfaceInstance) => ReactNode;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !scrollKey) {
      return;
    }
    viewport.scrollTop = restoredScrollTop;
  }, [restoredScrollTop, scrollKey]);

  if (!surface) {
    if (emptyContent) {
      return (
        <div
          id={regionId}
          ref={viewportRef}
          role="region"
          aria-label="Scrollable primary surface content"
          data-presentation-scroll-id={scrollKey ?? undefined}
          tabIndex={0}
          onKeyDown={(event) => handleWorkspaceVerticalScrollKeyDown({
            enabled: true,
            event,
            onScrollPositionChange,
            scrollKey,
          })}
          onScroll={(event) => {
            if (scrollKey && event.target === event.currentTarget) {
              onScrollPositionChange(scrollKey, event.currentTarget.scrollTop);
            }
          }}
          className="h-full min-h-0 overflow-y-auto rounded-md pe-1"
        >
          {emptyContent}
        </div>
      );
    }

    return (
      <div
        id={regionId}
        role="region"
        aria-label="Primary workspace surface placeholder"
        tabIndex={0}
        className="surface-panel grid h-full place-items-center p-8 text-center"
      >
        <div className="max-w-sm">
          <p className="text-sm font-medium">Stage is reserved</p>
          <p className="mt-2 text-sm leading-6 surface-muted-text">
            The primary artifact will render here without moving context or inspector regions.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      id={regionId}
      ref={viewportRef}
      role="region"
      aria-label="Scrollable primary surface content"
      data-presentation-scroll-id={scrollKey ?? undefined}
      tabIndex={0}
      onKeyDown={(event) => handleWorkspaceVerticalScrollKeyDown({
        enabled: true,
        event,
        onScrollPositionChange,
        scrollKey,
      })}
      onScroll={(event) => {
        if (scrollKey && event.target === event.currentTarget) {
          onScrollPositionChange(scrollKey, event.currentTarget.scrollTop);
        }
      }}
      className={cn(
        "h-full min-h-0 overflow-y-auto rounded-md pe-1 motion-structural focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "scroll-pb-3 pb-3",
      )}
    >
      <Presence mode="popLayout">
        <WorkspaceSurfaceMotionCard
          key={surface.id}
          surfaceId={surface.id}
          changed={changedSurfaceIds.has(surface.id)}
          layoutAnimationsEnabled={layoutAnimationsEnabled}
          onSurfacePointerDown={onSurfacePointerDown}
          className="h-full"
        >
          {renderSurface(surface)}
        </WorkspaceSurfaceMotionCard>
      </Presence>
    </div>
  );
}

function Rail({
  open,
  surfaces,
  changedSurfaceIds,
  renderSurface,
  title,
  description,
  emptyLabel,
  showDescription,
  showEmptyState,
  supplement,
  zone,
  layoutAnimationsEnabled,
  onSurfacePointerDown,
  scrollKey,
  restoredScrollTop,
  onScrollPositionChange,
}: {
  open: boolean;
  surfaces: SurfaceInstance[];
  changedSurfaceIds: ReadonlySet<string>;
  renderSurface: (surface: SurfaceInstance) => ReactNode;
  title: string;
  description: string;
  emptyLabel: string;
  showDescription: boolean;
  showEmptyState: boolean;
  supplement?: ReactNode;
  zone: "context" | "inspector";
  layoutAnimationsEnabled: boolean;
  onSurfacePointerDown: (surfaceId: string) => void;
  scrollKey: string | null;
  restoredScrollTop: number;
  onScrollPositionChange: (scrollKey: string, scrollTop: number) => void;
}) {
  const railRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!open || !rail || !scrollKey) {
      return;
    }
    rail.scrollTop = restoredScrollTop;
  }, [open, restoredScrollTop, scrollKey]);

  if (!surfaces.length && !showEmptyState && !supplement) {
    return null;
  }

  const headingId = `workspace-${zone}-heading`;

  return (
    <m.aside
      ref={railRef}
      id={`workspace-${zone}-rail`}
      data-zone={zone}
      data-presentation-scroll-id={scrollKey ?? undefined}
      data-motion-path="flip"
      aria-labelledby={headingId}
      aria-hidden={!open}
      inert={!open}
      tabIndex={open ? 0 : -1}
      className="no-drag min-h-0 scroll-pb-3 flex-col overflow-auto rounded-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      layout={layoutAnimationsEnabled}
      layoutScroll
      transition={{ layout: zone === "context" ? railOpenTransition : railCloseTransition }}
      onKeyDown={(event) => handleWorkspaceVerticalScrollKeyDown({
        enabled: open,
        event,
        onScrollPositionChange,
        scrollKey,
      })}
      onScroll={(event) => {
        if (scrollKey && event.target === event.currentTarget) {
          onScrollPositionChange(scrollKey, event.currentTarget.scrollTop);
        }
      }}
    >
      <div className="workspace-rail-inner">
        <div className="surface-panel p-3">
          <h2 id={headingId} className="text-sm font-medium">{title}</h2>
          {showDescription ? <p className="mt-1 text-xs leading-5 surface-muted-text">{description}</p> : null}
        </div>
        {supplement}
        <Presence popLayout>
          {surfaces.length ? (
            surfaces.map((surface) => (
              <WorkspaceSurfaceMotionCard
                key={surface.id}
                surfaceId={surface.id}
                changed={changedSurfaceIds.has(surface.id)}
                layoutAnimationsEnabled={layoutAnimationsEnabled}
                onSurfacePointerDown={onSurfacePointerDown}
              >
                {renderSurface(surface)}
              </WorkspaceSurfaceMotionCard>
            ))
          ) : showEmptyState && !supplement ? (
            <WorkspaceEmptyRailCard key="empty" layoutAnimationsEnabled={layoutAnimationsEnabled}>
              {emptyLabel}
            </WorkspaceEmptyRailCard>
          ) : null}
        </Presence>
      </div>
    </m.aside>
  );
}

function WorkspaceSurfaceMotionCard({
  actionPriority,
  changed = false,
  children,
  className = "",
  layoutAnimationsEnabled,
  onSurfacePointerDown,
  surfaceId,
}: {
  actionPriority?: "primary" | "secondary";
  changed?: boolean;
  children: ReactNode;
  className?: string;
  layoutAnimationsEnabled: boolean;
  onSurfacePointerDown: (surfaceId: string) => void;
  surfaceId: string;
}) {
  return (
    <m.div
      className={cn("workspace-surface-card", className)}
      layoutId={`surface:${surfaceId}`}
      data-action-priority={actionPriority}
      data-changed-surface-id={changed ? surfaceId : undefined}
      data-change-state={changed ? "changed" : "stable"}
      data-layout-motion={layoutAnimationsEnabled ? "enabled" : "deferred"}
      data-surface-id={surfaceId}
      layout={layoutAnimationsEnabled}
      variants={moduleRelayoutVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={{
        ...moduleRelayoutTransition,
        layout: moduleRelayoutTransition,
      }}
      onPointerDownCapture={() => onSurfacePointerDown(surfaceId)}
    >
      {children}
    </m.div>
  );
}

function ActionDockOverflow({
  surfaces,
  changedSurfaceIds,
  layoutAnimationsEnabled,
  onSurfacePointerDown,
  renderSurface,
}: {
  surfaces: SurfaceInstance[];
  changedSurfaceIds: ReadonlySet<string>;
  layoutAnimationsEnabled: boolean;
  onSurfacePointerDown: (surfaceId: string) => void;
  renderSurface: (surface: SurfaceInstance) => ReactNode;
}) {
  return (
    <details className="surface-subpanel min-w-0 p-3 text-xs leading-5 surface-muted-text xl:col-span-full">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">
        {surfaces.length} more pending interaction{surfaces.length === 1 ? "" : "s"}
      </summary>
      <div className="mt-2 space-y-2" aria-label="Additional pending interactions">
        {surfaces.map((surface) => (
          <WorkspaceSurfaceMotionCard
            key={surface.id}
            surfaceId={surface.id}
            actionPriority="secondary"
            changed={changedSurfaceIds.has(surface.id)}
            layoutAnimationsEnabled={layoutAnimationsEnabled}
            onSurfacePointerDown={onSurfacePointerDown}
          >
            {renderSurface(surface)}
          </WorkspaceSurfaceMotionCard>
        ))}
      </div>
    </details>
  );
}

function WorkspaceEmptyRailCard({
  children,
  layoutAnimationsEnabled,
}: {
  children: ReactNode;
  layoutAnimationsEnabled: boolean;
}) {
  return (
    <m.div
      className="surface-subpanel p-3 text-xs leading-5 surface-muted-text"
      data-layout-motion={layoutAnimationsEnabled ? "enabled" : "deferred"}
      layout={layoutAnimationsEnabled}
      variants={contentUpdateVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={contentUpdateTransition}
    >
      {children}
    </m.div>
  );
}

export function selectImmediateApprovalSurfaceIds(
  surfaces: readonly SurfaceInstance[],
  compilerPlan: CompiledSurfacePlanV1 | null,
) {
  if (!compilerPlan?.approval?.required || !compilerPlan.approval.actionId) {
    return [];
  }
  const approvalAction = compilerPlan.actions.find((action) => (
    action.role === "primary"
    && action.id === compilerPlan.approval.actionId
    && action.requiresApproval
    && action.controlSurfaceId !== null
  ));
  if (!approvalAction) return [];

  return surfaces.flatMap((surface) => {
    const approval = readRecord(surface.props.approval);
    return isActiveApprovalPreviewSurface(surface)
      && surface.id === approvalAction.controlSurfaceId
      && approval?.actionId === approvalAction.id
      ? [surface.id]
      : [];
  });
}

export function reconcileProtectedApprovalCompilerPresentation(
  acceptedPlan: CompiledSurfacePlanV1 | null,
  latestPlan: CompiledSurfacePlanV1 | null,
  immediateApprovalSurfaceIds: readonly string[],
  protectedInteraction: boolean,
) {
  if (!protectedInteraction || acceptedPlan === null || latestPlan === null) {
    return acceptedPlan;
  }

  const latestApprovalAction = latestPlan.actions.find((action) => (
    action.role === "primary"
    && action.requiresApproval
    && action.id === latestPlan.approval.actionId
    && action.controlSurfaceId !== null
    && immediateApprovalSurfaceIds.includes(action.controlSurfaceId)
  ));
  if (latestPlan.approval.required && latestApprovalAction) {
    return {
      ...acceptedPlan,
      actions: [...latestPlan.actions],
      approval: { ...latestPlan.approval },
    };
  }

  if (immediateApprovalSurfaceIds.length === 0 && acceptedPlan.approval.required) {
    return {
      ...acceptedPlan,
      actions: latestPlan.approval.required
        ? latestPlan.actions.filter((action) => !action.requiresApproval)
        : [...latestPlan.actions],
      approval: latestPlan.approval.required
        ? {
            required: false,
            reason: null,
            actionId: null,
            planRevision: acceptedPlan.revision,
          }
        : { ...latestPlan.approval },
    };
  }

  return acceptedPlan;
}

export function reconcileProtectedComparisonSelection(
  acceptedPlan: CompiledSurfacePlanV1 | null,
  latestPlan: CompiledSurfacePlanV1 | null,
  protectedInteraction: boolean,
): CompiledSurfacePlanV1 | null {
  if (!protectedInteraction || acceptedPlan === null || latestPlan === null) {
    return acceptedPlan;
  }
  if (
    acceptedPlan.sessionId !== latestPlan.sessionId
    || acceptedPlan.goal.id !== latestPlan.goal.id
    || acceptedPlan.focalObjectId !== latestPlan.focalObjectId
    || acceptedPlan.cognitiveGrammar !== latestPlan.cognitiveGrammar
    || acceptedPlan.representation.kind !== "comparison_matrix"
    || latestPlan.representation.kind !== "comparison_matrix"
    || acceptedPlan.comparison === null
    || latestPlan.comparison === null
  ) {
    return acceptedPlan;
  }

  const anchoredObjectIds = new Set(
    acceptedPlan.stableAnchors.map((anchor) => anchor.objectId),
  );
  const acceptedAlternativeIds = new Set(
    acceptedPlan.comparison.alternatives.map((alternative) => alternative.id),
  );
  if (latestPlan.selectedObjectIds.some((objectId) => !anchoredObjectIds.has(objectId))) {
    return acceptedPlan;
  }
  const acceptedFixedSelection = acceptedPlan.selectedObjectIds.filter(
    (objectId) => !acceptedAlternativeIds.has(objectId),
  );
  const latestFixedSelection = latestPlan.selectedObjectIds.filter(
    (objectId) => !acceptedAlternativeIds.has(objectId),
  );
  const latestAlternativeSelection = latestPlan.selectedObjectIds.filter(
    (objectId) => acceptedAlternativeIds.has(objectId),
  );
  if (
    latestAlternativeSelection.length > 1
    || acceptedFixedSelection.length !== latestFixedSelection.length
    || acceptedFixedSelection.some((objectId, index) => (
      objectId !== latestFixedSelection[index]
    ))
  ) {
    return acceptedPlan;
  }
  if (
    acceptedPlan.selectedObjectIds.length === latestPlan.selectedObjectIds.length
    && acceptedPlan.selectedObjectIds.every((objectId, index) => (
      objectId === latestPlan.selectedObjectIds[index]
    ))
  ) {
    return acceptedPlan;
  }

  return {
    ...acceptedPlan,
    selectedObjectIds: [...latestPlan.selectedObjectIds],
  };
}

export function isActiveApprovalPreviewSurface(surface: SurfaceInstance) {
  const approval = readRecord(surface.props.approval);
  return surface.kind === "approval"
    && surface.role === "temporary"
    && normalizeZone(surface.zone) === "bottomDock"
    && surface.status === "active"
    && surface.props.status === "needs_approval"
    && typeof surface.props.title === "string"
    && Boolean(surface.props.title.trim())
    && typeof approval?.actionId === "string"
    && Boolean(approval.actionId.trim())
    && typeof approval.label === "string"
    && Boolean(approval.label.trim())
    && Object.prototype.hasOwnProperty.call(approval, "preview");
}

export function createWorkspaceStructuralSnapshot(
  session: WorkspaceSession,
  compilerPlan: CompiledSurfacePlanV1 | null,
): WorkspaceStructuralSnapshot {
  const activeSurfaces = session.surfaces.filter((surface) => (
    surface.status !== "hidden" && surface.role !== "debug"
  ));
  const mainSurface =
    activeSurfaces.find((surface) => surface.id === session.primarySurfaceId) ??
    activeSurfaces.find((surface) => surface.zone === "main") ??
    activeSurfaces[0];
  const sideSurfaces = activeSurfaces.filter((surface) => surface.id !== mainSurface?.id);
  // Preserve producer insertion order in each stable semantic zone.
  const leftRailSurfaceIds = sideSurfaces.filter((surface) => (
    resolveCompiledSurfaceZone(surface, compilerPlan) === "leftRail"
  )).map((surface) => surface.id);
  const rightRailSurfaceIds = sideSurfaces.filter((surface) => (
    resolveCompiledSurfaceZone(surface, compilerPlan) === "rightRail"
  )).map((surface) => surface.id);
  const actionDockSurfaceIds = sideSurfaces.filter((surface) => (
    resolveCompiledSurfaceZone(surface, compilerPlan) === "bottomDock"
  )).map((surface) => surface.id);
  const immediateApprovalSurfaceIds = selectImmediateApprovalSurfaceIds(
    sideSurfaces,
    compilerPlan,
  );
  const focalSurfaceId = compilerPlan?.focalObjectId ?? mainSurface?.id ?? null;
  const structuralKey = JSON.stringify({
    sessionId: session.id,
    primarySurfaceId: session.primarySurfaceId,
    focalSurfaceId,
    mainSurfaceId: mainSurface?.id ?? null,
    leftRailSurfaceIds,
    rightRailSurfaceIds,
    actionDockSurfaceIds,
    immediateApprovalSurfaceIds,
    surfaceIdentities: activeSurfaces.map((surface) => [
      surface.id,
      surface.kind,
      surface.role,
      surface.zone,
      surface.status,
    ]),
  });

  return {
    sessionId: session.id,
    primarySurfaceId: session.primarySurfaceId,
    focalSurfaceId,
    mainSurfaceId: mainSurface?.id ?? null,
    leftRailSurfaceIds,
    rightRailSurfaceIds,
    actionDockSurfaceIds,
    immediateApprovalSurfaceIds,
    surfaces: activeSurfaces,
    structuralKey,
  };
}

export function selectStructurallyAcceptedWorkspaceSnapshot(
  lastAcceptedSnapshot: WorkspaceStructuralSnapshot,
  latestSnapshot: WorkspaceStructuralSnapshot,
  latestSession: WorkspaceSession,
  input: WorkspaceInteractionInput,
  forceFreeze = false,
): WorkspaceStructuralSnapshot {
  if (!forceFreeze && !shouldFreezeWorkspaceStructuralAdaptation(input)) {
    return latestSnapshot;
  }
  if (lastAcceptedSnapshot.sessionId !== latestSession.id) {
    return lastAcceptedSnapshot;
  }

  const latestSurfaceById = new Map(
    latestSession.surfaces.map((surface) => [surface.id, surface]),
  );
  const acceptedImmediateApprovalIds = new Set(
    lastAcceptedSnapshot.immediateApprovalSurfaceIds,
  );
  const latestImmediateApprovalIds = new Set(
    latestSnapshot.immediateApprovalSurfaceIds,
  );
  const surfaces = lastAcceptedSnapshot.surfaces
    .filter((surface) => (
      !acceptedImmediateApprovalIds.has(surface.id)
      || latestImmediateApprovalIds.has(surface.id)
    ))
    .map((acceptedSurface) => mergeProtectedSurfaceContent(
      acceptedSurface,
      latestSurfaceById.get(acceptedSurface.id),
    ));
  const acceptedSurfaceIds = new Set(surfaces.map((surface) => surface.id));
  for (const surfaceId of latestSnapshot.immediateApprovalSurfaceIds) {
    const surface = latestSurfaceById.get(surfaceId);
    if (surface && !acceptedSurfaceIds.has(surface.id)) {
      surfaces.push(surface);
      acceptedSurfaceIds.add(surface.id);
    }
  }

  return {
    ...lastAcceptedSnapshot,
    actionDockSurfaceIds: uniqueStrings([
      ...lastAcceptedSnapshot.actionDockSurfaceIds.filter((surfaceId) => (
        !acceptedImmediateApprovalIds.has(surfaceId)
      )),
      ...latestSnapshot.immediateApprovalSurfaceIds,
    ]),
    immediateApprovalSurfaceIds: [...latestSnapshot.immediateApprovalSurfaceIds],
    surfaces,
  };
}

export function mergeProtectedSurfaceContent(
  acceptedSurface: SurfaceInstance,
  latestSurface: SurfaceInstance | undefined,
): SurfaceInstance {
  if (!latestSurface || latestSurface.kind !== acceptedSurface.kind) {
    return acceptedSurface;
  }

  // The stable ID and kind prove content identity. Structural fields and
  // identity timestamps stay pinned while the latest controlled props flow.
  return {
    ...latestSurface,
    kind: acceptedSurface.kind,
    role: acceptedSurface.role,
    zone: acceptedSurface.zone,
    status: acceptedSurface.status,
    createdAt: acceptedSurface.createdAt,
    updatedAt: acceptedSurface.updatedAt,
    props: mergeProtectedSurfaceProps(acceptedSurface, latestSurface),
  };
}

function mergeProtectedSurfaceProps(
  acceptedSurface: SurfaceInstance,
  latestSurface: SurfaceInstance,
) {
  const acceptedDraft = readWorkspaceEmailDraftSurfacePropsV1(acceptedSurface.props);
  const latestDraft = readWorkspaceEmailDraftSurfacePropsV1(latestSurface.props);
  if (
    acceptedSurface.kind !== "email_draft"
    || acceptedDraft === null
    || acceptedDraft.approval !== undefined
    || latestDraft === null
    || latestDraft.approval === undefined
  ) {
    return { ...latestSurface.props };
  }

  const {
    approval: _pendingApproval,
    statusLabel: _pendingStatusLabel,
    statusDetail: _pendingStatusDetail,
    safetyChecklist: _pendingSafetyChecklist,
    ...latestControlledContent
  } = latestDraft;
  void _pendingApproval;
  void _pendingStatusLabel;
  void _pendingStatusDetail;
  void _pendingSafetyChecklist;
  return {
    ...latestControlledContent,
    ...(acceptedDraft.statusLabel === undefined
      ? {}
      : { statusLabel: acceptedDraft.statusLabel }),
    ...(acceptedDraft.statusDetail === undefined
      ? {}
      : { statusDetail: acceptedDraft.statusDetail }),
    ...(acceptedDraft.safetyChecklist === undefined
      ? {}
      : { safetyChecklist: [...acceptedDraft.safetyChecklist] }),
  };
}

function useStructurallyAcceptedWorkspaceSnapshot(
  latestSnapshot: WorkspaceStructuralSnapshot,
  latestSession: WorkspaceSession,
  input: WorkspaceInteractionInput,
  forceFreeze = false,
) {
  const [lastAcceptedSnapshot, setLastAcceptedSnapshot] = useState(latestSnapshot);
  const frozen = forceFreeze || shouldFreezeWorkspaceStructuralAdaptation(input);

  useEffect(() => {
    if (!frozen) {
      setLastAcceptedSnapshot(latestSnapshot);
    }
  }, [frozen, latestSnapshot]);

  return {
    acceptedSnapshot: selectStructurallyAcceptedWorkspaceSnapshot(
      lastAcceptedSnapshot,
      latestSnapshot,
      latestSession,
      input,
      forceFreeze,
    ),
    deferred: frozen && lastAcceptedSnapshot.structuralKey !== latestSnapshot.structuralKey,
  };
}

export function deriveWorkspaceInteractionState(input: WorkspaceInteractionInput): InteractionState {
  if (input.dragging) {
    return "dragging";
  }

  if (input.listening || input.listeningRequested || input.partialTranscript.trim().length > 0) {
    return "dictating";
  }

  if (input.commandOpen) {
    return "typing";
  }

  if (input.editing) {
    return "typing";
  }

  if (input.focusedSurface) {
    return "selecting";
  }

  return "idle";
}

function isTextEditingTarget(target: EventTarget | null) {
  if (target === null || typeof target !== "object") return false;
  const element = target as HTMLElement;
  if (element.isContentEditable) return true;
  if (element.tagName === "INPUT") {
    const inputType = (element as HTMLInputElement).type?.toLowerCase() || "text";
    return inputType !== "radio" && inputType !== "checkbox";
  }
  return element.tagName === "TEXTAREA" || element.tagName === "SELECT";
}

export function resolveWorkspaceProtectedFocusState(
  activeTarget: EventTarget | null,
  workspaceContainsActiveTarget: boolean,
) {
  if (!workspaceContainsActiveTarget) {
    return {
      fieldEditing: false,
      focusedSurfaceId: null,
    };
  }

  return {
    fieldEditing: isTextEditingTarget(activeTarget),
    focusedSurfaceId: workspaceSurfaceIdForEventTarget(activeTarget),
  };
}

export function workspaceSurfaceIdForEventTarget(target: EventTarget | null) {
  if (target === null || typeof target !== "object") {
    return null;
  }

  const closest = (target as Element).closest;
  if (typeof closest !== "function") {
    return null;
  }

  const surface = closest.call(target, "[data-surface-id]");
  const surfaceId = surface?.getAttribute("data-surface-id")?.trim();
  return surfaceId || null;
}

export function shouldAnimateWorkspaceRelocation(input: WorkspaceInteractionInput) {
  return !shouldFreezeWorkspaceStructuralAdaptation(input);
}

export function shouldEnableWorkspaceLayoutAnimations(
  input: WorkspaceInteractionInput,
  transitionState: WorkspaceTransitionRuntimeState,
  reducedMotion: boolean,
) {
  if (
    reducedMotion
    || transitionState === "deferred"
    || transitionState === "in_place"
    || transitionState === "static"
  ) {
    return false;
  }
  return shouldAnimateWorkspaceRelocation(input);
}

export function shouldFreezeWorkspaceStructuralAdaptation(input: WorkspaceInteractionInput) {
  return shouldFreezeStructuralAdaptation(
    createInitialPresentationState({
      interactionState: deriveWorkspaceInteractionState(input),
    }),
  );
}

export function selectStructurallyAcceptedCompilerPlan(
  lastAcceptedPlan: CompiledSurfacePlanV1 | null,
  latestPlan: CompiledSurfacePlanV1 | null,
  input: WorkspaceInteractionInput,
) {
  return shouldFreezeWorkspaceStructuralAdaptation(input)
    ? lastAcceptedPlan ?? latestPlan
    : latestPlan;
}

function useStructurallyAcceptedCompilerPlan(
  latestPlan: CompiledSurfacePlanV1 | null,
  input: WorkspaceInteractionInput,
  reducedMotion: boolean,
) {
  const [lastAcceptedPlan, setLastAcceptedPlan] = useState<CompiledSurfacePlanV1 | null>(latestPlan);
  const frozen = shouldFreezeWorkspaceStructuralAdaptation(input);
  const runtime = resolveWorkspaceTransitionRuntime({
    lastAcceptedPlan,
    latestPlan,
    protectedInteraction: frozen,
    reducedMotion,
  });

  useEffect(() => {
    if (!runtime.frozen) {
      setLastAcceptedPlan(latestPlan);
    }
  }, [latestPlan, runtime.frozen]);

  return runtime;
}

function useWorkspaceSemanticTransitionTimeline(
  plan: CompiledSurfacePlanV1 | null,
  reducedMotion: boolean,
  deferred: boolean,
): WorkspaceTransitionTimelineFrame {
  const timeline = useMemo(
    () => createWorkspaceTransitionTimeline(plan, { reducedMotion, deferred }),
    // A compiler plan ID is the stable replacement and timer-restart boundary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan?.planId, reducedMotion, deferred],
  );
  const [scheduledFrame, setScheduledFrame] = useState<WorkspaceTransitionTimelineFrame>(() => (
    resolveWorkspaceTransitionTimelineFrame(timeline, 0)
  ));
  const currentFrame = scheduledFrame.scheduleKey === timeline.scheduleKey
    ? scheduledFrame
    : resolveWorkspaceTransitionTimelineFrame(timeline, 0);

  useEffect(
    () => scheduleWorkspaceTransitionTimeline(timeline, setScheduledFrame),
    [timeline],
  );

  return currentFrame;
}

export function getWorkspaceRailState(input: WorkspaceRailStateInput) {
  return {
    context: input.contextOpen ? "open" : "closed",
    inspector: input.inspectorOpen ? "open" : "closed",
  } as const;
}

export function shouldRevealCapabilityInspector(
  previousRevision: string | null,
  nextRevision: string | null,
) {
  return nextRevision !== null && previousRevision !== nextRevision;
}

function latestCapabilityInspectorRevision(surfaces: SurfaceInstance[]) {
  const surface = surfaces
    .filter((candidate) => candidate.kind === "capability_status")
    .sort((left, right) => right.updatedAt - left.updatedAt)[0];
  return surface ? `${surface.id}:${surface.updatedAt}` : null;
}

export function resolveResponsiveRailToggle(input: WorkspaceRailStateInput & {
  target: "context" | "inspector";
  wideWorkspace: boolean;
}): WorkspaceRailStateInput {
  if (input.target === "context") {
    const contextOpen = !input.contextOpen;
    return {
      contextOpen,
      inspectorOpen: contextOpen && !input.wideWorkspace ? false : input.inspectorOpen,
    };
  }

  const inspectorOpen = !input.inspectorOpen;
  return {
    contextOpen: inspectorOpen && !input.wideWorkspace ? false : input.contextOpen,
    inspectorOpen,
  };
}

export function getJudgeResponsiveRailState(
  input: JudgeResponsiveRailInput,
): WorkspaceRailStateInput | null {
  if (input.bottomDockCount > 0 && !input.wideWorkspace) {
    return { contextOpen: false, inspectorOpen: false };
  }
  if (input.rightRailCount > 0 && input.wideWorkspace) {
    return { contextOpen: true, inspectorOpen: true };
  }
  return null;
}

function normalizeZone(zone: SurfaceInstance["zone"]) {
  if (zone === "left" || zone === "top_left" || zone === "bottom_left") return "leftRail";
  if (zone === "right") return "rightRail";
  if (zone === "bottom" || zone === "overlay") return "bottomDock";
  return zone;
}

export function resolveCompiledSurfaceZone(
  surface: SurfaceInstance,
  compilerPlan?: CompiledSurfacePlanV1 | null,
) {
  const existingZone = normalizeZone(surface.zone);
  if (!compilerPlan || existingZone === "bottomDock" || surface.id === compilerPlan.focalObjectId) {
    return existingZone;
  }

  const compiledGroup = compilerPlan.supportGroups.find((group) => (
    group.itemIds.includes(surface.id)
  ));
  if (compiledGroup?.zone === "interaction") return "bottomDock";
  if (compiledGroup) {
    const effectiveDisclosure = resolveWorkspaceSupportGroupDisclosure(
      compilerPlan,
      compiledGroup,
    );
    if (effectiveDisclosure === "essential" || effectiveDisclosure === "supporting") {
      return "leftRail";
    }
    if (effectiveDisclosure === "inspection" || effectiveDisclosure === "ambient") {
      return "rightRail";
    }
  }
  return existingZone;
}

export function shouldOpenCompiledRailByDefault(
  compilerPlan: CompiledSurfacePlanV1 | null | undefined,
  zone: "context" | "inspector",
) {
  return compilerPlan?.supportGroups.some((group) => (
    group.zone !== "interaction"
    && !group.collapsedByDefault
    && group.itemIds.length > 0
    && (
      zone === "context"
        ? ["essential", "supporting"].includes(
            resolveWorkspaceSupportGroupDisclosure(compilerPlan, group),
          )
        : group.disclosure === "inspection"
          && resolveWorkspaceSupportGroupDisclosure(compilerPlan, group) === "inspection"
    )
  )) ?? false;
}

export function normalizeWorkspaceDensity(value: string | null | undefined): WorkspaceDensity {
  return value === "focus" || value === "dense" ? value : "standard";
}

export function resolveWorkspaceDensity({
  explicitPreference,
  structurallyAcceptedDensity,
  controlledDensity,
  localDensity,
}: {
  explicitPreference: WorkspaceDensity | null | undefined;
  structurallyAcceptedDensity: WorkspaceDensity | null | undefined;
  controlledDensity: WorkspaceDensity | undefined;
  localDensity: WorkspaceDensity;
}): WorkspaceDensity {
  return normalizeWorkspaceDensity(
    explicitPreference ?? structurallyAcceptedDensity ?? controlledDensity ?? localDensity,
  );
}

export function deriveWorkspaceContinuity(
  session: WorkspaceSession,
  hints: WorkspaceContinuityHints = {},
): WorkspaceContinuityModel {
  const contextHints = readRecord(session.recentContext.surfaceContinuity)
    ?? readRecord(session.recentContext.continuity)
    ?? {};
  const unresolvedQuestions = readStringArray(
    hints.unresolvedCount === undefined ? contextHints.unresolvedQuestions : undefined,
  ) ?? readStringArray(session.recentContext.unresolvedQuestions);
  const unresolvedCount = readFiniteCount(hints.unresolvedCount)
    ?? readFiniteCount(contextHints.unresolvedCount)
    ?? readFiniteCount(session.recentContext.unresolvedCount)
    ?? (unresolvedQuestions ? unresolvedQuestions.length : null);

  return {
    goal: firstText(hints.goal, contextHints.goal, session.currentGoal) ?? "Ready for a surface",
    operation: firstText(hints.operation, contextHints.operation)
      ?? modeToCognitiveOperation(session.mode, session.surfaces.length > 0),
    workflowStep: firstText(hints.workflowStep, contextHints.workflowStep),
    progressLabel: firstText(hints.progressLabel, contextHints.progressLabel),
    latestChange: firstText(
      hints.latestChange,
      contextHints.latestChange,
      contextHints.changeSummary,
      session.recentContext.latestChange,
      session.recentContext.changeSummary,
    ),
    morphReason: firstText(
      hints.morphReason,
      contextHints.morphReason,
      contextHints.transitionReason,
      session.recentContext.morphReason,
      session.recentContext.transitionReason,
    ),
    unresolvedCount,
    primaryActionLabel: firstText(
      hints.primaryActionLabel,
      contextHints.primaryActionLabel,
      contextHints.nextAction,
      session.recentContext.primaryActionLabel,
      session.recentContext.nextAction,
    ),
    changedSurfaceIds: uniqueStrings([
      ...(hints.changedSurfaceIds ?? []),
      ...(readStringArray(contextHints.changedSurfaceIds) ?? []),
      ...(readStringArray(session.recentContext.changedSurfaceIds) ?? []),
    ]),
  };
}

export function deriveWorkspaceDelta(
  previous: SurfaceInstance[],
  next: SurfaceInstance[],
  foundationPresentSurfaceIds?: readonly string[],
): WorkspaceDelta {
  const previousById = new Map(previous.map((surface) => [surface.id, surface]));
  const nextById = new Map(next.map((surface) => [surface.id, surface]));
  const nextIds = new Set(nextById.keys());
  let addedCount = 0;
  let updatedCount = 0;
  const changedSurfaceIds: string[] = [];

  for (const surface of next) {
    const prior = previousById.get(surface.id);
    if (!prior) {
      addedCount += 1;
      changedSurfaceIds.push(surface.id);
      continue;
    }
    if (surfaceChanged(prior, surface)) {
      updatedCount += 1;
      changedSurfaceIds.push(surface.id);
    }
  }

  const removedCount = previous.filter((surface) => !nextIds.has(surface.id)).length;
  const parts = [
    addedCount ? `${addedCount} added` : "",
    updatedCount ? `${updatedCount} changed` : "",
    removedCount ? `${removedCount} removed` : "",
  ].filter(Boolean);
  const summary = parts.length ? `Workspace updated: ${parts.join(", ")}.` : null;
  const foundationAnnouncements = deriveFoundationAnnouncementCandidates(
    previous,
    next,
    foundationPresentSurfaceIds,
  );
  const foundationOnlyNonStructuralUpdate = foundationAnnouncements.length === 0
    && changedSurfaceIds.length > 0
    && addedCount === 0
    && removedCount === 0
    && changedSurfaceIds.every((surfaceId) => {
      const prior = previousById.get(surfaceId);
      const current = nextById.get(surfaceId);
      return Boolean(
        prior
        && current
        && isFoundationAnnouncementSurface(prior)
        && isFoundationAnnouncementSurface(current)
        && prior.role === current.role
        && prior.zone === current.zone
        && prior.status === current.status,
      );
    });

  return {
    addedCount,
    updatedCount,
    removedCount,
    changedSurfaceIds,
    summary,
    announcementSummary: foundationOnlyNonStructuralUpdate ? null : summary,
    foundationAnnouncements,
    eventSequence: 0,
  };
}

export function resolveCompilerAnnouncementEvent(
  plan: CompiledSurfacePlanV1 | null | undefined,
) {
  if (!plan?.delta.changed) return null;
  const semanticItems = plan.delta.items.filter((item) => item.field !== "density");
  if (semanticItems.length === 0) return null;
  return {
    key: `${plan.planId}:semantic-delta`,
    summary: plan.delta.recommendationChanged
      ? plan.delta.summary
      : `${semanticItems.length} semantic ${semanticItems.length === 1 ? "change" : "changes"}.`,
  };
}

export function getActionDockPresentation(
  surfaces: SurfaceInstance[],
  compilerPlan?: CompiledSurfacePlanV1 | null,
  density: WorkspaceDensity = "dense",
) {
  const compiledPrimaryAction = compilerPlan?.actions.find((action) => action.role === "primary")
    ?? compilerPlan?.actions[0]
    ?? null;
  const compiledPrimary = compiledPrimaryAction?.controlSurfaceId
    ? surfaces.find((surface) => surface.id === compiledPrimaryAction.controlSurfaceId) ?? null
    : null;
  const primary = compilerPlan ? compiledPrimary : surfaces.at(-1) ?? null;
  const remaining = primary
    ? surfaces.filter((surface) => surface.id !== primary.id)
    : surfaces;
  const secondaryLimit = density === "focus" ? 0 : density === "standard" ? 1 : 2;
  const immediateApprovalIds = new Set(
    remaining
      .filter(isActiveApprovalPreviewSurface)
      .slice(-2)
      .map((surface) => surface.id),
  );
  const ordinarySecondaryLimit = Math.min(
    secondaryLimit,
    Math.max(0, 2 - immediateApprovalIds.size),
  );
  const densitySecondaryIds = new Set(
    ordinarySecondaryLimit === 0
      ? []
      : remaining
          .filter((surface) => !isActiveApprovalPreviewSurface(surface))
          .slice(-ordinarySecondaryLimit)
          .map((surface) => surface.id),
  );
  const secondary = surfaces.filter((surface) => (
    surface.id !== primary?.id
    && (
      densitySecondaryIds.has(surface.id)
      || immediateApprovalIds.has(surface.id)
    )
  ));
  const visibleSurfaceIds = new Set([
    ...(primary ? [primary.id] : []),
    ...secondary.map((surface) => surface.id),
  ]);
  const orderedVisible = surfaces
    .filter((surface) => visibleSurfaceIds.has(surface.id))
    .map((surface) => ({
      surface,
      actionPriority: surface.id === primary?.id ? ("primary" as const) : ("secondary" as const),
    }));

  return {
    primary,
    secondary,
    orderedVisible,
    hidden: surfaces.filter((surface) => !visibleSurfaceIds.has(surface.id)),
    reviewAction: compilerPlan
      && compiledPrimaryAction?.controlSurfaceId === null
      && !isNonActionableDefaultAction(compilerPlan, compiledPrimaryAction)
      ? compiledPrimaryAction
      : null,
    bindingStatus: !compilerPlan
      ? ("unmanaged" as const)
      : compiledPrimary
        ? ("bound" as const)
        : ("unbound" as const),
  };
}

function isResumeSummaryDefaultAction(
  plan: CompiledSurfacePlanV1 | null | undefined,
  action: CompiledSurfacePlanV1["actions"][number] | null | undefined,
): boolean {
  return plan?.representation?.kind === "resume_summary"
    && action?.id === "action:default:orient"
    && action.controlSurfaceId === null;
}

function isNonActionableDefaultAction(
  plan: CompiledSurfacePlanV1 | null | undefined,
  action: CompiledSurfacePlanV1["actions"][number] | null | undefined,
) {
  if (isResumeSummaryDefaultAction(plan, action)) return true;
  if (!action?.id.startsWith("action:default:") || action.controlSurfaceId !== null) return false;
  const focalObjectId = plan?.focalObjectId ?? "";
  return focalObjectId.startsWith("foundation-") || focalObjectId.startsWith("control-plane-");
}

export function getImmediatelyVisibleApprovalSurfaceIds(
  presentation: Pick<ReturnType<typeof getActionDockPresentation>, "orderedVisible">,
) {
  return presentation.orderedVisible.flatMap(({ surface }) => (
    isActiveApprovalPreviewSurface(surface) ? [surface.id] : []
  ));
}

export function createWorkspaceSurfaceDeltaKey(surfaces: readonly SurfaceInstance[]) {
  return JSON.stringify(surfaces.map((surface) => [
    surface.id,
    surface.kind,
    surface.role,
    surface.zone,
    surface.status,
    surface.createdAt,
    surface.updatedAt,
    isFoundationAnnouncementSurface(surface) ? surface.props.status : null,
  ]));
}

function useWorkspaceDelta(
  surfaces: SurfaceInstance[],
  sessionId: string,
  acceptedSessionId: string,
) {
  const surfaceKey = createWorkspaceSurfaceDeltaKey(surfaces);
  const baselineRef = useRef({ sessionId, acceptedSessionId, surfaceKey, surfaces });
  const eventSequenceRef = useRef(0);
  const [delta, setDelta] = useState<WorkspaceDelta>(emptyWorkspaceDelta);
  const baselineMatchesSession = workspaceDeltaScopeMatches({
    baselineSessionId: baselineRef.current.sessionId,
    baselineAcceptedSessionId: baselineRef.current.acceptedSessionId,
    sessionId,
    acceptedSessionId,
  });

  useEffect(() => {
    const baseline = baselineRef.current;
    if (!workspaceDeltaScopeMatches({
      baselineSessionId: baseline.sessionId,
      baselineAcceptedSessionId: baseline.acceptedSessionId,
      sessionId,
      acceptedSessionId,
    })) {
      baselineRef.current = { sessionId, acceptedSessionId, surfaceKey, surfaces };
      eventSequenceRef.current = 0;
      setDelta((current) => current === emptyWorkspaceDelta ? current : emptyWorkspaceDelta);
      return;
    }
    if (baseline.surfaceKey === surfaceKey) return;

    baselineRef.current = { sessionId, acceptedSessionId, surfaceKey, surfaces };
    eventSequenceRef.current += 1;
    setDelta({
      ...deriveWorkspaceDelta(baseline.surfaces, surfaces),
      eventSequence: eventSequenceRef.current,
    });
  }, [acceptedSessionId, sessionId, surfaceKey]);

  return baselineMatchesSession ? delta : emptyWorkspaceDelta;
}

export function workspaceDeltaScopeMatches(input: {
  baselineSessionId: string;
  baselineAcceptedSessionId: string;
  sessionId: string;
  acceptedSessionId: string;
}) {
  return input.baselineSessionId === input.sessionId
    && input.baselineAcceptedSessionId === input.sessionId
    && input.acceptedSessionId === input.sessionId;
}

function useWorkspacePoliteAnnouncement({
  sessionId,
  acceptedSessionId,
  surfaces,
  presentSurfaceIds,
  compilerEventKey,
  compilerSummary,
  disclosureRuntime,
}: {
  sessionId: string;
  acceptedSessionId: string;
  surfaces: SurfaceInstance[];
  presentSurfaceIds: string[];
  compilerEventKey: string | null;
  compilerSummary: string | null;
  disclosureRuntime: WorkspaceDisclosureRuntimeModel;
}) {
  const initialCognitiveState = resolveWorkspaceCognitiveAnnouncementState(disclosureRuntime);
  const previousRef = useRef<WorkspacePoliteAnnouncementBaseline>({
    sessionId,
    acceptedSessionId,
    surfaces,
    surfaceKey: createWorkspaceSurfaceDeltaKey(surfaces),
    compilerEventKey,
    cognitiveTransitionKey: initialCognitiveState.transitionKey,
    cognitiveCategoryKeys: initialCognitiveState.keys,
  });
  const [announcement, setAnnouncement] = useState({ message: null as string | null, key: 0 });
  const transition = resolveWorkspacePoliteAnnouncementTransition({
    previous: previousRef.current,
    sessionId,
    acceptedSessionId,
    surfaces,
    presentSurfaceIds,
    compilerEventKey,
    compilerSummary,
    disclosureRuntime,
  });

  useLayoutEffect(() => {
    previousRef.current = {
      sessionId,
      acceptedSessionId,
      surfaces,
      surfaceKey: transition.surfaceKey,
      compilerEventKey,
      cognitiveTransitionKey: transition.cognitiveTransitionKey,
      cognitiveCategoryKeys: transition.cognitiveCategoryKeys,
    };
  }, [
    compilerEventKey,
    acceptedSessionId,
    sessionId,
    surfaces,
    transition.cognitiveTransitionKey,
    transition.surfaceKey,
  ]);

  useEffect(() => {
    if (!transition.scopedToSession) {
      setAnnouncement((current) => current.message === null
        ? current
        : { message: null, key: current.key + 1 });
      return;
    }
    if (!transition.hasTransition) return;
    setAnnouncement((current) => ({
      message: transition.message,
      key: current.key + 1,
    }));
  }, [
    transition.hasTransition,
    transition.message,
    transition.scopedToSession,
    transition.transitionKey,
  ]);

  return transition.scopedToSession
    ? announcement
    : { message: null, key: announcement.key };
}

export interface WorkspacePoliteAnnouncementBaseline {
  sessionId: string;
  acceptedSessionId: string;
  surfaces: SurfaceInstance[];
  surfaceKey: string;
  compilerEventKey: string | null;
  cognitiveTransitionKey: string;
  cognitiveCategoryKeys: WorkspaceCognitiveAnnouncementCategoryKeys;
}

export function resolveWorkspacePoliteAnnouncementTransition({
  previous,
  sessionId,
  acceptedSessionId,
  surfaces,
  presentSurfaceIds,
  compilerEventKey,
  compilerSummary,
  disclosureRuntime,
}: {
  previous: WorkspacePoliteAnnouncementBaseline;
  sessionId: string;
  acceptedSessionId: string;
  surfaces: SurfaceInstance[];
  presentSurfaceIds: readonly string[];
  compilerEventKey: string | null;
  compilerSummary: string | null;
  disclosureRuntime: WorkspaceDisclosureRuntimeModel;
}) {
  const surfaceKey = createWorkspaceSurfaceDeltaKey(surfaces);
  const cognitiveState = resolveWorkspaceCognitiveAnnouncementState(disclosureRuntime);
  const cognitiveTransitionKey = cognitiveState.transitionKey;
  const scopedToSession = previous.sessionId === sessionId
    && previous.acceptedSessionId === sessionId
    && acceptedSessionId === sessionId;
  const surfaceDelta = scopedToSession && previous.surfaceKey !== surfaceKey
    ? deriveWorkspaceDelta(previous.surfaces, surfaces, presentSurfaceIds)
    : null;
  const compilerChanged = scopedToSession && previous.compilerEventKey !== compilerEventKey;
  const cognitiveChanged = scopedToSession
    && previous.cognitiveTransitionKey !== cognitiveTransitionKey;
  const cognitiveCandidates = cognitiveChanged
    ? cognitiveState.candidates.filter((candidate) => (
        previous.cognitiveCategoryKeys[candidate.category]
          !== cognitiveState.keys[candidate.category]
      ))
    : [];
  const hasTransition = surfaceDelta !== null || compilerChanged || cognitiveChanged;
  const deltaMessage = compilerChanged && compilerSummary
    ? compilerSummary
    : surfaceDelta?.announcementSummary ?? null;
  const message = hasTransition
    ? composeWorkspaceAnnouncement([
        ...cognitiveCandidates,
        ...(deltaMessage ? [{
          id: "workspace:semantic-delta",
          message: deltaMessage,
          priority: "medium" as const,
          order: 1,
        }] : []),
        ...(surfaceDelta?.foundationAnnouncements ?? []),
      ])
    : null;
  const transitionKey = hasTransition
    ? JSON.stringify({
        sessionId,
        surfaceKey: surfaceDelta ? surfaceKey : null,
        compilerEventKey: compilerChanged ? compilerEventKey : null,
        cognitiveTransitionKey: cognitiveChanged ? cognitiveTransitionKey : null,
      })
    : null;

  return {
    scopedToSession,
    surfaceKey,
    cognitiveTransitionKey,
    cognitiveCategoryKeys: cognitiveState.keys,
    hasTransition,
    message,
    transitionKey,
  };
}

function modeToCognitiveOperation(mode: WorkspaceSession["mode"], hasSurface: boolean) {
  if (mode === "researching") return "Investigate";
  if (mode === "drafting" || mode === "composing") return "Compose";
  if (mode === "reviewing") return "Orient";
  if (!hasSurface) return "Orient";
  return "Orient";
}

function surfaceChanged(previous: SurfaceInstance, next: SurfaceInstance) {
  return previous.updatedAt !== next.updatedAt
    || previous.status !== next.status
    || previous.role !== next.role
    || previous.zone !== next.zone
    || (
      isFoundationAnnouncementSurface(previous)
      && isFoundationAnnouncementSurface(next)
      && previous.props.status !== next.props.status
    );
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function firstText(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

function readFiniteCount(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

function readStringArray(value: unknown) {
  if (!Array.isArray(value)) {
    return null;
  }
  return value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
}

function uniqueStrings(values: string[]) {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function useStoredBoolean(key: string, initialValue: boolean, persist = true) {
  const [value, setValue] = useState(() => {
    if (!persist) {
      return initialValue;
    }

    try {
      const stored = globalThis.window?.localStorage.getItem(key);
      if (stored === "true") return true;
      if (stored === "false") return false;
    } catch {
      return initialValue;
    }

    return initialValue;
  });

  useEffect(() => {
    if (!persist) {
      return;
    }

    try {
      globalThis.window?.localStorage.setItem(key, String(value));
    } catch {
      // Local storage can be unavailable in restricted WebView contexts.
    }
  }, [key, persist, value]);

  return [value, setValue] as const;
}
