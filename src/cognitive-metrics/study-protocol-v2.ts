import type {
  CognitiveStudyConditionV3,
  CognitiveStudyDirectionV3,
  CognitiveStudyFamiliarityV3,
  CognitiveStudyPressureV3,
  CognitiveStudyTrialDescriptorV3,
  CognitiveStudyViewportClassV3,
} from "./contracts";
import { assertCognitiveStudyTrialDescriptorV3 } from "./study-controller";
import {
  COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES,
  COGNITIVE_STUDY_PROTOCOL_COHORTS,
  type CognitiveStudyProtocolCohortV1,
} from "./study-protocol";
import {
  getReviewedCognitiveStudyScenarioV1,
  getReviewedCognitiveStudyScenariosV1,
} from "./scenario-roster";

export const COGNITIVE_STUDY_PROTOCOL_VERSION_V2 = 2 as const;

export const COGNITIVE_STUDY_SEQUENCE_ARMS_V2 = Object.freeze([
  "adaptive_a_first",
  "adaptive_b_first",
  "ordinary_a_first",
  "ordinary_b_first",
] as const);

export type CognitiveStudySequenceArmV2 =
  (typeof COGNITIVE_STUDY_SEQUENCE_ARMS_V2)[number];

export const COGNITIVE_STUDY_PERIODS_V2 = Object.freeze([1, 2] as const);
export type CognitiveStudyPeriodV2 = (typeof COGNITIVE_STUDY_PERIODS_V2)[number];

export const COGNITIVE_STUDY_MATERIAL_VARIANTS_V2 = Object.freeze([
  "a",
  "b",
] as const);
export type CognitiveStudyMaterialVariantV2 =
  (typeof COGNITIVE_STUDY_MATERIAL_VARIANTS_V2)[number];

export const COGNITIVE_STUDY_PARTICIPANT_EXPERIENCES_V2 = Object.freeze([
  "novice",
  "expert",
] as const);
export type CognitiveStudyParticipantExperienceV2 =
  (typeof COGNITIVE_STUDY_PARTICIPANT_EXPERIENCES_V2)[number];

export const COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES_V2 = Object.freeze([
  ...COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES,
  "screen_reader_keyboard",
  "magnification_forced_colors",
] as const);
export type CognitiveStudyAssistiveTechnologyModeV2 =
  (typeof COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES_V2)[number];

export const COGNITIVE_STUDY_COMBINED_ASSISTIVE_TECHNOLOGY_MODES_V2 =
  Object.freeze([
    "screen_reader_keyboard",
    "magnification_forced_colors",
  ] as const);
export type CognitiveStudyCombinedAssistiveTechnologyModeV2 =
  (typeof COGNITIVE_STUDY_COMBINED_ASSISTIVE_TECHNOLOGY_MODES_V2)[number];

/**
 * A planned recruitment and presentation stratum. It is deliberately separate
 * from protocol cells and cannot carry participant identity or task content.
 * `cohort` is a recruitment-coverage category, not an inferred personal trait.
 */
export interface StudyAssignmentStratumV2 {
  readonly cohort: CognitiveStudyProtocolCohortV1;
  /** Participant experience, kept distinct from task-specific familiarity. */
  readonly participantExperience: CognitiveStudyParticipantExperienceV2;
  readonly familiarity: CognitiveStudyFamiliarityV3;
  readonly viewportClass: CognitiveStudyViewportClassV3;
  readonly direction: CognitiveStudyDirectionV3;
  readonly reducedMotion: boolean;
  readonly assistiveTechnologyMode: CognitiveStudyAssistiveTechnologyModeV2;
  readonly pressure: CognitiveStudyPressureV3;
}

/**
 * A content-free design cell. A/B are opaque material labels. They do not
 * establish that the underlying task variants have equivalent difficulty.
 */
export interface CognitiveStudyProtocolCellV2 {
  readonly schemaVersion: typeof COGNITIVE_STUDY_PROTOCOL_VERSION_V2;
  readonly arm: CognitiveStudySequenceArmV2;
  readonly period: CognitiveStudyPeriodV2;
  readonly materialVariant: CognitiveStudyMaterialVariantV2;
  readonly withinPeriodOrder: number;
  readonly scenarioWorkflowId: string;
  readonly descriptor: CognitiveStudyTrialDescriptorV3;
}

export interface CognitiveStudyProtocolPeriodAuditV2 {
  readonly period: CognitiveStudyPeriodV2;
  readonly trialCount: number;
  readonly duplicateScenarioWorkflowIds: string[];
  readonly missingScenarioWorkflowIds: string[];
  readonly duplicateWithinPeriodOrders: number[];
  readonly missingWithinPeriodOrders: number[];
}

export interface CognitiveStudyProtocolArmAuditV2 {
  readonly complete: boolean;
  readonly arm: CognitiveStudySequenceArmV2;
  readonly cellCount: number;
  readonly periodCoverage: CognitiveStudyProtocolPeriodAuditV2[];
  readonly scenarioFrequencyMismatches: string[];
  readonly conditionCoverageMismatches: string[];
  readonly materialVariantCoverageMismatches: string[];
  readonly duplicateDescriptorOrders: number[];
  readonly missingDescriptorOrders: number[];
  readonly mappingMismatchPeriods: CognitiveStudyPeriodV2[];
  readonly assignmentStratumMismatchCells: string[];
  readonly mismatchedNonConditionDescriptorScenarioWorkflowIds: string[];
}

export const COGNITIVE_STUDY_PROTOCOL_V2_UNPROVEN = Object.freeze([
  "task_variant_equivalence",
  "scenario_serial_order_balance",
  "non_condition_factor_orthogonality",
  "random_assignment",
  "human_review",
  "human_assistive_technology_acceptance",
  "research_governance",
  "participant_outcomes",
] as const);

export type CognitiveStudyProtocolUnprovenV2 =
  (typeof COGNITIVE_STUDY_PROTOCOL_V2_UNPROVEN)[number];

export interface CognitiveStudyProtocolAuditV2 {
  readonly complete: boolean;
  readonly schemaVersion: typeof COGNITIVE_STUDY_PROTOCOL_VERSION_V2;
  readonly cellCount: number;
  readonly conditionPeriodBalance: "complete" | "incomplete";
  readonly materialVariantPeriodBalance: "complete" | "incomplete";
  readonly scenarioSerialOrderBalance: "not_assessable";
  readonly nonConditionFactorPairwiseBalance: "not_assessable";
  readonly armCoverage: CognitiveStudyProtocolArmAuditV2[];
  readonly unproven: readonly CognitiveStudyProtocolUnprovenV2[];
}

export interface StudyAssignmentStrataAuditV2 {
  readonly complete: boolean;
  readonly stratumCount: number;
  readonly missingParticipantExperiences: CognitiveStudyParticipantExperienceV2[];
  readonly missingCombinedAssistiveTechnologyModes:
    CognitiveStudyCombinedAssistiveTechnologyModeV2[];
}

interface PeriodAssignmentV2 {
  readonly condition: CognitiveStudyConditionV3;
  readonly materialVariant: CognitiveStudyMaterialVariantV2;
}

const ARM_PERIOD_ASSIGNMENTS_V2 = Object.freeze({
  adaptive_a_first: Object.freeze([
    Object.freeze({ condition: "adaptive_surface", materialVariant: "a" }),
    Object.freeze({ condition: "ordinary_multi_application", materialVariant: "b" }),
  ]),
  adaptive_b_first: Object.freeze([
    Object.freeze({ condition: "adaptive_surface", materialVariant: "b" }),
    Object.freeze({ condition: "ordinary_multi_application", materialVariant: "a" }),
  ]),
  ordinary_a_first: Object.freeze([
    Object.freeze({ condition: "ordinary_multi_application", materialVariant: "a" }),
    Object.freeze({ condition: "adaptive_surface", materialVariant: "b" }),
  ]),
  ordinary_b_first: Object.freeze([
    Object.freeze({ condition: "ordinary_multi_application", materialVariant: "b" }),
    Object.freeze({ condition: "adaptive_surface", materialVariant: "a" }),
  ]),
} as const satisfies Readonly<
  Record<CognitiveStudySequenceArmV2, readonly [PeriodAssignmentV2, PeriodAssignmentV2]>
>);

const CELL_KEYS = [
  "schemaVersion",
  "arm",
  "period",
  "materialVariant",
  "withinPeriodOrder",
  "scenarioWorkflowId",
  "descriptor",
] as const;
const STRATUM_KEYS = [
  "cohort",
  "participantExperience",
  "familiarity",
  "viewportClass",
  "direction",
  "reducedMotion",
  "assistiveTechnologyMode",
  "pressure",
] as const;
const DESCRIPTOR_KEYS = [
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
const FAMILIARITIES = ["novel", "occasional", "familiar"] as const;
const VIEWPORT_CLASSES = ["compact", "standard", "wide"] as const;
const DIRECTIONS = ["ltr", "rtl"] as const;
const PRESSURE_STATES = ["low", "high"] as const;

function isOneOf<T>(value: unknown, options: readonly T[]): value is T {
  return options.some((option) => option === value);
}

function assertClosedPlainObject(
  value: unknown,
  allowedKeys: readonly string[],
  label: string,
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be a closed object.`);
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${label} must be a plain object.`);
  }

  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.some((key) => typeof key !== "string" || !allowedKeys.includes(key))) {
    throw new TypeError(`${label} cannot include arbitrary metadata.`);
  }
  if (allowedKeys.some((key) => !ownKeys.includes(key))) {
    throw new TypeError(`${label} is missing required fields.`);
  }
  if (allowedKeys.some((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor === undefined || !descriptor.enumerable || !("value" in descriptor);
  })) {
    throw new TypeError(`${label} must use enumerable data fields.`);
  }
}

function assertDensePlainArray(
  value: unknown,
  label: string,
): asserts value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must be a plain array.`);
  }

  const allowedKeys = new Set<string>(["length"]);
  for (let index = 0; index < value.length; index += 1) {
    const key = String(index);
    allowedKeys.add(key);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(`${label} must be dense and use enumerable data entries.`);
    }
  }
  if (Reflect.ownKeys(value).some(
    (key) => typeof key !== "string" || !allowedKeys.has(key),
  )) {
    throw new TypeError(`${label} cannot include arbitrary metadata.`);
  }
}

export function assertStudyAssignmentStratumV2(
  stratum: StudyAssignmentStratumV2,
): void {
  assertClosedPlainObject(stratum, STRATUM_KEYS, "A study assignment stratum");
  if (!isOneOf(stratum.cohort, COGNITIVE_STUDY_PROTOCOL_COHORTS)) {
    throw new TypeError("Study cohort must use the closed protocol vocabulary.");
  }
  if (
    !isOneOf(
      stratum.participantExperience,
      COGNITIVE_STUDY_PARTICIPANT_EXPERIENCES_V2,
    )
  ) {
    throw new TypeError("Participant experience must be novice or expert.");
  }
  if (!isOneOf(stratum.familiarity, FAMILIARITIES)) {
    throw new TypeError("Study familiarity must use the closed descriptor vocabulary.");
  }
  if (!isOneOf(stratum.viewportClass, VIEWPORT_CLASSES)) {
    throw new TypeError("Study viewport must use the closed descriptor vocabulary.");
  }
  if (!isOneOf(stratum.direction, DIRECTIONS)) {
    throw new TypeError("Study direction must be ltr or rtl.");
  }
  if (typeof stratum.reducedMotion !== "boolean") {
    throw new TypeError("Reduced-motion configuration must be boolean.");
  }
  if (
    !isOneOf(
      stratum.assistiveTechnologyMode,
      COGNITIVE_STUDY_ASSISTIVE_TECHNOLOGY_MODES_V2,
    )
  ) {
    throw new TypeError("Assistive-technology mode must use the closed protocol vocabulary.");
  }
  if (!isOneOf(stratum.pressure, PRESSURE_STATES)) {
    throw new TypeError("Study pressure must use the closed descriptor vocabulary.");
  }
}

/**
 * Audits planned stratum-label coverage only. It does not assign, recruit, or
 * infer participant experience and it does not establish factor orthogonality.
 */
export function auditStudyAssignmentStrataV2(
  strata: readonly StudyAssignmentStratumV2[],
): StudyAssignmentStrataAuditV2 {
  assertDensePlainArray(strata, "Study assignment strata");
  for (const stratum of strata) assertStudyAssignmentStratumV2(stratum);
  const missingParticipantExperiences =
    COGNITIVE_STUDY_PARTICIPANT_EXPERIENCES_V2.filter(
      (experience) => !strata.some(
        (stratum) => stratum.participantExperience === experience,
      ),
    );
  const missingCombinedAssistiveTechnologyModes =
    COGNITIVE_STUDY_COMBINED_ASSISTIVE_TECHNOLOGY_MODES_V2.filter(
      (mode) => !strata.some(
        (stratum) => stratum.assistiveTechnologyMode === mode,
      ),
    );
  return {
    complete: strata.length > 0
      && missingParticipantExperiences.length === 0
      && missingCombinedAssistiveTechnologyModes.length === 0,
    stratumCount: strata.length,
    missingParticipantExperiences,
    missingCombinedAssistiveTechnologyModes,
  };
}

function assertCell(cell: CognitiveStudyProtocolCellV2): void {
  assertClosedPlainObject(cell, CELL_KEYS, "A version-two cognitive study protocol cell");
  if (cell.schemaVersion !== COGNITIVE_STUDY_PROTOCOL_VERSION_V2) {
    throw new TypeError("Cognitive study protocol cell schema version is unsupported.");
  }
  if (!isOneOf(cell.arm, COGNITIVE_STUDY_SEQUENCE_ARMS_V2)) {
    throw new TypeError("Cognitive study protocol arm must use the closed vocabulary.");
  }
  if (!isOneOf(cell.period, COGNITIVE_STUDY_PERIODS_V2)) {
    throw new TypeError("Cognitive study period must be one or two.");
  }
  if (!isOneOf(cell.materialVariant, COGNITIVE_STUDY_MATERIAL_VARIANTS_V2)) {
    throw new TypeError("Cognitive study material variant must be a or b.");
  }
  if (!Number.isSafeInteger(cell.withinPeriodOrder) || cell.withinPeriodOrder <= 0) {
    throw new RangeError("Within-period order must be a positive safe integer.");
  }

  assertClosedPlainObject(
    cell.descriptor,
    DESCRIPTOR_KEYS,
    "A version-two cognitive study trial descriptor",
  );
  assertClosedPlainObject(
    cell.descriptor.assistiveTechnology,
    ASSISTIVE_TECHNOLOGY_KEYS,
    "A version-two assistive-technology configuration",
  );
  assertCognitiveStudyTrialDescriptorV3(cell.descriptor);

  const scenario = typeof cell.scenarioWorkflowId === "string"
    ? getReviewedCognitiveStudyScenarioV1(cell.scenarioWorkflowId)
    : null;
  if (!scenario) {
    throw new TypeError("Protocol scenario workflow ID must use the checked-in roster.");
  }
  if (
    cell.descriptor.atlasObjectType !== scenario.atlasObjectType
    || cell.descriptor.workflowObjectType !== scenario.workflowObjectType
    || cell.descriptor.cognitiveGrammar !== scenario.cognitiveGrammar
  ) {
    throw new TypeError("Protocol descriptor routing must match the checked-in scenario roster.");
  }
}

function duplicates<T>(values: readonly T[]): T[] {
  const seen = new Set<T>();
  const duplicateValues = new Set<T>();
  for (const value of values) {
    if (seen.has(value)) duplicateValues.add(value);
    seen.add(value);
  }
  return [...duplicateValues];
}

function missingOrders(actual: readonly number[], maximum: number): number[] {
  const covered = new Set(actual);
  const missing: number[] = [];
  for (let order = 1; order <= maximum; order += 1) {
    if (!covered.has(order)) missing.push(order);
  }
  return missing;
}

function assistiveTechnology(mode: CognitiveStudyAssistiveTechnologyModeV2) {
  return {
    screenReader: mode === "screen_reader" || mode === "screen_reader_keyboard",
    keyboardOnly: mode === "keyboard_only" || mode === "screen_reader_keyboard",
    magnification: mode === "magnification" || mode === "magnification_forced_colors",
    forcedColors: mode === "forced_colors" || mode === "magnification_forced_colors",
  };
}

function matchesAssignmentStratum(
  descriptor: CognitiveStudyTrialDescriptorV3,
  stratum: StudyAssignmentStratumV2,
): boolean {
  const expectedAssistiveTechnology = assistiveTechnology(
    stratum.assistiveTechnologyMode,
  );
  return descriptor.familiarity === stratum.familiarity
    && descriptor.interruption === "new"
    && descriptor.viewportClass === stratum.viewportClass
    && descriptor.direction === stratum.direction
    && descriptor.reducedMotion === stratum.reducedMotion
    && descriptor.pressure === stratum.pressure
    && descriptor.assistiveTechnology.screenReader
      === expectedAssistiveTechnology.screenReader
    && descriptor.assistiveTechnology.keyboardOnly
      === expectedAssistiveTechnology.keyboardOnly
    && descriptor.assistiveTechnology.magnification
      === expectedAssistiveTechnology.magnification
    && descriptor.assistiveTechnology.forcedColors
      === expectedAssistiveTechnology.forcedColors;
}

function matchedNonConditionDescriptor(
  left: CognitiveStudyTrialDescriptorV3,
  right: CognitiveStudyTrialDescriptorV3,
): boolean {
  return left.atlasObjectType === right.atlasObjectType
    && left.workflowObjectType === right.workflowObjectType
    && left.cognitiveGrammar === right.cognitiveGrammar
    && left.familiarity === right.familiarity
    && left.interruption === right.interruption
    && left.viewportClass === right.viewportClass
    && left.direction === right.direction
    && left.reducedMotion === right.reducedMotion
    && left.pressure === right.pressure
    && left.assistiveTechnology.screenReader === right.assistiveTechnology.screenReader
    && left.assistiveTechnology.keyboardOnly === right.assistiveTechnology.keyboardOnly
    && left.assistiveTechnology.magnification === right.assistiveTechnology.magnification
    && left.assistiveTechnology.forcedColors === right.assistiveTechnology.forcedColors;
}

function expectedAssignment(
  arm: CognitiveStudySequenceArmV2,
  period: CognitiveStudyPeriodV2,
): PeriodAssignmentV2 {
  return ARM_PERIOD_ASSIGNMENTS_V2[arm][period - 1];
}

function periodAudit(
  period: CognitiveStudyPeriodV2,
  armCells: readonly CognitiveStudyProtocolCellV2[],
  expectedScenarioWorkflowIds: readonly string[],
): CognitiveStudyProtocolPeriodAuditV2 {
  const cells = armCells.filter((cell) => cell.period === period);
  const scenarioIds = cells.map((cell) => cell.scenarioWorkflowId);
  const orders = cells.map((cell) => cell.withinPeriodOrder);
  return {
    period,
    trialCount: cells.length,
    duplicateScenarioWorkflowIds: duplicates(scenarioIds),
    missingScenarioWorkflowIds: expectedScenarioWorkflowIds.filter(
      (scenarioWorkflowId) => !scenarioIds.includes(scenarioWorkflowId),
    ),
    duplicateWithinPeriodOrders: duplicates(orders).sort((left, right) => left - right),
    missingWithinPeriodOrders: missingOrders(orders, expectedScenarioWorkflowIds.length),
  };
}

function cellKey(cell: CognitiveStudyProtocolCellV2): string {
  return `${cell.arm}:${cell.period}:${cell.scenarioWorkflowId}`;
}

function armAudit(
  arm: CognitiveStudySequenceArmV2,
  cells: readonly CognitiveStudyProtocolCellV2[],
  stratum: StudyAssignmentStratumV2,
): CognitiveStudyProtocolArmAuditV2 {
  const armCells = cells.filter((cell) => cell.arm === arm);
  const scenarios = getReviewedCognitiveStudyScenariosV1();
  const expectedScenarioWorkflowIds = scenarios.map(
    (scenario) => scenario.scenarioWorkflowId,
  );
  const periodCoverage = COGNITIVE_STUDY_PERIODS_V2.map((period) => (
    periodAudit(period, armCells, expectedScenarioWorkflowIds)
  ));
  const scenarioFrequencyMismatches = expectedScenarioWorkflowIds.filter(
    (scenarioWorkflowId) => armCells.filter(
      (cell) => cell.scenarioWorkflowId === scenarioWorkflowId,
    ).length !== 2,
  );
  const conditionCoverageMismatches = expectedScenarioWorkflowIds.filter(
    (scenarioWorkflowId) => {
      const scenarioCells = armCells.filter(
        (cell) => cell.scenarioWorkflowId === scenarioWorkflowId,
      );
      return scenarioCells.filter(
        (cell) => cell.descriptor.condition === "adaptive_surface",
      ).length !== 1 || scenarioCells.filter(
        (cell) => cell.descriptor.condition === "ordinary_multi_application",
      ).length !== 1;
    },
  );
  const materialVariantCoverageMismatches = expectedScenarioWorkflowIds.filter(
    (scenarioWorkflowId) => {
      const scenarioCells = armCells.filter(
        (cell) => cell.scenarioWorkflowId === scenarioWorkflowId,
      );
      return scenarioCells.filter((cell) => cell.materialVariant === "a").length !== 1
        || scenarioCells.filter((cell) => cell.materialVariant === "b").length !== 1;
    },
  );
  const descriptorOrders = armCells.map((cell) => cell.descriptor.order);
  const mappingMismatchPeriods = COGNITIVE_STUDY_PERIODS_V2.filter((period) => {
    const expected = expectedAssignment(arm, period);
    const periodCells = armCells.filter((cell) => cell.period === period);
    return periodCells.length !== expectedScenarioWorkflowIds.length
      || periodCells.some((cell) => (
        cell.descriptor.condition !== expected.condition
        || cell.materialVariant !== expected.materialVariant
      ));
  });
  const assignmentStratumMismatchCells = armCells.filter(
    (cell) => !matchesAssignmentStratum(cell.descriptor, stratum),
  ).map(cellKey);
  const mismatchedNonConditionDescriptorScenarioWorkflowIds =
    expectedScenarioWorkflowIds.filter((scenarioWorkflowId) => {
      const scenarioCells = armCells.filter(
        (cell) => cell.scenarioWorkflowId === scenarioWorkflowId,
      );
      return scenarioCells.length === 2
        && !matchedNonConditionDescriptor(
          scenarioCells[0]!.descriptor,
          scenarioCells[1]!.descriptor,
        );
    });
  const duplicateDescriptorOrders = duplicates(descriptorOrders)
    .sort((left, right) => left - right);
  const missingDescriptorOrders = missingOrders(
    descriptorOrders,
    expectedScenarioWorkflowIds.length * COGNITIVE_STUDY_PERIODS_V2.length,
  );

  const failures = [
    scenarioFrequencyMismatches,
    conditionCoverageMismatches,
    materialVariantCoverageMismatches,
    duplicateDescriptorOrders,
    missingDescriptorOrders,
    mappingMismatchPeriods,
    assignmentStratumMismatchCells,
    mismatchedNonConditionDescriptorScenarioWorkflowIds,
    ...periodCoverage.flatMap((coverage) => [
      coverage.duplicateScenarioWorkflowIds,
      coverage.missingScenarioWorkflowIds,
      coverage.duplicateWithinPeriodOrders,
      coverage.missingWithinPeriodOrders,
    ]),
  ];

  return {
    complete: armCells.length === expectedScenarioWorkflowIds.length * 2
      && periodCoverage.every(
        (coverage) => coverage.trialCount === expectedScenarioWorkflowIds.length,
      )
      && failures.every((failure) => failure.length === 0),
    arm,
    cellCount: armCells.length,
    periodCoverage,
    scenarioFrequencyMismatches,
    conditionCoverageMismatches,
    materialVariantCoverageMismatches,
    duplicateDescriptorOrders,
    missingDescriptorOrders,
    mappingMismatchPeriods,
    assignmentStratumMismatchCells,
    mismatchedNonConditionDescriptorScenarioWorkflowIds,
  };
}

function balancedByPeriod(
  cells: readonly CognitiveStudyProtocolCellV2[],
  select: (cell: CognitiveStudyProtocolCellV2) => string,
  values: readonly string[],
): boolean {
  const expectedPerValue = getReviewedCognitiveStudyScenariosV1().length
    * (COGNITIVE_STUDY_SEQUENCE_ARMS_V2.length / values.length);
  return COGNITIVE_STUDY_PERIODS_V2.every((period) => values.every(
    (value) => cells.filter(
      (cell) => cell.period === period && select(cell) === value,
    ).length === expectedPerValue,
  ));
}

/**
 * Audits a content-free four-arm, two-period design. It validates structural
 * balance only. It performs no assignment, study execution, collection,
 * persistence, export, governance, or human-review work.
 */
export function auditCognitiveStudyProtocolV2(
  cells: readonly CognitiveStudyProtocolCellV2[],
  stratum: StudyAssignmentStratumV2,
): CognitiveStudyProtocolAuditV2 {
  assertStudyAssignmentStratumV2(stratum);
  assertDensePlainArray(cells, "Version-two cognitive study protocol cells");
  for (const cell of cells) assertCell(cell);

  const armCoverage = COGNITIVE_STUDY_SEQUENCE_ARMS_V2.map((arm) => (
    armAudit(arm, cells, stratum)
  ));
  const conditionPeriodBalance = balancedByPeriod(
    cells,
    (cell) => cell.descriptor.condition,
    ["adaptive_surface", "ordinary_multi_application"],
  ) ? "complete" : "incomplete";
  const materialVariantPeriodBalance = balancedByPeriod(
    cells,
    (cell) => cell.materialVariant,
    COGNITIVE_STUDY_MATERIAL_VARIANTS_V2,
  ) ? "complete" : "incomplete";

  return {
    complete: cells.length === 112
      && armCoverage.every((coverage) => coverage.complete)
      && conditionPeriodBalance === "complete"
      && materialVariantPeriodBalance === "complete",
    schemaVersion: COGNITIVE_STUDY_PROTOCOL_VERSION_V2,
    cellCount: cells.length,
    conditionPeriodBalance,
    materialVariantPeriodBalance,
    scenarioSerialOrderBalance: "not_assessable",
    nonConditionFactorPairwiseBalance: "not_assessable",
    armCoverage,
    unproven: COGNITIVE_STUDY_PROTOCOL_V2_UNPROVEN,
  };
}

/**
 * Builds the deterministic structural design for a declared assignment
 * stratum. Period two uses `interruption: "new"` because this protocol does
 * not infer lifecycle state; an executed study must declare its own governed
 * resumption protocol separately.
 */
export function createCognitiveStudyProtocolCellsV2(
  stratum: StudyAssignmentStratumV2,
): CognitiveStudyProtocolCellV2[] {
  assertStudyAssignmentStratumV2(stratum);
  const scenarios = getReviewedCognitiveStudyScenariosV1();
  const cells = COGNITIVE_STUDY_SEQUENCE_ARMS_V2.flatMap((arm) => (
    COGNITIVE_STUDY_PERIODS_V2.flatMap((period) => {
      const assignment = expectedAssignment(arm, period);
      return scenarios.map((scenario, index): CognitiveStudyProtocolCellV2 => ({
        schemaVersion: COGNITIVE_STUDY_PROTOCOL_VERSION_V2,
        arm,
        period,
        materialVariant: assignment.materialVariant,
        withinPeriodOrder: index + 1,
        scenarioWorkflowId: scenario.scenarioWorkflowId,
        descriptor: {
          condition: assignment.condition,
          atlasObjectType: scenario.atlasObjectType,
          workflowObjectType: scenario.workflowObjectType,
          cognitiveGrammar: scenario.cognitiveGrammar,
          familiarity: stratum.familiarity,
          interruption: "new",
          viewportClass: stratum.viewportClass,
          direction: stratum.direction,
          reducedMotion: stratum.reducedMotion,
          assistiveTechnology: assistiveTechnology(
            stratum.assistiveTechnologyMode,
          ),
          pressure: stratum.pressure,
          order: ((period - 1) * scenarios.length) + index + 1,
        },
      }));
    })
  ));

  const audit = auditCognitiveStudyProtocolV2(cells, stratum);
  if (!audit.complete) {
    throw new Error("The version-two cognitive study protocol design is incomplete.");
  }
  return cells;
}
