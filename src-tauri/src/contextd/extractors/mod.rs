mod docx;
mod image;
mod office_common;
mod pdf;
mod pptx;
mod xlsx;

use self::docx::DocxExtractor;
use self::image::ImageExifExtractor;
use self::pdf::PdfExtractor;
use self::pptx::PptxExtractor;
use self::xlsx::XlsxExtractor;
use super::audit_log::{self, AuditEventInput};
use super::context_index::{self, sqlite_error, ContextObject};
use super::permission_ledger::PermissionLevel;
use super::{epoch_ms, new_id, ContextdError, ContextdResult, ContextdService};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Instant, SystemTime};

pub const CONTENT_EXTRACTOR_VERSION: &str = "content-v1";
pub const CONTENT_TASK_KIND: &str = "content-v1";

/// Content reads are capped before extractor invocation so oversized local files never enter parsers.
pub const MAX_INPUT_FILE_BYTES: u64 = 20 * 1024 * 1024;
/// FTS keeps more extracted text than the object preview, but remains bounded for predictable DB growth.
pub const MAX_FTS_TEXT_CHARS: usize = 50_000;
/// ContextObject.textPreview is intentionally short for UI snippets and payload size.
pub const MAX_OBJECT_TEXT_PREVIEW_CHARS: usize = 2_000;
pub const DEFAULT_EXTRACT_BUDGET: usize = 200;
pub const MAX_EXTRACT_BUDGET: usize = 2_000;
pub const MAX_EXTRACTION_ATTEMPTS: usize = 3;

static PDF_EXTRACTOR: PdfExtractor = PdfExtractor;
static IMAGE_EXIF_EXTRACTOR: ImageExifExtractor = ImageExifExtractor;
static DOCX_EXTRACTOR: DocxExtractor = DocxExtractor;
static PPTX_EXTRACTOR: PptxExtractor = PptxExtractor;
static XLSX_EXTRACTOR: XlsxExtractor = XlsxExtractor;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Extraction {
    pub text: Option<String>,
    pub title: Option<String>,
    pub attributes: Value,
}

pub trait Extractor: Send + Sync {
    fn supports(&self, extension: &str) -> bool;
    fn extract(&self, path: &Path) -> ContextdResult<Extraction>;
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtractRunSummary {
    pub enqueued: usize,
    pub processed: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub skipped_too_large: usize,
    pub remaining: usize,
    pub duration_ms: u64,
}

impl ExtractRunSummary {
    fn empty() -> Self {
        Self {
            enqueued: 0,
            processed: 0,
            succeeded: 0,
            failed: 0,
            skipped_too_large: 0,
            remaining: 0,
            duration_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ExtractRunStatus {
    Queued,
    Running,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtractRunState {
    pub run_id: String,
    pub source_id: String,
    pub status: ExtractRunStatus,
    pub started_at: u64,
    pub completed_at: Option<u64>,
    pub last_summary: Option<ExtractRunSummary>,
    pub error: Option<String>,
}

pub type ExtractRunRegistry = Arc<Mutex<HashMap<String, ExtractRunState>>>;

pub fn new_run_registry() -> ExtractRunRegistry {
    Arc::new(Mutex::new(HashMap::new()))
}

pub fn extract_source(
    service: &ContextdService,
    source_id: &str,
    budget: Option<usize>,
) -> ContextdResult<ExtractRunSummary> {
    let enqueued = enqueue_source(service, source_id)?;
    drain_with_enqueued(service, source_id, budget, enqueued)
}

pub fn enqueue_source(service: &ContextdService, source_id: &str) -> ContextdResult<usize> {
    service.ensure_level(source_id, PermissionLevel::Content)?;

    let objects = {
        let index = service.index()?;
        context_index::file_context_objects_for_source(index.connection(), source_id)?
    };

    let index = service.index()?;
    let connection = index.connection();
    let mut enqueued = 0usize;
    for object in objects {
        if enqueue_object(connection, &object)? {
            enqueued += 1;
        }
    }

    Ok(enqueued)
}

pub(crate) fn enqueue_object(
    connection: &rusqlite::Connection,
    object: &ContextObject,
) -> ContextdResult<bool> {
    let Some(extension) = object_extension(object) else {
        return Ok(false);
    };
    if !is_supported_extension(&extension) {
        return Ok(false);
    }

    let path = PathBuf::from(&object.source.external_id);
    let current_modified_at = current_file_modified_at(&path)
        .or(object.time.modified_at)
        .or(object.freshness.source_updated_at);
    let existing = queue_entry_state(connection, &object.id)?;
    if !should_enqueue(object, current_modified_at, existing.as_ref()) {
        return Ok(false);
    }

    connection
        .execute(
            "insert into extraction_queue
             (object_id, task_kind, priority, enqueued_at, attempts, state)
             values (?1, ?2, ?3, ?4, 0, 'queued')
             on conflict(object_id, task_kind) do update set
               priority = excluded.priority,
               enqueued_at = excluded.enqueued_at,
               attempts = 0,
               state = 'queued'",
            params![
                &object.id,
                CONTENT_TASK_KIND,
                priority_for_extension(&extension),
                epoch_ms() as i64,
            ],
        )
        .map_err(sqlite_error("could not enqueue content extraction task"))?;
    Ok(true)
}

pub fn drain(
    service: &ContextdService,
    source_id: &str,
    budget: Option<usize>,
) -> ContextdResult<ExtractRunSummary> {
    drain_with_enqueued(service, source_id, budget, 0)
}

fn drain_with_enqueued(
    service: &ContextdService,
    source_id: &str,
    budget: Option<usize>,
    enqueued: usize,
) -> ContextdResult<ExtractRunSummary> {
    let started = Instant::now();
    service.ensure_level(source_id, PermissionLevel::Content)?;

    let budget = normalized_budget(budget);
    let entries = {
        let index = service.index()?;
        queued_entries(index.connection(), source_id, budget)?
    };

    let mut summary = ExtractRunSummary::empty();
    summary.enqueued = enqueued;

    for entry in entries {
        summary.processed += 1;
        let path = entry.path.clone();
        let extension = path_extension(&path).unwrap_or_default();
        let Some(extractor) = extractor_for_extension(&extension) else {
            record_failure(service, &entry, "no extractor registered for queued file")?;
            summary.failed += 1;
            continue;
        };

        let metadata = match fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) => {
                record_failure(
                    service,
                    &entry,
                    &format!("could not inspect queued file {}: {error}", path.display()),
                )?;
                summary.failed += 1;
                continue;
            }
        };

        if !metadata.is_file() {
            record_failure(
                service,
                &entry,
                &format!("queued path is not a regular file: {}", path.display()),
            )?;
            summary.failed += 1;
            continue;
        }

        if metadata.len() > MAX_INPUT_FILE_BYTES {
            mark_skipped_too_large(service, &entry, metadata.len())?;
            summary.skipped_too_large += 1;
            continue;
        }

        let modified_at = metadata.modified().ok().map(system_time_to_epoch_ms);
        let extraction = catch_unwind(AssertUnwindSafe(|| extractor.extract(&path)));
        match extraction {
            Ok(Ok(extraction)) => {
                apply_extraction(service, &entry.object_id, extraction, modified_at)?;
                mark_succeeded(service, &entry)?;
                summary.succeeded += 1;
            }
            Ok(Err(error)) => {
                record_failure(service, &entry, &error.message)?;
                summary.failed += 1;
            }
            Err(_) => {
                record_failure(service, &entry, "extractor panicked")?;
                summary.failed += 1;
            }
        }
    }

    summary.remaining = count_remaining(service, source_id)?;
    summary.duration_ms = started.elapsed().as_millis() as u64;

    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "extract.run".to_string(),
            object_id: None,
            source_id: Some(source_id.to_string()),
            details: json!(summary),
        },
    )?;

    Ok(summary)
}

fn apply_extraction(
    service: &ContextdService,
    object_id: &str,
    extraction: Extraction,
    source_modified_at: Option<u64>,
) -> ContextdResult<()> {
    let now = epoch_ms();
    let mut index = service.index()?;
    let Some(mut object) =
        context_index::get_context_object_by_id(index.connection(), object_id)?
    else {
        return Err(ContextdError::new(format!(
            "context object {object_id} disappeared before extraction apply"
        )));
    };

    if let Some(title) = extraction
        .title
        .as_deref()
        .map(str::trim)
        .filter(|title| !title.is_empty())
    {
        object.title = title.to_string();
    }

    let previous_ocr_text = ocr_text_from_media(&object.media);
    object.text_preview = extraction
        .text
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(|text| truncate_chars(text, MAX_OBJECT_TEXT_PREVIEW_CHARS))
        .or_else(|| previous_ocr_text.as_deref().map(|text| truncate_chars(text, MAX_OBJECT_TEXT_PREVIEW_CHARS)));
    object.media = merge_content_extraction(object.media, extraction.attributes.clone());
    object.source.permission_scope =
        set_json_object_key(object.source.permission_scope, "level", json!("content"));
    if attributes_have_gps(&extraction.attributes) {
        object.privacy.sensitivity = "medium".to_string();
    }
    if let Some(source_modified_at) = source_modified_at {
        object.time.modified_at = Some(source_modified_at);
        object.freshness.source_updated_at = Some(source_modified_at);
    }
    object.provenance.extractor_version = CONTENT_EXTRACTOR_VERSION.to_string();
    object.freshness.extraction_version = CONTENT_EXTRACTOR_VERSION.to_string();
    object.freshness.stale_after = None;
    object.freshness.last_verified_at = Some(now);
    if !object
        .provenance
        .evidence
        .iter()
        .any(|evidence| evidence.kind == "content-extraction")
    {
        object.provenance.evidence.push(super::ContextEvidence {
            kind: "content-extraction".to_string(),
            label: "extracted local file content behind the content permission gate".to_string(),
            uri: object.source.uri.clone(),
            snippet: None,
        });
    }

    let fts_payload = fts_payload_for_extraction(&object, extraction.text.as_deref());
    context_index::upsert_context_object(index.connection_mut(), object, &fts_payload)?;
    Ok(())
}

fn fts_payload_for_extraction(object: &ContextObject, extracted_text: Option<&str>) -> Vec<String> {
    let mut payload = object.retrieval.lexical_tokens.clone();
    payload.push(object.title.clone());
    if let Some(text) = extracted_text.map(str::trim).filter(|text| !text.is_empty()) {
        // FTS intentionally stores up to 50k chars in its text_preview column,
        // while ContextObject.textPreview remains capped at 2k for UI payloads.
        payload.push(truncate_chars(text, MAX_FTS_TEXT_CHARS));
    }
    if let Some(text) = ocr_text_from_media(&object.media)
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
    {
        payload.push(truncate_chars(text, MAX_FTS_TEXT_CHARS));
    }
    payload
}

fn record_failure(
    service: &ContextdService,
    entry: &QueueEntry,
    message: &str,
) -> ContextdResult<()> {
    let attempts = entry.attempts + 1;
    let state = if attempts >= MAX_EXTRACTION_ATTEMPTS {
        "failed"
    } else {
        "queued"
    };
    let index = service.index()?;
    index
        .connection()
        .execute(
            "update extraction_queue
             set attempts = ?3, state = ?4
             where object_id = ?1 and task_kind = ?2",
            params![&entry.object_id, CONTENT_TASK_KIND, attempts as i64, state],
        )
        .map_err(sqlite_error("could not record content extraction failure"))?;

    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "extract.file.failure".to_string(),
            object_id: Some(entry.object_id.clone()),
            source_id: None,
            details: json!({
                "taskKind": CONTENT_TASK_KIND,
                "attempts": attempts,
                "state": state,
                "message": message,
            }),
        },
    )?;
    Ok(())
}

fn mark_succeeded(service: &ContextdService, entry: &QueueEntry) -> ContextdResult<()> {
    let index = service.index()?;
    index
        .connection()
        .execute(
            "update extraction_queue
             set state = 'succeeded'
             where object_id = ?1 and task_kind = ?2",
            params![&entry.object_id, CONTENT_TASK_KIND],
        )
        .map_err(sqlite_error("could not mark content extraction succeeded"))?;
    Ok(())
}

fn mark_skipped_too_large(
    service: &ContextdService,
    entry: &QueueEntry,
    size_bytes: u64,
) -> ContextdResult<()> {
    let index = service.index()?;
    index
        .connection()
        .execute(
            "update extraction_queue
             set state = 'skipped-too-large'
             where object_id = ?1 and task_kind = ?2",
            params![&entry.object_id, CONTENT_TASK_KIND],
        )
        .map_err(sqlite_error("could not mark content extraction skipped"))?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "extract.file.skippedTooLarge".to_string(),
            object_id: Some(entry.object_id.clone()),
            source_id: None,
            details: json!({
                "taskKind": CONTENT_TASK_KIND,
                "sizeBytes": size_bytes,
                "maxInputFileBytes": MAX_INPUT_FILE_BYTES,
            }),
        },
    )?;
    Ok(())
}

fn queued_entries(
    connection: &rusqlite::Connection,
    source_id: &str,
    limit: usize,
) -> ContextdResult<Vec<QueueEntry>> {
    let mut statement = connection
        .prepare(
            "select q.object_id, o.external_id, q.attempts
             from extraction_queue q
             join context_objects o on o.id = q.object_id
             where q.task_kind = ?1
               and q.state = 'queued'
               and (
                 json_extract(o.json_payload, '$.source.permissionScope.sourceId') = ?2
                 or json_extract(o.json_payload, '$.retrieval.rankHints.sourceId') = ?2
               )
             order by q.priority desc, q.enqueued_at asc
             limit ?3",
        )
        .map_err(sqlite_error("could not prepare queued content extraction query"))?;
    let rows = statement
        .query_map(params![CONTENT_TASK_KIND, source_id, limit as i64], |row| {
            Ok(QueueEntry {
                object_id: row.get(0)?,
                path: PathBuf::from(row.get::<_, String>(1)?),
                attempts: row.get::<_, i64>(2)? as usize,
            })
        })
        .map_err(sqlite_error("could not query queued content extraction tasks"))?;
    let mut entries = Vec::new();
    for row in rows {
        entries.push(row.map_err(sqlite_error("could not read queued content extraction row"))?);
    }
    Ok(entries)
}

fn count_remaining(service: &ContextdService, source_id: &str) -> ContextdResult<usize> {
    let index = service.index()?;
    count_remaining_for_source(index.connection(), source_id)
}

fn count_remaining_for_source(
    connection: &rusqlite::Connection,
    source_id: &str,
) -> ContextdResult<usize> {
    connection
        .query_row(
            "select count(*)
             from extraction_queue q
             join context_objects o on o.id = q.object_id
             where q.task_kind = ?1
               and q.state = 'queued'
               and (
                 json_extract(o.json_payload, '$.source.permissionScope.sourceId') = ?2
                 or json_extract(o.json_payload, '$.retrieval.rankHints.sourceId') = ?2
               )",
            params![CONTENT_TASK_KIND, source_id],
            |row| row.get::<_, i64>(0),
        )
        .map(|count| count as usize)
        .map_err(sqlite_error("could not count remaining content extraction tasks"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct QueueEntry {
    object_id: String,
    path: PathBuf,
    attempts: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ExistingQueueState {
    state: String,
    enqueued_at: u64,
}

fn queue_entry_state(
    connection: &rusqlite::Connection,
    object_id: &str,
) -> ContextdResult<Option<ExistingQueueState>> {
    connection
        .query_row(
            "select state, enqueued_at
             from extraction_queue
             where object_id = ?1 and task_kind = ?2",
            params![object_id, CONTENT_TASK_KIND],
            |row| {
                Ok(ExistingQueueState {
                    state: row.get(0)?,
                    enqueued_at: row.get::<_, i64>(1)? as u64,
                })
            },
        )
        .optional()
        .map_err(sqlite_error("could not read content extraction queue state"))
}

fn should_enqueue(
    object: &ContextObject,
    current_modified_at: Option<u64>,
    existing: Option<&ExistingQueueState>,
) -> bool {
    let extracted_current = object.provenance.extractor_version == CONTENT_EXTRACTOR_VERSION
        && object.freshness.extraction_version == CONTENT_EXTRACTOR_VERSION;
    let extraction_at = object.freshness.last_verified_at;
    let stale = current_modified_at
        .zip(extraction_at)
        .map(|(modified, extracted)| modified > extracted)
        .unwrap_or(false);
    if extracted_current && !stale {
        return false;
    }

    let modified_after_existing_enqueue = existing
        .and_then(|state| current_modified_at.map(|modified| modified > state.enqueued_at))
        .unwrap_or(false);

    match existing.map(|state| state.state.as_str()) {
        Some("queued") if !modified_after_existing_enqueue => false,
        Some("failed" | "skipped-too-large") if !modified_after_existing_enqueue => false,
        _ => true,
    }
}

fn extractor_for_extension(extension: &str) -> Option<&'static dyn Extractor> {
    let extractors: [&'static dyn Extractor; 5] = [
        &PDF_EXTRACTOR,
        &DOCX_EXTRACTOR,
        &PPTX_EXTRACTOR,
        &XLSX_EXTRACTOR,
        &IMAGE_EXIF_EXTRACTOR,
    ];
    extractors
        .into_iter()
        .find(|extractor| extractor.supports(extension))
}

fn is_supported_extension(extension: &str) -> bool {
    extractor_for_extension(extension).is_some()
}

fn priority_for_extension(extension: &str) -> i64 {
    match extension {
        "pdf" => 50,
        "docx" | "pptx" | "xlsx" => 45,
        "jpg" | "jpeg" | "tif" | "tiff" | "png" | "webp" | "heic" | "heif" => 40,
        _ => 0,
    }
}

fn object_extension(object: &ContextObject) -> Option<String> {
    path_extension(Path::new(&object.source.external_id))
}

fn path_extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|value| value.to_str())
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty())
}

fn normalized_budget(budget: Option<usize>) -> usize {
    budget
        .unwrap_or(DEFAULT_EXTRACT_BUDGET)
        .clamp(1, MAX_EXTRACT_BUDGET)
}

fn truncate_chars(value: &str, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

fn current_file_modified_at(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .map(system_time_to_epoch_ms)
}

fn system_time_to_epoch_ms(value: SystemTime) -> u64 {
    value
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn merge_json_object(base: Value, key: &str, value: Value) -> Value {
    let mut map = match base {
        Value::Object(map) => map,
        _ => Map::new(),
    };
    map.insert(key.to_string(), value);
    Value::Object(map)
}

fn merge_content_extraction(media: Value, attributes: Value) -> Value {
    let mut media_map = match media {
        Value::Object(map) => map,
        _ => Map::new(),
    };
    let mut extraction_map = match media_map.remove("contentExtraction") {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    };
    if let Value::Object(attributes) = attributes {
        extraction_map.extend(attributes);
    }
    media_map.insert(
        "contentExtraction".to_string(),
        Value::Object(extraction_map),
    );
    Value::Object(media_map)
}

fn ocr_text_from_media(media: &Value) -> Option<String> {
    media
        .get("contentExtraction")
        .and_then(|value| value.get("ocr"))
        .and_then(|value| value.get("text"))
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}

fn set_json_object_key(base: Value, key: &str, value: Value) -> Value {
    merge_json_object(base, key, value)
}

fn attributes_have_gps(value: &Value) -> bool {
    value
        .get("image")
        .and_then(|image| image.get("gps"))
        .is_some()
        || value.get("gps").is_some()
}

pub(crate) fn set_run_state(
    registry: &ExtractRunRegistry,
    source_id: &str,
    update: impl FnOnce(Option<ExtractRunState>) -> ExtractRunState,
) -> ContextdResult<()> {
    let mut registry = registry.lock().map_err(|_| {
        ContextdError::retryable("contextd extraction run registry lock was poisoned")
    })?;
    let previous = registry.remove(source_id);
    registry.insert(source_id.to_string(), update(previous));
    Ok(())
}

impl ContextdService {
    pub fn start_extract_source(
        &self,
        source_id: String,
        budget: Option<usize>,
    ) -> ContextdResult<String> {
        self.ensure_level(&source_id, PermissionLevel::Content)?;
        let run_id = new_id("extract-run");
        let db_path = self.index_path().ok_or_else(|| {
            ContextdError::new("background extraction requires a file-backed context index")
        })?;
        let previous_summary = {
            let registry = self.extract_runs()?;
            match registry.get(&source_id) {
                Some(state)
                    if matches!(state.status, ExtractRunStatus::Queued | ExtractRunStatus::Running) =>
                {
                    return Err(ContextdError::retryable(format!(
                        "extraction run is already active for source {source_id}"
                    )));
                }
                Some(state) => state.last_summary.clone(),
                None => None,
            }
        };

        let queued_state = ExtractRunState {
            run_id: run_id.clone(),
            source_id: source_id.clone(),
            status: ExtractRunStatus::Queued,
            started_at: epoch_ms(),
            completed_at: None,
            last_summary: previous_summary,
            error: None,
        };
        {
            let mut registry = self.extract_runs()?;
            registry.insert(source_id.clone(), queued_state);
        }

        let registry = Arc::clone(&self.extract_run_registry);
        let thread_source_id = source_id.clone();
        let thread_run_id = run_id.clone();
        thread::spawn(move || {
            let _ = set_run_state(&registry, &thread_source_id, |previous| ExtractRunState {
                run_id: thread_run_id.clone(),
                source_id: thread_source_id.clone(),
                status: ExtractRunStatus::Running,
                started_at: previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or_else(epoch_ms),
                completed_at: None,
                last_summary: previous.and_then(|state| state.last_summary),
                error: None,
            });

            let result = ContextdService::open(db_path)
                .and_then(|service| extract_source(&service, &thread_source_id, budget));
            let completed_at = epoch_ms();
            let final_run_id = thread_run_id.clone();
            let final_source_id = thread_source_id.clone();
            let _ = set_run_state(&registry, &thread_source_id, move |previous| {
                let started_at = previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or(completed_at);
                match result {
                    Ok(summary) => ExtractRunState {
                        run_id: final_run_id.clone(),
                        source_id: final_source_id.clone(),
                        status: ExtractRunStatus::Completed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: Some(summary),
                        error: None,
                    },
                    Err(error) => ExtractRunState {
                        run_id: final_run_id,
                        source_id: final_source_id,
                        status: ExtractRunStatus::Failed,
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

    pub fn get_extract_status(
        &self,
        source_id: String,
    ) -> ContextdResult<Option<ExtractRunState>> {
        self.ensure_level(&source_id, PermissionLevel::Content)?;
        let registry = self.extract_runs()?;
        Ok(registry.get(&source_id).cloned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::{self, list_context_objects};
    use crate::contextd::file_indexer::{self, FileIndexerCaps, DEFAULT_MAX_DEPTH};
    use crate::contextd::permission_ledger::{self, PermissionGrantRequest, PermissionLevel};
    use crate::contextd::source_registry::{self, SourceInput};
    use exif::{Field, In, Tag, Value as ExifValue};
    use exif::experimental::Writer;
    use serde_json::Value;
    use std::collections::HashMap;
    use std::io::{Cursor, Write};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    static NEXT_TEST_DIR: AtomicU64 = AtomicU64::new(1);

    struct TempFixture {
        root: PathBuf,
    }

    impl TempFixture {
        fn new(label: &str) -> Self {
            let id = NEXT_TEST_DIR.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "adaptive-surface-extractors-{label}-{}-{id}",
                std::process::id()
            ));
            fs::create_dir_all(&root).expect("fixture root should be created");
            Self { root }
        }

        fn write_bytes(&self, relative: &str, contents: &[u8]) -> PathBuf {
            let path = self.root.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).expect("fixture parent should be created");
            }
            fs::write(&path, contents).expect("fixture file should be written");
            path.canonicalize().expect("fixture file should canonicalize")
        }
    }

    impl Drop for TempFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn pdf_extraction_updates_preview_and_fts() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("pdf-happy");
        let pdf_text = format!("{} needlephrase", "alpha ".repeat(420));
        fixture.write_bytes("Long.pdf", &minimal_pdf_bytes(&pdf_text));
        insert_finder_source(
            &service,
            "finder:extract-pdf",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-pdf");

        let enqueued = enqueue_source(&service, "finder:extract-pdf").expect("enqueue should run");
        assert_eq!(enqueued, 1);
        let summary = drain(&service, "finder:extract-pdf", Some(10)).expect("drain should run");

        assert_eq!(summary.processed, 1);
        assert_eq!(summary.succeeded, 1);
        assert_eq!(summary.failed, 0);
        assert_eq!(summary.remaining, 0);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects.len(), 1);
        let object = &objects[0];
        assert_eq!(object.title, "Long.pdf");
        assert_eq!(
            object
                .text_preview
                .as_ref()
                .expect("PDF preview should exist")
                .chars()
                .count(),
            MAX_OBJECT_TEXT_PREVIEW_CHARS
        );
        assert_eq!(
            object.media["contentExtraction"]["pdf"]["pageCount"].as_u64(),
            Some(1)
        );
        assert_eq!(object.provenance.extractor_version, CONTENT_EXTRACTOR_VERSION);
        assert_eq!(object.freshness.extraction_version, CONTENT_EXTRACTOR_VERSION);

        let results = context_index::search_file_context_objects(index.connection(), "needlephrase", 10)
            .expect("FTS search should run");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].title, "Long.pdf");
    }

    #[test]
    fn docx_extraction_updates_text_headings_title_and_fts() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("docx-happy");
        fixture.write_bytes("Plan.docx", &minimal_docx_bytes());
        insert_finder_source(
            &service,
            "finder:extract-docx",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-docx");

        let summary = extract_source(&service, "finder:extract-docx", Some(10))
            .expect("docx extraction should run");

        assert_eq!(summary.enqueued, 1);
        assert_eq!(summary.succeeded, 1);
        assert_eq!(summary.failed, 0);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects.len(), 1);
        let object = &objects[0];
        assert_eq!(object.title, "Quarterly Plan");
        assert!(object
            .text_preview
            .as_deref()
            .unwrap_or_default()
            .contains("docxneedlephrase"));
        assert_eq!(
            object.media["contentExtraction"]["docx"]["headings"],
            json!(["Quarterly Plan", "Execution Notes"])
        );

        let results =
            context_index::search_file_context_objects(index.connection(), "docxneedlephrase", 10)
                .expect("FTS search should run");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].title, "Quarterly Plan");
    }

    #[test]
    fn pptx_extraction_reads_slide_titles_and_notes_in_slide_order() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("pptx-happy");
        fixture.write_bytes("Deck.pptx", &minimal_pptx_bytes());
        insert_finder_source(
            &service,
            "finder:extract-pptx",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-pptx");

        let summary = extract_source(&service, "finder:extract-pptx", Some(10))
            .expect("pptx extraction should run");

        assert_eq!(summary.enqueued, 1);
        assert_eq!(summary.succeeded, 1);
        assert_eq!(summary.failed, 0);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects.len(), 1);
        let object = &objects[0];
        assert_eq!(object.title, "Launch Overview");
        assert_eq!(
            object.media["contentExtraction"]["pptx"]["slide_count"].as_u64(),
            Some(2)
        );
        assert_eq!(
            object.media["contentExtraction"]["pptx"]["slide_titles"],
            json!(["Launch Overview", "Roadmap Details"])
        );
        let text = object.text_preview.as_deref().expect("PPTX preview should exist");
        let slide_one = text.find("Slide 1: Launch Overview").unwrap();
        let note_one = text.find("Slide 1 notes:\nOpening speaker notes").unwrap();
        let slide_two = text.find("Slide 2: Roadmap Details").unwrap();
        let note_two = text.find("Slide 2 notes:\nSecond speaker notes").unwrap();
        assert!(slide_one < note_one);
        assert!(note_one < slide_two);
        assert!(slide_two < note_two);
    }

    #[test]
    fn xlsx_extraction_reads_sheet_names_and_header_row_only() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("xlsx-happy");
        fixture.write_bytes("Workbook.xlsx", &minimal_xlsx_bytes());
        insert_finder_source(
            &service,
            "finder:extract-xlsx",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-xlsx");

        let summary = extract_source(&service, "finder:extract-xlsx", Some(10))
            .expect("xlsx extraction should run");

        assert_eq!(summary.enqueued, 1);
        assert_eq!(summary.succeeded, 1);
        assert_eq!(summary.failed, 0);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects.len(), 1);
        let object = &objects[0];
        let text = object.text_preview.as_deref().expect("XLSX preview should exist");
        assert!(text.contains("Accounts"));
        assert!(text.contains("Pipeline"));
        assert!(text.contains("Customer"));
        assert!(text.contains("Revenue"));
        assert!(text.contains("Status"));
        assert!(!text.contains("rowtwosecret"));
        assert_eq!(
            object.media["contentExtraction"]["xlsx"]["sheet_names"],
            json!(["Accounts", "Pipeline"])
        );
        assert_eq!(
            object.media["contentExtraction"]["xlsx"]["headers_by_sheet"]["Accounts"],
            json!(["Customer", "Revenue"])
        );
        assert_eq!(
            object.media["contentExtraction"]["xlsx"]["headers_by_sheet"]["Pipeline"],
            json!(["Status"])
        );
    }

    #[test]
    fn jpeg_exif_extraction_stores_attributes_and_marks_gps_medium_sensitivity() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("image-exif");
        fixture.write_bytes("Photo.jpg", &jpeg_with_exif_bytes());
        insert_finder_source(
            &service,
            "finder:extract-image",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-image");

        let summary = extract_source(&service, "finder:extract-image", Some(10))
            .expect("image extraction should run");

        assert_eq!(summary.enqueued, 1);
        assert_eq!(summary.succeeded, 1);
        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects.len(), 1);
        let object = &objects[0];
        let image = &object.media["contentExtraction"]["image"];
        assert_eq!(image["dateTimeOriginal"].as_str(), Some("2024:01:02 03:04:05"));
        assert_eq!(image["camera"]["make"].as_str(), Some("AdaptiveCam"));
        assert_eq!(image["camera"]["model"].as_str(), Some("Surface One"));
        assert_eq!(image["dimensions"]["width"].as_u64(), Some(640));
        assert_eq!(image["dimensions"]["height"].as_u64(), Some(480));
        assert_close(image["gps"]["latitude"].as_f64().unwrap(), 59.3333333333);
        assert_close(image["gps"]["longitude"].as_f64().unwrap(), 18.0666666667);
        assert_eq!(object.privacy.sensitivity, "medium");
        assert!(object.text_preview.is_none());
    }

    #[test]
    fn level_one_source_is_refused_before_enqueue() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("denial");
        insert_finder_source(
            &service,
            "finder:extract-denied",
            &fixture.root,
            Some(PermissionLevel::Metadata),
        );

        let error = enqueue_source(&service, "finder:extract-denied")
            .expect_err("metadata-only source should not enqueue content extraction");

        assert!(error.message.contains("permission denied"));
        let index = service.index().expect("index should lock");
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        assert!(audit_events
            .iter()
            .any(|event| event.action == "permission.denied"
                && event.source_id.as_deref() == Some("finder:extract-denied")));
    }

    #[test]
    fn modified_file_after_extraction_is_reenqueued_by_freshness_rule() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("freshness");
        fixture.write_bytes("Fresh.pdf", &minimal_pdf_bytes("first extraction phrase"));
        insert_finder_source(
            &service,
            "finder:extract-freshness",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-freshness");

        let first = extract_source(&service, "finder:extract-freshness", Some(10))
            .expect("first extraction should run");
        assert_eq!(first.succeeded, 1);

        std::thread::sleep(Duration::from_millis(20));
        fixture.write_bytes("Fresh.pdf", &minimal_pdf_bytes("second freshness phrase"));

        let enqueued = enqueue_source(&service, "finder:extract-freshness")
            .expect("fresh file should requeue");
        assert_eq!(enqueued, 1);
        let second = drain(&service, "finder:extract-freshness", Some(10))
            .expect("second extraction should run");
        assert_eq!(second.succeeded, 1);

        let index = service.index().expect("index should lock");
        let results = context_index::search_file_context_objects(
            index.connection(),
            "freshness",
            10,
        )
        .expect("FTS search should run");
        assert_eq!(results.len(), 1);
        assert!(results[0]
            .text_preview
            .as_deref()
            .unwrap_or_default()
            .contains("second freshness phrase"));
    }

    #[test]
    fn corrupt_pdf_retries_fail_without_blocking_other_files() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("failure");
        fixture.write_bytes("Good.pdf", &minimal_pdf_bytes("good extraction phrase"));
        fixture.write_bytes("Bad.pdf", b"not a pdf");
        insert_finder_source(
            &service,
            "finder:extract-failure",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-failure");

        assert_eq!(
            enqueue_source(&service, "finder:extract-failure").expect("enqueue should run"),
            2
        );

        let first = drain(&service, "finder:extract-failure", Some(10))
            .expect("first drain should run");
        assert_eq!(first.succeeded, 1);
        assert_eq!(first.failed, 1);
        assert_eq!(first.remaining, 1);

        let second = drain(&service, "finder:extract-failure", Some(10))
            .expect("second drain should retry bad file");
        assert_eq!(second.processed, 1);
        assert_eq!(second.failed, 1);
        assert_eq!(second.remaining, 1);

        let third = drain(&service, "finder:extract-failure", Some(10))
            .expect("third drain should terminally fail bad file");
        assert_eq!(third.processed, 1);
        assert_eq!(third.failed, 1);
        assert_eq!(third.remaining, 0);

        let states = queue_states_by_title(&service);
        assert_eq!(states["Good.pdf"].0, "succeeded");
        assert_eq!(states["Bad.pdf"].0, "failed");
        assert_eq!(states["Bad.pdf"].1, MAX_EXTRACTION_ATTEMPTS);

        let index = service.index().expect("index should lock");
        let results = context_index::search_file_context_objects(index.connection(), "good", 10)
            .expect("FTS search should run");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].title, "Good.pdf");
    }

    #[test]
    fn malformed_office_zip_fails_without_blocking_other_files() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("office-zip-failure");
        fixture.write_bytes("Good.docx", &minimal_docx_bytes());
        fixture.write_bytes("Bad.docx", b"not a zip archive");
        insert_finder_source(
            &service,
            "finder:extract-office-failure",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-office-failure");

        assert_eq!(
            enqueue_source(&service, "finder:extract-office-failure")
                .expect("enqueue should run"),
            2
        );
        let summary = drain(&service, "finder:extract-office-failure", Some(10))
            .expect("drain should continue after malformed zip");

        assert_eq!(summary.succeeded, 1);
        assert_eq!(summary.failed, 1);
        assert_eq!(summary.remaining, 1);

        let states = queue_states_by_title(&service);
        assert_eq!(states["Quarterly Plan"].0, "succeeded");
        assert_eq!(states["Bad.docx"].0, "queued");
        assert_eq!(states["Bad.docx"].1, 1);

        let index = service.index().expect("index should lock");
        let results =
            context_index::search_file_context_objects(index.connection(), "docxneedlephrase", 10)
                .expect("FTS search should run");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].title, "Quarterly Plan");
    }

    #[test]
    fn drain_budget_reports_remaining_and_later_run_finishes() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("budget");
        fixture.write_bytes("One.pdf", &minimal_pdf_bytes("one budget phrase"));
        fixture.write_bytes("Two.pdf", &minimal_pdf_bytes("two budget phrase"));
        fixture.write_bytes("Three.pdf", &minimal_pdf_bytes("three budget phrase"));
        insert_finder_source(
            &service,
            "finder:extract-budget",
            &fixture.root,
            Some(PermissionLevel::Content),
        );
        index_fixture_source(&service, "finder:extract-budget");

        assert_eq!(
            enqueue_source(&service, "finder:extract-budget").expect("enqueue should run"),
            3
        );
        let first = drain(&service, "finder:extract-budget", Some(1))
            .expect("budgeted drain should run");
        assert_eq!(first.processed, 1);
        assert_eq!(first.succeeded, 1);
        assert_eq!(first.remaining, 2);

        let second = drain(&service, "finder:extract-budget", Some(10))
            .expect("second drain should finish");
        assert_eq!(second.processed, 2);
        assert_eq!(second.succeeded, 2);
        assert_eq!(second.remaining, 0);
    }

    fn index_fixture_source(service: &ContextdService, source_id: &str) {
        file_indexer::index_source_with_caps(
            service,
            source_id,
            FileIndexerCaps {
                max_files: 20,
                max_depth: DEFAULT_MAX_DEPTH,
            },
        )
        .expect("metadata indexing should run before extraction");
    }

    fn insert_finder_source(
        service: &ContextdService,
        source_id: &str,
        root: &Path,
        grant: Option<PermissionLevel>,
    ) {
        let mut index = service.index().expect("index should lock");
        source_registry::create_source(
            index.connection(),
            SourceInput {
                id: Some(source_id.to_string()),
                adapter: "finder".to_string(),
                label: "Extraction Fixture Root".to_string(),
                kind: "local".to_string(),
                root_uri: Some(root.to_string_lossy().to_string()),
                health: "available".to_string(),
                config: Value::Null,
            },
        )
        .expect("source should insert");

        if let Some(level) = grant {
            permission_ledger::grant(
                index.connection_mut(),
                PermissionGrantRequest {
                    source_id: source_id.to_string(),
                    level,
                    scope: json!({ "paths": [root.to_string_lossy().to_string()] }),
                    granted_via: Some("unit-test".to_string()),
                },
            )
            .expect("grant should insert");
        }
    }

    fn queue_states_by_title(service: &ContextdService) -> HashMap<String, (String, usize)> {
        let index = service.index().expect("index should lock");
        let mut statement = index
            .connection()
            .prepare(
                "select o.title, q.state, q.attempts
                 from extraction_queue q
                 join context_objects o on o.id = q.object_id
                 order by o.title asc",
            )
            .expect("queue state query should prepare");
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)? as usize,
                ))
            })
            .expect("queue state should query");
        let mut states = HashMap::new();
        for row in rows {
            let (title, state, attempts) = row.expect("queue row should load");
            states.insert(title, (state, attempts));
        }
        states
    }

    fn minimal_docx_bytes() -> Vec<u8> {
        office_zip_bytes(&[
            (
                "[Content_Types].xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>"#,
            ),
            (
                "docProps/core.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>Core Fallback Title</dc:title>
</cp:coreProperties>"#,
            ),
            (
                "word/document.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Quarterly Plan</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Body text with docxneedlephrase inside the document.</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading 2"/></w:pPr>
      <w:r><w:t>Execution Notes</w:t></w:r>
    </w:p>
  </w:body>
</w:document>"#,
            ),
        ])
    }

    fn minimal_pptx_bytes() -> Vec<u8> {
        office_zip_bytes(&[
            (
                "[Content_Types].xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>"#,
            ),
            (
                "docProps/core.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>Fallback Deck Title</dc:title>
</cp:coreProperties>"#,
            ),
            (
                "ppt/slides/slide1.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:p><a:r><a:t>Launch Overview</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>"#,
            ),
            (
                "ppt/slides/slide2.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:nvPr/></p:nvSpPr>
      <p:txBody><a:p><a:r><a:t>Roadmap Details</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>"#,
            ),
            (
                "ppt/notesSlides/notesSlide1.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Opening speaker notes</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>"#,
            ),
            (
                "ppt/notesSlides/notesSlide2.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Second speaker notes</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>"#,
            ),
        ])
    }

    fn minimal_xlsx_bytes() -> Vec<u8> {
        office_zip_bytes(&[
            (
                "[Content_Types].xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>"#,
            ),
            (
                "xl/workbook.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Accounts" sheetId="1" r:id="rId1"/>
    <sheet name="Pipeline" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>"#,
            ),
            (
                "xl/_rels/workbook.xml.rels",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
</Relationships>"#,
            ),
            (
                "xl/sharedStrings.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <si><t>Customer</t></si>
  <si><t>Revenue</t></si>
  <si><t>rowtwosecret</t></si>
  <si><t>Status</t></si>
</sst>"#,
            ),
            (
                "xl/worksheets/sheet1.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>1</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>2</v></c>
    </row>
  </sheetData>
</worksheet>"#,
            ),
            (
                "xl/worksheets/sheet2.xml",
                r#"<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>3</v></c>
    </row>
  </sheetData>
</worksheet>"#,
            ),
        ])
    }

    fn office_zip_bytes(entries: &[(&str, &str)]) -> Vec<u8> {
        let cursor = Cursor::new(Vec::new());
        let mut writer = ZipWriter::new(cursor);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        for (name, contents) in entries {
            writer
                .start_file(*name, options)
                .expect("zip entry should start");
            writer
                .write_all(contents.as_bytes())
                .expect("zip entry should write");
        }
        writer
            .finish()
            .expect("zip should finish")
            .into_inner()
    }

    fn minimal_pdf_bytes(text: &str) -> Vec<u8> {
        let escaped = escape_pdf_literal(text);
        let stream = format!("BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET");
        let objects = vec![
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_string(),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
            format!("<< /Length {} >>\nstream\n{}\nendstream", stream.len(), stream),
        ];

        let mut output = String::from("%PDF-1.4\n");
        let mut offsets = Vec::new();
        for (index, object) in objects.iter().enumerate() {
            offsets.push(output.as_bytes().len());
            output.push_str(&format!("{} 0 obj\n{}\nendobj\n", index + 1, object));
        }
        let xref_offset = output.as_bytes().len();
        output.push_str("xref\n0 6\n0000000000 65535 f \n");
        for offset in offsets {
            output.push_str(&format!("{offset:010} 00000 n \n"));
        }
        output.push_str(&format!(
            "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n"
        ));
        output.into_bytes()
    }

    fn escape_pdf_literal(value: &str) -> String {
        value
            .chars()
            .flat_map(|character| match character {
                '(' | ')' | '\\' => vec!['\\', character],
                _ => vec![character],
            })
            .collect()
    }

    fn jpeg_with_exif_bytes() -> Vec<u8> {
        let fields = vec![
            Field {
                tag: Tag::Make,
                ifd_num: In::PRIMARY,
                value: ExifValue::Ascii(vec![b"AdaptiveCam".to_vec()]),
            },
            Field {
                tag: Tag::Model,
                ifd_num: In::PRIMARY,
                value: ExifValue::Ascii(vec![b"Surface One".to_vec()]),
            },
            Field {
                tag: Tag::DateTimeOriginal,
                ifd_num: In::PRIMARY,
                value: ExifValue::Ascii(vec![b"2024:01:02 03:04:05".to_vec()]),
            },
            Field {
                tag: Tag::PixelXDimension,
                ifd_num: In::PRIMARY,
                value: ExifValue::Long(vec![640]),
            },
            Field {
                tag: Tag::PixelYDimension,
                ifd_num: In::PRIMARY,
                value: ExifValue::Long(vec![480]),
            },
            Field {
                tag: Tag::GPSLatitudeRef,
                ifd_num: In::PRIMARY,
                value: ExifValue::Ascii(vec![b"N".to_vec()]),
            },
            Field {
                tag: Tag::GPSLatitude,
                ifd_num: In::PRIMARY,
                value: ExifValue::Rational(vec![
                    (59, 1).into(),
                    (20, 1).into(),
                    (0, 1).into(),
                ]),
            },
            Field {
                tag: Tag::GPSLongitudeRef,
                ifd_num: In::PRIMARY,
                value: ExifValue::Ascii(vec![b"E".to_vec()]),
            },
            Field {
                tag: Tag::GPSLongitude,
                ifd_num: In::PRIMARY,
                value: ExifValue::Rational(vec![
                    (18, 1).into(),
                    (4, 1).into(),
                    (0, 1).into(),
                ]),
            },
        ];

        let mut writer = Writer::new();
        for field in &fields {
            writer.push_field(field);
        }
        let mut buffer = Cursor::new(Vec::new());
        writer
            .write(&mut buffer, false)
            .expect("EXIF payload should encode");
        let tiff = buffer.into_inner();
        let payload_len = tiff.len() + b"Exif\0\0".len();
        let segment_len = u16::try_from(payload_len + 2).expect("fixture EXIF segment should fit");

        let mut jpeg = vec![
            0xff,
            0xd8,
            0xff,
            0xe1,
            (segment_len >> 8) as u8,
            (segment_len & 0xff) as u8,
        ];
        jpeg.extend_from_slice(b"Exif\0\0");
        jpeg.extend_from_slice(&tiff);
        jpeg.extend_from_slice(&[0xff, 0xd9]);
        jpeg
    }

    fn assert_close(actual: f64, expected: f64) {
        assert!(
            (actual - expected).abs() < 0.000_001,
            "expected {actual} to be close to {expected}"
        );
    }
}
