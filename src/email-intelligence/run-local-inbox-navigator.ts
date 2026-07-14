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
import { scanMailPage } from "@/lib/context-api";
import { assessEmailBatchLocal } from "@/lib/model-intent-api";
import {
  buildEmailDashboardSurfaceProps,
  type EmailDashboardSurfacePropsV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";
import type { MailScanMessageV1, MailScanPageV1, MailboxRole } from "@/types/context";
import type { AssessEmailBatchRequestV1, EmailAssessmentLane } from "@/types/model-intent";
import type { LocalModelStatus } from "@/types/model-intent";

const PAGE_SIZE = 50;
const DEFAULT_MESSAGE_LIMIT = 180;
const FULL_SCAN_MESSAGE_LIMIT = 1_000;
const MODEL_REVIEW_LIMIT = 60;
const MODEL_BATCH_SIZE = 2;
export const PROMOTED_EMAIL_ASSESSMENT_MODEL_ID = "seemless-email-assessor:qwen3-4b-alignment-bf16";

export interface RunLocalInboxNavigatorOptions {
  utterance: string;
  model?: string | null;
  dashboardId?: string;
  revision?: number;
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
): EmailDashboardSurfacePropsV1 {
  const now = Date.now();
  return {
    schema: "seemless.email_dashboard.v1",
    dashboardId: `inbox-dashboard-${now}`,
    revision: 1,
    generatedAtMs: now,
    status,
    scope: { accountIds: ["local-apple-mail"], mailboxRoles: ["inbox", "junk", "trash"], since: null, until: null },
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
      errors: error ? [{ id: "inbox-navigator-failed", mailboxId: null, code: "navigator_failed", message: error, retryable: true }] : [],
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
}

export async function runLocalInboxNavigator(
  options: RunLocalInboxNavigatorOptions,
): Promise<EmailDashboardSurfacePropsV1> {
  const sinceReceivedAtSeconds = resolveSinceSeconds(options.utterance, Date.now());
  const requestedRoles: MailboxRole[] = ["inbox", "junk", "trash"];
  const limit = sinceReceivedAtSeconds === null ? FULL_SCAN_MESSAGE_LIMIT : DEFAULT_MESSAGE_LIMIT;
  const pages: MailScanPageV1[] = [];
  const nativeMessages: MailScanMessageV1[] = [];
  let cursor: MailScanPageV1["nextCursor"] = null;

  do {
    const page = await scanMailPage({
      mailboxRoles: requestedRoles,
      pageSize: Math.min(PAGE_SIZE, limit - nativeMessages.length),
      cursor,
      includeBodies: true,
      sinceReceivedAtSeconds,
    });
    pages.push(page);
    nativeMessages.push(...page.messages);
    cursor = page.nextCursor;
    if (page.complete || nativeMessages.length >= limit) break;
  } while (cursor);

  const messages = nativeMessages.map(toTriageMessage);
  const deterministic = buildInboxDashboard({ messages });
  const deterministicLaneByThread = new Map(
    deterministic.lanes.flatMap((lane) => lane.items.map((item) => [item.threadId, item.lane] as const)),
  );
  const reviewCandidates = [...nativeMessages]
    .filter((message) => shouldRequestModelAssessment(message, deterministicLaneByThread.get(message.threadId)))
    .sort((left, right) => candidateRank(right, deterministicLaneByThread) - candidateRank(left, deterministicLaneByThread))
    .slice(0, MODEL_REVIEW_LIMIT);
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
  const firstPage = pages[0];
  const props = buildEmailDashboardSurfaceProps({
    dashboard,
    messages,
    dashboardId: options.dashboardId ?? `inbox-dashboard-${firstPage?.scanId ?? Date.now()}`,
    revision: options.revision ?? 1,
    scope: {
      accountIds: ["local-apple-mail"],
      mailboxRoles: requestedRoles,
      since: sinceReceivedAtSeconds === null ? null : new Date(sinceReceivedAtSeconds * 1_000).toISOString(),
      until: firstPage ? new Date(firstPage.upperReceivedAtSeconds * 1_000).toISOString() : null,
    },
  });
  mergeNativeCoverage(props, firstPage, messages, assessmentResult.warnings, cursor != null);
  return props;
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
    mailbox: message.mailboxLabel,
    mailboxRole: message.mailboxRole,
    subject: message.subject,
    sender: message.sender,
    receivedAt: message.receivedAt ?? null,
    isRead: message.isRead,
    preview: null,
    body: message.body ?? null,
    bodyAvailable: message.bodyStatus === "available",
    error: message.bodyStatus === "unavailable" ? message.bodyErrorCode ?? "message_body_unavailable" : null,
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
) {
  if (!firstPage) return;
  const discovered = firstPage.coverage.discoveredInScope;
  const loaded = messages.length;
  const excluded = Math.max(0, discovered - loaded);
  props.coverage.discovered = discovered;
  props.coverage.explicitlyExcluded = excluded;
  props.coverage.mailboxes = firstPage.coverage.mailboxes.map((mailbox) => {
    const loadedForMailbox = messages.filter((message) => (
      message.accountId === mailbox.accountId
      && message.mailbox === mailbox.mailboxLabel
      && message.mailboxRole === mailbox.mailboxRole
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
  modelWarnings.forEach((message, index) => props.coverage.errors.push({
    id: `local-model-warning:${index}`,
    mailboxId: null,
    code: "local_model_assessment_unavailable",
    message,
    retryable: true,
  }));
  if (stoppedAtLimit || excluded > 0) {
    props.coverage.errors.push({
      id: "scan-processing-limit",
      mailboxId: null,
      code: "processing_limit_reached",
      message: `${excluded} messages remain explicitly outside this processing pass; ask for a full-history scan to widen the limit.`,
      retryable: true,
    });
  }
  props.status = props.coverage.errors.length || excluded > 0 || props.coverage.unavailable || props.coverage.failed
    ? "complete_with_gaps"
    : "complete";
}
