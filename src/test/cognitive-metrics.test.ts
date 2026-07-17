import { describe, expect, it } from "vitest";
import {
  COGNITIVE_METRICS_VERSION,
  createCognitiveMetricsRecorder,
  type MonotonicClock,
} from "@/cognitive-metrics";

function injectedClock(initialMs = 0): MonotonicClock & { set(value: number): void } {
  let currentMs = initialMs;
  return {
    now: () => currentMs,
    set: (value) => {
      currentMs = value;
    },
  };
}

describe("cognitive surface metrics", () => {
  it("captures the research-defined local observables as relative aggregates", () => {
    const clock = injectedClock(10_000);
    const metrics = createCognitiveMetricsRecorder(clock);

    expect(metrics.markSurfaceShown()).toBe(true);
    clock.set(10_120);
    expect(metrics.markOrientationComplete()).toBe(true);
    clock.set(10_180);
    expect(metrics.recordFirstAction()).toBe(true);
    expect(metrics.markFirstActionCorrectness("incorrect")).toBe(true);
    clock.set(10_190);
    expect(metrics.recordCorrectAction()).toBe(true);

    metrics.recordError(2);
    metrics.recordReversal();
    metrics.recordBacktrack(3);
    expect(metrics.markIncidentObservationComplete()).toBe(true);

    clock.set(10_200);
    expect(metrics.startSourceInspection()).toBe(true);
    clock.set(10_450);
    expect(metrics.endSourceInspection()).toBe(250);
    clock.set(10_500);
    expect(metrics.startSourceInspection()).toBe(true);
    clock.set(10_600);
    expect(metrics.endSourceInspection()).toBe(100);
    expect(metrics.markSourceInspectionObservationComplete()).toBe(true);

    clock.set(10_700);
    expect(metrics.startContextResumption()).toBe(true);
    clock.set(11_000);
    expect(metrics.endContextResumption()).toBe(300);
    expect(metrics.markContextResumptionObservationComplete()).toBe(true);

    expect(metrics.recordAppWindowSwitchCount(4)).toBe(true);
    metrics.recordMovedControlDistance(12.5);
    metrics.recordMovedControlDistance(7.5);
    expect(metrics.markMovedControlsObservationComplete()).toBe(true);
    expect(metrics.recordDelayedRationaleRecall("partially_accurate", 300_000)).toBe(true);
    expect(metrics.recordConfidenceCorrectness(0.75, "correct")).toBe(true);
    expect(metrics.recordSelfReportedMentalEffort(6)).toBe(true);

    clock.set(11_500);
    expect(metrics.markTaskComplete()).toBe(true);

    expect(metrics.summarize()).toEqual({
      version: COGNITIVE_METRICS_VERSION,
      orientation: { started: true, completed: true, durationMs: 120 },
      firstAction: {
        recorded: true,
        elapsedSinceSurfaceShownMs: 180,
        correctness: "incorrect",
      },
      firstCorrectAction: {
        recorded: true,
        elapsedSinceSurfaceShownMs: 190,
      },
      taskCompletion: { completed: true, elapsedSinceSurfaceShownMs: 1_500 },
      incidents: {
        observationComplete: true,
        errorCount: 2,
        reversalCount: 1,
        backtrackCount: 3,
      },
      sourceInspection: {
        observationComplete: true,
        active: false,
        completedCount: 2,
        totalDurationMs: 350,
        maximumDurationMs: 250,
        lastDurationMs: 100,
      },
      contextResumption: {
        observationComplete: true,
        active: false,
        completedCount: 1,
        totalDurationMs: 300,
        maximumDurationMs: 300,
        lastDurationMs: 300,
      },
      appWindowSwitches: { recorded: true, count: 4 },
      movedControls: {
        observationComplete: true,
        recordedCount: 2,
        totalDistancePx: 20,
        maximumDistancePx: 12.5,
      },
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
      selfReportedMentalEffort: {
        recorded: true,
        rating: 6,
        scaleMinimum: 1,
        scaleMaximum: 9,
      },
    });
  });

  it("returns a versioned JSON-safe summary with no content or raw timestamps", () => {
    const clock = injectedClock(7_654_321);
    const metrics = createCognitiveMetricsRecorder(clock);
    metrics.markSurfaceShown();
    clock.set(7_654_331);
    metrics.startSourceInspection();

    const summary = metrics.summarize();
    const serialized = JSON.stringify(summary);

    expect(JSON.parse(serialized)).toEqual(summary);
    expect(summary.version).toBe(3);
    expect(summary.sourceInspection).toMatchObject({ active: true, completedCount: 0 });
    expect(serialized).not.toContain("7654321");
    expect(serialized).not.toMatch(
      /"(?:userText|text|content|sourceId|filePath|path|recipient|timestamp|startedAt|completedAt)"\s*:/i,
    );
  });

  it("keeps first and completion milestones idempotent", () => {
    const clock = injectedClock(100);
    const metrics = createCognitiveMetricsRecorder(clock);

    expect(metrics.markOrientationComplete()).toBe(false);
    expect(metrics.recordFirstAction("incorrect")).toBe(false);
    expect(metrics.recordCorrectAction()).toBe(false);
    expect(metrics.markTaskComplete()).toBe(false);
    expect(metrics.markSurfaceShown()).toBe(true);
    expect(metrics.recordCorrectAction()).toBe(false);

    clock.set(120);
    expect(metrics.markSurfaceShown()).toBe(false);
    expect(metrics.recordFirstAction()).toBe(true);
    expect(metrics.markFirstActionCorrectness("incorrect")).toBe(true);
    expect(metrics.markFirstActionCorrectness("correct")).toBe(false);
    expect(metrics.recordCorrectAction()).toBe(true);
    expect(metrics.recordCorrectAction()).toBe(false);
    clock.set(140);
    expect(metrics.recordFirstAction("correct")).toBe(false);
    expect(metrics.markTaskComplete()).toBe(true);
    clock.set(160);
    expect(metrics.markTaskComplete()).toBe(false);

    expect(metrics.summarize()).toMatchObject({
      firstAction: {
        recorded: true,
        elapsedSinceSurfaceShownMs: 20,
        correctness: "incorrect",
      },
      firstCorrectAction: {
        recorded: true,
        elapsedSinceSurfaceShownMs: 20,
      },
      taskCompletion: { completed: true, elapsedSinceSurfaceShownMs: 40 },
    });
  });

  it("derives first-correct timing from a correct first action and never records it earlier", () => {
    const directClock = injectedClock(0);
    const direct = createCognitiveMetricsRecorder(directClock);
    direct.markSurfaceShown();
    directClock.set(25);

    expect(direct.recordFirstAction("correct")).toBe(true);
    expect(direct.recordCorrectAction()).toBe(false);
    expect(direct.summarize()).toMatchObject({
      firstAction: {
        recorded: true,
        elapsedSinceSurfaceShownMs: 25,
        correctness: "correct",
      },
      firstCorrectAction: {
        recorded: true,
        elapsedSinceSurfaceShownMs: 25,
      },
    });

    const retrospectivelyScoredClock = injectedClock(0);
    const retrospectivelyScored = createCognitiveMetricsRecorder(retrospectivelyScoredClock);
    retrospectivelyScored.markSurfaceShown();
    expect(retrospectivelyScored.recordCorrectAction()).toBe(false);
    retrospectivelyScoredClock.set(10);
    expect(retrospectivelyScored.recordFirstAction()).toBe(true);
    retrospectivelyScoredClock.set(20);
    expect(retrospectivelyScored.recordCorrectAction()).toBe(true);
    expect(retrospectivelyScored.markFirstActionCorrectness("correct")).toBe(true);
    expect(retrospectivelyScored.summarize().firstCorrectAction).toEqual({
      recorded: true,
      elapsedSinceSurfaceShownMs: 10,
    });
  });

  it("distinguishes an explicit zero app/window-switch observation from no marker", () => {
    const unmarked = createCognitiveMetricsRecorder(injectedClock(0));
    expect(unmarked.summarize().appWindowSwitches).toEqual({ recorded: false, count: 0 });

    const marked = createCognitiveMetricsRecorder(injectedClock(0));
    expect(marked.recordAppWindowSwitchCount(0)).toBe(true);
    expect(marked.recordAppWindowSwitchCount(2)).toBe(false);
    expect(marked.summarize().appWindowSwitches).toEqual({ recorded: true, count: 0 });
  });

  it("keeps the one-per-session subjective and scored observables idempotent", () => {
    const metrics = createCognitiveMetricsRecorder(injectedClock(0));

    expect(metrics.recordDelayedRationaleRecall("accurate", 60_000)).toBe(true);
    expect(metrics.recordDelayedRationaleRecall("not_recalled", 120_000)).toBe(false);
    expect(metrics.recordConfidenceCorrectness(0.25, "incorrect")).toBe(true);
    expect(metrics.recordConfidenceCorrectness(1, "correct")).toBe(false);
    expect(metrics.recordSelfReportedMentalEffort(8)).toBe(true);
    expect(metrics.recordSelfReportedMentalEffort(1)).toBe(false);

    expect(metrics.summarize()).toMatchObject({
      delayedDecisionRationaleRecall: {
        recorded: true,
        outcome: "accurate",
        elapsedDelayMs: 60_000,
      },
      confidenceCorrectness: {
        recorded: true,
        confidence: 0.25,
        correctness: "incorrect",
        absoluteError: 0.25,
        brierScore: 0.0625,
      },
      selfReportedMentalEffort: {
        recorded: true,
        rating: 8,
        scaleMinimum: 1,
        scaleMaximum: 9,
      },
    });
  });

  it("does not retain per-inspection or per-control event histories", () => {
    const clock = injectedClock(0);
    const metrics = createCognitiveMetricsRecorder(clock);

    expect(metrics.endSourceInspection()).toBeNull();
    expect(metrics.startSourceInspection()).toBe(true);
    expect(metrics.startSourceInspection()).toBe(false);
    clock.set(15);
    expect(metrics.endSourceInspection()).toBe(15);
    expect(metrics.endSourceInspection()).toBeNull();
    metrics.recordMovedControlDistance(5);
    metrics.recordMovedControlDistance(8);
    expect(metrics.markSourceInspectionObservationComplete()).toBe(true);
    expect(metrics.markMovedControlsObservationComplete()).toBe(true);

    const summary = metrics.summarize();
    expect(summary.sourceInspection).toMatchObject({
      completedCount: 1,
      totalDurationMs: 15,
      maximumDurationMs: 15,
      lastDurationMs: 15,
    });
    expect(summary.movedControls).toEqual({
      observationComplete: true,
      recordedCount: 2,
      totalDistancePx: 13,
      maximumDistancePx: 8,
    });
    expect(summary).not.toHaveProperty("events");
    expect(summary.sourceInspection).not.toHaveProperty("samples");
    expect(summary.movedControls).not.toHaveProperty("distances");
    expect(summary.delayedDecisionRationaleRecall).not.toHaveProperty("rationale");
    expect(summary.confidenceCorrectness).not.toHaveProperty("decisionId");
    expect(Object.values(summary).some(Array.isArray)).toBe(false);
  });

  it("distinguishes explicit zero observations from unfinished incident and movement audits", () => {
    const metrics = createCognitiveMetricsRecorder(injectedClock(0));

    expect(metrics.summarize().incidents.observationComplete).toBe(false);
    expect(metrics.summarize().movedControls.observationComplete).toBe(false);
    expect(metrics.markIncidentObservationComplete()).toBe(true);
    expect(metrics.markMovedControlsObservationComplete()).toBe(true);
    expect(metrics.markSourceInspectionObservationComplete()).toBe(true);
    expect(metrics.markContextResumptionObservationComplete()).toBe(true);

    expect(() => metrics.recordError(0)).toThrow(/positive safe integer/);
    expect(metrics.summarize().incidents.observationComplete).toBe(true);

    expect(metrics.summarize()).toMatchObject({
      incidents: {
        observationComplete: true,
        errorCount: 0,
        reversalCount: 0,
        backtrackCount: 0,
      },
      movedControls: {
        observationComplete: true,
        recordedCount: 0,
        totalDistancePx: 0,
        maximumDistancePx: 0,
      },
      sourceInspection: { observationComplete: true, completedCount: 0 },
      contextResumption: { observationComplete: true, completedCount: 0 },
    });

    metrics.recordError();
    metrics.recordMovedControlDistance(4);
    expect(metrics.summarize().incidents.observationComplete).toBe(false);
    expect(metrics.summarize().movedControls.observationComplete).toBe(false);
  });

  it("rejects unsafe inputs and non-monotonic clock readings", () => {
    const clock = injectedClock(10);
    const metrics = createCognitiveMetricsRecorder(clock);

    expect(() => metrics.recordError(0)).toThrow(/positive safe integer/);
    expect(() => metrics.recordReversal(1.5)).toThrow(/positive safe integer/);
    expect(() => metrics.recordAppWindowSwitchCount(-1)).toThrow(/non-negative safe integer/);
    expect(() => metrics.recordAppWindowSwitchCount(Number.NaN)).toThrow(
      /non-negative safe integer/,
    );
    expect(() => metrics.recordMovedControlDistance(-1)).toThrow(/finite, non-negative/);
    expect(() => metrics.recordDelayedRationaleRecall("accurate", 0)).toThrow(
      /finite, positive safe number/,
    );
    expect(() => metrics.recordDelayedRationaleRecall(
      "private content" as "accurate",
      1,
    )).toThrow(/closed outcome vocabulary/);
    expect(() => metrics.recordConfidenceCorrectness(-0.01, "correct")).toThrow(
      /from 0 through 1/,
    );
    expect(() => metrics.recordConfidenceCorrectness(
      0.5,
      "unmarked" as "correct",
    )).toThrow(/must be correct or incorrect/);
    expect(() => metrics.recordSelfReportedMentalEffort(4.5 as 4)).toThrow(
      /safe integer from 1 through 9/,
    );

    metrics.markSurfaceShown();
    expect(() => metrics.recordFirstAction("private content" as "correct")).toThrow(
      /closed metric vocabulary/,
    );
    expect(metrics.recordFirstAction()).toBe(true);
    expect(() => metrics.markFirstActionCorrectness("private content" as "correct")).toThrow(
      /correct or incorrect/,
    );
    clock.set(9);
    expect(() => metrics.markOrientationComplete()).toThrow(/must not move backwards/);
  });
});
