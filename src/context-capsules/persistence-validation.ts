import type {
  SurfaceKind,
  SurfaceRole,
  SurfaceStatus,
  SurfaceZone,
  WorkspaceSession,
} from "@/workspace/types";
import { WORKFLOW_OBJECT_TYPES, type WorkflowObjectType } from "@/surface-compiler/contracts";
import type { ObjectiveKind } from "@/objectives/objective-types";
import {
  CONTEXT_CAPSULE_PERSISTENCE_ERROR_KINDS,
  CONTEXT_CAPSULE_PERSISTENCE_VERSION,
  type ClearContextCapsulesValueV1,
  type ContextCapsulePersistenceErrorKindV1,
  type ContextCapsulePersistenceErrorV1,
  type ContextCapsulePersistenceResultV1,
  type DeleteContextCapsuleValueV1,
  type DurableContextCapsuleHeaderV1,
  type ListContextCapsuleHeadersValueV1,
  type LoadContextCapsuleValueV1,
  type SaveContextCapsuleValueV1,
} from "./persistence-contracts";
import {
  CONTEXT_CAPSULE_VERSION,
  DURABLE_CONTEXT_CAPSULE_CRITERION_KINDS,
  type CognitiveOperation,
  type ContextCapsuleV1,
  type DurableContextCapsuleCriterionKind,
  type DurableContextCapsuleSourceKind,
  type ReversibleHistoryStatus,
} from "./types";

export const DURABLE_CONTEXT_CAPSULE_MAX_ITEMS = 8 as const;
export const DURABLE_CONTEXT_CAPSULE_MAX_CRITERION_KINDS = 4 as const;
export const DURABLE_CONTEXT_CAPSULE_MAX_LABEL_SCALARS = 160 as const;
export const DURABLE_CONTEXT_CAPSULE_MAX_IDENTIFIER_BYTES = 128 as const;
export const DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES = 32 * 1024;

const textEncoder = new TextEncoder();

const SURFACE_KINDS: Readonly<Record<SurfaceKind, true>> = {
  email_draft: true,
  calendar: true,
  mail: true,
  notes: true,
  reminders: true,
  files: true,
  document: true,
  table: true,
  chart: true,
  intent_debug: true,
  capability_status: true,
  email_list: true,
  email_detail: true,
  email_dashboard: true,
  calendar_day: true,
  reminder_list: true,
  notes_list: true,
  note_detail: true,
  contacts: true,
  file_detail: true,
  search_results: true,
  command_error: true,
  unsupported_context: true,
  approval: true,
};

const SURFACE_ROLES: Readonly<Record<SurfaceRole, true>> = {
  primary: true,
  supporting: true,
  temporary: true,
  debug: true,
};

const SURFACE_ZONES: Readonly<Record<SurfaceZone, true>> = {
  leftRail: true,
  rightRail: true,
  bottomDock: true,
  main: true,
  left: true,
  right: true,
  top_left: true,
  bottom_left: true,
  bottom: true,
  overlay: true,
};

const SURFACE_STATUSES: Readonly<Record<SurfaceStatus, true>> = {
  active: true,
  collapsed: true,
  hidden: true,
};

const WORKSPACE_MODES: Readonly<Record<WorkspaceSession["mode"], true>> = {
  idle: true,
  drafting: true,
  reviewing: true,
  researching: true,
  composing: true,
};

const COGNITIVE_OPERATIONS: Readonly<Record<CognitiveOperation, true>> = {
  orient: true,
  investigate: true,
  compare: true,
  compose: true,
  sequence: true,
  spatialize: true,
  monitor: true,
  commit: true,
};

const WORKFLOW_OBJECT_KINDS = Object.fromEntries(
  WORKFLOW_OBJECT_TYPES.map((kind) => [kind, true]),
) as Readonly<Record<WorkflowObjectType, true>>;

const OBJECTIVE_KINDS: Readonly<Record<ObjectiveKind, true>> = {
  draft_email: true,
  reply_to_email: true,
  summarize_email_or_thread: true,
  show_calendar: true,
  schedule_meeting: true,
  prepare_meeting: true,
  search_notes: true,
  summarize_notes: true,
  create_reminder: true,
  show_reminders: true,
  search_files: true,
  summarize_file: true,
  analyze_file_or_table: true,
  create_chart: true,
  catch_up: true,
  create_decision_brief: true,
  create_status_report: true,
  compare_options: true,
  compare_mail_action_groups: true,
  quick_note: true,
  unknown: true,
};

const DURABLE_CRITERION_KINDS = Object.fromEntries(
  DURABLE_CONTEXT_CAPSULE_CRITERION_KINDS.map((kind) => [kind, true]),
) as Readonly<Record<DurableContextCapsuleCriterionKind, true>>;

const DURABLE_SOURCE_KINDS: Readonly<Record<DurableContextCapsuleSourceKind, true>> = {
  mail: true,
  calendar: true,
  notes: true,
  reminders: true,
  files: true,
  surface: true,
  manual: true,
};

const REVERSIBLE_HISTORY_STATUSES: Readonly<Record<ReversibleHistoryStatus, true>> = {
  available: true,
  used: true,
  expired: true,
  unavailable: true,
};

const PERSISTENCE_ERROR_KINDS = Object.fromEntries(
  CONTEXT_CAPSULE_PERSISTENCE_ERROR_KINDS.map((kind) => [kind, true]),
) as Readonly<Record<ContextCapsulePersistenceErrorKindV1, true>>;

export class ContextCapsulePersistenceValidationError extends TypeError {
  readonly path: string;
  readonly rule: string;

  constructor(path: string, rule: string) {
    super(`Invalid context-capsule persistence value at ${path}: ${rule}.`);
    this.name = "ContextCapsulePersistenceValidationError";
    this.path = path;
    this.rule = rule;
  }
}

export function parsePersistableContextCapsuleV1(value: unknown): ContextCapsuleV1 {
  const candidate = requireRecord(value, "$");
  const hasTaskIdentity = Object.prototype.hasOwnProperty.call(candidate, "taskIdentity");
  const record = exactRecord(candidate, "$", [
    "version",
    "id",
    "capturedAt",
    ...(hasTaskIdentity ? ["taskIdentity"] : []),
    "workspace",
    "semantic",
    "continuity",
  ]);
  requireLiteral(record.version, CONTEXT_CAPSULE_VERSION, "$.version");

  const id = parseContextCapsulePersistenceIdentifier(record.id, "$.id");
  if (isDurableContextCapsuleIdentifier(id) && !hasTaskIdentity) {
    invalid("$.taskIdentity", "is required for durable Context Capsules");
  }
  const workspace = parseWorkspace(record.workspace, "$.workspace");
  const capsule: ContextCapsuleV1 = {
    version: CONTEXT_CAPSULE_VERSION,
    id,
    capturedAt: requireTimestamp(record.capturedAt, "$.capturedAt"),
    ...(hasTaskIdentity
      ? { taskIdentity: parseTaskIdentity(record.taskIdentity, "$.taskIdentity") }
      : {}),
    workspace,
    semantic: parseSemanticState(record.semantic, "$.semantic"),
    continuity: parseContinuity(record.continuity, "$.continuity"),
  };

  const serializedBytes = textEncoder.encode(JSON.stringify(capsule)).byteLength;
  if (serializedBytes > DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES) {
    invalid("$", `must serialize to at most ${DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES} UTF-8 bytes`);
  }

  return capsule;
}

function parseTaskIdentity(
  value: unknown,
  path: string,
): NonNullable<ContextCapsuleV1["taskIdentity"]> {
  const record = exactRecord(value, path, [
    "workflowObjectKind",
    "objectiveKind",
    "itemCount",
    "hasMore",
    "criterionKinds",
    "sourceKinds",
    "resumeMode",
  ]);
  const itemCount = requireTimestamp(record.itemCount, `${path}.itemCount`);
  if (itemCount > DURABLE_CONTEXT_CAPSULE_MAX_ITEMS) {
    invalid(`${path}.itemCount`, `must be at most ${DURABLE_CONTEXT_CAPSULE_MAX_ITEMS}`);
  }
  const hasMore = requireBoolean(record.hasMore, `${path}.hasMore`);
  if (hasMore && itemCount !== DURABLE_CONTEXT_CAPSULE_MAX_ITEMS) {
    invalid(
      `${path}.hasMore`,
      `may be true only when itemCount is ${DURABLE_CONTEXT_CAPSULE_MAX_ITEMS}`,
    );
  }
  const criterionKinds = parseLimitedArray(
    record.criterionKinds,
    `${path}.criterionKinds`,
    DURABLE_CONTEXT_CAPSULE_MAX_CRITERION_KINDS,
    (item, itemPath) => requireEnum(item, DURABLE_CRITERION_KINDS, itemPath),
  );
  assertUnique(criterionKinds, (kind) => kind, `${path}.criterionKinds`, "criterion kinds");
  const sourceKinds = parseBoundedArray(
    record.sourceKinds,
    `${path}.sourceKinds`,
    (item, itemPath) => requireEnum(item, DURABLE_SOURCE_KINDS, itemPath),
  );
  assertUnique(sourceKinds, (kind) => kind, `${path}.sourceKinds`, "source kinds");
  requireLiteral(
    record.resumeMode,
    "orientation_requires_refresh",
    `${path}.resumeMode`,
  );

  return {
    workflowObjectKind: requireEnum(
      record.workflowObjectKind,
      WORKFLOW_OBJECT_KINDS,
      `${path}.workflowObjectKind`,
    ),
    objectiveKind: requireEnum(record.objectiveKind, OBJECTIVE_KINDS, `${path}.objectiveKind`),
    itemCount,
    hasMore,
    criterionKinds,
    sourceKinds,
    resumeMode: "orientation_requires_refresh",
  };
}

function isDurableContextCapsuleIdentifier(value: string): boolean {
  return value.startsWith("context-capsule:durable:")
    || value.startsWith("context-capsule:checkpoint:");
}

export function parseContextCapsulePersistenceIdentifier(
  value: unknown,
  path = "capsuleId",
): string {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
    invalid(path, "must be a non-empty, unpadded identifier");
  }
  assertValidUnicode(value, path);
  if (textEncoder.encode(value).byteLength > DURABLE_CONTEXT_CAPSULE_MAX_IDENTIFIER_BYTES) {
    invalid(path, `must be at most ${DURABLE_CONTEXT_CAPSULE_MAX_IDENTIFIER_BYTES} UTF-8 bytes`);
  }
  return value;
}

export function parseDurableContextCapsuleHeaderV1(
  value: unknown,
  path = "header",
): DurableContextCapsuleHeaderV1 {
  const record = exactRecord(value, path, [
    "persistenceVersion",
    "capsuleVersion",
    "capsuleId",
    "capturedAtMs",
    "expiresAtMs",
  ]);
  requireLiteral(
    record.persistenceVersion,
    CONTEXT_CAPSULE_PERSISTENCE_VERSION,
    `${path}.persistenceVersion`,
  );
  requireLiteral(record.capsuleVersion, CONTEXT_CAPSULE_VERSION, `${path}.capsuleVersion`);
  const capturedAtMs = requireTimestamp(record.capturedAtMs, `${path}.capturedAtMs`);
  const expiresAtMs = requireTimestamp(record.expiresAtMs, `${path}.expiresAtMs`);
  if (expiresAtMs < capturedAtMs) {
    invalid(`${path}.expiresAtMs`, "must not precede capturedAtMs");
  }

  return {
    persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
    capsuleVersion: CONTEXT_CAPSULE_VERSION,
    capsuleId: parseContextCapsulePersistenceIdentifier(record.capsuleId, `${path}.capsuleId`),
    capturedAtMs,
    expiresAtMs,
  };
}

export function parseSaveContextCapsuleResultV1(
  value: unknown,
): ContextCapsulePersistenceResultV1<SaveContextCapsuleValueV1> {
  return parsePersistenceResult(value, "saveResult", (candidate, path) => {
    const record = exactRecord(candidate, path, ["header"]);
    return { header: parseDurableContextCapsuleHeaderV1(record.header, `${path}.header`) };
  });
}

export function parseListContextCapsuleHeadersResultV1(
  value: unknown,
): ContextCapsulePersistenceResultV1<ListContextCapsuleHeadersValueV1> {
  return parsePersistenceResult(value, "listResult", (candidate, path) => {
    const record = exactRecord(candidate, path, ["headers"]);
    const headers = parseBoundedArray(record.headers, `${path}.headers`, (item, itemPath) => (
      parseDurableContextCapsuleHeaderV1(item, itemPath)
    ));
    assertUnique(headers, (header) => header.capsuleId, `${path}.headers`, "capsule IDs");
    return { headers };
  });
}

export function parseLoadContextCapsuleResultV1(
  value: unknown,
): ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1> {
  return parsePersistenceResult(value, "loadResult", (candidate, path) => {
    const record = exactRecord(candidate, path, ["capsule"]);
    return { capsule: parsePersistableContextCapsuleV1(record.capsule) };
  });
}

export function parseDeleteContextCapsuleResultV1(
  value: unknown,
): ContextCapsulePersistenceResultV1<DeleteContextCapsuleValueV1> {
  return parsePersistenceResult(value, "deleteResult", (candidate, path) => {
    const record = exactRecord(candidate, path, ["deleted"]);
    return { deleted: requireBoolean(record.deleted, `${path}.deleted`) };
  });
}

export function parseClearContextCapsulesResultV1(
  value: unknown,
): ContextCapsulePersistenceResultV1<ClearContextCapsulesValueV1> {
  return parsePersistenceResult(value, "clearResult", (candidate, path) => {
    const record = exactRecord(candidate, path, ["deletedCount"]);
    const deletedCount = requireTimestamp(record.deletedCount, `${path}.deletedCount`);
    if (deletedCount > DURABLE_CONTEXT_CAPSULE_MAX_ITEMS) {
      invalid(`${path}.deletedCount`, `must be at most ${DURABLE_CONTEXT_CAPSULE_MAX_ITEMS}`);
    }
    return { deletedCount };
  });
}

function parseWorkspace(value: unknown, path: string): ContextCapsuleV1["workspace"] {
  const record = exactRecord(value, path, [
    "sessionId",
    "active",
    "primarySurfaceId",
    "currentGoal",
    "mode",
    "surfaces",
  ]);
  const surfaces = parseBoundedArray(record.surfaces, `${path}.surfaces`, parseSurface);
  assertUnique(surfaces, (surface) => surface.id, `${path}.surfaces`, "surface IDs");
  const primarySurfaceId = parseNullableIdentifier(record.primarySurfaceId, `${path}.primarySurfaceId`);
  if (primarySurfaceId !== null && !surfaces.some((surface) => surface.id === primarySurfaceId)) {
    invalid(`${path}.primarySurfaceId`, "must identify one of the captured surfaces");
  }

  return {
    sessionId: parseContextCapsulePersistenceIdentifier(record.sessionId, `${path}.sessionId`),
    active: requireBoolean(record.active, `${path}.active`),
    primarySurfaceId,
    currentGoal: parseNullableLabel(record.currentGoal, `${path}.currentGoal`),
    mode: requireEnum(record.mode, WORKSPACE_MODES, `${path}.mode`),
    surfaces,
  };
}

function parseSurface(value: unknown, path: string): ContextCapsuleV1["workspace"]["surfaces"][number] {
  const record = exactRecord(value, path, [
    "id",
    "kind",
    "role",
    "zone",
    "status",
    "createdAt",
    "updatedAt",
  ]);
  return {
    id: parseContextCapsulePersistenceIdentifier(record.id, `${path}.id`),
    kind: requireEnum(record.kind, SURFACE_KINDS, `${path}.kind`),
    role: requireEnum(record.role, SURFACE_ROLES, `${path}.role`),
    zone: requireEnum(record.zone, SURFACE_ZONES, `${path}.zone`),
    status: requireEnum(record.status, SURFACE_STATUSES, `${path}.status`),
    createdAt: requireTimestamp(record.createdAt, `${path}.createdAt`),
    updatedAt: requireTimestamp(record.updatedAt, `${path}.updatedAt`),
  };
}

function parseSemanticState(value: unknown, path: string): ContextCapsuleV1["semantic"] {
  const record = exactRecord(value, path, [
    "operation",
    "planId",
    "presentationId",
    "focusedSemanticId",
    "selectedSemanticIds",
  ]);
  const selectedSemanticIds = parseIdentifierArray(
    record.selectedSemanticIds,
    `${path}.selectedSemanticIds`,
  );
  return {
    operation: requireEnum(record.operation, COGNITIVE_OPERATIONS, `${path}.operation`),
    planId: parseNullableIdentifier(record.planId, `${path}.planId`),
    presentationId: parseNullableIdentifier(record.presentationId, `${path}.presentationId`),
    focusedSemanticId: parseNullableIdentifier(
      record.focusedSemanticId,
      `${path}.focusedSemanticId`,
    ),
    selectedSemanticIds,
  };
}

function parseContinuity(value: unknown, path: string): ContextCapsuleV1["continuity"] {
  const record = exactRecord(value, path, [
    "scopeLabels",
    "filterLabels",
    "assumptionLabels",
    "unresolvedLabels",
    "lastCompletedAction",
    "nextIntendedAction",
    "sourceReferences",
    "pendingApprovalIds",
    "reversibleHistory",
  ]);
  const sourceReferences = parseBoundedArray(
    record.sourceReferences,
    `${path}.sourceReferences`,
    parseSourceReference,
  );
  assertUnique(
    sourceReferences,
    (source) => source.id,
    `${path}.sourceReferences`,
    "source IDs",
  );
  const reversibleHistory = parseBoundedArray(
    record.reversibleHistory,
    `${path}.reversibleHistory`,
    parseReversibleHistoryEntry,
  );
  assertUnique(
    reversibleHistory,
    (entry) => entry.id,
    `${path}.reversibleHistory`,
    "history IDs",
  );

  return {
    scopeLabels: parseLabelArray(record.scopeLabels, `${path}.scopeLabels`),
    filterLabels: parseLabelArray(record.filterLabels, `${path}.filterLabels`),
    assumptionLabels: parseLabelArray(record.assumptionLabels, `${path}.assumptionLabels`),
    unresolvedLabels: parseLabelArray(record.unresolvedLabels, `${path}.unresolvedLabels`),
    lastCompletedAction: record.lastCompletedAction === null
      ? null
      : parseCompletedAction(record.lastCompletedAction, `${path}.lastCompletedAction`),
    nextIntendedAction: record.nextIntendedAction === null
      ? null
      : parseAction(record.nextIntendedAction, `${path}.nextIntendedAction`),
    sourceReferences,
    pendingApprovalIds: parseIdentifierArray(
      record.pendingApprovalIds,
      `${path}.pendingApprovalIds`,
    ),
    reversibleHistory,
  };
}

function parseAction(value: unknown, path: string): ContextCapsuleV1["continuity"]["nextIntendedAction"] & {} {
  const record = exactRecord(value, path, ["id", "label"]);
  return {
    id: parseContextCapsulePersistenceIdentifier(record.id, `${path}.id`),
    label: requireLabel(record.label, `${path}.label`),
  };
}

function parseCompletedAction(
  value: unknown,
  path: string,
): NonNullable<ContextCapsuleV1["continuity"]["lastCompletedAction"]> {
  const record = exactRecord(value, path, ["id", "label", "completedAt"]);
  return {
    id: parseContextCapsulePersistenceIdentifier(record.id, `${path}.id`),
    label: requireLabel(record.label, `${path}.label`),
    completedAt: record.completedAt === null
      ? null
      : requireTimestamp(record.completedAt, `${path}.completedAt`),
  };
}

function parseSourceReference(
  value: unknown,
  path: string,
): ContextCapsuleV1["continuity"]["sourceReferences"][number] {
  const record = exactRecord(value, path, ["id", "label"]);
  return {
    id: parseContextCapsulePersistenceIdentifier(record.id, `${path}.id`),
    label: requireLabel(record.label, `${path}.label`),
  };
}

function parseReversibleHistoryEntry(
  value: unknown,
  path: string,
): ContextCapsuleV1["continuity"]["reversibleHistory"][number] {
  const record = exactRecord(value, path, [
    "id",
    "actionId",
    "label",
    "completedAt",
    "rollbackId",
    "status",
  ]);
  return {
    id: parseContextCapsulePersistenceIdentifier(record.id, `${path}.id`),
    actionId: parseContextCapsulePersistenceIdentifier(record.actionId, `${path}.actionId`),
    label: requireLabel(record.label, `${path}.label`),
    completedAt: requireTimestamp(record.completedAt, `${path}.completedAt`),
    rollbackId: parseNullableIdentifier(record.rollbackId, `${path}.rollbackId`),
    status: requireEnum(record.status, REVERSIBLE_HISTORY_STATUSES, `${path}.status`),
  };
}

function parseIdentifierArray(value: unknown, path: string): string[] {
  const identifiers = parseBoundedArray(value, path, (item, itemPath) => (
    parseContextCapsulePersistenceIdentifier(item, itemPath)
  ));
  assertUnique(identifiers, (identifier) => identifier, path, "identifiers");
  return identifiers;
}

function parseLabelArray(value: unknown, path: string): string[] {
  const labels = parseBoundedArray(value, path, requireLabel);
  assertUnique(labels, (label) => label, path, "labels");
  return labels;
}

function parseNullableIdentifier(value: unknown, path: string): string | null {
  return value === null ? null : parseContextCapsulePersistenceIdentifier(value, path);
}

function parseNullableLabel(value: unknown, path: string): string | null {
  return value === null ? null : requireLabel(value, path);
}

function parsePersistenceResult<Value>(
  value: unknown,
  path: string,
  parseValue: (value: unknown, path: string) => Value,
): ContextCapsulePersistenceResultV1<Value> {
  const candidate = requireRecord(value, path);
  requireLiteral(
    candidate.persistenceVersion,
    CONTEXT_CAPSULE_PERSISTENCE_VERSION,
    `${path}.persistenceVersion`,
  );
  const ok = requireBoolean(candidate.ok, `${path}.ok`);
  if (ok) {
    const record = exactRecord(candidate, path, ["persistenceVersion", "ok", "value"]);
    return {
      persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
      ok: true,
      value: parseValue(record.value, `${path}.value`),
    };
  }

  const record = exactRecord(candidate, path, ["persistenceVersion", "ok", "error"]);
  return {
    persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
    ok: false,
    error: parsePersistenceError(record.error, `${path}.error`),
  };
}

function parsePersistenceError(value: unknown, path: string): ContextCapsulePersistenceErrorV1 {
  const record = exactRecord(value, path, ["kind", "retryable"]);
  return {
    kind: requireEnum(record.kind, PERSISTENCE_ERROR_KINDS, `${path}.kind`),
    retryable: requireBoolean(record.retryable, `${path}.retryable`),
  };
}

function parseBoundedArray<Value>(
  value: unknown,
  path: string,
  parseItem: (item: unknown, path: string) => Value,
): Value[] {
  if (!Array.isArray(value)) {
    invalid(path, "must be an array");
  }
  if (value.length > DURABLE_CONTEXT_CAPSULE_MAX_ITEMS) {
    invalid(path, `must contain at most ${DURABLE_CONTEXT_CAPSULE_MAX_ITEMS} items`);
  }
  return value.map((item, index) => parseItem(item, `${path}[${index}]`));
}

function parseLimitedArray<Value>(
  value: unknown,
  path: string,
  maximum: number,
  parseItem: (item: unknown, path: string) => Value,
): Value[] {
  if (!Array.isArray(value)) {
    invalid(path, "must be an array");
  }
  if (value.length > maximum) {
    invalid(path, `must contain at most ${maximum} items`);
  }
  return value.map((item, index) => parseItem(item, `${path}[${index}]`));
}

function assertUnique<Value>(
  values: readonly Value[],
  key: (value: Value) => string,
  path: string,
  label: string,
): void {
  const seen = new Set<string>();
  for (const value of values) {
    const identifier = key(value);
    if (seen.has(identifier)) {
      invalid(path, `${label} must be unique`);
    }
    seen.add(identifier);
  }
}

function requireLabel(value: unknown, path: string): string {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
    invalid(path, "must be a non-empty, unpadded label");
  }
  const scalarCount = countUnicodeScalars(value, path);
  if (scalarCount > DURABLE_CONTEXT_CAPSULE_MAX_LABEL_SCALARS) {
    invalid(path, `must contain at most ${DURABLE_CONTEXT_CAPSULE_MAX_LABEL_SCALARS} Unicode scalars`);
  }
  return value;
}

function countUnicodeScalars(value: string, path: string): number {
  let count = 0;
  for (const scalar of value) {
    const codePoint = scalar.codePointAt(0);
    if (codePoint === undefined || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      invalid(path, "must contain valid Unicode scalar values");
    }
    count += 1;
  }
  return count;
}

function assertValidUnicode(value: string, path: string): void {
  countUnicodeScalars(value, path);
}

function requireTimestamp(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    invalid(path, "must be a non-negative safe integer");
  }
  return value as number;
}

function requireBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") {
    invalid(path, "must be a boolean");
  }
  return value;
}

function requireLiteral<const Value extends string | number>(
  value: unknown,
  expected: Value,
  path: string,
): Value {
  if (value !== expected) {
    invalid(path, "uses an unsupported version");
  }
  return expected;
}

function requireEnum<Value extends string>(
  value: unknown,
  allowed: Readonly<Record<Value, true>>,
  path: string,
): Value {
  if (typeof value !== "string" || !Object.prototype.hasOwnProperty.call(allowed, value)) {
    invalid(path, "must use the closed contract vocabulary");
  }
  return value as Value;
}

function exactRecord(
  value: unknown,
  path: string,
  expectedKeys: readonly string[],
): Record<string, unknown> {
  const record = requireRecord(value, path);
  const ownKeys = Reflect.ownKeys(record);
  if (ownKeys.some((key) => typeof key !== "string")) {
    invalid(path, "must not contain symbol fields");
  }
  const keys = ownKeys as string[];
  const expected = new Set(expectedKeys);
  if (keys.some((key) => !expected.has(key))) {
    invalid(path, "contains unsupported fields");
  }
  if (expectedKeys.some((key) => !Object.prototype.hasOwnProperty.call(record, key))) {
    invalid(path, "is missing required fields");
  }
  return record;
}

function requireRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    invalid(path, "must be a plain object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    invalid(path, "must be a plain object");
  }
  return value as Record<string, unknown>;
}

function invalid(path: string, rule: string): never {
  throw new ContextCapsulePersistenceValidationError(path, rule);
}
