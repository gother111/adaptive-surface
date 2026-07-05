use crate::apple::models::{AppleCommandResult, AppleReminder, CreateReminderRequest, ReminderQuery, UpdateReminderRequest};
use crate::providers::eventkit_bridge;
use crate::providers::provider_status::{ProviderError, ProviderErrorKind, ProviderStatus};
use serde::Deserialize;

const PROVIDER_NAME: &str = "EventKitRemindersProvider";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeReminder {
    id: String,
    title: String,
    list_name: String,
    due_at: Option<String>,
    completed: bool,
    notes: Option<String>,
}

pub fn status() -> ProviderStatus {
    eventkit_bridge::eventkit_status(true, PROVIDER_NAME)
}

pub fn list(query: ReminderQuery) -> Result<Vec<AppleReminder>, ProviderError> {
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let include_completed = query.include_completed.unwrap_or(false);
    let stdout = eventkit_bridge::reminders_json(include_completed, limit)?;
    let reminders: Vec<NativeReminder> = serde_json::from_str(&stdout)
        .map_err(|error| ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Adapter, format!("Reminders provider returned invalid JSON: {error}")))?;
    Ok(reminders
        .into_iter()
        .map(|reminder| AppleReminder {
            id: reminder.id,
            title: reminder.title,
            list_name: reminder.list_name,
            due_at: reminder.due_at,
            completed: reminder.completed,
            notes: reminder.notes,
        })
        .collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeCreatedReminder {
    id: String,
    title: String,
    list_name: String,
    #[serde(default)]
    due_at: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeUpdatedReminder {
    id: String,
    title: String,
    completed: bool,
}

/// Creates the reminder through the in-process EventKit bridge so the macOS
/// permission grant applies to the Adaptive Surface process itself (the
/// previous /usr/bin/swift helper ran out-of-process; see
/// docs/debug/native-provider-root-cause.md).
pub fn create(request: CreateReminderRequest) -> Result<AppleCommandResult, ProviderError> {
    let title = request.title.trim();
    if title.is_empty() {
        return Err(ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Unsupported, "Reminder title is required."));
    }

    let stdout = eventkit_bridge::reminder_create_json(
        title,
        request.due_at.as_deref().map(str::trim),
        request.list_name.as_deref().map(str::trim),
        request.notes.as_deref(),
    )?;

    let created: NativeCreatedReminder = serde_json::from_str(&stdout).map_err(|error| {
        ProviderError::new(
            PROVIDER_NAME,
            ProviderErrorKind::Adapter,
            format!("Reminder create returned invalid JSON: {error}"),
        )
    })?;

    let due_note = created
        .due_at
        .as_deref()
        .filter(|value| !value.is_empty())
        .map(|value| format!(" due {value}"))
        .unwrap_or_default();

    Ok(AppleCommandResult {
        id: created.id,
        ok: true,
        message: format!(
            "Created reminder \"{}\" in \"{}\"{} without opening Reminders.",
            created.title, created.list_name, due_note
        ),
    })
}

pub fn update(request: UpdateReminderRequest) -> Result<AppleCommandResult, ProviderError> {
    let stdout = eventkit_bridge::reminder_update_json(
        request.id.trim(),
        request.due_at.as_deref().map(str::trim),
        request.completed,
    )?;

    let updated: NativeUpdatedReminder = serde_json::from_str(&stdout).map_err(|error| {
        ProviderError::new(
            PROVIDER_NAME,
            ProviderErrorKind::Adapter,
            format!("Reminder update returned invalid JSON: {error}"),
        )
    })?;

    Ok(AppleCommandResult {
        id: updated.id,
        ok: true,
        message: format!(
            "Updated reminder \"{}\"{} without opening Reminders.",
            updated.title,
            if updated.completed { " (completed)" } else { "" }
        ),
    })
}
