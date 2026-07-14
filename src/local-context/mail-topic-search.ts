import { fetchMailBodies } from "@/lib/context-api";
import { classifyMailTopicsLocal } from "@/lib/model-intent-api";
import type { MailScanMessageV1 } from "@/types/context";
import type {
  ClassifyMailTopicsRequestV1,
  ClassifyMailTopicsResponseV1,
  MailTopicCategory,
  MailTopicConfidenceBand,
} from "@/types/model-intent";

const BODY_FETCH_BATCH_SIZE = 24;
const MODEL_REVIEW_LIMIT = 60;
const MODEL_BATCH_SIZE = 2;
// A request may begin just before this deadline and use the native 20-second
// chat timeout plus bounded model resolution. This keeps the semantic phase
// below the UI's roughly 90-second target on the qualified local setup.
const MODEL_REVIEW_START_BUDGET_MS = 50_000;
const BODY_EXCERPT_CHARS = 2_000;
const MODEL_REVIEW_BUDGET_WARNING = "The bounded local-model review time expired; unfinished messages remain visible for review.";

export type MailTopicModelStatus = "not_needed" | "used" | "partial" | "unavailable";

export interface MailTopicResultItem {
  message: MailScanMessageV1;
  category: MailTopicCategory;
  reason: string;
  confidenceBand: MailTopicConfidenceBand;
  source: "deterministic" | "model";
  warnings: string[];
}

export interface MailTopicNeedsReviewItem {
  message: MailScanMessageV1;
  reason: string;
  warnings: string[];
}

export interface MailTopicSearchOutcome {
  matches: MailTopicResultItem[];
  needsReview: MailTopicNeedsReviewItem[];
  notRelatedCount: number;
  prelabeledCount: number;
  classifiedByModelCount: number;
  bodiesRequestedCount: number;
  bodiesAvailableCount: number;
  bodiesUnavailableCount: number;
  modelStatus: MailTopicModelStatus;
  modelId: string | null;
  batches: number;
  retries: number;
  latencyMs: number;
  warnings: string[];
}

export interface RunMailTopicSearchOptions {
  topic: "job_search";
  messages: MailScanMessageV1[];
  model?: string | null;
}

export async function runMailTopicSearch(
  options: RunMailTopicSearchOptions,
): Promise<MailTopicSearchOutcome> {
  const deterministicMatches: MailTopicResultItem[] = [];
  const candidates: MailScanMessageV1[] = [];
  for (const message of options.messages) {
    const prelabel = prelabelJobSearchMessage(message);
    if (prelabel) deterministicMatches.push(prelabel);
    else candidates.push(message);
  }

  const candidatesForModel = candidates.slice(0, MODEL_REVIEW_LIMIT);
  const outsideModelCap = candidates.slice(MODEL_REVIEW_LIMIT);
  const bodiesToFetch = [...new Map([
    ...deterministicMatches.map((item) => item.message),
    ...candidatesForModel,
  ].map((message) => [message.id, message])).values()].slice(0, MODEL_REVIEW_LIMIT);
  const warnings: string[] = [];
  let bodyItems = new Map<string, { body: string | null; available: boolean; error: string | null }>();
  for (let start = 0; start < bodiesToFetch.length; start += BODY_FETCH_BATCH_SIZE) {
    const batch = bodiesToFetch.slice(start, start + BODY_FETCH_BATCH_SIZE);
    try {
      const response = await fetchMailBodies({
        messageIds: batch.map((message) => message.id),
      });
      if (response.rawMailContentPersisted || response.writesToMailbox) {
        throw new Error("mail_topic_privacy_invariant_failed");
      }
      for (const item of response.items) {
        bodyItems.set(item.id, {
          body: item.body,
          available: item.bodyStatus === "available" && Boolean(item.body),
          error: item.bodyErrorCode,
        });
      }
    } catch {
      warnings.push("Bounded Mail bodies were unavailable; metadata-only messages remain visible for review.");
    }
  }

  const attachmentOnly = candidatesForModel.filter((message) => hasAttachmentOnlyEvidence(
    message,
    bodyItems.get(message.id),
  ));
  const attachmentOnlyIds = new Set(attachmentOnly.map((message) => message.id));
  const reviewableCandidates = candidatesForModel.filter((message) => !attachmentOnlyIds.has(message.id));
  const requestItems = reviewableCandidates.map((message) => toTopicInput(
    message,
    bodyItems.get(message.id),
  ));
  const classifications = new Map<string, ClassifyMailTopicsResponseV1["classifications"][number]>();
  let modelId: string | null = null;
  let batches = 0;
  let retries = 0;
  let latencyMs = 0;
  let failedBatches = 0;
  const modelReviewStartedAt = performance.now();
  let modelBudgetExpired = false;
  let modelUnavailable = false;

  const stopForExpiredModelBudget = () => {
    if (performance.now() - modelReviewStartedAt < MODEL_REVIEW_START_BUDGET_MS) return false;
    if (!modelBudgetExpired) {
      modelBudgetExpired = true;
      failedBatches += 1;
      warnings.push(MODEL_REVIEW_BUDGET_WARNING);
    }
    return true;
  };

  for (let start = 0; start < requestItems.length; start += MODEL_BATCH_SIZE) {
    if (stopForExpiredModelBudget()) break;
    const batch = requestItems.slice(start, start + MODEL_BATCH_SIZE);
    batches += 1;
    const response = await classifyMailTopicsSafely({
      topic: options.topic,
      items: batch,
      model: modelId ?? options.model,
      // A multi-item response may need single-item retries. Keep the model
      // warm until those retries have completed instead of unloading early.
      releaseAfter:
        batch.length === 1
        && start + MODEL_BATCH_SIZE >= requestItems.length,
    });
    modelId = response.model || modelId;
    latencyMs += response.latencyMs;
    warnings.push(...response.warnings);
    if (response.status === "used") {
      collectClassifications(response, batch, classifications);
      continue;
    }

    if (response.status === "invalid_response" && batch.length > 1) {
      for (const [retryIndex, item] of batch.entries()) {
        if (stopForExpiredModelBudget()) break;
        retries += 1;
        const retry = await classifyMailTopicsSafely({
          topic: options.topic,
          items: [item],
          model: modelId ?? options.model,
          releaseAfter:
            start + MODEL_BATCH_SIZE >= requestItems.length
            && retryIndex + 1 === batch.length,
        });
        modelId = retry.model || modelId;
        latencyMs += retry.latencyMs;
        warnings.push(...retry.warnings);
        if (retry.status === "used") {
          collectClassifications(retry, [item], classifications);
        } else {
          failedBatches += 1;
          if (retry.status === "unavailable") {
            modelUnavailable = true;
            break;
          }
        }
      }
      if (modelBudgetExpired || modelUnavailable) break;
    } else {
      failedBatches += 1;
      if (response.status === "unavailable") {
        modelUnavailable = true;
        break;
      }
    }
  }

  const matches = deterministicMatches.map((item) => refineDeterministicMatch(
    item,
    bodyItems.get(item.message.id),
  ));
  const needsReview: MailTopicNeedsReviewItem[] = outsideModelCap.map((message) => ({
    message,
    reason: "This message fell outside the bounded local-model review pass.",
    warnings: ["The message was not hidden or classified as unrelated."],
  }));
  needsReview.push(...attachmentOnly.map((message) => ({
    message,
    reason: "The available message says the relevant details are only in an attachment that was not analyzed.",
    warnings: ["Attachment-only evidence remains visible for human review."],
  })));
  let notRelatedCount = 0;

  for (const message of reviewableCandidates) {
    const classification = classifications.get(message.threadId);
    if (!classification) {
      needsReview.push({
        message,
        reason: "The local classifier did not return a valid verdict for this message.",
        warnings: ["No zero-match claim can be made while this message remains unclassified."],
      });
      continue;
    }
    if (classification.relevance === "relevant") {
      if (isUnanchoredFathomMeetingRecap(message, bodyItems.get(message.id))) {
        needsReview.push({
          message,
          reason: "This meeting recap mentions hiring activity but does not establish that the mailbox owner is the applicant.",
          warnings: ["The model-positive recap was not promoted without a personal candidacy signal."],
        });
        continue;
      }
      matches.push({
        message,
        category: classification.category,
        reason: classification.reason,
        confidenceBand: classification.confidenceBand,
        source: "model",
        warnings: classification.uncertaintyReasons,
      });
    } else if (classification.relevance === "not_relevant") {
      notRelatedCount += 1;
    } else {
      needsReview.push({
        message,
        reason: classification.reason,
        warnings: classification.uncertaintyReasons,
      });
    }
  }

  const uniqueWarnings = [...new Set(warnings.filter(Boolean))];
  const modelStatus: MailTopicModelStatus = reviewableCandidates.length === 0
    ? "not_needed"
    : classifications.size === 0
      ? "unavailable"
      : failedBatches > 0 || classifications.size < reviewableCandidates.length
      ? "partial"
      : "used";
  return {
    matches: sortByReceived(matches),
    needsReview: sortNeedsReview(needsReview),
    notRelatedCount,
    prelabeledCount: deterministicMatches.length,
    classifiedByModelCount: classifications.size,
    bodiesRequestedCount: bodiesToFetch.length,
    bodiesAvailableCount: [...bodyItems.values()].filter((item) => item.available).length,
    bodiesUnavailableCount: bodiesToFetch.length - [...bodyItems.values()].filter((item) => item.available).length,
    modelStatus,
    modelId,
    batches,
    retries,
    latencyMs,
    warnings: uniqueWarnings,
  };
}

async function classifyMailTopicsSafely(
  request: ClassifyMailTopicsRequestV1,
): Promise<ClassifyMailTopicsResponseV1> {
  try {
    return await classifyMailTopicsLocal(request);
  } catch {
    return {
      schema: "seemless.mail_topic_relevance.v1",
      status: "unavailable",
      provider: "ollama",
      model: request.model ?? "",
      classifications: [],
      warnings: ["The local Mail topic classifier could not be reached; unresolved messages remain visible for review."],
      latencyMs: 0,
      calibratedConfidenceAvailable: false,
    };
  }
}

export function prelabelJobSearchMessage(
  message: MailScanMessageV1,
): MailTopicResultItem | null {
  const subject = normalize(message.subject);
  const sender = normalize(message.sender);
  const preview = normalize(message.preview ?? "");
  const evidence = normalize(`${message.subject} ${message.preview ?? ""}`);
  if (isFathomMeetingRecap(message)) return null;

  const explicitJobSignal = /\b(?:job application|jobbansökan|interview|intervju|assessment for (?:the|a|your) (?:role|position)|take home (?:assignment|test)|take-home (?:assignment|test)|coding (?:test|challenge)|job offer|offer for (?:the|a|your) (?:role|position)|recruiter|rekryterare|rekrytering|arbetsprov|candidate process|hiring process|återkoppling (?:för|på) tjänsten som)\b/u;
  const trustedHiringSender = /(?:greenhouse|lever|workday|ashbyhq|smartrecruiters|icims|successfactors|teamtailor|jobylon|bamboohr|jobvite|recruitee|onecruiter|personio|manatal|recruit|talent|careers|jobs|human.?resources|\bhr@)/u;
  const genericProcessSubject = /\b(?:your application|open application|application (?:received|status|update)|thank you for applying|thanks for applying|(?:complete|finish) (?:the |your )?application|thank you for your interest in (?:the )?position|candidate|candidacy|interview|assessment|offer|next steps?|ansökan|bewerbung|intervju)\b/u;
  const previewJobProcessSignal = /\b(?:thank you for applying|thanks for applying|review(?:ed|ing) your application|not (?:be )?moving forward with your candidacy|not to move forwards?|invited to (?:attend|schedule)|your candidacy|hiring team|gått vidare med andra kandidater|(?:do not|don['’]t) currently have a position|keep your application for future|nicht weiter berücksichtigen)\b/u;
  const recruitmentDataRequestSignal = /\bgdpr\b.{0,100}\brecruitment (?:applications?|process)\b/u.test(subject);
  const applicationReminderSignal = /\breminder\b.{0,100}\byour application for\b/u.test(subject);
  const explicitApplicationReceiptSignal = /\b(?:thank you|thanks) for applying to\b/u.test(subject)
    && /\bwe(?:['’]ve| have) received your application\b/u.test(preview)
    && /\b(?:role|position|talent acquisition|hiring team)\b/u.test(preview);
  const applicationRelocationSignal = /\byour application\b/u.test(subject)
    && /\b(?:would you be open to|are you open to) relocat\w*\b/u.test(preview);
  const trustedScreeningSender = /\b(?:tofindout|refensa|checkr|hireright|sterling(?:check)?|veremark|zinc)\b/u;
  const screeningProcessSubject = /\b(?:background check|bakgrundskontroll|reference|references|referens|referenser|godkännande|verification code|verifieringskod|screening report|rapportkopia)\b/u;
  const trustedScreeningSignal = trustedScreeningSender.test(sender)
    && screeningProcessSubject.test(subject);
  if (
    !explicitJobSignal.test(subject)
    && !(trustedHiringSender.test(sender) && genericProcessSubject.test(subject))
    && !recruitmentDataRequestSignal
    && !applicationReminderSignal
    && !explicitApplicationReceiptSignal
    && !applicationRelocationSignal
    && !trustedScreeningSignal
    && !previewJobProcessSignal.test(preview)
  ) {
    return null;
  }

  const category: MailTopicCategory = trustedScreeningSignal
    ? /\b(?:reference|references|referens|referenser)\b/u.test(subject) || sender.includes("refensa")
      ? "follow_up"
      : "assessment"
    : deterministicCategory(evidence);

  return {
    message,
    category,
    reason: trustedScreeningSignal
      ? "A known recruitment-screening provider and process-specific subject identify job-application activity."
      : "The subject, sender, or Mail preview contains a high-precision job-application process signal.",
    confidenceBand: "high",
    source: "deterministic",
    warnings: [],
  };
}

function isFathomMeetingRecap(message: MailScanMessageV1) {
  const subject = normalize(message.subject);
  const sender = normalize(message.sender);
  return sender.includes("no-reply@fathom video")
    && /\brecap of your meeting with\b/u.test(subject);
}

function isUnanchoredFathomMeetingRecap(
  message: MailScanMessageV1,
  bodyItem: { body: string | null; available: boolean; error: string | null } | undefined,
) {
  if (!isFathomMeetingRecap(message)) return false;

  const evidence = normalize(`${message.subject} ${message.preview ?? ""} ${bodyItem?.body ?? ""}`);
  const personalCandidacySignal = /\b(?:your interview|interview for (?:the )?(?:role|position)|next (?:round|stage) of your interview|you (?:were|are|have been) (?:invited|scheduled|selected|rejected)|we (?:will|would like to) (?:move|invite) you|offer (?:for|made to) you)\b/u.test(evidence);
  return !personalCandidacySignal;
}

function hasAttachmentOnlyEvidence(
  message: MailScanMessageV1,
  bodyItem: { body: string | null; available: boolean; error: string | null } | undefined,
) {
  const evidence = normalize(`${message.subject} ${message.preview ?? ""} ${bodyItem?.body ?? ""}`);
  return /\b(?:all|the)\s+(?:details|information|instructions|assignment|task|case|terms)\b[^.]{0,60}\b(?:in|inside)\b[^.]{0,24}\b(?:an?|the)?\s*(?:attachment|attached file|attached document)\b/u.test(evidence)
    || /\b(?:details|information|instructions|assignment|task|case|terms)\b[^.]{0,80}\b(?:only|solely)\b[^.]{0,40}\b(?:attachment|attached file|attached document)\b/u.test(evidence)
    || /\b(?:only|solely)\b[^.]{0,40}\b(?:in|inside)\b[^.]{0,24}\b(?:the )?(?:attachment|attached file|attached document)\b/u.test(evidence);
}

function deterministicCategory(subject: string): MailTopicCategory {
  if (/\bgdpr\b.{0,100}\brecruitment (?:applications?|process)\b/u.test(subject)) return "follow_up";
  if (/\breminder\b.{0,100}\byour application for\b/u.test(subject)) return "follow_up";
  if (/\b(?:unfortunately|other candidates?|not (?:be )?moving forward|not to move forwards?|decline|rejection|avslag|annan kandidat|andra kandidater|gått vidare med|nicht weiter berücksichtigen|(?:do not|don['’]t) currently have a position)\b/u.test(subject)) return "rejection";
  if (/\b(?:job offer|offer for|erbjudande)\b/u.test(subject)) return "offer";
  if (/\b(?:assessment|take home|take-home|coding (?:test|challenge)|arbetsprov|case study|background check|bakgrundskontroll)\b/u.test(subject)) return "assessment";
  if (/\b(?:invited|invitation)\b[^.]{0,120}\b(?:meeting|conversation|call)\b/u.test(subject)
    && /\b(?:appl(?:y|ied|ying|ication)|candidate|candidacy|hiring)\b/u.test(subject)) return "interview_invite";
  if (/\b(?:interview|intervju)\b/u.test(subject)) return "interview_invite";
  if (/\b(?:schedule|scheduling|availability|reschedule|book a time|boka|tid för)\b/u.test(subject)) return "scheduling";
  if (/\b(?:(?:complete|finish) (?:the |your )?application|slutför ansökan|one step left to complete your application|(?:would you be open to|are you open to) relocat\w*)\b/u.test(subject)) return "follow_up";
  if (/\b(?:received|thank you for applying|thanks for applying|thank you for your application|thanks for your application|tack för din ansökan|application confirmation|mottagit|bekräftelse)\b/u.test(subject)) return "application_receipt";
  if (/\b(?:recruiter|rekryterare|talent acquisition)\b/u.test(subject)) return "recruiter_outreach";
  if (/\b(?:follow up|follow-up|status|update|next step)\b/u.test(subject)) return "follow_up";
  return "other_job_related";
}

function refineDeterministicMatch(
  item: MailTopicResultItem,
  bodyItem: { body: string | null; available: boolean; error: string | null } | undefined,
): MailTopicResultItem {
  if (!bodyItem?.available || !bodyItem.body) return item;
  const evidence = normalize(`${item.message.subject} ${item.message.preview ?? ""} ${bodyItem.body}`);
  const refinedCategory = deterministicCategory(evidence);
  const terminalCategory = new Set<MailTopicCategory>([
    "rejection",
    "offer",
    "interview_invite",
    "scheduling",
    "assessment",
    "application_receipt",
    "recruiter_outreach",
    "follow_up",
  ]);
  if (!terminalCategory.has(refinedCategory) || refinedCategory === item.category) return item;
  return {
    ...item,
    category: refinedCategory,
    reason: "High-precision Mail metadata and bounded body evidence identify this job-application activity.",
  };
}

function toTopicInput(
  message: MailScanMessageV1,
  bodyItem: { body: string | null; available: boolean; error: string | null } | undefined,
): ClassifyMailTopicsRequestV1["items"][number] {
  const segments: ClassifyMailTopicsRequestV1["items"][number]["segments"] = [
    { segmentId: `${message.threadId}:subject`, field: "subject", text: message.subject },
    { segmentId: `${message.threadId}:sender`, field: "sender", text: message.sender },
    { segmentId: `${message.threadId}:mailbox`, field: "mailbox", text: message.mailboxLabel },
  ];
  if (message.preview?.trim()) {
    segments.push({
      segmentId: `${message.threadId}:preview`,
      field: "preview",
      text: message.preview.slice(0, BODY_EXCERPT_CHARS),
    });
  }
  if (bodyItem?.available && bodyItem.body) {
    segments.push({
      segmentId: `${message.threadId}:body`,
      field: "body",
      text: bodyItem.body.slice(0, BODY_EXCERPT_CHARS),
    });
  }
  return {
    threadId: message.threadId,
    mailboxRole: message.mailboxRole,
    bodyAvailable: Boolean(bodyItem?.available),
    deterministicRelevance: null,
    segments,
  };
}

function collectClassifications(
  response: ClassifyMailTopicsResponseV1,
  inputs: ClassifyMailTopicsRequestV1["items"],
  target: Map<string, ClassifyMailTopicsResponseV1["classifications"][number]>,
) {
  const allowed = new Set(inputs.map((item) => item.threadId));
  for (const item of response.classifications) {
    if (allowed.has(item.threadId) && !target.has(item.threadId)) {
      target.set(item.threadId, item);
    }
  }
}

function normalize(value: string) {
  return value.toLocaleLowerCase("en").replace(/[?.!,;:]/g, " ").replace(/\s+/g, " ").trim();
}

function sortByReceived(items: MailTopicResultItem[]) {
  return [...items].sort((left, right) => right.message.receivedAtSeconds - left.message.receivedAtSeconds);
}

function sortNeedsReview(items: MailTopicNeedsReviewItem[]) {
  return [...items].sort((left, right) => right.message.receivedAtSeconds - left.message.receivedAtSeconds);
}
