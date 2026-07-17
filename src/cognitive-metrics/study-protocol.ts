import {
  COGNITIVE_GRAMMARS,
  WORKFLOW_OBJECT_TYPES,
  type CognitiveGrammar,
  type WorkflowObjectType,
} from "../surface-compiler/contracts";
import {
  WORKFLOW_ATLAS_OBJECT_TYPES,
  type WorkflowAtlasObjectTypeNameV1,
} from "../surface-compiler/atlas-catalog";
import type {
  CognitiveStudyConditionV3,
  CognitiveStudyTrialDescriptorV3,
} from "./contracts";
import { assertCognitiveStudyTrialDescriptorV3 } from "./study-controller";
import {
  getReviewedCognitiveStudyScenarioV1,
  getReviewedCognitiveStudyScenariosV1,
} from "./scenario-roster";

export const COGNITIVE_STUDY_PROTOCOL_COHORTS = Object.freeze([
  "general",
  "older_adult",
  "low_vision",
  "attention_accessibility",
] as const);

export type CognitiveStudyProtocolCohortV1 =
  (typeof COGNITIVE_STUDY_PROTOCOL_COHORTS)[number];

export const COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES = Object.freeze([
  "none",
  "screen_reader",
  "keyboard_only",
  "magnification",
  "forced_colors",
] as const);

export type CognitiveStudyAssistiveTechnologyModeV1 =
  (typeof COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES)[number];

/**
 * A design-time protocol cell. `participantCoverageCohort` describes the
 * intended recruitment stratum; it is not a participant record or an inferred
 * personal attribute. Task content and participant identifiers are forbidden.
 */
export interface CognitiveStudyProtocolCellV1 {
  readonly scenarioWorkflowId: string;
  readonly descriptor: CognitiveStudyTrialDescriptorV3;
  readonly participantCoverageCohort: CognitiveStudyProtocolCohortV1;
}

export interface CognitiveStudyProtocolConditionCoverageV1 {
  readonly condition: CognitiveStudyConditionV3;
  readonly trialCount: number;
  readonly duplicateScenarioWorkflowIds: string[];
  readonly missingScenarioWorkflowIds: string[];
  readonly duplicateOrders: number[];
  readonly missingOrders: number[];
  readonly missingAtlasObjectTypes: WorkflowAtlasObjectTypeNameV1[];
  readonly missingWorkflowObjectTypes: WorkflowObjectType[];
  readonly missingCognitiveGrammars: CognitiveGrammar[];
  readonly missingFamiliarities: Array<"novel" | "familiar">;
  readonly missingInterruptions: Array<"new" | "resumption">;
  readonly missingViewportClasses: Array<"compact" | "wide">;
  readonly missingDirections: Array<"ltr" | "rtl">;
  readonly missingReducedMotionStates: boolean[];
  readonly missingAssistiveTechnologyModes: CognitiveStudyAssistiveTechnologyModeV1[];
  readonly missingPressureStates: Array<"low" | "high">;
  readonly missingParticipantCoverageCohorts: CognitiveStudyProtocolCohortV1[];
}

export interface CognitiveStudyProtocolAuditV1 {
  readonly complete: boolean;
  readonly cellCount: number;
  /** Order reversal alone cannot establish a between-subject or crossover design. */
  readonly counterbalancing: "not_assessable";
  readonly mismatchedScenarioWorkflowIds: string[];
  readonly conditionCoverage: CognitiveStudyProtocolConditionCoverageV1[];
}

const CONDITIONS = [
  "adaptive_surface",
  "ordinary_multi_application",
] as const satisfies readonly CognitiveStudyConditionV3[];
const REQUIRED_FAMILIARITIES = ["novel", "familiar"] as const;
const REQUIRED_INTERRUPTION_STATES = ["new", "resumption"] as const;
const REQUIRED_VIEWPORT_CLASSES = ["compact", "wide"] as const;
const REQUIRED_DIRECTIONS = ["ltr", "rtl"] as const;
const REQUIRED_REDUCED_MOTION_STATES = [false, true] as const;
const REQUIRED_PRESSURE_STATES = ["low", "high"] as const;
const PROTOCOL_CELL_KEYS = [
  "scenarioWorkflowId",
  "descriptor",
  "participantCoverageCohort",
] as const;

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
}

function assertProtocolCell(cell: CognitiveStudyProtocolCellV1): void {
  if (!cell || typeof cell !== "object" || Array.isArray(cell)) {
    throw new TypeError("A cognitive study protocol cell must be a closed object.");
  }
  if (Object.getPrototypeOf(cell) !== Object.prototype) {
    throw new TypeError("A cognitive study protocol cell must be a plain object.");
  }

  const ownKeys = Reflect.ownKeys(cell);
  if (
    ownKeys.some((key) => typeof key !== "string" || !PROTOCOL_CELL_KEYS.includes(
      key as (typeof PROTOCOL_CELL_KEYS)[number],
    ))
  ) {
    throw new TypeError("Cognitive study protocol cells cannot include arbitrary metadata.");
  }
  if (PROTOCOL_CELL_KEYS.some((key) => !ownKeys.includes(key))) {
    throw new TypeError("A cognitive study protocol cell is missing required fields.");
  }
  if (PROTOCOL_CELL_KEYS.some((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(cell, key);
    return descriptor === undefined || !descriptor.enumerable || !("value" in descriptor);
  })) {
    throw new TypeError("A cognitive study protocol cell must use enumerable data fields.");
  }

  assertCognitiveStudyTrialDescriptorV3(cell.descriptor);
  if (!isOneOf(cell.participantCoverageCohort, COGNITIVE_STUDY_PROTOCOL_COHORTS)) {
    throw new TypeError("Participant coverage cohort must use the closed protocol vocabulary.");
  }

  const scenario = typeof cell.scenarioWorkflowId === "string"
    ? getReviewedCognitiveStudyScenarioV1(cell.scenarioWorkflowId)
    : null;
  if (!scenario) {
    throw new TypeError("Protocol scenario workflow ID must use the reviewed roster.");
  }
  if (
    cell.descriptor.atlasObjectType !== scenario.atlasObjectType
    || cell.descriptor.workflowObjectType !== scenario.workflowObjectType
    || cell.descriptor.cognitiveGrammar !== scenario.cognitiveGrammar
  ) {
    throw new TypeError("Protocol descriptor routing must match the reviewed scenario roster.");
  }
}

function assertDenseProtocolCells(
  cells: readonly CognitiveStudyProtocolCellV1[],
): void {
  if (!Array.isArray(cells) || Object.getPrototypeOf(cells) !== Array.prototype) {
    throw new TypeError("Cognitive study protocol cells must be a plain array.");
  }
  const allowedKeys = new Set<string>(["length"]);
  for (let index = 0; index < cells.length; index += 1) {
    const key = String(index);
    allowedKeys.add(key);
    const descriptor = Object.getOwnPropertyDescriptor(cells, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError("Cognitive study protocol cells must not be sparse or accessor-backed.");
    }
  }
  if (Reflect.ownKeys(cells).some(
    (key) => typeof key !== "string" || !allowedKeys.has(key),
  )) {
    throw new TypeError("Cognitive study protocol cells cannot include arbitrary metadata.");
  }
}

function missingValues<T>(
  required: readonly T[],
  covered: (value: T) => boolean,
): T[] {
  return required.filter((value) => !covered(value));
}

function coversAssistiveTechnologyMode(
  cell: CognitiveStudyProtocolCellV1,
  mode: CognitiveStudyAssistiveTechnologyModeV1,
): boolean {
  const assistiveTechnology = cell.descriptor.assistiveTechnology;
  switch (mode) {
    case "none":
      return Object.values(assistiveTechnology).every((enabled) => !enabled);
    case "screen_reader":
      return assistiveTechnology.screenReader
        && !assistiveTechnology.keyboardOnly
        && !assistiveTechnology.magnification
        && !assistiveTechnology.forcedColors;
    case "keyboard_only":
      return !assistiveTechnology.screenReader
        && assistiveTechnology.keyboardOnly
        && !assistiveTechnology.magnification
        && !assistiveTechnology.forcedColors;
    case "magnification":
      return !assistiveTechnology.screenReader
        && !assistiveTechnology.keyboardOnly
        && assistiveTechnology.magnification
        && !assistiveTechnology.forcedColors;
    case "forced_colors":
      return !assistiveTechnology.screenReader
        && !assistiveTechnology.keyboardOnly
        && !assistiveTechnology.magnification
        && assistiveTechnology.forcedColors;
  }
}

function conditionCoverage(
  condition: CognitiveStudyConditionV3,
  cells: readonly CognitiveStudyProtocolCellV1[],
): CognitiveStudyProtocolConditionCoverageV1 {
  const conditionCells = cells.filter((cell) => cell.descriptor.condition === condition);
  const expectedScenarioWorkflowIds = getReviewedCognitiveStudyScenariosV1().map(
    (scenario) => scenario.scenarioWorkflowId,
  );
  const scenarioCounts = new Map<string, number>();
  for (const cell of conditionCells) {
    scenarioCounts.set(
      cell.scenarioWorkflowId,
      (scenarioCounts.get(cell.scenarioWorkflowId) ?? 0) + 1,
    );
  }
  const orders = conditionCells.map((cell) => cell.descriptor.order);
  const orderSet = new Set<number>();
  const duplicateOrderSet = new Set<number>();
  for (const order of orders) {
    if (order > conditionCells.length) {
      throw new RangeError(
        `Study order ${order} exceeds the ${conditionCells.length} trials in ${condition}.`,
      );
    }
    if (orderSet.has(order)) duplicateOrderSet.add(order);
    orderSet.add(order);
  }
  const duplicateOrders = [...duplicateOrderSet].sort((left, right) => left - right);
  const missingOrders: number[] = [];
  for (let order = 1; order <= conditionCells.length; order += 1) {
    if (!orderSet.has(order)) missingOrders.push(order);
  }
  const hasDescriptorValue = <Key extends keyof CognitiveStudyTrialDescriptorV3>(
    key: Key,
    value: CognitiveStudyTrialDescriptorV3[Key],
  ) => conditionCells.some((cell) => cell.descriptor[key] === value);

  return {
    condition,
    trialCount: conditionCells.length,
    duplicateScenarioWorkflowIds: expectedScenarioWorkflowIds.filter(
      (scenarioWorkflowId) => (scenarioCounts.get(scenarioWorkflowId) ?? 0) > 1,
    ),
    missingScenarioWorkflowIds: expectedScenarioWorkflowIds.filter(
      (scenarioWorkflowId) => !scenarioCounts.has(scenarioWorkflowId),
    ),
    duplicateOrders,
    missingOrders,
    missingAtlasObjectTypes: missingValues(
      WORKFLOW_ATLAS_OBJECT_TYPES,
      (value) => hasDescriptorValue("atlasObjectType", value),
    ),
    missingWorkflowObjectTypes: missingValues(
      WORKFLOW_OBJECT_TYPES,
      (value) => hasDescriptorValue("workflowObjectType", value),
    ),
    missingCognitiveGrammars: missingValues(
      COGNITIVE_GRAMMARS,
      (value) => hasDescriptorValue("cognitiveGrammar", value),
    ),
    missingFamiliarities: missingValues(
      REQUIRED_FAMILIARITIES,
      (value) => hasDescriptorValue("familiarity", value),
    ),
    missingInterruptions: missingValues(
      REQUIRED_INTERRUPTION_STATES,
      (value) => hasDescriptorValue("interruption", value),
    ),
    missingViewportClasses: missingValues(
      REQUIRED_VIEWPORT_CLASSES,
      (value) => hasDescriptorValue("viewportClass", value),
    ),
    missingDirections: missingValues(
      REQUIRED_DIRECTIONS,
      (value) => hasDescriptorValue("direction", value),
    ),
    missingReducedMotionStates: missingValues(
      REQUIRED_REDUCED_MOTION_STATES,
      (value) => hasDescriptorValue("reducedMotion", value),
    ),
    missingAssistiveTechnologyModes: missingValues(
      COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES,
      (mode) => conditionCells.some((cell) => coversAssistiveTechnologyMode(cell, mode)),
    ),
    missingPressureStates: missingValues(
      REQUIRED_PRESSURE_STATES,
      (value) => hasDescriptorValue("pressure", value),
    ),
    missingParticipantCoverageCohorts: missingValues(
      COGNITIVE_STUDY_PROTOCOL_COHORTS,
      (cohort) => conditionCells.some(
        (cell) => cell.participantCoverageCohort === cohort,
      ),
    ),
  };
}

function isConditionComplete(coverage: CognitiveStudyProtocolConditionCoverageV1): boolean {
  return coverage.trialCount > 0 && Object.values(coverage).every((value) => (
    !Array.isArray(value) || value.length === 0
  ));
}

function hasMatchedExperimentalDescriptor(
  left: CognitiveStudyProtocolCellV1,
  right: CognitiveStudyProtocolCellV1,
): boolean {
  const leftAssistiveTechnology = left.descriptor.assistiveTechnology;
  const rightAssistiveTechnology = right.descriptor.assistiveTechnology;
  return left.descriptor.atlasObjectType === right.descriptor.atlasObjectType
    && left.descriptor.workflowObjectType === right.descriptor.workflowObjectType
    && left.descriptor.cognitiveGrammar === right.descriptor.cognitiveGrammar
    && left.descriptor.familiarity === right.descriptor.familiarity
    && left.descriptor.interruption === right.descriptor.interruption
    && left.descriptor.viewportClass === right.descriptor.viewportClass
    && left.descriptor.direction === right.descriptor.direction
    && left.descriptor.reducedMotion === right.descriptor.reducedMotion
    && leftAssistiveTechnology.screenReader === rightAssistiveTechnology.screenReader
    && leftAssistiveTechnology.keyboardOnly === rightAssistiveTechnology.keyboardOnly
    && leftAssistiveTechnology.magnification === rightAssistiveTechnology.magnification
    && leftAssistiveTechnology.forcedColors === rightAssistiveTechnology.forcedColors
    && left.descriptor.pressure === right.descriptor.pressure
    && left.participantCoverageCohort === right.participantCoverageCohort;
}

function mismatchedScenarioWorkflowIds(
  cells: readonly CognitiveStudyProtocolCellV1[],
): string[] {
  return getReviewedCognitiveStudyScenariosV1()
    .map((scenario) => scenario.scenarioWorkflowId)
    .filter((scenarioWorkflowId) => {
      const matchingCells = cells.filter(
        (cell) => cell.scenarioWorkflowId === scenarioWorkflowId,
      );
      if (matchingCells.length !== CONDITIONS.length) return false;
      const adaptive = matchingCells.find(
        (cell) => cell.descriptor.condition === "adaptive_surface",
      );
      const ordinary = matchingCells.find(
        (cell) => cell.descriptor.condition === "ordinary_multi_application",
      );
      return Boolean(adaptive && ordinary && !hasMatchedExperimentalDescriptor(adaptive, ordinary));
    });
}

/**
 * Audits a content-free planned protocol. Coverage is required independently
 * for both product conditions so a stratum cannot be represented only on one
 * side of the comparison. This function stores nothing and performs no study,
 * recruitment, consent, export, or telemetry work.
 */
export function auditCognitiveStudyProtocolV1(
  cells: readonly CognitiveStudyProtocolCellV1[],
): CognitiveStudyProtocolAuditV1 {
  assertDenseProtocolCells(cells);
  for (let index = 0; index < cells.length; index += 1) {
    assertProtocolCell(cells[index]!);
  }

  const conditionCoverageResults = CONDITIONS.map((condition) => (
    conditionCoverage(condition, cells)
  ));
  const mismatchedScenarios = mismatchedScenarioWorkflowIds(cells);
  return {
    complete: conditionCoverageResults.every(isConditionComplete)
      && mismatchedScenarios.length === 0,
    cellCount: cells.length,
    counterbalancing: "not_assessable",
    mismatchedScenarioWorkflowIds: mismatchedScenarios,
    conditionCoverage: conditionCoverageResults,
  };
}

function assistiveTechnology(
  mode: CognitiveStudyAssistiveTechnologyModeV1,
) {
  return {
    screenReader: mode === "screen_reader",
    keyboardOnly: mode === "keyboard_only",
    magnification: mode === "magnification",
    forcedColors: mode === "forced_colors",
  };
}

/**
 * Produces matched, content-free structural cells for both conditions. The
 * reversed ordinary-condition order is deterministic coverage scaffolding;
 * without arms and periods it is not evidence of counterbalancing.
 */
export function createReviewedCognitiveStudyProtocolCellsV1(): CognitiveStudyProtocolCellV1[] {
  const scenarios = getReviewedCognitiveStudyScenariosV1();
  const cells = CONDITIONS.flatMap((condition) => scenarios.map(
    (scenario, index): CognitiveStudyProtocolCellV1 => ({
      scenarioWorkflowId: scenario.scenarioWorkflowId,
      descriptor: {
        condition,
        atlasObjectType: scenario.atlasObjectType,
        workflowObjectType: scenario.workflowObjectType,
        cognitiveGrammar: scenario.cognitiveGrammar,
        familiarity: index % 2 === 0 ? "novel" : "familiar",
        interruption: index % 2 === 0 ? "new" : "resumption",
        viewportClass: index % 2 === 0 ? "compact" : "wide",
        direction: index % 2 === 0 ? "ltr" : "rtl",
        reducedMotion: index % 2 === 1,
        assistiveTechnology: assistiveTechnology(
          COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES[
            index % COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES.length
          ]!,
        ),
        pressure: index % 2 === 0 ? "low" : "high",
        order: condition === "adaptive_surface" ? index + 1 : scenarios.length - index,
      },
      participantCoverageCohort: COGNITIVE_STUDY_PROTOCOL_COHORTS[
        index % COGNITIVE_STUDY_PROTOCOL_COHORTS.length
      ]!,
    }),
  ));

  const audit = auditCognitiveStudyProtocolV1(cells);
  if (!audit.complete) {
    throw new Error("The reviewed cognitive study protocol cells are incomplete.");
  }
  return cells;
}
