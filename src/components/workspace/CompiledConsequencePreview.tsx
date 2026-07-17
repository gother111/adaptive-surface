import { LockKeyhole } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import type { SurfaceInstance } from "@/workspace/types";

const LOCAL_CONSEQUENCE_ACTIONS = {
  create_reminder: {
    label: "Create reminder",
    consequence: "If approved, this creates one reminder in the configured local reminders app.",
    fields: [
      field("title", "Reminder", true, 512),
      field("dueAt", "Due", false, 256, true),
      field("listName", "List", false, 512, true),
      field("notes", "Notes", false, 8_000, true, true),
    ],
  },
  create_calendar_event: {
    label: "Create calendar event",
    consequence: "If approved, this creates one event in the configured local calendar app.",
    fields: [
      field("title", "Event", true, 512),
      field("startAt", "Starts", true, 256),
      field("endAt", "Ends", false, 256, true),
      field("calendarName", "Calendar", false, 512, true),
      field("notes", "Notes", false, 8_000, true, true),
    ],
  },
  create_note: {
    label: "Create note",
    consequence: "If approved, this creates one note in the configured local notes app.",
    fields: [
      field("title", "Note", true, 512),
      field("body", "Body", false, 8_000, true, true),
      field("folderName", "Folder", false, 512, true),
    ],
  },
} as const;

export type LocalConsequenceActionId = keyof typeof LOCAL_CONSEQUENCE_ACTIONS;

interface ConsequenceFieldDefinition {
  key: string;
  label: string;
  required: boolean;
  maximumLength: number;
  nullable: boolean;
  allowEmpty: boolean;
}

export interface CompiledConsequencePreviewModel {
  surfaceId: string;
  actionId: LocalConsequenceActionId;
  actionLabel: string;
  consequence: string;
  fields: Array<{
    id: string;
    label: string;
    value: string;
    empty: boolean;
  }>;
  previewRevision: string;
  planRevision: number;
}

export function selectCompiledConsequencePreview(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): CompiledConsequencePreviewModel | null {
  if (
    surface.id !== "foundation-approval"
    || surface.kind !== "approval"
    || surface.role !== "temporary"
    || surface.zone !== "bottomDock"
    || surface.status !== "active"
    || plan.representation.kind !== "consequence_preview"
    || !plan.approval.required
    || plan.approval.planRevision !== plan.revision
  ) {
    return null;
  }

  const approvalEntities = plan.entities.filter((entity) => entity.kind === "approval");
  if (approvalEntities.length !== 1 || approvalEntities[0]?.id !== surface.id) return null;

  const primaryAction = plan.actions.find((action) => action.role === "primary");
  if (
    !primaryAction
    || !primaryAction.requiresApproval
    || plan.approval.actionId !== primaryAction.id
    || (primaryAction.controlSurfaceId !== null && primaryAction.controlSurfaceId !== surface.id)
  ) {
    return null;
  }

  const props = surface.props;
  if (
    props.title !== "Approval required"
    || props.status !== "needs_approval"
    || !isRecord(props.approval)
    || !hasExactKeys(props.approval, ["actionId", "label", "preview", "previewRevision"])
  ) {
    return null;
  }

  const actionId = props.approval.actionId;
  if (!isLocalConsequenceActionId(actionId) || props.adapter !== actionId) return null;
  const definition = LOCAL_CONSEQUENCE_ACTIONS[actionId];
  if (props.approval.label !== actionId.replaceAll("_", " ")) return null;
  if (!isCurrentPreviewRevision(props.approval.previewRevision, actionId)) return null;
  const fields = readPreviewFields(props.approval.preview, definition.fields);
  if (fields === null) return null;

  return {
    surfaceId: surface.id,
    actionId,
    actionLabel: definition.label,
    consequence: definition.consequence,
    fields,
    previewRevision: props.approval.previewRevision,
    planRevision: plan.revision,
  };
}

export function CompiledConsequencePreview({
  model,
}: {
  model: CompiledConsequencePreviewModel;
}) {
  const titleId = `${model.surfaceId}-consequence-title`;
  const descriptionId = `${model.surfaceId}-consequence-description`;
  return (
    <section
      role="group"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-compiler-representation="consequence_preview"
      data-workspace-representation-renderer="compiled_consequence_preview"
      data-consequence-action={model.actionId}
      data-plan-revision={model.planRevision}
      className="min-w-0 overflow-hidden rounded-md border border-warning/30 bg-warning/10 p-4 text-sm"
    >
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-warning/15 text-warning">
          <LockKeyhole className="size-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Consequence preview
              </p>
              <h3 id={titleId} className="mt-1 text-sm font-semibold text-foreground">
                {model.actionLabel}
              </h3>
            </div>
            <Badge variant="outline" className="border-warning/35 bg-warning/10 text-foreground">
              Approval required
            </Badge>
          </div>
          <p id={descriptionId} className="mt-2 text-xs leading-5 text-muted-foreground">
            {model.consequence} Nothing runs from this preview by itself.
          </p>
        </div>
      </div>

      <dl className="mt-4 grid gap-2">
        {model.fields.map((previewField) => (
          <div
            key={previewField.id}
            className="grid min-w-0 grid-cols-[minmax(72px,0.32fr)_minmax(0,1fr)] gap-3 rounded-md border border-border-subtle bg-surface-1/65 px-3 py-2 text-xs leading-5"
          >
            <dt className="text-muted-foreground">{previewField.label}</dt>
            <dd className={previewField.empty
              ? "min-w-0 break-words text-muted-foreground"
              : "min-w-0 whitespace-pre-wrap break-words font-medium text-foreground"}
            >
              {previewField.value}
            </dd>
          </div>
        ))}
      </dl>

      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        Review these exact values, then use the existing approval or cancellation command. Editing the request invalidates this bound preview.
      </p>
    </section>
  );
}

function readPreviewFields(
  value: unknown,
  definitions: readonly ConsequenceFieldDefinition[],
): CompiledConsequencePreviewModel["fields"] | null {
  if (!isRecord(value)) return null;
  if (!hasExactAllowedKeys(value, definitions.map((definition) => definition.key))) return null;

  const fields: CompiledConsequencePreviewModel["fields"] = [];
  for (const definition of definitions) {
    const hasValue = Object.prototype.hasOwnProperty.call(value, definition.key);
    const rawValue = value[definition.key];
    if (!hasValue) {
      if (definition.required) return null;
      fields.push({
        id: `consequence-field:${definition.key}`,
        label: definition.label,
        value: "Not specified",
        empty: true,
      });
      continue;
    }
    if (rawValue === null) {
      if (!definition.nullable) return null;
      fields.push({
        id: `consequence-field:${definition.key}`,
        label: definition.label,
        value: "Not set",
        empty: true,
      });
      continue;
    }
    if (
      typeof rawValue !== "string"
      || rawValue.length > definition.maximumLength
      || containsControlCharacter(rawValue)
      || (!definition.allowEmpty && rawValue.trim().length === 0)
    ) {
      return null;
    }
    fields.push({
      id: `consequence-field:${definition.key}`,
      label: definition.label,
      value: rawValue.length === 0 ? "Empty" : rawValue,
      empty: rawValue.length === 0,
    });
  }
  return fields;
}

function field(
  key: string,
  label: string,
  required: boolean,
  maximumLength: number,
  nullable = false,
  allowEmpty = false,
): ConsequenceFieldDefinition {
  return { key, label, required, maximumLength, nullable, allowEmpty };
}

function isLocalConsequenceActionId(value: unknown): value is LocalConsequenceActionId {
  return typeof value === "string"
    && Object.prototype.hasOwnProperty.call(LOCAL_CONSEQUENCE_ACTIONS, value);
}

function isCurrentPreviewRevision(value: unknown, actionId: LocalConsequenceActionId): value is string {
  return typeof value === "string"
    && value.length <= 256
    && value.startsWith(`approval-preview:${actionId}:`)
    && value.length > `approval-preview:${actionId}:`.length
    && !containsControlCharacter(value);
}

function hasExactKeys(record: Record<string, unknown>, expectedKeys: string[]) {
  const keys = Object.keys(record).sort();
  const expected = [...expectedKeys].sort();
  return keys.length === expected.length
    && keys.every((key, index) => key === expected[index]);
}

function hasExactAllowedKeys(record: Record<string, unknown>, allowedKeys: string[]) {
  const allowed = new Set(allowedKeys);
  return Object.keys(record).every((key) => allowed.has(key));
}

function containsControlCharacter(value: string) {
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
