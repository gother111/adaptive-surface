import { afterEach, describe, expect, it, vi } from "vitest";
import {
  WORKSPACE_TRANSITION_AMBIGUITY_MESSAGE,
  WORKSPACE_TRANSITION_DEFERRED_MESSAGE,
  createWorkspaceTransitionTimeline,
  isStructuralDeltaItem,
  resolveWorkspaceDeltaEmphasisPlan,
  resolveWorkspaceTransitionTimelineFrame,
  resolveWorkspaceTransitionRuntime,
  scheduleWorkspaceTransitionTimeline,
} from "@/components/workspace/workspace-transition-runtime";
import {
  REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS,
  TRANSITION_STAGE_MAX_DURATION_MS,
  TRANSITION_TIMELINE_MAX_DURATION_MS,
  type CompiledSurfacePlanV1,
  type ComplexityAdaptation,
  type SurfaceDeltaItemV1,
} from "@/surface-compiler";

function deltaItem(
  field: string,
  kind: SurfaceDeltaItemV1["kind"] = "changed",
): SurfaceDeltaItemV1 {
  return {
    id: `delta:${field}:${kind}`,
    kind,
    objectId: "surface:one",
    field,
    previousValue: "before",
    currentValue: "after",
    significance: "medium",
    reason: "Test change.",
  };
}

function plan(
  planId: string,
  items: SurfaceDeltaItemV1[] = [],
  reducedMotion = false,
  adaptations: ComplexityAdaptation[] = [],
): CompiledSurfacePlanV1 {
  const structural = items.some(isStructuralDeltaItem);
  const targetObjectIds = [...new Set(items.map((item) => item.objectId))];
  const structuralDurationMs = reducedMotion ? 20 : 140;
  const highlightDurationMs = reducedMotion ? 120 : 180;
  return {
    planId,
    cognitiveGrammar: "orient",
    representation: { kind: "brief" },
    focalObjectId: "surface:one",
    stableAnchors: [],
    supportGroups: [],
    complexity: { adaptations },
    actions: [{
      id: "action:continue",
      label: "Continue",
      role: "primary",
      consequenceSummary: "Continue without an external action.",
      capabilityRef: null,
      referentId: null,
      controlSurfaceId: null,
      requiresApproval: false,
      authority: "presentation_only",
    }],
    delta: {
      changed: items.length > 0,
      items,
      changedObjectIds: targetObjectIds,
      recommendationChanged: false,
    },
    transition: {
      explanation: `${planId} explanation`,
      reducedMotion,
      stages: items.length === 0
        ? []
        : [
            ...(structural
              ? [{
                  id: "transition:3:introduce_structure",
                  semanticOperation: "introduce_structure" as const,
                  description: "Introduce changed structure.",
                  visualTreatment: reducedMotion ? "none" as const : "opacity" as const,
                  targetObjectIds,
                  startOffsetMs: 0,
                  durationMs: structuralDurationMs,
                }]
              : []),
            {
              id: "transition:5:highlight_delta",
              semanticOperation: "highlight_delta" as const,
              description: "Highlight semantic delta.",
              visualTreatment: "emphasis" as const,
              targetObjectIds,
              startOffsetMs: structural ? structuralDurationMs : 0,
              durationMs: highlightDurationMs,
            },
          ],
      totalDurationMs: items.length === 0
        ? 0
        : (structural ? structuralDurationMs : 0) + highlightDurationMs,
    },
  } as unknown as CompiledSurfacePlanV1;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("workspace transition runtime", () => {
  it("keeps initial and semantically unchanged revisions idle", () => {
    const initial = plan("plan:initial");
    const unchanged = plan("plan:unchanged");

    expect(resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: null,
      latestPlan: initial,
      protectedInteraction: false,
      reducedMotion: false,
    })).toMatchObject({ acceptedPlan: initial, state: "idle", frozen: false });

    expect(resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: initial,
      latestPlan: unchanged,
      protectedInteraction: false,
      reducedMotion: false,
    })).toMatchObject({ acceptedPlan: unchanged, state: "idle", frozen: false });
  });

  it("retains the accepted plan and exposes one truthful pending message", () => {
    const accepted = plan("plan:accepted");
    const latest = plan("plan:latest", [deltaItem("supportGroups")]);
    const runtime = resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: accepted,
      latestPlan: latest,
      protectedInteraction: true,
      reducedMotion: false,
    });

    expect(runtime).toMatchObject({
      acceptedPlan: accepted,
      pendingPlan: latest,
      frozen: true,
      state: "deferred",
      explanation: WORKSPACE_TRANSITION_DEFERRED_MESSAGE,
    });
  });

  it("distinguishes in-place content updates from structural changes", () => {
    const accepted = plan("plan:accepted");
    const content = plan("plan:content", [deltaItem("hardMaximum")]);
    const structural = plan("plan:structural", [deltaItem("representation.kind")]);

    expect(resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: accepted,
      latestPlan: content,
      protectedInteraction: false,
      reducedMotion: false,
    }).state).toBe("in_place");

    expect(resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: accepted,
      latestPlan: structural,
      protectedInteraction: false,
      reducedMotion: false,
    }).state).toBe("structural");
  });

  it("preserves learned structure while a low-confidence route needs clarification", () => {
    const accepted = plan("plan:accepted");
    const ambiguousStructure = plan(
      "plan:ambiguous",
      [deltaItem("representation.kind")],
      false,
      ["ask_branch_choice"],
    );
    const ambiguousContent = plan(
      "plan:content",
      [deltaItem("hardMaximum")],
      false,
      ["ask_branch_choice"],
    );

    expect(resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: accepted,
      latestPlan: ambiguousStructure,
      protectedInteraction: false,
      reducedMotion: false,
    })).toMatchObject({
      acceptedPlan: accepted,
      pendingPlan: ambiguousStructure,
      frozen: true,
      state: "deferred",
      explanation: WORKSPACE_TRANSITION_AMBIGUITY_MESSAGE,
    });
    expect(resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: accepted,
      latestPlan: ambiguousContent,
      protectedInteraction: false,
      reducedMotion: false,
    })).toMatchObject({
      acceptedPlan: ambiguousContent,
      pendingPlan: null,
      frozen: false,
      state: "in_place",
    });
  });

  it("recognizes the accepted-to-clarified structural delta even when a pending plan consumed it", () => {
    const accepted = plan("plan:accepted");
    const clarified = {
      ...plan("plan:clarified"),
      cognitiveGrammar: "compare",
      representation: { kind: "aligned_table" },
    } as CompiledSurfacePlanV1;

    expect(clarified.delta.changed).toBe(false);
    expect(resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: accepted,
      latestPlan: clarified,
      protectedInteraction: false,
      reducedMotion: false,
    })).toMatchObject({
      acceptedPlan: clarified,
      frozen: false,
      state: "structural",
    });
  });

  it("uses selective transition stages as structural authority", () => {
    const accepted = plan("plan:accepted");
    const rawStructuralDelta = plan("plan:raw-structural", [deltaItem("representation.kind")]);
    const highlightOnly = {
      ...rawStructuralDelta,
      transition: {
        ...rawStructuralDelta.transition,
        stages: rawStructuralDelta.transition.stages.filter(
          (stage) => stage.semanticOperation === "highlight_delta",
        ),
      },
    };

    expect(resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: accepted,
      latestPlan: highlightOnly,
      protectedInteraction: false,
      reducedMotion: false,
    }).state).toBe("in_place");
  });

  it("treats comparison row or column insertion as structural", () => {
    expect(isStructuralDeltaItem(deltaItem("comparison.criterion", "added"))).toBe(true);
    expect(isStructuralDeltaItem(deltaItem("comparison.alternative", "removed"))).toBe(true);
    expect(isStructuralDeltaItem(deltaItem("hardMaximum"))).toBe(false);
  });

  it("uses the live reduced-motion preference as the execution authority", () => {
    const accepted = plan("plan:accepted");
    const latest = plan("plan:latest", [deltaItem("supportGroups")], false);
    const runtime = resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: accepted,
      latestPlan: latest,
      protectedInteraction: false,
      reducedMotion: true,
    });

    expect(runtime).toMatchObject({
      acceptedPlan: latest,
      state: "static",
      frozen: false,
      explanation: "plan:latest explanation",
    });
  });

  it("builds canonical bounded timelines and compresses live reduced motion", () => {
    const latest = plan("plan:timeline", [deltaItem("representation.kind")]);
    const normal = createWorkspaceTransitionTimeline(latest, {
      reducedMotion: false,
      deferred: false,
    });
    const reduced = createWorkspaceTransitionTimeline(latest, {
      reducedMotion: true,
      deferred: false,
    });

    expect(normal.stages.map((stage) => [
      stage.semanticOperation,
      stage.startOffsetMs,
      stage.durationMs,
      stage.endOffsetMs,
    ])).toEqual([
      ["introduce_structure", 0, 140, 140],
      ["highlight_delta", 140, 180, 320],
    ]);
    expect(normal.totalDurationMs).toBeLessThanOrEqual(TRANSITION_TIMELINE_MAX_DURATION_MS);
    expect(normal.stages.every((stage) => (
      stage.durationMs <= TRANSITION_STAGE_MAX_DURATION_MS
    ))).toBe(true);
    expect(reduced.stages.map((stage) => stage.durationMs)).toEqual([20, 120]);
    expect(reduced.totalDurationMs).toBeLessThanOrEqual(
      REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS,
    );
  });

  it("schedules semantic stages in order and delays delta emphasis until highlight", () => {
    vi.useFakeTimers();
    const timeline = createWorkspaceTransitionTimeline(
      plan("plan:scheduled", [deltaItem("representation.kind")]),
      { reducedMotion: false, deferred: false },
    );
    const frames: Array<[string | null, boolean, string]> = [];
    scheduleWorkspaceTransitionTimeline(timeline, (frame) => {
      frames.push([
        frame.currentSemanticStage,
        frame.deltaEmphasisActive,
        frame.phase,
      ]);
    });

    expect(frames).toEqual([["introduce_structure", false, "running"]]);
    vi.advanceTimersByTime(139);
    expect(frames).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(frames.at(-1)).toEqual(["highlight_delta", true, "running"]);
    vi.advanceTimersByTime(180);
    expect(frames.at(-1)).toEqual([null, true, "complete"]);
  });

  it("keeps unchanged and protected-deferred timelines timer-free", () => {
    vi.useFakeTimers();
    const unchanged = createWorkspaceTransitionTimeline(plan("plan:stable"), {
      reducedMotion: false,
      deferred: false,
    });
    const deferred = createWorkspaceTransitionTimeline(
      plan("plan:deferred", [deltaItem("representation.kind")]),
      { reducedMotion: false, deferred: true },
    );
    const unchangedFrames: string[] = [];
    const deferredFrames: string[] = [];
    scheduleWorkspaceTransitionTimeline(unchanged, (frame) => unchangedFrames.push(frame.phase));
    scheduleWorkspaceTransitionTimeline(deferred, (frame) => deferredFrames.push(frame.phase));

    expect(unchangedFrames).toEqual(["idle"]);
    expect(resolveWorkspaceTransitionTimelineFrame(unchanged, 500).deltaEmphasisActive).toBe(true);
    expect(deferredFrames).toEqual(["deferred"]);
    expect(resolveWorkspaceTransitionTimelineFrame(deferred, 500).deltaEmphasisActive).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels replaced plans and gates only delta metadata, never controls", () => {
    vi.useFakeTimers();
    const oldPlan = plan("plan:old", [deltaItem("representation.kind")]);
    const newPlan = plan("plan:new", [deltaItem("hardMaximum")]);
    const oldFrames: string[] = [];
    const newFrames: string[] = [];
    const cancelOld = scheduleWorkspaceTransitionTimeline(
      createWorkspaceTransitionTimeline(oldPlan, { reducedMotion: false, deferred: false }),
      (frame) => oldFrames.push(frame.phase),
    );
    vi.advanceTimersByTime(50);
    cancelOld();
    scheduleWorkspaceTransitionTimeline(
      createWorkspaceTransitionTimeline(newPlan, { reducedMotion: false, deferred: false }),
      (frame) => newFrames.push(frame.phase),
    );
    vi.advanceTimersByTime(1_000);

    expect(oldFrames).toEqual(["running"]);
    expect(newFrames).toEqual(["running", "complete"]);
    const gatedPlan = resolveWorkspaceDeltaEmphasisPlan(oldPlan, false);
    expect(gatedPlan?.actions).toBe(oldPlan.actions);
    expect(gatedPlan?.transition).toBe(oldPlan.transition);
    expect(gatedPlan?.delta.items).toEqual([]);
    expect(resolveWorkspaceDeltaEmphasisPlan(oldPlan, true)).toBe(oldPlan);
  });
});
