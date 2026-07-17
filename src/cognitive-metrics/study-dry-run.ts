import type {
  CognitiveStudyCompletenessResultV3,
  CognitiveStudyController,
  CognitiveStudyMarkerV3,
  CognitiveStudyTerminationReasonV3,
  MentalEffortRatingV3,
  MonotonicClock,
} from "./contracts";
import { createCognitiveStudyController } from "./study-controller";
import {
  auditCognitiveStudyProtocolV1,
  type CognitiveStudyProtocolAuditV1,
  type CognitiveStudyProtocolCellV1,
} from "./study-protocol";

export interface CognitiveStudyLifecycleDryRunV1 {
  readonly validCompleted: boolean;
  readonly missingMarkers: boolean;
  readonly openIntervals: boolean;
  readonly aborted: boolean;
  readonly timedOut: boolean;
  readonly invalidated: boolean;
  readonly invalidMarkerRejected: boolean;
}

export interface CognitiveStudyProtocolDryRunV1 {
  readonly complete: boolean;
  readonly protocol: CognitiveStudyProtocolAuditV1;
  readonly trialCount: number;
  readonly validTrialCount: number;
  readonly invalidTrialCount: number;
  readonly lifecycle: CognitiveStudyLifecycleDryRunV1;
}

interface SyntheticStudy {
  readonly study: CognitiveStudyController;
  readonly advance: (amountMs: number) => void;
}

function createSyntheticStudy(cell: CognitiveStudyProtocolCellV1): SyntheticStudy {
  let nowMs = 0;
  const clock: MonotonicClock = { now: () => nowMs };
  const study = createCognitiveStudyController(clock);
  study.enable();
  if (!study.startTrial(cell.descriptor)) {
    throw new Error("Synthetic cognitive-study trial could not start.");
  }
  return {
    study,
    advance: (amountMs: number) => {
      nowMs += amountMs;
    },
  };
}

function markRequiredSyntheticObservations(
  cell: CognitiveStudyProtocolCellV1,
  index: number,
  synthetic: SyntheticStudy,
): void {
  const { study, advance } = synthetic;
  const mark = (marker: CognitiveStudyMarkerV3) => {
    if (!study.mark(marker)) {
      throw new Error(`Synthetic cognitive-study marker was rejected: ${marker.type}`);
    }
  };

  mark({ type: "surface_shown" });
  if (cell.descriptor.interruption === "resumption") {
    mark({ type: "context_resumption_started" });
    advance(5);
    mark({ type: "context_resumption_ended" });
  }

  advance(10);
  mark({ type: "orientation_complete" });
  advance(10);
  if (index % 2 === 0) {
    mark({ type: "first_action" });
    mark({ type: "first_action_correctness", correctness: "correct" });
  } else {
    mark({ type: "first_action", correctness: "incorrect" });
    advance(10);
    mark({ type: "correct_action" });
  }

  if (index % 3 === 0) {
    mark({ type: "error" });
    mark({ type: "reversal" });
    mark({ type: "backtrack" });
  }

  if (index % 2 === 0) {
    advance(5);
    mark({ type: "source_inspection_started" });
    advance(5);
    mark({ type: "source_inspection_ended" });
  } else {
    mark({ type: "moved_control_distance", distancePx: index + 1 });
  }

  mark({
    type: "confidence_correctness",
    confidence: index % 2 === 0 ? 0.8 : 0.4,
    correctness: index % 2 === 0 ? "correct" : "incorrect",
  });
  advance(10);
  mark({ type: "task_complete" });

  mark({ type: "incident_observation_complete" });
  mark({ type: "source_inspection_observation_complete" });
  mark({ type: "context_resumption_observation_complete" });
  mark({ type: "app_window_switches", count: index % 3 });
  mark({ type: "moved_controls_observation_complete" });
  mark({
    type: "mental_effort_report",
    rating: ((index % 9) + 1) as MentalEffortRatingV3,
  });

  advance(60_000);
  mark({
    type: "delayed_rationale_recall",
    outcome: index % 2 === 0 ? "accurate" : "partially_accurate",
    elapsedDelayMs: 60_000,
  });
}

function exerciseSyntheticTrial(
  cell: CognitiveStudyProtocolCellV1,
  index: number,
): CognitiveStudyCompletenessResultV3 | null {
  const synthetic = createSyntheticStudy(cell);
  markRequiredSyntheticObservations(cell, index, synthetic);
  return synthetic.study.terminateTrial("completed");
}

function exerciseTerminalReason(
  cell: CognitiveStudyProtocolCellV1,
  reason: Exclude<CognitiveStudyTerminationReasonV3, "completed">,
): boolean {
  const { study } = createSyntheticStudy(cell);
  const result = study.terminateTrial(reason);
  return result?.status === reason && result.termination === reason && !result.valid;
}

function exerciseLifecycleOutcomes(
  cell: CognitiveStudyProtocolCellV1 | undefined,
): CognitiveStudyLifecycleDryRunV1 {
  if (!cell) {
    return {
      validCompleted: false,
      missingMarkers: false,
      openIntervals: false,
      aborted: false,
      timedOut: false,
      invalidated: false,
      invalidMarkerRejected: false,
    };
  }

  const completed = exerciseSyntheticTrial(cell, 0);

  const missing = createSyntheticStudy(cell);
  missing.study.mark({ type: "surface_shown" });
  const missingResult = missing.study.terminateTrial("completed");

  const open = createSyntheticStudy(cell);
  markRequiredSyntheticObservations(cell, 0, open);
  open.study.mark({ type: "source_inspection_started" });
  const openResult = open.study.terminateTrial("completed");

  const invalidMarker = createSyntheticStudy(cell);
  const invalidMarkerRejected = !invalidMarker.study.mark({ type: "orientation_complete" });

  return {
    validCompleted: completed?.status === "valid_completed" && completed.valid,
    missingMarkers: missingResult?.status === "missing_markers" && !missingResult.valid,
    openIntervals: openResult?.status === "open_intervals" && !openResult.valid,
    aborted: exerciseTerminalReason(cell, "aborted"),
    timedOut: exerciseTerminalReason(cell, "timed_out"),
    invalidated: exerciseTerminalReason(cell, "invalidated"),
    invalidMarkerRejected,
  };
}

/**
 * Exercises a valid, content-free marker path for every planned cell, then
 * separately verifies all terminal reasons plus missing-marker, open-interval,
 * and invalid-marker outcomes. It performs no live task, participant,
 * persistence, export, telemetry, or product measurement.
 */
export function runCognitiveStudyProtocolDryRunV1(
  cells: readonly CognitiveStudyProtocolCellV1[],
): CognitiveStudyProtocolDryRunV1 {
  const protocol = auditCognitiveStudyProtocolV1(cells);
  const results = cells.map(exerciseSyntheticTrial);
  const validTrialCount = results.filter((result) => result?.valid).length;
  const invalidTrialCount = results.length - validTrialCount;
  const lifecycle = exerciseLifecycleOutcomes(cells[0]);
  const lifecycleComplete = Object.values(lifecycle).every(Boolean);

  return {
    complete: protocol.complete && invalidTrialCount === 0 && lifecycleComplete,
    protocol,
    trialCount: results.length,
    validTrialCount,
    invalidTrialCount,
    lifecycle,
  };
}
