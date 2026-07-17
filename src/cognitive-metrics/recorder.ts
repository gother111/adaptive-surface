import {
  COGNITIVE_METRICS_VERSION,
  type CognitiveMetricsRecorder,
  type CognitiveSurfaceMetricsSummaryV3,
  type DecisionCorrectnessV3,
  type DelayedRationaleRecallOutcomeV3,
  type FirstActionCorrectnessV3,
  type MarkedFirstActionCorrectnessV3,
  type MentalEffortRatingV3,
  type MonotonicClock,
} from "./contracts";

const MAX_SAFE_METRIC = Number.MAX_SAFE_INTEGER;

function defaultNow(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }

  return Date.now();
}

const defaultClock: MonotonicClock = { now: defaultNow };

function assertSafeReading(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > MAX_SAFE_METRIC) {
    throw new RangeError("Monotonic clock readings must be finite, non-negative safe numbers.");
  }
}

function assertPositiveCount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive safe integer.`);
  }
}

function assertNonNegativeCount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer.`);
  }
}

function assertDistance(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > MAX_SAFE_METRIC) {
    throw new RangeError("Moved-control distance must be a finite, non-negative safe number.");
  }
}

function assertRelativeDelay(value: number): void {
  if (!Number.isFinite(value) || value <= 0 || value > MAX_SAFE_METRIC) {
    throw new RangeError("Delayed-recall elapsed time must be a finite, positive safe number.");
  }
}

function assertConfidence(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError("Decision confidence must be a finite number from 0 through 1.");
  }
}

function assertMentalEffortRating(value: number): asserts value is MentalEffortRatingV3 {
  if (!Number.isSafeInteger(value) || value < 1 || value > 9) {
    throw new RangeError("Mental-effort rating must be a safe integer from 1 through 9.");
  }
}

function assertCorrectness(value: FirstActionCorrectnessV3): void {
  if (value !== "correct" && value !== "incorrect" && value !== "unmarked") {
    throw new TypeError("First-action correctness must use the closed metric vocabulary.");
  }
}

function assertMarkedCorrectness(value: MarkedFirstActionCorrectnessV3): void {
  if (value !== "correct" && value !== "incorrect") {
    throw new TypeError("A correctness marker must be correct or incorrect.");
  }
}

function assertDecisionCorrectness(value: DecisionCorrectnessV3): void {
  if (value !== "correct" && value !== "incorrect") {
    throw new TypeError("Decision correctness must be correct or incorrect.");
  }
}

function assertDelayedRationaleRecallOutcome(value: DelayedRationaleRecallOutcomeV3): void {
  if (
    value !== "accurate"
    && value !== "partially_accurate"
    && value !== "inaccurate"
    && value !== "not_recalled"
  ) {
    throw new TypeError("Delayed rationale recall must use the closed outcome vocabulary.");
  }
}

function safeAdd(left: number, right: number): number {
  return Math.min(MAX_SAFE_METRIC, left + right);
}

interface DurationAggregate {
  activeStartMs: number | null;
  completedCount: number;
  totalDurationMs: number;
  maximumDurationMs: number;
  lastDurationMs: number | null;
}

function emptyDurationAggregate(): DurationAggregate {
  return {
    activeStartMs: null,
    completedCount: 0,
    totalDurationMs: 0,
    maximumDurationMs: 0,
    lastDurationMs: null,
  };
}

export function createCognitiveMetricsRecorder(
  clock: MonotonicClock = defaultClock,
): CognitiveMetricsRecorder {
  let lastClockReadingMs: number | null = null;
  let surfaceShownAtMs: number | null = null;
  let orientationDurationMs: number | null = null;
  let firstActionDurationMs: number | null = null;
  let firstActionCorrectness: FirstActionCorrectnessV3 = "unmarked";
  let firstCorrectActionDurationMs: number | null = null;
  let taskCompletionDurationMs: number | null = null;
  let errorCount = 0;
  let reversalCount = 0;
  let backtrackCount = 0;
  let incidentObservationComplete = false;
  let appWindowSwitchCount = 0;
  let appWindowSwitchCountRecorded = false;
  let movedControlCount = 0;
  let movedControlTotalDistancePx = 0;
  let movedControlMaximumDistancePx = 0;
  let movedControlsObservationComplete = false;
  let delayedRationaleRecallOutcome: DelayedRationaleRecallOutcomeV3 | null = null;
  let delayedRationaleRecallElapsedMs: number | null = null;
  let decisionConfidence: number | null = null;
  let decisionCorrectness: DecisionCorrectnessV3 | null = null;
  let decisionAbsoluteError: number | null = null;
  let decisionBrierScore: number | null = null;
  let mentalEffortRating: MentalEffortRatingV3 | null = null;
  const sourceInspection = emptyDurationAggregate();
  const contextResumption = emptyDurationAggregate();
  let sourceInspectionObservationComplete = false;
  let contextResumptionObservationComplete = false;

  function readNow(): number {
    const reading = clock.now();
    assertSafeReading(reading);
    if (lastClockReadingMs !== null && reading < lastClockReadingMs) {
      throw new RangeError("Monotonic clock readings must not move backwards.");
    }
    lastClockReadingMs = reading;
    return reading;
  }

  function elapsedSince(startMs: number, endMs: number): number {
    return Math.min(MAX_SAFE_METRIC, endMs - startMs);
  }

  function startDuration(aggregate: DurationAggregate): boolean {
    if (aggregate.activeStartMs !== null) return false;
    aggregate.activeStartMs = readNow();
    return true;
  }

  function endDuration(aggregate: DurationAggregate): number | null {
    if (aggregate.activeStartMs === null) return null;
    const durationMs = elapsedSince(aggregate.activeStartMs, readNow());
    aggregate.activeStartMs = null;
    aggregate.completedCount = safeAdd(aggregate.completedCount, 1);
    aggregate.totalDurationMs = safeAdd(aggregate.totalDurationMs, durationMs);
    aggregate.maximumDurationMs = Math.max(aggregate.maximumDurationMs, durationMs);
    aggregate.lastDurationMs = durationMs;
    return durationMs;
  }

  function addIncidentCount(current: number, count: number, label: string): number {
    assertPositiveCount(count, label);
    return safeAdd(current, count);
  }

  return {
    markSurfaceShown(): boolean {
      if (surfaceShownAtMs !== null) return false;
      surfaceShownAtMs = readNow();
      return true;
    },

    markOrientationComplete(): boolean {
      if (surfaceShownAtMs === null || orientationDurationMs !== null) return false;
      orientationDurationMs = elapsedSince(surfaceShownAtMs, readNow());
      return true;
    },

    recordFirstAction(correctness = "unmarked"): boolean {
      if (surfaceShownAtMs === null || firstActionDurationMs !== null) return false;
      assertCorrectness(correctness);
      firstActionDurationMs = elapsedSince(surfaceShownAtMs, readNow());
      firstActionCorrectness = correctness;
      if (correctness === "correct") {
        firstCorrectActionDurationMs = firstActionDurationMs;
      }
      return true;
    },

    markFirstActionCorrectness(correctness: MarkedFirstActionCorrectnessV3): boolean {
      if (firstActionDurationMs === null || firstActionCorrectness !== "unmarked") return false;
      assertMarkedCorrectness(correctness);
      firstActionCorrectness = correctness;
      if (correctness === "correct") {
        firstCorrectActionDurationMs = firstActionDurationMs;
      }
      return true;
    },

    recordCorrectAction(): boolean {
      if (
        surfaceShownAtMs === null
        || firstActionDurationMs === null
        || firstCorrectActionDurationMs !== null
      ) {
        return false;
      }
      firstCorrectActionDurationMs = elapsedSince(surfaceShownAtMs, readNow());
      return true;
    },

    markTaskComplete(): boolean {
      if (surfaceShownAtMs === null || taskCompletionDurationMs !== null) return false;
      taskCompletionDurationMs = elapsedSince(surfaceShownAtMs, readNow());
      return true;
    },

    recordError(count = 1): void {
      const nextCount = addIncidentCount(errorCount, count, "Error count");
      errorCount = nextCount;
      incidentObservationComplete = false;
    },

    recordReversal(count = 1): void {
      const nextCount = addIncidentCount(reversalCount, count, "Reversal count");
      reversalCount = nextCount;
      incidentObservationComplete = false;
    },

    recordBacktrack(count = 1): void {
      const nextCount = addIncidentCount(backtrackCount, count, "Backtrack count");
      backtrackCount = nextCount;
      incidentObservationComplete = false;
    },

    markIncidentObservationComplete(): boolean {
      if (incidentObservationComplete) return false;
      incidentObservationComplete = true;
      return true;
    },

    startSourceInspection(): boolean {
      const started = startDuration(sourceInspection);
      if (started) sourceInspectionObservationComplete = false;
      return started;
    },

    endSourceInspection(): number | null {
      return endDuration(sourceInspection);
    },

    markSourceInspectionObservationComplete(): boolean {
      if (sourceInspection.activeStartMs !== null || sourceInspectionObservationComplete) {
        return false;
      }
      sourceInspectionObservationComplete = true;
      return true;
    },

    startContextResumption(): boolean {
      const started = startDuration(contextResumption);
      if (started) contextResumptionObservationComplete = false;
      return started;
    },

    endContextResumption(): number | null {
      return endDuration(contextResumption);
    },

    markContextResumptionObservationComplete(): boolean {
      if (contextResumption.activeStartMs !== null || contextResumptionObservationComplete) {
        return false;
      }
      contextResumptionObservationComplete = true;
      return true;
    },

    recordAppWindowSwitchCount(count: number): boolean {
      assertNonNegativeCount(count, "App/window switch count");
      if (appWindowSwitchCountRecorded) return false;
      appWindowSwitchCount = count;
      appWindowSwitchCountRecorded = true;
      return true;
    },

    recordMovedControlDistance(distancePx: number): void {
      assertDistance(distancePx);
      movedControlsObservationComplete = false;
      movedControlCount = safeAdd(movedControlCount, 1);
      movedControlTotalDistancePx = safeAdd(movedControlTotalDistancePx, distancePx);
      movedControlMaximumDistancePx = Math.max(movedControlMaximumDistancePx, distancePx);
    },

    markMovedControlsObservationComplete(): boolean {
      if (movedControlsObservationComplete) return false;
      movedControlsObservationComplete = true;
      return true;
    },

    recordDelayedRationaleRecall(
      outcome: DelayedRationaleRecallOutcomeV3,
      elapsedDelayMs: number,
    ): boolean {
      if (delayedRationaleRecallOutcome !== null) return false;
      assertDelayedRationaleRecallOutcome(outcome);
      assertRelativeDelay(elapsedDelayMs);
      delayedRationaleRecallOutcome = outcome;
      delayedRationaleRecallElapsedMs = elapsedDelayMs;
      return true;
    },

    recordConfidenceCorrectness(
      confidence: number,
      correctness: DecisionCorrectnessV3,
    ): boolean {
      if (decisionConfidence !== null) return false;
      assertConfidence(confidence);
      assertDecisionCorrectness(correctness);
      const observedOutcome = correctness === "correct" ? 1 : 0;
      const signedError = confidence - observedOutcome;
      decisionConfidence = confidence;
      decisionCorrectness = correctness;
      decisionAbsoluteError = Math.abs(signedError);
      decisionBrierScore = signedError ** 2;
      return true;
    },

    recordSelfReportedMentalEffort(rating: MentalEffortRatingV3): boolean {
      if (mentalEffortRating !== null) return false;
      assertMentalEffortRating(rating);
      mentalEffortRating = rating;
      return true;
    },

    summarize(): CognitiveSurfaceMetricsSummaryV3 {
      return {
        version: COGNITIVE_METRICS_VERSION,
        orientation: {
          started: surfaceShownAtMs !== null,
          completed: orientationDurationMs !== null,
          durationMs: orientationDurationMs,
        },
        firstAction: {
          recorded: firstActionDurationMs !== null,
          elapsedSinceSurfaceShownMs: firstActionDurationMs,
          correctness: firstActionCorrectness,
        },
        firstCorrectAction: {
          recorded: firstCorrectActionDurationMs !== null,
          elapsedSinceSurfaceShownMs: firstCorrectActionDurationMs,
        },
        taskCompletion: {
          completed: taskCompletionDurationMs !== null,
          elapsedSinceSurfaceShownMs: taskCompletionDurationMs,
        },
        incidents: {
          observationComplete: incidentObservationComplete,
          errorCount,
          reversalCount,
          backtrackCount,
        },
        sourceInspection: {
          observationComplete: sourceInspectionObservationComplete,
          active: sourceInspection.activeStartMs !== null,
          completedCount: sourceInspection.completedCount,
          totalDurationMs: sourceInspection.totalDurationMs,
          maximumDurationMs: sourceInspection.maximumDurationMs,
          lastDurationMs: sourceInspection.lastDurationMs,
        },
        contextResumption: {
          observationComplete: contextResumptionObservationComplete,
          active: contextResumption.activeStartMs !== null,
          completedCount: contextResumption.completedCount,
          totalDurationMs: contextResumption.totalDurationMs,
          maximumDurationMs: contextResumption.maximumDurationMs,
          lastDurationMs: contextResumption.lastDurationMs,
        },
        appWindowSwitches: {
          recorded: appWindowSwitchCountRecorded,
          count: appWindowSwitchCount,
        },
        movedControls: {
          observationComplete: movedControlsObservationComplete,
          recordedCount: movedControlCount,
          totalDistancePx: movedControlTotalDistancePx,
          maximumDistancePx: movedControlMaximumDistancePx,
        },
        delayedDecisionRationaleRecall: {
          recorded: delayedRationaleRecallOutcome !== null,
          outcome: delayedRationaleRecallOutcome,
          elapsedDelayMs: delayedRationaleRecallElapsedMs,
        },
        confidenceCorrectness: {
          recorded: decisionConfidence !== null,
          confidence: decisionConfidence,
          correctness: decisionCorrectness,
          absoluteError: decisionAbsoluteError,
          brierScore: decisionBrierScore,
        },
        selfReportedMentalEffort: {
          recorded: mentalEffortRating !== null,
          rating: mentalEffortRating,
          scaleMinimum: 1,
          scaleMaximum: 9,
        },
      };
    },
  };
}
