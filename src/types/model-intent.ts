import type { ObjectiveKind, ObjectiveRouteKind } from "@/objectives/objective-types";
import type { SurfaceKind } from "@/types/surface";

export type ModelIntentRefinementStatus =
  | "used"
  | "not_configured"
  | "unavailable"
  | "invalid_response";

export interface ModelIntentRefinement {
  status: ModelIntentRefinementStatus;
  provider: "ollama";
  model: string;
  routedUtterance: string | null;
  objectiveKind: ObjectiveKind | "unknown";
  route: ObjectiveRouteKind | "unknown";
  confidence: number;
  reason: string;
  latencyMs: number | null;
  warnings: string[];
}

export interface LocalModelInfo {
  name: string;
  parameterSize?: string | null;
  family?: string | null;
  capabilities: string[];
  canGenerate: boolean;
  canEmbed: boolean;
}

/** Status of the local Ollama server (the primary intelligence provider). */
export interface LocalModelStatus {
  provider: "ollama";
  reachable: boolean;
  baseUrl: string;
  models: LocalModelInfo[];
  preferredModel: string | null;
  generationReady: boolean;
  embeddingReady: boolean;
  message: string;
}

export interface LocalIntentRefineRequest {
  transcript: string;
  localIntentTitle?: string | null;
  localIntentKind?: string | null;
  activeObjectiveKind?: ObjectiveKind | null;
  activeSurfaceKind?: SurfaceKind | string | null;
  model?: string | null;
}

export type GenerateSurfaceTextKind = "email_body" | "email_transform" | "summary";

export interface GenerateSurfaceTextRequest {
  requestId: string;
  kind: GenerateSurfaceTextKind;
  instruction: string;
  model?: string | null;
  currentText?: string | null;
  context?: string | null;
}

export interface GenerateChunkPayload {
  requestId: string;
  delta: string;
  done: boolean;
  truncated: boolean;
  error?: string;
}

export type EmailAssessmentLane =
  | "attention_now"
  | "tracking"
  | "check_junk_trash"
  | "useful"
  | "low_priority"
  | "unsure";

export interface AssessEmailBatchRequestV1 {
  items: Array<{
    threadId: string;
    mailboxRole: string;
    bodyAvailable: boolean;
    deterministicGuard?: EmailAssessmentLane | null;
    segments: Array<{
      segmentId: string;
      field: "subject" | "sender" | "body" | "mailbox" | "thread_context" | "user_preference";
      text: string;
    }>;
  }>;
  model?: string | null;
  releaseAfter?: boolean;
}

export interface AssessEmailBatchResponseV1 {
  schema: "seemless.email_assessment.v1";
  status: "used" | "unavailable" | "invalid_request" | "invalid_response";
  provider: "ollama";
  model: string;
  assessments: Array<{
    threadId: string;
    lane: EmailAssessmentLane;
    attentionReason: string;
    evidenceRefs: string[];
    suggestedAction: string;
    uncertaintyReasons: string[];
    guarded: boolean;
  }>;
  warnings: string[];
  latencyMs: number;
  calibratedConfidenceAvailable: false;
}

export type DailyMailSynthesisAssessmentStatus =
  | "assessed"
  | "guarded"
  | "needs_review"
  | "unavailable";

export type DailyMailSynthesisSegmentField =
  | "subject"
  | "sender"
  | "assessment"
  | "suggested_action"
  | "evidence"
  | "user_context";

export type DailyMailSynthesisOutcome =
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

export interface SynthesizeDailyMailRequestV1 {
  requestId: string;
  /** Keep the local model warm between isolated items, then release it. */
  releaseAfter?: boolean;
  categoryOptions: Array<{
    categoryId: string;
    label: string;
    description: string;
  }>;
  items: Array<{
    threadId: string;
    authoritativeLane: EmailAssessmentLane;
    assessmentStatus: DailyMailSynthesisAssessmentStatus;
    actionCandidate: boolean;
    themeCandidate: boolean;
    segments: Array<{
      segmentId: string;
      field: DailyMailSynthesisSegmentField;
      text: string;
    }>;
  }>;
}

export interface DailyMailSynthesisV1 {
  threadAssignments: Array<{
    threadId: string;
    categoryId: string;
    outcome: DailyMailSynthesisOutcome;
    evidenceRefs: string[];
  }>;
}

export interface SynthesizeDailyMailResponseV1 {
  schema: "seemless.daily_mail_synthesis.v1";
  requestId: string;
  status: "used" | "unavailable" | "invalid_request" | "invalid_response";
  provider: "ollama";
  model: "qwen3.5:27b";
  synthesis: DailyMailSynthesisV1 | null;
  warnings: string[];
  latencyMs: number;
}

export type MailTopicRelevance = "relevant" | "not_relevant" | "unsure";

export type MailTopicCategory =
  | "interview_invite"
  | "scheduling"
  | "recruiter_outreach"
  | "application_receipt"
  | "assessment"
  | "rejection"
  | "offer"
  | "follow_up"
  | "other_job_related"
  | "none"
  | "unknown";

export type MailTopicConfidenceBand = "high" | "medium" | "low";

export interface ClassifyMailTopicsRequestV1 {
  topic: "job_search";
  items: Array<{
    threadId: string;
    mailboxRole: string;
    bodyAvailable: boolean;
    deterministicRelevance?: "relevant" | null;
    segments: Array<{
      segmentId: string;
      field: "subject" | "sender" | "preview" | "body" | "mailbox";
      text: string;
    }>;
  }>;
  model?: string | null;
  releaseAfter?: boolean;
}

export interface ClassifyMailTopicsResponseV1 {
  schema: "seemless.mail_topic_relevance.v1";
  status: "used" | "unavailable" | "invalid_request" | "invalid_response";
  provider: "ollama";
  model: string;
  classifications: Array<{
    threadId: string;
    relevance: MailTopicRelevance;
    category: MailTopicCategory;
    reason: string;
    evidenceRefs: string[];
    confidenceBand: MailTopicConfidenceBand;
    uncertaintyReasons: string[];
    guarded: boolean;
  }>;
  warnings: string[];
  latencyMs: number;
  calibratedConfidenceAvailable: false;
}

export interface ModelRoutingState {
  enabled: boolean;
  phase: "idle" | "routing" | "used" | "fallback" | "error";
  requestId: string | null;
  statusChecking: boolean;
  statusRequestId: string | null;
  localModel: LocalModelStatus | null;
  lastRefinement: ModelIntentRefinement | null;
  lastError: string | null;
}
