import type {
  EmailEvidence,
  EmailTriageMessage,
  InboxDashboard,
  InboxLaneId,
  MailboxRole,
} from "@/email-intelligence";
import type { MailSourceSnapshotV1 } from "@/types/context";
import {
  readWorkspaceSurfaceSemanticMetadata,
  type WorkspaceSurfaceSemanticMetadataV1,
} from "@/surface-compiler/workspace-semantic-metadata";

export type EmailDashboardStatus = "scanning" | "complete" | "complete_with_gaps" | "failed" | "stale";
export type ConfidenceBand = "high" | "medium" | "low" | "unrated";
export type EmailDashboardPresentationMode = "command_center" | "detailed";
export type EmailDashboardOutcomeKind =
  | "action_request"
  | "interview"
  | "lead"
  | "rejection"
  | "invoice"
  | "payment"
  | "refund"
  | "security"
  | "verification"
  | "account_change"
  | "booking"
  | "travel"
  | "delivery"
  | "application_update"
  | "receipt"
  | "confirmation"
  | "reference"
  | "newsletter"
  | "promotion"
  | "status_update"
  | "none"
  | "unsure";

export interface EmailDashboardScopeV1 {
  accountScope: "all_configured" | "selected";
  accountIds: string[];
  mailboxRoles: MailboxRole[];
  since: string | null;
  until: string | null;
  untilExclusive: boolean;
  localDate: string | null;
  timeZone: string | null;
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
  accountRoles: Array<{
    accountId: string;
    role: MailboxRole;
    status: "present" | "not_discovered" | "degraded";
    mailboxIds: string[];
    discovered: number;
  }>;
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
  identityStatus: "complete" | "degraded";
  messageIds: string[];
  laneId: InboxLaneId;
  subject: string;
  participants: string[];
  latestReceivedAt: string | null;
  mailboxRoles: MailboxRole[];
  unreadCount: number;
  messageCount: number;
  priorityScore: number;
  projectId: string | null;
  outcomeKind: EmailDashboardOutcomeKind | null;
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

export interface EmailDashboardCommandCenterV1 {
  theme: {
    label: string;
    threadIds: string[];
    evidenceIds: string[];
  } | null;
  categories: Array<{
    categoryId: string;
    label: string;
  }>;
  actionGroups: Array<{
    actionGroupId: string;
    label: string;
    suggestedAction: string;
    threadIds: string[];
    evidenceIds: string[];
  }>;
  duplicateGroups: Array<{
    duplicateGroupId: string;
    kind: "exact_duplicate" | "related_messages";
    label: string;
    messageIds: string[];
    threadIds: string[];
    evidenceIds: string[];
  }>;
  synthesis: {
    status: "pending" | "used" | "fallback" | "unavailable" | "invalid_response";
    provider: "ollama" | null;
    model: "qwen3.5:27b" | null;
    warnings: string[];
  };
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
  sourceSnapshot?: MailSourceSnapshotV1;
  scope: EmailDashboardScopeV1;
  coverage: EmailDashboardCoverageV1;
  presentation: {
    mode: EmailDashboardPresentationMode;
    commandCenter: EmailDashboardCommandCenterV1 | null;
  };
  lanes: EmailDashboardLaneV1[];
  threads: EmailDashboardThreadV1[];
  evidence: EmailDashboardEvidenceV1[];
  surfaceCompilerMetadata?: WorkspaceSurfaceSemanticMetadataV1;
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
  presentationMode?: EmailDashboardPresentationMode;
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
      const message = messageById.get(item.messageId);
      augmentedEvidence(item.evidence, message).forEach((sourceEvidence, index) => {
        const evidenceId = `evidence:${item.messageId}:${index}`;
        evidenceIds.push(evidenceId);
        evidence.push(toSurfaceEvidence(evidenceId, threadId, item.messageId, sourceEvidence));
      });
    }
    threads.push({
      threadId,
      identityStatus: threadMessages.length > 0
        && threadMessages.every((message) => message.identityStatus === "complete")
        ? "complete"
        : "degraded",
      messageIds: threadItems.map((item) => item.messageId),
      laneId: representative.lane,
      subject: representative.subject,
      participants: unique(threadItems.map((item) => item.sender)),
      latestReceivedAt: latestTimestamp(threadItems.map((item) => item.receivedAt)),
      mailboxRoles: unique(threadItems.map((item) => item.mailboxRole)),
      unreadCount: threadItems.filter((item) => !item.isRead).length,
      messageCount: threadItems.length,
      priorityScore: representative.priorityScore,
      projectId: null,
      outcomeKind: null,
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
    accountRoles: [],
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
    presentation: {
      mode: input.presentationMode ?? "detailed",
      commandCenter: null,
    },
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
  } else if (!Array.isArray(props.coverage.mailboxes) || !Array.isArray(props.coverage.accountRoles)) {
    errors.push("Dashboard mailbox and account-role coverage must be arrays.");
  } else if (props.coverage.mailboxes.reduce((sum, mailbox) => sum + mailbox.discovered, 0) !== props.coverage.discovered) {
    errors.push("Mailbox coverage must sum to the authoritative discovered total.");
  }
  if (props.sourceSnapshot && !isValidMailSourceSnapshot(props.sourceSnapshot)) {
    errors.push("Mail source freshness evidence is invalid.");
  }
  if (
    !props.scope
    || !["all_configured", "selected"].includes(props.scope.accountScope)
    || !Array.isArray(props.scope.accountIds)
    || !Array.isArray(props.scope.mailboxRoles)
  ) {
    errors.push("Dashboard scope is required.");
  }
  if (!props.presentation || !["command_center", "detailed"].includes(props.presentation.mode)) {
    errors.push("Dashboard presentation mode is required.");
  }

  const threadIds = props.threads.map((thread) => thread.threadId);
  if (new Set(threadIds).size !== threadIds.length) errors.push("Thread IDs must be globally unique.");
  const threadById = new Map(props.threads.map((thread) => [thread.threadId, thread]));
  const messageOwner = new Map<string, string>();
  const evidenceById = new Map(props.evidence.map((item) => [item.evidenceId, item]));
  for (const thread of props.threads) {
    if (thread.identityStatus !== "complete" && thread.identityStatus !== "degraded") {
      errors.push(`Thread ${thread.threadId} has an invalid identity status.`);
    }
    if (!Number.isFinite(thread.priorityScore) || thread.priorityScore < 0 || thread.priorityScore > 100) {
      errors.push(`Thread ${thread.threadId} has an invalid priority score.`);
    }
    for (const messageId of thread.messageIds) {
      const owner = messageOwner.get(messageId);
      if (owner && owner !== thread.threadId) {
        errors.push(`Message ${messageId} belongs to more than one thread.`);
      }
      messageOwner.set(messageId, thread.threadId);
    }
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

  if (props.presentation?.mode === "detailed" && props.presentation.commandCenter) {
    errors.push("Detailed presentation must not include command-center data.");
  }
  if (props.presentation?.mode === "command_center") {
    const commandCenter = props.presentation.commandCenter;
    validateCommandCenterScope(props, errors);
    if (!isCommandCenterShape(commandCenter)) {
      errors.push("Command-center presentation requires complete typed command-center data.");
    } else {
      validateCommandCenter(commandCenter, threadById, messageOwner, evidenceById, errors);
    }
  }

  const rawProps = value as Record<string, unknown>;
  const semanticMetadata = readWorkspaceSurfaceSemanticMetadata(rawProps);
  if (semanticMetadata.status === "invalid") {
    errors.push(...semanticMetadata.errors);
  } else if (
    semanticMetadata.status === "valid"
    && semanticMetadata.metadata.comparison !== null
  ) {
    if (props.presentation?.mode !== "command_center" || props.status !== "complete") {
      errors.push("Compiler metadata requires a complete command-center dashboard.");
    }
    if ((props.presentation?.commandCenter?.actionGroups.length ?? 0) < 2) {
      errors.push("Compiler comparison metadata requires at least two Mail action groups.");
    }
    if (props.threads.some((thread) => thread.identityStatus !== "complete")) {
      errors.push("Compiler comparison metadata requires stable Mail thread identity.");
    }
    if (
      props.coverage
      && (
        props.coverage.unavailable > 0
        || props.coverage.failed > 0
        || !Array.isArray(props.coverage.errors)
        || props.coverage.errors.length > 0
        || !Array.isArray(props.coverage.accountRoles)
        || props.coverage.accountRoles.some((entry) => entry.status !== "present")
      )
    ) {
      errors.push("Compiler comparison metadata requires complete Mail coverage without hidden gaps.");
    }
  }

  return { ok: errors.length === 0, errors };
}

function isValidMailSourceSnapshot(value: MailSourceSnapshotV1) {
  return Number.isSafeInteger(value.observedAtSeconds)
    && value.observedAtSeconds > 0
    && optionalPositiveSafeInteger(value.storeUpdatedAtSeconds)
    && optionalPositiveSafeInteger(value.newestMessageReceivedAtSeconds);
}

function optionalPositiveSafeInteger(value: number | null) {
  return value === null || (Number.isSafeInteger(value) && value > 0);
}

function augmentedEvidence(
  evidence: EmailEvidence[],
  message: EmailTriageMessage | undefined,
): EmailEvidence[] {
  const augmented = evidence.map((item) => ({
    ...item,
    quote: boundedEvidenceExcerpt(item.quote),
  }));
  if (message?.subject.trim() && !augmented.some((item) => item.source === "subject")) {
    augmented.push({ source: "subject", quote: boundedEvidenceExcerpt(message.subject) });
  }
  if (message?.sender.trim() && !augmented.some((item) => item.source === "sender")) {
    augmented.push({ source: "sender", quote: boundedEvidenceExcerpt(message.sender) });
  }
  const bodyExcerpt = boundedEvidenceExcerpt(message?.preview ?? message?.body ?? "");
  if (bodyExcerpt && message?.bodyAvailable && !augmented.some((item) => item.source === "body")) {
    augmented.push({ source: "body", quote: bodyExcerpt });
  }
  return augmented;
}

function boundedEvidenceExcerpt(value: string) {
  return value.replace(/\s+/g, " ").trim().slice(0, 360);
}

function validateCommandCenter(
  commandCenter: EmailDashboardCommandCenterV1,
  threadById: Map<string, EmailDashboardThreadV1>,
  messageOwner: Map<string, string>,
  evidenceById: Map<string, EmailDashboardEvidenceV1>,
  errors: string[],
) {
  if (commandCenter.actionGroups.length > 6) {
    errors.push("Command center may contain at most six action groups.");
  }
  const categoryIds = commandCenter.categories.map((category) => category.categoryId);
  if (new Set(categoryIds).size !== categoryIds.length || !categoryIds.includes("other")) {
    errors.push("Command-center categories must be unique and include other.");
  }
  for (const thread of threadById.values()) {
    if (!thread.projectId || !categoryIds.includes(thread.projectId)) {
      errors.push(`Thread ${thread.threadId} must resolve to an allowed command-center category.`);
    }
  }

  const actionIds = new Set<string>();
  const actionThreadIds = new Set<string>();
  for (const group of commandCenter.actionGroups) {
    if (!group.actionGroupId || actionIds.has(group.actionGroupId)) {
      errors.push("Command-center action group IDs must be non-empty and unique.");
    }
    actionIds.add(group.actionGroupId);
    if (!group.threadIds.length || new Set(group.threadIds).size !== group.threadIds.length || !group.evidenceIds.length) {
      errors.push(`Action group ${group.actionGroupId} must contain unique threads.`);
    }
    for (const threadId of group.threadIds) {
      const thread = threadById.get(threadId);
      if (!thread) errors.push(`Action group ${group.actionGroupId} referenced unknown thread ${threadId}.`);
      else if (!(thread.laneId === "attention_now" || thread.priorityScore >= 90 || thread.assessmentStatus === "unavailable")) {
        errors.push(`Action group ${group.actionGroupId} expanded beyond deterministic action candidates.`);
      }
      if (actionThreadIds.has(threadId)) errors.push(`Thread ${threadId} appeared in more than one primary action group.`);
      actionThreadIds.add(threadId);
    }
    validateEvidenceOwnership(group.evidenceIds, new Set(group.threadIds), evidenceById, `Action group ${group.actionGroupId}`, errors);
  }

  if (commandCenter.theme) {
    if (!commandCenter.theme.threadIds.length || !commandCenter.theme.evidenceIds.length) {
      errors.push("Command-center theme must reference at least one thread and evidence item.");
    }
    for (const threadId of commandCenter.theme.threadIds) {
      if (!threadById.has(threadId)) errors.push(`Command-center theme referenced unknown thread ${threadId}.`);
    }
    validateEvidenceOwnership(
      commandCenter.theme.evidenceIds,
      new Set(commandCenter.theme.threadIds),
      evidenceById,
      "Command-center theme",
      errors,
    );
  }

  if ((commandCenter.synthesis.provider === null) !== (commandCenter.synthesis.model === null)) {
    errors.push("Command-center synthesis provider and model must be present or absent together.");
  }
  if (commandCenter.synthesis.model !== null && commandCenter.synthesis.model !== "qwen3.5:27b") {
    errors.push("Command-center synthesis may use only qwen3.5:27b.");
  }
  if (
    (commandCenter.synthesis.status === "used" || commandCenter.synthesis.status === "pending")
    && (commandCenter.synthesis.provider !== "ollama" || commandCenter.synthesis.model !== "qwen3.5:27b")
  ) {
    errors.push("Used or pending command-center synthesis requires local qwen3.5:27b.");
  }

  const duplicateIds = new Set<string>();
  const duplicateMessageIds = new Set<string>();
  for (const group of commandCenter.duplicateGroups) {
    if (!group.duplicateGroupId || duplicateIds.has(group.duplicateGroupId)) {
      errors.push("Duplicate group IDs must be non-empty and unique.");
    }
    duplicateIds.add(group.duplicateGroupId);
    if (new Set(group.messageIds).size < 2) {
      errors.push(`Duplicate group ${group.duplicateGroupId} must contain at least two messages.`);
    }
    for (const messageId of group.messageIds) {
      if (!messageOwner.has(messageId)) errors.push(`Duplicate group ${group.duplicateGroupId} referenced unknown message ${messageId}.`);
      if (duplicateMessageIds.has(messageId)) errors.push(`Message ${messageId} appeared in more than one duplicate group.`);
      duplicateMessageIds.add(messageId);
    }
    for (const threadId of group.threadIds) {
      if (!threadById.has(threadId)) errors.push(`Duplicate group ${group.duplicateGroupId} referenced unknown thread ${threadId}.`);
    }
    validateEvidenceOwnership(group.evidenceIds, new Set(group.threadIds), evidenceById, `Duplicate group ${group.duplicateGroupId}`, errors);
  }
}

function validateCommandCenterScope(
  props: Partial<EmailDashboardSurfacePropsV1>,
  errors: string[],
) {
  const scope = props.scope;
  if (!scope) return;
  const exactRoles = [...new Set(scope.mailboxRoles)].sort().join(",") === "inbox,junk,trash";
  if (
    scope.accountScope !== "all_configured"
    || !exactRoles
    || !scope.untilExclusive
    || !scope.since
    || !scope.until
    || !scope.localDate
    || !scope.timeZone
  ) {
    errors.push("Daily command-center scope must be one exact local day across all configured Inbox, Junk, and Trash folders.");
  }
  if (
    props.status !== "scanning"
    && props.status !== "failed"
    && props.coverage
    && Array.isArray(props.coverage.accountRoles)
    && scope.accountIds.length
  ) {
    const accountRoleKeys = props.coverage.accountRoles.map((entry) => `${entry.accountId}:${entry.role}`);
    if (new Set(accountRoleKeys).size !== accountRoleKeys.length) {
      errors.push("Command-center account-role coverage rows must be unique.");
    }
    for (const accountId of scope.accountIds) {
      for (const role of ["inbox", "junk", "trash"] as const) {
        if (!accountRoleKeys.includes(`${accountId}:${role}`)) {
          errors.push(`Command-center coverage is missing ${role} for account ${accountId}.`);
        }
      }
    }
  }
}

function isCommandCenterShape(value: unknown): value is EmailDashboardCommandCenterV1 {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EmailDashboardCommandCenterV1>;
  if (
    !Array.isArray(candidate.categories)
    || !candidate.categories.every((item) => (
      item && typeof item.categoryId === "string" && typeof item.label === "string"
    ))
    || !Array.isArray(candidate.actionGroups)
    || !candidate.actionGroups.every((item) => (
      item
      && typeof item.actionGroupId === "string"
      && typeof item.label === "string"
      && typeof item.suggestedAction === "string"
      && Array.isArray(item.threadIds)
      && Array.isArray(item.evidenceIds)
    ))
    || !Array.isArray(candidate.duplicateGroups)
    || !candidate.duplicateGroups.every((item) => (
      item
      && typeof item.duplicateGroupId === "string"
      && typeof item.label === "string"
      && Array.isArray(item.messageIds)
      && Array.isArray(item.threadIds)
      && Array.isArray(item.evidenceIds)
    ))
    || !candidate.synthesis
    || !Array.isArray(candidate.synthesis.warnings)
  ) return false;
  return candidate.theme === null || (
    typeof candidate.theme === "object"
    && typeof candidate.theme.label === "string"
    && Array.isArray(candidate.theme.threadIds)
    && Array.isArray(candidate.theme.evidenceIds)
  );
}

function validateEvidenceOwnership(
  evidenceIds: string[],
  allowedThreadIds: Set<string>,
  evidenceById: Map<string, EmailDashboardEvidenceV1>,
  label: string,
  errors: string[],
) {
  for (const evidenceId of evidenceIds) {
    const evidence = evidenceById.get(evidenceId);
    if (!evidence || !allowedThreadIds.has(evidence.threadId)) {
      errors.push(`${label} referenced invalid evidence ${evidenceId}.`);
    }
  }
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
    excerpt: boundedEvidenceExcerpt(evidence.quote),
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
