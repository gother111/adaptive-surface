import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/tauri";
import type {
  AppleCalendarEvent,
  AppleCommandResult,
  AppleContact,
  AppleContextBundle,
  AppleMailMessage,
  AppleMailMessageDetail,
  AppleNoteDetail,
  AppleNotePreview,
  ApplePermissionSnapshot,
  AppleReminder,
  CalendarQuery,
  CapabilityDiagnostic,
  ContactQuery,
  CreateCalendarEventRequest,
  CreateNoteRequest,
  CreateReminderRequest,
  ExternalAuthRequirement,
  FileReadQuery,
  FileReadResult,
  FileSearchQuery,
  LocalContextPreview,
  MailComposeRequest,
  MailBodyFetchRequestV1,
  MailBodyFetchResponseV1,
  MailQuery,
  MailScanPageV1,
  MailScanRequestV1,
  NativePermissionDebug,
  MacosPrivacyTarget,
  NotesQuery,
  ReminderQuery,
  RequestableApplePermission,
  UpdateReminderRequest,
  WorkFileRecord,
} from "@/types/context";

const APPLE_APP_BRIDGE_DISABLED =
  "Apple app bridge is disabled or its native opt-in has not been acknowledged yet.";

export interface AppleAppBridgeGateStatus {
  desiredEnabled: boolean;
  effectiveEnabled: boolean;
  requestedRevision: number;
  acknowledgedRevision: number;
  pending: boolean;
  syncError: boolean;
}

interface NativeAppleAppBridgeGateUpdate {
  requestedRevision: number;
  effectiveRevision: number;
  enabled: boolean;
  accepted: boolean;
}

let revisionCounter = Math.trunc(Date.now() * 1_000);
let appleAppBridgeGateInvokeQueue: Promise<void> = Promise.resolve();
const unacknowledgedAppleAppBridgeOffRevisions = new Set<number>();
let appleAppBridgeGateStatus: AppleAppBridgeGateStatus = {
  desiredEnabled: false,
  effectiveEnabled: false,
  requestedRevision: 0,
  acknowledgedRevision: 0,
  pending: false,
  syncError: false,
};
const appleAppBridgeGateListeners = new Set<(
  status: Readonly<AppleAppBridgeGateStatus>,
) => void>();

export async function loadLocalContextPreview(
  trustedRoots: string[],
  personalIndexPath: string,
): Promise<LocalContextPreview> {
  if (!isTauriRuntime()) {
    throw new Error("Local context preview is available only inside the Tauri desktop runtime.");
  }

  return invoke<LocalContextPreview>("load_local_context_preview", {
    trustedRoots,
    personalIndexPath,
  });
}

export async function loadExternalAuthRequirements(): Promise<ExternalAuthRequirement[]> {
  if (!isTauriRuntime()) {
    throw new Error("OAuth requirements are available only inside the Tauri desktop runtime.");
  }

  return invoke<ExternalAuthRequirement[]>("load_external_auth_requirements");
}

/**
 * Synchronizes the user's Apple data read opt-in with a monotonic native gate.
 * Local reads fail closed as soon as this is called and remain blocked until
 * the latest desired revision is acknowledged by the native process.
 */
export async function setAppleAppBridgeEnabled(
  enabled: boolean,
): Promise<AppleAppBridgeGateStatus> {
  ensureTauri("The Apple app bridge is available only inside the Tauri desktop runtime.");
  const revision = nextAppleAppBridgeRevision();
  if (!enabled) {
    unacknowledgedAppleAppBridgeOffRevisions.add(revision);
  }
  appleAppBridgeGateStatus = {
    ...appleAppBridgeGateStatus,
    desiredEnabled: enabled,
    requestedRevision: revision,
    pending: true,
    syncError: false,
  };
  publishAppleAppBridgeGateStatus();

  try {
    const invokeLatestTransition = async () => {
      if (enabled && hasAppleAppBridgeRevocationBefore(revision)) {
        await acknowledgeAppleAppBridgeRevocationsBefore(revision);
      }
      const update = await invokeAppleAppBridgeGateTransition(enabled, revision);
      if (!enabled) {
        requireAcknowledgedAppleAppBridgeRevocation(update, revision);
        clearAcknowledgedAppleAppBridgeRevocationsThrough(update.effectiveRevision);
      }
      applyNativeAppleAppBridgeGateUpdate(update);
      publishAppleAppBridgeGateStatus();
    };
    const nativeUpdate = appleAppBridgeGateInvokeQueue.then(
      invokeLatestTransition,
      invokeLatestTransition,
    );
    appleAppBridgeGateInvokeQueue = nativeUpdate.then(
      () => undefined,
      () => undefined,
    );
    await nativeUpdate;
    return getAppleAppBridgeGateStatus();
  } catch (error) {
    if (
      appleAppBridgeGateStatus.requestedRevision === revision
      || unacknowledgedAppleAppBridgeOffRevisions.size > 0
    ) {
      appleAppBridgeGateStatus = {
        ...appleAppBridgeGateStatus,
        effectiveEnabled: false,
        pending: true,
        syncError: true,
      };
    }
    publishAppleAppBridgeGateStatus();
    throw error;
  }
}

export function getAppleAppBridgeGateStatus(): AppleAppBridgeGateStatus {
  return { ...appleAppBridgeGateStatus };
}

/**
 * Emits every desired, pending, acknowledged, and failed gate transition.
 * Persistence uses this to retry only after the latest native gate state is
 * synchronized; listeners do not grant Apple access.
 */
export function subscribeAppleAppBridgeGateStatus(
  listener: (status: Readonly<AppleAppBridgeGateStatus>) => void,
): () => void {
  appleAppBridgeGateListeners.add(listener);
  return () => appleAppBridgeGateListeners.delete(listener);
}

export function isAppleAppBridgeGateSynchronized(
  enabled: boolean,
  status: Readonly<AppleAppBridgeGateStatus> = appleAppBridgeGateStatus,
): boolean {
  return (
    !status.pending
    && !status.syncError
    && status.desiredEnabled === enabled
    && status.effectiveEnabled === enabled
    && status.acknowledgedRevision >= status.requestedRevision
  );
}

export function isAppleAppBridgeReadAcknowledged(): boolean {
  const status = appleAppBridgeGateStatus;
  return (
    status.desiredEnabled &&
    status.effectiveEnabled &&
    !status.pending &&
    !status.syncError &&
    status.acknowledgedRevision >= status.requestedRevision
  );
}

export function assertAppleAppBridgeReadAcknowledged(): void {
  if (!isAppleAppBridgeReadAcknowledged()) {
    throw new Error(APPLE_APP_BRIDGE_DISABLED);
  }
}

export async function loadCalendarEvents(query: CalendarQuery = {}): Promise<AppleCalendarEvent[]> {
  if (!isTauriRuntime()) {
    throw new Error("Apple Calendar context is available only inside the Tauri desktop runtime.");
  }

  assertAppleAppBridgeReadAcknowledged();
  return invoke<AppleCalendarEvent[]>("load_calendar_events", { query });
}

export async function createCalendarEvent(request: CreateCalendarEventRequest): Promise<AppleCommandResult> {
  ensureTauri("Apple Calendar writes are available only inside the Tauri desktop runtime.");
  return invoke<AppleCommandResult>("create_calendar_event", { request });
}

export async function loadMailMessages(query: MailQuery = {}): Promise<AppleMailMessage[]> {
  if (!isTauriRuntime()) {
    throw new Error("Apple Mail context is available only inside the Tauri desktop runtime.");
  }

  assertAppleAppBridgeReadAcknowledged();
  return invoke<AppleMailMessage[]>("load_mail_messages", { query });
}

export async function readMailMessage(id: string): Promise<AppleMailMessageDetail> {
  ensureTauri("Apple Mail full-message reads are available only inside the Tauri desktop runtime.");
  assertAppleAppBridgeReadAcknowledged();
  return invoke<AppleMailMessageDetail>("read_mail_message", { id });
}

export async function scanMailPage(request: MailScanRequestV1 = {}): Promise<MailScanPageV1> {
  ensureTauri("Apple Mail scanning is available only inside the Tauri desktop runtime.");
  assertAppleAppBridgeReadAcknowledged();
  return invoke<MailScanPageV1>("scan_mail_page", { request });
}

export async function fetchMailBodies(
  request: MailBodyFetchRequestV1,
): Promise<MailBodyFetchResponseV1> {
  ensureTauri("Apple Mail body reads are available only inside the Tauri desktop runtime.");
  assertAppleAppBridgeReadAcknowledged();
  return invoke<MailBodyFetchResponseV1>("fetch_mail_bodies", { request });
}

/** Opens a pre-filled draft in Apple Mail (never sends). Approval-gated upstream. */
export async function openMailCompose(request: MailComposeRequest): Promise<AppleCommandResult> {
  ensureTauri("Opening a Mail draft is available only inside the Tauri desktop runtime.");
  return invoke<AppleCommandResult>("open_mail_compose", { request });
}

export async function loadNotes(query: NotesQuery = {}): Promise<AppleNotePreview[]> {
  if (!isTauriRuntime()) {
    throw new Error("Apple Notes context is available only inside the Tauri desktop runtime.");
  }

  assertAppleAppBridgeReadAcknowledged();
  return invoke<AppleNotePreview[]>("load_notes", { query });
}

export async function readNote(id: string): Promise<AppleNoteDetail> {
  ensureTauri("Apple Notes full-note reads are available only inside the Tauri desktop runtime.");
  assertAppleAppBridgeReadAcknowledged();
  return invoke<AppleNoteDetail>("read_note", { id });
}

export async function createNote(request: CreateNoteRequest): Promise<AppleCommandResult> {
  ensureTauri("Apple Notes writes are available only inside the Tauri desktop runtime.");
  return invoke<AppleCommandResult>("create_note", { request });
}

export async function loadReminders(query: ReminderQuery = {}): Promise<AppleReminder[]> {
  ensureTauri("Apple Reminders context is available only inside the Tauri desktop runtime.");
  assertAppleAppBridgeReadAcknowledged();
  return invoke<AppleReminder[]>("load_reminders", { query });
}

export async function createReminder(request: CreateReminderRequest): Promise<AppleCommandResult> {
  ensureTauri("Apple Reminders writes are available only inside the Tauri desktop runtime.");
  return invoke<AppleCommandResult>("create_reminder", { request });
}

export async function updateReminder(request: UpdateReminderRequest): Promise<AppleCommandResult> {
  ensureTauri("Apple Reminders updates are available only inside the Tauri desktop runtime.");
  return invoke<AppleCommandResult>("update_reminder", { request });
}

export async function searchContacts(query: ContactQuery): Promise<AppleContact[]> {
  ensureTauri("Apple Contacts search is available only inside the Tauri desktop runtime.");
  assertAppleAppBridgeReadAcknowledged();
  return invoke<AppleContact[]>("search_contacts", { query });
}

export async function loadCapabilityDiagnostics(): Promise<CapabilityDiagnostic[]> {
  ensureTauri("Capability diagnostics are available only inside the Tauri desktop runtime.");
  return invoke<CapabilityDiagnostic[]>("load_capability_diagnostics");
}

export async function searchLocalFiles(query: FileSearchQuery): Promise<WorkFileRecord[]> {
  ensureTauri("Local file search is available only inside the Tauri desktop runtime.");
  return invoke<WorkFileRecord[]>("search_local_files", { query });
}

export async function readLocalFile(query: FileReadQuery): Promise<FileReadResult> {
  ensureTauri("Local file reads are available only inside the Tauri desktop runtime.");
  return invoke<FileReadResult>("read_local_file", { query });
}

export async function loadAppleContextBundle(): Promise<AppleContextBundle> {
  if (!isTauriRuntime()) {
    throw new Error("Apple app context is available only inside the Tauri desktop runtime.");
  }

  assertAppleAppBridgeReadAcknowledged();
  return invoke<AppleContextBundle>("load_apple_context_bundle");
}

export async function loadNativePermissionDebug(): Promise<NativePermissionDebug> {
  ensureTauri("Native permission diagnostics are available only inside the Tauri desktop runtime.");
  return invoke<NativePermissionDebug>("load_native_permission_debug");
}

export async function loadApplePermissionSnapshot(): Promise<ApplePermissionSnapshot> {
  ensureTauri("Apple permission status is available only inside the Tauri desktop runtime.");
  return invoke<ApplePermissionSnapshot>("load_apple_permission_snapshot");
}

export async function requestApplePermission(
  permission: RequestableApplePermission,
): Promise<void> {
  ensureTauri("Apple permission requests are available only inside the Tauri desktop runtime.");
  return invoke<void>("request_apple_permission", { permission });
}

export async function openMacosPrivacySettings(target: MacosPrivacyTarget): Promise<void> {
  ensureTauri("Apple privacy settings are available only inside the Tauri desktop runtime.");
  return invoke<void>("open_macos_privacy_settings", { target });
}

function ensureTauri(message: string) {
  if (!isTauriRuntime()) {
    throw new Error(message);
  }
}

function nextAppleAppBridgeRevision(): number {
  revisionCounter = Math.max(revisionCounter + 1, Math.trunc(Date.now() * 1_000));
  return revisionCounter;
}

/** Test-only reset for deterministic deferred-invocation coverage. */
export function __resetAppleAppBridgeGateForTests(): void {
  revisionCounter = 0;
  appleAppBridgeGateInvokeQueue = Promise.resolve();
  unacknowledgedAppleAppBridgeOffRevisions.clear();
  appleAppBridgeGateStatus = {
    desiredEnabled: false,
    effectiveEnabled: false,
    requestedRevision: 0,
    acknowledgedRevision: 0,
    pending: false,
    syncError: false,
  };
  appleAppBridgeGateListeners.clear();
}

function hasAppleAppBridgeRevocationBefore(requestedRevision: number): boolean {
  return [...unacknowledgedAppleAppBridgeOffRevisions]
    .some((revision) => revision < requestedRevision);
}

async function acknowledgeAppleAppBridgeRevocationsBefore(
  requestedRevision: number,
): Promise<void> {
  const blockingRevisions = [...unacknowledgedAppleAppBridgeOffRevisions]
    .filter((revision) => revision < requestedRevision)
    .sort((left, right) => left - right);
  for (const revision of blockingRevisions) {
    const update = await invokeAppleAppBridgeGateTransition(false, revision);
    requireAcknowledgedAppleAppBridgeRevocation(update, revision);
    clearAcknowledgedAppleAppBridgeRevocationsThrough(update.effectiveRevision);
    applyNativeAppleAppBridgeGateUpdate(update);
    publishAppleAppBridgeGateStatus();
  }
}

function invokeAppleAppBridgeGateTransition(
  enabled: boolean,
  revision: number,
): Promise<NativeAppleAppBridgeGateUpdate> {
  return invoke<NativeAppleAppBridgeGateUpdate>(
    "set_apple_app_bridge_enabled",
    { enabled, revision },
  );
}

function requireAcknowledgedAppleAppBridgeRevocation(
  update: NativeAppleAppBridgeGateUpdate,
  revision: number,
): void {
  if (
    update.requestedRevision !== revision
    || update.effectiveRevision < revision
    || update.enabled
    || (!update.accepted && update.effectiveRevision === revision)
  ) {
    throw new Error("The native Apple app bridge did not acknowledge the pending revocation.");
  }
}

function clearAcknowledgedAppleAppBridgeRevocationsThrough(
  effectiveRevision: number,
): void {
  for (const pendingRevision of unacknowledgedAppleAppBridgeOffRevisions) {
    if (pendingRevision <= effectiveRevision) {
      unacknowledgedAppleAppBridgeOffRevisions.delete(pendingRevision);
    }
  }
}

function applyNativeAppleAppBridgeGateUpdate(
  update: NativeAppleAppBridgeGateUpdate,
): void {
  if (update.effectiveRevision < appleAppBridgeGateStatus.acknowledgedRevision) {
    return;
  }
  appleAppBridgeGateStatus = {
    ...appleAppBridgeGateStatus,
    effectiveEnabled: update.enabled,
    acknowledgedRevision: update.effectiveRevision,
    pending:
      unacknowledgedAppleAppBridgeOffRevisions.size > 0
      || update.effectiveRevision < appleAppBridgeGateStatus.requestedRevision
      || update.enabled !== appleAppBridgeGateStatus.desiredEnabled,
    syncError: unacknowledgedAppleAppBridgeOffRevisions.size > 0
      ? appleAppBridgeGateStatus.syncError
      : false,
  };
}

function publishAppleAppBridgeGateStatus(): void {
  const status = Object.freeze(getAppleAppBridgeGateStatus());
  for (const listener of appleAppBridgeGateListeners) {
    try {
      listener(status);
    } catch {
      // Gate observers cannot alter the native acknowledgement path.
    }
  }
}
