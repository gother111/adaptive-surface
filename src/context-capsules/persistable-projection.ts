import {
  DURABLE_CONTEXT_CAPSULE_MAX_CRITERION_KINDS,
  DURABLE_CONTEXT_CAPSULE_MAX_ITEMS,
  DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES,
  parseContextCapsulePersistenceIdentifier,
  parsePersistableContextCapsuleV1,
} from "./persistence-validation";
import type { ContextRequirement, ObjectiveKind } from "@/objectives/objective-types";
import {
  WORKFLOW_OBJECT_TYPES,
  type CompilerComparisonV1,
  type ComparisonCriterionV1,
  type WorkflowObjectType,
} from "@/surface-compiler/contracts";
import type { ContextCapsuleV1 } from "./types";
import {
  DURABLE_CONTEXT_CAPSULE_CRITERION_KINDS,
  type DurableContextCapsuleCriterionKind,
} from "./types";

const textEncoder = new TextEncoder();

type ContextSourceKind = ContextRequirement["source"];

export interface PersistableContextCapsuleProjectionHints {
  objectiveKind?: ObjectiveKind | null;
  contextSources?: readonly ContextSourceKind[];
  /** Typed workflow output from the compiler adapter; arbitrary object labels are never accepted. */
  compilerWorkflowObjectKind?: WorkflowObjectType | null;
  /** Validated semantic-object count. The durable projection clamps it and derives `hasMore`. */
  compilerItemCount?: number | null;
  /** Validated comparison metadata. Only IDs and value types are classified into closed enums. */
  compilerComparison?: CompilerComparisonV1 | null;
  /** App-generated same-launch capture UUID; never derive this from source data. */
  captureInstanceId?: string | null;
}

const objectiveGoalLabels: Record<ObjectiveKind, string> = {
  draft_email: "Prepare an email",
  reply_to_email: "Prepare an email reply",
  summarize_email_or_thread: "Review email context",
  show_calendar: "Review the calendar",
  schedule_meeting: "Plan a meeting",
  prepare_meeting: "Prepare for a meeting",
  search_notes: "Find notes",
  summarize_notes: "Review notes",
  create_reminder: "Prepare a reminder",
  show_reminders: "Review reminders",
  search_files: "Find files",
  summarize_file: "Review a file",
  analyze_file_or_table: "Analyze structured information",
  create_chart: "Visualize structured information",
  catch_up: "Catch up on current work",
  create_decision_brief: "Prepare a decision",
  create_status_report: "Review current status",
  compare_options: "Compare options",
  compare_mail_action_groups: "Compare mail priorities",
  quick_note: "Compose a note",
  unknown: "Continue the active workflow",
};

const objectiveNextActionLabels: Record<ObjectiveKind, string> = {
  draft_email: "mail draft",
  reply_to_email: "mail draft",
  summarize_email_or_thread: "Review the summary",
  show_calendar: "Review the calendar",
  schedule_meeting: "Review the meeting plan",
  prepare_meeting: "Continue meeting preparation",
  search_notes: "Review note results",
  summarize_notes: "Review the note summary",
  create_reminder: "Review the reminder",
  show_reminders: "Review reminders",
  search_files: "Review file results",
  summarize_file: "Review the file summary",
  analyze_file_or_table: "Review the analysis",
  create_chart: "Review the visualization",
  catch_up: "Review the catch-up summary",
  create_decision_brief: "Review the decision brief",
  create_status_report: "Review the status report",
  compare_options: "Review the comparison",
  compare_mail_action_groups: "Review mail priorities",
  quick_note: "Review the note",
  unknown: "Continue from the restored surface",
};

const operationGoalLabels: Record<ContextCapsuleV1["semantic"]["operation"], string> = {
  orient: "Review the active workspace",
  investigate: "Investigate available information",
  compare: "Compare available information",
  compose: "Compose the current artifact",
  sequence: "Organize the current workflow",
  spatialize: "Map current relationships",
  monitor: "Monitor current status",
  commit: "Review and confirm the next action",
};

const operationNextActionLabels: Record<ContextCapsuleV1["semantic"]["operation"], string> = {
  orient: "Continue from the restored surface",
  investigate: "Review available evidence",
  compare: "Review the comparison",
  compose: "Continue composing",
  sequence: "Review the next workflow step",
  spatialize: "Review the relationship map",
  monitor: "Review current exceptions",
  commit: "Review and confirm the next action",
};

const contextSourceLabels: Record<ContextSourceKind, string> = {
  mail: "Mail",
  calendar: "Calendar",
  notes: "Notes",
  reminders: "Reminders",
  files: "Files",
  surface: "Workspace surface",
  manual: "User-provided context",
};

const contextSourceKinds = new Set<ContextSourceKind>(
  Object.keys(contextSourceLabels) as ContextSourceKind[],
);
const objectiveKinds = new Set<ObjectiveKind>(
  Object.keys(objectiveGoalLabels) as ObjectiveKind[],
);
const workflowObjectKinds = new Set<WorkflowObjectType>(WORKFLOW_OBJECT_TYPES);
/** Exact semantic IDs emitted by app-owned comparison schemas. Custom IDs never get classified. */
const trustedCriterionKindById: Readonly<Record<string, DurableContextCapsuleCriterionKind>> = {
  cost: "cost",
  time: "time",
  deadline: "time",
  feasibility: "feasibility",
  quality: "quality",
  status: "status",
  dependency: "dependency",
  evidence: "evidence",
  stakeholder_input: "stakeholder_input",
};
const workflowObjectKindByObjective: Record<ObjectiveKind, WorkflowObjectType> = {
  draft_email: "message",
  reply_to_email: "message",
  summarize_email_or_thread: "research_set",
  show_calendar: "schedule",
  schedule_meeting: "schedule",
  prepare_meeting: "plan",
  search_notes: "research_set",
  summarize_notes: "research_set",
  create_reminder: "record",
  show_reminders: "record",
  search_files: "research_set",
  summarize_file: "research_set",
  analyze_file_or_table: "dataset",
  create_chart: "dataset",
  catch_up: "record",
  create_decision_brief: "decision",
  create_status_report: "record",
  compare_options: "decision",
  compare_mail_action_groups: "decision",
  quick_note: "artifact",
  unknown: "artifact",
};
const contextSourceAliases = new Map<string, ContextSourceKind>(
  Object.keys(contextSourceLabels).map((source) => [source, source as ContextSourceKind]),
);

/**
 * Projects a same-launch semantic capsule into the deliberately smaller
 * durable V1 envelope. Exact renderable workspace state remains owned by the
 * separate in-memory runtime snapshot.
 */
export function preparePersistableContextCapsuleV1(
  capsule: ContextCapsuleV1,
  hints: PersistableContextCapsuleProjectionHints = {},
): ContextCapsuleV1 {
  const capturedAt = safeTimestamp(capsule.capturedAt);
  const checkpointSuffix = readCheckpointSuffix(capsule.id);
  const captureUuid = checkpointSuffix === null ? readUuid(hints.captureInstanceId) : null;
  const capsuleId = parseContextCapsulePersistenceIdentifier(
    checkpointSuffix === null
      ? captureUuid === null
        ? `context-capsule:durable:${capturedAt}`
        : `context-capsule:durable:${captureUuid}`
      : `context-capsule:checkpoint:${checkpointSuffix}`,
    "$.id",
  );
  const sessionId = parseContextCapsulePersistenceIdentifier(
    checkpointSuffix === null
      ? captureUuid === null
        ? `workspace:durable:${capturedAt}`
        : `workspace:durable:${captureUuid}`
      : `workspace:durable-checkpoint:${checkpointSuffix}`,
    "$.workspace.sessionId",
  );
  const selectedSurfaces = selectPersistableSurfaces(capsule);
  const surfaceIdAliases = new Map<string, string>();
  const surfaces = selectedSurfaces.map((surface, index) => {
    const id = `surface:durable:${index + 1}`;
    surfaceIdAliases.set(surface.id, id);
    return { ...surface, id };
  });
  const primarySurfaceId = capsule.workspace.primarySurfaceId === null
    ? null
    : surfaceIdAliases.get(capsule.workspace.primarySurfaceId) ?? null;
  const existingTaskIdentity = readExistingTaskIdentity(capsule);
  const objectiveKind = readObjectiveKind(hints.objectiveKind)
    ?? existingTaskIdentity?.objectiveKind
    ?? "unknown";
  const contextSources = readContextSources(
    hints.contextSources ?? existingTaskIdentity?.sourceKinds,
  );

  const projected: ContextCapsuleV1 = {
    version: capsule.version,
    id: capsuleId,
    capturedAt,
    taskIdentity: projectTaskIdentity(
      objectiveKind,
      contextSources,
      hints,
      existingTaskIdentity,
    ),
    workspace: {
      sessionId,
      active: capsule.workspace.active,
      primarySurfaceId,
      currentGoal: objectiveKind === "unknown"
        ? operationGoalLabels[capsule.semantic.operation]
        : objectiveGoalLabels[objectiveKind],
      mode: capsule.workspace.mode,
      surfaces,
    },
    semantic: {
      operation: capsule.semantic.operation,
      planId: null,
      presentationId: aliasSurfaceIdentifier(capsule.semantic.presentationId, surfaceIdAliases),
      focusedSemanticId: aliasSurfaceIdentifier(capsule.semantic.focusedSemanticId, surfaceIdAliases),
      selectedSemanticIds: aliasSelectedSurfaceIdentifiers(
        capsule.semantic.selectedSemanticIds,
        surfaceIdAliases,
      ),
    },
    continuity: projectContinuity(
      capsule.continuity,
      capsule.semantic.operation,
      objectiveKind,
      contextSources,
    ),
  };

  return parsePersistableContextCapsuleV1(fitPlaintextBudget(projected));
}

function selectPersistableSurfaces(
  capsule: ContextCapsuleV1,
): ContextCapsuleV1["workspace"]["surfaces"] {
  const seen = new Set<string>();
  const candidates = capsule.workspace.surfaces.flatMap((surface, index) => {
    if (!isPersistableIdentifier(surface.id) || seen.has(surface.id)) return [];
    seen.add(surface.id);
    return [{
      index,
      surface: {
        ...surface,
        createdAt: safeTimestamp(surface.createdAt),
        updatedAt: safeTimestamp(surface.updatedAt),
      },
    }];
  });

  if (candidates.length <= DURABLE_CONTEXT_CAPSULE_MAX_ITEMS) {
    return candidates.map(({ surface }) => surface);
  }

  const selectedSemanticIds = new Set(capsule.semantic.selectedSemanticIds);
  const selected = [...candidates]
    .sort((left, right) => {
      const priorityDifference = surfaceRetentionPriority(
        left.surface,
        capsule.workspace.primarySurfaceId,
        capsule.semantic.focusedSemanticId,
        selectedSemanticIds,
      ) - surfaceRetentionPriority(
        right.surface,
        capsule.workspace.primarySurfaceId,
        capsule.semantic.focusedSemanticId,
        selectedSemanticIds,
      );
      return priorityDifference || left.index - right.index;
    })
    .slice(0, DURABLE_CONTEXT_CAPSULE_MAX_ITEMS)
    .sort((left, right) => left.index - right.index);

  return selected.map(({ surface }) => surface);
}

function surfaceRetentionPriority(
  surface: ContextCapsuleV1["workspace"]["surfaces"][number],
  primarySurfaceId: string | null,
  focusedSemanticId: string | null,
  selectedSemanticIds: ReadonlySet<string>,
): number {
  if (surface.id === primarySurfaceId) return 0;
  if (surface.id === focusedSemanticId) return 1;
  if (selectedSemanticIds.has(surface.id)) return 2;
  if (surface.role === "supporting" && surface.status === "active") return 3;
  if (surface.role === "supporting" && surface.status !== "hidden") return 4;
  if (surface.role !== "debug" && surface.status !== "hidden") return 5;
  if (surface.role !== "debug") return 6;
  return 7;
}

function projectContinuity(
  continuity: ContextCapsuleV1["continuity"],
  operation: ContextCapsuleV1["semantic"]["operation"],
  objectiveKind: ObjectiveKind | null,
  contextSources: readonly ContextSourceKind[],
): ContextCapsuleV1["continuity"] {
  return {
    scopeLabels: continuity.scopeLabels.length > 0 ? ["Workspace scope retained"] : [],
    filterLabels: continuity.filterLabels.length > 0 ? ["Filters were active"] : [],
    assumptionLabels: continuity.assumptionLabels.length > 0 ? ["Assumptions need review"] : [],
    unresolvedLabels: continuity.unresolvedLabels.length > 0 ? ["Open questions remain"] : [],
    lastCompletedAction: projectCompletedAction(continuity.lastCompletedAction),
    nextIntendedAction: projectAction(continuity.nextIntendedAction, operation, objectiveKind),
    sourceReferences: projectSourceReferences(contextSources),
    pendingApprovalIds: continuity.pendingApprovalIds
      .slice(0, DURABLE_CONTEXT_CAPSULE_MAX_ITEMS)
      .map((_, index) => `approval:durable:${index + 1}`),
    reversibleHistory: projectReversibleHistory(continuity.reversibleHistory),
  };
}

function projectAction(
  action: ContextCapsuleV1["continuity"]["nextIntendedAction"],
  operation: ContextCapsuleV1["semantic"]["operation"],
  objectiveKind: ObjectiveKind | null,
): ContextCapsuleV1["continuity"]["nextIntendedAction"] {
  if (!action) return null;
  return {
    id: "action:durable:next",
    label: objectiveKind === null
      ? operationNextActionLabels[operation]
      : objectiveNextActionLabels[objectiveKind],
  };
}

function projectCompletedAction(
  action: ContextCapsuleV1["continuity"]["lastCompletedAction"],
): ContextCapsuleV1["continuity"]["lastCompletedAction"] {
  if (!action) return null;
  return {
    id: "action:durable:completed",
    label: "Previous step completed",
    completedAt: action.completedAt === null ? null : safeTimestamp(action.completedAt),
  };
}

function projectSourceReferences(
  sourceKinds: readonly ContextSourceKind[],
): ContextCapsuleV1["continuity"]["sourceReferences"] {
  return sourceKinds.slice(0, DURABLE_CONTEXT_CAPSULE_MAX_ITEMS).map((source) => ({
    id: `source:durable:${source}`,
    label: contextSourceLabels[source],
  }));
}

function projectReversibleHistory(
  entries: ContextCapsuleV1["continuity"]["reversibleHistory"],
): ContextCapsuleV1["continuity"]["reversibleHistory"] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => right.entry.completedAt - left.entry.completedAt || left.index - right.index)
    .slice(0, DURABLE_CONTEXT_CAPSULE_MAX_ITEMS)
    .sort((left, right) => left.index - right.index)
    .map(({ entry }, index) => ({
      id: `history:durable:${index + 1}`,
      actionId: `action:durable:history:${index + 1}`,
      label: "Reversible action",
      completedAt: safeTimestamp(entry.completedAt),
      rollbackId: entry.rollbackId === null ? null : `rollback:durable:${index + 1}`,
      status: entry.status,
    }));
}

function readCheckpointSuffix(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const prefix = "context-capsule:checkpoint:";
  if (!value.startsWith(prefix)) return null;
  const suffix = value.slice(prefix.length);
  if (suffix.length !== 16) return null;
  for (const character of suffix) {
    if (!(character >= "0" && character <= "9") && !(character >= "a" && character <= "f")) {
      return null;
    }
  }
  return suffix;
}

function readUuid(value: unknown): string | null {
  if (typeof value !== "string" || value.length !== 36) return null;
  const candidate = value;
  const hyphenIndexes = new Set([8, 13, 18, 23]);
  for (let index = 0; index < candidate.length; index += 1) {
    const character = candidate[index]!;
    if (hyphenIndexes.has(index)) {
      if (character !== "-") return null;
      continue;
    }
    const lower = character.toLowerCase();
    if (!(lower >= "0" && lower <= "9") && !(lower >= "a" && lower <= "f")) {
      return null;
    }
  }
  return candidate.toLowerCase();
}

function readObjectiveKind(value: ObjectiveKind | null | undefined): ObjectiveKind | null {
  return typeof value === "string" && objectiveKinds.has(value as ObjectiveKind)
    ? value as ObjectiveKind
    : null;
}

function readContextSources(
  hintedSources: readonly ContextSourceKind[] | undefined,
): ContextSourceKind[] {
  const candidates: unknown[] = hintedSources === undefined ? [] : [...hintedSources];
  const seen = new Set<ContextSourceKind>();
  const sources: ContextSourceKind[] = [];

  for (const candidate of candidates) {
    const source = typeof candidate === "string"
      ? contextSourceAliases.get(candidate) ?? null
      : null;
    if (source === null || !contextSourceKinds.has(source) || seen.has(source)) continue;
    seen.add(source);
    sources.push(source);
    if (sources.length >= DURABLE_CONTEXT_CAPSULE_MAX_ITEMS) break;
  }

  return sources;
}

function projectTaskIdentity(
  objectiveKind: ObjectiveKind,
  sourceKinds: readonly ContextSourceKind[],
  hints: PersistableContextCapsuleProjectionHints,
  existing: NonNullable<ContextCapsuleV1["taskIdentity"]> | null,
): NonNullable<ContextCapsuleV1["taskIdentity"]> {
  const workflowObjectKind = readWorkflowObjectKind(hints.compilerWorkflowObjectKind)
    ?? existing?.workflowObjectKind
    ?? workflowObjectKindByObjective[objectiveKind];
  const rawItemCount = readCompilerItemCount(
    hints.compilerItemCount,
    hints.compilerComparison,
    existing,
  );

  return {
    workflowObjectKind,
    objectiveKind,
    itemCount: Math.min(rawItemCount, DURABLE_CONTEXT_CAPSULE_MAX_ITEMS),
    hasMore: rawItemCount > DURABLE_CONTEXT_CAPSULE_MAX_ITEMS,
    criterionKinds: readCriterionKinds(hints.compilerComparison, existing),
    sourceKinds: [...sourceKinds],
    resumeMode: "orientation_requires_refresh",
  };
}

function readWorkflowObjectKind(value: unknown): WorkflowObjectType | null {
  return typeof value === "string" && workflowObjectKinds.has(value as WorkflowObjectType)
    ? value as WorkflowObjectType
    : null;
}

function readCompilerItemCount(
  candidate: unknown,
  comparison: CompilerComparisonV1 | null | undefined,
  existing: NonNullable<ContextCapsuleV1["taskIdentity"]> | null,
): number {
  if (Number.isSafeInteger(candidate) && (candidate as number) >= 0) {
    return candidate as number;
  }
  if (Array.isArray(comparison?.alternatives)) return comparison.alternatives.length;
  if (comparison === undefined && existing !== null) {
    return existing.hasMore
      ? DURABLE_CONTEXT_CAPSULE_MAX_ITEMS + 1
      : existing.itemCount;
  }
  return 0;
}

function readCriterionKinds(
  comparison: CompilerComparisonV1 | null | undefined,
  existing: NonNullable<ContextCapsuleV1["taskIdentity"]> | null,
): DurableContextCapsuleCriterionKind[] {
  if (comparison === undefined && existing !== null) return [...existing.criterionKinds];
  if (!Array.isArray(comparison?.criteria)) return [];
  const observed = new Set<DurableContextCapsuleCriterionKind>();
  for (const criterion of comparison.criteria) {
    observed.add(classifyCriterionKind(criterion));
  }
  return DURABLE_CONTEXT_CAPSULE_CRITERION_KINDS
    .filter((kind) => observed.has(kind))
    .slice(0, DURABLE_CONTEXT_CAPSULE_MAX_CRITERION_KINDS);
}

function classifyCriterionKind(
  criterion: Pick<ComparisonCriterionV1, "id" | "valueType">,
): DurableContextCapsuleCriterionKind {
  if (criterion.valueType === "risk") return "risk";
  if (criterion.valueType === "date") return "time";
  return typeof criterion.id === "string"
    ? trustedCriterionKindById[criterion.id] ?? "other"
    : "other";
}

function readExistingTaskIdentity(
  capsule: ContextCapsuleV1,
): NonNullable<ContextCapsuleV1["taskIdentity"]> | null {
  if (capsule.taskIdentity === undefined) return null;
  try {
    return parsePersistableContextCapsuleV1(capsule).taskIdentity ?? null;
  } catch {
    return null;
  }
}

function aliasSurfaceIdentifier(
  identifier: string | null,
  aliases: ReadonlyMap<string, string>,
): string | null {
  return identifier === null ? null : aliases.get(identifier) ?? null;
}

function aliasSelectedSurfaceIdentifiers(
  identifiers: readonly string[],
  aliases: ReadonlyMap<string, string>,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const identifier of identifiers) {
    const alias = aliases.get(identifier);
    if (alias === undefined || seen.has(alias)) continue;
    seen.add(alias);
    result.push(alias);
    if (result.length >= DURABLE_CONTEXT_CAPSULE_MAX_ITEMS) break;
  }
  return result;
}

function isPersistableIdentifier(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    parseContextCapsulePersistenceIdentifier(value);
    return true;
  } catch {
    return false;
  }
}

function safeTimestamp(value: number): number {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function fitPlaintextBudget(capsule: ContextCapsuleV1): ContextCapsuleV1 {
  if (serializedByteLength(capsule) > DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES) {
    throw new TypeError("The closed-vocabulary Context Capsule projection exceeded its plaintext budget.");
  }
  return capsule;
}

function serializedByteLength(value: ContextCapsuleV1): number {
  return textEncoder.encode(JSON.stringify(value)).byteLength;
}
