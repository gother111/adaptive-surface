import type { EmailDraftSurfaceProps } from "@/workspace/types";

export const WORKSPACE_EMAIL_DRAFT_SURFACE_ID = "workspace-email-draft";
export const WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID = "workspace-email-send-approval";
export const WORKSPACE_EMAIL_SEND_ACTION_ID = "open_mail_compose";
export const WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION = 1 as const;
export const WORKSPACE_EMAIL_DRAFT_PRODUCER = "workspace_voice_router" as const;

export type WorkspaceEmailDraftFieldV1 = "to" | "subject" | "body";
export type WorkspaceEmailDraftContentV1 = Omit<EmailDraftSurfaceProps, "sourceChips">;

export interface WorkspaceEmailDraftSurfacePropsV1 extends WorkspaceEmailDraftContentV1 {
  schemaVersion: typeof WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION;
  producer: typeof WORKSPACE_EMAIL_DRAFT_PRODUCER;
  contentRevision: number;
  editedFields: WorkspaceEmailDraftFieldV1[];
}

const ROOT_KEYS = new Set([
  "schemaVersion",
  "producer",
  "contentRevision",
  "editedFields",
  "to",
  "subject",
  "body",
  "tone",
  "statusLabel",
  "statusDetail",
  "safetyChecklist",
  "approval",
]);

const FIELD_LIMITS: Record<WorkspaceEmailDraftFieldV1, number> = {
  to: 2_048,
  subject: 2_048,
  body: 100_000,
};

export function readWorkspaceEmailDraftSurfacePropsV1(
  value: unknown,
): WorkspaceEmailDraftSurfacePropsV1 | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ROOT_KEYS)) return null;
  if (
    value.schemaVersion !== WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION
    || value.producer !== WORKSPACE_EMAIL_DRAFT_PRODUCER
    || !isContentRevision(value.contentRevision)
    || !isDraftFieldValue("to", value.to)
    || !isDraftFieldValue("subject", value.subject)
    || !isDraftFieldValue("body", value.body)
    || (value.tone !== "warm" && value.tone !== "direct" && value.tone !== "formal")
  ) {
    return null;
  }

  const editedFields = readEditedFields(value.editedFields);
  const statusLabel = readOptionalString(value.statusLabel, 512, false);
  const statusDetail = readOptionalString(value.statusDetail, 4_096, true);
  const safetyChecklist = readOptionalStringArray(value.safetyChecklist, 16, 1_024);
  const approval = readApproval(value.approval);
  if (
    editedFields === null
    || statusLabel === null
    || statusDetail === null
    || safetyChecklist === null
    || approval === null
  ) {
    return null;
  }

  return {
    schemaVersion: WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION,
    producer: WORKSPACE_EMAIL_DRAFT_PRODUCER,
    contentRevision: value.contentRevision,
    editedFields,
    to: value.to,
    subject: value.subject,
    body: value.body,
    tone: value.tone,
    ...(statusLabel.value === undefined ? {} : { statusLabel: statusLabel.value }),
    ...(statusDetail.value === undefined ? {} : { statusDetail: statusDetail.value }),
    ...(safetyChecklist.value === undefined ? {} : { safetyChecklist: safetyChecklist.value }),
    ...(approval.value === undefined ? {} : { approval: approval.value }),
  };
}

export function createWorkspaceEmailDraftSurfacePropsV1(
  props: WorkspaceEmailDraftContentV1,
  options: {
    contentRevision?: number;
    editedFields?: WorkspaceEmailDraftFieldV1[];
  } = {},
): WorkspaceEmailDraftSurfacePropsV1 {
  const candidate: WorkspaceEmailDraftSurfacePropsV1 = {
    schemaVersion: WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION,
    producer: WORKSPACE_EMAIL_DRAFT_PRODUCER,
    contentRevision: options.contentRevision ?? 1,
    editedFields: [...(options.editedFields ?? [])],
    ...props,
  };
  const validated = readWorkspaceEmailDraftSurfacePropsV1(candidate);
  if (validated === null) {
    throw new Error("Invalid workspace email-draft producer props.");
  }
  return validated;
}

export function isWorkspaceEmailDraftFieldValue(
  field: WorkspaceEmailDraftFieldV1,
  value: unknown,
): value is string {
  return isDraftFieldValue(field, value);
}

function readEditedFields(value: unknown): WorkspaceEmailDraftFieldV1[] | null {
  if (!Array.isArray(value) || value.length > 3) return null;
  const fields: WorkspaceEmailDraftFieldV1[] = [];
  for (const field of value) {
    if (field !== "to" && field !== "subject" && field !== "body") return null;
    if (fields.includes(field)) return null;
    fields.push(field);
  }
  return fields;
}

function readOptionalString(
  value: unknown,
  maximumLength: number,
  allowLineBreaks: boolean,
): { value: string | undefined } | null {
  if (value === undefined) return { value: undefined };
  if (
    typeof value !== "string"
    || value.length > maximumLength
    || hasUnsafeControlCharacter(value, allowLineBreaks)
  ) {
    return null;
  }
  return { value };
}

function readOptionalStringArray(
  value: unknown,
  maximumItems: number,
  maximumItemLength: number,
): { value: string[] | undefined } | null {
  if (value === undefined) return { value: undefined };
  if (!Array.isArray(value) || value.length > maximumItems) return null;
  const items: string[] = [];
  for (const item of value) {
    if (
      typeof item !== "string"
      || item.length > maximumItemLength
      || hasUnsafeControlCharacter(item, false)
      || items.includes(item)
    ) {
      return null;
    }
    items.push(item);
  }
  return { value: items };
}

function readApproval(
  value: unknown,
): { value: WorkspaceEmailDraftSurfacePropsV1["approval"] | undefined } | null {
  if (value === undefined) return { value: undefined };
  if (
    !isRecord(value)
    || !hasExactKeys(value, ["actionId", "previewRevision"])
    || value.actionId !== "open_mail_compose"
    || typeof value.previewRevision !== "string"
    || value.previewRevision.length === 0
    || value.previewRevision.length > 512
    || hasUnsafeControlCharacter(value.previewRevision, false)
  ) {
    return null;
  }
  return {
    value: {
      actionId: "open_mail_compose",
      previewRevision: value.previewRevision,
    },
  };
}

function isDraftFieldValue(field: WorkspaceEmailDraftFieldV1, value: unknown): value is string {
  return typeof value === "string"
    && value.length <= FIELD_LIMITS[field]
    && !hasUnsafeControlCharacter(value, field === "body");
}

function isContentRevision(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function hasUnsafeControlCharacter(value: string, allowLineBreaks: boolean) {
  const pattern = allowLineBreaks
    ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
    : /[\u0000-\u001F\u007F]/;
  return pattern.test(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowedKeys: ReadonlySet<string>) {
  return Object.getOwnPropertySymbols(value).length === 0
    && Object.keys(value).every((key) => allowedKeys.has(key));
}

function hasExactKeys(value: Record<string, unknown>, expectedKeys: string[]) {
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  const keys = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  return keys.length === expected.length
    && keys.every((key, index) => key === expected[index]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
