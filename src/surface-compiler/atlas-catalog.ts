import generatedCatalog from "./generated/workflow-atlas-catalog.json";
import { COGNITIVE_GRAMMARS, type CognitiveGrammar } from "./contracts";

/**
 * Closed research strata from the reviewed Workflow Atlas aggregate. These are
 * deliberately distinct from the compiler's normalized operational object
 * types: the former support corpus-level validation, while the latter route a
 * live workflow into the renderer.
 */
export const WORKFLOW_ATLAS_OBJECT_TYPES = Object.freeze([
  "case",
  "communication",
  "creative",
  "data",
  "decision",
  "learning",
  "plan",
  "policy",
  "project",
  "record",
  "research",
  "schedule",
  "system",
  "transaction",
] as const);

export type WorkflowAtlasObjectTypeNameV1 =
  (typeof WORKFLOW_ATLAS_OBJECT_TYPES)[number];

export interface WorkflowAtlasCatalogSourceV1 {
  readonly fileName: string;
  readonly title: string;
  readonly version: string;
  readonly generated: string;
  readonly sha256: string;
  readonly workflowCount: number;
  readonly domainCount: number;
  readonly subdomainCount: number;
  readonly workflowsPerSubdomain: number;
  readonly workflowsPerObject: 12;
  readonly objectTypeCount: number;
  readonly surfaceTypeCount: number;
  readonly rawAtlasIncluded: false;
  readonly retainedWorkflowFields: readonly ["id", "title", "surface", "objectType"];
}

export interface WorkflowAtlasDomainV1 {
  readonly id: string;
  readonly name: string;
  readonly mode: string;
  readonly subdomainCount: number;
  readonly workflowCount: number;
}

export interface WorkflowAtlasObjectTypeV1 {
  readonly name: WorkflowAtlasObjectTypeNameV1;
  readonly workflowCount: number;
  readonly representativeWorkflow: WorkflowAtlasRepresentativeWorkflowV1;
}

export interface WorkflowAtlasRepresentativeWorkflowV1 {
  readonly workflowId: string;
  readonly title: string;
  readonly surface: string;
  readonly objectType: WorkflowAtlasObjectTypeNameV1;
}

export interface WorkflowAtlasSurfaceV1 {
  readonly name: string;
  readonly workflowCount: number;
  readonly grammar: CognitiveGrammar;
  readonly representativeWorkflow: WorkflowAtlasRepresentativeWorkflowV1;
}

export interface WorkflowAtlasGrammarCoverageV1 {
  readonly grammar: CognitiveGrammar;
  readonly surfaceCount: number;
  readonly workflowCount: number;
}

export interface WorkflowAtlasCatalogV1 {
  readonly schemaVersion: 1;
  readonly source: WorkflowAtlasCatalogSourceV1;
  readonly cognitiveGrammars: readonly CognitiveGrammar[];
  readonly grammarCoverage: readonly WorkflowAtlasGrammarCoverageV1[];
  readonly domains: readonly WorkflowAtlasDomainV1[];
  readonly objectTypes: readonly WorkflowAtlasObjectTypeV1[];
  readonly surfaces: readonly WorkflowAtlasSurfaceV1[];
}

function fail(message: string): never {
  throw new Error(`Invalid generated Workflow Atlas catalog: ${message}`);
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function assertGeneratedCatalog(value: unknown): asserts value is WorkflowAtlasCatalogV1 {
  if (typeof value !== "object" || value === null) fail("catalog is not an object");
  const catalog = value as Partial<WorkflowAtlasCatalogV1>;
  if (catalog.schemaVersion !== 1) fail("unsupported schemaVersion");
  if (!catalog.source || catalog.source.rawAtlasIncluded !== false) fail("raw Atlas content is not excluded");
  if (catalog.source.workflowCount !== 64_800) fail("workflow count is not 64,800");
  if (catalog.source.domainCount !== 90 || catalog.domains?.length !== 90) fail("domain coverage is not 90");
  if (catalog.source.subdomainCount !== 900) fail("subdomain coverage is not 900");
  if (catalog.source.workflowsPerObject !== 12) fail("object lifecycle width is not 12");
  if (catalog.source.objectTypeCount !== 14 || catalog.objectTypes?.length !== 14) fail("object coverage is not 14");
  if (catalog.source.surfaceTypeCount !== 94 || catalog.surfaces?.length !== 94) fail("surface coverage is not 94");
  if (!/^[a-f0-9]{64}$/.test(catalog.source.sha256)) fail("source checksum is malformed");
  if (
    JSON.stringify(catalog.source.retainedWorkflowFields) !==
    JSON.stringify(["id", "title", "surface", "objectType"])
  ) {
    fail("retained workflow fields differ from the compact contract");
  }
  if (JSON.stringify(catalog.cognitiveGrammars) !== JSON.stringify(COGNITIVE_GRAMMARS)) {
    fail("cognitive grammar contract differs from the compiler");
  }
  if (!catalog.grammarCoverage || catalog.grammarCoverage.length !== COGNITIVE_GRAMMARS.length) {
    fail("grammar coverage is incomplete");
  }
  if (
    JSON.stringify(catalog.objectTypes?.map((item) => item.name)) !==
    JSON.stringify(WORKFLOW_ATLAS_OBJECT_TYPES)
  ) {
    fail("object-type vocabulary differs from the reviewed Atlas contract");
  }

  const surfaceNames = new Set<string>();
  for (const surface of catalog.surfaces ?? []) {
    if (surfaceNames.has(surface.name)) fail(`surface ${surface.name} is mapped more than once`);
    surfaceNames.add(surface.name);
    if (!COGNITIVE_GRAMMARS.includes(surface.grammar)) fail(`surface ${surface.name} has an unknown grammar`);
    assertRepresentativeWorkflow(
      surface.representativeWorkflow,
      `surface ${surface.name}`,
    );
    if (surface.representativeWorkflow.surface !== surface.name) {
      fail(`surface ${surface.name} representative has a mismatched surface`);
    }
  }

  const objectRepresentativeIds = new Set<string>();
  for (const objectType of catalog.objectTypes ?? []) {
    assertRepresentativeWorkflow(
      objectType.representativeWorkflow,
      `object type ${objectType.name}`,
    );
    if (objectType.representativeWorkflow.objectType !== objectType.name) {
      fail(`object type ${objectType.name} representative has a mismatched object type`);
    }
    if (!surfaceNames.has(objectType.representativeWorkflow.surface)) {
      fail(`object type ${objectType.name} representative has an unknown surface`);
    }
    if (objectRepresentativeIds.has(objectType.representativeWorkflow.workflowId)) {
      fail(`object representative ${objectType.representativeWorkflow.workflowId} is duplicated`);
    }
    objectRepresentativeIds.add(objectType.representativeWorkflow.workflowId);
  }

  if (sum((catalog.objectTypes ?? []).map((item) => item.workflowCount)) !== catalog.source.workflowCount) {
    fail("object distribution does not sum to the workflow count");
  }
  if (sum((catalog.surfaces ?? []).map((surface) => surface.workflowCount)) !== catalog.source.workflowCount) {
    fail("surface distribution does not sum to the workflow count");
  }
  if (sum((catalog.grammarCoverage ?? []).map((item) => item.surfaceCount)) !== catalog.source.surfaceTypeCount) {
    fail("grammar coverage does not sum to the surface count");
  }
}

function assertRepresentativeWorkflow(
  representative: WorkflowAtlasRepresentativeWorkflowV1,
  label: string,
): void {
  if (!representative || typeof representative !== "object") {
    fail(`${label} has no representative workflow`);
  }
  if (
    typeof representative.workflowId !== "string"
    || !/^WF-\d{6}$/.test(representative.workflowId)
  ) {
    fail(`${label} has an invalid representative workflow ID`);
  }
  if (typeof representative.title !== "string" || representative.title.trim().length === 0) {
    fail(`${label} has an empty representative title`);
  }
  if (typeof representative.surface !== "string" || representative.surface.trim().length === 0) {
    fail(`${label} has an empty representative surface`);
  }
  if (!WORKFLOW_ATLAS_OBJECT_TYPES.includes(representative.objectType)) {
    fail(`${label} has an unknown representative object type`);
  }
}

assertGeneratedCatalog(generatedCatalog);
deepFreezeCatalogValue(generatedCatalog);

export const WORKFLOW_ATLAS_CATALOG: WorkflowAtlasCatalogV1 = generatedCatalog;

function deepFreezeCatalogValue(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) deepFreezeCatalogValue(child);
  Object.freeze(value);
}

const surfaceByName = new Map(
  WORKFLOW_ATLAS_CATALOG.surfaces.map((surface) => [surface.name, surface] as const),
);

const objectTypeByName = new Map(
  WORKFLOW_ATLAS_CATALOG.objectTypes.map((objectType) => [objectType.name, objectType] as const),
);

const representativeWorkflowById = new Map<string, WorkflowAtlasRepresentativeWorkflowV1>();
for (const representative of [
  ...WORKFLOW_ATLAS_CATALOG.objectTypes.map((item) => item.representativeWorkflow),
  ...WORKFLOW_ATLAS_CATALOG.surfaces.map((item) => item.representativeWorkflow),
]) {
  const existing = representativeWorkflowById.get(representative.workflowId);
  if (existing && JSON.stringify(existing) !== JSON.stringify(representative)) {
    fail(`representative workflow ${representative.workflowId} has conflicting metadata`);
  }
  representativeWorkflowById.set(representative.workflowId, representative);
}

export function getAtlasSurfaceDefinition(surfaceName: string): WorkflowAtlasSurfaceV1 | null {
  return surfaceByName.get(surfaceName) ?? null;
}

export function getAtlasSurfaceGrammar(surfaceName: string): CognitiveGrammar | null {
  return getAtlasSurfaceDefinition(surfaceName)?.grammar ?? null;
}

export function getAtlasObjectTypeDefinition(
  objectType: WorkflowAtlasObjectTypeNameV1,
): WorkflowAtlasObjectTypeV1;
export function getAtlasObjectTypeDefinition(
  objectType: string,
): WorkflowAtlasObjectTypeV1 | null;
export function getAtlasObjectTypeDefinition(
  objectType: string,
): WorkflowAtlasObjectTypeV1 | null {
  return objectTypeByName.get(objectType as WorkflowAtlasObjectTypeNameV1) ?? null;
}

export function getAtlasRepresentativeWorkflow(
  workflowId: string,
): WorkflowAtlasRepresentativeWorkflowV1 | null {
  return representativeWorkflowById.get(workflowId) ?? null;
}
