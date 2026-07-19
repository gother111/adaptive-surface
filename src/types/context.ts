import type { ContextSourceId } from "@/types/surface";

export interface LocalContextExtensionCount {
  extension: string;
  count: number;
}

export interface LocalContextRecentFile {
  path: string;
  modifiedAtMs: number;
}

export interface LocalContextPreview {
  trustedRoots: string[];
  personalIndexPath: string;
  indexFound: boolean;
  totalFiles: number;
  totalDirectories: number;
  scannedEntries: number;
  topExtensions: LocalContextExtensionCount[];
  recentFiles: LocalContextRecentFile[];
  indexPreview: string[];
}

export interface CalendarQuery {
  daysAhead?: number;
  limit?: number;
}

export interface MailQuery {
  limit?: number;
  unreadFirst?: boolean;
}

export type MailboxRole = "inbox" | "junk" | "trash" | "archive" | "sent" | "other";
export type MailIdentityStatusV1 = "stable" | "degraded";
export type AccountRoleCoverageStatusV1 = "present_with_messages" | "present_zero" | "role_not_discovered";

export interface MailScanCursorV1 {
  upperReceivedAtSeconds: number;
  upperRowId: number;
  scopeFingerprint: string;
  lastReceivedAtSeconds?: number | null;
  lastRowId?: number | null;
}

export interface MailScanRequestV1 {
  mailboxRoles?: MailboxRole[];
  pageSize?: number;
  cursor?: MailScanCursorV1 | null;
  includeBodies?: boolean;
  sinceReceivedAtSeconds?: number | null;
  beforeReceivedAtSeconds?: number | null;
  subjectSenderKeyword?: string | null;
}

export interface MailScanMessageV1 {
  id: string;
  threadId: string;
  threadIdentityStatus: MailIdentityStatusV1;
  accountId: string;
  accountIdentityStatus: MailIdentityStatusV1;
  mailboxId: string;
  mailboxLabel: string;
  mailboxRole: MailboxRole;
  exactDuplicateGroupId?: string | null;
  subject: string;
  sender: string;
  preview?: string | null;
  receivedAt?: string | null;
  receivedAtSeconds: number;
  isRead: boolean;
  body?: string | null;
  bodyStatus: "available" | "not_requested" | "unavailable";
  bodyErrorCode?: string | null;
}

export interface MailSourceSnapshotV1 {
  observedAtSeconds: number;
  storeUpdatedAtSeconds: number | null;
  newestMessageReceivedAtSeconds: number | null;
}

export interface MailScanPageV1 {
  schema: "seemless.mail_scan.v1";
  scanId: string;
  requestedRoles: MailboxRole[];
  upperReceivedAtSeconds: number;
  nextCursor?: MailScanCursorV1 | null;
  complete: boolean;
  messages: MailScanMessageV1[];
  coverage: {
    discoveredInScope: number;
    returnedThisPage: number;
    bodiesAvailableThisPage: number;
    bodiesUnavailableThisPage: number;
    mailboxes: Array<{
      mailboxId: string;
      accountId: string;
      accountIdentityStatus: MailIdentityStatusV1;
      mailboxLabel: string;
      mailboxRole: MailboxRole;
      discoveredInScope: number;
    }>;
    accountRoles: Array<{
      accountId: string;
      accountIdentityStatus: MailIdentityStatusV1;
      mailboxRole: MailboxRole;
      status: AccountRoleCoverageStatusV1;
      mailboxIds: string[];
      discoveredInScope: number;
    }>;
  };
  schemaCapabilities: {
    conversationIdentityAvailable: boolean;
    exactDuplicateIdentityAvailable: boolean;
    mailboxSourceFallbackAvailable: boolean;
  };
  sourceSnapshot: MailSourceSnapshotV1;
  rawMailContentPersisted: false;
  writesToMailbox: false;
  appliedSubjectSenderKeyword: string | null;
  appliedSinceReceivedAtSeconds: number | null;
  appliedBeforeReceivedAtSeconds: number | null;
}

export interface MailBodyFetchRequestV1 {
  messageIds: string[];
}

export interface MailBodyFetchItemV1 {
  id: string;
  body: string | null;
  bodyStatus: "available" | "unavailable";
  bodyErrorCode: string | null;
}

export interface MailBodyFetchResponseV1 {
  schema: "seemless.mail_bodies.v1";
  items: MailBodyFetchItemV1[];
  rawMailContentPersisted: false;
  writesToMailbox: false;
}

export interface NotesQuery {
  limit?: number;
}

export interface ReminderQuery {
  limit?: number;
  includeCompleted?: boolean;
}

export interface ContactQuery {
  query: string;
  limit?: number;
}

export interface FileSearchQuery {
  root?: "Desktop" | "Documents" | "Downloads" | string;
  query?: string;
  extension?: string;
  modifiedAfterMs?: number;
  limit?: number;
}

export interface FileReadQuery {
  path: string;
}

export interface AppleCalendarEvent {
  id: string;
  title: string;
  calendarName: string;
  startAt: string;
  endAt?: string | null;
  location?: string | null;
  notes?: string | null;
}

export interface AppleMailMessage {
  id: string;
  mailbox: string;
  subject: string;
  sender: string;
  receivedAt?: string | null;
  isRead: boolean;
  preview?: string | null;
}

export interface AppleMailMessageDetail extends AppleMailMessage {
  body: string;
}

export interface AppleNotePreview {
  id: string;
  title: string;
  folder: string;
  createdAt?: string | null;
  modifiedAt?: string | null;
  preview?: string | null;
}

export interface AppleNoteDetail {
  id: string;
  title: string;
  folder: string;
  createdAt?: string | null;
  modifiedAt?: string | null;
  body: string;
}

export interface AppleReminder {
  id: string;
  title: string;
  listName: string;
  dueAt?: string | null;
  completed: boolean;
  notes?: string | null;
}

export interface AppleContact {
  id: string;
  displayName: string;
  emails: string[];
  phoneNumbers: string[];
  organization?: string | null;
}

export interface AppleCommandResult {
  id: string;
  ok: boolean;
  message: string;
}

export interface CreateCalendarEventRequest {
  title: string;
  startAt: string;
  endAt?: string | null;
  calendarName?: string | null;
  notes?: string | null;
}

export interface CreateReminderRequest {
  title: string;
  dueAt?: string | null;
  listName?: string | null;
  notes?: string | null;
}

export interface UpdateReminderRequest {
  id: string;
  dueAt?: string | null;
  completed?: boolean | null;
}

export interface CreateNoteRequest {
  title: string;
  body?: string | null;
  folderName?: string | null;
}

export interface MailComposeRequest {
  to?: string | null;
  subject: string;
  body: string;
}

export interface WorkFileRecord {
  id: string;
  path: string;
  name: string;
  extension?: string | null;
  size: number;
  modifiedAt?: number | null;
  root: string;
  readableType: string;
}

export interface FileReadResult {
  file: WorkFileRecord;
  supported: boolean;
  contentPreview: string;
  chunks: string[];
  error?: string | null;
}

export interface CapabilityDiagnostic {
  id: string;
  label: string;
  provider: string;
  status: "available" | "needs-permission" | "needs-configuration" | "failed" | "not-implemented";
  supportedOperations: Array<"read" | "list" | "search" | "create" | "update" | "delete" | "draft" | "send" | string>;
  lastCheckedAt: number;
  lastError?: string | null;
  permissionInstructions: string;
  testCommandExamples: string[];
  works: string[];
  doesNotWork: string[];
}

export interface AppleContextWarning {
  source: "calendar" | "mail" | "notes" | "reminders" | "contacts" | "system";
  message: string;
}

export interface AppleContextBundle {
  calendarEvents: AppleCalendarEvent[];
  mailMessages: AppleMailMessage[];
  notes: AppleNotePreview[];
  reminders: AppleReminder[];
  warnings: AppleContextWarning[];
  loadedAt: number;
}

export interface ExternalAuthRequirement {
  id: ContextSourceId;
  label: string;
  provider: string;
  status: "ready-to-configure";
  requiredValues: string[];
  redirectStrategy: string;
  notes: string[];
}

export interface NativePermissionDebug {
  appBundleIdentifier: string;
  executablePath?: string | null;
  calendar: Record<string, unknown>;
  reminders: Record<string, unknown>;
  contacts: Record<string, unknown>;
  mail: Record<string, unknown>;
  notes: Record<string, unknown>;
  didOpenExternalApp: false;
}

export type ApplePermissionItemId =
  | "calendar"
  | "reminders"
  | "contacts"
  | "photos"
  | "mail"
  | "notes";

export type ApplePermissionStatus =
  | "ready"
  | "not-determined"
  | "denied"
  | "restricted"
  | "write-only"
  | "needs-full-disk-access"
  | "limited"
  | "unavailable";

export type RequestableApplePermission =
  | "calendar"
  | "reminders"
  | "contacts"
  | "photos";

export type MacosPrivacyTarget =
  | "full-disk-access"
  | "calendar"
  | "reminders"
  | "contacts"
  | "photos"
  | "automation";

export interface ApplePermissionItem {
  id: ApplePermissionItemId;
  label: string;
  status: ApplePermissionStatus;
  authorized: boolean;
  requestable: boolean;
  detail: string;
}

export interface ApplePermissionSnapshot {
  appBundleIdentifier: string;
  checkedAt: number;
  items: ApplePermissionItem[];
  didOpenExternalApp: false;
}
