import {
  buildInboxDashboard,
  createEmptyPersonalEmailPolicy,
  recordEmailCorrection,
  type EmailEvidence,
  type EmailModelAssessment,
  type EmailTriageMessage,
  type InboxLaneId,
  type PersonalEmailPolicy,
} from "@/email-intelligence";
import { loadEmailDashboardCorrections } from "@/email-intelligence/corrections";
import type { DailyMailTriageIntentV1 } from "@/email-intelligence/daily-mail-intent";
import { synthesizeDailyMailCommandCenter } from "@/email-intelligence/daily-mail-synthesis";
import { withMailActionGroupComparisonMetadata } from "@/email-intelligence/mail-action-group-comparison";
import { withDeterministicMailCommandCenter } from "@/email-intelligence/mail-command-center";
import { scanMailPage } from "@/lib/context-api";
import { assessEmailBatchLocal } from "@/lib/model-intent-api";
import {
  validateMailSearchPageContract,
  type MailSearchScanContract,
} from "@/local-context/mail-scan-contract";
import {
  buildEmailDashboardSurfaceProps,
  type EmailDashboardSurfacePropsV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";
import type { MailScanMessageV1, MailScanPageV1, MailboxRole } from "@/types/context";
import { isMailSourceSnapshotStale } from "@/local-context/mail-source-freshness";
import type { AssessEmailBatchRequestV1, EmailAssessmentLane } from "@/types/model-intent";
import type { LocalModelStatus } from "@/types/model-intent";

const PAGE_SIZE = 50;
const DEFAULT_MESSAGE_LIMIT = 180;
const FULL_SCAN_MESSAGE_LIMIT = 1_000;
const DAILY_SCAN_MESSAGE_LIMIT = 10_000;
const TOTAL_MAIL_BODY_CHARACTER_BUDGET = 2_000_000;
const MODEL_REVIEW_LIMIT = 60;
const MODEL_BATCH_SIZE = 2;
export const PROMOTED_EMAIL_ASSESSMENT_MODEL_ID = "seemless-email-assessor:qwen3-4b-alignment-bf16";

export interface RunLocalInboxNavigatorOptions {
  utterance: string;
  intent?: DailyMailTriageIntentV1 | null;
  model?: string | null;
  dashboardId?: string;
  revision?: number;
  onProgress?: (props: EmailDashboardSurfacePropsV1) => void;
  shouldContinue?: () => boolean;
}

export function selectEmailAssessmentModelId(
  status: LocalModelStatus | null,
  fallback: string,
): string {
  return status?.models.some((model) => (
    model.name === PROMOTED_EMAIL_ASSESSMENT_MODEL_ID && model.canGenerate
  ))
    ? PROMOTED_EMAIL_ASSESSMENT_MODEL_ID
    : fallback;
}

export function createInboxNavigatorStatusProps(
  status: "scanning" | "failed",
  utterance: string,
  error?: string,
  intent?: DailyMailTriageIntentV1 | null,
): EmailDashboardSurfacePropsV1 {
  const now = Date.now();
  const commandCenter = intent?.presentationMode === "command_center";
  const props: EmailDashboardSurfacePropsV1 = {
    schema: "seemless.email_dashboard.v1",
    dashboardId: `inbox-dashboard-${now}`,
    revision: 1,
    generatedAtMs: now,
    status,
    scope: {
      accountScope: intent?.accountScope ?? "all_configured",
      accountIds: [],
      mailboxRoles: intent?.mailboxRoles ?? ["inbox", "junk", "trash"],
      since: intent ? new Date(intent.window.sinceReceivedAtSeconds * 1_000).toISOString() : null,
      until: intent ? new Date(intent.window.beforeReceivedAtSeconds * 1_000).toISOString() : null,
      untilExclusive: Boolean(intent),
      localDate: intent?.window.localDate ?? null,
      timeZone: intent?.window.timeZone ?? null,
    },
    coverage: {
      discovered: 0,
      analyzed: 0,
      unavailable: 0,
      explicitlyExcluded: 0,
      failed: 0,
      bodiesAnalyzed: 0,
      bodiesUnavailable: 0,
      attachmentsAnalyzed: 0,
      attachmentsNotAnalyzed: 0,
      mailboxes: [],
      accountRoles: [],
      errors: error ? [{ id: "inbox-navigator-failed", mailboxId: null, code: "navigator_failed", message: error, retryable: true }] : [],
    },
    presentation: {
      mode: commandCenter ? "command_center" : "detailed",
      commandCenter: null,
    },
    lanes: [
      ["attention_now", "Needs attention now"],
      ["tracking", "Awaiting or tracking"],
      ["check_junk_trash", "Check Junk and Trash"],
      ["useful", "Useful, not urgent"],
      ["low_priority", "Low priority"],
      ["unsure", "Unsure"],
    ].map(([id, title]) => ({
      id: id as InboxLaneId,
      title,
      description: status === "scanning" ? `Scanning for: ${utterance}` : "The scan stopped before a trustworthy result was available.",
      threadIds: [],
    })),
    threads: [],
    evidence: [],
    provenance: {
      owner: "control_plane",
      kind: "inbox_triage",
      source: "apple_mail",
      sourceCapabilityId: "mail.search",
      fullBodiesRead: false,
      rawAppleContentPersisted: false,
      writesToMailbox: false,
    },
  };
  return commandCenter
    ? withDeterministicMailCommandCenter(props, [], status === "scanning" ? "pending" : "unavailable", error ? [error] : [])
    : props;
}

export async function runLocalInboxNavigator(
  options: RunLocalInboxNavigatorOptions,
): Promise<EmailDashboardSurfacePropsV1> {
  const intent = options.intent ?? null;
  const sinceReceivedAtSeconds = intent?.window.sinceReceivedAtSeconds
    ?? resolveSinceSeconds(options.utterance, Date.now());
  const beforeReceivedAtSeconds = intent?.window.beforeReceivedAtSeconds ?? null;
  const requestedRoles: MailboxRole[] = intent?.mailboxRoles ?? ["inbox", "junk", "trash"];
  const limit = intent
    ? DAILY_SCAN_MESSAGE_LIMIT
    : sinceReceivedAtSeconds === null
      ? FULL_SCAN_MESSAGE_LIMIT
      : DEFAULT_MESSAGE_LIMIT;
  let firstPage: MailScanPageV1 | undefined;
  let lastPageComplete = false;
  const nativeMessages: MailScanMessageV1[] = [];
  const seenMessageIds = new Set<string>();
  const requestedCursorKeys = new Set<string>();
  let scanContract: MailSearchScanContract | null = null;
  let cursor: MailScanPageV1["nextCursor"] = null;
  let stoppedAtLimit = false;
  let remainingBodyCharacters = TOTAL_MAIL_BODY_CHARACTER_BUDGET;
  let bodyBudgetOmissions = 0;

  do {
    if (options.shouldContinue && !options.shouldContinue()) {
      throw new Error("mail_scan_cancelled: The read-only Mail request was revoked.");
    }
    if (cursor) {
      const cursorKey = JSON.stringify(cursor);
      if (requestedCursorKeys.has(cursorKey)) {
        throw new Error("mail_search_pagination_stalled: The native Mail cursor repeated without progress.");
      }
      requestedCursorKeys.add(cursorKey);
    }
    const remaining = limit - nativeMessages.length;
    if (remaining <= 0) {
      stoppedAtLimit = true;
      break;
    }
    const requestBodies = remainingBodyCharacters > 0;
    const page = await scanMailPage({
      mailboxRoles: requestedRoles,
      pageSize: Math.min(PAGE_SIZE, remaining),
      cursor,
      includeBodies: requestBodies,
      sinceReceivedAtSeconds,
      beforeReceivedAtSeconds,
    });
    if (options.shouldContinue && !options.shouldContinue()) {
      throw new Error("mail_scan_cancelled: The read-only Mail request was revoked.");
    }
    scanContract = validateMailSearchPageContract(
      page,
      null,
      requestedRoles,
      scanContract,
      sinceReceivedAtSeconds,
      beforeReceivedAtSeconds,
    );
    const pageMessageIds = new Set<string>();
    for (const message of page.messages) {
      if (pageMessageIds.has(message.id) || seenMessageIds.has(message.id)) {
        throw new Error("mail_search_pagination_stalled: The native Mail scan repeated a physical message.");
      }
      pageMessageIds.add(message.id);
    }
    pageMessageIds.forEach((messageId) => seenMessageIds.add(messageId));
    const boundedBodies = applyMailBodyCharacterBudget(page.messages, remainingBodyCharacters);
    remainingBodyCharacters = boundedBodies.remainingCharacters;
    bodyBudgetOmissions += boundedBodies.omittedBodies
      + (requestBodies ? 0 : page.messages.length);
    firstPage ??= { ...page, messages: [] };
    lastPageComplete = page.complete;
    nativeMessages.push(...boundedBodies.messages);
    cursor = page.nextCursor;
    if (page.complete) break;
    if (nativeMessages.length >= limit) {
      stoppedAtLimit = true;
      break;
    }
  } while (cursor);
  if (firstPage && !lastPageComplete) stoppedAtLimit = true;

  const messages = nativeMessages.map(toTriageMessage);
  const deterministic = buildInboxDashboard({ messages });
  const deterministicLaneByThread = new Map(
    deterministic.lanes.flatMap((lane) => lane.items.map((item) => [item.threadId, item.lane] as const)),
  );
  const reviewCandidates = intent?.presentationMode === "command_center"
    ? []
    : uniqueReviewCandidates(nativeMessages, deterministicLaneByThread).slice(0, MODEL_REVIEW_LIMIT);
  const assessmentResult = await assessCandidates(
    reviewCandidates,
    deterministicLaneByThread,
    options.model,
  );
  const policy = loadInstancePolicy(messages);
  const dashboard = buildInboxDashboard({
    messages,
    assessments: assessmentResult.assessments,
    policy,
  });
  let props = buildEmailDashboardSurfaceProps({
    dashboard,
    messages,
    dashboardId: options.dashboardId ?? `inbox-dashboard-${firstPage?.scanId ?? Date.now()}`,
    revision: options.revision ?? 1,
    scope: {
      accountScope: intent?.accountScope ?? "all_configured",
      accountIds: [],
      mailboxRoles: requestedRoles,
      since: sinceReceivedAtSeconds === null ? null : new Date(sinceReceivedAtSeconds * 1_000).toISOString(),
      until: beforeReceivedAtSeconds !== null
        ? new Date(beforeReceivedAtSeconds * 1_000).toISOString()
        : firstPage
          ? new Date(firstPage.upperReceivedAtSeconds * 1_000).toISOString()
          : null,
      untilExclusive: beforeReceivedAtSeconds !== null,
      localDate: intent?.window.localDate ?? null,
      timeZone: intent?.window.timeZone ?? null,
    },
    presentationMode: intent?.presentationMode ?? "detailed",
  });
  mergeNativeCoverage(
    props,
    firstPage,
    messages,
    assessmentResult.warnings,
    stoppedAtLimit,
    bodyBudgetOmissions,
  );
  if (intent?.presentationMode === "command_center") {
    props = withDeterministicMailCommandCenter(props, messages, "pending");
    props = withMailActionGroupComparisonMetadata(props, intent);
    options.onProgress?.(props);
    props = await synthesizeDailyMailCommandCenter(props, undefined, {
      shouldContinue: options.shouldContinue,
    });
    props = withMailActionGroupComparisonMetadata(props, intent);
  }
  return props;
}

export function applyMailBodyCharacterBudget(
  messages: MailScanMessageV1[],
  remainingCharacters: number,
): { messages: MailScanMessageV1[]; remainingCharacters: number; omittedBodies: number } {
  let remaining = Math.max(0, Math.floor(remainingCharacters));
  let omittedBodies = 0;
  const bounded = messages.map((message) => {
    if (message.bodyStatus !== "available" || !message.body) return message;
    if (message.body.length <= remaining) {
      remaining -= message.body.length;
      return message;
    }
    omittedBodies += 1;
    return {
      ...message,
      body: null,
      bodyStatus: "unavailable" as const,
      bodyErrorCode: "daily_body_budget_exceeded",
    };
  });
  return { messages: bounded, remainingCharacters: remaining, omittedBodies };
}

function uniqueReviewCandidates(
  messages: MailScanMessageV1[],
  deterministicLaneByThread: Map<string, InboxLaneId>,
) {
  const seen = new Set<string>();
  return [...messages]
    .filter((message) => shouldRequestModelAssessment(message, deterministicLaneByThread.get(message.threadId)))
    .sort((left, right) => candidateRank(right, deterministicLaneByThread) - candidateRank(left, deterministicLaneByThread))
    .filter((message) => {
      if (seen.has(message.threadId)) return false;
      seen.add(message.threadId);
      return true;
    });
}

export function shouldRequestModelAssessment(
  message: Pick<MailScanMessageV1, "bodyStatus">,
  deterministicLane?: InboxLaneId,
): boolean {
  return message.bodyStatus === "available"
    && deterministicLane !== "attention_now"
    && deterministicLane !== "check_junk_trash";
}

async function assessCandidates(
  candidates: MailScanMessageV1[],
  deterministicLaneByThread: Map<string, InboxLaneId>,
  model?: string | null,
): Promise<{ assessments: EmailModelAssessment[]; warnings: string[] }> {
  const assessments: EmailModelAssessment[] = [];
  const warnings: string[] = [];
  for (let start = 0; start < candidates.length; start += MODEL_BATCH_SIZE) {
    const batch = candidates.slice(start, start + MODEL_BATCH_SIZE);
    const requestItems = batch.map((message) => toAssessmentInput(message, deterministicLaneByThread.get(message.threadId)));
    const result = await assessEmailBatchLocal({
      items: requestItems,
      model,
      releaseAfter: start + MODEL_BATCH_SIZE >= candidates.length,
    });
    warnings.push(...result.warnings);
    if (result.status !== "used") {
      if (result.status === "invalid_response" && batch.length > 1) {
        for (const item of requestItems) {
          const retry = await assessEmailBatchLocal({ items: [item], model, releaseAfter: true });
          warnings.push(...retry.warnings);
          if (retry.status === "used") {
            collectAssessments(retry.assessments, [item], assessments);
          }
        }
      }
      continue;
    }
    collectAssessments(result.assessments, requestItems, assessments);
  }
  return { assessments, warnings: [...new Set(warnings)] };
}

function collectAssessments(
  resultAssessments: Awaited<ReturnType<typeof assessEmailBatchLocal>>["assessments"],
  requestItems: AssessEmailBatchRequestV1["items"],
  assessments: EmailModelAssessment[],
) {
  const inputByThread = new Map(requestItems.map((item) => [item.threadId, item]));
  for (const assessment of resultAssessments) {
      const input = inputByThread.get(assessment.threadId);
      if (!input) continue;
      const segmentById = new Map(input.segments.map((segment) => [segment.segmentId, segment]));
      assessments.push({
        threadId: assessment.threadId,
        lane: assessment.lane,
        reason: assessment.attentionReason,
        suggestedAction: assessment.suggestedAction,
        evidence: assessment.evidenceRefs
          .map((reference) => segmentById.get(reference))
          .filter((segment): segment is AssessEmailBatchRequestV1["items"][number]["segments"][number] => Boolean(segment))
          .map((segment) => ({
            source: segment.field === "thread_context" ? "body" : segment.field as EmailEvidence["source"],
            quote: segment.text,
          })),
        uncertaintyReasons: assessment.uncertaintyReasons,
        guarded: assessment.guarded,
      });
  }
}

function toAssessmentInput(
  message: MailScanMessageV1,
  deterministicLane?: InboxLaneId,
): AssessEmailBatchRequestV1["items"][number] {
  const segments: AssessEmailBatchRequestV1["items"][number]["segments"] = [
    { segmentId: `${message.threadId}:subject`, field: "subject", text: message.subject },
    { segmentId: `${message.threadId}:sender`, field: "sender", text: message.sender },
    { segmentId: `${message.threadId}:mailbox`, field: "mailbox", text: message.mailboxLabel },
  ];
  if (message.body) {
    segments.push({
      segmentId: `${message.threadId}:body`,
      field: "body",
      text: message.body.slice(0, 8_000),
    });
  }
  return {
    threadId: message.threadId,
    mailboxRole: message.mailboxRole,
    bodyAvailable: message.bodyStatus === "available",
    deterministicGuard: deterministicGuard(deterministicLane),
    segments,
  };
}

function deterministicGuard(lane?: InboxLaneId): EmailAssessmentLane | null {
  return lane === "attention_now" || lane === "check_junk_trash" ? lane : null;
}

function toTriageMessage(message: MailScanMessageV1): EmailTriageMessage {
  return {
    id: message.id,
    threadId: message.threadId,
    accountId: message.accountId,
    identityStatus: message.threadIdentityStatus === "stable" && message.accountIdentityStatus === "stable"
      ? "complete"
      : "degraded",
    exactDuplicateGroupId: message.exactDuplicateGroupId ?? null,
    mailboxId: message.mailboxId,
    mailbox: message.mailboxLabel,
    mailboxRole: message.mailboxRole,
    subject: message.subject,
    sender: message.sender,
    receivedAt: message.receivedAt ?? null,
    isRead: message.isRead,
    preview: message.preview ?? null,
    body: message.body ?? null,
    bodyAvailable: message.bodyStatus === "available",
    error: null,
  };
}

function candidateRank(message: MailScanMessageV1, lanes: Map<string, InboxLaneId>) {
  const lane = lanes.get(message.threadId);
  const laneScore = lane === "attention_now" ? 10_000 : lane === "check_junk_trash" ? 8_000 : 0;
  return laneScore + (message.isRead ? 0 : 1_000) + message.receivedAtSeconds;
}

function resolveSinceSeconds(utterance: string, nowMs: number): number | null {
  const text = utterance.toLowerCase();
  if (/\b(all|everything|entire|full)\b.*\b(inbox|email|mail|history)\b/.test(text)) return null;
  const hours = text.match(/\b(?:last|past)\s+(\d{1,3})\s+hours?\b/);
  if (hours) return Math.floor(nowMs / 1_000) - Number(hours[1]) * 3_600;
  const days = text.match(/\b(?:last|past)\s+(\d{1,3})\s+days?\b/);
  if (days) return Math.floor(nowMs / 1_000) - Number(days[1]) * 86_400;
  if (/\b(today|since this morning)\b/.test(text)) {
    const date = new Date(nowMs);
    date.setHours(0, 0, 0, 0);
    return Math.floor(date.getTime() / 1_000);
  }
  if (/\b(this week|past week|last week)\b/.test(text)) return Math.floor(nowMs / 1_000) - 7 * 86_400;
  return Math.floor(nowMs / 1_000) - 24 * 3_600;
}

function loadInstancePolicy(messages: EmailTriageMessage[]): PersonalEmailPolicy {
  if (typeof window === "undefined" || !window.localStorage) return createEmptyPersonalEmailPolicy();
  const messageByThread = new Map(messages.map((message) => [message.threadId, message]));
  return loadEmailDashboardCorrections(window.localStorage).reduce((policy, correction) => {
    const message = correction.threadId ? messageByThread.get(correction.threadId) : null;
    if (!message || !correction.targetLaneId) return policy;
    return recordEmailCorrection(policy, {
      id: correction.correctionId,
      messageId: message.id,
      sender: message.sender,
      desiredLane: correction.targetLaneId,
      reason: correction.explanation ?? correctionReason(correction.kind),
      scope: "message_only",
      createdAt: correction.createdAtMs,
    });
  }, createEmptyPersonalEmailPolicy());
}

function correctionReason(kind: string) {
  if (kind === "importance_up") return "You marked this message as more important.";
  if (kind === "importance_down") return "You marked this message as less important.";
  if (kind === "not_relevant") return "You marked this message as not relevant.";
  return "You corrected this assessment for this message only.";
}

function mergeNativeCoverage(
  props: EmailDashboardSurfacePropsV1,
  firstPage: MailScanPageV1 | undefined,
  messages: EmailTriageMessage[],
  modelWarnings: string[],
  stoppedAtLimit: boolean,
  bodyBudgetOmissions: number,
) {
  if (!firstPage) return;
  props.sourceSnapshot = firstPage.sourceSnapshot;
  const discovered = firstPage.coverage.discoveredInScope;
  const loaded = messages.length;
  const excluded = Math.max(0, discovered - loaded);
  props.coverage.discovered = discovered;
  props.coverage.analyzed = messages.filter((message) => message.bodyAvailable && !message.error).length;
  props.coverage.unavailable = messages.filter((message) => !message.bodyAvailable && !message.error).length;
  props.coverage.failed = messages.filter((message) => Boolean(message.error)).length;
  props.coverage.explicitlyExcluded = excluded;
  props.coverage.bodiesAnalyzed = props.coverage.analyzed;
  props.coverage.bodiesUnavailable = props.coverage.unavailable;
  props.coverage.mailboxes = firstPage.coverage.mailboxes.map((mailbox) => {
    const loadedForMailbox = messages.filter((message) => (
      message.mailboxId === mailbox.mailboxId
    ));
    const analyzed = loadedForMailbox.filter((message) => message.bodyAvailable && !message.error).length;
    const unavailable = loadedForMailbox.filter((message) => !message.bodyAvailable && !message.error).length;
    const failed = loadedForMailbox.filter((message) => Boolean(message.error)).length;
    return {
      mailboxId: mailbox.mailboxId,
      accountId: mailbox.accountId,
      role: mailbox.mailboxRole,
      label: mailbox.mailboxLabel,
      discovered: mailbox.discoveredInScope,
      analyzed,
      unavailable,
      explicitlyExcluded: Math.max(0, mailbox.discoveredInScope - loadedForMailbox.length),
      failed,
    };
  });
  props.coverage.accountRoles = firstPage.coverage.accountRoles.map((entry) => ({
    accountId: entry.accountId,
    role: entry.mailboxRole,
    status: entry.status === "role_not_discovered"
      ? "not_discovered"
      : entry.accountIdentityStatus === "degraded"
        ? "degraded"
        : "present",
    mailboxIds: entry.mailboxIds,
    discovered: entry.discoveredInScope,
  }));
  props.scope.accountIds = [...new Set([
    ...firstPage.coverage.accountRoles.map((entry) => entry.accountId),
    ...firstPage.coverage.mailboxes.map((mailbox) => mailbox.accountId),
  ])];
  const missingRoleCounts = new Map<MailboxRole, number>();
  firstPage.coverage.accountRoles
    .filter((entry) => entry.status === "role_not_discovered")
    .forEach((entry) => missingRoleCounts.set(
      entry.mailboxRole,
      (missingRoleCounts.get(entry.mailboxRole) ?? 0) + 1,
    ));
  missingRoleCounts.forEach((accountCount, role) => props.coverage.errors.push({
    id: `mailbox-role-not-discovered:${role}`,
    mailboxId: null,
    code: "mailbox_role_not_discovered",
    message: `${mailboxRoleLabel(role)} was not discovered for ${accountCount} configured Mail account${accountCount === 1 ? "" : "s"}.`,
    retryable: true,
  }));
  const capabilities = firstPage.schemaCapabilities;
  if (!capabilities.conversationIdentityAvailable || !capabilities.exactDuplicateIdentityAvailable) {
    props.coverage.errors.push({
      id: "mail-schema-capability-degraded",
      mailboxId: null,
      code: "mail_schema_capability_degraded",
      message: "This Mail store lacks a stable conversation or exact-copy identity capability; affected identity is marked degraded.",
      retryable: false,
    });
  }
  if (messages.some((message) => message.identityStatus === "degraded")) {
    props.coverage.errors.push({
      id: "mail-message-identity-degraded",
      mailboxId: null,
      code: "mail_message_identity_degraded",
      message: "At least one Mail row used a degraded account or conversation identity fallback; related grouping may be incomplete.",
      retryable: false,
    });
  }
  modelWarnings.forEach((message, index) => props.coverage.errors.push({
    id: `local-model-warning:${index}`,
    mailboxId: null,
    code: "local_model_assessment_unavailable",
    message,
    retryable: true,
  }));
  if (bodyBudgetOmissions > 0) {
    props.coverage.errors.push({
      id: "daily-mail-body-budget",
      mailboxId: null,
      code: "body_budget_exhausted",
      message: `${bodyBudgetOmissions} message bodies were left unavailable after the bounded in-memory Mail body budget was reached. Headers and coverage remain accounted for.`,
      retryable: true,
    });
  }
  if (stoppedAtLimit || excluded > 0) {
    props.coverage.errors.push({
      id: "scan-processing-limit",
      mailboxId: null,
      code: "processing_limit_reached",
      message: `${excluded} messages remain explicitly outside this processing pass because the defensive scan ceiling was reached.`,
      retryable: true,
    });
  }
  const sourceIsStale = isMailSourceSnapshotStale(firstPage.sourceSnapshot);
  if (sourceIsStale) {
    props.coverage.errors.push({
      id: "mail-source-stale",
      mailboxId: null,
      code: "mail_source_stale",
      message: "The local Mail store has not updated recently enough to prove that this result includes newly synchronized mail.",
      retryable: true,
    });
  }
  props.status = sourceIsStale
    ? "stale"
    : props.coverage.errors.length || excluded > 0 || props.coverage.unavailable || props.coverage.failed
      ? "complete_with_gaps"
      : "complete";
}

function mailboxRoleLabel(role: MailboxRole) {
  switch (role) {
    case "inbox": return "Inbox";
    case "junk": return "Junk";
    case "trash": return "Trash";
    case "archive": return "Archive";
    case "sent": return "Sent";
    case "other": return "Other mail";
  }
}
