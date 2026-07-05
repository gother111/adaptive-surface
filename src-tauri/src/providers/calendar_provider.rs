use crate::apple::models::{AppleCalendarEvent, AppleCommandResult, CalendarQuery, CreateCalendarEventRequest};
use crate::providers::eventkit_bridge;
use crate::providers::provider_status::{ProviderError, ProviderErrorKind, ProviderStatus};
use serde::Deserialize;

const PROVIDER_NAME: &str = "EventKitCalendarProvider";
const DEFAULT_DAYS_AHEAD: u32 = 14;
const MAX_DAYS_BACK: u32 = 365;
const MAX_DAYS_AHEAD: u32 = 365;
const DEFAULT_LIMIT: usize = 25;
const MAX_LIMIT: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ProviderCalendarEvent {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) calendar_name: String,
    pub(crate) start_at: String,
    pub(crate) end_at: Option<String>,
    pub(crate) location: Option<String>,
    pub(crate) notes: Option<String>,
    pub(crate) attendees: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ProviderCalendarQuery {
    pub(crate) days_back: u32,
    pub(crate) days_ahead: u32,
    pub(crate) limit: usize,
}

impl Default for ProviderCalendarQuery {
    fn default() -> Self {
        Self {
            days_back: 0,
            days_ahead: DEFAULT_DAYS_AHEAD,
            limit: DEFAULT_LIMIT,
        }
    }
}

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
    #[serde(default)]
    attendees: Vec<String>,
}

pub fn status() -> ProviderStatus {
    eventkit_bridge::eventkit_status(false, PROVIDER_NAME)
}

pub fn list(query: CalendarQuery) -> Result<Vec<AppleCalendarEvent>, ProviderError> {
    let limit = query.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let days_ahead = query.days_ahead.unwrap_or(DEFAULT_DAYS_AHEAD).clamp(1, MAX_DAYS_AHEAD);
    let stdout = eventkit_bridge::calendar_events_json(days_ahead, limit)?;
    Ok(decode_provider_events(&stdout)?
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

pub(crate) fn list_provider_events(query: ProviderCalendarQuery) -> Result<Vec<ProviderCalendarEvent>, ProviderError> {
    let query = normalize_provider_query(query);
    let stdout = eventkit_bridge::calendar_events_json_window(query.days_back, query.days_ahead, query.limit)?;
    decode_provider_events(&stdout)
}

fn normalize_provider_query(query: ProviderCalendarQuery) -> ProviderCalendarQuery {
    ProviderCalendarQuery {
        days_back: query.days_back.min(MAX_DAYS_BACK),
        days_ahead: query.days_ahead.clamp(1, MAX_DAYS_AHEAD),
        limit: query.limit.clamp(1, MAX_LIMIT),
    }
}

fn decode_provider_events(stdout: &str) -> Result<Vec<ProviderCalendarEvent>, ProviderError> {
    let events: Vec<NativeCalendarEvent> = serde_json::from_str(stdout)
        .map_err(|error| ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Adapter, format!("Calendar provider returned invalid JSON: {error}")))?;
    Ok(events
        .into_iter()
        .map(|event| ProviderCalendarEvent {
            id: event.id,
            title: event.title,
            calendar_name: event.calendar_name,
            start_at: event.start_at,
            end_at: event.end_at,
            location: event.location,
            notes: event.notes,
            attendees: event.attendees,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_attendees_and_defaults_missing_field_to_empty() {
        let events = decode_provider_events(
            r#"[
                {
                    "id": "with-attendees",
                    "title": "Planning",
                    "calendarName": "Work",
                    "startAt": "2026-07-05T10:00:00Z",
                    "endAt": null,
                    "location": null,
                    "notes": null,
                    "attendees": ["Alice Andersson", "Bob Berg"]
                },
                {
                    "id": "legacy-event",
                    "title": "Legacy",
                    "calendarName": "Work",
                    "startAt": "2026-07-05T11:00:00Z",
                    "endAt": null,
                    "location": null,
                    "notes": null
                }
            ]"#,
        )
        .expect("events should decode");

        assert_eq!(
            events[0].attendees,
            vec!["Alice Andersson".to_string(), "Bob Berg".to_string()]
        );
        assert!(events[1].attendees.is_empty());
    }

    #[test]
    fn normalizes_provider_window_query() {
        assert_eq!(
            normalize_provider_query(ProviderCalendarQuery {
                days_back: 999,
                days_ahead: 0,
                limit: 500,
            }),
            ProviderCalendarQuery {
                days_back: 365,
                days_ahead: 1,
                limit: 100,
            }
        );
    }
}
