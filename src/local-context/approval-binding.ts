import type {
  FoundationCommand,
  PendingApproval,
  PendingApprovalBinding,
} from "@/local-context/work-command-types";
import type {
  CreateCalendarEventRequest,
  CreateNoteRequest,
  CreateReminderRequest,
  MailComposeRequest,
} from "@/types/context";
import {
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  WORKSPACE_EMAIL_SEND_ACTION_ID,
  WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
  readWorkspaceEmailDraftSurfacePropsV1,
} from "@/workspace/email-draft-contract";
import type { SurfaceInstance, WorkspacePatch, WorkspaceSession } from "@/workspace/types";

let fallbackRevision = 0;

export interface ExactVisibleApprovalBinding {
  actionId: PendingApproval["kind"];
  actionLabel: string;
  consequenceSummary: string;
  referentId: string;
  controlSurfaceId: string;
  previewRevision: string;
  pending: PendingApproval;
}

export function createPendingApprovalBinding(
  actionId: PendingApproval["kind"],
  referentId: string,
): PendingApprovalBinding {
  fallbackRevision += 1;
  const randomId = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${fallbackRevision.toString(36)}`;
  return {
    referentId,
    previewRevision: `approval-preview:${actionId}:${randomId}`,
  };
}

/**
 * Reads the one unambiguous approval authority that is already visible in the
 * workspace. This function is presentation-only and never routes or executes
 * the represented action.
 */
export function readExactVisibleApprovalBinding(
  session: WorkspaceSession,
): ExactVisibleApprovalBinding | null {
  const candidates = session.surfaces.flatMap((surface) => {
    const pending = pendingApprovalFromVisibleSurface(surface, session);
    if (!pending || !isPendingApprovalBoundToCurrentSurface(pending, session)) {
      return [];
    }
    return [{
      actionId: pending.kind,
      actionLabel: visibleApprovalActionLabel(pending.kind),
      consequenceSummary: visibleApprovalConsequence(pending.kind),
      referentId: pending.referentId,
      controlSurfaceId: surface.id,
      previewRevision: pending.previewRevision,
      pending,
    } satisfies ExactVisibleApprovalBinding];
  });

  return candidates.length === 1 ? candidates[0]! : null;
}

export function bindPendingApprovalCommand(
  command: FoundationCommand,
  pending: PendingApproval | undefined,
): FoundationCommand {
  if (command.kind !== "approve_pending_action" || !pending) {
    return command;
  }
  return {
    ...command,
    payload: {
      actionId: pending.kind,
      referentId: pending.referentId,
      previewRevision: pending.previewRevision,
    },
  };
}

export function isCurrentPendingApprovalPreview(
  command: FoundationCommand,
  pending: PendingApproval,
  session: WorkspaceSession,
) {
  if (
    command.payload.actionId !== pending.kind ||
    command.payload.referentId !== pending.referentId ||
    command.payload.previewRevision !== pending.previewRevision
  ) {
    return false;
  }

  return isPendingApprovalBoundToCurrentSurface(pending, session);
}

/**
 * Validates approval authority without executing or routing a command.
 * A pending approval is valid only while its exact referent, revision, action,
 * and preview payload remain visible in the current workspace.
 */
export function isPendingApprovalBoundToCurrentSurface(
  pending: PendingApproval,
  session: WorkspaceSession,
) {
  if (
    !isExactApprovalPreviewRevision(pending.kind, pending.previewRevision)
    || !isStrictApprovalRequest(pending.kind, pending.request)
  ) {
    return false;
  }
  const surface = session.surfaces.find((candidate) => (
    candidate.id === pending.referentId && candidate.status === "active"
  ));
  if (!surface) {
    return false;
  }

  const approval = readRecord(surface.props.approval);

  if (pending.kind === "open_mail_compose") {
    if (
      !hasExactKeys(approval, ["actionId", "previewRevision"])
      || approval?.actionId !== pending.kind
      || approval.previewRevision !== pending.previewRevision
    ) {
      return false;
    }
    const draft = readWorkspaceEmailDraftSurfacePropsV1(surface.props);
    const companion = session.surfaces.find((candidate) => (
      candidate.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID
    ));
    return surface.kind === "email_draft" &&
      surface.role === "primary" &&
      surface.zone === "main" &&
      session.primarySurfaceId === surface.id &&
      draft !== null &&
      draft.approval?.actionId === WORKSPACE_EMAIL_SEND_ACTION_ID &&
      draft.approval.previewRevision === pending.previewRevision &&
      (draft.to.trim() || null) === (pending.request.to ?? null) &&
      draft.subject === pending.request.subject &&
      draft.body === pending.request.body &&
      companion !== undefined &&
      isExactVisibleApprovalSurface(companion, pending);
  }

  if (
    !hasExactKeys(approval, ["actionId", "label", "preview", "previewRevision"])
    || approval?.actionId !== pending.kind
    || approval.previewRevision !== pending.previewRevision
  ) {
    return false;
  }
  return isExactVisibleApprovalSurface(surface, pending);
}

/**
 * Removes approval affordances that are not backed by the one exact pending
 * approval restored for this workspace. This never executes the action.
 */
export function expireUnboundApprovalSurfacePatches(
  session: WorkspaceSession,
  retainedPending?: PendingApproval,
): WorkspacePatch[] {
  const retainedIsValid = retainedPending
    ? isPendingApprovalBoundToCurrentSurface(retainedPending, session)
    : false;

  return session.surfaces.flatMap<WorkspacePatch>((surface) => {
    const approval = readRecord(surface.props.approval);
    if (!approval) {
      return [];
    }
    const isRetainedReferent = surface.id === retainedPending?.referentId;
    const isRetainedMailCompanion = retainedPending?.kind === "open_mail_compose"
      && surface.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID;
    if (
      retainedIsValid
      && retainedPending
      && (isRetainedReferent || isRetainedMailCompanion)
      && approval.actionId === retainedPending.kind
      && approval.previewRevision === retainedPending.previewRevision
    ) {
      return [];
    }
    if (surface.kind === "approval") {
      return [{ type: "REMOVE_SURFACE" as const, surfaceId: surface.id }];
    }
    return [{
      type: "UPDATE_SURFACE" as const,
      surfaceId: surface.id,
      props: {
        approval: undefined,
        statusLabel: "Approval expired",
        statusDetail: "The restored approval preview is no longer current. Request a fresh preview before approving.",
        safetyChecklist: ["No external action was executed."],
      },
    }];
  });
}

export function staleApprovalPreviewPatches(
  pending: PendingApproval,
  session: WorkspaceSession,
) {
  const surface = session.surfaces.find((candidate) => candidate.id === pending.referentId);
  if (!surface) {
    return [];
  }
  if (pending.kind === "open_mail_compose" && surface.kind === "email_draft") {
    return [
      {
        type: "UPDATE_SURFACE" as const,
        surfaceId: surface.id,
        props: {
          approval: undefined,
          statusLabel: "Approval expired",
          statusDetail: "The email preview changed or is no longer current. Request send again before approving.",
          safetyChecklist: ["No mail was sent or opened in another app."],
        },
      },
      ...(session.surfaces.some((candidate) => (
        candidate.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID
      ))
        ? [{
            type: "REMOVE_SURFACE" as const,
            surfaceId: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
          }]
        : []),
    ];
  }
  if (surface.kind === "approval") {
    return [{ type: "REMOVE_SURFACE" as const, surfaceId: surface.id }];
  }
  return [];
}

export function clearConsumedApprovalSurfacePatches(
  pending: PendingApproval,
  session: WorkspaceSession,
  outcome: "approved" | "canceled" | "expired",
): WorkspacePatch[] {
  const referent = session.surfaces.find((surface) => surface.id === pending.referentId);
  if (!referent) return [];
  if (pending.kind !== "open_mail_compose" || referent.kind !== "email_draft") {
    return referent.kind === "approval"
      ? [{ type: "REMOVE_SURFACE", surfaceId: referent.id }]
      : [];
  }

  const status = outcome === "approved"
    ? {
        statusLabel: "Opened in Mail for review",
        statusDetail: "A pre-filled draft was opened in Apple Mail for review. Adaptive Surface did not send it.",
        safetyChecklist: ["Nothing was sent by Adaptive Surface."],
      }
    : outcome === "canceled"
      ? {
          statusLabel: "Send canceled",
          statusDetail: "The pending Mail hand-back was canceled. No mail was sent or opened in another app.",
          safetyChecklist: ["Nothing was sent."],
        }
      : {
          statusLabel: "Approval expired",
          statusDetail: "The email preview changed or is no longer current. Request send again before approving.",
          safetyChecklist: ["No mail was sent or opened in another app."],
        };

  return [
    {
      type: "UPDATE_SURFACE",
      surfaceId: referent.id,
      props: { approval: undefined, ...status },
    },
    ...(session.surfaces.some((surface) => surface.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID)
      ? [{
          type: "REMOVE_SURFACE" as const,
          surfaceId: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
        }]
      : []),
  ];
}

function pendingApprovalFromVisibleSurface(
  surface: SurfaceInstance,
  session: WorkspaceSession,
): PendingApproval | null {
  if (
    surface.kind !== "approval"
    || surface.role !== "temporary"
    || surface.zone !== "bottomDock"
    || surface.status !== "active"
    || surface.props.title !== "Approval required"
    || surface.props.status !== "needs_approval"
  ) {
    return null;
  }
  const approval = readRecord(surface.props.approval);
  if (!hasExactKeys(approval, ["actionId", "label", "preview", "previewRevision"])) {
    return null;
  }
  const actionId = approval!.actionId;
  if (
    !isPendingApprovalKind(actionId)
    || surface.props.adapter !== actionId
    || approval!.label !== actionId.replaceAll("_", " ")
    || !isExactApprovalPreviewRevision(actionId, approval!.previewRevision)
  ) {
    return null;
  }
  const request = readStrictApprovalRequest(actionId, approval!.preview);
  if (!request) return null;
  const utterance = typeof surface.props.command === "string"
    && surface.props.command.length <= 10_000
    && !hasUnsafeControlCharacter(surface.props.command, true)
    ? surface.props.command
    : "Visible approval preview";
  const previewRevision = approval!.previewRevision as string;

  if (actionId === WORKSPACE_EMAIL_SEND_ACTION_ID) {
    if (surface.id !== WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID) return null;
    const draft = session.surfaces.find((candidate) => (
      candidate.id === WORKSPACE_EMAIL_DRAFT_SURFACE_ID
    ));
    if (!draft) return null;
    return {
      kind: WORKSPACE_EMAIL_SEND_ACTION_ID,
      referentId: draft.id,
      previewRevision,
      request: request as MailComposeRequest,
      utterance,
    };
  }
  if (actionId === "create_calendar_event") {
    return {
      kind: actionId,
      referentId: surface.id,
      previewRevision,
      request: request as CreateCalendarEventRequest,
      utterance,
    };
  }
  if (actionId === "create_reminder") {
    return {
      kind: actionId,
      referentId: surface.id,
      previewRevision,
      request: request as CreateReminderRequest,
      utterance,
    };
  }
  return {
    kind: "create_note",
    referentId: surface.id,
    previewRevision,
    request: request as CreateNoteRequest,
    utterance,
  };
}

function readStrictApprovalRequest(
  actionId: PendingApproval["kind"],
  value: unknown,
): PendingApproval["request"] | null {
  const request = readRecord(value);
  if (!request || Object.getOwnPropertySymbols(request).length > 0) return null;
  if (actionId === "create_calendar_event") {
    return hasOnlyKeys(request, ["title", "startAt", "endAt", "calendarName", "notes"])
      && hasRequiredString(request, "title", 512)
      && hasRequiredString(request, "startAt", 256)
      && hasOptionalNullableString(request, "endAt", 256)
      && hasOptionalNullableString(request, "calendarName", 512)
      && hasOptionalNullableString(request, "notes", 8_000, true, true)
      ? { ...request } as unknown as CreateCalendarEventRequest
      : null;
  }
  if (actionId === "create_reminder") {
    return hasOnlyKeys(request, ["title", "dueAt", "listName", "notes"])
      && hasRequiredString(request, "title", 512)
      && hasOptionalNullableString(request, "dueAt", 256)
      && hasOptionalNullableString(request, "listName", 512)
      && hasOptionalNullableString(request, "notes", 8_000, true, true)
      ? { ...request } as unknown as CreateReminderRequest
      : null;
  }
  if (actionId === "create_note") {
    return hasOnlyKeys(request, ["title", "body", "folderName"])
      && hasRequiredString(request, "title", 512)
      && hasOptionalNullableString(request, "body", 8_000, true, true)
      && hasOptionalNullableString(request, "folderName", 512)
      ? { ...request } as unknown as CreateNoteRequest
      : null;
  }
  return hasOnlyKeys(request, ["to", "subject", "body"])
    && hasOptionalNullableString(request, "to", 2_048)
    && hasRequiredString(request, "subject", 2_048, false, true)
    && hasRequiredString(request, "body", 100_000, true, true)
    ? { ...request } as unknown as MailComposeRequest
    : null;
}

function isStrictApprovalRequest(
  actionId: PendingApproval["kind"],
  value: unknown,
) {
  return readStrictApprovalRequest(actionId, value) !== null;
}

function isPendingApprovalKind(value: unknown): value is PendingApproval["kind"] {
  return value === "create_calendar_event"
    || value === "create_reminder"
    || value === "create_note"
    || value === WORKSPACE_EMAIL_SEND_ACTION_ID;
}

function isExactApprovalPreviewRevision(
  actionId: PendingApproval["kind"],
  value: unknown,
): value is string {
  const prefix = `approval-preview:${actionId}:`;
  return typeof value === "string"
    && value.length > prefix.length
    && value.length <= 512
    && value.startsWith(prefix)
    && !hasUnsafeControlCharacter(value, false);
}

function hasOnlyKeys(value: Record<string, unknown>, allowedKeys: string[]) {
  const allowed = new Set(allowedKeys);
  return Object.keys(value).every((key) => allowed.has(key));
}

function hasRequiredString(
  value: Record<string, unknown>,
  key: string,
  maximumLength: number,
  allowLineBreaks = false,
  allowEmpty = false,
) {
  const candidate = value[key];
  return Object.hasOwn(value, key)
    && typeof candidate === "string"
    && candidate.length <= maximumLength
    && (allowEmpty || candidate.trim().length > 0)
    && !hasUnsafeControlCharacter(candidate, allowLineBreaks);
}

function hasOptionalNullableString(
  value: Record<string, unknown>,
  key: string,
  maximumLength: number,
  allowLineBreaks = false,
  allowEmpty = false,
) {
  if (!Object.hasOwn(value, key)) return true;
  const candidate = value[key];
  return candidate === null || (
    typeof candidate === "string"
    && candidate.length <= maximumLength
    && (allowEmpty || candidate.trim().length > 0)
    && !hasUnsafeControlCharacter(candidate, allowLineBreaks)
  );
}

function hasUnsafeControlCharacter(value: string, allowLineBreaks: boolean) {
  const pattern = allowLineBreaks
    ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
    : /[\u0000-\u001F\u007F]/;
  return pattern.test(value);
}

function visibleApprovalActionLabel(actionId: PendingApproval["kind"]) {
  if (actionId === "create_calendar_event") return "Create calendar event";
  if (actionId === "create_reminder") return "Create reminder";
  if (actionId === "create_note") return "Create note";
  return "Open in Mail for review";
}

function visibleApprovalConsequence(actionId: PendingApproval["kind"]) {
  if (actionId === "create_calendar_event") return "Create exactly the visible calendar event after approval.";
  if (actionId === "create_reminder") return "Create exactly the visible reminder after approval.";
  if (actionId === "create_note") return "Create exactly the visible note after approval.";
  return "Open exactly the visible draft in Apple Mail for review; Adaptive Surface does not send it.";
}

function readRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null
    ? value as Record<string, unknown>
    : null;
}

function isExactVisibleApprovalSurface(
  surface: SurfaceInstance,
  pending: PendingApproval,
) {
  if (
    surface.kind !== "approval"
    || surface.role !== "temporary"
    || surface.zone !== "bottomDock"
    || surface.status !== "active"
    || surface.props.title !== "Approval required"
    || surface.props.status !== "needs_approval"
    || surface.props.adapter !== pending.kind
  ) {
    return false;
  }

  const approval = readRecord(surface.props.approval);
  if (!hasExactKeys(approval, ["actionId", "label", "preview", "previewRevision"])) {
    return false;
  }
  return approval!.actionId === pending.kind
    && approval!.label === pending.kind.replaceAll("_", " ")
    && approval!.previewRevision === pending.previewRevision
    && jsonEqual(approval!.preview, pending.request);
}

function hasExactKeys(
  value: Record<string, unknown> | null,
  expectedKeys: string[],
) {
  if (!value || Object.getOwnPropertySymbols(value).length > 0) return false;
  const keys = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  return keys.length === expected.length
    && keys.every((key, index) => key === expected[index]);
}

function jsonEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => jsonEqual(item, right[index]));
  }
  const leftRecord = readRecord(left);
  const rightRecord = readRecord(right);
  if (!leftRecord || !rightRecord) return false;
  const leftKeys = Object.keys(leftRecord).sort();
  const rightKeys = Object.keys(rightRecord).sort();
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) => key === rightKeys[index] && jsonEqual(leftRecord[key], rightRecord[key]));
}

export function currentApprovalSurface(
  pending: PendingApproval,
  session: WorkspaceSession,
): SurfaceInstance | null {
  return session.surfaces.find((surface) => surface.id === pending.referentId) ?? null;
}
