import type {
  CalendarPanelProps,
  ChartFrameProps,
  MailPanelProps,
  NotesPanelProps,
  RemindersPanelProps,
  FilesPanelProps,
  RoutedVoiceAction,
  SurfaceInstance,
  SurfaceKind,
  TableFrameProps,
  WorkspacePatch,
  WorkspaceSession,
} from "@/workspace/types";
import { isExplicitPrimaryContextSwitch, requestedSupportSurfaceKinds } from "@/local-context/context-routing-contract";
import { createPendingApprovalBinding } from "@/local-context/approval-binding";
import {
  WORKSPACE_ALIGNED_TABLE_VERSION,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
  type WorkspaceSurfaceSemanticMetadataV1,
} from "@/surface-compiler";
import {
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  WORKSPACE_EMAIL_SEND_ACTION_ID,
  WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
  createWorkspaceEmailDraftSurfacePropsV1,
  isWorkspaceEmailDraftFieldValue,
  readWorkspaceEmailDraftSurfacePropsV1,
  type WorkspaceEmailDraftContentV1,
  type WorkspaceEmailDraftSurfacePropsV1,
} from "@/workspace/email-draft-contract";

const SUPPORTING_SURFACE_IDS: Partial<Record<SurfaceKind, string>> = {
  calendar: "workspace-calendar",
  mail: "workspace-mail",
  notes: "workspace-notes",
  reminders: "workspace-reminders",
  files: "workspace-files",
  table: "workspace-table",
  chart: "workspace-chart",
};

export function routeVoiceAction(session: WorkspaceSession, utterance: string): RoutedVoiceAction {
  const text = normalize(utterance);
  const primary = getPrimarySurface(session);

  if (/\b(show|open|turn on)\s+(the\s+)?debug\b/.test(text)) {
    return { kind: "debug", instruction: "show_debug" };
  }

  if (/\b(hide|close|turn off)\s+(the\s+)?debug\b/.test(text)) {
    return { kind: "debug", instruction: "hide_debug" };
  }

  if (primary && /^continue[.!]?$/.test(text)) {
    return {
      kind: "focus_existing_surface",
      targetSurfaceId: primary.id,
      instruction: utterance,
    };
  }

  const closeTarget = getCloseTarget(session, text);
  if (closeTarget) {
    return { kind: "update_existing_surface", targetSurfaceId: closeTarget.id, instruction: "collapse" };
  }

  const tableSurface = findSurfaceByKind(session, "table");
  if (
    tableSurface
    && /\b(analyze|inspect|review|go back to|return to|open).*\b(table|spreadsheet)\b/.test(text)
  ) {
    return {
      kind: "focus_existing_surface",
      targetSurfaceId: tableSurface.id,
      instruction: utterance,
    };
  }

  if (isSupportingRequest(text, "chart")) {
    return { kind: "add_supporting_surface", surfaceKind: "chart", instruction: utterance };
  }

  if (isSupportingRequest(text, "table")) {
    return { kind: "add_supporting_surface", surfaceKind: "table", instruction: utterance };
  }

  if (isCreateEmailDraft(text) && (!primary || primary.kind !== "email_draft")) {
    return { kind: "create_new_primary_surface", surfaceKind: "email_draft", instruction: utterance };
  }

  const emailDraft = findSurfaceByKind(session, "email_draft");
  if (emailDraft && /\b(go back to|return to).*\b(email|draft|reply)\b/.test(text)) {
    return { kind: "focus_existing_surface", targetSurfaceId: emailDraft.id, instruction: utterance };
  }

  const documentSurface = findSurfaceByKind(session, "document");
  if (documentSurface && /\b(go back to|return to|show).*\b(briefing|brief|payment|bill|invoice|meeting prep|document|artifact)\b/.test(text)) {
    return { kind: "focus_existing_surface", targetSurfaceId: documentSurface.id, instruction: utterance };
  }

  const supportKinds = requestedSupportSurfaceKinds(text);
  if (primary?.kind === "email_draft" && supportKinds.length && beginsWithSupportLookup(text) && !isExplicitPrimaryContextSwitch(text)) {
    return supportKinds.length === 1
      ? { kind: "add_supporting_surface", surfaceKind: supportKinds[0], instruction: utterance }
      : { kind: "add_multiple_supporting_surfaces", surfaceKinds: supportKinds, instruction: utterance };
  }

  if (primary?.kind === "email_draft" && isEmailDraftFollowup(text)) {
    if (isPendingActionReview(text)) {
      return {
        kind: "transform_existing_content",
        targetSurfaceId: primary.id,
        transformation: utterance,
      };
    }

    if (isSendCorrection(text)) {
      return {
        kind: "transform_existing_content",
        targetSurfaceId: primary.id,
        transformation: utterance,
      };
    }

    if (isCompletion(text)) {
      return { kind: "complete_task", targetSurfaceId: primary.id, action: completionAction(text) };
    }

    if (isTransformation(text)) {
      return {
        kind: "transform_existing_content",
        targetSurfaceId: primary.id,
        transformation: utterance,
      };
    }

    return {
      kind: "continue_current_surface",
      targetSurfaceId: primary.id,
      instruction: utterance,
    };
  }

  if (isCreateEmailDraft(text)) {
    return { kind: "create_new_primary_surface", surfaceKind: "email_draft", instruction: utterance };
  }

  if (session.primarySurfaceId && supportKinds.length && !isExplicitPrimaryContextSwitch(text)) {
    return supportKinds.length === 1
      ? { kind: "add_supporting_surface", surfaceKind: supportKinds[0], instruction: utterance }
      : { kind: "add_multiple_supporting_surfaces", surfaceKinds: supportKinds, instruction: utterance };
  }

  if (emailDraft && /\bkeep.*\b(email|draft|reply)\b/.test(text)) {
    return { kind: "focus_existing_surface", targetSurfaceId: emailDraft.id, instruction: utterance };
  }

  return { kind: "unknown", instruction: utterance };
}

export function routedActionToPatches(
  session: WorkspaceSession,
  action: RoutedVoiceAction,
  utteranceText: string,
): WorkspacePatch[] {
  const now = Date.now();
  const patches: WorkspacePatch[] = [
    {
      type: "APPEND_UTTERANCE",
      utterance: { id: crypto.randomUUID(), text: utteranceText, createdAt: now },
    },
  ];

  switch (action.kind) {
    case "create_new_primary_surface": {
      if (action.surfaceKind !== "email_draft") {
        const surface = createWorkspaceSurface(action.surfaceKind, now, "primary");
        if (!surface) {
          return patches;
        }

        return [
          ...patches,
          { type: "CREATE_SURFACE", surface },
          { type: "SET_PRIMARY_SURFACE", surfaceId: surface.id },
          { type: "STORE_CONTEXT_RESULT", key: action.surfaceKind, value: surface.props },
        ];
      }

      if (action.surfaceKind !== "email_draft") {
        return patches;
      }

      const surface = createEmailSurface(now, createEmailProps(action.instruction));
      return [
        ...patches,
        { type: "CREATE_SURFACE", surface },
        { type: "SET_PRIMARY_SURFACE", surfaceId: surface.id },
      ];
    }
    case "continue_current_surface":
    case "update_existing_surface": {
      if (action.instruction === "collapse") {
        return [...patches, { type: "COLLAPSE_SURFACE", surfaceId: action.targetSurfaceId }];
      }

      const surface = session.surfaces.find((item) => item.id === action.targetSurfaceId);
      if (!isNormalWorkspaceEmailDraftSurface(surface)) {
        return patches;
      }

      const props = updateEmailProps(surface.props, action.instruction);
      return [
        ...patches,
        {
          type: "UPDATE_SURFACE",
          surfaceId: action.targetSurfaceId,
          props: workspaceEmailDraftUpdateProps(props),
        },
        ...emailApprovalCompanionCleanupPatches(session, props),
      ];
    }
    case "focus_existing_surface":
      return [
        ...patches,
        { type: "SET_PRIMARY_SURFACE", surfaceId: action.targetSurfaceId },
      ];
    case "transform_existing_content": {
      const surface = session.surfaces.find((item) => item.id === action.targetSurfaceId);
      if (!isNormalWorkspaceEmailDraftSurface(surface)) {
        return patches;
      }

      const props = transformEmailProps(surface.props, action.transformation);
      return [
        ...patches,
        {
          type: "UPDATE_SURFACE",
          surfaceId: action.targetSurfaceId,
          props: workspaceEmailDraftUpdateProps(props),
        },
        ...emailApprovalCompanionCleanupPatches(session, props),
      ];
    }
    case "add_supporting_surface": {
      const surface = createWorkspaceSurface(action.surfaceKind, now, session.primarySurfaceId ? "supporting" : "primary");
      if (!surface) {
        return patches;
      }

      return [
        ...patches,
        { type: "CREATE_SURFACE", surface },
        { type: "STORE_CONTEXT_RESULT", key: action.surfaceKind, value: surface.props },
      ];
    }
    case "add_multiple_supporting_surfaces": {
      const surfaces = action.surfaceKinds
        .map((surfaceKind, index) =>
          createWorkspaceSurface(surfaceKind, now, !session.primarySurfaceId && index === 0 ? "primary" : "supporting"),
        )
        .filter((surface): surface is SurfaceInstance => surface !== null);

      return surfaces.reduce(
        (nextPatches, surface) => [
          ...nextPatches,
          { type: "CREATE_SURFACE" as const, surface },
          { type: "STORE_CONTEXT_RESULT" as const, key: surface.kind, value: surface.props },
        ],
        patches,
      );
    }
    case "complete_task": {
      const surface = session.surfaces.find((item) => item.id === action.targetSurfaceId);
      if (!isNormalWorkspaceEmailDraftSurface(surface)) {
        return patches;
      }
      const props = completionEmailProps(surface.props, action.action);
      const approvalSurface = action.action === "send"
        ? createEmailSendApprovalSurface(now, props, utteranceText)
        : null;
      return [
        ...patches,
        {
          type: "UPDATE_SURFACE",
          surfaceId: action.targetSurfaceId,
          props: workspaceEmailDraftUpdateProps(props),
        },
        ...(approvalSurface
          ? [{ type: "UPSERT_SURFACE" as const, surface: approvalSurface }]
          : emailApprovalCompanionCleanupPatches(session, props)),
      ];
    }
    case "debug":
      return [
        ...patches,
        { type: "SET_DEBUG_VISIBLE", visible: action.instruction !== "hide_debug" },
      ];
    case "unknown":
      return patches;
  }
}

function createEmailSurface(now: number, props: WorkspaceEmailDraftSurfacePropsV1): SurfaceInstance {
  return {
    id: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
    kind: "email_draft",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: now,
    updatedAt: now,
    props: { ...props },
  };
}

function createEmailSendApprovalSurface(
  now: number,
  draft: WorkspaceEmailDraftSurfacePropsV1,
  utterance: string,
): SurfaceInstance | null {
  const previewRevision = draft.approval?.previewRevision;
  if (!previewRevision) return null;
  const preview = {
    to: draft.to.trim() || null,
    subject: draft.subject,
    body: draft.body,
  };

  return {
    id: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
    kind: "approval",
    role: "temporary",
    zone: "bottomDock",
    status: "active",
    createdAt: now,
    updatedAt: now,
    props: {
      title: "Approval required",
      status: "needs_approval",
      command: utterance,
      adapter: WORKSPACE_EMAIL_SEND_ACTION_ID,
      summary: "Approval opens this exact draft in Apple Mail for review. Adaptive Surface does not send it.",
      approval: {
        actionId: WORKSPACE_EMAIL_SEND_ACTION_ID,
        label: "open mail compose",
        preview,
        previewRevision,
      },
      detail: preview,
    },
  };
}

function emailApprovalCompanionCleanupPatches(
  session: WorkspaceSession,
  draft: WorkspaceEmailDraftSurfacePropsV1,
): WorkspacePatch[] {
  if (
    draft.approval
    || !session.surfaces.some((surface) => surface.id === WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID)
  ) {
    return [];
  }
  return [{ type: "REMOVE_SURFACE", surfaceId: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID }];
}

function workspaceEmailDraftUpdateProps(
  props: WorkspaceEmailDraftSurfacePropsV1,
): Record<string, unknown> {
  return {
    ...props,
    // UPDATE_SURFACE merges props. Keep these optional keys explicit so a
    // correction can revoke an old approval/status instead of accidentally
    // retaining it when the validated V1 object omits undefined fields.
    statusLabel: props.statusLabel,
    statusDetail: props.statusDetail,
    safetyChecklist: props.safetyChecklist,
    approval: props.approval,
  };
}

function createWorkspaceSurface(
  kind: SurfaceKind,
  now: number,
  role: "primary" | "supporting",
): SurfaceInstance | null {
  const id = SUPPORTING_SURFACE_IDS[kind];

  if (!id) {
    return null;
  }

  return {
    id,
    kind,
    role,
    zone: role === "primary" ? "main" : preferredZone(kind),
    status: "active",
    createdAt: now,
    updatedAt: now,
    props: { ...supportingProps(kind) },
  };
}

function createEmailProps(instruction: string): WorkspaceEmailDraftSurfacePropsV1 {
  return updateEmailProps(
    {
      to: extractRecipient(instruction) ?? "",
      subject: "Friday availability",
      body: "Hi,\n\nTell me what this email should say.\n\nBest,",
      tone: "warm",
    },
    instruction,
  );
}

function updateEmailProps(
  current: Record<string, unknown>,
  instruction: string,
): WorkspaceEmailDraftSurfacePropsV1 {
  const existing = readEmailProps(current);
  const recipient = extractRecipient(instruction) ?? existing.to;
  const sentence = sentenceFromInstruction(instruction);
  const proposedBody = buildBody(existing.body, sentence, recipient);
  const body = isWorkspaceEmailDraftFieldValue("body", proposedBody)
    ? proposedBody
    : existing.body;
  const proposedSubject = subjectFromInstruction(instruction, existing.subject);
  const subject = isWorkspaceEmailDraftFieldValue("subject", proposedSubject)
    ? proposedSubject
    : existing.subject;

  return createWorkspaceEmailDraftSurfacePropsV1({
    to: recipient,
    subject,
    body,
    tone: existing.tone,
    statusLabel: undefined,
    statusDetail: undefined,
    safetyChecklist: [],
    approval: undefined,
  }, {
    contentRevision: nextContentRevision(existing.contentRevision),
    editedFields: existing.editedFields,
  });
}

function transformEmailProps(
  current: Record<string, unknown>,
  transformation: string,
): WorkspaceEmailDraftSurfacePropsV1 {
  const existing = readEmailProps(current);
  const text = normalize(transformation);

  if (isPendingActionReview(text)) {
    return mergeEmailProps(existing, reviewPendingEmailActionProps(existing), false);
  }

  if (isSendCorrection(text)) {
    const body = safeDraftBody(existing.body, applySimpleReplacement(existing.body, transformation));
    return mergeEmailProps(existing, {
      body,
      statusLabel: "Send canceled",
      statusDetail: "Send canceled. The draft was updated in the workspace only. No mail has been sent.",
      safetyChecklist: ["Nothing was sent.", "Review the revised draft before any future send request."],
      approval: undefined,
    }, true);
  }

  if (/\b(shorten|shorter|concise|three sentences?)\b/.test(text)) {
    return mergeEmailProps(existing, {
      tone: existing.tone,
      body: safeDraftBody(existing.body, shortenBody(existing.body)),
      statusLabel: undefined,
      statusDetail: undefined,
      safetyChecklist: [],
      approval: undefined,
    }, true);
  }

  if (/\b(less confrontational|confrontational|escalation|diplomatic)\b/.test(text)) {
    return mergeEmailProps(existing, {
      tone: "formal",
      body: safeDraftBody(existing.body, softenEscalation(existing.body)),
      statusLabel: undefined,
      statusDetail: undefined,
      safetyChecklist: [],
      approval: undefined,
    }, true);
  }

  if (/\b(warmer|friendly|friendlier|softer)\b/.test(text)) {
    const proposedBody = existing.body.includes("I hope you are doing well.")
      ? existing.body
      : existing.body.replace(/\n\n/, "\n\nI hope you are doing well.\n\n");
    const body = safeDraftBody(existing.body, proposedBody);

    return mergeEmailProps(existing, {
      tone: "warm",
      body,
      statusLabel: undefined,
      statusDetail: undefined,
      safetyChecklist: [],
      approval: undefined,
    }, true);
  }

  if (/\b(professional|formal)\b/.test(text)) {
    return mergeEmailProps(existing, {
      tone: "formal",
      subject: existing.subject || "Friday availability",
      body: safeDraftBody(existing.body, formalizeGreeting(existing.body)),
      statusLabel: undefined,
      statusDetail: undefined,
      safetyChecklist: [],
      approval: undefined,
    }, true);
  }

  return updateEmailProps(current, transformation);
}

function readEmailProps(props: Record<string, unknown>): WorkspaceEmailDraftSurfacePropsV1 {
  const current = readWorkspaceEmailDraftSurfacePropsV1(props);
  if (current) return current;

  return createWorkspaceEmailDraftSurfacePropsV1({
    to: isWorkspaceEmailDraftFieldValue("to", props.to) ? props.to : "",
    subject: isWorkspaceEmailDraftFieldValue("subject", props.subject)
      ? props.subject
      : "Friday availability",
    body: isWorkspaceEmailDraftFieldValue("body", props.body)
      ? props.body
      : "Hi,\n\nTell me what this email should say.\n\nBest,",
    tone: props.tone === "formal" || props.tone === "direct" || props.tone === "warm" ? props.tone : "warm",
    statusLabel: readLegacyOptionalString(props.statusLabel, 512, false),
    statusDetail: readLegacyOptionalString(props.statusDetail, 4_096, true),
    safetyChecklist: readLegacyStringArray(props.safetyChecklist, 16, 1_024),
    approval: readEmailApproval(props.approval),
  }, { contentRevision: 0 });
}

function readEmailApproval(value: unknown): WorkspaceEmailDraftSurfacePropsV1["approval"] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const approval = value as Record<string, unknown>;
  return approval.actionId === "open_mail_compose"
    && typeof approval.previewRevision === "string"
    && approval.previewRevision.length > 0
    && approval.previewRevision.length <= 512
    && !hasUnsafeSingleLineControlCharacter(approval.previewRevision)
    ? { actionId: "open_mail_compose", previewRevision: approval.previewRevision }
    : undefined;
}

function readLegacyOptionalString(
  value: unknown,
  maximumLength: number,
  allowLineBreaks: boolean,
) {
  if (
    typeof value !== "string"
    || value.length > maximumLength
    || (allowLineBreaks
      ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)
      : hasUnsafeSingleLineControlCharacter(value))
  ) {
    return undefined;
  }
  return value;
}

function readLegacyStringArray(
  value: unknown,
  maximumItems: number,
  maximumItemLength: number,
) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((item): item is string => (
    typeof item === "string"
    && item.length <= maximumItemLength
    && !hasUnsafeSingleLineControlCharacter(item)
  )))).slice(0, maximumItems);
}

function safeDraftBody(currentBody: string, proposedBody: string) {
  return isWorkspaceEmailDraftFieldValue("body", proposedBody)
    ? proposedBody
    : currentBody;
}

function mergeEmailProps(
  existing: WorkspaceEmailDraftSurfacePropsV1,
  patch: Partial<WorkspaceEmailDraftContentV1>,
  contentChanged: boolean,
) {
  const currentProps: WorkspaceEmailDraftContentV1 = {
    to: existing.to,
    subject: existing.subject,
    body: existing.body,
    tone: existing.tone,
    ...(existing.statusLabel === undefined ? {} : { statusLabel: existing.statusLabel }),
    ...(existing.statusDetail === undefined ? {} : { statusDetail: existing.statusDetail }),
    ...(existing.safetyChecklist === undefined ? {} : { safetyChecklist: existing.safetyChecklist }),
    ...(existing.approval === undefined ? {} : { approval: existing.approval }),
  };
  return createWorkspaceEmailDraftSurfacePropsV1({
    ...currentProps,
    ...patch,
  }, {
    contentRevision: contentChanged
      ? nextContentRevision(existing.contentRevision)
      : existing.contentRevision,
    editedFields: existing.editedFields,
  });
}

function nextContentRevision(current: number) {
  return current < Number.MAX_SAFE_INTEGER ? current + 1 : current;
}

function hasUnsafeSingleLineControlCharacter(value: string) {
  return /[\u0000-\u001F\u007F]/.test(value);
}

function isNormalWorkspaceEmailDraftSurface(
  surface: SurfaceInstance | undefined,
): surface is SurfaceInstance {
  return surface?.id === WORKSPACE_EMAIL_DRAFT_SURFACE_ID
    && surface.kind === "email_draft";
}

function formalizeGreeting(body: string) {
  return body.replace(/^Hi( [^,\n]+)?,/m, "Hello$1,");
}

function buildBody(currentBody: string, sentence: string | null, recipient: string) {
  if (!sentence) {
    return currentBody;
  }

  const greeting = recipient ? `Hi ${recipient},` : "Hi,";
  const usableCurrent = currentBody.includes("Tell me what this email should say.") ? "" : currentBody;
  const withoutSignoff = usableCurrent
    .replace(/^Hi(?: [A-Za-z]+)?,\n\n/, "")
    .replace(/\n\nBest,$/, "")
    .trim();
  const nextBody = [withoutSignoff, sentence].filter(Boolean).join("\n\n");

  return `${greeting}\n\n${nextBody}\n\nBest,`;
}

function sentenceFromInstruction(instruction: string) {
  const text = normalize(instruction);

  if (/\b(write|draft|compose|start).*\b(email|mail|message)\b/.test(text) && !/\b(that|saying|say|tell|mention|include|about)\b/.test(text)) {
    return null;
  }

  if (/\b(after 3|after three)\b/.test(text)) {
    return "I am available after 3.";
  }

  if (/\b(free|available).*\bfriday\b/.test(text) || /\bfriday\b.*\b(free|available)\b/.test(text)) {
    return /\bafter\b/.test(text) ? "I am available on Friday after 3." : "I am free on Friday.";
  }

  const contentClause = extractContentClause(instruction);
  if (contentClause) {
    return normalizeDraftSentence(contentClause);
  }

  const cleaned = instruction
    .replace(/\b(write|draft|compose|start)\s+(an?\s+)?(email|mail|message|reply)\b/gi, " ")
    .replace(/\b(to|for)\s+[A-Z][a-z]+\b/g, " ")
    .replace(/\b(email|mail|message|that|tell|include|add|say|mention|also|insert|this|into|the)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned ? normalizeDraftSentence(cleaned) : null;
}

function subjectFromInstruction(instruction: string, current: string) {
  const text = normalize(instruction);
  if (/\bproposal|delivery date|september\b/.test(text)) {
    return "Proposal timing";
  }

  if (/\bfriday|available|availability|free\b/.test(text)) {
    return "Friday availability";
  }

  return current || "Follow-up";
}

function supportingProps(
  kind: SurfaceKind,
): CalendarPanelProps | MailPanelProps | NotesPanelProps | RemindersPanelProps | FilesPanelProps | TableFrameProps | ChartFrameProps {
  if (kind === "calendar") {
    return {
      title: "Calendar",
      status: "loading",
      items: [],
    };
  }

  if (kind === "mail") {
    return {
      title: "Inbox",
      status: "loading",
      messages: [],
    };
  }

  if (kind === "notes") {
    return {
      title: "Recent notes",
      status: "loading",
      notes: [],
    };
  }

  if (kind === "reminders") {
    return {
      title: "Reminder draft",
      status: "needs_approval",
      reminders: [
        {
          id: "draft-reminder",
          title: "Follow up with Jacob",
          detail: "Preview only. Real creation requires approval.",
          dueAt: "tomorrow 10:00",
        },
      ],
      warnings: ["Reminders creation is approval-gated and the real adapter is not implemented yet."],
    };
  }

  if (kind === "files" || kind === "document") {
    return {
      title: "Trusted files",
      status: "empty",
      files: [],
      warnings: ["File search reads only trusted local roots."],
    };
  }

  if (kind === "table") {
    const tableProps: TableFrameProps & {
      surfaceCompilerMetadata: WorkspaceSurfaceSemanticMetadataV1;
    } = {
      title: "Sample table",
      columns: ["Item", "Signal", "Use"],
      rows: [
        { Item: "Calendar", Signal: "Friday after 3 PM", Use: "Availability" },
        { Item: "Notes", Signal: "Warm tone", Use: "Email style" },
      ],
      surfaceCompilerMetadata: {
        version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
        comparison: null,
        relations: [],
        sourceObjectBindings: [],
        alignedTable: {
          version: WORKSPACE_ALIGNED_TABLE_VERSION,
          title: "Sample table",
          columns: [
            { id: "sample-table:column:item", label: "Item", role: "row_header" },
            { id: "sample-table:column:signal", label: "Signal", role: "data" },
            { id: "sample-table:column:use", label: "Use", role: "data" },
          ],
          rows: [
            {
              id: "sample-table:row:calendar",
              cells: [
                { columnId: "sample-table:column:item", value: "Calendar" },
                { columnId: "sample-table:column:signal", value: "Friday after 3 PM" },
                { columnId: "sample-table:column:use", value: "Availability" },
              ],
            },
            {
              id: "sample-table:row:notes",
              cells: [
                { columnId: "sample-table:column:item", value: "Notes" },
                { columnId: "sample-table:column:signal", value: "Warm tone" },
                { columnId: "sample-table:column:use", value: "Email style" },
              ],
            },
          ],
        },
      },
    };
    return tableProps;
  }

  return {
    title: "Sample chart",
    series: [
      { id: "weekday:mon", label: "Mon", value: 34 },
      { id: "weekday:tue", label: "Tue", value: 52 },
      { id: "weekday:wed", label: "Wed", value: 43 },
      { id: "weekday:thu", label: "Thu", value: 65 },
      { id: "weekday:fri", label: "Fri", value: 82 },
    ],
  };
}

function preferredZone(kind: SurfaceKind) {
  if (kind === "calendar") return "top_left";
  if (kind === "mail") return "top_left";
  if (kind === "notes" || kind === "table") return "bottom_left";
  if (kind === "reminders" || kind === "files" || kind === "document") return "bottom_left";
  if (kind === "chart") return "top_left";
  return "left";
}

function getPrimarySurface(session: WorkspaceSession) {
  return session.surfaces.find((surface) => surface.id === session.primarySurfaceId) ?? null;
}

function getCloseTarget(session: WorkspaceSession, text: string) {
  if (!/\b(close|hide|collapse|dismiss|remove)\b/.test(text)) {
    return null;
  }

  if (/\bcalendar\b/.test(text)) return findSurfaceByKind(session, "calendar");
  if (/\b(mail|email|inbox|messages)\b/.test(text)) return findSurfaceByKind(session, "mail");
  if (/\bnotes?\b/.test(text)) return findSurfaceByKind(session, "notes");
  if (/\breminders?\b/.test(text)) return findSurfaceByKind(session, "reminders");
  if (/\b(files?|folder|pdf|document)\b/.test(text)) return findSurfaceByKind(session, "files") ?? findSurfaceByKind(session, "document");
  if (/\b(chart|graph)\b/.test(text)) return findSurfaceByKind(session, "chart");
  if (/\b(table|spreadsheet)\b/.test(text)) return findSurfaceByKind(session, "table");
  if (/\bemail|draft|message\b/.test(text)) return getPrimarySurface(session);

  return null;
}

function findSurfaceByKind(session: WorkspaceSession, kind: SurfaceKind) {
  return session.surfaces.find((surface) => surface.kind === kind && surface.status !== "hidden") ?? null;
}

function isCreateEmailDraft(text: string) {
  return /\b(draft|write|compose|start).*\b(email|mail|message)\b/.test(text) || /^draft an email\b/.test(text) || /\b(draft|write|compose).*\breply\b/.test(text);
}

function isSupportingRequest(text: string, kind: SurfaceKind) {
  if (kind === "chart") return /\b(draw|show|create|make).*\b(graph|chart)\b/.test(text);
  if (kind === "table") return /\b(show|create|make|draw|add).*\b(table|spreadsheet)\b/.test(text);
  return false;
}

function beginsWithSupportLookup(text: string) {
  return /^(check|show|use|open|pull up|bring up)\b/.test(text) || /\b(as supporting|supporting context|context only)\b/.test(text);
}

function isTransformation(text: string) {
  return /\b(make it|make this|warmer|friendly|friendlier|more professional|formal|shorten|shorter|concise|clearer|less confrontational|escalation|diplomatic)\b/.test(text);
}

function isCompletion(text: string) {
  return /\b(send|export|save|copy)\b/.test(text) && /\b(email|draft|this|it)\b/.test(text);
}

function isEmailDraftFollowup(text: string) {
  return isCompletion(text) || isTransformation(text) || isPendingActionReview(text) || /\b(email|draft|message|reply|write|say|tell|mention|include|follow up|decline|approve|agree|stop|undo|do not send|don't send|change|subject|recipient)\b/.test(text);
}

function completionAction(text: string): "send" | "export" | "save" | "copy" {
  if (/\bexport\b/.test(text)) return "export";
  if (/\bsave\b/.test(text)) return "save";
  if (/\bcopy\b/.test(text)) return "copy";
  return "send";
}

function completionEmailProps(
  current: Record<string, unknown>,
  action: "send" | "export" | "save" | "copy",
): WorkspaceEmailDraftSurfacePropsV1 {
  const existing = readEmailProps(current);
  const label = `${capitalize(action)} ready for approval`;

  if (action === "send") {
    const approval = createPendingApprovalBinding(
      "open_mail_compose",
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
    );
    return mergeEmailProps(existing, {
      statusLabel: label,
      statusDetail: `Send needs explicit approval. Recipient: ${existing.to || "not confirmed"}. Subject: ${existing.subject || "untitled"}. No mail has been sent.`,
      safetyChecklist: [
        "Review recipient, subject, body, attachments, and timing before approval.",
        "Do not use Reply All, add recipients, or send externally until explicitly confirmed.",
      ],
      approval: {
        actionId: "open_mail_compose",
        previewRevision: approval.previewRevision,
      },
    }, false);
  }

  return mergeEmailProps(existing, {
    statusLabel: label,
    statusDetail: `${label}. This is still only in the Adaptive Surface workspace. No mail has been sent.`,
    safetyChecklist: ["Review the draft before using it outside the app."],
    approval: undefined,
  }, false);
}

function reviewPendingEmailActionProps(
  existing: WorkspaceEmailDraftSurfacePropsV1,
): Partial<WorkspaceEmailDraftContentV1> {
  if (existing.statusLabel === "Send ready for approval") {
    return {
      statusLabel: "Send ready for approval",
      statusDetail: `Pending action: send this email after explicit approval. Recipient: ${existing.to || "not confirmed"}. Subject: ${existing.subject || "untitled"}. No mail has been sent.`,
      safetyChecklist: [
        "No send action will run until the user explicitly approves it.",
        "Review recipient, subject, body, attachments, and timing before approval.",
      ],
    };
  }

  if (existing.statusLabel) {
    const safetyChecklist = existing.safetyChecklist ?? [];
    return {
      statusLabel: existing.statusLabel,
      statusDetail: `${existing.statusLabel}. This remains only in the Adaptive Surface workspace until explicitly approved.`,
      safetyChecklist: safetyChecklist.length ? safetyChecklist : ["No external action has run."],
    };
  }

  return {
    statusLabel: "No pending email action",
    statusDetail: "There is no email send, forward, delete, archive, schedule, or mailbox change waiting for approval.",
    safetyChecklist: ["No external email or mailbox action has run."],
  };
}

function extractRecipient(instruction: string) {
  const match = instruction.match(/\b(?:to|for)\s+([A-Z][a-z]+|[a-z]+)/);
  return match?.[1] ? titleCase(match[1]) : null;
}

function extractContentClause(instruction: string) {
  const match = instruction.match(/\b(?:saying|that|tell(?:ing)?\s+(?:them|him|her|everyone|[A-Z][a-z]+)|reply\s+that|explain\s+that|ask\s+for)\s+(.+?)[.?!]?$/i);
  return match?.[1]?.trim() ?? null;
}

function normalizeDraftSentence(value: string) {
  const cleaned = value
    .replace(/[.?!]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;
  return `${capitalize(cleaned)}.`;
}

function isSendCorrection(text: string) {
  return /\b(stop|cancel|undo|do not send|don't send|dont send)\b/.test(text);
}

function isPendingActionReview(text: string) {
  return /\b(what are you about to do|what will you do|what did you understand|what are you going to do|show me what.*approve|being asked to approve)\b/.test(text);
}

function applySimpleReplacement(body: string, instruction: string) {
  const match = instruction.match(/\bchange\s+(.+?)\s+to\s+(.+?)[.?!]?$/i);
  if (!match?.[1] || !match?.[2]) {
    return body;
  }

  const from = match[1].trim();
  const to = match[2].trim();
  return body.replace(new RegExp(escapeRegExp(from), "gi"), to);
}

function shortenBody(body: string) {
  const lines = body.split("\n");
  const greeting = lines.find((line) => /^hello|^hi/i.test(line.trim())) ?? "Hi,";
  const signoff = lines.find((line) => /^best/i.test(line.trim())) ?? "Best,";
  const sentences = body
    .replace(/^Hi(?: [^,\n]+)?,/i, "")
    .replace(/^Hello(?: [^,\n]+)?,/i, "")
    .replace(/\n\nBest,$/i, "")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .slice(0, 3);

  return `${greeting}\n\n${sentences.join(" ")}\n\n${signoff}`;
}

function softenEscalation(body: string) {
  if (body.includes("I want to keep this constructive")) {
    return body;
  }

  return body.replace(/\n\n/, "\n\nI want to keep this constructive while keeping the escalation clear.\n\n");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalize(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function titleCase(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1).toLowerCase()}`;
}

function capitalize(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}
