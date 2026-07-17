import {
  REDUCED_MOTION_TRANSITION_STAGE_DURATION_MS,
  REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS,
  TRANSITION_STAGE_DURATION_MS,
  TRANSITION_STAGE_MAX_DURATION_MS,
  TRANSITION_TIMELINE_MAX_DURATION_MS,
  type CompiledSurfacePlanV1,
  type SurfaceDeltaItemV1,
  type TransitionSemanticOperation,
} from "@/surface-compiler";

export const WORKSPACE_TRANSITION_DEFERRED_MESSAGE =
  "Update ready; layout preserved while you finish editing.";
export const WORKSPACE_TRANSITION_AMBIGUITY_MESSAGE =
  "Interpretation uncertain; layout preserved until the intended direction is clear.";

export type WorkspaceTransitionRuntimeState =
  | "idle"
  | "deferred"
  | "in_place"
  | "structural"
  | "static";

export interface WorkspaceTransitionRuntime {
  acceptedPlan: CompiledSurfacePlanV1 | null;
  pendingPlan: CompiledSurfacePlanV1 | null;
  frozen: boolean;
  state: WorkspaceTransitionRuntimeState;
  explanation: string | null;
}

interface ResolveWorkspaceTransitionRuntimeInput {
  lastAcceptedPlan: CompiledSurfacePlanV1 | null;
  latestPlan: CompiledSurfacePlanV1 | null;
  protectedInteraction: boolean;
  reducedMotion: boolean;
}

const structuralDeltaFields = new Set([
  "cognitiveGrammar",
  "representation.kind",
  "supportGroups",
  "actions",
]);

/**
 * Resolves the compiler plan that may alter workspace structure. Protected
 * interaction remains the sole authority for accepting or deferring a plan.
 */
export function resolveWorkspaceTransitionRuntime({
  lastAcceptedPlan,
  latestPlan,
  protectedInteraction,
  reducedMotion,
}: ResolveWorkspaceTransitionRuntimeInput): WorkspaceTransitionRuntime {
  const planChanged = planIdentity(lastAcceptedPlan) !== planIdentity(latestPlan);
  const canDefer = lastAcceptedPlan !== null && planChanged;
  const acceptedStructureChanged = hasStructuralPlanDifference(lastAcceptedPlan, latestPlan);
  const ambiguousStructuralMorph = canDefer
    && latestPlan !== null
    && latestPlan.complexity.adaptations.includes("ask_branch_choice")
    && (
      latestPlan.delta.items.some(isStructuralDeltaItem)
      || acceptedStructureChanged
    );

  if ((protectedInteraction || ambiguousStructuralMorph) && canDefer) {
    return {
      acceptedPlan: lastAcceptedPlan,
      pendingPlan: latestPlan,
      frozen: true,
      state: "deferred",
      explanation: protectedInteraction
        ? WORKSPACE_TRANSITION_DEFERRED_MESSAGE
        : WORKSPACE_TRANSITION_AMBIGUITY_MESSAGE,
    };
  }

  const acceptedPlan = latestPlan;
  if (
    lastAcceptedPlan === null
    || acceptedPlan === null
    || !planChanged
    || (!acceptedPlan.delta.changed && !acceptedStructureChanged)
  ) {
    return {
      acceptedPlan,
      pendingPlan: null,
      frozen: false,
      state: "idle",
      explanation: null,
    };
  }

  if (reducedMotion) {
    return {
      acceptedPlan,
      pendingPlan: null,
      frozen: false,
      state: "static",
      explanation: acceptedPlan.transition.explanation,
    };
  }

  return {
    acceptedPlan,
    pendingPlan: null,
    frozen: false,
    state: acceptedPlan.transition.stages.some((stage) => (
      stage.semanticOperation === "compress_obsolete_support"
      || stage.semanticOperation === "introduce_structure"
      || stage.semanticOperation === "move_preserved_objects"
    )) || acceptedStructureChanged
      ? "structural"
      : "in_place",
    explanation: acceptedPlan.transition.explanation,
  };
}

export function isStructuralDeltaItem(item: SurfaceDeltaItemV1) {
  return structuralDeltaFields.has(item.field) || (
    (item.field === "comparison.criterion" || item.field === "comparison.alternative")
    && (item.kind === "added" || item.kind === "removed")
  );
}

export interface WorkspaceTransitionTimelineStage {
  readonly id: string;
  readonly semanticOperation: TransitionSemanticOperation;
  readonly startOffsetMs: number;
  readonly durationMs: number;
  readonly endOffsetMs: number;
}

export interface WorkspaceTransitionTimeline {
  readonly scheduleKey: string;
  readonly planId: string | null;
  readonly reducedMotion: boolean;
  readonly deferred: boolean;
  readonly stages: WorkspaceTransitionTimelineStage[];
  readonly totalDurationMs: number;
  readonly deltaEmphasisStartMs: number | null;
}

export type WorkspaceTransitionTimelinePhase =
  | "idle"
  | "deferred"
  | "running"
  | "complete";

export interface WorkspaceTransitionTimelineFrame {
  readonly scheduleKey: string;
  readonly phase: WorkspaceTransitionTimelinePhase;
  readonly elapsedMs: number;
  readonly currentStageId: string | null;
  readonly currentSemanticStage: TransitionSemanticOperation | null;
  readonly nextBoundaryMs: number | null;
  readonly deltaEmphasisActive: boolean;
}

export interface CreateWorkspaceTransitionTimelineOptions {
  /** Live preference is authoritative even before a recompilation completes. */
  reducedMotion: boolean;
  /** Stops every semantic timer while protected interaction defers adoption. */
  deferred: boolean;
}

/**
 * Produces a deterministic, capped, non-overlapping runtime schedule. Valid
 * compiler plans retain their declared timing exactly. The defensive bounds
 * also prevent a malformed cast plan from creating an unbounded timer chain.
 */
export function createWorkspaceTransitionTimeline(
  plan: CompiledSurfacePlanV1 | null,
  options: CreateWorkspaceTransitionTimelineOptions,
): WorkspaceTransitionTimeline {
  const planId = plan?.planId ?? null;
  const effectiveReducedMotion = options.reducedMotion
    || plan?.transition.reducedMotion === true;
  const scheduleKey = [
    planId ?? "no-plan",
    effectiveReducedMotion ? "reduced" : "standard",
    options.deferred ? "deferred" : "ready",
  ].join(":");

  if (
    plan === null
    || options.deferred
    || !plan.delta.changed
    || plan.transition.stages.length === 0
  ) {
    return {
      scheduleKey,
      planId,
      reducedMotion: effectiveReducedMotion,
      deferred: options.deferred,
      stages: [],
      totalDurationMs: 0,
      deltaEmphasisStartMs: null,
    };
  }

  const durationCap = effectiveReducedMotion
    ? REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS
    : TRANSITION_TIMELINE_MAX_DURATION_MS;
  const canonicalDurations = effectiveReducedMotion
    ? REDUCED_MOTION_TRANSITION_STAGE_DURATION_MS
    : TRANSITION_STAGE_DURATION_MS;
  const stages: WorkspaceTransitionTimelineStage[] = [];
  let startOffsetMs = 0;

  for (const stage of plan.transition.stages) {
    const remainingDurationMs = durationCap - startOffsetMs;
    if (remainingDurationMs <= 0) break;
    const declaredDurationMs = Number.isSafeInteger(stage.durationMs) && stage.durationMs > 0
      ? stage.durationMs
      : canonicalDurations[stage.semanticOperation];
    const durationMs = Math.min(
      effectiveReducedMotion
        ? canonicalDurations[stage.semanticOperation]
        : declaredDurationMs,
      TRANSITION_STAGE_MAX_DURATION_MS,
      remainingDurationMs,
    );
    const endOffsetMs = startOffsetMs + durationMs;
    stages.push({
      id: stage.id,
      semanticOperation: stage.semanticOperation,
      startOffsetMs,
      durationMs,
      endOffsetMs,
    });
    startOffsetMs = endOffsetMs;
  }

  const deltaEmphasisStartMs = stages.find((stage) => (
    stage.semanticOperation === "highlight_delta"
  ))?.startOffsetMs ?? null;

  return {
    scheduleKey,
    planId,
    reducedMotion: effectiveReducedMotion,
    deferred: false,
    stages,
    totalDurationMs: startOffsetMs,
    deltaEmphasisStartMs,
  };
}

/** Pure frame resolver used by both React and fake-timer tests. */
export function resolveWorkspaceTransitionTimelineFrame(
  timeline: WorkspaceTransitionTimeline,
  elapsedMs: number,
): WorkspaceTransitionTimelineFrame {
  if (timeline.deferred) {
    return {
      scheduleKey: timeline.scheduleKey,
      phase: "deferred",
      elapsedMs: 0,
      currentStageId: null,
      currentSemanticStage: null,
      nextBoundaryMs: null,
      deltaEmphasisActive: false,
    };
  }

  if (timeline.stages.length === 0) {
    return {
      scheduleKey: timeline.scheduleKey,
      phase: "idle",
      elapsedMs: 0,
      currentStageId: null,
      currentSemanticStage: null,
      nextBoundaryMs: null,
      deltaEmphasisActive: true,
    };
  }

  const safeElapsedMs = Number.isFinite(elapsedMs)
    ? Math.min(Math.max(0, Math.round(elapsedMs)), timeline.totalDurationMs)
    : 0;
  const currentStage = timeline.stages.find((stage) => (
    safeElapsedMs >= stage.startOffsetMs && safeElapsedMs < stage.endOffsetMs
  )) ?? null;
  const complete = safeElapsedMs >= timeline.totalDurationMs;

  return {
    scheduleKey: timeline.scheduleKey,
    phase: complete ? "complete" : "running",
    elapsedMs: safeElapsedMs,
    currentStageId: currentStage?.id ?? null,
    currentSemanticStage: currentStage?.semanticOperation ?? null,
    nextBoundaryMs: currentStage?.endOffsetMs ?? null,
    deltaEmphasisActive: timeline.deltaEmphasisStartMs !== null
      && safeElapsedMs >= timeline.deltaEmphasisStartMs,
  };
}

export interface WorkspaceTransitionTimerApi {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultTimerApi: WorkspaceTransitionTimerApi = {
  setTimeout(callback, delayMs) {
    return globalThis.setTimeout(callback, delayMs);
  },
  clearTimeout(handle) {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
};

/**
 * Schedules only semantic boundaries and returns an idempotent cleanup. The
 * caller replaces a plan by invoking the previous cleanup before scheduling
 * the new plan identity.
 */
export function scheduleWorkspaceTransitionTimeline(
  timeline: WorkspaceTransitionTimeline,
  onFrame: (frame: WorkspaceTransitionTimelineFrame) => void,
  timerApi: WorkspaceTransitionTimerApi = defaultTimerApi,
): () => void {
  let cancelled = false;
  const timerHandles: unknown[] = [];
  const emit = (elapsedMs: number) => {
    if (!cancelled) onFrame(resolveWorkspaceTransitionTimelineFrame(timeline, elapsedMs));
  };

  emit(0);
  if (timeline.deferred || timeline.stages.length === 0) {
    return () => {
      cancelled = true;
    };
  }

  const boundaries = [...new Set([
    ...timeline.stages.slice(1).map((stage) => stage.startOffsetMs),
    timeline.totalDurationMs,
  ])].sort((left, right) => left - right);
  for (const boundaryMs of boundaries) {
    timerHandles.push(timerApi.setTimeout(() => emit(boundaryMs), boundaryMs));
  }

  return () => {
    if (cancelled) return;
    cancelled = true;
    for (const handle of timerHandles) timerApi.clearTimeout(handle);
  };
}

/**
 * Presentation-only delta gating. Semantic content, stable IDs, actions, and
 * control bindings remain untouched while visual delta emphasis waits.
 */
export function resolveWorkspaceDeltaEmphasisPlan(
  plan: CompiledSurfacePlanV1 | null,
  deltaEmphasisActive: boolean,
): CompiledSurfacePlanV1 | null {
  if (plan === null || deltaEmphasisActive || !plan.delta.changed) return plan;
  return {
    ...plan,
    delta: {
      ...plan.delta,
      items: [],
      changedObjectIds: [],
      recommendationChanged: false,
    },
  };
}

function planIdentity(plan: CompiledSurfacePlanV1 | null) {
  return plan?.planId ?? null;
}

function hasStructuralPlanDifference(
  previous: CompiledSurfacePlanV1 | null,
  latest: CompiledSurfacePlanV1 | null,
) {
  if (previous === null || latest === null) return false;
  return structuralPlanFingerprint(previous) !== structuralPlanFingerprint(latest);
}

function structuralPlanFingerprint(plan: CompiledSurfacePlanV1) {
  return JSON.stringify({
    grammar: plan.cognitiveGrammar,
    representation: plan.representation.kind,
    focalObjectId: plan.focalObjectId,
    anchors: plan.stableAnchors.map((anchor) => [anchor.objectId, anchor.zone]),
    supportGroups: plan.supportGroups.map((group) => [
      group.id,
      group.zone,
      group.disclosure,
      group.itemIds,
    ]),
    actions: plan.actions.map((action) => [
      action.id,
      action.role,
      action.referentId,
      action.controlSurfaceId,
    ]),
  });
}
