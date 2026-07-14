import {
  PROJECT_CATCHUP_SCHEMA_VERSION,
  type DemoReceiptV1,
  type ProjectCatchUpApprovalDecisionV1,
  type ProjectCatchUpJudgeFlowV1,
  type ProjectCatchUpReminderPreviewV1,
  type ProjectCatchUpReplyDraftV1,
  type ProjectCatchUpReplyFieldV1,
} from "@/project-catchup/contracts";
import {
  FICTIONAL_DEMO_EVIDENCE,
  FICTIONAL_DEMO_REQUEST,
} from "@/project-catchup/fixtures/fictional-demo-project";
import type {
  EmailDraftSurfaceProps,
  FoundationSurfaceProps,
  SurfaceInstance,
  WorkspacePatch,
  WorkspaceSession,
} from "@/workspace/types";

export const PROJECT_CATCHUP_JUDGE_FOLLOW_UP =
  "Turn that into a reply and remind me to follow up Friday.";
export const PROJECT_CATCHUP_JUDGE_FLOW_CONTEXT_KEY = "projectCatchUpJudgeFlow";
export const PROJECT_CATCHUP_JUDGE_ACTION_AT_MS = Date.parse("2026-07-14T10:02:00.000Z");
export const PROJECT_CATCHUP_JUDGE_RECEIPT_AT_MS = Date.parse("2026-07-14T10:03:00.000Z");

const JUDGE_SESSION_ID = "workspace-session-project-catchup-demo";
const REMINDER_ACTION_PROPOSAL_ID = `${FICTIONAL_DEMO_REQUEST.surfaceIds.approval}:proposal:create-reminder`;
const REMINDER_PREVIEW_ID = `${FICTIONAL_DEMO_REQUEST.surfaceIds.approval}:preview`;
const REMINDER_PREVIEW_REVISION = `${REMINDER_PREVIEW_ID}:revision:1`;
const REMINDER_DUE_AT = "2026-07-17T09:00:00.000Z";

export type ProjectCatchUpJudgeTransitionFailureReason =
  | "not_demo_session"
  | "brief_not_ready"
  | "command_mismatch"
  | "already_started"
  | "reply_not_found"
  | "approval_mismatch"
  | "already_resolved";

export type ProjectCatchUpJudgeTransition =
  | { ok: true; patches: WorkspacePatch[] }
  | {
      ok: false;
      reason: ProjectCatchUpJudgeTransitionFailureReason;
      patches: [];
    };

export interface ProjectCatchUpApprovalResolutionV1 {
  approvalId: string;
  actionProposalId: string;
  previewId: string;
  previewRevision: string;
  decision: ProjectCatchUpApprovalDecisionV1;
}

export function createProjectCatchUpJudgeFollowUpPatches(
  session: WorkspaceSession,
  utterance: string,
  nowMs = PROJECT_CATCHUP_JUDGE_ACTION_AT_MS,
): ProjectCatchUpJudgeTransition {
  const sessionFailure = validateDemoBriefSession(session);
  if (sessionFailure) {
    return failure(sessionFailure);
  }
  if (!isCanonicalFollowUp(utterance)) {
    return failure("command_mismatch");
  }
  if (
    readProjectCatchUpJudgeFlow(session) ||
    hasSurface(session, FICTIONAL_DEMO_REQUEST.surfaceIds.reply) ||
    hasSurface(session, FICTIONAL_DEMO_REQUEST.surfaceIds.approval) ||
    hasSurface(session, FICTIONAL_DEMO_REQUEST.surfaceIds.receipt)
  ) {
    return failure("already_started");
  }

  const flow = createInitialJudgeFlow();
  const replySurface = createReplySurface(flow, nowMs);
  const approvalSurface = createApprovalSurface(flow, utterance, nowMs);

  return success([
    {
      type: "UPDATE_SURFACE",
      surfaceId: FICTIONAL_DEMO_REQUEST.surfaceIds.brief,
      props: {},
      role: "supporting",
      zone: "rightRail",
    },
    { type: "CREATE_SURFACE", surface: replySurface },
    { type: "CREATE_SURFACE", surface: approvalSurface },
    { type: "SET_PRIMARY_SURFACE", surfaceId: replySurface.id },
    {
      type: "APPEND_UTTERANCE",
      utterance: {
        id: "utterance:project-catchup-demo:follow-up",
        text: utterance,
        createdAt: nowMs,
      },
    },
    {
      type: "STORE_CONTEXT_RESULT",
      key: PROJECT_CATCHUP_JUDGE_FLOW_CONTEXT_KEY,
      value: flow,
    },
  ]);
}

export function updateProjectCatchUpJudgeReplyPatches(
  session: WorkspaceSession,
  field: ProjectCatchUpReplyFieldV1,
  value: string,
): ProjectCatchUpJudgeTransition {
  if (!isDemoSession(session)) {
    return failure("not_demo_session");
  }
  const flow = readProjectCatchUpJudgeFlow(session);
  const replySurface = session.surfaces.find(
    (surface) => surface.id === FICTIONAL_DEMO_REQUEST.surfaceIds.reply,
  );
  if (
    !flow ||
    !replySurface ||
    replySurface.kind !== "email_draft" ||
    !isProjectCatchUpJudgeReplySurface(replySurface.id, replySurface.props)
  ) {
    return failure("reply_not_found");
  }

  const editedFields = flow.reply.editedFields.includes(field)
    ? flow.reply.editedFields
    : [...flow.reply.editedFields, field];
  const reply: ProjectCatchUpReplyDraftV1 = {
    ...flow.reply,
    [field]: value,
    revision: flow.reply.revision + 1,
    editedFields,
  };
  const nextFlow: ProjectCatchUpJudgeFlowV1 = { ...flow, reply };

  return success([
    {
      type: "UPDATE_SURFACE",
      surfaceId: replySurface.id,
      props: {
        [field]: value,
        draftRevision: reply.revision,
        editedFields,
        statusDetail: "Edited locally in judge mode. No mail has been sent.",
      },
    },
    {
      type: "STORE_CONTEXT_RESULT",
      key: PROJECT_CATCHUP_JUDGE_FLOW_CONTEXT_KEY,
      value: nextFlow,
    },
  ]);
}

export function resolveProjectCatchUpJudgeApprovalPatches(
  session: WorkspaceSession,
  resolution: ProjectCatchUpApprovalResolutionV1,
  nowMs = PROJECT_CATCHUP_JUDGE_RECEIPT_AT_MS,
): ProjectCatchUpJudgeTransition {
  if (!isDemoSession(session)) {
    return failure("not_demo_session");
  }
  const flow = readProjectCatchUpJudgeFlow(session);
  if (flow?.stage === "receipt" || hasSurface(session, FICTIONAL_DEMO_REQUEST.surfaceIds.receipt)) {
    return failure("already_resolved");
  }
  const approvalSurface = session.surfaces.find(
    (surface) => surface.id === FICTIONAL_DEMO_REQUEST.surfaceIds.approval,
  );
  if (
    !flow ||
    flow.stage !== "action_preview" ||
    flow.approval.status !== "pending" ||
    !approvalSurface ||
    approvalSurface.kind !== "approval" ||
    !approvalMatches(flow, resolution)
  ) {
    return failure("approval_mismatch");
  }

  const receipt = createReceipt(flow, resolution.decision, nowMs);
  const nextFlow: ProjectCatchUpJudgeFlowV1 = {
    ...flow,
    stage: "receipt",
    approval: {
      ...flow.approval,
      status: "resolved",
      decision: resolution.decision,
      resolvedAtMs: nowMs,
    },
    receipt,
  };

  return success([
    { type: "REMOVE_SURFACE", surfaceId: approvalSurface.id },
    { type: "CREATE_SURFACE", surface: createReceiptSurface(receipt, nowMs) },
    {
      type: "STORE_CONTEXT_RESULT",
      key: PROJECT_CATCHUP_JUDGE_FLOW_CONTEXT_KEY,
      value: nextFlow,
    },
  ]);
}

export function readProjectCatchUpJudgeFlow(
  session: WorkspaceSession,
): ProjectCatchUpJudgeFlowV1 | null {
  const value = session.recentContext[PROJECT_CATCHUP_JUDGE_FLOW_CONTEXT_KEY];
  if (!isRecord(value)) {
    return null;
  }
  if (
    value.schemaVersion !== PROJECT_CATCHUP_SCHEMA_VERSION ||
    value.requestId !== FICTIONAL_DEMO_REQUEST.requestId ||
    (value.stage !== "action_preview" && value.stage !== "receipt") ||
    !isRecord(value.reply) ||
    !isRecord(value.reminderPreview) ||
    !isRecord(value.approval)
  ) {
    return null;
  }
  return value as unknown as ProjectCatchUpJudgeFlowV1;
}

export function isProjectCatchUpJudgeReplySurface(
  surfaceId: string,
  props: Record<string, unknown>,
): boolean {
  return (
    surfaceId === FICTIONAL_DEMO_REQUEST.surfaceIds.reply &&
    props.projectCatchUpJudge === true &&
    props.requestId === FICTIONAL_DEMO_REQUEST.requestId
  );
}

export function readProjectCatchUpJudgeApprovalPreview(
  surfaceId: string,
  props: FoundationSurfaceProps,
): ProjectCatchUpReminderPreviewV1 | null {
  if (
    surfaceId !== FICTIONAL_DEMO_REQUEST.surfaceIds.approval ||
    props.status !== "needs_approval" ||
    props.approval?.actionId !== REMINDER_ACTION_PROPOSAL_ID ||
    !isRecord(props.approval.preview)
  ) {
    return null;
  }
  const preview = props.approval.preview;
  if (
    preview.id !== REMINDER_PREVIEW_ID ||
    preview.requestId !== FICTIONAL_DEMO_REQUEST.requestId ||
    preview.approvalId !== surfaceId ||
    preview.actionProposalId !== REMINDER_ACTION_PROPOSAL_ID ||
    preview.previewRevision !== REMINDER_PREVIEW_REVISION ||
    preview.revision !== 1 ||
    preview.synthetic !== true ||
    preview.requiresApproval !== true ||
    typeof preview.title !== "string" ||
    typeof preview.dueAt !== "string"
  ) {
    return null;
  }
  return preview as unknown as ProjectCatchUpReminderPreviewV1;
}

export function isProjectCatchUpJudgeReceiptSurface(
  surfaceId: string,
  props: FoundationSurfaceProps,
): boolean {
  return (
    surfaceId === FICTIONAL_DEMO_REQUEST.surfaceIds.receipt &&
    props.status === "available" &&
    props.adapter === "in-memory-approval-simulator" &&
    props.provider === "Deterministic judge mode" &&
    props.didOpenExternalApp === false
  );
}

function createInitialJudgeFlow(): ProjectCatchUpJudgeFlowV1 {
  const reply: ProjectCatchUpReplyDraftV1 = {
    schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
    requestId: FICTIONAL_DEMO_REQUEST.requestId,
    actionProposalId: `${FICTIONAL_DEMO_REQUEST.surfaceIds.reply}:proposal`,
    surfaceId: FICTIONAL_DEMO_REQUEST.surfaceIds.reply,
    revision: 1,
    synthetic: true,
    to: "release-lead@example.test",
    subject: "Re: Demo Project launch date",
    body: [
      "Hi,",
      "",
      "Thanks for the update. I can confirm the launch date as soon as we resolve the conflict between Friday, July 17 and Monday, July 20.",
      "",
      "Before we proceed, please confirm:",
      "- the final launch date;",
      "- the approved market scope; and",
      "- whether Legal has cleared the final wording.",
      "",
      "The vendor assets are currently expected on Thursday, July 16.",
      "",
      "Best,",
      "Demo Project owner",
    ].join("\n"),
    tone: "warm" as const,
    evidenceIds: FICTIONAL_DEMO_EVIDENCE.items.map((item) => item.id),
    editedFields: [],
  };
  const reminderPreview: ProjectCatchUpReminderPreviewV1 = {
    schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
    requestId: FICTIONAL_DEMO_REQUEST.requestId,
    id: REMINDER_PREVIEW_ID,
    actionProposalId: REMINDER_ACTION_PROPOSAL_ID,
    approvalId: FICTIONAL_DEMO_REQUEST.surfaceIds.approval,
    revision: 1,
    previewRevision: REMINDER_PREVIEW_REVISION,
    synthetic: true,
    title: "Follow up on the Demo Project launch decision",
    dueAt: REMINDER_DUE_AT,
    timingText: "Friday, July 17 at 09:00 UTC",
    requiresApproval: true,
  };

  return {
    schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
    requestId: FICTIONAL_DEMO_REQUEST.requestId,
    stage: "action_preview",
    reply,
    reminderPreview,
    approval: {
      schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
      id: FICTIONAL_DEMO_REQUEST.surfaceIds.approval,
      requestId: FICTIONAL_DEMO_REQUEST.requestId,
      actionProposalId: reminderPreview.actionProposalId,
      previewId: reminderPreview.id,
      previewRevision: reminderPreview.previewRevision,
      status: "pending",
      decision: null,
      resolvedAtMs: null,
      externalExecutionAllowed: false,
    },
    receipt: null,
  };
}

function createReplySurface(flow: ProjectCatchUpJudgeFlowV1, nowMs: number): SurfaceInstance {
  const props: EmailDraftSurfaceProps & Record<string, unknown> = {
    to: flow.reply.to,
    subject: flow.reply.subject,
    body: flow.reply.body,
    tone: flow.reply.tone,
    statusLabel: "Editable synthetic draft",
    statusDetail: "Editable in memory. No mail has been sent.",
    safetyChecklist: [
      "Recipient uses the reserved example.test domain.",
      "Claims remain grounded in the five fictional evidence records.",
      "There is no Send action in judge mode.",
    ],
    sourceChips: ["5 synthetic sources", "Launch-date conflict", "Legal confirmation missing"],
    projectCatchUpJudge: true,
    requestId: flow.requestId,
    actionProposalId: flow.reply.actionProposalId,
    draftRevision: flow.reply.revision,
    evidenceIds: flow.reply.evidenceIds,
    editedFields: flow.reply.editedFields,
  };

  return {
    id: flow.reply.surfaceId,
    kind: "email_draft",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: nowMs,
    updatedAt: nowMs,
    props,
  };
}

function createApprovalSurface(
  flow: ProjectCatchUpJudgeFlowV1,
  command: string,
  nowMs: number,
): SurfaceInstance {
  const preview = flow.reminderPreview;
  const props: FoundationSurfaceProps = {
    title: "Reminder approval preview",
    status: "needs_approval",
    command,
    adapter: "in-memory-approval-simulator",
    provider: "Deterministic judge mode",
    didOpenExternalApp: false,
    summary: "Review the exact reminder below. Approval is simulated and cannot create a reminder.",
    approval: {
      actionId: preview.actionProposalId,
      label: preview.title,
      preview: { ...preview },
    },
    detail: {
      previewRevision: preview.previewRevision,
      externalExecutionAllowed: false,
      externalEffects: "none",
    },
  };

  return {
    id: flow.approval.id,
    kind: "approval",
    role: "temporary",
    zone: "bottomDock",
    status: "active",
    createdAt: nowMs,
    updatedAt: nowMs,
    props: { ...props },
  };
}

function createReceipt(
  flow: ProjectCatchUpJudgeFlowV1,
  decision: ProjectCatchUpApprovalDecisionV1,
  nowMs: number,
): DemoReceiptV1 {
  return {
    schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
    id: FICTIONAL_DEMO_REQUEST.surfaceIds.receipt,
    requestId: flow.requestId,
    approvalId: flow.approval.id,
    actionProposalId: flow.approval.actionProposalId,
    previewId: flow.approval.previewId,
    previewRevision: flow.approval.previewRevision,
    decision,
    status: decision === "approve" ? "simulated" : "denied",
    message: decision === "approve"
      ? "Approval simulated. No reminder was created."
      : "Reminder denied. No reminder was created.",
    createdAtMs: nowMs,
    executed: false,
    externalEffects: {
      mail: false,
      calendar: false,
      reminders: false,
      files: false,
      network: false,
    },
  };
}

function createReceiptSurface(receipt: DemoReceiptV1, nowMs: number): SurfaceInstance {
  const props: FoundationSurfaceProps = {
    title: "Simulated action receipt",
    status: "available",
    command: PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
    adapter: "in-memory-approval-simulator",
    provider: "Deterministic judge mode",
    didOpenExternalApp: false,
    summary: receipt.message,
    items: [
      {
        id: receipt.id,
        title: receipt.decision === "approve" ? "Approved for simulation" : "Reminder denied",
        sender: "Execution attempted: no · External effects: none",
        preview: receipt.message,
        provenance: `Preview revision: ${receipt.previewRevision}`,
      },
    ],
    detail: {
      decision: receipt.decision,
      executed: receipt.executed,
      mail: receipt.externalEffects.mail,
      calendar: receipt.externalEffects.calendar,
      reminders: receipt.externalEffects.reminders,
      files: receipt.externalEffects.files,
      network: receipt.externalEffects.network,
    },
  };

  return {
    id: receipt.id,
    kind: "document",
    role: "temporary",
    zone: "bottomDock",
    status: "active",
    createdAt: nowMs,
    updatedAt: nowMs,
    props: { ...props },
  };
}

function validateDemoBriefSession(
  session: WorkspaceSession,
): Extract<ProjectCatchUpJudgeTransitionFailureReason, "not_demo_session" | "brief_not_ready"> | null {
  if (!isDemoSession(session)) {
    return "not_demo_session";
  }
  const request = session.recentContext.projectCatchUpRequest;
  if (
    session.recentContext.projectCatchUpDemoPhase !== "brief" ||
    !isRecord(request) ||
    request.requestId !== FICTIONAL_DEMO_REQUEST.requestId ||
    !hasSurface(session, FICTIONAL_DEMO_REQUEST.surfaceIds.sources) ||
    !hasSurface(session, FICTIONAL_DEMO_REQUEST.surfaceIds.brief)
  ) {
    return "brief_not_ready";
  }
  return null;
}

function isDemoSession(session: WorkspaceSession): boolean {
  return session.id === JUDGE_SESSION_ID;
}

function approvalMatches(
  flow: ProjectCatchUpJudgeFlowV1,
  resolution: ProjectCatchUpApprovalResolutionV1,
): boolean {
  return (
    resolution.approvalId === flow.approval.id &&
    resolution.actionProposalId === flow.approval.actionProposalId &&
    resolution.previewId === flow.approval.previewId &&
    resolution.previewRevision === flow.approval.previewRevision &&
    (resolution.decision === "approve" || resolution.decision === "deny")
  );
}

function isCanonicalFollowUp(value: string): boolean {
  return normalizeCommand(value) === normalizeCommand(PROJECT_CATCHUP_JUDGE_FOLLOW_UP);
}

function normalizeCommand(value: string): string {
  return value
    .toLowerCase()
    .replace(/[?.!]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function hasSurface(session: WorkspaceSession, surfaceId: string): boolean {
  return session.surfaces.some((surface) => surface.id === surfaceId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function success(patches: WorkspacePatch[]): ProjectCatchUpJudgeTransition {
  return { ok: true, patches };
}

function failure(reason: ProjectCatchUpJudgeTransitionFailureReason): ProjectCatchUpJudgeTransition {
  return { ok: false, reason, patches: [] };
}
