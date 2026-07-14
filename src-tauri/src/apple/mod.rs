pub mod applescript;
pub mod calendar;
pub mod contacts;
pub mod mail;
pub mod models;
pub mod notes;
pub mod permissions;
pub mod reminders;

use contacts::search_contacts as search_contacts_impl;
use calendar::load_calendar_events as load_calendar_events_impl;
use calendar::create_calendar_event as create_calendar_event_impl;
use mail::load_mail_messages as load_mail_messages_impl;
use mail::open_mail_compose as open_mail_compose_impl;
use mail::read_mail_message as read_mail_message_impl;
use mail::scan_mail_page as scan_mail_page_impl;
use mail::fetch_mail_bodies as fetch_mail_bodies_impl;
use models::{
    AppleContextBundle, AppleContextWarning, AppleContextWarningSource, CalendarQuery, ContactQuery,
    CreateCalendarEventRequest, CreateNoteRequest, CreateReminderRequest, MailComposeRequest,
    MailBodyFetchRequestV1, MailQuery, MailScanRequestV1, NotesQuery, ReminderQuery,
    UpdateReminderRequest,
};
use notes::load_notes as load_notes_impl;
use notes::{create_note as create_note_impl, read_note as read_note_impl};
use permissions::capability_diagnostics as capability_diagnostics_impl;
use reminders::{create_reminder as create_reminder_impl, load_reminders as load_reminders_impl, update_reminder as update_reminder_impl};
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub use models::{
    AppleCalendarEvent, AppleCommandResult, AppleContact, AppleMailMessage, AppleMailMessageDetail,
    AppleNoteDetail, AppleNotePreview, AppleReminder, CapabilityDiagnostic,
    MailBodyFetchResponseV1, MailScanPageV1,
};

const APPLE_APP_BRIDGE_DISABLED: &str =
    "Apple app bridge is disabled. Enable it in Settings before reading Apple app data.";

/// Process-local authorization state for renderer-initiated Apple data reads.
///
/// This intentionally starts disabled on every app launch. The renderer must
/// synchronize the user's persisted opt-in before any read command can reach a
/// provider. Write commands keep their existing, separate approval boundary.
#[derive(Clone, Debug, Default)]
pub struct AppleAppBridgeGate {
    state: Arc<Mutex<AppleAppBridgeGateState>>,
}

#[derive(Clone, Copy, Debug, Default)]
struct AppleAppBridgeGateState {
    enabled: bool,
    revision: u64,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppleAppBridgeGateUpdate {
    pub requested_revision: u64,
    pub effective_revision: u64,
    pub enabled: bool,
    pub accepted: bool,
}

/// A generation-bound authorization captured immediately before an Apple read.
///
/// The lease remains useful after the provider returns: downstream work can
/// reject Apple-derived data if the user toggled access off and back on while
/// that work was queued.
#[derive(Clone, Debug)]
pub(crate) struct AppleAppBridgeReadLease {
    gate: AppleAppBridgeGate,
    revision: u64,
}

impl AppleAppBridgeGate {
    pub(crate) fn is_enabled(&self) -> bool {
        self.lock_state().enabled
    }

    pub(crate) fn set_enabled(
        &self,
        enabled: bool,
        requested_revision: u64,
    ) -> AppleAppBridgeGateUpdate {
        let mut state = self.lock_state();
        let accepted = requested_revision > state.revision
            || (requested_revision == state.revision && enabled == state.enabled);
        if requested_revision > state.revision {
            state.enabled = enabled;
            state.revision = requested_revision;
        }
        AppleAppBridgeGateUpdate {
            requested_revision,
            effective_revision: state.revision,
            enabled: state.enabled,
            accepted,
        }
    }

    pub(crate) fn ensure_read_enabled(&self) -> Result<(), String> {
        if self.is_enabled() {
            Ok(())
        } else {
            Err(APPLE_APP_BRIDGE_DISABLED.to_string())
        }
    }

    pub(crate) fn with_read<T, E>(
        &self,
        read: impl FnOnce() -> Result<T, E>,
    ) -> Result<Result<T, E>, String> {
        self.with_read_lease(read).map(|(result, _lease)| result)
    }

    pub(crate) fn with_read_lease<T, E>(
        &self,
        read: impl FnOnce() -> Result<T, E>,
    ) -> Result<(Result<T, E>, AppleAppBridgeReadLease), String> {
        let lease = self.read_lease()?;
        let result = read();
        lease.ensure_current()?;
        Ok((result, lease))
    }

    fn read_lease(&self) -> Result<AppleAppBridgeReadLease, String> {
        let state = self.lock_state();
        if !state.enabled {
            return Err(APPLE_APP_BRIDGE_DISABLED.to_string());
        }
        Ok(AppleAppBridgeReadLease {
            gate: self.clone(),
            revision: state.revision,
        })
    }

    fn lock_state(&self) -> std::sync::MutexGuard<'_, AppleAppBridgeGateState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl AppleAppBridgeReadLease {
    pub(crate) fn ensure_current(&self) -> Result<(), String> {
        let state = self.gate.lock_state();
        if state.enabled && state.revision == self.revision {
            Ok(())
        } else {
            Err(APPLE_APP_BRIDGE_DISABLED.to_string())
        }
    }
}

#[tauri::command]
pub fn set_apple_app_bridge_enabled(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    enabled: bool,
    revision: u64,
) -> AppleAppBridgeGateUpdate {
    gate.set_enabled(enabled, revision)
}

#[tauri::command]
pub async fn load_calendar_events(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    query: CalendarQuery,
) -> Result<Vec<AppleCalendarEvent>, String> {
    with_apple_app_bridge_read(gate.inner(), || load_calendar_events_impl(query))
}

// Write commands run on blocking threads: the in-process EventKit bridge can
// block up to 60 s on a first-run macOS permission prompt, and AppleScript
// waits on osascript. Keeping them off the IPC handler keeps the app responsive.
#[tauri::command]
pub async fn create_calendar_event(request: CreateCalendarEventRequest) -> Result<AppleCommandResult, String> {
    tauri::async_runtime::spawn_blocking(move || create_calendar_event_impl(request))
        .await
        .map_err(|error| format!("Calendar create task failed to join: {error}"))?
}

#[tauri::command]
pub async fn load_mail_messages(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    query: MailQuery,
) -> Result<Vec<AppleMailMessage>, String> {
    with_apple_app_bridge_read(gate.inner(), || load_mail_messages_impl(query))
}

#[tauri::command]
pub async fn read_mail_message(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    id: String,
) -> Result<AppleMailMessageDetail, String> {
    with_apple_app_bridge_read(gate.inner(), || read_mail_message_impl(id))
}

#[tauri::command]
pub async fn scan_mail_page(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    request: MailScanRequestV1,
) -> Result<MailScanPageV1, String> {
    with_apple_app_bridge_read(gate.inner(), || scan_mail_page_impl(request))
}

#[tauri::command]
pub async fn fetch_mail_bodies(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    request: MailBodyFetchRequestV1,
) -> Result<MailBodyFetchResponseV1, String> {
    with_apple_app_bridge_read(gate.inner(), || fetch_mail_bodies_impl(request))
}

#[tauri::command]
pub async fn open_mail_compose(request: MailComposeRequest) -> Result<AppleCommandResult, String> {
    tauri::async_runtime::spawn_blocking(move || open_mail_compose_impl(request))
        .await
        .map_err(|error| format!("Mail compose task failed to join: {error}"))?
}

#[tauri::command]
pub async fn load_notes(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    query: NotesQuery,
) -> Result<Vec<AppleNotePreview>, String> {
    with_apple_app_bridge_read(gate.inner(), || load_notes_impl(query))
}

#[tauri::command]
pub async fn read_note(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    id: String,
) -> Result<AppleNoteDetail, String> {
    with_apple_app_bridge_read(gate.inner(), || read_note_impl(id))
}

#[tauri::command]
pub async fn create_note(request: CreateNoteRequest) -> Result<AppleCommandResult, String> {
    tauri::async_runtime::spawn_blocking(move || create_note_impl(request))
        .await
        .map_err(|error| format!("Note create task failed to join: {error}"))?
}

#[tauri::command]
pub async fn load_reminders(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    query: ReminderQuery,
) -> Result<Vec<AppleReminder>, String> {
    with_apple_app_bridge_read(gate.inner(), || load_reminders_impl(query))
}

#[tauri::command]
pub async fn create_reminder(request: CreateReminderRequest) -> Result<AppleCommandResult, String> {
    tauri::async_runtime::spawn_blocking(move || create_reminder_impl(request))
        .await
        .map_err(|error| format!("Reminder create task failed to join: {error}"))?
}

#[tauri::command]
pub async fn update_reminder(request: UpdateReminderRequest) -> Result<AppleCommandResult, String> {
    tauri::async_runtime::spawn_blocking(move || update_reminder_impl(request))
        .await
        .map_err(|error| format!("Reminder update task failed to join: {error}"))?
}

#[tauri::command]
pub async fn search_contacts(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    query: ContactQuery,
) -> Result<Vec<AppleContact>, String> {
    with_apple_app_bridge_read(gate.inner(), || search_contacts_impl(query))
}

#[tauri::command]
pub async fn load_capability_diagnostics() -> Result<Vec<CapabilityDiagnostic>, String> {
    Ok(capability_diagnostics_impl())
}

#[tauri::command]
pub async fn load_apple_context_bundle(
    gate: tauri::State<'_, AppleAppBridgeGate>,
) -> Result<AppleContextBundle, String> {
    with_apple_app_bridge_read(gate.inner(), load_apple_context_bundle_impl)
}

fn load_apple_context_bundle_impl() -> Result<AppleContextBundle, String> {
    let mut warnings = Vec::new();

    let calendar_events = match load_calendar_events_impl(CalendarQuery::default()) {
        Ok(events) => events,
        Err(error) => {
            warnings.push(warning(AppleContextWarningSource::Calendar, error));
            Vec::new()
        }
    };

    let mail_messages = match load_mail_messages_impl(MailQuery::default()) {
        Ok(messages) => messages,
        Err(error) => {
            warnings.push(warning(AppleContextWarningSource::Mail, error));
            Vec::new()
        }
    };

    let notes = match load_notes_impl(NotesQuery::default()) {
        Ok(notes) => notes,
        Err(error) => {
            warnings.push(warning(AppleContextWarningSource::Notes, error));
            Vec::new()
        }
    };

    let reminders = match load_reminders_impl(ReminderQuery::default()) {
        Ok(reminders) => reminders,
        Err(error) => {
            warnings.push(warning(AppleContextWarningSource::Reminders, error));
            Vec::new()
        }
    };

    Ok(AppleContextBundle {
        calendar_events,
        mail_messages,
        notes,
        reminders,
        warnings,
        loaded_at: epoch_ms(),
    })
}

fn with_apple_app_bridge_read<T>(
    gate: &AppleAppBridgeGate,
    read: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    gate.with_read(read)?
}

fn warning(source: AppleContextWarningSource, message: String) -> AppleContextWarning {
    AppleContextWarning { source, message }
}

fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn apple_app_bridge_gate_is_default_off_and_rejects_before_provider_call() {
        let gate = AppleAppBridgeGate::default();
        let provider_calls = AtomicUsize::new(0);

        let result = with_apple_app_bridge_read(&gate, || {
            provider_calls.fetch_add(1, Ordering::Relaxed);
            Ok(())
        });

        assert_eq!(result, Err(APPLE_APP_BRIDGE_DISABLED.to_string()));
        assert_eq!(provider_calls.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn apple_app_bridge_gate_requires_explicit_enable_and_can_be_revoked() {
        let gate = AppleAppBridgeGate::default();
        let shared_gate = gate.clone();
        let provider_calls = AtomicUsize::new(0);

        gate.set_enabled(true, 1);
        let enabled_result = with_apple_app_bridge_read(&shared_gate, || {
            provider_calls.fetch_add(1, Ordering::Relaxed);
            Ok("provider result")
        });

        assert_eq!(enabled_result, Ok("provider result"));
        assert_eq!(provider_calls.load(Ordering::Relaxed), 1);

        gate.set_enabled(false, 2);
        let disabled_result = with_apple_app_bridge_read(&shared_gate, || {
            provider_calls.fetch_add(1, Ordering::Relaxed);
            Ok("should not run")
        });

        assert_eq!(disabled_result, Err(APPLE_APP_BRIDGE_DISABLED.to_string()));
        assert_eq!(provider_calls.load(Ordering::Relaxed), 1);
    }

    #[test]
    fn apple_app_bridge_gate_discards_a_result_if_access_is_revoked_during_read() {
        let gate = AppleAppBridgeGate::default();
        gate.set_enabled(true, 1);
        let gate_during_read = gate.clone();

        let result = with_apple_app_bridge_read(&gate, || {
            gate_during_read.set_enabled(false, 2);
            Ok("private provider result")
        });

        assert_eq!(result, Err(APPLE_APP_BRIDGE_DISABLED.to_string()));
    }

    #[test]
    fn apple_app_bridge_gate_ignores_out_of_order_updates() {
        let gate = AppleAppBridgeGate::default();

        let enabled = gate.set_enabled(true, 20);
        let stale_off = gate.set_enabled(false, 19);

        assert!(enabled.accepted);
        assert!(!stale_off.accepted);
        assert_eq!(stale_off.effective_revision, 20);
        assert!(stale_off.enabled);
        assert!(gate.is_enabled());
    }

    #[test]
    fn apple_app_bridge_gate_invalidates_a_read_across_off_on_generation_change() {
        let gate = AppleAppBridgeGate::default();
        gate.set_enabled(true, 1);
        let gate_during_read = gate.clone();

        let result = gate.with_read(|| {
            gate_during_read.set_enabled(false, 2);
            gate_during_read.set_enabled(true, 3);
            Ok::<_, String>("stale private provider result")
        });

        assert_eq!(result, Err(APPLE_APP_BRIDGE_DISABLED.to_string()));
        assert!(gate.is_enabled());
    }
}
