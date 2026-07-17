import { History } from "lucide-react";
import type { ReactNode } from "react";
import {
  CONTEXT_CAPSULE_VERSION,
  parsePersistableContextCapsuleV1,
  type ContextCapsuleV1,
  type ContextResumeBriefV1,
} from "@/context-capsules";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import type { SurfaceInstance } from "@/workspace/types";

const MAX_CAPSULE_SURFACES = 64;
const MAX_CAPSULE_REFERENCES = 64;

const COGNITIVE_OPERATIONS = new Set([
  "orient",
  "investigate",
  "compare",
  "compose",
  "sequence",
  "spatialize",
  "monitor",
  "commit",
]);
const WORKSPACE_MODES = new Set([
  "idle",
  "drafting",
  "reviewing",
  "researching",
  "composing",
]);
const SURFACE_KINDS = new Set([
  "email_draft",
  "calendar",
  "mail",
  "notes",
  "reminders",
  "files",
  "document",
  "table",
  "chart",
  "intent_debug",
  "capability_status",
  "email_list",
  "email_detail",
  "email_dashboard",
  "calendar_day",
  "reminder_list",
  "notes_list",
  "note_detail",
  "contacts",
  "file_detail",
  "search_results",
  "command_error",
  "unsupported_context",
  "approval",
]);
const SURFACE_ROLES = new Set(["primary", "supporting", "temporary", "debug"]);
const SURFACE_ZONES = new Set([
  "leftRail",
  "rightRail",
  "bottomDock",
  "main",
  "left",
  "right",
  "top_left",
  "bottom_left",
  "bottom",
  "overlay",
]);
const SURFACE_STATUSES = new Set(["active", "collapsed", "hidden"]);
const REVERSIBLE_HISTORY_STATUSES = new Set([
  "available",
  "used",
  "expired",
  "unavailable",
]);

export interface CompiledResumeSummaryModel {
  capsuleId: string;
  semanticBaseId: string;
  focalSurfaceId: string;
  orientationOnly: boolean;
  reason: string;
  density: CompiledSurfacePlanV1["density"];
  previousState: string;
  changesSinceCapture: string;
  nextStep: string;
}

/**
 * Binds a resume summary only to the retained capsule that exactly describes
 * the restored focal surface. The compiler can choose this representation,
 * but neither plan text nor arbitrary recent context is treated as resume
 * evidence.
 */
export function selectCompiledResumeSummary(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
  capsule: ContextCapsuleV1 | null,
  brief: ContextResumeBriefV1 | null,
): CompiledResumeSummaryModel | null {
  if (
    capsule === null
    || brief === null
    || surface.status !== "active"
    || plan.representation.kind !== "resume_summary"
    || plan.cognitiveGrammar !== "orient"
    || plan.focalObjectId !== surface.id
    || !isUsableResumeCapsule(capsule, surface, plan)
  ) {
    return null;
  }

  const semanticBaseId = `resume-summary:${stableTextHash(capsule.id)}`;
  return {
    capsuleId: capsule.id,
    semanticBaseId,
    focalSurfaceId: surface.id,
    orientationOnly: capsule.taskIdentity !== undefined,
    reason: plan.representation.reason,
    density: plan.density,
    previousState: brief.youWere,
    changesSinceCapture: brief.sinceThen,
    nextStep: brief.next,
  };
}

export function CompiledResumeSummary({
  model,
  children,
}: {
  model: CompiledResumeSummaryModel;
  children: ReactNode;
}) {
  const headingId = `${model.semanticBaseId}:heading`;
  const compact = model.density === "dense";
  const items = [
    {
      id: `${model.semanticBaseId}:previous-state`,
      label: "Previous state",
      value: model.previousState,
    },
    {
      id: `${model.semanticBaseId}:changes-since-capture`,
      label: "Changes since capture",
      value: model.changesSinceCapture,
    },
    {
      id: `${model.semanticBaseId}:next-step`,
      label: "Recommended next step",
      value: model.nextStep,
    },
  ];

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto"
      data-compiler-representation="resume_summary"
      data-workspace-representation-renderer="compiled_resume_summary"
      data-context-capsule-id={model.capsuleId}
    >
      <section
        aria-labelledby={headingId}
        className={`surface-panel shrink-0 ${compact ? "p-3" : "p-4 sm:p-5"}`}
      >
        <header className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <History aria-hidden="true" className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Resume brief
            </p>
            <h2 id={headingId} className="mt-1 text-sm font-semibold text-foreground">
              Context restored
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{model.reason}</p>
          </div>
        </header>

        <dl className={`grid ${compact ? "mt-3 gap-2" : "mt-4 gap-3 lg:grid-cols-3"}`}>
          {items.map((item) => (
            <div
              key={item.id}
              data-semantic-id={item.id}
              className="surface-row min-w-0 p-3 text-start"
            >
              <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                {item.label}
              </dt>
              <dd className="mt-1 break-words text-sm leading-5 text-foreground">{item.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div
        role="region"
        aria-label={model.orientationOnly ? "Saved context orientation" : "Restored focal surface"}
        className="min-h-[420px] flex-1"
        data-restored-focal-surface-id={model.focalSurfaceId}
      >
        {model.orientationOnly ? (
          <section
            className="surface-panel flex min-h-[420px] flex-col justify-center p-5 sm:min-h-[520px] sm:p-8"
            data-durable-context-orientation="true"
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Live details are closed
            </p>
            <h3 className="mt-2 text-base font-semibold text-foreground">
              Refresh sources before returning to the work
            </h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              Permission was checked for this saved orientation, but source freshness was not.
              Use the command bar to refresh the permitted sources before relying on live details.
            </p>
          </section>
        ) : children}
      </div>
    </div>
  );
}

function isUsableResumeCapsule(
  value: unknown,
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): value is ContextCapsuleV1 {
  if (!isPlainRecord(value)) return false;
  const hasDurableTaskIdentity = Object.prototype.hasOwnProperty.call(value, "taskIdentity");
  const rootKeys = [
    "version",
    "id",
    "capturedAt",
    ...(hasDurableTaskIdentity ? ["taskIdentity"] : []),
    "workspace",
    "semantic",
    "continuity",
  ];
  if (!hasExactKeys(value, rootKeys)) return false;
  if (hasDurableTaskIdentity) {
    try {
      parsePersistableContextCapsuleV1(value);
    } catch {
      return false;
    }
  }

  if (
    value.version !== CONTEXT_CAPSULE_VERSION
    || !isStableId(value.id)
    || !isFiniteTimestamp(value.capturedAt)
    || !isPlainRecord(value.workspace)
    || !hasExactKeys(value.workspace, [
      "sessionId",
      "active",
      "primarySurfaceId",
      "currentGoal",
      "mode",
      "surfaces",
    ])
    || value.workspace.active !== true
    || value.workspace.sessionId !== plan.sessionId
    || value.workspace.primarySurfaceId !== surface.id
    || !isOptionalBoundedLabel(value.workspace.currentGoal)
    || !isEnumValue(value.workspace.mode, WORKSPACE_MODES)
    || !Array.isArray(value.workspace.surfaces)
    || value.workspace.surfaces.length === 0
    || value.workspace.surfaces.length > MAX_CAPSULE_SURFACES
    || !isPlainRecord(value.semantic)
    || !hasExactKeys(value.semantic, [
      "operation",
      "planId",
      "presentationId",
      "focusedSemanticId",
      "selectedSemanticIds",
    ])
    || !isEnumValue(value.semantic.operation, COGNITIVE_OPERATIONS)
    || !isOptionalStableId(value.semantic.planId)
    || value.semantic.presentationId !== surface.id
    || !isOptionalStableId(value.semantic.focusedSemanticId)
    || !isUniqueIdArray(value.semantic.selectedSemanticIds)
    || !isValidContinuity(value.continuity)
  ) {
    return false;
  }

  if (
    value.workspace.currentGoal !== null
    && value.workspace.currentGoal.trim() !== plan.goal.label
  ) {
    return false;
  }

  const surfaceIds = new Set<string>();
  let matchingSurfaceCount = 0;
  for (const capsuleSurface of value.workspace.surfaces) {
    if (!isValidCapsuleSurface(capsuleSurface) || surfaceIds.has(capsuleSurface.id)) {
      return false;
    }
    surfaceIds.add(capsuleSurface.id);
    if (capsuleSurface.id === surface.id) {
      matchingSurfaceCount += 1;
      if (
        capsuleSurface.kind !== surface.kind
        || capsuleSurface.role !== surface.role
        || capsuleSurface.zone !== surface.zone
        || capsuleSurface.status !== surface.status
        || capsuleSurface.createdAt !== surface.createdAt
        || capsuleSurface.updatedAt !== surface.updatedAt
      ) {
        return false;
      }
    }
  }
  return matchingSurfaceCount === 1;
}

function isValidCapsuleSurface(value: unknown): value is ContextCapsuleV1["workspace"]["surfaces"][number] {
  return isPlainRecord(value)
    && hasExactKeys(value, ["id", "kind", "role", "zone", "status", "createdAt", "updatedAt"])
    && isStableId(value.id)
    && isEnumValue(value.kind, SURFACE_KINDS)
    && isEnumValue(value.role, SURFACE_ROLES)
    && isEnumValue(value.zone, SURFACE_ZONES)
    && isEnumValue(value.status, SURFACE_STATUSES)
    && isFiniteTimestamp(value.createdAt)
    && isFiniteTimestamp(value.updatedAt);
}

function isValidContinuity(value: unknown): value is ContextCapsuleV1["continuity"] {
  if (
    !isPlainRecord(value)
    || !hasExactKeys(value, [
      "scopeLabels",
      "filterLabels",
      "assumptionLabels",
      "unresolvedLabels",
      "lastCompletedAction",
      "nextIntendedAction",
      "sourceReferences",
      "pendingApprovalIds",
      "reversibleHistory",
    ])
    || !isUniqueLabelArray(value.scopeLabels)
    || !isUniqueLabelArray(value.filterLabels)
    || !isUniqueLabelArray(value.assumptionLabels)
    || !isUniqueLabelArray(value.unresolvedLabels)
    || !isCompletedAction(value.lastCompletedAction)
    || !isActionReference(value.nextIntendedAction)
    || !isReferenceArray(value.sourceReferences)
    || !isUniqueIdArray(value.pendingApprovalIds)
    || !Array.isArray(value.reversibleHistory)
    || value.reversibleHistory.length > MAX_CAPSULE_REFERENCES
  ) {
    return false;
  }

  const historyIds = new Set<string>();
  for (const entry of value.reversibleHistory) {
    if (
      !isPlainRecord(entry)
      || !hasExactKeys(entry, ["id", "actionId", "label", "completedAt", "rollbackId", "status"])
      || !isStableId(entry.id)
      || historyIds.has(entry.id)
      || !isStableId(entry.actionId)
      || !isBoundedLabel(entry.label)
      || !isFiniteTimestamp(entry.completedAt)
      || !isOptionalStableId(entry.rollbackId)
      || !isEnumValue(entry.status, REVERSIBLE_HISTORY_STATUSES)
    ) {
      return false;
    }
    historyIds.add(entry.id);
  }
  return true;
}

function isActionReference(value: unknown): boolean {
  return value === null
    || (isPlainRecord(value)
      && hasExactKeys(value, ["id", "label"])
      && isStableId(value.id)
      && isBoundedLabel(value.label));
}

function isCompletedAction(value: unknown): boolean {
  return value === null
    || (isPlainRecord(value)
      && hasExactKeys(value, ["id", "label", "completedAt"])
      && isStableId(value.id)
      && isBoundedLabel(value.label)
      && (value.completedAt === null || isFiniteTimestamp(value.completedAt)));
}

function isReferenceArray(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > MAX_CAPSULE_REFERENCES) return false;
  const ids = new Set<string>();
  return value.every((entry) => {
    if (
      !isPlainRecord(entry)
      || !hasExactKeys(entry, ["id", "label"])
      || !isStableId(entry.id)
      || ids.has(entry.id)
      || !isBoundedLabel(entry.label)
    ) {
      return false;
    }
    ids.add(entry.id);
    return true;
  });
}

function isUniqueIdArray(value: unknown): boolean {
  return isUniqueStringArray(value, isStableId);
}

function isUniqueLabelArray(value: unknown): boolean {
  return isUniqueStringArray(value, isBoundedLabel);
}

function isUniqueStringArray(
  value: unknown,
  validator: (entry: unknown) => entry is string,
): boolean {
  if (!Array.isArray(value) || value.length > MAX_CAPSULE_REFERENCES) return false;
  const values = new Set<string>();
  for (const entry of value) {
    if (!validator(entry) || values.has(entry)) return false;
    values.add(entry);
  }
  return true;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const allowed = new Set(keys);
  const ownKeys = Reflect.ownKeys(value);
  return ownKeys.length === keys.length
    && ownKeys.every((key) => typeof key === "string" && allowed.has(key));
}

function isEnumValue(value: unknown, allowed: ReadonlySet<string>): value is string {
  return typeof value === "string" && allowed.has(value);
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isStableId(value: unknown): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value.length <= 512
    && !/[\u0000-\u001F\u007F]/.test(value);
}

function isOptionalStableId(value: unknown): value is string | null {
  return value === null || isStableId(value);
}

function isBoundedLabel(value: unknown): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value.length <= 1_000
    && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value);
}

function isOptionalBoundedLabel(value: unknown): value is string | null {
  return value === null || isBoundedLabel(value);
}

function stableTextHash(value: string) {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16_777_619);
  }
  return (hash >>> 0).toString(36);
}
