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
use crate::context_capsules::ContextCapsuleService;
use serde::Serialize;
use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub use models::{
    AppleCalendarEvent, AppleCommandResult, AppleContact, AppleMailMessage, AppleMailMessageDetail,
    AppleNoteDetail, AppleNotePreview, AppleReminder, CapabilityDiagnostic,
    MailBodyFetchResponseV1, MailScanPageV1,
};

const APPLE_APP_BRIDGE_DISABLED: &str =
    "Apple app bridge is disabled. Enable it in Settings before reading Apple app data.";
const MAX_TRACKED_OFF_REVISIONS: usize = 4_096;

/// Process-local authorization state for renderer-initiated Apple data reads.
///
/// This intentionally starts disabled on every app launch. The renderer must
/// synchronize the user's persisted opt-in before any read command can reach a
/// provider. Write commands keep their existing, separate approval boundary.
#[derive(Clone, Debug, Default)]
pub struct AppleAppBridgeGate {
    state: Arc<Mutex<AppleAppBridgeGateState>>,
}

#[derive(Clone, Debug, Default)]
struct AppleAppBridgeGateState {
    enabled: bool,
    revision: u64,
    consent_epoch: u64,
    durable_enabled: bool,
    pending_authority: Option<PendingAppleConsentAuthority>,
    seen_off_revisions: BTreeSet<u64>,
    authority_blocked: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct PendingAppleConsentAuthority {
    expected: (u64, bool),
    desired: (u64, bool),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct AppleAppBridgeGateSnapshot {
    pub enabled: bool,
    pub revision: u64,
    pub consent_epoch: u64,
    pub durable_enabled: bool,
    pub settled: bool,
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
    consent_epoch: u64,
}

impl AppleAppBridgeGate {
    pub(crate) fn with_consent_authority(consent_epoch: u64, durable_enabled: bool) -> Self {
        Self {
            state: Arc::new(Mutex::new(AppleAppBridgeGateState {
                enabled: false,
                revision: 0,
                consent_epoch,
                durable_enabled,
                pending_authority: None,
                seen_off_revisions: BTreeSet::new(),
                authority_blocked: apple_consent_epoch_exhausted(consent_epoch),
            })),
        }
    }

    #[cfg(test)]
    pub(crate) fn is_enabled(&self) -> bool {
        self.permission_snapshot().enabled
    }

    /// Returns one atomic authorization generation for permission binding.
    ///
    /// The transport revision orders renderer acknowledgements within a native
    /// process. `consent_epoch` is the durable authorization generation that
    /// survives restart and changes only when OFF is acknowledged.
    pub(crate) fn permission_snapshot(&self) -> AppleAppBridgeGateSnapshot {
        let state = self.lock_state();
        AppleAppBridgeGateSnapshot {
            enabled: state.enabled,
            revision: state.revision,
            consent_epoch: state.consent_epoch,
            durable_enabled: state.durable_enabled,
            settled: state.pending_authority.is_none() && !state.authority_blocked,
        }
    }

    #[cfg(test)]
    pub(crate) fn set_enabled(
        &self,
        enabled: bool,
        requested_revision: u64,
    ) -> AppleAppBridgeGateUpdate {
        self.set_enabled_with_consent_epoch(enabled, requested_revision, |_, _| Ok(()))
            .expect("infallible consent epoch persistence")
    }

    pub(crate) fn set_enabled_with_consent_epoch(
        &self,
        enabled: bool,
        requested_revision: u64,
        mut persist_consent_authority: impl FnMut(
            (u64, bool),
            (u64, bool),
        ) -> Result<(), String>,
    ) -> Result<AppleAppBridgeGateUpdate, String> {
        let mut state = self.lock_state();
        if state.authority_blocked {
            state.enabled = false;
            return Err("Apple consent authority is blocked.".to_string());
        }
        if let Some(pending) = state.pending_authority {
            persist_consent_authority(pending.expected, pending.desired)?;
            state.consent_epoch = pending.desired.0;
            state.durable_enabled = pending.desired.1;
            state.pending_authority = None;
            state.enabled = pending.desired.1;
            if apple_consent_epoch_exhausted(state.consent_epoch) {
                state.authority_blocked = true;
                state.enabled = false;
                return Err("Apple consent epoch is exhausted.".to_string());
            }
        }

        if !enabled {
            if state.seen_off_revisions.contains(&requested_revision) {
                return Ok(AppleAppBridgeGateUpdate {
                    requested_revision,
                    effective_revision: state.revision,
                    enabled: state.enabled,
                    accepted: requested_revision == state.revision && !state.enabled,
                });
            }

            // Every unseen OFF is a revocation intent, even when a newer ON
            // transport update arrived first. Fail closed before any fallible
            // epoch derivation or persistence. A late OFF advances the durable
            // generation while restoring the newer effective ON only after the
            // authority commit succeeds.
            let enabled_before_off = state.enabled;
            state.enabled = false;
            if state.seen_off_revisions.len() >= MAX_TRACKED_OFF_REVISIONS {
                state.authority_blocked = true;
                return Err("Apple consent revision history is exhausted.".to_string());
            }

            if state.durable_enabled {
                let desired_enabled = if requested_revision <= state.revision {
                    enabled_before_off
                } else {
                    false
                };
                let expected = (state.consent_epoch, true);
                let desired_epoch = match next_apple_consent_epoch(state.consent_epoch) {
                    Ok(epoch) => epoch,
                    Err(error) => {
                        state.authority_blocked = true;
                        return Err(error);
                    }
                };
                let desired = (desired_epoch, desired_enabled);
                if requested_revision > state.revision {
                    state.revision = requested_revision;
                }
                state.pending_authority = Some(PendingAppleConsentAuthority {
                    expected,
                    desired,
                });
                state.seen_off_revisions.insert(requested_revision);
                persist_consent_authority(expected, desired)?;
                state.consent_epoch = desired.0;
                state.durable_enabled = desired.1;
                state.pending_authority = None;
                state.enabled = desired.1;
                if apple_consent_epoch_exhausted(state.consent_epoch) {
                    state.authority_blocked = true;
                    state.enabled = false;
                    return Err("Apple consent epoch is exhausted.".to_string());
                }
            } else {
                state.seen_off_revisions.insert(requested_revision);
            }
        }

        let accepted = requested_revision > state.revision
            || (requested_revision == state.revision && enabled == state.enabled);
        if requested_revision > state.revision {
            if enabled != state.durable_enabled {
                let expected = (state.consent_epoch, state.durable_enabled);
                let desired_epoch = if state.durable_enabled && !enabled {
                    match next_apple_consent_epoch(state.consent_epoch) {
                        Ok(epoch) => epoch,
                        Err(error) => {
                            state.enabled = false;
                            state.authority_blocked = true;
                            return Err(error);
                        }
                    }
                } else {
                    state.consent_epoch
                };
                let desired = (desired_epoch, enabled);
                state.enabled = false;
                state.revision = requested_revision;
                state.pending_authority = Some(PendingAppleConsentAuthority {
                    expected,
                    desired,
                });
                persist_consent_authority(expected, desired)?;
                state.consent_epoch = desired.0;
                state.durable_enabled = desired.1;
                state.pending_authority = None;
                if apple_consent_epoch_exhausted(state.consent_epoch) {
                    state.authority_blocked = true;
                    state.enabled = false;
                    return Err("Apple consent epoch is exhausted.".to_string());
                }
            }
            state.enabled = enabled;
            state.revision = requested_revision;
        }
        Ok(AppleAppBridgeGateUpdate {
            requested_revision,
            effective_revision: state.revision,
            enabled: state.enabled,
            accepted,
        })
    }

    pub(crate) fn ensure_read_enabled(&self) -> Result<(), String> {
        let snapshot = self.permission_snapshot();
        if snapshot.enabled && snapshot.settled {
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
        if !state.enabled || state.pending_authority.is_some() || state.authority_blocked {
            return Err(APPLE_APP_BRIDGE_DISABLED.to_string());
        }
        Ok(AppleAppBridgeReadLease {
            gate: self.clone(),
            revision: state.revision,
            consent_epoch: state.consent_epoch,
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
        if state.enabled
            && state.pending_authority.is_none()
            && !state.authority_blocked
            && state.revision == self.revision
            && state.consent_epoch == self.consent_epoch
        {
            Ok(())
        } else {
            Err(APPLE_APP_BRIDGE_DISABLED.to_string())
        }
    }
}

fn next_apple_consent_epoch(current: u64) -> Result<u64, String> {
    current
        .checked_add(1)
        .filter(|next| *next < u64::MAX)
        .ok_or_else(|| "Apple consent epoch is exhausted.".to_string())
}

fn apple_consent_epoch_exhausted(epoch: u64) -> bool {
    epoch >= u64::MAX - 1
}

#[tauri::command]
pub fn set_apple_app_bridge_enabled(
    gate: tauri::State<'_, AppleAppBridgeGate>,
    context_capsules: tauri::State<'_, ContextCapsuleService>,
    enabled: bool,
    revision: u64,
) -> Result<AppleAppBridgeGateUpdate, String> {
    gate.set_enabled_with_consent_epoch(enabled, revision, |expected, desired| {
        context_capsules
            .store_apple_consent_authority(expected, desired)
            .map_err(|_| "Could not persist the Apple consent authority.".to_string())
    })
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
    fn apple_app_bridge_gate_preserves_newer_transport_state_for_out_of_order_updates() {
        let gate = AppleAppBridgeGate::default();

        let enabled = gate.set_enabled(true, 20);
        let stale_off = gate.set_enabled(false, 19);

        assert!(enabled.accepted);
        assert!(!stale_off.accepted);
        assert_eq!(stale_off.effective_revision, 20);
        assert!(stale_off.enabled);
        assert!(gate.is_enabled());
        assert_eq!(gate.permission_snapshot().consent_epoch, 1);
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

    #[test]
    fn permission_snapshot_preserves_the_off_on_generation_change() {
        let gate = AppleAppBridgeGate::default();
        gate.set_enabled(true, 7);
        let before = gate.permission_snapshot();

        gate.set_enabled(false, 8);
        gate.set_enabled(true, 9);
        let after = gate.permission_snapshot();

        assert_eq!(
            before,
            AppleAppBridgeGateSnapshot {
                enabled: true,
                revision: 7,
                consent_epoch: 0,
                durable_enabled: true,
                settled: true,
            },
        );
        assert_eq!(
            after,
            AppleAppBridgeGateSnapshot {
                enabled: true,
                revision: 9,
                consent_epoch: 1,
                durable_enabled: true,
                settled: true,
            },
        );
        assert_ne!(before, after);
    }

    #[test]
    fn duplicate_and_out_of_order_off_updates_advance_consent_once() {
        let gate = AppleAppBridgeGate::default();
        let persisted = Mutex::new(Vec::new());
        gate.set_enabled_with_consent_epoch(true, 10, |expected, desired| {
            persisted.lock().unwrap().push((expected, desired));
            Ok(())
        })
        .unwrap();
        gate.set_enabled_with_consent_epoch(false, 11, |expected, desired| {
            persisted.lock().unwrap().push((expected, desired));
            Ok(())
        })
        .unwrap();
        gate.set_enabled_with_consent_epoch(false, 12, |expected, desired| {
            persisted.lock().unwrap().push((expected, desired));
            Ok(())
        })
        .unwrap();
        gate.set_enabled_with_consent_epoch(false, 9, |expected, desired| {
            persisted.lock().unwrap().push((expected, desired));
            Ok(())
        })
        .unwrap();

        let snapshot = gate.permission_snapshot();
        assert_eq!(snapshot.consent_epoch, 1);
        assert!(!snapshot.enabled);
        assert_eq!(
            persisted
                .lock()
                .unwrap()
                .iter()
                .filter(|(expected, desired)| expected.1 && !desired.1)
                .count(),
            1,
        );
    }

    #[test]
    fn late_off_advances_epoch_without_overwriting_a_newer_on() {
        let gate = AppleAppBridgeGate::default();
        gate.set_enabled(true, 100);
        gate.set_enabled(true, 102);
        let persisted = Mutex::new(Vec::new());

        let late_off = gate
            .set_enabled_with_consent_epoch(false, 101, |expected, desired| {
                persisted.lock().unwrap().push((expected, desired));
                Ok(())
            })
            .unwrap();
        assert!(!late_off.accepted);
        assert!(late_off.enabled);
        assert_eq!(late_off.effective_revision, 102);
        assert_eq!(gate.permission_snapshot().consent_epoch, 1);
        assert_eq!(
            persisted.lock().unwrap().as_slice(),
            &[((0, true), (1, true))],
        );

        gate.set_enabled_with_consent_epoch(false, 101, |_, _| {
            panic!("duplicate late OFF must not advance the epoch twice")
        })
        .unwrap();
        assert_eq!(gate.permission_snapshot().consent_epoch, 1);
    }

    #[test]
    fn late_off_invalidates_an_in_flight_read_even_when_newer_on_remains_effective() {
        let gate = AppleAppBridgeGate::default();
        gate.set_enabled(true, 100);
        gate.set_enabled(true, 102);
        let gate_during_read = gate.clone();

        let result = gate.with_read(|| {
            let late_off = gate_during_read.set_enabled(false, 101);
            assert!(!late_off.accepted);
            assert!(late_off.enabled);
            Ok::<_, String>("stale private provider result")
        });

        assert_eq!(result, Err(APPLE_APP_BRIDGE_DISABLED.to_string()));
        let snapshot = gate.permission_snapshot();
        assert!(snapshot.enabled);
        assert_eq!(snapshot.revision, 102);
        assert_eq!(snapshot.consent_epoch, 1);
    }

    #[test]
    fn failed_late_off_is_repaired_by_the_next_serialized_on() {
        let gate = AppleAppBridgeGate::default();
        gate.set_enabled(true, 100);
        gate.set_enabled(true, 102);

        let failed = gate.set_enabled_with_consent_epoch(false, 101, |_, _| {
            Err("synthetic persistence failure".to_string())
        });
        assert!(failed.is_err());
        let unsettled = gate.permission_snapshot();
        assert!(!unsettled.enabled);
        assert!(!unsettled.settled);
        assert_eq!(unsettled.revision, 102);
        assert_eq!(unsettled.consent_epoch, 0);

        let repaired = Mutex::new(Vec::new());
        let update = gate
            .set_enabled_with_consent_epoch(true, 103, |expected, desired| {
                repaired.lock().unwrap().push((expected, desired));
                Ok(())
            })
            .unwrap();
        assert!(update.accepted);
        assert!(update.enabled);
        let settled = gate.permission_snapshot();
        assert!(settled.enabled);
        assert!(settled.settled);
        assert_eq!(settled.revision, 103);
        assert_eq!(settled.consent_epoch, 1);
        assert_eq!(
            repaired.lock().unwrap().as_slice(),
            &[((0, true), (1, true))],
        );
    }

    #[test]
    fn exhausted_epoch_and_revision_history_fail_closed() {
        let exhausted_epoch =
            AppleAppBridgeGate::with_consent_authority(u64::MAX - 1, true);
        let epoch_result = exhausted_epoch.set_enabled_with_consent_epoch(true, 1, |_, _| {
            panic!("an exhausted authority must not be persisted")
        });
        assert!(epoch_result.is_err());
        let epoch_snapshot = exhausted_epoch.permission_snapshot();
        assert!(!epoch_snapshot.enabled);
        assert!(!epoch_snapshot.settled);

        let exhausted_history = AppleAppBridgeGate::default();
        exhausted_history.set_enabled(true, 1);
        {
            let mut state = exhausted_history.lock_state();
            state.seen_off_revisions.extend(0..MAX_TRACKED_OFF_REVISIONS as u64);
        }
        let history_result = exhausted_history.set_enabled_with_consent_epoch(
            false,
            MAX_TRACKED_OFF_REVISIONS as u64,
            |_, _| panic!("an exhausted revision history must not be persisted"),
        );
        assert!(history_result.is_err());
        let history_snapshot = exhausted_history.permission_snapshot();
        assert!(!history_snapshot.enabled);
        assert!(!history_snapshot.settled);
        assert!(exhausted_history.ensure_read_enabled().is_err());
    }

    #[test]
    fn failed_epoch_persistence_keeps_gate_off_until_repaired() {
        let gate = AppleAppBridgeGate::default();
        gate.set_enabled(true, 1);

        let failed = gate.set_enabled_with_consent_epoch(false, 2, |_, _| {
            Err("synthetic persistence failure".to_string())
        });
        assert!(failed.is_err());
        let unsettled = gate.permission_snapshot();
        assert!(!unsettled.enabled);
        assert!(!unsettled.settled);
        assert!(gate.ensure_read_enabled().is_err());

        let reenable_while_unrepaired = gate.set_enabled_with_consent_epoch(true, 3, |_, _| {
            Err("synthetic persistence failure".to_string())
        });
        assert!(reenable_while_unrepaired.is_err());
        assert!(!gate.permission_snapshot().enabled);

        let repaired = Mutex::new(Vec::new());
        let result = gate
            .set_enabled_with_consent_epoch(true, 4, |expected, desired| {
                repaired.lock().unwrap().push((expected, desired));
                Ok(())
            })
            .unwrap();
        assert!(result.enabled);
        let settled = gate.permission_snapshot();
        assert!(settled.enabled);
        assert!(settled.settled);
        assert_eq!(settled.consent_epoch, 1);
        assert_eq!(repaired.lock().unwrap().len(), 2);
    }
}
