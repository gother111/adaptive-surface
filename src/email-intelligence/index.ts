export type MailboxRole = "inbox" | "junk" | "trash" | "archive" | "sent" | "other";

export type InboxLaneId =
  | "attention_now"
  | "tracking"
  | "check_junk_trash"
  | "useful"
  | "low_priority"
  | "unsure";

export interface EmailTriageMessage {
  id: string;
  threadId: string;
  accountId: string;
  identityStatus?: "complete" | "degraded";
  exactDuplicateGroupId?: string | null;
  mailboxId?: string;
  mailbox: string;
  mailboxRole: MailboxRole;
  subject: string;
  sender: string;
  receivedAt: string | null;
  isRead: boolean;
  preview: string | null;
  body: string | null;
  bodyAvailable: boolean;
  error?: string | null;
}

export interface EmailEvidence {
  source: "subject" | "sender" | "body" | "mailbox" | "user_preference";
  quote: string;
}

export interface InboxDashboardItem {
  messageId: string;
  threadId: string;
  lane: InboxLaneId;
  priorityScore: number;
  heuristicStrength: number;
  subject: string;
  sender: string;
  mailbox: string;
  mailboxRole: MailboxRole;
  receivedAt: string | null;
  isRead: boolean;
  reason: string;
  suggestedAction: string;
  evidence: EmailEvidence[];
  warnings: string[];
}

export interface InboxDashboardLane {
  id: InboxLaneId;
  label: string;
  items: InboxDashboardItem[];
}

export interface InboxCoverage {
  discovered: number;
  analyzed: number;
  bodyUnavailable: number;
  failed: number;
  complete: boolean;
  mailboxCounts: Record<MailboxRole, number>;
  limitations: string[];
}

export interface InboxDashboard {
  schemaVersion: 1;
  generatedAt: number;
  coverage: InboxCoverage;
  lanes: InboxDashboardLane[];
}

export interface BuildInboxDashboardInput {
  messages: EmailTriageMessage[];
  generatedAt?: number;
  policy?: PersonalEmailPolicy;
  assessments?: EmailModelAssessment[];
}

export interface EmailModelAssessment {
  threadId: string;
  lane: InboxLaneId;
  reason: string;
  suggestedAction: string;
  evidence: EmailEvidence[];
  uncertaintyReasons: string[];
  guarded: boolean;
}

export type EmailCorrectionScope = "message_only" | "confirmed_sender_rule";

export interface EmailCorrection {
  id: string;
  messageId: string;
  sender: string;
  desiredLane: InboxLaneId;
  reason: string;
  scope: EmailCorrectionScope;
  createdAt: number;
}

export interface PersonalEmailPolicy {
  schemaVersion: 1;
  corrections: EmailCorrection[];
}

const LANE_LABELS: Record<InboxLaneId, string> = {
  attention_now: "Needs attention now",
  tracking: "Awaiting or tracking",
  check_junk_trash: "Check Junk and Trash",
  useful: "Useful, not urgent",
  low_priority: "Low priority",
  unsure: "Unsure",
};

const LANE_ORDER = Object.keys(LANE_LABELS) as InboxLaneId[];

export function buildInboxDashboard(input: BuildInboxDashboardInput): InboxDashboard {
  const lanes = LANE_ORDER.map((id) => ({ id, label: LANE_LABELS[id], items: [] as InboxDashboardItem[] }));
  const laneById = new Map(lanes.map((lane) => [lane.id, lane]));
  const assessmentByThreadId = new Map(
    (input.assessments ?? []).map((assessment) => [assessment.threadId, assessment]),
  );

  for (const message of input.messages) {
    const deterministic = classifyMessage(message);
    const assessed = applyModelAssessment(
      deterministic,
      message,
      assessmentByThreadId.get(message.threadId),
    );
    const item = applyPersonalPolicy(assessed, message, input.policy);
    laneById.get(item.lane)?.items.push(item);
  }

  for (const lane of lanes) {
    lane.items.sort((left, right) => right.priorityScore - left.priorityScore);
  }

  const failed = input.messages.filter((message) => Boolean(message.error)).length;
  const bodyUnavailable = input.messages.filter((message) => !message.bodyAvailable && !message.error).length;
  const mailboxCounts = emptyMailboxCounts();
  for (const message of input.messages) {
    mailboxCounts[message.mailboxRole] += 1;
  }

  const limitations: string[] = [];
  if (bodyUnavailable) limitations.push(`${bodyUnavailable} message bodies were unavailable and require review.`);
  if (failed) limitations.push(`${failed} messages reported provider or analysis failures.`);

  return {
    schemaVersion: 1,
    generatedAt: input.generatedAt ?? Date.now(),
    coverage: {
      discovered: input.messages.length,
      analyzed: input.messages.length - bodyUnavailable - failed,
      bodyUnavailable,
      failed,
      complete: bodyUnavailable === 0 && failed === 0,
      mailboxCounts,
      limitations,
    },
    lanes,
  };
}

function applyModelAssessment(
  deterministic: InboxDashboardItem,
  message: EmailTriageMessage,
  assessment?: EmailModelAssessment,
): InboxDashboardItem {
  if (!assessment) return deterministic;
  const protectedLane = !message.bodyAvailable || message.error
    ? "unsure"
    : message.mailboxRole === "junk" || message.mailboxRole === "trash"
      ? "check_junk_trash"
      : deterministic.lane === "attention_now"
        ? "attention_now"
        : (deterministic.lane === "tracking" || deterministic.lane === "useful")
            && assessment.lane === "low_priority"
          ? deterministic.lane
        : assessment.lane;
  return {
    ...deterministic,
    lane: protectedLane,
    priorityScore: protectedLane === "attention_now" ? Math.max(90, deterministic.priorityScore) : deterministic.priorityScore,
    reason: assessment.reason,
    suggestedAction: assessment.suggestedAction,
    evidence: assessment.evidence.length ? assessment.evidence : deterministic.evidence,
    warnings: [...deterministic.warnings, ...assessment.uncertaintyReasons],
  };
}

export function createEmptyPersonalEmailPolicy(): PersonalEmailPolicy {
  return { schemaVersion: 1, corrections: [] };
}

export function recordEmailCorrection(
  policy: PersonalEmailPolicy,
  correction: EmailCorrection,
): PersonalEmailPolicy {
  return {
    schemaVersion: 1,
    corrections: [
      ...policy.corrections.filter((item) => item.id !== correction.id),
      correction,
    ].sort((left, right) => left.createdAt - right.createdAt),
  };
}

function applyPersonalPolicy(
  item: InboxDashboardItem,
  message: EmailTriageMessage,
  policy?: PersonalEmailPolicy,
): InboxDashboardItem {
  if (!policy) return item;
  const correction = [...policy.corrections]
    .reverse()
    .find((candidate) => candidate.messageId === message.id || (
      candidate.scope === "confirmed_sender_rule" &&
      normalizeSender(candidate.sender) === normalizeSender(message.sender)
    ));
  if (!correction) return item;
  return {
    ...item,
    lane: correction.desiredLane,
    priorityScore: correction.desiredLane === "attention_now" ? 100 : item.priorityScore,
    heuristicStrength: 1,
    reason: correction.reason,
    evidence: [
      ...item.evidence,
      { source: "user_preference", quote: correction.reason },
    ],
    warnings: [...item.warnings, "Classification reflects an explicit local user correction."],
  };
}

function normalizeSender(value: string): string {
  return value.trim().toLowerCase();
}

function classifyMessage(message: EmailTriageMessage): InboxDashboardItem {
  const evidence: EmailEvidence[] = [];
  const warnings: string[] = [];
  if (!message.bodyAvailable || message.error) {
    if (message.error) warnings.push(message.error);
    warnings.push("This message was not semantically analyzed because its body was unavailable.");
    evidence.push({ source: "mailbox", quote: message.mailbox });
    return item(message, "unsure", 100, 0, "Body unavailable; the message cannot be safely deprioritized.", "Open and review this message.", evidence, warnings);
  }

  const subject = message.subject.trim();
  evidence.push({ source: "subject", quote: subject || "(No subject)" });
  const body = message.body?.trim() ?? "";
  const searchable = `${subject}\n${body}`.toLowerCase();
  const hasHighRiskTopic = /\b(invoice|payment|billing|security|password|account|verification|interview|offer|contract|legal)\b/.test(searchable);
  const hasActionRequest = /\b(please|need you to|action required|approve|confirm|verify|reply|respond|sign|pay|schedule|reschedule)\b/.test(searchable);
  const hasDeadline = /\b(by|before|due|deadline|expires?|today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b\d{1,2}[:.]\d{2}\b/.test(searchable);
  const hasDirectQuestion = /\?/.test(body) && /^(?:which|what|when|where|why|how|can|could|would|should|are|is|do|does)\b/i.test(body.trim());
  const hasNoActionSignal = /\b(no action (?:is )?(?:needed|required)|no (?:reply|response) is (?:needed|required|requested)|nothing (?:further )?(?:is )?(?:needed|required)|asks? nothing (?:further )?from you|for your records only)\b|\b(du behöver inte|inget svar behövs|ingen åtgärd krävs)\b/.test(searchable);
  const hasTrackingSignal = /\b(will (?:follow|arrive|send)|tracking (?:will|to follow)|waiting for|pending|paused until|within \w+ (?:business |working )?days?|may take \w+ (?:business |working )?days?)\b|\b(spårnings(?:länk|nummer|numret)?\w* (?:kommer|skickas)|skickas separat|väntar på)\b/.test(searchable);
  const hasReferenceSignal = /\b(for (?:your )?(?:records|reference)|reference copy|final (?:dimensions|measurements|specifications)|approved (?:dimensions|measurements|specifications)|keep (?:these|this) (?:values|with))\b|\b(endast som referens|slutliga mått|måtten (?:är )?godkända)\b/.test(searchable);
  const actionSentence = splitEvidenceSentences(body).find((sentence) =>
    /\b(please|need you to|action required|approve|confirm|verify|reply|respond|sign|pay|schedule|reschedule)\b/i.test(sentence),
  );

  if (message.mailboxRole === "junk" || message.mailboxRole === "trash") {
    evidence.push({ source: "mailbox", quote: message.mailbox });
    if (actionSentence) evidence.push({ source: "body", quote: actionSentence });
    return item(
      message,
      "check_junk_trash",
      hasHighRiskTopic || hasActionRequest || hasDeadline ? 95 : 62,
      hasHighRiskTopic || hasActionRequest ? 0.82 : 0.55,
      `This message is in ${message.mailboxRole === "junk" ? "Junk" : "Trash"} and remains visible for recovery review.`,
      "Review before the mailbox retention window expires.",
      evidence,
      warnings,
    );
  }

  if (!hasNoActionSignal && ((hasHighRiskTopic && hasActionRequest) || (hasActionRequest && hasDeadline) || hasDirectQuestion)) {
    if (actionSentence) evidence.push({ source: "body", quote: actionSentence });
    return item(
      message,
      "attention_now",
      hasDeadline ? 96 : 90,
      0.88,
      hasDeadline
        ? "The message contains an explicit request with a time-sensitive signal."
        : "The message contains an explicit request in a high-risk topic.",
      "Review the request and its deadline before acting.",
      evidence,
      warnings,
    );
  }

  const bodyEvidence = splitEvidenceSentences(body)[0];
  if (hasTrackingSignal) {
    if (bodyEvidence) evidence.push({ source: "body", quote: bodyEvidence });
    return item(message, "tracking", 70, 0.75, "The message contains a concrete outstanding update or external dependency.", "Track the promised result or update.", evidence, warnings);
  }

  if (hasReferenceSignal) {
    if (bodyEvidence) evidence.push({ source: "body", quote: bodyEvidence });
    return item(message, "useful", 55, 0.72, "The message contains explicit reference information without a verified immediate request.", "Keep it available with the relevant project context.", evidence, warnings);
  }

  if (hasNoActionSignal) {
    if (bodyEvidence) evidence.push({ source: "body", quote: bodyEvidence });
    return item(message, "low_priority", 25, 0.78, "The message explicitly says no action or response is required.", "Review later if the record is useful.", evidence, warnings);
  }

  warnings.push("No local-model assessment was available for this message.");
  return item(message, "unsure", 50, 0.5, "The deterministic guard found no explicit urgency, so the app abstained pending local assessment.", "Review when convenient.", evidence, warnings);
}

function splitEvidenceSentences(value: string): string[] {
  return value
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function item(
  message: EmailTriageMessage,
  lane: InboxLaneId,
  priorityScore: number,
  heuristicStrength: number,
  reason: string,
  suggestedAction: string,
  evidence: EmailEvidence[],
  warnings: string[],
): InboxDashboardItem {
  return {
    messageId: message.id,
    threadId: message.threadId,
    lane,
    priorityScore,
    heuristicStrength,
    subject: message.subject,
    sender: message.sender,
    mailbox: message.mailbox,
    mailboxRole: message.mailboxRole,
    receivedAt: message.receivedAt,
    isRead: message.isRead,
    reason,
    suggestedAction,
    evidence,
    warnings,
  };
}

function emptyMailboxCounts(): Record<MailboxRole, number> {
  return { inbox: 0, junk: 0, trash: 0, archive: 0, sent: 0, other: 0 };
}
