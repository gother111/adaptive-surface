import {
  COGNITIVE_GRAMMARS,
  WORKFLOW_OBJECT_TYPES,
} from "../surface-compiler/contracts";
import { WORKFLOW_ATLAS_OBJECT_TYPES } from "../surface-compiler/atlas-catalog";
import {
  COGNITIVE_METRICS_VERSION,
  type CognitiveMetricsRecorder,
  type CognitiveStudyCompletenessResultV3,
  type CognitiveStudyCompletenessStatusV3,
  type CognitiveStudyController,
  type CognitiveStudyMarkerV3,
  type CognitiveStudyOpenIntervalV3,
  type CognitiveStudyRequiredMarkerV3,
  type CognitiveStudyTerminationReasonV3,
  type CognitiveStudyTrialDescriptorV3,
  type CognitiveStudyTrialSummaryV3,
  type CognitiveSurfaceMetricsSummaryV3,
  type MonotonicClock,
} from "./contracts";
import { createCognitiveMetricsRecorder } from "./recorder";

const MARKER_KEYS = {
  surface_shown: ["type"],
  orientation_complete: ["type"],
  first_action: ["type", "correctness"],
  first_action_correctness: ["type", "correctness"],
  correct_action: ["type"],
  task_complete: ["type"],
  error: ["type", "count"],
  reversal: ["type", "count"],
  backtrack: ["type", "count"],
  incident_observation_complete: ["type"],
  source_inspection_started: ["type"],
  source_inspection_ended: ["type"],
  source_inspection_observation_complete: ["type"],
  context_resumption_started: ["type"],
  context_resumption_ended: ["type"],
  context_resumption_observation_complete: ["type"],
  app_window_switches: ["type", "count"],
  moved_control_distance: ["type", "distancePx"],
  moved_controls_observation_complete: ["type"],
  delayed_rationale_recall: ["type", "outcome", "elapsedDelayMs"],
  confidence_correctness: ["type", "confidence", "correctness"],
  mental_effort_report: ["type", "rating"],
} as const satisfies Record<CognitiveStudyMarkerV3["type"], readonly string[]>;

const TRIAL_DESCRIPTOR_KEYS = [
  "condition",
  "atlasObjectType",
  "workflowObjectType",
  "cognitiveGrammar",
  "familiarity",
  "interruption",
  "viewportClass",
  "direction",
  "reducedMotion",
  "assistiveTechnology",
  "pressure",
  "order",
] as const;

const ASSISTIVE_TECHNOLOGY_KEYS = [
  "screenReader",
  "keyboardOnly",
  "magnification",
  "forcedColors",
] as const;

const STUDY_CONDITIONS = [
  "adaptive_surface",
  "ordinary_multi_application",
] as const;
const STUDY_FAMILIARITY = ["novel", "occasional", "familiar"] as const;
const STUDY_INTERRUPTION = ["new", "continuation", "resumption"] as const;
const STUDY_VIEWPORT_CLASSES = ["compact", "standard", "wide"] as const;
const STUDY_DIRECTIONS = ["ltr", "rtl"] as const;
const STUDY_PRESSURE = ["low", "high"] as const;
const STUDY_TERMINATIONS = [
  "completed",
  "aborted",
  "timed_out",
  "invalidated",
] as const;

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
}

function assertClosedObject(
  value: unknown,
  allowedKeys: readonly string[],
  label: string,
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be a closed object.`);
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object.`);
  }

  const ownKeys = Reflect.ownKeys(value);
  const unsupportedKeys = ownKeys.filter((key) => (
    typeof key !== "string" || !allowedKeys.includes(key)
  ));
  if (unsupportedKeys.length > 0) {
    throw new TypeError(`${label} cannot include arbitrary metadata.`);
  }

  const missingKeys = allowedKeys.filter((key) => !ownKeys.includes(key));
  if (missingKeys.length > 0) {
    throw new TypeError(`${label} is missing required fields.`);
  }

  const invalidDataKeys = allowedKeys.filter((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor === undefined || !descriptor.enumerable || !("value" in descriptor);
  });
  if (invalidDataKeys.length > 0) {
    throw new TypeError(`${label} must use enumerable data fields.`);
  }
}

function assertClosedMarker(marker: CognitiveStudyMarkerV3): void {
  if (!marker || typeof marker !== "object" || Array.isArray(marker)) {
    throw new TypeError("A cognitive study marker must be a closed marker object.");
  }

  const record = marker as unknown as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(record);
  if (!ownKeys.includes("type") || typeof record.type !== "string") {
    throw new TypeError("A cognitive study marker requires a supported type.");
  }

  const allowedKeys = MARKER_KEYS[record.type as CognitiveStudyMarkerV3["type"]];
  if (!allowedKeys) {
    throw new TypeError("Unsupported cognitive study marker type.");
  }

  const unsupportedKeys = ownKeys.filter((key) => (
    typeof key !== "string" || !(allowedKeys as readonly string[]).includes(key)
  ));
  if (unsupportedKeys.length > 0) {
    throw new TypeError("Cognitive study markers cannot include arbitrary metadata.");
  }
}

export function assertCognitiveStudyTrialDescriptorV3(
  descriptor: CognitiveStudyTrialDescriptorV3,
): void {
  assertClosedObject(descriptor, TRIAL_DESCRIPTOR_KEYS, "A cognitive study trial descriptor");

  if (!isOneOf(descriptor.condition, STUDY_CONDITIONS)) {
    throw new TypeError("Study condition must use the closed descriptor vocabulary.");
  }
  if (!isOneOf(descriptor.atlasObjectType, WORKFLOW_ATLAS_OBJECT_TYPES)) {
    throw new TypeError("Atlas object type must use the reviewed corpus vocabulary.");
  }
  if (!isOneOf(descriptor.workflowObjectType, WORKFLOW_OBJECT_TYPES)) {
    throw new TypeError("Workflow object type must use the compiler vocabulary.");
  }
  if (!isOneOf(descriptor.cognitiveGrammar, COGNITIVE_GRAMMARS)) {
    throw new TypeError("Cognitive grammar must use the compiler vocabulary.");
  }
  if (!isOneOf(descriptor.familiarity, STUDY_FAMILIARITY)) {
    throw new TypeError("Study familiarity must use the compiler vocabulary.");
  }
  if (!isOneOf(descriptor.interruption, STUDY_INTERRUPTION)) {
    throw new TypeError("Study interruption must use the compiler vocabulary.");
  }
  if (!isOneOf(descriptor.viewportClass, STUDY_VIEWPORT_CLASSES)) {
    throw new TypeError("Study viewport class must use the closed descriptor vocabulary.");
  }
  if (!isOneOf(descriptor.direction, STUDY_DIRECTIONS)) {
    throw new TypeError("Study direction must be ltr or rtl.");
  }
  if (typeof descriptor.reducedMotion !== "boolean") {
    throw new TypeError("Reduced-motion configuration must be boolean.");
  }
  if (!isOneOf(descriptor.pressure, STUDY_PRESSURE)) {
    throw new TypeError("Study pressure must use the closed descriptor vocabulary.");
  }
  if (!Number.isSafeInteger(descriptor.order) || descriptor.order <= 0) {
    throw new RangeError("Study order must be a positive safe integer.");
  }

  assertClosedObject(
    descriptor.assistiveTechnology,
    ASSISTIVE_TECHNOLOGY_KEYS,
    "Assistive-technology configuration",
  );
  for (const key of ASSISTIVE_TECHNOLOGY_KEYS) {
    if (typeof descriptor.assistiveTechnology[key] !== "boolean") {
      throw new TypeError("Assistive-technology configuration fields must be boolean.");
    }
  }
}

function assertTerminationReason(
  reason: CognitiveStudyTerminationReasonV3,
): void {
  if (!isOneOf(reason, STUDY_TERMINATIONS)) {
    throw new TypeError("Study termination must use the closed lifecycle vocabulary.");
  }
}

function copyTrialDescriptor(
  descriptor: CognitiveStudyTrialDescriptorV3,
): CognitiveStudyTrialDescriptorV3 {
  return {
    condition: descriptor.condition,
    atlasObjectType: descriptor.atlasObjectType,
    workflowObjectType: descriptor.workflowObjectType,
    cognitiveGrammar: descriptor.cognitiveGrammar,
    familiarity: descriptor.familiarity,
    interruption: descriptor.interruption,
    viewportClass: descriptor.viewportClass,
    direction: descriptor.direction,
    reducedMotion: descriptor.reducedMotion,
    assistiveTechnology: {
      screenReader: descriptor.assistiveTechnology.screenReader,
      keyboardOnly: descriptor.assistiveTechnology.keyboardOnly,
      magnification: descriptor.assistiveTechnology.magnification,
      forcedColors: descriptor.assistiveTechnology.forcedColors,
    },
    pressure: descriptor.pressure,
    order: descriptor.order,
  };
}

function applyMarker(
  recorder: CognitiveMetricsRecorder,
  marker: CognitiveStudyMarkerV3,
  descriptor: CognitiveStudyTrialDescriptorV3,
): boolean {
  switch (marker.type) {
    case "surface_shown":
      return recorder.markSurfaceShown();
    case "orientation_complete":
      return recorder.markOrientationComplete();
    case "first_action":
      return recorder.recordFirstAction(marker.correctness);
    case "first_action_correctness":
      return recorder.markFirstActionCorrectness(marker.correctness);
    case "correct_action":
      return recorder.recordCorrectAction();
    case "task_complete":
      return recorder.markTaskComplete();
    case "error":
      recorder.recordError(marker.count);
      return true;
    case "reversal":
      recorder.recordReversal(marker.count);
      return true;
    case "backtrack":
      recorder.recordBacktrack(marker.count);
      return true;
    case "incident_observation_complete":
      return recorder.markIncidentObservationComplete();
    case "source_inspection_started":
      return recorder.startSourceInspection();
    case "source_inspection_ended":
      return recorder.endSourceInspection() !== null;
    case "source_inspection_observation_complete":
      return recorder.markSourceInspectionObservationComplete();
    case "context_resumption_started":
      if (descriptor.interruption !== "resumption") return false;
      return recorder.startContextResumption();
    case "context_resumption_ended":
      if (descriptor.interruption !== "resumption") return false;
      return recorder.endContextResumption() !== null;
    case "context_resumption_observation_complete":
      return recorder.markContextResumptionObservationComplete();
    case "app_window_switches":
      return recorder.recordAppWindowSwitchCount(marker.count);
    case "moved_control_distance":
      recorder.recordMovedControlDistance(marker.distancePx);
      return true;
    case "moved_controls_observation_complete":
      return recorder.markMovedControlsObservationComplete();
    case "delayed_rationale_recall":
      return recorder.recordDelayedRationaleRecall(marker.outcome, marker.elapsedDelayMs);
    case "confidence_correctness":
      return recorder.recordConfidenceCorrectness(marker.confidence, marker.correctness);
    case "mental_effort_report":
      return recorder.recordSelfReportedMentalEffort(marker.rating);
  }
}

function readMissingMarkers(
  metrics: CognitiveSurfaceMetricsSummaryV3,
  descriptor: CognitiveStudyTrialDescriptorV3,
): CognitiveStudyRequiredMarkerV3[] {
  const missing: CognitiveStudyRequiredMarkerV3[] = [];
  if (!metrics.orientation.started) missing.push("surface_shown");
  if (!metrics.orientation.completed) missing.push("orientation_complete");
  if (!metrics.firstAction.recorded) missing.push("first_action");
  if (metrics.firstAction.correctness === "unmarked") {
    missing.push("first_action_correctness");
  }
  if (!metrics.firstCorrectAction.recorded) missing.push("correct_action");
  if (!metrics.taskCompletion.completed) missing.push("task_complete");
  if (!metrics.incidents.observationComplete) {
    missing.push("incident_observation_complete");
  }
  if (!metrics.sourceInspection.observationComplete) {
    missing.push("source_inspection_observation_complete");
  }
  if (!metrics.contextResumption.observationComplete) {
    missing.push("context_resumption_observation_complete");
  }
  if (
    descriptor.interruption === "resumption"
    && (
      metrics.contextResumption.completedCount === 0
      || metrics.contextResumption.totalDurationMs <= 0
    )
  ) {
    missing.push("context_resumption_measurement");
  }
  if (!metrics.appWindowSwitches.recorded) missing.push("app_window_switches");
  if (!metrics.movedControls.observationComplete) {
    missing.push("moved_controls_observation_complete");
  }
  if (!metrics.delayedDecisionRationaleRecall.recorded) {
    missing.push("delayed_rationale_recall");
  }
  if (!metrics.confidenceCorrectness.recorded) {
    missing.push("confidence_correctness");
  }
  if (!metrics.selfReportedMentalEffort.recorded) {
    missing.push("mental_effort_report");
  }
  return missing;
}

function readOpenIntervals(
  metrics: CognitiveSurfaceMetricsSummaryV3,
): CognitiveStudyOpenIntervalV3[] {
  const open: CognitiveStudyOpenIntervalV3[] = [];
  if (metrics.sourceInspection.active) open.push("source_inspection");
  if (metrics.contextResumption.active) open.push("context_resumption");
  return open;
}

function buildCompletenessResult(
  reason: CognitiveStudyTerminationReasonV3,
  descriptor: CognitiveStudyTrialDescriptorV3,
  metrics: CognitiveSurfaceMetricsSummaryV3,
): CognitiveStudyCompletenessResultV3 {
  const missingMarkers = readMissingMarkers(metrics, descriptor);
  const openIntervals = readOpenIntervals(metrics);
  let status: CognitiveStudyCompletenessStatusV3;

  if (reason !== "completed") {
    status = reason;
  } else if (openIntervals.length > 0) {
    status = "open_intervals";
  } else if (missingMarkers.length > 0) {
    status = "missing_markers";
  } else {
    status = "valid_completed";
  }

  return {
    status,
    termination: reason,
    valid: status === "valid_completed",
    missingMarkers,
    openIntervals,
  };
}

interface CognitiveStudyTrialState {
  descriptor: CognitiveStudyTrialDescriptorV3;
  recorder: CognitiveMetricsRecorder;
  termination: CognitiveStudyTerminationReasonV3 | null;
  completeness: CognitiveStudyCompletenessResultV3 | null;
}

/**
 * Creates a disabled controller. Enabling only opens the in-memory study
 * boundary; an explicit descriptor-bearing `startTrial()` is still required.
 */
export function createCognitiveStudyController(
  clock?: MonotonicClock,
): CognitiveStudyController {
  let enabled = false;
  let trial: CognitiveStudyTrialState | null = null;

  function createRecorder(): CognitiveMetricsRecorder {
    return clock
      ? createCognitiveMetricsRecorder(clock)
      : createCognitiveMetricsRecorder();
  }

  return {
    isEnabled(): boolean {
      return enabled;
    },

    isTrialActive(): boolean {
      return enabled && trial !== null && trial.termination === null;
    },

    enable(): boolean {
      if (enabled) return false;
      enabled = true;
      return true;
    },

    disable(): boolean {
      if (!enabled) return false;
      enabled = false;
      trial = null;
      return true;
    },

    startTrial(descriptor: CognitiveStudyTrialDescriptorV3): boolean {
      assertCognitiveStudyTrialDescriptorV3(descriptor);
      if (!enabled) return false;
      const copiedDescriptor = copyTrialDescriptor(descriptor);
      assertCognitiveStudyTrialDescriptorV3(copiedDescriptor);
      trial = {
        descriptor: copiedDescriptor,
        recorder: createRecorder(),
        termination: null,
        completeness: null,
      };
      return true;
    },

    terminateTrial(
      reason: CognitiveStudyTerminationReasonV3,
    ): CognitiveStudyCompletenessResultV3 | null {
      assertTerminationReason(reason);
      if (!enabled || !trial || trial.termination !== null) return null;
      const completeness = buildCompletenessResult(
        reason,
        trial.descriptor,
        trial.recorder.summarize(),
      );
      trial.termination = reason;
      trial.completeness = completeness;
      return {
        ...completeness,
        missingMarkers: [...completeness.missingMarkers],
        openIntervals: [...completeness.openIntervals],
      };
    },

    mark(marker: CognitiveStudyMarkerV3): boolean {
      assertClosedMarker(marker);
      if (!enabled || !trial || trial.termination !== null) return false;
      return applyMarker(trial.recorder, marker, trial.descriptor);
    },

    summarize(): CognitiveStudyTrialSummaryV3 | null {
      if (!enabled || !trial) return null;
      const completeness = trial.completeness === null
        ? null
        : {
            ...trial.completeness,
            missingMarkers: [...trial.completeness.missingMarkers],
            openIntervals: [...trial.completeness.openIntervals],
          };
      return {
        version: COGNITIVE_METRICS_VERSION,
        descriptor: copyTrialDescriptor(trial.descriptor),
        lifecycle: {
          state: trial.termination === null ? "active" : "terminated",
          termination: trial.termination,
        },
        metrics: trial.recorder.summarize(),
        completeness,
      };
    },
  };
}

/**
 * Narrow workspace seam used only when an active trial has been deliberately
 * injected. Compiler revisions may call it repeatedly; surface visibility is
 * idempotent and the active trial is never reset by a morph.
 */
export function markInjectedCognitiveStudySurface(
  controller: CognitiveStudyController | undefined,
): boolean {
  if (!controller?.isTrialActive()) return false;
  return controller.mark({ type: "surface_shown" });
}
