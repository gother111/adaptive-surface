import {
  COGNITIVE_GRAMMARS,
  WORKFLOW_OBJECT_TYPES,
  type CognitiveGrammar,
  type WorkflowObjectType,
} from "../surface-compiler/contracts";
import {
  WORKFLOW_ATLAS_CATALOG,
  WORKFLOW_ATLAS_OBJECT_TYPES,
  getAtlasRepresentativeWorkflow,
  getAtlasSurfaceDefinition,
  type WorkflowAtlasObjectTypeNameV1,
} from "../surface-compiler/atlas-catalog";

export const COGNITIVE_STUDY_SCENARIO_ROSTER_VERSION = 1 as const;

/**
 * Changing the Atlas source requires an explicit review of every checked-in
 * scenario mapping before this pin can move.
 */
export const COGNITIVE_STUDY_ATLAS_SOURCE_SHA256_V1 =
  "36f4e467f81881c016a9b4df4a5b94548d2be0da35296edc4dd3ad0d77f8a4ca" as const;

export interface CognitiveStudyScenarioRosterEntryV1 {
  readonly scenarioWorkflowId: string;
  readonly atlasSurfaceName: string;
  readonly atlasObjectType: WorkflowAtlasObjectTypeNameV1;
  readonly workflowObjectType: WorkflowObjectType;
}

export interface CognitiveStudyScenarioRosterV1 {
  readonly schemaVersion: typeof COGNITIVE_STUDY_SCENARIO_ROSTER_VERSION;
  readonly atlasSourceSha256: string;
  readonly scenarios: readonly CognitiveStudyScenarioRosterEntryV1[];
}

/**
 * A catalog-validated scenario with its grammar derived from the selected
 * surface. The type name does not assert that a person completed a review.
 */
export interface ReviewedCognitiveStudyScenarioV1
  extends CognitiveStudyScenarioRosterEntryV1 {
  readonly cognitiveGrammar: CognitiveGrammar;
}

export interface CognitiveStudyScenarioRosterAuditV1 {
  readonly complete: boolean;
  readonly scenarioCount: number;
  readonly missingAtlasObjectTypes: WorkflowAtlasObjectTypeNameV1[];
  readonly duplicateAtlasObjectTypes: WorkflowAtlasObjectTypeNameV1[];
  readonly duplicateScenarioWorkflowIds: string[];
  readonly duplicateAtlasSurfaceNames: string[];
  readonly missingWorkflowObjectTypes: WorkflowObjectType[];
  readonly missingCognitiveGrammars: CognitiveGrammar[];
}

const ROSTER_KEYS = [
  "schemaVersion",
  "atlasSourceSha256",
  "scenarios",
] as const;
const SCENARIO_KEYS = [
  "scenarioWorkflowId",
  "atlasSurfaceName",
  "atlasObjectType",
  "workflowObjectType",
] as const;

const SCENARIO_DEFINITIONS = [
  {
    scenarioWorkflowId: "WF-000067",
    atlasSurfaceName: "Case Room",
    atlasObjectType: "case",
    workflowObjectType: "case",
  },
  {
    scenarioWorkflowId: "WF-000790",
    atlasSurfaceName: "Response Tracker",
    atlasObjectType: "communication",
    workflowObjectType: "message",
  },
  {
    scenarioWorkflowId: "WF-021649",
    atlasSurfaceName: "Creative Studio",
    atlasObjectType: "creative",
    workflowObjectType: "artifact",
  },
  {
    scenarioWorkflowId: "WF-000052",
    atlasSurfaceName: "Data Table",
    atlasObjectType: "data",
    workflowObjectType: "dataset",
  },
  {
    scenarioWorkflowId: "WF-000002",
    atlasSurfaceName: "Comparison Table",
    atlasObjectType: "decision",
    workflowObjectType: "decision",
  },
  {
    scenarioWorkflowId: "WF-014449",
    atlasSurfaceName: "Assessment Panel",
    atlasObjectType: "learning",
    workflowObjectType: "artifact",
  },
  {
    scenarioWorkflowId: "WF-000025",
    atlasSurfaceName: "Plan Builder",
    atlasObjectType: "plan",
    workflowObjectType: "plan",
  },
  {
    scenarioWorkflowId: "WF-050428",
    atlasSurfaceName: "Policy Editor",
    atlasObjectType: "policy",
    workflowObjectType: "artifact",
  },
  {
    scenarioWorkflowId: "WF-000770",
    atlasSurfaceName: "Project Brief",
    atlasObjectType: "project",
    workflowObjectType: "plan",
  },
  {
    scenarioWorkflowId: "WF-000759",
    atlasSurfaceName: "Structured Form",
    atlasObjectType: "record",
    workflowObjectType: "record",
  },
  {
    scenarioWorkflowId: "WF-000016",
    atlasSurfaceName: "Evidence Matrix",
    atlasObjectType: "research",
    workflowObjectType: "research_set",
  },
  {
    scenarioWorkflowId: "WF-001489",
    atlasSurfaceName: "Scheduler",
    atlasObjectType: "schedule",
    workflowObjectType: "schedule",
  },
  {
    scenarioWorkflowId: "WF-000040",
    atlasSurfaceName: "Integration Map",
    atlasObjectType: "system",
    workflowObjectType: "system",
  },
  {
    scenarioWorkflowId: "WF-005809",
    atlasSurfaceName: "Transaction Form",
    atlasObjectType: "transaction",
    workflowObjectType: "transaction",
  },
] as const satisfies readonly CognitiveStudyScenarioRosterEntryV1[];

export const COGNITIVE_STUDY_SCENARIO_ROSTER_V1: CognitiveStudyScenarioRosterV1 =
  Object.freeze({
    schemaVersion: COGNITIVE_STUDY_SCENARIO_ROSTER_VERSION,
    atlasSourceSha256: COGNITIVE_STUDY_ATLAS_SOURCE_SHA256_V1,
    scenarios: Object.freeze(
      SCENARIO_DEFINITIONS.map((scenario) => Object.freeze({ ...scenario })),
    ),
  });

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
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

function resolveScenarioRoster(
  roster: CognitiveStudyScenarioRosterV1,
): ReviewedCognitiveStudyScenarioV1[] {
  assertClosedPlainObject(roster, ROSTER_KEYS, "A cognitive study scenario roster");
  if (roster.schemaVersion !== COGNITIVE_STUDY_SCENARIO_ROSTER_VERSION) {
    throw new TypeError("Cognitive study scenario roster schema version is unsupported.");
  }
  if (
    roster.atlasSourceSha256 !== COGNITIVE_STUDY_ATLAS_SOURCE_SHA256_V1
    || roster.atlasSourceSha256 !== WORKFLOW_ATLAS_CATALOG.source.sha256
  ) {
    throw new TypeError("Cognitive study scenario roster Atlas checksum requires review.");
  }

  assertDensePlainArray(roster.scenarios, "Cognitive study scenario entries");
  return roster.scenarios.map((scenario, index) => {
    const label = `Cognitive study scenario ${index + 1}`;
    assertClosedPlainObject(scenario, SCENARIO_KEYS, label);
    if (!/^WF-\d{6}$/.test(scenario.scenarioWorkflowId)) {
      throw new TypeError(`${label} requires a supported workflow ID.`);
    }
    if (typeof scenario.atlasSurfaceName !== "string" || scenario.atlasSurfaceName.length === 0) {
      throw new TypeError(`${label} requires an Atlas surface name.`);
    }
    if (!isOneOf(scenario.atlasObjectType, WORKFLOW_ATLAS_OBJECT_TYPES)) {
      throw new TypeError(`${label} requires a reviewed Atlas object type.`);
    }
    if (!isOneOf(scenario.workflowObjectType, WORKFLOW_OBJECT_TYPES)) {
      throw new TypeError(`${label} requires a compiler workflow object type.`);
    }

    const surface = getAtlasSurfaceDefinition(scenario.atlasSurfaceName);
    if (!surface) {
      throw new TypeError(`${label} references an unknown Atlas surface.`);
    }
    if (surface.representativeWorkflow.workflowId !== scenario.scenarioWorkflowId) {
      throw new TypeError(`${label} does not match the surface representative workflow.`);
    }
    if (surface.representativeWorkflow.objectType !== scenario.atlasObjectType) {
      throw new TypeError(`${label} does not match the proven Atlas object type.`);
    }

    const representative = getAtlasRepresentativeWorkflow(scenario.scenarioWorkflowId);
    if (
      !representative
      || representative.surface !== scenario.atlasSurfaceName
      || representative.objectType !== scenario.atlasObjectType
    ) {
      throw new TypeError(`${label} does not match the proven Atlas representative.`);
    }

    return {
      scenarioWorkflowId: scenario.scenarioWorkflowId,
      atlasSurfaceName: scenario.atlasSurfaceName,
      atlasObjectType: scenario.atlasObjectType,
      workflowObjectType: scenario.workflowObjectType,
      cognitiveGrammar: surface.grammar,
    };
  });
}

function duplicates<T extends string>(values: readonly T[]): T[] {
  const seen = new Set<T>();
  const duplicateValues = new Set<T>();
  for (const value of values) {
    if (seen.has(value)) duplicateValues.add(value);
    seen.add(value);
  }
  return [...duplicateValues];
}

function missingValues<T extends string>(required: readonly T[], actual: readonly T[]): T[] {
  const covered = new Set(actual);
  return required.filter((value) => !covered.has(value));
}

export function auditCognitiveStudyScenarioRosterV1(
  roster: CognitiveStudyScenarioRosterV1,
): CognitiveStudyScenarioRosterAuditV1 {
  const scenarios = resolveScenarioRoster(roster);
  const missingAtlasObjectTypes = missingValues(
    WORKFLOW_ATLAS_OBJECT_TYPES,
    scenarios.map((scenario) => scenario.atlasObjectType),
  );
  const duplicateAtlasObjectTypes = duplicates(
    scenarios.map((scenario) => scenario.atlasObjectType),
  );
  const duplicateScenarioWorkflowIds = duplicates(
    scenarios.map((scenario) => scenario.scenarioWorkflowId),
  );
  const duplicateAtlasSurfaceNames = duplicates(
    scenarios.map((scenario) => scenario.atlasSurfaceName),
  );
  const missingWorkflowObjectTypes = missingValues(
    WORKFLOW_OBJECT_TYPES,
    scenarios.map((scenario) => scenario.workflowObjectType),
  );
  const missingCognitiveGrammars = missingValues(
    COGNITIVE_GRAMMARS,
    scenarios.map((scenario) => scenario.cognitiveGrammar),
  );
  const failures = [
    missingAtlasObjectTypes,
    duplicateAtlasObjectTypes,
    duplicateScenarioWorkflowIds,
    duplicateAtlasSurfaceNames,
    missingWorkflowObjectTypes,
    missingCognitiveGrammars,
  ];

  return {
    complete: scenarios.length === WORKFLOW_ATLAS_OBJECT_TYPES.length
      && failures.every((failure) => failure.length === 0),
    scenarioCount: scenarios.length,
    missingAtlasObjectTypes,
    duplicateAtlasObjectTypes,
    duplicateScenarioWorkflowIds,
    duplicateAtlasSurfaceNames,
    missingWorkflowObjectTypes,
    missingCognitiveGrammars,
  };
}

const checkedRosterAudit = auditCognitiveStudyScenarioRosterV1(
  COGNITIVE_STUDY_SCENARIO_ROSTER_V1,
);
if (!checkedRosterAudit.complete) {
  throw new Error("The checked-in cognitive study scenario roster is incomplete.");
}

const REVIEWED_SCENARIOS = Object.freeze(
  resolveScenarioRoster(COGNITIVE_STUDY_SCENARIO_ROSTER_V1).map(
    (scenario) => Object.freeze(scenario),
  ),
);
const reviewedScenarioByWorkflowId = new Map(
  REVIEWED_SCENARIOS.map((scenario) => [scenario.scenarioWorkflowId, scenario] as const),
);

export function getReviewedCognitiveStudyScenariosV1(): readonly ReviewedCognitiveStudyScenarioV1[] {
  return REVIEWED_SCENARIOS;
}

export function getReviewedCognitiveStudyScenarioV1(
  scenarioWorkflowId: string,
): ReviewedCognitiveStudyScenarioV1 | null {
  return reviewedScenarioByWorkflowId.get(scenarioWorkflowId) ?? null;
}
