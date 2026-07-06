use super::audit_log::{self, AuditEventInput};
use super::context_index::{
    self, delete_context_objects_by_external_ids, upsert_context_object, ContextEvidence,
    ContextObject, ContextObjectFreshness, ContextObjectPrivacy, ContextObjectProvenance,
    ContextObjectRetrieval, ContextObjectSource, ContextObjectTime, ContextObjectUpsertStatus,
};
use super::permission_ledger::PermissionLevel;
use super::source_registry::{self, SourceInput, SourceRecord};
use super::{epoch_ms, new_id, ContextdError, ContextdResult, ContextdService};
use crate::providers::calendar_provider::{self, ProviderCalendarEvent, ProviderCalendarQuery};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Instant;

pub const CALENDAR_SOURCE_ID: &str = "app:com.apple.iCal";

const CALENDAR_ADAPTER: &str = "calendar";
const CALENDAR_BUNDLE_ID: &str = "com.apple.iCal";
const CALENDAR_EXTRACTOR_VERSION: &str = "calendar-eventkit-v1";
const PAST_WINDOW_DAYS: u64 = 365;
const FUTURE_WINDOW_DAYS: u64 = 90;
const DAY_MS: u64 = 86_400_000;
const PROVIDER_EVENT_LIMIT: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EventWindow {
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CalendarEventRecord {
    pub id: String,
    pub title: String,
    pub calendar_name: String,
    pub start_at: u64,
    pub end_at: Option<u64>,
    pub location: Option<String>,
    pub attendees: Vec<String>,
}

pub trait CalendarSource {
    fn events(&self, window: EventWindow) -> Result<Vec<CalendarEventRecord>, String>;
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ProviderCalendarSource;

impl CalendarSource for ProviderCalendarSource {
    fn events(&self, window: EventWindow) -> Result<Vec<CalendarEventRecord>, String> {
        let events = calendar_provider::list_provider_events(provider_query_for_window(window, epoch_ms()))
            .map_err(|error| error.message())?;

        events
            .into_iter()
            .map(provider_event_to_record)
            .collect::<Result<Vec<_>, _>>()
    }
}

fn provider_query_for_window(window: EventWindow, now_ms: u64) -> ProviderCalendarQuery {
    let days_back = now_ms
        .saturating_sub(window.start_ms)
        .saturating_add(DAY_MS - 1)
        / DAY_MS;
    let days_ahead = window
        .end_ms
        .saturating_sub(now_ms)
        .saturating_add(DAY_MS - 1)
        / DAY_MS;
    ProviderCalendarQuery {
        days_back: days_back.min(PAST_WINDOW_DAYS) as u32,
        days_ahead: days_ahead.clamp(1, FUTURE_WINDOW_DAYS) as u32,
        limit: PROVIDER_EVENT_LIMIT,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSyncSummary {
    pub fetched: usize,
    pub indexed: usize,
    pub updated: usize,
    pub removed: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CalendarSyncRunStatus {
    Queued,
    Running,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSyncRunState {
    pub run_id: String,
    pub source_id: String,
    pub status: CalendarSyncRunStatus,
    pub started_at: u64,
    pub completed_at: Option<u64>,
    pub last_summary: Option<CalendarSyncSummary>,
    pub error: Option<String>,
}

pub type CalendarSyncRegistry = Arc<Mutex<HashMap<String, CalendarSyncRunState>>>;

pub fn new_sync_registry() -> CalendarSyncRegistry {
    Arc::new(Mutex::new(HashMap::new()))
}

pub fn sync_calendar(
    service: &ContextdService,
    source: &dyn CalendarSource,
) -> ContextdResult<CalendarSyncSummary> {
    let started = Instant::now();
    let calendar_source = resolve_or_create_calendar_source(service)?;
    service.ensure_level(&calendar_source.id, PermissionLevel::Preview)?;

    let window = default_event_window(epoch_ms());
    let records = source
        .events(window)
        .map_err(|error| ContextdError::new(format!("calendar sync failed: {error}")))?;
    let records = records
        .into_iter()
        .filter(|record| event_in_window(record, window))
        .collect::<Vec<_>>();

    let mut seen_external_ids = HashSet::new();
    let mut summary = CalendarSyncSummary {
        fetched: records.len(),
        indexed: 0,
        updated: 0,
        removed: 0,
        duration_ms: 0,
    };

    let mut index = service.index()?;
    let connection = index.connection_mut();
    for record in records {
        if !seen_external_ids.insert(record.id.clone()) {
            continue;
        }
        let object = calendar_event_to_context_object(&calendar_source.id, &record, epoch_ms());
        let fts_tokens = object.retrieval.lexical_tokens.clone();
        let result = upsert_context_object(connection, object, &fts_tokens)?;
        match result.status {
            ContextObjectUpsertStatus::Inserted => summary.indexed += 1,
            ContextObjectUpsertStatus::Updated => summary.updated += 1,
        }
    }

    let existing_ids = calendar_external_ids_in_window(connection, window)?;
    let stale_ids = existing_ids
        .into_iter()
        .filter(|external_id| !seen_external_ids.contains(external_id))
        .collect::<Vec<_>>();
    summary.removed = delete_context_objects_by_external_ids(connection, CALENDAR_ADAPTER, &stale_ids)?;
    summary.duration_ms = started.elapsed().as_millis() as u64;

    audit_log::append(
        connection,
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "calendar.sync".to_string(),
            object_id: None,
            source_id: Some(calendar_source.id),
            details: json!(summary),
        },
    )?;

    Ok(summary)
}

pub(crate) fn resolve_or_create_calendar_source(
    service: &ContextdService,
) -> ContextdResult<SourceRecord> {
    let index = service.index()?;
    match source_registry::get_source(index.connection(), CALENDAR_SOURCE_ID) {
        Ok(source) => Ok(source),
        Err(_) => source_registry::upsert_source(index.connection(), calendar_source_input()),
    }
}

fn calendar_source_input() -> SourceInput {
    SourceInput {
        id: Some(CALENDAR_SOURCE_ID.to_string()),
        adapter: "app".to_string(),
        label: "Calendar".to_string(),
        kind: "app".to_string(),
        root_uri: Some(CALENDAR_BUNDLE_ID.to_string()),
        health: "available".to_string(),
        config: json!({
            "connectorRecipe": {
                "adapter": "calendar.eventkit",
                "kind": "app",
                "recommendedPack": "Event Memory",
                "recommendedConnector": "Grant calendar read access"
            },
            "detection": {
                "level": 0,
                "method": "calendar-adapter"
            }
        }),
    }
}

fn default_event_window(now_ms: u64) -> EventWindow {
    EventWindow {
        start_ms: now_ms.saturating_sub(PAST_WINDOW_DAYS * DAY_MS),
        end_ms: now_ms.saturating_add(FUTURE_WINDOW_DAYS * DAY_MS),
    }
}

fn event_in_window(record: &CalendarEventRecord, window: EventWindow) -> bool {
    record.start_at >= window.start_ms && record.start_at <= window.end_ms
}

fn provider_event_to_record(event: ProviderCalendarEvent) -> Result<CalendarEventRecord, String> {
    let start_at = parse_eventkit_iso_epoch_ms(&event.start_at)
        .map_err(|error| format!("invalid calendar event startAt for {}: {error}", event.id))?;
    let end_at = event
        .end_at
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(parse_eventkit_iso_epoch_ms)
        .transpose()
        .map_err(|error| format!("invalid calendar event endAt for {}: {error}", event.id))?;

    Ok(CalendarEventRecord {
        id: event.id,
        title: event.title,
        calendar_name: event.calendar_name,
        start_at,
        end_at,
        location: event.location.and_then(non_empty_string),
        attendees: event.attendees,
    })
}

fn calendar_event_to_context_object(
    source_id: &str,
    record: &CalendarEventRecord,
    indexed_at: u64,
) -> ContextObject {
    let title = non_empty_string(record.title.clone()).unwrap_or_else(|| "(No title)".to_string());
    let location = record.location.as_ref().and_then(|value| non_empty_string(value.clone()));
    let attendees = normalized_strings(&record.attendees);
    let lexical_tokens = lexical_tokens_for_event(&title, location.as_deref(), &attendees);

    ContextObject {
        id: format!("calendar:event:{}", sanitize_identifier(&record.id)),
        kind: "event".to_string(),
        source: ContextObjectSource {
            adapter: CALENDAR_ADAPTER.to_string(),
            external_id: record.id.clone(),
            uri: Some(format!("calendar://event/{}", sanitize_identifier(&record.id))),
            permission_scope: json!({
                "sourceId": source_id,
                "bundleId": CALENDAR_BUNDLE_ID,
                "level": "preview",
                "window": {
                    "pastDays": PAST_WINDOW_DAYS,
                    "futureDays": FUTURE_WINDOW_DAYS
                }
            }),
        },
        title: title.clone(),
        text_preview: None,
        summary: None,
        time: ContextObjectTime {
            created_at: None,
            modified_at: None,
            last_used_at: None,
            event_start: Some(record.start_at),
            event_end: record.end_at,
        },
        entities: json!({
            "people": attendees,
            "places": location.clone().map(|place| vec![place]).unwrap_or_default(),
        }),
        media: json!({}),
        retrieval: ContextObjectRetrieval {
            lexical_tokens: lexical_tokens.clone(),
            embedding_ids: Vec::new(),
            rank_hints: json!({
                "sourceId": source_id,
                "calendarName": record.calendar_name,
                "location": location,
                "attendeeCount": record.attendees.len(),
                "eventStart": record.start_at,
                "eventEnd": record.end_at,
            }),
            confidence: 0.86,
        },
        privacy: ContextObjectPrivacy {
            sensitivity: "medium".to_string(),
            local_only: true,
            redaction_policy: "calendar-preview-only".to_string(),
        },
        provenance: ContextObjectProvenance {
            indexed_at,
            extractor_version: CALENDAR_EXTRACTOR_VERSION.to_string(),
            evidence: vec![ContextEvidence {
                kind: "calendar-event".to_string(),
                label: format!("calendar event from {}", record.calendar_name),
                uri: None,
                snippet: None,
            }],
        },
        freshness: ContextObjectFreshness {
            source_updated_at: Some(record.start_at),
            indexed_at,
            extraction_version: CALENDAR_EXTRACTOR_VERSION.to_string(),
            embedding_version: None,
            stale_after: None,
            last_verified_at: Some(indexed_at),
        },
    }
}

fn calendar_external_ids_in_window(
    connection: &rusqlite::Connection,
    window: EventWindow,
) -> ContextdResult<Vec<String>> {
    let mut statement = connection
        .prepare(
            "select external_id
             from context_objects
             where kind = 'event'
               and adapter = 'calendar'
               and event_start >= ?1
               and event_start <= ?2",
        )
        .map_err(context_index::sqlite_error(
            "could not prepare calendar event listing",
        ))?;
    let rows = statement
        .query_map(
            rusqlite::params![window.start_ms as i64, window.end_ms as i64],
            |row| row.get::<_, String>(0),
        )
        .map_err(context_index::sqlite_error("could not query calendar events"))?;
    let mut external_ids = Vec::new();
    for row in rows {
        external_ids.push(row.map_err(context_index::sqlite_error(
            "could not read calendar event external id",
        ))?);
    }
    Ok(external_ids)
}

pub(crate) fn set_sync_state(
    registry: &CalendarSyncRegistry,
    update: impl FnOnce(Option<CalendarSyncRunState>) -> CalendarSyncRunState,
) -> ContextdResult<()> {
    let mut registry = registry
        .lock()
        .map_err(|_| ContextdError::retryable("contextd calendar sync registry lock was poisoned"))?;
    let previous = registry.remove(CALENDAR_SOURCE_ID);
    registry.insert(CALENDAR_SOURCE_ID.to_string(), update(previous));
    Ok(())
}

impl ContextdService {
    pub fn start_calendar_sync(&self) -> ContextdResult<String> {
        let source = resolve_or_create_calendar_source(self)?;
        self.ensure_level(&source.id, PermissionLevel::Preview)?;
        let run_id = new_id("calendar-sync");
        let db_path = self
            .index_path()
            .ok_or_else(|| ContextdError::new("background calendar sync requires a file-backed context index"))?;
        let previous_summary = {
            let registry = self.calendar_syncs()?;
            match registry.get(CALENDAR_SOURCE_ID) {
                Some(state)
                    if matches!(
                        state.status,
                        CalendarSyncRunStatus::Queued | CalendarSyncRunStatus::Running
                    ) =>
                {
                    return Err(ContextdError::retryable(
                        "calendar sync is already active".to_string(),
                    ));
                }
                Some(state) => state.last_summary.clone(),
                None => None,
            }
        };

        let queued_state = CalendarSyncRunState {
            run_id: run_id.clone(),
            source_id: source.id,
            status: CalendarSyncRunStatus::Queued,
            started_at: epoch_ms(),
            completed_at: None,
            last_summary: previous_summary,
            error: None,
        };
        {
            let mut registry = self.calendar_syncs()?;
            registry.insert(CALENDAR_SOURCE_ID.to_string(), queued_state);
        }

        let registry = Arc::clone(&self.calendar_sync_registry);
        let thread_run_id = run_id.clone();
        thread::spawn(move || {
            let _ = set_sync_state(&registry, |previous| CalendarSyncRunState {
                run_id: thread_run_id.clone(),
                source_id: CALENDAR_SOURCE_ID.to_string(),
                status: CalendarSyncRunStatus::Running,
                started_at: previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or_else(epoch_ms),
                completed_at: None,
                last_summary: previous.and_then(|state| state.last_summary),
                error: None,
            });

            let provider = ProviderCalendarSource;
            let result = ContextdService::open(db_path)
                .and_then(|service| sync_calendar(&service, &provider));
            let completed_at = epoch_ms();
            let final_run_id = thread_run_id.clone();
            let _ = set_sync_state(&registry, move |previous| {
                let started_at = previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or(completed_at);
                match result {
                    Ok(summary) => CalendarSyncRunState {
                        run_id: final_run_id,
                        source_id: CALENDAR_SOURCE_ID.to_string(),
                        status: CalendarSyncRunStatus::Completed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: Some(summary),
                        error: None,
                    },
                    Err(error) => CalendarSyncRunState {
                        run_id: final_run_id,
                        source_id: CALENDAR_SOURCE_ID.to_string(),
                        status: CalendarSyncRunStatus::Failed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: previous.and_then(|state| state.last_summary),
                        error: Some(error.message),
                    },
                }
            });
        });

        Ok(run_id)
    }

    pub fn get_calendar_sync_status(&self) -> ContextdResult<Option<CalendarSyncRunState>> {
        let registry = self.calendar_syncs()?;
        Ok(registry.get(CALENDAR_SOURCE_ID).cloned())
    }

    pub(crate) fn calendar_syncs(
        &self,
    ) -> ContextdResult<MutexGuard<'_, HashMap<String, CalendarSyncRunState>>> {
        self.calendar_sync_registry
            .lock()
            .map_err(|_| ContextdError::retryable("contextd calendar sync registry lock was poisoned"))
    }
}

fn lexical_tokens_for_event(title: &str, location: Option<&str>, attendees: &[String]) -> Vec<String> {
    let mut tokens = Vec::new();
    push_tokens(title, &mut tokens);
    if let Some(location) = location {
        push_tokens(location, &mut tokens);
    }
    for attendee in attendees {
        push_tokens(attendee, &mut tokens);
    }
    tokens
}

fn push_tokens(value: &str, tokens: &mut Vec<String>) {
    let mut current = String::new();
    for character in value.chars() {
        if character.is_alphanumeric() || character == '_' {
            current.push(character.to_ascii_lowercase());
        } else if !current.is_empty() {
            push_unique(tokens, std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        push_unique(tokens, current);
    }
}

fn push_unique(tokens: &mut Vec<String>, token: String) {
    if token.is_empty() || tokens.iter().any(|existing| existing == &token) {
        return;
    }
    tokens.push(token);
}

fn normalized_strings(values: &[String]) -> Vec<String> {
    let mut normalized = Vec::new();
    for value in values {
        if let Some(value) = non_empty_string(value.clone()) {
            if !normalized.iter().any(|existing| existing == &value) {
                normalized.push(value);
            }
        }
    }
    normalized
}

fn non_empty_string(value: String) -> Option<String> {
    let trimmed = value.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

fn sanitize_identifier(value: &str) -> String {
    let sanitized = value
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.') {
                character
            } else {
                '-'
            }
        })
        .collect::<String>();
    if sanitized.is_empty() {
        "unknown".to_string()
    } else {
        sanitized
    }
}

fn parse_eventkit_iso_epoch_ms(value: &str) -> Result<u64, String> {
    let value = value.trim();
    if value.len() < 20 {
        return Err("expected ISO-8601 date-time".to_string());
    }

    let year = parse_i32(&value[0..4], "year")?;
    expect_char(value, 4, '-')?;
    let month = parse_u32(&value[5..7], "month")?;
    expect_char(value, 7, '-')?;
    let day = parse_u32(&value[8..10], "day")?;
    let separator = value
        .as_bytes()
        .get(10)
        .copied()
        .ok_or_else(|| "missing date-time separator".to_string())?;
    if separator != b'T' && separator != b' ' {
        return Err("expected T date-time separator".to_string());
    }
    let hour = parse_u32(&value[11..13], "hour")?;
    expect_char(value, 13, ':')?;
    let minute = parse_u32(&value[14..16], "minute")?;
    expect_char(value, 16, ':')?;
    let second = parse_u32(&value[17..19], "second")?;
    validate_date_time_parts(year, month, day, hour, minute, second)?;

    let mut cursor = 19;
    let mut millis = 0_i128;
    if value.as_bytes().get(cursor).copied() == Some(b'.') {
        cursor += 1;
        let fraction_start = cursor;
        while value
            .as_bytes()
            .get(cursor)
            .copied()
            .map(|byte| byte.is_ascii_digit())
            .unwrap_or(false)
        {
            cursor += 1;
        }
        let fraction = &value[fraction_start..cursor];
        if !fraction.is_empty() {
            let padded = format!("{fraction:0<3}");
            millis = parse_u32(&padded[..3], "fractional seconds")? as i128;
        }
    }

    let offset_seconds = parse_timezone_offset_seconds(&value[cursor..])?;
    let days = days_from_civil(year, month, day) as i128;
    let local_seconds = days * 86_400
        + hour as i128 * 3_600
        + minute as i128 * 60
        + second as i128;
    let utc_millis = (local_seconds - offset_seconds as i128) * 1_000 + millis;
    if utc_millis < 0 {
        return Err("date-time before Unix epoch is not supported".to_string());
    }
    Ok(utc_millis as u64)
}

fn parse_timezone_offset_seconds(value: &str) -> Result<i64, String> {
    if value == "Z" || value == "z" {
        return Ok(0);
    }
    if value.is_empty() {
        return Ok(0);
    }
    if value.len() != 6 {
        return Err("expected Z or +/-HH:MM timezone".to_string());
    }
    let sign = match &value[0..1] {
        "+" => 1_i64,
        "-" => -1_i64,
        _ => return Err("expected timezone sign".to_string()),
    };
    let hour = parse_u32(&value[1..3], "timezone hour")?;
    expect_char(value, 3, ':')?;
    let minute = parse_u32(&value[4..6], "timezone minute")?;
    if hour > 23 || minute > 59 {
        return Err("timezone offset is out of range".to_string());
    }
    Ok(sign * (hour as i64 * 3_600 + minute as i64 * 60))
}

fn parse_i32(value: &str, label: &str) -> Result<i32, String> {
    value
        .parse::<i32>()
        .map_err(|_| format!("invalid {label}"))
}

fn parse_u32(value: &str, label: &str) -> Result<u32, String> {
    value
        .parse::<u32>()
        .map_err(|_| format!("invalid {label}"))
}

fn expect_char(value: &str, index: usize, expected: char) -> Result<(), String> {
    match value.as_bytes().get(index).copied() {
        Some(byte) if byte == expected as u8 => Ok(()),
        _ => Err(format!("expected '{expected}' at byte {index}")),
    }
}

fn validate_date_time_parts(
    year: i32,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    second: u32,
) -> Result<(), String> {
    if !(1..=12).contains(&month) {
        return Err("month is out of range".to_string());
    }
    if day == 0 || day > days_in_month(year, month) {
        return Err("day is out of range".to_string());
    }
    if hour > 23 || minute > 59 || second > 60 {
        return Err("time is out of range".to_string());
    }
    Ok(())
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 30,
    }
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let year = year as i64 - if month <= 2 { 1 } else { 0 };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month = month as i64;
    let day = day as i64;
    let day_of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5
        + day
        - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

#[cfg(test)]
#[derive(Debug, Clone)]
pub(crate) struct FixtureCalendarSource {
    records: Vec<CalendarEventRecord>,
    error: Option<String>,
}

#[cfg(test)]
impl FixtureCalendarSource {
    fn new(records: Vec<CalendarEventRecord>) -> Self {
        Self {
            records,
            error: None,
        }
    }
}

#[cfg(test)]
impl CalendarSource for FixtureCalendarSource {
    fn events(&self, window: EventWindow) -> Result<Vec<CalendarEventRecord>, String> {
        if let Some(error) = &self.error {
            return Err(error.clone());
        }
        Ok(self
            .records
            .iter()
            .filter(|record| event_in_window(record, window))
            .cloned()
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_compiler::{
        RetrievalIntent, RetrievalSurfaceHint, RetrievalTimeConstraint,
        RetrievalTimeConstraintKind, RetrieveTargetKind,
    };
    use crate::contextd::context_index::{
        count_context_objects, list_context_objects, upsert_context_object,
    };
    use crate::contextd::permission_ledger::{self, PermissionGrantRequest};

    const OCT_2025_START: u64 = 1_759_276_800_000;
    const OCT_10_2025: u64 = OCT_2025_START + 9 * DAY_MS;
    const HOUR_MS: u64 = 3_600_000;

    #[test]
    fn denial_below_preview_is_audited() {
        let service = ContextdService::in_memory();
        grant_calendar_level(&service, PermissionLevel::Metadata);

        let error = sync_calendar(
            &service,
            &FixtureCalendarSource::new(vec![fixture_event("event-1", "Conference", OCT_10_2025)]),
        )
        .expect_err("metadata grant should not satisfy calendar preview sync");

        assert!(error.message.contains("permission denied"));
        let index = service.index().expect("index should lock");
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            0
        );
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        assert!(audit_events
            .iter()
            .any(|event| event.action == "permission.denied"
                && event.source_id.as_deref() == Some(CALENDAR_SOURCE_ID)));
    }

    #[test]
    fn happy_path_indexes_people_places_and_searches_by_title() {
        let service = ContextdService::in_memory();
        grant_calendar_level(&service, PermissionLevel::Preview);
        let mut event = fixture_event("event-1", "Conference Planning", OCT_10_2025);
        event.location = Some("Stockholm Waterfront".to_string());
        event.attendees = vec!["Alice Andersson".to_string(), "Bob Berg".to_string()];

        let summary = sync_calendar(&service, &FixtureCalendarSource::new(vec![event]))
            .expect("calendar sync should run");

        assert_eq!(summary.fetched, 1);
        assert_eq!(summary.indexed, 1);
        assert_eq!(summary.updated, 0);
        assert_eq!(summary.removed, 0);

        let results = service
            .search(crate::contextd::ContextQuery {
                text: Some("conference".to_string()),
                limit: 10,
                ..crate::contextd::ContextQuery::default()
            })
            .expect("search should run");
        assert_eq!(results.len(), 1);
        let object = &results[0].object;
        assert_eq!(object.kind, "event");
        assert_eq!(object.time.event_start, Some(OCT_10_2025));
        assert_eq!(object.time.event_end, Some(OCT_10_2025 + HOUR_MS));
        assert_eq!(object.entities["people"], json!(["Alice Andersson", "Bob Berg"]));
        assert_eq!(object.entities["places"], json!(["Stockholm Waterfront"]));
        assert!(results[0]
            .evidence
            .iter()
            .any(|evidence| evidence.kind == "calendar-event"
                && evidence.label == "calendar event from Work"));
    }

    #[test]
    fn resync_updates_existing_events_and_removes_missing_window_events() {
        let service = ContextdService::in_memory();
        grant_calendar_level(&service, PermissionLevel::Preview);

        let first = sync_calendar(
            &service,
            &FixtureCalendarSource::new(vec![
                fixture_event("event-a", "Conference Day One", OCT_10_2025),
                fixture_event("event-b", "Conference Day Two", OCT_10_2025 + DAY_MS),
            ]),
        )
        .expect("first sync should run");
        assert_eq!(first.indexed, 2);

        let second = sync_calendar(
            &service,
            &FixtureCalendarSource::new(vec![fixture_event(
                "event-a",
                "Conference Day One Updated",
                OCT_10_2025,
            )]),
        )
        .expect("second sync should run");
        assert_eq!(second.indexed, 0);
        assert_eq!(second.updated, 1);
        assert_eq!(second.removed, 1);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should list");
        assert_eq!(objects.len(), 1);
        assert_eq!(objects[0].source.external_id, "event-a");
        assert_eq!(objects[0].title, "Conference Day One Updated");
    }

    #[test]
    fn auto_registers_calendar_source_before_permission_gate() {
        let service = ContextdService::in_memory();

        let error = sync_calendar(&service, &FixtureCalendarSource::new(Vec::new()))
            .expect_err("ungranted auto-registered source should be denied");

        assert!(error.message.contains("permission denied"));
        let index = service.index().expect("index should lock");
        let source = source_registry::get_source(index.connection(), CALENDAR_SOURCE_ID)
            .expect("calendar source should auto-register");
        assert_eq!(source.label, "Calendar");
        assert_eq!(source.config["connectorRecipe"]["adapter"], json!("calendar.eventkit"));
    }

    #[test]
    fn compiler_retrieval_returns_event_and_file_for_conference_query() {
        let service = ContextdService::in_memory();
        grant_calendar_level(&service, PermissionLevel::Preview);
        sync_calendar(
            &service,
            &FixtureCalendarSource::new(vec![fixture_event(
                "event-conference",
                "October Conference",
                OCT_10_2025,
            )]),
        )
        .expect("calendar sync should run");
        insert_file_object(
            &service,
            "ctx-file-conference",
            "Conference Brief.docx",
            "conference brief",
            OCT_10_2025,
            "docx",
        );

        let retrieval = service
            .retrieve(RetrievalIntent {
                action: "retrieve".to_string(),
                target_kinds: vec![RetrieveTargetKind::Document],
                qualifiers: vec!["conference".to_string()],
                time_constraint: RetrievalTimeConstraint {
                    kind: RetrievalTimeConstraintKind::Range,
                    start: Some(OCT_2025_START),
                    end: Some(OCT_2025_START + 31 * DAY_MS),
                    label: Some("october 2025".to_string()),
                },
                surface_hint: RetrievalSurfaceHint::SearchWorkspace,
                confidence: 0.8,
                raw_utterance: "my October conference documents".to_string(),
            })
            .expect("retrieval should run");

        let ids = retrieval
            .results
            .iter()
            .map(|result| result.object.id.as_str())
            .collect::<Vec<_>>();
        assert!(ids.contains(&"calendar:event:event-conference"));
        assert!(ids.contains(&"ctx-file-conference"));

        let event = retrieval
            .results
            .iter()
            .find(|result| result.object.id == "calendar:event:event-conference")
            .expect("event should be returned");
        assert_eq!(event.object.time.event_start, Some(OCT_10_2025));
        assert_eq!(event.object.time.event_end, Some(OCT_10_2025 + HOUR_MS));
        assert!(event
            .evidence
            .iter()
            .any(|evidence| evidence.kind == "calendar-event"));
        assert!(event
            .evidence
            .iter()
            .any(|evidence| evidence.kind == "plan-step"));
    }

    #[test]
    fn parses_eventkit_iso_dates_with_offsets_and_fractional_seconds() {
        assert_eq!(
            parse_eventkit_iso_epoch_ms("1970-01-01T00:00:00Z").expect("epoch should parse"),
            0
        );
        assert_eq!(
            parse_eventkit_iso_epoch_ms("1970-01-01T01:00:00+01:00")
                .expect("offset should parse"),
            0
        );
        assert_eq!(
            parse_eventkit_iso_epoch_ms("1970-01-01T00:00:00.250Z")
                .expect("fraction should parse"),
            250
        );
    }

    #[test]
    fn provider_query_for_window_requests_past_and_future_days() {
        let query = provider_query_for_window(default_event_window(OCT_2025_START), OCT_2025_START);

        assert_eq!(
            query,
            ProviderCalendarQuery {
                days_back: 365,
                days_ahead: 90,
                limit: PROVIDER_EVENT_LIMIT,
            }
        );
    }

    #[test]
    fn provider_event_to_record_passes_attendees_through() {
        let mut event = provider_fixture_event("provider-event", "Planning");
        event.attendees = vec!["Alice Andersson".to_string(), "Bob Berg".to_string()];

        let record = provider_event_to_record(event).expect("provider event should map");

        assert_eq!(
            record.attendees,
            vec!["Alice Andersson".to_string(), "Bob Berg".to_string()]
        );
        assert_eq!(record.start_at, OCT_10_2025);
        assert_eq!(record.end_at, Some(OCT_10_2025 + HOUR_MS));
    }

    fn grant_calendar_level(service: &ContextdService, level: PermissionLevel) {
        let source = resolve_or_create_calendar_source(service).expect("source should register");
        let mut index = service.index().expect("index should lock");
        permission_ledger::grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: source.id,
                level,
                scope: json!({
                    "bundleId": CALENDAR_BUNDLE_ID,
                    "level": level.name(),
                }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("grant should insert");
    }

    fn fixture_event(id: &str, title: &str, start_at: u64) -> CalendarEventRecord {
        CalendarEventRecord {
            id: id.to_string(),
            title: title.to_string(),
            calendar_name: "Work".to_string(),
            start_at,
            end_at: Some(start_at + HOUR_MS),
            location: None,
            attendees: Vec::new(),
        }
    }

    fn provider_fixture_event(id: &str, title: &str) -> ProviderCalendarEvent {
        ProviderCalendarEvent {
            id: id.to_string(),
            title: title.to_string(),
            calendar_name: "Work".to_string(),
            start_at: "2025-10-10T00:00:00Z".to_string(),
            end_at: Some("2025-10-10T01:00:00Z".to_string()),
            location: None,
            notes: None,
            attendees: Vec::new(),
        }
    }

    fn insert_file_object(
        service: &ContextdService,
        id: &str,
        title: &str,
        body: &str,
        modified_at: u64,
        extension: &str,
    ) {
        let external_id = fixture_file_external_id(id, title);
        let object = ContextObject {
            id: id.to_string(),
            kind: "file".to_string(),
            source: ContextObjectSource {
                adapter: "finder".to_string(),
                external_id: external_id.clone(),
                uri: Some(format!("file://{external_id}")),
                permission_scope: json!({
                    "sourceId": "finder:fixture",
                    "level": "content",
                }),
            },
            title: title.to_string(),
            text_preview: Some(body.to_string()),
            summary: None,
            time: ContextObjectTime {
                created_at: None,
                modified_at: Some(modified_at),
                last_used_at: None,
                event_start: None,
                event_end: None,
            },
            entities: json!({}),
            media: json!({}),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: vec!["conference".to_string(), extension.to_string()],
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "extension": extension,
                    "sourceId": "finder:fixture",
                }),
                confidence: 1.0,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "low".to_string(),
                local_only: true,
                redaction_policy: "fixture".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: modified_at,
                extractor_version: "fixture".to_string(),
                evidence: vec![ContextEvidence {
                    kind: "fixture-file".to_string(),
                    label: "fixture file".to_string(),
                    uri: None,
                    snippet: None,
                }],
            },
            freshness: ContextObjectFreshness {
                source_updated_at: Some(modified_at),
                indexed_at: modified_at,
                extraction_version: "fixture".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(modified_at),
            },
        };
        let index = service.index().expect("index should lock");
        upsert_context_object(index.connection(), object, &[body.to_string()])
            .expect("file fixture should upsert");
    }

    fn fixture_file_external_id(id: &str, title: &str) -> String {
        let root = std::env::temp_dir().join(format!(
            "adaptive-surface-calendar-fixtures-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&root).expect("fixture file root should be created");
        let filename = format!("{id}-{title}").replace('/', "_");
        let path = root.join(filename);
        std::fs::write(&path, "fixture file").expect("fixture file should be written");
        path.to_string_lossy().to_string()
    }
}
