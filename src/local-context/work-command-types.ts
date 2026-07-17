import type {
  CreateCalendarEventRequest,
  CreateNoteRequest,
  CreateReminderRequest,
  FileSearchQuery,
  MailComposeRequest,
  MailboxRole,
} from "@/types/context";
import type { RetrieveContextIntent } from "@/context-fabric/retrieve-intent";

export type FoundationCommandKind =
  | "show_capability_status"
  | "show_scaffolded_connector_status"
  | "show_daily_briefing"
  | "show_payment_items"
  | "prepare_next_meeting"
  | "show_recent_emails"
  | "search_mail"
  | "open_latest_email"
  | "summarize_latest_email"
  | "create_email_summary_artifact"
  | "create_email_triage_artifact"
  | "show_today_calendar"
  | "create_calendar_event"
  | "show_reminders"
  | "create_reminder"
  | "show_recent_notes"
  | "open_latest_note"
  | "create_note"
  | "find_contacts"
  | "show_files"
  | "search_files"
  | "retrieve_context"
  | "open_file_summary"
  | "unsupported_local_context"
  | "unsupported_email_action"
  | "clarify_voice_referent"
  | "cancel_pending_action"
  | "approve_pending_action";

export interface FoundationCommand {
  kind: FoundationCommandKind;
  utterance: string;
  surfaceKind: string;
  adapter: string;
  requiresApproval: boolean;
  payload: Record<string, unknown>;
  layoutPreference?: "primary" | "supporting" | "temporary";
}

export interface PendingApprovalBinding {
  referentId: string;
  previewRevision: string;
}

export type PendingApproval = PendingApprovalBinding & (
  | { kind: "create_calendar_event"; request: CreateCalendarEventRequest; utterance: string }
  | { kind: "create_reminder"; request: CreateReminderRequest; utterance: string }
  | { kind: "create_note"; request: CreateNoteRequest; utterance: string }
  | { kind: "open_mail_compose"; request: MailComposeRequest; utterance: string }
);

export interface FoundationCommandMemory {
  latestEmailId?: string;
  latestEmailAnalysis?: EmailAnalysisMemory;
  latestNoteId?: string;
  latestFilePath?: string;
  pendingApproval?: PendingApproval;
}

export interface EmailAnalysisMemory {
  sourceEmailId: string;
  subject: string;
  sender: string;
  receivedAt?: string | null;
  mailbox: string;
  summary: string;
  requestedAction: string;
  relevanceJudgment: string;
  evidence: string[];
  artifactBody: string;
}

export interface FileCommandPayload extends FileSearchQuery {
  root?: string;
}

export interface RetrieveContextCommandPayload {
  intent: RetrieveContextIntent;
}

export interface MailSearchCommandPayload {
  query?: string;
  topic?: "job_search";
  mailboxRoles: MailboxRole[];
  sinceReceivedAtSeconds?: number;
  beforeReceivedAtSeconds?: number;
  windowLabel?: "today" | "yesterday";
  excludeSent?: boolean;
}
