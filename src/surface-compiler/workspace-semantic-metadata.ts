import {
  type CompilerComparisonV1,
  type CompilerRelationV1,
  type ComparisonAlternativeV1,
  type ComparisonCriterionV1,
  type JsonPrimitive,
} from "./contracts";
import {
  readWorkspaceAlignedTableV1,
  type WorkspaceAlignedTableV1,
} from "./aligned-table";

export const WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION = 1 as const;
export const WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP = "surfaceCompilerMetadata" as const;

const MAX_CRITERIA = 32;
const MAX_ALTERNATIVES = 64;
const MAX_RELATIONS = 128;
const MAX_SOURCE_OBJECT_BINDINGS = 64;
const MAX_OBJECT_IDS_PER_SOURCE = 96;
const MAX_ID_LENGTH = 128;
const MAX_LABEL_LENGTH = 160;
const MAX_PRIMITIVE_STRING_LENGTH = 256;

const criterionKeys = new Set([
  "id",
  "label",
  "valueType",
  "direction",
  "weight",
  "hardMinimum",
  "hardMaximum",
]);
const alternativeKeys = new Set(["id", "label", "values"]);
const comparisonKeys = new Set(["criteria", "alternatives"]);
const relationKeys = new Set(["id", "sourceId", "targetId", "kind", "label", "hidden"]);
const sourceObjectBindingKeys = new Set(["requirementId", "objectIds"]);
const metadataKeys = new Set([
  "version",
  "comparison",
  "relations",
  "sourceObjectBindings",
  "alignedTable",
]);
const requiredMetadataKeys = new Set(["version", "comparison", "relations"]);

export interface WorkspaceSemanticSourceObjectBindingV1 {
  requirementId: string;
  objectIds: string[];
}

export interface WorkspaceSurfaceSemanticMetadataV1 {
  version: typeof WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION;
  comparison: CompilerComparisonV1 | null;
  relations: CompilerRelationV1[];
  sourceObjectBindings: WorkspaceSemanticSourceObjectBindingV1[];
  /** Optional, independently versioned exact-value table payload. */
  alignedTable?: WorkspaceAlignedTableV1 | null;
}

export type WorkspaceSurfaceSemanticMetadataReadResult =
  | { status: "absent"; metadata: null; errors: [] }
  | { status: "invalid"; metadata: null; errors: string[] }
  | { status: "valid"; metadata: WorkspaceSurfaceSemanticMetadataV1; errors: [] };

interface ParseResult<T> {
  value: T | null;
  errors: string[];
}

/**
 * Reads exactly one reserved, versioned metadata envelope. Every other surface
 * prop remains opaque to the compiler. Any invalid field rejects the complete
 * envelope so malformed content can never partially influence surface policy.
 */
export function readWorkspaceSurfaceSemanticMetadata(
  props: Readonly<Record<string, unknown>>,
  knownObjectIds: ReadonlySet<string> = new Set(),
): WorkspaceSurfaceSemanticMetadataReadResult {
  if (!(WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP in props)) {
    return { status: "absent", metadata: null, errors: [] };
  }

  const raw = props[WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP];
  if (!isRecord(raw)) {
    return invalid("surfaceCompilerMetadata must be an object.");
  }
  if (!hasRequiredAllowedKeys(raw, requiredMetadataKeys, metadataKeys)) {
    return invalid("surfaceCompilerMetadata contains an unapproved field.");
  }
  if (raw.version !== WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION) {
    return invalid("surfaceCompilerMetadata.version is unsupported.");
  }
  const comparisonResult = parseComparison(raw.comparison);
  if (comparisonResult.errors.length > 0) {
    return { status: "invalid", metadata: null, errors: comparisonResult.errors };
  }
  const comparison = comparisonResult.value;
  const alignedTableResult = raw.alignedTable === undefined || raw.alignedTable === null
    ? null
    : readWorkspaceAlignedTableV1(raw.alignedTable, knownObjectIds);
  if (alignedTableResult?.status === "invalid") {
    return { status: "invalid", metadata: null, errors: alignedTableResult.errors };
  }
  const alignedTable = alignedTableResult?.table ?? null;
  const allowedRelationObjectIds = new Set(knownObjectIds);
  for (const criterion of comparison?.criteria ?? []) {
    allowedRelationObjectIds.add(criterion.id);
  }
  for (const alternative of comparison?.alternatives ?? []) {
    allowedRelationObjectIds.add(alternative.id);
  }
  for (const column of alignedTable?.columns ?? []) {
    allowedRelationObjectIds.add(column.id);
  }
  for (const row of alignedTable?.rows ?? []) {
    allowedRelationObjectIds.add(row.id);
  }
  const relationResult = parseRelations(raw.relations, allowedRelationObjectIds);
  if (relationResult.errors.length > 0) {
    return { status: "invalid", metadata: null, errors: relationResult.errors };
  }
  const sourceObjectBindingResult = parseSourceObjectBindings(
    raw.sourceObjectBindings ?? [],
    allowedRelationObjectIds,
  );
  if (sourceObjectBindingResult.errors.length > 0) {
    return { status: "invalid", metadata: null, errors: sourceObjectBindingResult.errors };
  }

  return {
    status: "valid",
    metadata: {
      version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
      comparison,
      relations: relationResult.value ?? [],
      sourceObjectBindings: sourceObjectBindingResult.value ?? [],
      ...(alignedTable === null ? {} : { alignedTable }),
    },
    errors: [],
  };
}

function parseSourceObjectBindings(
  value: unknown,
  allowedObjectIds: ReadonlySet<string>,
): ParseResult<WorkspaceSemanticSourceObjectBindingV1[]> {
  if (!Array.isArray(value) || value.length > MAX_SOURCE_OBJECT_BINDINGS) {
    return parseError(`sourceObjectBindings must contain at most ${MAX_SOURCE_OBJECT_BINDINGS} items.`);
  }
  const requirementIds = new Set<string>();
  const bindings: WorkspaceSemanticSourceObjectBindingV1[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const binding = value[index];
    if (!isRecord(binding) || !hasExactKeys(binding, sourceObjectBindingKeys)) {
      return parseError(`sourceObjectBinding at index ${index} has an invalid shape.`);
    }
    const requirementId = readId(binding.requirementId);
    if (
      requirementId === null ||
      requirementIds.has(requirementId) ||
      !Array.isArray(binding.objectIds) ||
      binding.objectIds.length === 0 ||
      binding.objectIds.length > MAX_OBJECT_IDS_PER_SOURCE
    ) {
      return parseError(`sourceObjectBinding at index ${index} is invalid.`);
    }
    const objectIds = binding.objectIds.map(readId);
    if (
      objectIds.some((id) => id === null) ||
      new Set(objectIds).size !== objectIds.length ||
      objectIds.some((id) => id === null || !allowedObjectIds.has(id))
    ) {
      return parseError(`sourceObjectBinding ${requirementId} references an invalid semantic object.`);
    }
    requirementIds.add(requirementId);
    bindings.push({ requirementId, objectIds: objectIds as string[] });
  }
  return { value: bindings, errors: [] };
}

function parseComparison(value: unknown): ParseResult<CompilerComparisonV1> {
  if (value === null) return { value: null, errors: [] };
  if (!isRecord(value) || !hasExactKeys(value, comparisonKeys)) {
    return parseError("comparison must contain only criteria and alternatives.");
  }
  if (!Array.isArray(value.criteria) || !Array.isArray(value.alternatives)) {
    return parseError("comparison criteria and alternatives must be arrays.");
  }
  if (value.criteria.length === 0 || value.criteria.length > MAX_CRITERIA) {
    return parseError(`comparison criteria must contain 1-${MAX_CRITERIA} items.`);
  }
  if (value.alternatives.length === 0 || value.alternatives.length > MAX_ALTERNATIVES) {
    return parseError(`comparison alternatives must contain 1-${MAX_ALTERNATIVES} items.`);
  }

  const criteria: ComparisonCriterionV1[] = [];
  const criterionIds = new Set<string>();
  for (let index = 0; index < value.criteria.length; index += 1) {
    const result = parseCriterion(value.criteria[index], index);
    if (result.errors.length > 0 || result.value === null) {
      return { value: null, errors: result.errors };
    }
    if (criterionIds.has(result.value.id)) {
      return parseError(`comparison criterion id at index ${index} is duplicated.`);
    }
    criterionIds.add(result.value.id);
    criteria.push(result.value);
  }
  if (!criteria.some(isPositiveWeightScorableCriterion)) {
    return parseError("comparison requires at least one positive-weight scorable criterion.");
  }

  const alternatives: ComparisonAlternativeV1[] = [];
  const alternativeIds = new Set<string>();
  const criteriaById = new Map(criteria.map((criterion) => [criterion.id, criterion]));
  for (let index = 0; index < value.alternatives.length; index += 1) {
    const result = parseAlternative(value.alternatives[index], index, criteriaById);
    if (result.errors.length > 0 || result.value === null) {
      return { value: null, errors: result.errors };
    }
    if (alternativeIds.has(result.value.id)) {
      return parseError(`comparison alternative id at index ${index} is duplicated.`);
    }
    alternativeIds.add(result.value.id);
    alternatives.push(result.value);
  }

  return { value: { criteria, alternatives }, errors: [] };
}

function parseCriterion(value: unknown, index: number): ParseResult<ComparisonCriterionV1> {
  if (!isRecord(value) || !hasExactKeys(value, criterionKeys)) {
    return parseError(`comparison criterion at index ${index} has an invalid shape.`);
  }
  const id = readId(value.id);
  const label = readLabel(value.label);
  if (id === null || label === null) {
    return parseError(`comparison criterion at index ${index} requires a valid id and label.`);
  }
  if (
    value.valueType !== "number" &&
    value.valueType !== "date" &&
    value.valueType !== "risk" &&
    value.valueType !== "text"
  ) {
    return parseError(`comparison criterion ${id} has an invalid valueType.`);
  }
  if (
    value.direction !== "minimize" &&
    value.direction !== "maximize" &&
    value.direction !== "informational"
  ) {
    return parseError(`comparison criterion ${id} has an invalid direction.`);
  }
  if (!isFiniteNumber(value.weight) || value.weight < 0 || value.weight > 100) {
    return parseError(`comparison criterion ${id} has an invalid weight.`);
  }
  if (!isNullableFiniteNumber(value.hardMinimum) || !isNullableFiniteNumber(value.hardMaximum)) {
    return parseError(`comparison criterion ${id} has an invalid hard constraint.`);
  }
  if (
    value.hardMinimum !== null &&
    value.hardMaximum !== null &&
    value.hardMinimum > value.hardMaximum
  ) {
    return parseError(`comparison criterion ${id} has reversed hard constraints.`);
  }
  if (value.direction === "informational" && value.weight > 0) {
    return parseError(`comparison criterion ${id} cannot weight informational content.`);
  }
  if (value.valueType === "text" && value.weight > 0) {
    return parseError(`comparison criterion ${id} cannot weight text content.`);
  }
  if (
    value.valueType === "text" &&
    (value.hardMinimum !== null || value.hardMaximum !== null)
  ) {
    return parseError(`comparison criterion ${id} cannot constrain text content numerically.`);
  }

  return {
    value: {
      id,
      label,
      valueType: value.valueType,
      direction: value.direction,
      weight: value.weight,
      hardMinimum: value.hardMinimum,
      hardMaximum: value.hardMaximum,
    },
    errors: [],
  };
}

function parseAlternative(
  value: unknown,
  index: number,
  criteriaById: ReadonlyMap<string, ComparisonCriterionV1>,
): ParseResult<ComparisonAlternativeV1> {
  if (!isRecord(value) || !hasExactKeys(value, alternativeKeys)) {
    return parseError(`comparison alternative at index ${index} has an invalid shape.`);
  }
  const id = readId(value.id);
  const label = readLabel(value.label);
  if (id === null || label === null || !isRecord(value.values)) {
    return parseError(`comparison alternative at index ${index} is invalid.`);
  }

  const values: Record<string, JsonPrimitive> = {};
  for (const [criterionId, primitive] of Object.entries(value.values)) {
    const criterion = criteriaById.get(criterionId);
    if (criterion === undefined) {
      return parseError(`comparison alternative ${id} references an unknown criterion.`);
    }
    const parsed = readCriterionValue(primitive, criterion);
    if (parsed.valid === false) {
      return parseError(
        `comparison alternative ${id} contains an invalid ${criterion.valueType} value for ${criterionId}.`,
      );
    }
    values[criterionId] = parsed.value;
  }

  if (Object.keys(values).length !== criteriaById.size) {
    return parseError(`comparison alternative ${id} must provide one explicit value for every criterion.`);
  }

  return { value: { id, label, values }, errors: [] };
}

function parseRelations(
  value: unknown,
  allowedObjectIds: ReadonlySet<string>,
): ParseResult<CompilerRelationV1[]> {
  if (!Array.isArray(value) || value.length > MAX_RELATIONS) {
    return parseError(`relations must be an array with at most ${MAX_RELATIONS} items.`);
  }

  const relations: CompilerRelationV1[] = [];
  const relationIds = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const relation = value[index];
    if (!isRecord(relation) || !hasExactKeys(relation, relationKeys)) {
      return parseError(`relation at index ${index} has an invalid shape.`);
    }
    const id = readId(relation.id);
    const sourceId = readId(relation.sourceId);
    const targetId = readId(relation.targetId);
    const kind = readKind(relation.kind);
    const label = readLabel(relation.label);
    if (
      id === null ||
      sourceId === null ||
      targetId === null ||
      kind === null ||
      label === null ||
      typeof relation.hidden !== "boolean"
    ) {
      return parseError(`relation at index ${index} is invalid.`);
    }
    if (relationIds.has(id)) {
      return parseError(`relation id at index ${index} is duplicated.`);
    }
    if (!allowedObjectIds.has(sourceId) || !allowedObjectIds.has(targetId)) {
      return parseError(`relation ${id} references an unknown semantic object.`);
    }
    relationIds.add(id);
    relations.push({ id, sourceId, targetId, kind, label, hidden: relation.hidden });
  }

  return { value: relations, errors: [] };
}

function readCriterionValue(
  value: unknown,
  criterion: ComparisonCriterionV1,
): { valid: true; value: JsonPrimitive } | { valid: false } {
  if (criterion.valueType === "number") {
    return isFiniteNumber(value) ? { valid: true, value } : { valid: false };
  }
  if (criterion.valueType === "date") {
    return isBoundedPrimitiveString(value) && Number.isFinite(Date.parse(value))
      ? { valid: true, value }
      : { valid: false };
  }
  if (criterion.valueType === "risk") {
    return value === "low" || value === "medium" || value === "high" || value === "critical"
      ? { valid: true, value }
      : { valid: false };
  }
  return isBoundedPrimitiveString(value)
    ? { valid: true, value }
    : { valid: false };
}

function isPositiveWeightScorableCriterion(criterion: ComparisonCriterionV1) {
  return criterion.weight > 0 &&
    criterion.direction !== "informational" &&
    criterion.valueType !== "text";
}

function isBoundedPrimitiveString(value: unknown): value is string {
  return typeof value === "string" &&
    value.length <= MAX_PRIMITIVE_STRING_LENGTH &&
    !hasControlCharacters(value);
}

function readId(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_ID_LENGTH ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)
  ) {
    return null;
  }
  return value;
}

function readKind(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 64 ||
    !/^[A-Za-z][A-Za-z0-9._:-]*$/.test(value)
  ) {
    return null;
  }
  return value;
}

function readLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const label = value.trim();
  if (label.length === 0 || label.length > MAX_LABEL_LENGTH || hasControlCharacters(label)) {
    return null;
  }
  return label;
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function hasControlCharacters(value: string) {
  return /[\u0000-\u001F\u007F]/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>) {
  const keys = Reflect.ownKeys(value);
  return keys.length === allowed.size && keys.every(
    (key) => typeof key === "string" && allowed.has(key),
  );
}

function hasRequiredAllowedKeys(
  value: Record<string, unknown>,
  required: ReadonlySet<string>,
  allowed: ReadonlySet<string>,
) {
  const keys = Reflect.ownKeys(value);
  return keys.every((key) => typeof key === "string" && allowed.has(key)) &&
    [...required].every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function invalid(error: string): WorkspaceSurfaceSemanticMetadataReadResult {
  return { status: "invalid", metadata: null, errors: [error] };
}

function parseError<T>(error: string): ParseResult<T> {
  return { value: null, errors: [error] };
}
