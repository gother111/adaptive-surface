import type {
  EmailEvidence,
  EmailTriageMessage,
  InboxDashboard,
  InboxLaneId,
  MailboxRole,
} from "@/email-intelligence";

export type EmailDashboardStatus = "scanning" | "complete" | "complete_with_gaps" | "failed" | "stale";
export type ConfidenceBand = "high" | "medium" | "low" | "unrated";

export interface EmailDashboardScopeV1 {
  accountIds: string[];
  mailboxRoles: MailboxRole[];
  since: string | null;
  until: string | null;
}

export interface EmailDashboardCoverageMailboxV1 {
  mailboxId: string;
  accountId: string;
  role: MailboxRole;
  label: string;
  discovered: number;
  analyzed: number;
  unavailable: number;
  explicitlyExcluded: number;
  failed: number;
}

export interface EmailDashboardCoverageErrorV1 {
  id: string;
  mailboxId: string | null;
  code: string;
  message: string;
  retryable: boolean;
}

export interface EmailDashboardCoverageV1 {
  discovered: number;
  analyzed: number;
  unavailable: number;
  explicitlyExcluded: number;
  failed: number;
  bodiesAnalyzed: number;
  bodiesUnavailable: number;
  attachmentsAnalyzed: number;
  attachmentsNotAnalyzed: number;
  mailboxes: EmailDashboardCoverageMailboxV1[];
  errors: EmailDashboardCoverageErrorV1[];
}

export interface EmailDashboardLaneV1 {
  id: InboxLaneId;
  title: string;
  description: string;
  threadIds: string[];
}

export interface EmailDashboardThreadV1 {
  threadId: string;
  messageIds: string[];
  laneId: InboxLaneId;
  subject: string;
  participants: string[];
  latestReceivedAt: string | null;
  mailboxRoles: MailboxRole[];
  unreadCount: number;
  messageCount: number;
  projectId: string | null;
  attentionReason: string;
  confidence: {
    band: ConfidenceBand;
    calibratedScore: number | null;
    reasons: string[];
  };
  assessmentStatus: "assessed" | "guarded" | "needs_review" | "unavailable";
  evidenceIds: string[];
  suggestedActions: Array<{
    id: string;
    label: string;
    kind: "open" | "summarize" | "draft_reply" | "track";
  }>;
}

export interface EmailDashboardEvidenceV1 {
  evidenceId: string;
  threadId: string;
  messageId: string | null;
  claimKind: "fact" | "inference";
  sourceKind: "header" | "body_span" | "thread_context" | "user_preference" | "deterministic_guard";
  label: string;
  excerpt: string | null;
  locator: { field?: string; start?: number; end?: number } | null;
  availability: "available" | "unavailable";
}

export interface EmailDashboardSurfacePropsV1 {
  schema: "seemless.email_dashboard.v1";
  dashboardId: string;
  revision: number;
  generatedAtMs: number;
  status: EmailDashboardStatus;
  scope: EmailDashboardScopeV1;
  coverage: EmailDashboardCoverageV1;
  lanes: EmailDashboardLaneV1[];
  threads: EmailDashboardThreadV1[];
  evidence: EmailDashboardEvidenceV1[];
  provenance: {
    owner: "control_plane";
    kind: "inbox_triage";
    source: "apple_mail";
    sourceCapabilityId: "mail.search";
    fullBodiesRead: boolean;
    rawAppleContentPersisted: false;
    writesToMailbox: false;
  };
}

export interface BuildEmailDashboardSurfacePropsInput {
  dashboard: InboxDashboard;
  messages: EmailTriageMessage[];
  dashboardId: string;
  revision: number;
  scope: EmailDashboardScopeV1;
}

const LANE_DESCRIPTIONS: Record<InboxLaneId, string> = {
  attention_now: "Time-sensitive requests, commitments, money, security, or direct decisions.",
  tracking: "Threads waiting on somebody else or worth monitoring.",
  check_junk_trash: "Messages recovered from Junk or Trash; review before retention expires.",
  useful: "Relevant context without a verified immediate deadline.",
  low_priority: "Lower-signal messages kept visible and counted.",
  unsure: "Unavailable, conflicting, or insufficient evidence; the app abstained.",
};

export function buildEmailDashboardSurfaceProps(
  input: BuildEmailDashboardSurfacePropsInput,
): EmailDashboardSurfacePropsV1 {
  const messageById = new Map(input.messages.map((message) => [message.id, message]));
  const evidence: EmailDashboardEvidenceV1[] = [];
  const items = input.dashboard.lanes.flatMap((lane) => lane.items);
  const itemsByThread = new Map<string, typeof items>();
  for (const item of items) {
    const group = itemsByThread.get(item.threadId) ?? [];
    group.push(item);
    itemsByThread.set(item.threadId, group);
  }

  const threads: EmailDashboardThreadV1[] = [];
  for (const [threadId, threadItems] of itemsByThread) {
    const ranked = [...threadItems].sort((left, right) => right.priorityScore - left.priorityScore);
    const representative = ranked[0];
    const threadMessages = threadItems
      .map((item) => messageById.get(item.messageId))
      .filter((message): message is EmailTriageMessage => Boolean(message));
    const evidenceIds: string[] = [];
    for (const item of threadItems) {
      item.evidence.forEach((sourceEvidence, index) => {
        const evidenceId = `evidence:${item.messageId}:${index}`;
        evidenceIds.push(evidenceId);
        evidence.push(toSurfaceEvidence(evidenceId, threadId, item.messageId, sourceEvidence));
      });
    }
    threads.push({
      threadId,
      messageIds: threadItems.map((item) => item.messageId),
      laneId: representative.lane,
      subject: representative.subject,
      participants: unique(threadItems.map((item) => item.sender)),
      latestReceivedAt: latestTimestamp(threadItems.map((item) => item.receivedAt)),
      mailboxRoles: unique(threadItems.map((item) => item.mailboxRole)),
      unreadCount: threadItems.filter((item) => !item.isRead).length,
      messageCount: threadItems.length,
      projectId: null,
      attentionReason: representative.reason,
      confidence: {
        band: "unrated",
        calibratedScore: null,
        reasons: unique([
          "Priority strength is not calibrated yet, so no numeric confidence is shown.",
          ...representative.warnings,
        ]),
      },
      assessmentStatus: threadMessages.some((message) => !message.bodyAvailable || message.error)
        ? "unavailable"
        : representative.lane === "unsure"
          ? "needs_review"
          : "guarded",
      evidenceIds: unique(evidenceIds),
      suggestedActions: [{
        id: `open:${threadId}`,
        label: representative.suggestedAction,
        kind: "open",
      }],
    });
  }

  const lanes = input.dashboard.lanes.map((lane) => ({
    id: lane.id,
    title: lane.label,
    description: LANE_DESCRIPTIONS[lane.id],
    threadIds: threads.filter((thread) => thread.laneId === lane.id).map((thread) => thread.threadId),
  }));
  const mailboxes = buildMailboxCoverage(input.messages);
  const errors = input.messages
    .filter((message) => message.error)
    .map((message) => ({
      id: `mail-error:${message.id}`,
      mailboxId: mailboxId(message),
      code: "message_unavailable",
      message: message.error ?? "Message body unavailable.",
      retryable: true,
    }));
  const coverage: EmailDashboardCoverageV1 = {
    discovered: input.dashboard.coverage.discovered,
    analyzed: input.dashboard.coverage.analyzed,
    unavailable: input.dashboard.coverage.bodyUnavailable,
    explicitlyExcluded: 0,
    failed: input.dashboard.coverage.failed,
    bodiesAnalyzed: input.dashboard.coverage.analyzed,
    bodiesUnavailable: input.dashboard.coverage.bodyUnavailable,
    attachmentsAnalyzed: 0,
    attachmentsNotAnalyzed: 0,
    mailboxes,
    errors,
  };

  return {
    schema: "seemless.email_dashboard.v1",
    dashboardId: input.dashboardId,
    revision: input.revision,
    generatedAtMs: input.dashboard.generatedAt,
    status: coverage.failed === coverage.discovered && coverage.discovered > 0
      ? "failed"
      : coverage.unavailable > 0 || coverage.failed > 0
        ? "complete_with_gaps"
        : "complete",
    scope: input.scope,
    coverage,
    lanes,
    threads,
    evidence,
    provenance: {
      owner: "control_plane",
      kind: "inbox_triage",
      source: "apple_mail",
      sourceCapabilityId: "mail.search",
      fullBodiesRead: coverage.bodiesAnalyzed > 0,
      rawAppleContentPersisted: false,
      writesToMailbox: false,
    },
  };
}

export function validateEmailDashboardSurfaceProps(
  value: unknown,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!value || typeof value !== "object") return { ok: false, errors: ["Dashboard payload must be an object."] };
  const props = value as Partial<EmailDashboardSurfacePropsV1>;
  if (props.schema !== "seemless.email_dashboard.v1") errors.push("Unsupported email dashboard schema.");
  if (!Array.isArray(props.threads) || !Array.isArray(props.lanes) || !Array.isArray(props.evidence)) {
    errors.push("Dashboard threads, lanes, and evidence must be arrays.");
    return { ok: false, errors };
  }
  if (!props.coverage) {
    errors.push("Dashboard coverage is required.");
  } else if (
    props.coverage.discovered !==
    props.coverage.analyzed + props.coverage.unavailable + props.coverage.explicitlyExcluded + props.coverage.failed
  ) {
    errors.push("Coverage must account for every discovered message.");
  }

  const threadIds = props.threads.map((thread) => thread.threadId);
  if (new Set(threadIds).size !== threadIds.length) errors.push("Thread IDs must be globally unique.");
  const evidenceById = new Map(props.evidence.map((item) => [item.evidenceId, item]));
  for (const thread of props.threads) {
    const laneCount = props.lanes.reduce(
      (count, lane) => count + lane.threadIds.filter((id) => id === thread.threadId).length,
      0,
    );
    if (laneCount !== 1) {
      errors.push(`Every thread must appear in exactly one lane; ${thread.threadId} appeared ${laneCount} times.`);
    }
    for (const evidenceId of thread.evidenceIds) {
      const evidenceItem = evidenceById.get(evidenceId);
      if (!evidenceItem || evidenceItem.threadId !== thread.threadId) {
        errors.push(`Evidence ${evidenceId} must resolve to thread ${thread.threadId}.`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function toSurfaceEvidence(
  evidenceId: string,
  threadId: string,
  messageId: string,
  evidence: EmailEvidence,
): EmailDashboardEvidenceV1 {
  const isPreference = evidence.source === "user_preference";
  return {
    evidenceId,
    threadId,
    messageId,
    claimKind: isPreference ? "inference" : "fact",
    sourceKind: isPreference
      ? "user_preference"
      : evidence.source === "body"
        ? "body_span"
        : evidence.source === "mailbox"
          ? "deterministic_guard"
          : "header",
    label: evidence.source.replace(/_/g, " "),
    excerpt: evidence.quote,
    locator: { field: evidence.source },
    availability: "available",
  };
}

function buildMailboxCoverage(messages: EmailTriageMessage[]): EmailDashboardCoverageMailboxV1[] {
  const groups = new Map<string, EmailTriageMessage[]>();
  for (const message of messages) {
    const id = mailboxId(message);
    const group = groups.get(id) ?? [];
    group.push(message);
    groups.set(id, group);
  }
  return [...groups.entries()].map(([id, group]) => ({
    mailboxId: id,
    accountId: group[0].accountId,
    role: group[0].mailboxRole,
    label: group[0].mailbox,
    discovered: group.length,
    analyzed: group.filter((message) => message.bodyAvailable && !message.error).length,
    unavailable: group.filter((message) => !message.bodyAvailable && !message.error).length,
    explicitlyExcluded: 0,
    failed: group.filter((message) => Boolean(message.error)).length,
  }));
}

function mailboxId(message: EmailTriageMessage): string {
  return `${message.accountId}:${message.mailboxRole}:${message.mailbox}`;
}

function latestTimestamp(values: Array<string | null>): string | null {
  return values.filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
