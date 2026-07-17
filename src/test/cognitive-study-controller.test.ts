import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createCognitiveStudyController,
  markInjectedCognitiveStudySurface,
  type CognitiveStudyController,
  type CognitiveStudyMarkerV3,
  type CognitiveStudyTerminationReasonV3,
  type CognitiveStudyTrialDescriptorV3,
  type MonotonicClock,
} from "@/cognitive-metrics";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function injectedClock(initialMs = 0): MonotonicClock & { set(value: number): void } {
  let currentMs = initialMs;
  return {
    now: () => currentMs,
    set: (value) => {
      currentMs = value;
    },
  };
}

function trialDescriptor(
  overrides: Partial<CognitiveStudyTrialDescriptorV3> = {},
): CognitiveStudyTrialDescriptorV3 {
  return {
    condition: "adaptive_surface",
    atlasObjectType: "decision",
    workflowObjectType: "decision",
    cognitiveGrammar: "compare",
    familiarity: "novel",
    interruption: "new",
    viewportClass: "standard",
    direction: "ltr",
    reducedMotion: false,
    assistiveTechnology: {
      screenReader: false,
      keyboardOnly: false,
      magnification: false,
      forcedColors: false,
    },
    pressure: "low",
    order: 1,
    ...overrides,
  };
}

function markRequiredCompletionMarkers(study: CognitiveStudyController): void {
  expect(study.mark({ type: "surface_shown" })).toBe(true);
  expect(study.mark({ type: "orientation_complete" })).toBe(true);
  expect(study.mark({ type: "first_action", correctness: "incorrect" })).toBe(true);
  expect(study.mark({ type: "correct_action" })).toBe(true);
  expect(study.mark({ type: "task_complete" })).toBe(true);
  expect(study.mark({ type: "incident_observation_complete" })).toBe(true);
  expect(study.mark({ type: "source_inspection_observation_complete" })).toBe(true);
  expect(study.mark({ type: "context_resumption_observation_complete" })).toBe(true);
  expect(study.mark({ type: "app_window_switches", count: 0 })).toBe(true);
  expect(study.mark({ type: "moved_controls_observation_complete" })).toBe(true);
  expect(study.mark({
    type: "delayed_rationale_recall",
    outcome: "accurate",
    elapsedDelayMs: 60_000,
  })).toBe(true);
  expect(study.mark({
    type: "confidence_correctness",
    confidence: 1,
    correctness: "correct",
  })).toBe(true);
  expect(study.mark({ type: "mental_effort_report", rating: 1 })).toBe(true);
}

describe("explicit cognitive study controller", () => {
  it("requires both explicit enablement and a typed trial start", () => {
    const study = createCognitiveStudyController(injectedClock(100));
    const descriptor = trialDescriptor();

    expect(study.isEnabled()).toBe(false);
    expect(study.isTrialActive()).toBe(false);
    expect(study.summarize()).toBeNull();
    expect(study.startTrial(descriptor)).toBe(false);
    expect(study.mark({ type: "surface_shown" })).toBe(false);

    expect(study.enable()).toBe(true);
    expect(study.enable()).toBe(false);
    expect(study.summarize()).toBeNull();
    expect(study.startTrial(descriptor)).toBe(true);
    expect(study.isTrialActive()).toBe(true);
    expect(study.summarize()).toMatchObject({
      version: 3,
      descriptor,
      lifecycle: { state: "active", termination: null },
      metrics: {
        orientation: { started: false, completed: false, durationMs: null },
        firstCorrectAction: { recorded: false, elapsedSinceSurfaceShownMs: null },
        appWindowSwitches: { recorded: false, count: 0 },
      },
      completeness: null,
    });
  });

  it("records every marker and closes a complete trial with an explicit zero switch count", () => {
    const clock = injectedClock(1_000);
    const study = createCognitiveStudyController(clock);
    study.enable();
    study.startTrial(trialDescriptor({
      familiarity: "familiar",
      interruption: "resumption",
      viewportClass: "compact",
      direction: "rtl",
      reducedMotion: true,
      assistiveTechnology: {
        screenReader: true,
        keyboardOnly: true,
        magnification: false,
        forcedColors: false,
      },
      pressure: "high",
      order: 2,
    }));

    expect(study.mark({ type: "surface_shown" })).toBe(true);
    clock.set(1_020);
    expect(study.mark({ type: "orientation_complete" })).toBe(true);
    clock.set(1_040);
    expect(study.mark({ type: "first_action", correctness: "incorrect" })).toBe(true);
    expect(study.mark({ type: "first_action_correctness", correctness: "correct" })).toBe(false);
    clock.set(1_060);
    expect(study.mark({ type: "correct_action" })).toBe(true);
    expect(study.mark({ type: "error", count: 2 })).toBe(true);
    expect(study.mark({ type: "reversal" })).toBe(true);
    expect(study.mark({ type: "backtrack", count: 3 })).toBe(true);
    expect(study.mark({ type: "incident_observation_complete" })).toBe(true);

    clock.set(1_070);
    expect(study.mark({ type: "source_inspection_started" })).toBe(true);
    clock.set(1_100);
    expect(study.mark({ type: "source_inspection_ended" })).toBe(true);
    expect(study.mark({ type: "source_inspection_observation_complete" })).toBe(true);
    clock.set(1_110);
    expect(study.mark({ type: "context_resumption_started" })).toBe(true);
    clock.set(1_200);
    expect(study.mark({ type: "context_resumption_ended" })).toBe(true);
    expect(study.mark({ type: "context_resumption_observation_complete" })).toBe(true);

    expect(study.mark({ type: "app_window_switches", count: 0 })).toBe(true);
    expect(study.mark({ type: "app_window_switches", count: 4 })).toBe(false);
    expect(study.mark({ type: "moved_control_distance", distancePx: 12.5 })).toBe(true);
    expect(study.mark({ type: "moved_controls_observation_complete" })).toBe(true);
    expect(study.mark({
      type: "delayed_rationale_recall",
      outcome: "partially_accurate",
      elapsedDelayMs: 300_000,
    })).toBe(true);
    expect(study.mark({
      type: "confidence_correctness",
      confidence: 0.75,
      correctness: "correct",
    })).toBe(true);
    expect(study.mark({ type: "mental_effort_report", rating: 6 })).toBe(true);
    clock.set(1_300);
    expect(study.mark({ type: "task_complete" })).toBe(true);

    expect(study.terminateTrial("completed")).toEqual({
      status: "valid_completed",
      termination: "completed",
      valid: true,
      missingMarkers: [],
      openIntervals: [],
    });
    expect(study.isTrialActive()).toBe(false);
    expect(study.mark({ type: "error" })).toBe(false);
    expect(study.terminateTrial("completed")).toBeNull();

    expect(study.summarize()).toMatchObject({
      version: 3,
      lifecycle: { state: "terminated", termination: "completed" },
      metrics: {
        orientation: { started: true, completed: true, durationMs: 20 },
        firstAction: {
          recorded: true,
          elapsedSinceSurfaceShownMs: 40,
          correctness: "incorrect",
        },
        firstCorrectAction: {
          recorded: true,
          elapsedSinceSurfaceShownMs: 60,
        },
        taskCompletion: { completed: true, elapsedSinceSurfaceShownMs: 300 },
      incidents: { errorCount: 2, reversalCount: 1, backtrackCount: 3 },
        sourceInspection: { active: false, completedCount: 1, totalDurationMs: 30 },
        contextResumption: { active: false, completedCount: 1, totalDurationMs: 90 },
        appWindowSwitches: { recorded: true, count: 0 },
      movedControls: { recordedCount: 1, totalDistancePx: 12.5 },
        delayedDecisionRationaleRecall: {
          recorded: true,
          outcome: "partially_accurate",
          elapsedDelayMs: 300_000,
        },
        confidenceCorrectness: {
          recorded: true,
          confidence: 0.75,
          correctness: "correct",
          absoluteError: 0.25,
          brierScore: 0.0625,
        },
        selfReportedMentalEffort: { recorded: true, rating: 6 },
      },
      completeness: { status: "valid_completed", valid: true },
    });
  });

  it("distinguishes missing markers and open intervals from a valid completion", () => {
    const study = createCognitiveStudyController(injectedClock(0));
    study.enable();

    study.startTrial(trialDescriptor());
    study.mark({ type: "surface_shown" });
    expect(study.terminateTrial("completed")).toEqual({
      status: "missing_markers",
      termination: "completed",
      valid: false,
      missingMarkers: [
        "orientation_complete",
        "first_action",
        "first_action_correctness",
        "correct_action",
        "task_complete",
        "incident_observation_complete",
        "source_inspection_observation_complete",
        "context_resumption_observation_complete",
        "app_window_switches",
        "moved_controls_observation_complete",
        "delayed_rationale_recall",
        "confidence_correctness",
        "mental_effort_report",
      ],
      openIntervals: [],
    });

    study.startTrial(trialDescriptor({ order: 2 }));
    markRequiredCompletionMarkers(study);
    study.mark({ type: "source_inspection_started" });
    expect(study.terminateTrial("completed")).toEqual({
      status: "open_intervals",
      termination: "completed",
      valid: false,
      missingMarkers: ["source_inspection_observation_complete"],
      openIntervals: ["source_inspection"],
    });
  });

  it("requires a nonzero resumption measurement only for resumption trials", () => {
    const clock = injectedClock(0);
    const study = createCognitiveStudyController(clock);
    study.enable();

    study.startTrial(trialDescriptor({ interruption: "new" }));
    expect(study.mark({ type: "context_resumption_started" })).toBe(false);
    expect(study.mark({ type: "context_resumption_ended" })).toBe(false);

    study.startTrial(trialDescriptor({ interruption: "resumption", order: 2 }));
    markRequiredCompletionMarkers(study);
    expect(study.terminateTrial("completed")).toMatchObject({
      status: "missing_markers",
      valid: false,
      missingMarkers: ["context_resumption_measurement"],
    });

    study.startTrial(trialDescriptor({ interruption: "resumption", order: 3 }));
    expect(study.mark({ type: "surface_shown" })).toBe(true);
    expect(study.mark({ type: "context_resumption_started" })).toBe(true);
    expect(study.mark({ type: "context_resumption_ended" })).toBe(true);
    expect(study.mark({ type: "context_resumption_observation_complete" })).toBe(true);
    const zeroDuration = study.terminateTrial("completed");
    expect(zeroDuration?.missingMarkers).toContain("context_resumption_measurement");
  });

  it.each(["aborted", "timed_out", "invalidated"] as const)(
    "preserves the explicit %s terminal reason",
    (reason) => {
      const study = createCognitiveStudyController(injectedClock(0));
      study.enable();
      study.startTrial(trialDescriptor());
      study.mark({ type: "surface_shown" });

      expect(study.terminateTrial(reason)).toMatchObject({
        status: reason,
        termination: reason,
        valid: false,
      });
      expect(study.summarize()?.lifecycle).toEqual({
        state: "terminated",
        termination: reason,
      });
    },
  );

  it("survives repeated compiler-plan surface marks and resets only on a new explicit trial", () => {
    const clock = injectedClock(250);
    const study = createCognitiveStudyController(clock);

    expect(markInjectedCognitiveStudySurface(undefined)).toBe(false);
    expect(markInjectedCognitiveStudySurface(study)).toBe(false);
    study.enable();
    study.startTrial(trialDescriptor());

    // Initial compiled plan.
    expect(markInjectedCognitiveStudySurface(study)).toBe(true);
    clock.set(275);
    study.mark({ type: "orientation_complete" });
    study.mark({ type: "error", count: 2 });

    // A later compiler revision/morph re-marks the same trial idempotently.
    expect(markInjectedCognitiveStudySurface(study)).toBe(false);
    expect(study.summarize()).toMatchObject({
      descriptor: { order: 1 },
      lifecycle: { state: "active", termination: null },
      metrics: {
        orientation: { started: true, completed: true, durationMs: 25 },
        incidents: { errorCount: 2 },
      },
    });

    // Only the explicit next trial replaces the aggregate.
    expect(study.startTrial(trialDescriptor({ order: 2 }))).toBe(true);
    expect(study.summarize()).toMatchObject({
      descriptor: { order: 2 },
      lifecycle: { state: "active", termination: null },
      metrics: {
        orientation: { started: false, completed: false, durationMs: null },
        incidents: { errorCount: 0, reversalCount: 0, backtrackCount: 0 },
      },
    });

    expect(study.disable()).toBe(true);
    expect(study.disable()).toBe(false);
    expect(study.isEnabled()).toBe(false);
    expect(study.summarize()).toBeNull();
  });

  it("rejects open-ended descriptors, markers, lifecycle values, and unsafe numbers", () => {
    const study = createCognitiveStudyController(injectedClock(0));
    study.enable();

    expect(() => study.startTrial({
      ...trialDescriptor(),
      participantId: "person-1",
    } as unknown as CognitiveStudyTrialDescriptorV3)).toThrow(/arbitrary metadata/);
    expect(() => study.startTrial({
      ...trialDescriptor(),
      cognitiveGrammar: "private task" as "compare",
    })).toThrow(/compiler vocabulary/);
    expect(() => study.startTrial({
      ...trialDescriptor(),
      atlasObjectType: "private task" as "decision",
    })).toThrow(/reviewed corpus vocabulary/);
    expect(() => study.startTrial({
      ...trialDescriptor(),
      assistiveTechnology: {
        ...trialDescriptor().assistiveTechnology,
        privateSetting: true,
      },
    } as unknown as CognitiveStudyTrialDescriptorV3)).toThrow(/arbitrary metadata/);
    expect(() => study.startTrial(trialDescriptor({ order: 0 }))).toThrow(
      /positive safe integer/,
    );

    const nonEnumerableDescriptor = trialDescriptor() as unknown as Record<string, unknown>;
    Object.defineProperty(nonEnumerableDescriptor, "condition", { enumerable: false });
    expect(() => study.startTrial(
      nonEnumerableDescriptor as unknown as CognitiveStudyTrialDescriptorV3,
    )).toThrow(/enumerable data fields/);

    const accessorDescriptor = trialDescriptor() as unknown as Record<string, unknown>;
    Object.defineProperty(accessorDescriptor, "condition", {
      enumerable: true,
      get: () => "adaptive_surface",
    });
    expect(() => study.startTrial(
      accessorDescriptor as unknown as CognitiveStudyTrialDescriptorV3,
    )).toThrow(/enumerable data fields/);

    study.startTrial(trialDescriptor());
    expect(() => study.mark({
      type: "error",
      count: 1,
      content: "raw text",
    } as unknown as CognitiveStudyMarkerV3)).toThrow(/arbitrary metadata/);
    expect(() => study.mark({
      type: "surface_shown",
      participantId: "person-1",
    } as unknown as CognitiveStudyMarkerV3)).toThrow(/arbitrary metadata/);
    expect(() => study.mark({
      type: "unsupported",
    } as unknown as CognitiveStudyMarkerV3)).toThrow(/Unsupported cognitive study marker/);
    expect(() => study.mark({ type: "app_window_switches", count: -1 })).toThrow(
      /non-negative safe integer/,
    );
    expect(() => study.mark({
      type: "moved_control_distance",
      distancePx: Number.NaN,
    })).toThrow(/finite, non-negative/);
    expect(() => study.mark({
      type: "delayed_rationale_recall",
      outcome: "accurate",
      elapsedDelayMs: 0,
    })).toThrow(/finite, positive safe number/);
    expect(() => study.mark({
      type: "confidence_correctness",
      confidence: Number.NaN,
      correctness: "correct",
    })).toThrow(/from 0 through 1/);
    expect(() => study.terminateTrial(
      "private" as CognitiveStudyTerminationReasonV3,
    )).toThrow(/closed lifecycle vocabulary/);

    const markerWithSymbol = { type: "surface_shown" } as Record<PropertyKey, unknown>;
    markerWithSymbol[Symbol("private")] = "hidden";
    expect(() => study.mark(markerWithSymbol as unknown as CognitiveStudyMarkerV3)).toThrow(
      /arbitrary metadata/,
    );
  });

  it("exposes only a JSON-safe, content-free descriptor and bounded aggregate", () => {
    const clock = injectedClock(8_765_432);
    const study = createCognitiveStudyController(clock);
    const descriptor = trialDescriptor();
    study.enable();
    study.startTrial(descriptor);
    study.mark({ type: "surface_shown" });
    clock.set(8_765_442);
    study.mark({ type: "source_inspection_started" });

    const summary = study.summarize();
    const serialized = JSON.stringify(summary);

    expect(JSON.parse(serialized)).toEqual(summary);
    expect(serialized).not.toContain("8765432");
    expect(serialized).not.toMatch(
      /"(?:events|samples|content|text|participantId|sourceId|path|timestamp|startedAt)"\s*:/i,
    );

    (descriptor.assistiveTechnology as { screenReader: boolean }).screenReader = true;
    expect(study.summarize()?.descriptor.assistiveTechnology.screenReader).toBe(false);
  });

  it("keeps the workspace seam optional and the production shell uninjected", () => {
    const stageSource = readFileSync(
      resolve(repoRoot, "src/components/workspace/WorkspaceStage.tsx"),
      "utf8",
    );
    const shellSource = readFileSync(resolve(repoRoot, "src/components/app/AppShell.tsx"), "utf8");
    const controllerSource = readFileSync(
      resolve(repoRoot, "src/cognitive-metrics/study-controller.ts"),
      "utf8",
    );

    expect(stageSource).toContain("cognitiveStudyController?: CognitiveStudyController");
    expect(stageSource).toContain("markInjectedCognitiveStudySurface(cognitiveStudyController)");
    expect(stageSource).not.toContain("resetSession");
    expect(shellSource).not.toContain("cognitiveStudyController");
    expect(controllerSource).not.toMatch(
      /\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|participantId)\b/,
    );
  });
});
