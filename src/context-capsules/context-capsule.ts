import type { WorkspaceSession } from "@/workspace/types";
import {
  CONTEXT_CAPSULE_VERSION,
  type BuildResumeBriefOptions,
  type CaptureContextCapsuleOptions,
  type CognitiveOperation,
  type CompletedActionReferenceV1,
  type ContextActionReferenceV1,
  type ContextCapsuleV1,
  type DurableContextCapsuleCriterionKind,
  type DurableContextCapsuleTaskIdentityV1,
  type ContextResumeBriefV1,
  type ReversibleHistoryEntryV1,
  type SourceReferenceV1,
} from "./types";

const operationForMode: Record<WorkspaceSession["mode"], CognitiveOperation> = {
  idle: "orient",
  drafting: "compose",
  reviewing: "compare",
  researching: "investigate",
  composing: "compose",
};

const operationPhrase: Record<CognitiveOperation, string> = {
  orient: "orienting to",
  investigate: "investigating",
  compare: "comparing information for",
  compose: "composing work for",
  sequence: "sequencing work for",
  spatialize: "mapping relationships for",
  monitor: "monitoring",
  commit: "preparing to act on",
};

const durableOperationPhrase: Record<CognitiveOperation, string> = {
  orient: "reviewing",
  investigate: "investigating",
  compare: "comparing",
  compose: "composing",
  sequence: "sequencing",
  spatialize: "mapping",
  monitor: "monitoring",
  commit: "preparing to act on",
};

const durableObjectLabels: Record<
  DurableContextCapsuleTaskIdentityV1["workflowObjectKind"],
  { singular: string; plural: string; workflow: string }
> = {
  decision: { singular: "decision option", plural: "decision options", workflow: "a decision workflow" },
  research_set: { singular: "research item", plural: "research items", workflow: "a research workflow" },
  plan: { singular: "plan", plural: "plans", workflow: "a planning workflow" },
  record: { singular: "record", plural: "records", workflow: "a record workflow" },
  message: { singular: "message", plural: "messages", workflow: "a message workflow" },
  schedule: { singular: "schedule", plural: "schedules", workflow: "a scheduling workflow" },
  case: { singular: "case", plural: "cases", workflow: "a case workflow" },
  dataset: { singular: "dataset", plural: "datasets", workflow: "a data workflow" },
  system: { singular: "system", plural: "systems", workflow: "a system workflow" },
  transaction: { singular: "transaction", plural: "transactions", workflow: "a transaction workflow" },
  artifact: { singular: "artifact", plural: "artifacts", workflow: "an artifact workflow" },
};

const durableCriterionLabels: Record<DurableContextCapsuleCriterionKind, string> = {
  cost: "cost",
  time: "time",
  risk: "risk",
  feasibility: "feasibility",
  quality: "quality",
  status: "status",
  dependency: "dependencies",
  evidence: "evidence",
  stakeholder_input: "stakeholder input",
  other: "other criteria",
};

export function captureContextCapsule(
  session: WorkspaceSession,
  options: CaptureContextCapsuleOptions,
): ContextCapsuleV1 {
  const capturedAt = requireJsonNumber(options.capturedAt, "capturedAt");
  const sessionId = requireIdentifier(session.id, "session.id");
  const surfaces = session.surfaces.map((surface) => ({
    id: requireIdentifier(surface.id, "surface.id"),
    kind: surface.kind,
    role: surface.role,
    zone: surface.zone,
    status: surface.status,
    createdAt: requireJsonNumber(surface.createdAt, `surface ${surface.id} createdAt`),
    updatedAt: requireJsonNumber(surface.updatedAt, `surface ${surface.id} updatedAt`),
  }));

  assertUnique(surfaces.map((surface) => surface.id), "surface IDs");
  if (
    session.primarySurfaceId !== null &&
    !surfaces.some((surface) => surface.id === session.primarySurfaceId)
  ) {
    throw new TypeError("primarySurfaceId must identify a captured surface");
  }

  return {
    version: CONTEXT_CAPSULE_VERSION,
    id:
      options.capsuleId === undefined
        ? `context-capsule:${sessionId}:${capturedAt}`
        : requireIdentifier(options.capsuleId, "capsuleId"),
    capturedAt,
    workspace: {
      sessionId,
      active: session.active,
      primarySurfaceId: session.primarySurfaceId,
      currentGoal: optionalLabel(session.currentGoal),
      mode: session.mode,
      surfaces,
    },
    semantic: {
      operation: options.operation ?? operationForMode[session.mode],
      planId: optionalIdentifier(options.semanticPlanId),
      presentationId: optionalIdentifier(options.presentationId),
      focusedSemanticId: optionalIdentifier(options.focusedSemanticId),
      selectedSemanticIds: uniqueIdentifiers(options.selectedSemanticIds ?? [], "selectedSemanticIds"),
    },
    continuity: {
      scopeLabels: uniqueLabels(options.scopeLabels ?? []),
      filterLabels: uniqueLabels(options.filterLabels ?? []),
      assumptionLabels: uniqueLabels(options.assumptionLabels ?? []),
      unresolvedLabels: uniqueLabels(options.unresolvedLabels ?? []),
      lastCompletedAction: copyCompletedAction(options.lastCompletedAction),
      nextIntendedAction: copyAction(options.nextIntendedAction),
      sourceReferences: copySourceReferences(options.sourceReferences ?? []),
      pendingApprovalIds: uniqueIdentifiers(options.pendingApprovalIds ?? [], "pendingApprovalIds"),
      reversibleHistory: copyReversibleHistory(options.reversibleHistory ?? []),
    },
  };
}

export function restoreWorkspaceSession(capsule: ContextCapsuleV1): WorkspaceSession {
  assertSupportedVersion(capsule);

  return {
    id: capsule.workspace.sessionId,
    active: capsule.workspace.active,
    primarySurfaceId: capsule.workspace.primarySurfaceId,
    surfaces: capsule.workspace.surfaces.map((surface) => ({
      ...surface,
      props: {},
    })),
    currentGoal: capsule.workspace.currentGoal,
    mode: capsule.workspace.mode,
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
}

export function buildResumeBrief(
  capsule: ContextCapsuleV1,
  options: BuildResumeBriefOptions = {},
): ContextResumeBriefV1 {
  assertSupportedVersion(capsule);
  const goal = capsule.workspace.currentGoal;
  const currentWork = capsule.taskIdentity === undefined
    ? goal
      ? `${operationPhrase[capsule.semantic.operation]} "${goal}"`
      : `${operationPhrase[capsule.semantic.operation]} the active workspace`
    : describeDurableTaskIdentity(capsule.semantic.operation, capsule.taskIdentity);
  const sinceThen = optionalLabel(options.sinceThen) ?? "No new changes were recorded";
  const next = optionalLabel(options.next) ?? deriveNextStep(capsule);

  return {
    version: CONTEXT_CAPSULE_VERSION,
    youWere: `You were: ${asSentence(currentWork)}`,
    sinceThen: `Since then: ${asSentence(sinceThen)}`,
    next: `Next: ${asSentence(next)}`,
  };
}

function describeDurableTaskIdentity(
  operation: CognitiveOperation,
  identity: DurableContextCapsuleTaskIdentityV1,
): string {
  const objectLabels = durableObjectLabels[identity.workflowObjectKind];
  const itemPhrase = identity.itemCount === 0
    ? objectLabels.workflow
    : `${identity.hasMore ? "at least " : ""}${identity.itemCount} ${
      identity.itemCount === 1 ? objectLabels.singular : objectLabels.plural
    }`;
  const criterionLabels = identity.criterionKinds.map((kind) => durableCriterionLabels[kind]);
  const criterionPhrase = criterionLabels.length === 0
    ? ""
    : ` by ${formatFixedVocabularyList(criterionLabels)}`;
  return `${durableOperationPhrase[operation]} ${itemPhrase}${criterionPhrase}; source refresh is required`;
}

function formatFixedVocabularyList(values: readonly string[]): string {
  if (values.length === 1) return values[0]!;
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, and ${values.at(-1)}`;
}

/**
 * Reads the bounded resume result written by the store after it reconciles the
 * retained capsule with current approval and source state. The stable
 * `You were` sentence must still match the capsule; only `Since then` and
 * `Next` may contain post-capture reconciliation results.
 */
export function readContextResumeBrief(
  value: unknown,
  capsule: ContextCapsuleV1,
): ContextResumeBriefV1 | null {
  assertSupportedVersion(capsule);
  if (!isPlainRecord(value)) return null;
  const keys = Object.keys(value);
  if (
    keys.length !== 4
    || !["version", "youWere", "sinceThen", "next"].every((key) => keys.includes(key))
    || value.version !== CONTEXT_CAPSULE_VERSION
    || !isBoundedResumeSentence(value.youWere, "You were:")
    || !isBoundedResumeSentence(value.sinceThen, "Since then:")
    || !isBoundedResumeSentence(value.next, "Next:")
  ) {
    return null;
  }

  const baseline = buildResumeBrief(capsule);
  if (value.youWere !== baseline.youWere) return null;

  return {
    version: CONTEXT_CAPSULE_VERSION,
    youWere: value.youWere,
    sinceThen: value.sinceThen,
    next: value.next,
  };
}

function deriveNextStep(capsule: ContextCapsuleV1): string {
  if (capsule.continuity.nextIntendedAction) {
    return capsule.continuity.nextIntendedAction.label;
  }

  const approvalCount = capsule.continuity.pendingApprovalIds.length;
  if (approvalCount === 1) {
    return "Review the pending approval";
  }
  if (approvalCount > 1) {
    return `Review ${approvalCount} pending approvals`;
  }

  const unresolvedCount = capsule.continuity.unresolvedLabels.length;
  if (unresolvedCount === 1) {
    return "Resolve the remaining open question";
  }
  if (unresolvedCount > 1) {
    return `Resolve ${unresolvedCount} open questions`;
  }

  return "Continue from the restored surface";
}

function copyAction(value: ContextActionReferenceV1 | null | undefined): ContextActionReferenceV1 | null {
  if (!value) return null;
  return {
    id: requireIdentifier(value.id, "action.id"),
    label: requireLabel(value.label, "action.label"),
  };
}

function copyCompletedAction(
  value: CompletedActionReferenceV1 | null | undefined,
): CompletedActionReferenceV1 | null {
  if (!value) return null;
  return {
    ...copyAction(value)!,
    completedAt:
      value.completedAt === null
        ? null
        : requireJsonNumber(value.completedAt, "lastCompletedAction.completedAt"),
  };
}

function copySourceReferences(values: readonly SourceReferenceV1[]): SourceReferenceV1[] {
  const seen = new Set<string>();
  const result: SourceReferenceV1[] = [];
  for (const value of values) {
    const id = requireIdentifier(value.id, "sourceReference.id");
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({ id, label: requireLabel(value.label, "sourceReference.label") });
  }
  return result;
}

function copyReversibleHistory(values: readonly ReversibleHistoryEntryV1[]): ReversibleHistoryEntryV1[] {
  const seen = new Set<string>();
  const result: ReversibleHistoryEntryV1[] = [];
  for (const value of values) {
    const id = requireIdentifier(value.id, "reversibleHistory.id");
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      actionId: requireIdentifier(value.actionId, "reversibleHistory.actionId"),
      label: requireLabel(value.label, "reversibleHistory.label"),
      completedAt: requireJsonNumber(value.completedAt, "reversibleHistory.completedAt"),
      rollbackId: optionalIdentifier(value.rollbackId),
      status: value.status,
    });
  }
  return result;
}

function uniqueIdentifiers(values: readonly string[], field: string): string[] {
  const result = values.map((value) => requireIdentifier(value, field));
  return [...new Set(result)];
}

function uniqueLabels(values: readonly string[]): string[] {
  const result = values.map((value) => requireLabel(value, "unresolvedLabel"));
  return [...new Set(result)];
}

function assertUnique(values: readonly string[], field: string): void {
  if (new Set(values).size !== values.length) {
    throw new TypeError(`${field} must be unique`);
  }
}

function requireIdentifier(value: string, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${field} must be a non-empty string`);
  }
  return value;
}

function optionalIdentifier(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return requireIdentifier(value, "identifier");
}

function requireLabel(value: string, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${field} must be a non-empty string`);
  }
  return value.trim();
}

function optionalLabel(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.trim().length === 0) return null;
  return value.trim();
}

function requireJsonNumber(value: number, field: string): number {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${field} must be a finite number`);
  }
  return value;
}

function isBoundedResumeSentence<Prefix extends "You were:" | "Since then:" | "Next:">(
  value: unknown,
  prefix: Prefix,
): value is `${Prefix} ${string}` {
  return typeof value === "string"
    && value.startsWith(`${prefix} `)
    && value.length > prefix.length + 1
    && value.length <= 640
    && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function asSentence(value: string): string {
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

function assertSupportedVersion(capsule: ContextCapsuleV1): void {
  if (capsule.version !== CONTEXT_CAPSULE_VERSION) {
    throw new TypeError(`Unsupported context capsule version: ${String(capsule.version)}`);
  }
}
