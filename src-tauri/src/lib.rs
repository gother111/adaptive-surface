pub mod control_plane;
pub mod contextd;
mod apple;
mod apple_permissions;
mod context_capsules;
mod desktop_control;
mod local_files;
mod ollama;
mod providers;
mod speech;

use apple::{
    create_calendar_event, create_note, create_reminder, load_apple_context_bundle,
    load_calendar_events, load_capability_diagnostics, load_mail_messages, load_notes,
    fetch_mail_bodies, load_reminders, open_mail_compose, read_mail_message, read_note,
    scan_mail_page, search_contacts,
    set_apple_app_bridge_enabled, update_reminder, AppleAppBridgeGate,
};
use control_plane::{OperationCommand, RuntimeEventsAfterInput, SubmitObjectiveInput};
use contextd::PermissionGrantRequest;
use context_capsules::{
    clear_context_capsules, delete_context_capsule, list_context_capsule_headers,
    load_context_capsule, save_context_capsule, ContextCapsuleService,
};
use ollama::{
    assess_email_batch_local, cancel_surface_generation, classify_mail_topics_local,
    generate_surface_text, load_local_model_status, refine_intent_local,
    synthesize_daily_mail_local,
};
use speech::{
    speech_poll_events, speech_reset_segment, speech_start_dictation, speech_status,
    speech_stop_dictation,
};
use desktop_control::{
    desktop_observe, desktop_open_app, desktop_paste_text, desktop_permission_status,
    desktop_read_selected_text, desktop_replace_selection,
};
use local_files::{FileReadQuery, FileReadResult, FileSearchQuery, WorkFileRecord};
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::SystemTime;

const MAX_SCANNED_ENTRIES: usize = 12_000;
const MAX_RECENT_FILES: usize = 6;
const MAX_TOP_EXTENSIONS: usize = 6;
const MAX_INDEX_PREVIEW_LINES: usize = 8;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalContextExtensionCount {
    extension: String,
    count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalContextRecentFile {
    path: String,
    modified_at_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalContextPreview {
    trusted_roots: Vec<String>,
    personal_index_path: String,
    index_found: bool,
    total_files: usize,
    total_directories: usize,
    scanned_entries: usize,
    top_extensions: Vec<LocalContextExtensionCount>,
    recent_files: Vec<LocalContextRecentFile>,
    index_preview: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExternalAuthRequirement {
    id: String,
    label: String,
    provider: String,
    status: String,
    required_values: Vec<String>,
    redirect_strategy: String,
    notes: Vec<String>,
}

#[tauri::command]
async fn load_local_context_preview(
    trusted_roots: Vec<String>,
    personal_index_path: String,
) -> Result<LocalContextPreview, String> {
    let mut total_files = 0usize;
    let mut total_directories = 0usize;
    let mut scanned_entries = 0usize;
    let mut extension_counts: HashMap<String, usize> = HashMap::new();
    let mut recent_files: Vec<LocalContextRecentFile> = Vec::new();
    let mut stack: Vec<PathBuf> = trusted_roots.iter().map(PathBuf::from).collect();

    while let Some(dir) = stack.pop() {
        if scanned_entries >= MAX_SCANNED_ENTRIES {
            break;
        }

        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };

        for entry in entries.flatten() {
            if scanned_entries >= MAX_SCANNED_ENTRIES {
                break;
            }

            scanned_entries += 1;
            let path = entry.path();
            let Ok(metadata) = entry.metadata() else {
                continue;
            };

            if metadata.is_dir() {
                total_directories += 1;
                stack.push(path);
                continue;
            }

            if !metadata.is_file() {
                continue;
            }

            total_files += 1;

            let extension = path
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| value.to_ascii_lowercase())
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| "(no extension)".to_string());

            *extension_counts.entry(extension).or_insert(0) += 1;

            if let Ok(modified_at) = metadata.modified() {
                recent_files.push(LocalContextRecentFile {
                    path: path.display().to_string(),
                    modified_at_ms: system_time_to_epoch_ms(modified_at),
                });
            }
        }
    }

    recent_files.sort_by(|left, right| right.modified_at_ms.cmp(&left.modified_at_ms));
    recent_files.truncate(MAX_RECENT_FILES);

    let mut top_extensions: Vec<LocalContextExtensionCount> = extension_counts
        .into_iter()
        .map(|(extension, count)| LocalContextExtensionCount { extension, count })
        .collect();
    top_extensions.sort_by(|left, right| {
        right
            .count
            .cmp(&left.count)
            .then_with(|| left.extension.cmp(&right.extension))
    });
    top_extensions.truncate(MAX_TOP_EXTENSIONS);

    let personal_index = PathBuf::from(&personal_index_path);
    let index_found = personal_index.is_file();
    let index_preview = if index_found {
        fs::read_to_string(&personal_index)
            .map(|contents| {
                contents
                    .lines()
                    .map(str::trim)
                    .filter(|line| !line.is_empty())
                    .take(MAX_INDEX_PREVIEW_LINES)
                    .map(ToOwned::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    Ok(LocalContextPreview {
        trusted_roots,
        personal_index_path,
        index_found,
        total_files,
        total_directories,
        scanned_entries,
        top_extensions,
        recent_files,
        index_preview,
    })
}

#[tauri::command]
async fn load_external_auth_requirements() -> Result<Vec<ExternalAuthRequirement>, String> {
    Ok(vec![
        ExternalAuthRequirement {
            id: "github".to_string(),
            label: "GitHub".to_string(),
            provider: "GitHub OAuth".to_string(),
            status: "ready-to-configure".to_string(),
            required_values: vec![
                "OAuth client ID".to_string(),
                "redirect URI".to_string(),
            ],
            redirect_strategy: "Loopback or custom app callback".to_string(),
            notes: vec![
                "GitHub is approved as read-only in this app.".to_string(),
                "The repo still needs a registered OAuth app before browser sign-in can work."
                    .to_string(),
            ],
        },
        ExternalAuthRequirement {
            id: "slack".to_string(),
            label: "Slack".to_string(),
            provider: "Slack OAuth".to_string(),
            status: "ready-to-configure".to_string(),
            required_values: vec![
                "OAuth client ID".to_string(),
                "redirect URI".to_string(),
                "approved workspace install".to_string(),
            ],
            redirect_strategy: "Loopback or custom app callback".to_string(),
            notes: vec![
                "Slack is approved for full write in this app.".to_string(),
                "A workspace app registration is required before sign-in can start.".to_string(),
            ],
        },
        ExternalAuthRequirement {
            id: "email-account".to_string(),
            label: "Gmail".to_string(),
            provider: "Google OAuth".to_string(),
            status: "ready-to-configure".to_string(),
            required_values: vec![
                "Google OAuth client ID".to_string(),
                "redirect URI".to_string(),
            ],
            redirect_strategy: "Installed-app browser flow".to_string(),
            notes: vec![
                "Gmail is approved for full write in this app.".to_string(),
                "The repo still needs a Google OAuth app configuration and token storage path."
                    .to_string(),
            ],
        },
    ])
}

#[tauri::command]
fn load_native_permission_debug(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let calendar_status = providers::eventkit_bridge::eventkit_status_json(false, "EventKitCalendarProvider")
        .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).map_err(|error| {
            providers::provider_status::ProviderError::new(
                "EventKitCalendarProvider",
                providers::provider_status::ProviderErrorKind::Adapter,
                format!("Calendar status JSON was invalid: {error}"),
            )
        }))
        .map_err(|error| error.message())?;
    let reminders_status = providers::eventkit_bridge::eventkit_status_json(true, "EventKitRemindersProvider")
        .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).map_err(|error| {
            providers::provider_status::ProviderError::new(
                "EventKitRemindersProvider",
                providers::provider_status::ProviderErrorKind::Adapter,
                format!("Reminders status JSON was invalid: {error}"),
            )
        }))
        .map_err(|error| error.message())?;
    let contacts_status = providers::contacts_bridge::contacts_status_json("ContactsFrameworkProvider")
        .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).map_err(|error| {
            providers::provider_status::ProviderError::new(
                "ContactsFrameworkProvider",
                providers::provider_status::ProviderErrorKind::Adapter,
                format!("Contacts status JSON was invalid: {error}"),
            )
        }))
        .map_err(|error| error.message())?;
    let mail = providers::mail_provider::mail_metadata_diagnostics();
    let notes = providers::notes_provider::notes_diagnostics();

    Ok(json!({
        "appBundleIdentifier": app.config().identifier,
        "executablePath": std::env::current_exe().ok().map(|path| path.display().to_string()),
        "calendar": calendar_status,
        "reminders": reminders_status,
        "contacts": contacts_status,
        "mail": mail,
        "notes": notes,
        "didOpenExternalApp": false
    }))
}

#[tauri::command]
fn load_apple_permission_snapshot(
    app: tauri::AppHandle,
) -> Result<apple_permissions::ApplePermissionSnapshot, String> {
    apple_permissions::load_snapshot(app.config().identifier.clone())
}

#[tauri::command]
async fn request_apple_permission(
    permission: apple_permissions::RequestableApplePermission,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || apple_permissions::request_permission(permission))
        .await
        .map_err(|_| "The Apple permission request could not complete.".to_string())?
}

#[tauri::command]
fn open_macos_privacy_settings(
    target: apple_permissions::MacosPrivacyTarget,
) -> Result<(), String> {
    apple_permissions::open_privacy_settings(target)
}

fn system_time_to_epoch_ms(value: SystemTime) -> u64 {
    value
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn eventkit_smoke_report() -> String {
    let calendar_status = providers::calendar_provider::status();
    let reminders_status = providers::reminders_provider::status();
    let calendar_result = providers::calendar_provider::list(apple::models::CalendarQuery {
        days_ahead: Some(1),
        limit: Some(5),
    });
    let reminders_result = providers::reminders_provider::list(apple::models::ReminderQuery {
        limit: Some(5),
        include_completed: Some(false),
    });

    json!({
        "calendarStatus": calendar_status,
        "remindersStatus": reminders_status,
        "calendar": match calendar_result {
            Ok(events) => json!({
                "ok": true,
                "count": events.len(),
                "sampleTitles": events.into_iter().take(3).map(|event| event.title).collect::<Vec<_>>()
            }),
            Err(error) => json!({ "ok": false, "error": error.message() }),
        },
        "reminders": match reminders_result {
            Ok(reminders) => json!({
                "ok": true,
                "count": reminders.len(),
                "sampleTitles": reminders.into_iter().take(3).map(|reminder| reminder.title).collect::<Vec<_>>()
            }),
            Err(error) => json!({ "ok": false, "error": error.message() }),
        }
    })
    .to_string()
}

#[tauri::command]
fn search_local_files(query: FileSearchQuery) -> Result<Vec<WorkFileRecord>, String> {
    local_files::search_files(query)
}

#[tauri::command]
fn read_local_file(query: FileReadQuery) -> Result<FileReadResult, String> {
    local_files::read_file(query)
}

#[tauri::command]
fn submit_final_utterance(
    app: tauri::AppHandle,
    state: tauri::State<'_, control_plane::ControlPlaneService>,
    apple_app_bridge_gate: tauri::State<'_, AppleAppBridgeGate>,
    input: SubmitObjectiveInput,
) -> Result<control_plane::SubmitObjectiveResponse, String> {
    if control_plane::is_inbox_triage_utterance(&input.utterance) {
        apple_app_bridge_gate.ensure_read_enabled()?;
    }
    state
        .set_event_publisher(Arc::new(control_plane::TauriEventPublisher::new(app)))
        .map_err(|error| error.message)?;
    state.submit_final_utterance(input).map_err(|error| error.message)
}

#[tauri::command]
fn cancel_operation(
    state: tauri::State<'_, control_plane::ControlPlaneService>,
    command: OperationCommand,
) -> Result<control_plane::ControlPlaneSessionSnapshot, String> {
    state.cancel_operation(command).map_err(|error| error.message)
}

#[tauri::command]
fn approve_operation(
    state: tauri::State<'_, control_plane::ControlPlaneService>,
    command: OperationCommand,
) -> Result<control_plane::ControlPlaneSessionSnapshot, String> {
    state.approve_operation(command).map_err(|error| error.message)
}

#[tauri::command]
fn reject_operation(
    state: tauri::State<'_, control_plane::ControlPlaneService>,
    command: OperationCommand,
) -> Result<control_plane::ControlPlaneSessionSnapshot, String> {
    state.reject_operation(command).map_err(|error| error.message)
}

#[tauri::command]
fn get_session_snapshot(
    state: tauri::State<'_, control_plane::ControlPlaneService>,
    session_id: String,
) -> Result<control_plane::ControlPlaneSessionSnapshot, String> {
    state
        .get_session_snapshot(control_plane::contracts::SessionId::new(session_id))
        .map_err(|error| error.message)
}

#[tauri::command]
fn get_runtime_events_after(
    state: tauri::State<'_, control_plane::ControlPlaneService>,
    input: RuntimeEventsAfterInput,
) -> Result<control_plane::RuntimeEventsAfterResponse, String> {
    state.get_runtime_events_after(input).map_err(|error| error.message)
}

#[tauri::command]
fn list_pending_approvals(
    state: tauri::State<'_, control_plane::ControlPlaneService>,
) -> Result<Vec<control_plane::contracts::ApprovalRequest>, String> {
    state.list_pending_approvals().map_err(|error| error.message)
}

#[tauri::command]
fn list_control_plane_capabilities() -> Vec<control_plane::SemanticCapabilityDescriptor> {
    control_plane::ControlPlaneService::canonical_capabilities()
}

#[tauri::command]
fn context_list_sources(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<Vec<contextd::SourceWithGrantLevel>, String> {
    state.list_sources().map_err(|error| error.message)
}

#[tauri::command]
fn context_get_readiness_map(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<contextd::ReadinessMap, String> {
    state.readiness_map().map_err(|error| error.message)
}

#[tauri::command]
fn context_detect_sources(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<contextd::ReadinessMap, String> {
    state.detect_sources().map_err(|error| error.message)
}

#[tauri::command]
fn context_grant_permission(
    state: tauri::State<'_, contextd::ContextdService>,
    request: PermissionGrantRequest,
) -> Result<contextd::PermissionGrantRecord, String> {
    state.grant_permission(request).map_err(|error| error.message)
}

#[tauri::command]
fn context_list_grants(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<Vec<contextd::PermissionGrantRecord>, String> {
    state.list_grants(source_id).map_err(|error| error.message)
}

#[tauri::command]
fn context_revoke_permission(
    state: tauri::State<'_, contextd::ContextdService>,
    grant_id: String,
) -> Result<contextd::PermissionGrantRecord, String> {
    state.revoke_permission(grant_id).map_err(|error| error.message)
}

#[tauri::command]
fn context_get_browser_bridge_status(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<contextd::browser_bridge::BrowserBridgeStatus, String> {
    contextd::browser_bridge::bridge_status(&*state).map_err(|error| error.message)
}

#[tauri::command]
fn context_rotate_pairing_token(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<String, String> {
    contextd::browser_bridge::rotate_pairing_token(&*state).map_err(|error| error.message)
}

#[tauri::command]
fn context_reveal_pairing_token(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<String, String> {
    contextd::browser_bridge::get_or_create_pairing_token(&*state).map_err(|error| error.message)
}

#[tauri::command]
fn context_sync_calendar(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<String, String> {
    state
        .start_calendar_sync()
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_calendar_sync_status(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<Option<contextd::CalendarSyncRunState>, String> {
    state
        .get_calendar_sync_status()
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_photos_status() -> Result<providers::photos_provider::PhotosAuthorizationSnapshot, String> {
    providers::photos_provider::status_snapshot().map_err(|error| error.message())
}

#[tauri::command]
fn context_request_photos_access() -> Result<providers::photos_provider::PhotosAuthorizationSnapshot, String> {
    providers::photos_provider::request_access_snapshot().map_err(|error| error.message())
}

#[tauri::command]
fn context_sync_photos(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<String, String> {
    state
        .start_photos_sync()
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_photos_sync_status(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<Option<contextd::PhotosSyncRunState>, String> {
    state
        .get_photos_sync_status()
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_rebuild_graph(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<String, String> {
    state
        .start_rebuild_graph()
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_graph_status(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<Option<contextd::GraphBuildRunState>, String> {
    state
        .get_graph_status()
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_register_folder_source(
    state: tauri::State<'_, contextd::ContextdService>,
    path: String,
) -> Result<contextd::FolderSourceRegistration, String> {
    state.register_folder_source(path).map_err(|error| error.message)
}

#[tauri::command]
fn context_index_source(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<String, String> {
    state
        .start_index_source(source_id)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_index_status(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<Option<contextd::IndexRunState>, String> {
    state
        .get_index_status(source_id)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_enrich_source(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
    limit: Option<usize>,
) -> Result<String, String> {
    state
        .start_enrich_source(source_id, limit)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_enrich_status(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<Option<contextd::EnrichRunState>, String> {
    state
        .get_enrich_status(source_id)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_extract_source(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
    budget: Option<usize>,
) -> Result<String, String> {
    state
        .start_extract_source(source_id, budget)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_extract_status(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<Option<contextd::ExtractRunState>, String> {
    state
        .get_extract_status(source_id)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_ocr_status(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<contextd::OcrLayerStatus, String> {
    state.get_ocr_status().map_err(|error| error.message)
}

#[tauri::command]
fn context_set_ocr_provider(
    state: tauri::State<'_, contextd::ContextdService>,
    provider: contextd::OcrProviderSelection,
) -> Result<contextd::OcrLayerStatus, String> {
    state
        .set_ocr_provider(provider)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_ocr_source(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
    budget: Option<usize>,
) -> Result<String, String> {
    state
        .start_ocr_source(source_id, budget)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_ocr_run_status(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<Option<contextd::OcrRunState>, String> {
    state
        .get_ocr_run_status(source_id)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_embed_source(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
    budget: Option<usize>,
) -> Result<String, String> {
    state
        .start_embed_source(source_id, budget)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_embed_status(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<Option<contextd::EmbedRunState>, String> {
    state
        .get_embed_status(source_id)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_semantic_status(
    state: tauri::State<'_, contextd::ContextdService>,
) -> Result<contextd::SemanticLayerStatus, String> {
    state
        .get_semantic_status()
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_set_embedding_model(
    state: tauri::State<'_, contextd::ContextdService>,
    model_id: Option<String>,
) -> Result<contextd::SemanticLayerStatus, String> {
    state
        .set_embedding_model(model_id)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_start_watch(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<contextd::WatchStatus, String> {
    state.start_watch(source_id).map_err(|error| error.message)
}

#[tauri::command]
fn context_stop_watch(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<contextd::WatchStatus, String> {
    state.stop_watch(source_id).map_err(|error| error.message)
}

#[tauri::command]
fn context_get_watch_status(
    state: tauri::State<'_, contextd::ContextdService>,
    source_id: String,
) -> Result<contextd::WatchStatus, String> {
    state
        .get_watch_status(source_id)
        .map_err(|error| error.message)
}

#[tauri::command]
fn context_get_object(
    state: tauri::State<'_, contextd::ContextdService>,
    id: String,
) -> Result<Option<contextd::ContextObject>, String> {
    state.get_object(id).map_err(|error| error.message)
}

#[tauri::command]
fn context_search(
    state: tauri::State<'_, contextd::ContextdService>,
    query: contextd::ContextQuery,
) -> Result<Vec<contextd::RankedResult>, String> {
    state.search(query).map_err(|error| error.message)
}

#[tauri::command]
fn context_retrieve(
    state: tauri::State<'_, contextd::ContextdService>,
    intent: contextd::RetrievalIntent,
) -> Result<contextd::CompiledRetrieval, String> {
    state.retrieve(intent).map_err(|error| error.message)
}

// Deprecated: use context_search with ContextQuery instead.
#[tauri::command]
fn context_search_files(
    state: tauri::State<'_, contextd::ContextdService>,
    query: String,
    limit: usize,
) -> Result<Vec<contextd::ContextObject>, String> {
    state.search_files(query, limit).map_err(|error| error.message)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context_capsule_service = ContextCapsuleService::new_app(control_plane::default_sqlite_path())
        .expect("context-capsule SQLite repository should initialize");
    let (apple_consent_epoch, apple_consent_enabled) = context_capsule_service
        .load_apple_consent_authority()
        .expect("Apple consent authority should initialize");
    let apple_app_bridge_gate = AppleAppBridgeGate::with_consent_authority(
        apple_consent_epoch,
        apple_consent_enabled,
    );
    let control_plane_service =
        control_plane::ControlPlaneService::new_app(apple_app_bridge_gate.clone())
            .expect("control-plane SQLite repository should initialize");
    let contextd_service = contextd::ContextdService::new_app()
        .expect("contextd SQLite index should initialize");

    tauri::Builder::default()
        .manage(control_plane_service)
        .manage(context_capsule_service)
        .manage(contextd_service)
        .manage(apple_app_bridge_gate)
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            load_local_context_preview,
            save_context_capsule,
            list_context_capsule_headers,
            load_context_capsule,
            delete_context_capsule,
            clear_context_capsules,
            set_apple_app_bridge_enabled,
            load_calendar_events,
            create_calendar_event,
            load_mail_messages,
            read_mail_message,
            scan_mail_page,
            fetch_mail_bodies,
            load_notes,
            read_note,
            create_note,
            load_reminders,
            create_reminder,
            update_reminder,
            search_contacts,
            load_capability_diagnostics,
            search_local_files,
            read_local_file,
            load_apple_context_bundle,
            load_external_auth_requirements,
            load_native_permission_debug,
            load_apple_permission_snapshot,
            request_apple_permission,
            open_macos_privacy_settings,
            load_local_model_status,
            assess_email_batch_local,
            classify_mail_topics_local,
            synthesize_daily_mail_local,
            refine_intent_local,
            generate_surface_text,
            cancel_surface_generation,
            speech_status,
            speech_start_dictation,
            speech_stop_dictation,
            speech_reset_segment,
            speech_poll_events,
            open_mail_compose,
            desktop_permission_status,
            desktop_observe,
            desktop_read_selected_text,
            desktop_paste_text,
            desktop_replace_selection,
            desktop_open_app,
            submit_final_utterance,
            cancel_operation,
            approve_operation,
            reject_operation,
            get_session_snapshot,
            get_runtime_events_after,
            list_pending_approvals,
            list_control_plane_capabilities,
            context_list_sources,
            context_get_readiness_map,
            context_detect_sources,
            context_grant_permission,
            context_list_grants,
            context_revoke_permission,
            context_get_browser_bridge_status,
            context_rotate_pairing_token,
            context_reveal_pairing_token,
            context_sync_calendar,
            context_get_calendar_sync_status,
            context_get_photos_status,
            context_request_photos_access,
            context_sync_photos,
            context_get_photos_sync_status,
            context_rebuild_graph,
            context_get_graph_status,
            context_register_folder_source,
            context_index_source,
            context_get_index_status,
            context_enrich_source,
            context_get_enrich_status,
            context_extract_source,
            context_get_extract_status,
            context_get_ocr_status,
            context_set_ocr_provider,
            context_ocr_source,
            context_get_ocr_run_status,
            context_embed_source,
            context_get_embed_status,
            context_get_semantic_status,
            context_set_embedding_model,
            context_start_watch,
            context_stop_watch,
            context_get_watch_status,
            context_get_object,
            context_retrieve,
            context_search,
            context_search_files
        ])
        .run(tauri::generate_context!())
        .expect("error while running Adaptive Surface");
}
