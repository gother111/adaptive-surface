use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarQuery {
    pub days_ahead: Option<u32>,
    pub limit: Option<usize>,
}

impl Default for CalendarQuery {
    fn default() -> Self {
        Self {
            days_ahead: Some(14),
            limit: Some(25),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailQuery {
    pub limit: Option<usize>,
    pub unread_first: Option<bool>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum MailboxRole {
    Inbox,
    Junk,
    Trash,
    Archive,
    Sent,
    Other,
}

impl MailboxRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Inbox => "inbox",
            Self::Junk => "junk",
            Self::Trash => "trash",
            Self::Archive => "archive",
            Self::Sent => "sent",
            Self::Other => "other",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailScanCursorV1 {
    pub upper_received_at_seconds: i64,
    pub upper_row_id: Option<i64>,
    pub scope_fingerprint: Option<String>,
    pub last_received_at_seconds: Option<i64>,
    pub last_row_id: Option<i64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailScanRequestV1 {
    pub mailbox_roles: Option<Vec<MailboxRole>>,
    pub page_size: Option<usize>,
    pub cursor: Option<MailScanCursorV1>,
    pub include_bodies: Option<bool>,
    pub since_received_at_seconds: Option<i64>,
    pub before_received_at_seconds: Option<i64>,
    pub subject_sender_keyword: Option<String>,
}

impl Default for MailScanRequestV1 {
    fn default() -> Self {
        Self {
            mailbox_roles: Some(vec![MailboxRole::Inbox, MailboxRole::Junk, MailboxRole::Trash]),
            page_size: Some(50),
            cursor: None,
            include_bodies: Some(false),
            since_received_at_seconds: None,
            before_received_at_seconds: None,
            subject_sender_keyword: None,
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MailBodyStatus {
    Available,
    NotRequested,
    Unavailable,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MailIdentityStatusV1 {
    Stable,
    Degraded,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AccountRoleCoverageStatusV1 {
    PresentWithMessages,
    PresentZero,
    RoleNotDiscovered,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailScanMessageV1 {
    pub id: String,
    pub thread_id: String,
    pub thread_identity_status: MailIdentityStatusV1,
    pub account_id: String,
    pub account_identity_status: MailIdentityStatusV1,
    pub mailbox_id: String,
    pub mailbox_label: String,
    pub mailbox_role: MailboxRole,
    pub exact_duplicate_group_id: Option<String>,
    pub subject: String,
    pub sender: String,
    pub preview: Option<String>,
    pub received_at: Option<String>,
    pub received_at_seconds: i64,
    pub is_read: bool,
    pub body: Option<String>,
    pub body_status: MailBodyStatus,
    pub body_error_code: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailboxScanCoverageV1 {
    pub mailbox_id: String,
    pub account_id: String,
    pub account_identity_status: MailIdentityStatusV1,
    pub mailbox_label: String,
    pub mailbox_role: MailboxRole,
    pub discovered_in_scope: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRoleScanCoverageV1 {
    pub account_id: String,
    pub account_identity_status: MailIdentityStatusV1,
    pub mailbox_role: MailboxRole,
    pub status: AccountRoleCoverageStatusV1,
    pub mailbox_ids: Vec<String>,
    pub discovered_in_scope: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailScanCoverageV1 {
    pub discovered_in_scope: usize,
    pub returned_this_page: usize,
    pub bodies_available_this_page: usize,
    pub bodies_unavailable_this_page: usize,
    pub mailboxes: Vec<MailboxScanCoverageV1>,
    pub account_roles: Vec<AccountRoleScanCoverageV1>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailScanSchemaCapabilitiesV1 {
    pub conversation_identity_available: bool,
    pub exact_duplicate_identity_available: bool,
    pub mailbox_source_fallback_available: bool,
}

/// Privacy-safe evidence about the local Mail snapshot used for a scan.
///
/// These timestamps are enough for the frontend to distinguish a recently
/// observed empty window from an old local cache without exposing the Mail
/// store path, account names, subjects, senders, or message content.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailSourceSnapshotV1 {
    pub observed_at_seconds: i64,
    pub store_updated_at_seconds: Option<i64>,
    pub newest_message_received_at_seconds: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailScanPageV1 {
    pub schema: String,
    pub scan_id: String,
    pub requested_roles: Vec<MailboxRole>,
    pub upper_received_at_seconds: i64,
    pub next_cursor: Option<MailScanCursorV1>,
    pub complete: bool,
    pub messages: Vec<MailScanMessageV1>,
    pub coverage: MailScanCoverageV1,
    pub schema_capabilities: MailScanSchemaCapabilitiesV1,
    pub source_snapshot: MailSourceSnapshotV1,
    pub raw_mail_content_persisted: bool,
    pub writes_to_mailbox: bool,
    pub applied_subject_sender_keyword: Option<String>,
    pub applied_since_received_at_seconds: Option<i64>,
    pub applied_before_received_at_seconds: Option<i64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailBodyFetchRequestV1 {
    pub message_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailBodyFetchItemV1 {
    pub id: String,
    pub body: Option<String>,
    pub body_status: MailBodyStatus,
    pub body_error_code: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailBodyFetchResponseV1 {
    pub schema: &'static str,
    pub items: Vec<MailBodyFetchItemV1>,
    pub raw_mail_content_persisted: bool,
    pub writes_to_mailbox: bool,
}

impl Default for MailQuery {
    fn default() -> Self {
        Self {
            limit: Some(25),
            unread_first: Some(true),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotesQuery {
    pub limit: Option<usize>,
}

impl Default for NotesQuery {
    fn default() -> Self {
        Self { limit: Some(25) }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderQuery {
    pub limit: Option<usize>,
    pub include_completed: Option<bool>,
}

impl Default for ReminderQuery {
    fn default() -> Self {
        Self {
            limit: Some(50),
            include_completed: Some(false),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactQuery {
    pub query: String,
    pub limit: Option<usize>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCalendarEventRequest {
    pub title: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub calendar_name: Option<String>,
    pub notes: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateReminderRequest {
    pub title: String,
    pub due_at: Option<String>,
    pub list_name: Option<String>,
    pub notes: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReminderRequest {
    pub id: String,
    pub due_at: Option<String>,
    pub completed: Option<bool>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateNoteRequest {
    pub title: String,
    pub body: Option<String>,
    pub folder_name: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MailComposeRequest {
    pub to: Option<String>,
    pub subject: String,
    pub body: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleCalendarEvent {
    pub id: String,
    pub title: String,
    pub calendar_name: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub location: Option<String>,
    pub notes: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleMailMessage {
    pub id: String,
    pub mailbox: String,
    pub subject: String,
    pub sender: String,
    pub received_at: Option<String>,
    pub is_read: bool,
    pub preview: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleMailMessageDetail {
    pub id: String,
    pub mailbox: String,
    pub subject: String,
    pub sender: String,
    pub received_at: Option<String>,
    pub is_read: bool,
    pub body: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleNotePreview {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub created_at: Option<String>,
    pub modified_at: Option<String>,
    pub preview: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleNoteDetail {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub created_at: Option<String>,
    pub modified_at: Option<String>,
    pub body: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleReminder {
    pub id: String,
    pub title: String,
    pub list_name: String,
    pub due_at: Option<String>,
    pub completed: bool,
    pub notes: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleContact {
    pub id: String,
    pub display_name: String,
    pub emails: Vec<String>,
    pub phone_numbers: Vec<String>,
    pub organization: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleCommandResult {
    pub id: String,
    pub ok: bool,
    pub message: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleContextBundle {
    pub calendar_events: Vec<AppleCalendarEvent>,
    pub mail_messages: Vec<AppleMailMessage>,
    pub notes: Vec<AppleNotePreview>,
    pub reminders: Vec<AppleReminder>,
    pub warnings: Vec<AppleContextWarning>,
    pub loaded_at: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleContextWarning {
    pub source: AppleContextWarningSource,
    pub message: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AppleContextWarningSource {
    Calendar,
    Mail,
    Notes,
    Reminders,
    #[allow(dead_code)]
    Contacts,
    #[allow(dead_code)]
    System,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityDiagnostic {
    pub id: String,
    pub label: String,
    pub provider: String,
    pub status: String,
    pub supported_operations: Vec<String>,
    pub last_checked_at: u64,
    pub last_error: Option<String>,
    pub permission_instructions: String,
    pub test_command_examples: Vec<String>,
    pub works: Vec<String>,
    pub does_not_work: Vec<String>,
}
