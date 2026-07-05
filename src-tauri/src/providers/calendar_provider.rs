use crate::apple::models::{AppleCalendarEvent, AppleCommandResult, CalendarQuery, CreateCalendarEventRequest};
use crate::providers::eventkit_bridge;
use crate::providers::provider_status::{ProviderError, ProviderErrorKind, ProviderStatus};
use serde::Deserialize;

const PROVIDER_NAME: &str = "EventKitCalendarProvider";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeCalendarEvent {
    id: String,
    title: String,
    calendar_name: String,
    start_at: String,
    end_at: Option<String>,
    location: Option<String>,
    notes: Option<String>,
}

pub fn status() -> ProviderStatus {
    eventkit_bridge::eventkit_status(false, PROVIDER_NAME)
}

pub fn list(query: CalendarQuery) -> Result<Vec<AppleCalendarEvent>, ProviderError> {
    let limit = query.limit.unwrap_or(25).clamp(1, 100);
    let days_ahead = query.days_ahead.unwrap_or(14).clamp(1, 365);
    let stdout = eventkit_bridge::calendar_events_json(days_ahead, limit)?;
    let events: Vec<NativeCalendarEvent> = serde_json::from_str(&stdout)
        .map_err(|error| ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Adapter, format!("Calendar provider returned invalid JSON: {error}")))?;
    Ok(events
        .into_iter()
        .map(|event| AppleCalendarEvent {
            id: event.id,
            title: event.title,
            calendar_name: event.calendar_name,
            start_at: event.start_at,
            end_at: event.end_at,
            location: event.location,
            notes: event.notes,
        })
        .collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeCreatedEvent {
    id: String,
    title: String,
    calendar_name: String,
    start_at: String,
}

/// Creates the event through the in-process EventKit bridge so the macOS
/// permission grant applies to the Adaptive Surface process itself (the
/// previous /usr/bin/swift helper ran out-of-process; see
/// docs/debug/native-provider-root-cause.md).
pub fn create(request: CreateCalendarEventRequest) -> Result<AppleCommandResult, ProviderError> {
    let title = request.title.trim();
    if title.is_empty() {
        return Err(ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Unsupported, "Calendar event title is required."));
    }

    let stdout = eventkit_bridge::calendar_create_event_json(
        title,
        request.start_at.trim(),
        request.end_at.as_deref().map(str::trim),
        request.calendar_name.as_deref().map(str::trim),
        request.notes.as_deref(),
    )?;

    let created: NativeCreatedEvent = serde_json::from_str(&stdout).map_err(|error| {
        ProviderError::new(
            PROVIDER_NAME,
            ProviderErrorKind::Adapter,
            format!("Calendar create returned invalid JSON: {error}"),
        )
    })?;

    Ok(AppleCommandResult {
        id: created.id,
        ok: true,
        message: format!(
            "Created calendar event \"{}\" in \"{}\" starting {} without opening Calendar.",
            created.title, created.calendar_name, created.start_at
        ),
    })
}
