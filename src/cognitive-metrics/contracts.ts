import type {
  CognitiveGrammar,
  SurfaceCompilerInputV1,
  WorkflowObjectType,
} from "../surface-compiler/contracts";
import type { WorkflowAtlasObjectTypeNameV1 } from "../surface-compiler/atlas-catalog";

export const COGNITIVE_METRICS_VERSION = 3 as const;

export type CognitiveMetricsVersion = typeof COGNITIVE_METRICS_VERSION;

export type FirstActionCorrectnessV3 = "correct" | "incorrect" | "unmarked";
export type MarkedFirstActionCorrectnessV3 = Exclude<FirstActionCorrectnessV3, "unmarked">;
export type DecisionCorrectnessV3 = "correct" | "incorrect";
export type DelayedRationaleRecallOutcomeV3 =
  | "accurate"
  | "partially_accurate"
  | "inaccurate"
  | "not_recalled";
export type MentalEffortRatingV3 = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/**
 * A clock whose readings are finite, non-negative, monotonically increasing
 * milliseconds. Readings are retained only while a measurement is active and
 * are never exposed by the summary contract.
 */
export interface MonotonicClock {
  now(): number;
}

export interface CognitiveSurfaceMetricsSummaryV3 {
  version: CognitiveMetricsVersion;
  orientation: {
    started: boolean;
    completed: boolean;
    durationMs: number | null;
  };
  firstAction: {
    recorded: boolean;
    elapsedSinceSurfaceShownMs: number | null;
    correctness: FirstActionCorrectnessV3;
  };
  firstCorrectAction: {
    recorded: boolean;
    elapsedSinceSurfaceShownMs: number | null;
  };
  taskCompletion: {
    completed: boolean;
    elapsedSinceSurfaceShownMs: number | null;
  };
  incidents: {
    /** Explicitly distinguishes observed zeros from an unfinished observation. */
    observationComplete: boolean;
    errorCount: number;
    reversalCount: number;
    backtrackCount: number;
  };
  sourceInspection: {
    observationComplete: boolean;
    active: boolean;
    completedCount: number;
    totalDurationMs: number;
    maximumDurationMs: number;
    lastDurationMs: number | null;
  };
  contextResumption: {
    observationComplete: boolean;
    active: boolean;
    completedCount: number;
    totalDurationMs: number;
    maximumDurationMs: number;
    lastDurationMs: number | null;
  };
  appWindowSwitches: {
    /** Distinguishes an observed zero from a marker that was never supplied. */
    recorded: boolean;
    count: number;
  };
  movedControls: {
    /** Explicitly distinguishes no moved controls from an unfinished audit. */
    observationComplete: boolean;
    recordedCount: number;
    totalDistancePx: number;
    maximumDistancePx: number;
  };
  delayedDecisionRationaleRecall: {
    recorded: boolean;
    outcome: DelayedRationaleRecallOutcomeV3 | null;
    /** Caller-supplied relative delay. This is never a wall-clock timestamp. */
    elapsedDelayMs: number | null;
  };
  confidenceCorrectness: {
    recorded: boolean;
    confidence: number | null;
    correctness: DecisionCorrectnessV3 | null;
    /** Distance between confidence and the binary observed outcome. */
    absoluteError: number | null;
    /** Single-observation Brier score for later controlled-study aggregation. */
    brierScore: number | null;
  };
  selfReportedMentalEffort: {
    recorded: boolean;
    /** Closed ordinal scale: 1 is very low effort and 9 is very high effort. */
    rating: MentalEffortRatingV3 | null;
    scaleMinimum: 1;
    scaleMaximum: 9;
  };
}

export interface CognitiveMetricsRecorder {
  /** Marks both surface visibility and the beginning of orientation. */
  markSurfaceShown(): boolean;
  markOrientationComplete(): boolean;
  recordFirstAction(correctness?: FirstActionCorrectnessV3): boolean;
  markFirstActionCorrectness(correctness: MarkedFirstActionCorrectnessV3): boolean;
  recordCorrectAction(): boolean;
  markTaskComplete(): boolean;
  recordError(count?: number): void;
  recordReversal(count?: number): void;
  recordBacktrack(count?: number): void;
  markIncidentObservationComplete(): boolean;
  startSourceInspection(): boolean;
  endSourceInspection(): number | null;
  markSourceInspectionObservationComplete(): boolean;
  startContextResumption(): boolean;
  endContextResumption(): number | null;
  markContextResumptionObservationComplete(): boolean;
  /** Records one explicit final count; zero is a valid observation. */
  recordAppWindowSwitchCount(count: number): boolean;
  /** Receives a caller-derived visual distance and retains no control identity. */
  recordMovedControlDistance(distancePx: number): void;
  markMovedControlsObservationComplete(): boolean;
  /** Records one rubric-scored delayed recall result without rationale content. */
  recordDelayedRationaleRecall(
    outcome: DelayedRationaleRecallOutcomeV3,
    elapsedDelayMs: number,
  ): boolean;
  /** Records one confidence/outcome pair without a decision or participant identifier. */
  recordConfidenceCorrectness(
    confidence: number,
    correctness: DecisionCorrectnessV3,
  ): boolean;
  /** Records one explicit 1-9 effort rating without free-form feedback. */
  recordSelfReportedMentalEffort(rating: MentalEffortRatingV3): boolean;
  summarize(): CognitiveSurfaceMetricsSummaryV3;
}

/**
 * Closed, content-free marker vocabulary for an explicitly enabled study
 * trial. Callers can provide counts, correctness, or a visual distance, but
 * cannot attach identifiers, text, timestamps, paths, or arbitrary metadata.
 */
export type CognitiveStudyMarkerV3 =
  | { type: "surface_shown" }
  | { type: "orientation_complete" }
  | { type: "first_action"; correctness?: FirstActionCorrectnessV3 }
  | { type: "first_action_correctness"; correctness: MarkedFirstActionCorrectnessV3 }
  | { type: "correct_action" }
  | { type: "task_complete" }
  | { type: "error"; count?: number }
  | { type: "reversal"; count?: number }
  | { type: "backtrack"; count?: number }
  | { type: "incident_observation_complete" }
  | { type: "source_inspection_started" }
  | { type: "source_inspection_ended" }
  | { type: "source_inspection_observation_complete" }
  | { type: "context_resumption_started" }
  | { type: "context_resumption_ended" }
  | { type: "context_resumption_observation_complete" }
  | { type: "app_window_switches"; count: number }
  | { type: "moved_control_distance"; distancePx: number }
  | { type: "moved_controls_observation_complete" }
  | {
      type: "delayed_rationale_recall";
      outcome: DelayedRationaleRecallOutcomeV3;
      elapsedDelayMs: number;
    }
  | {
      type: "confidence_correctness";
      confidence: number;
      correctness: DecisionCorrectnessV3;
    }
  | { type: "mental_effort_report"; rating: MentalEffortRatingV3 };

export type CognitiveStudyConditionV3 =
  | "adaptive_surface"
  | "ordinary_multi_application";
export type CognitiveStudyFamiliarityV3 = SurfaceCompilerInputV1["familiarity"];
export type CognitiveStudyInterruptionV3 = SurfaceCompilerInputV1["interruption"];
export type CognitiveStudyViewportClassV3 = "compact" | "standard" | "wide";
export type CognitiveStudyDirectionV3 = "ltr" | "rtl";
export type CognitiveStudyPressureV3 = "low" | "high";

export interface CognitiveStudyAssistiveTechnologyV3 {
  readonly screenReader: boolean;
  readonly keyboardOnly: boolean;
  readonly magnification: boolean;
  readonly forcedColors: boolean;
}

/**
 * The only context retained with a trial. Every field uses a closed vocabulary
 * or a bounded ordinal and carries no task content or participant identity.
 */
export interface CognitiveStudyTrialDescriptorV3 {
  readonly condition: CognitiveStudyConditionV3;
  /** Atlas-level validation stratum, separate from the compiler routing type. */
  readonly atlasObjectType: WorkflowAtlasObjectTypeNameV1;
  readonly workflowObjectType: WorkflowObjectType;
  readonly cognitiveGrammar: CognitiveGrammar;
  readonly familiarity: CognitiveStudyFamiliarityV3;
  readonly interruption: CognitiveStudyInterruptionV3;
  readonly viewportClass: CognitiveStudyViewportClassV3;
  readonly direction: CognitiveStudyDirectionV3;
  readonly reducedMotion: boolean;
  readonly assistiveTechnology: CognitiveStudyAssistiveTechnologyV3;
  /** Experimental pressure condition, not an inference about the participant. */
  readonly pressure: CognitiveStudyPressureV3;
  /** One-based trial order within the caller-governed study protocol. */
  readonly order: number;
}

export type CognitiveStudyTerminationReasonV3 =
  | "completed"
  | "aborted"
  | "timed_out"
  | "invalidated";

export type CognitiveStudyCompletenessStatusV3 =
  | "valid_completed"
  | "missing_markers"
  | "open_intervals"
  | "aborted"
  | "timed_out"
  | "invalidated";

export type CognitiveStudyRequiredMarkerV3 =
  | "surface_shown"
  | "orientation_complete"
  | "first_action"
  | "first_action_correctness"
  | "correct_action"
  | "task_complete"
  | "incident_observation_complete"
  | "source_inspection_observation_complete"
  | "context_resumption_observation_complete"
  | "context_resumption_measurement"
  | "app_window_switches"
  | "moved_controls_observation_complete"
  | "delayed_rationale_recall"
  | "confidence_correctness"
  | "mental_effort_report";

export type CognitiveStudyOpenIntervalV3 =
  | "source_inspection"
  | "context_resumption";

export interface CognitiveStudyCompletenessResultV3 {
  readonly status: CognitiveStudyCompletenessStatusV3;
  readonly termination: CognitiveStudyTerminationReasonV3;
  readonly valid: boolean;
  readonly missingMarkers: CognitiveStudyRequiredMarkerV3[];
  readonly openIntervals: CognitiveStudyOpenIntervalV3[];
}

export interface CognitiveStudyTrialSummaryV3 {
  readonly version: CognitiveMetricsVersion;
  readonly descriptor: CognitiveStudyTrialDescriptorV3;
  readonly lifecycle: {
    readonly state: "active" | "terminated";
    readonly termination: CognitiveStudyTerminationReasonV3 | null;
  };
  readonly metrics: CognitiveSurfaceMetricsSummaryV3;
  /** Null until the caller explicitly terminates the trial. */
  readonly completeness: CognitiveStudyCompletenessResultV3 | null;
}

/**
 * An in-memory study boundary. It starts disabled, retains at most one
 * aggregate trial, and discards that trial when disabled or explicitly
 * replaced by a new trial.
 */
export interface CognitiveStudyController {
  isEnabled(): boolean;
  isTrialActive(): boolean;
  enable(): boolean;
  disable(): boolean;
  startTrial(descriptor: CognitiveStudyTrialDescriptorV3): boolean;
  terminateTrial(
    reason: CognitiveStudyTerminationReasonV3,
  ): CognitiveStudyCompletenessResultV3 | null;
  mark(marker: CognitiveStudyMarkerV3): boolean;
  summarize(): CognitiveStudyTrialSummaryV3 | null;
}
