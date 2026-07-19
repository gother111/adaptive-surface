use super::audit_log::{self, AuditEventInput};
use super::context_index::{self, sqlite_error, ContextObject};
use super::extractors::{MAX_FTS_TEXT_CHARS, MAX_INPUT_FILE_BYTES, MAX_OBJECT_TEXT_PREVIEW_CHARS};
use super::file_indexer;
use super::permission_ledger::PermissionLevel;
use super::{epoch_ms, new_id, ContextdError, ContextdResult, ContextdService};
use crate::providers::vision_ocr_bridge;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use reqwest::blocking::{Client, Response};
use reqwest::redirect::Policy;
use reqwest::Url;
use rusqlite::types::Type;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, Metadata, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

pub const OCR_PROTOCOL_VERSION: &str = "ocr.v1";
pub const OCR_PROVIDER_SETTING: &str = "ocr.provider";
pub const UNLIMITED_OCR_MODEL_ID: &str = "baidu/Unlimited-OCR";
pub const UNLIMITED_OCR_MODEL_REVISION: &str =
    "ee63731b6461c8afcdcc7b15352e7d2ffecc2ead";
pub const APPLE_VISION_MODEL_ID: &str = "com.apple.Vision.VNRecognizeTextRequest";
pub const APPLE_VISION_MODEL_REVISION: &str = "accurate-auto-language-v1";
pub const DEFAULT_WORKER_BASE_URL: &str = "http://127.0.0.1:11436/";
pub const DEFAULT_OCR_BUDGET: usize = 10;
pub const MAX_OCR_BUDGET: usize = 100;
pub const MAX_OCR_PAGES: usize = 100;
pub const MAX_OCR_OUTPUT_CHARS: usize = 250_000;
const MAX_WORKER_RESPONSE_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CandidateReadError {
    Unavailable,
    TooLarge,
    Failed,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum OcrProviderSelection {
    Disabled,
    AppleVision,
    UnlimitedOcr,
}

impl OcrProviderSelection {
    fn as_str(self) -> &'static str {
        match self {
            Self::Disabled => "disabled",
            Self::AppleVision => "apple-vision",
            Self::UnlimitedOcr => "unlimited-ocr",
        }
    }

    fn parse(value: &str) -> Self {
        match value.trim() {
            "disabled" => Self::Disabled,
            "apple-vision" => Self::AppleVision,
            "unlimited-ocr" => Self::UnlimitedOcr,
            _ => Self::UnlimitedOcr,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OcrLayerStatus {
    pub configured_provider: OcrProviderSelection,
    pub active_provider: Option<String>,
    pub state: String,
    pub protocol_version: String,
    pub endpoint: String,
    pub model_id: Option<String>,
    pub model_revision: Option<String>,
    pub worker_model_loaded: bool,
    pub fallback_provider: Option<String>,
    pub one_shot_multi_page_enabled: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OcrRunSummary {
    pub selected: usize,
    pub processed: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub fallbacks: usize,
    pub skipped_existing_text: usize,
    pub skipped_too_large: usize,
    pub skipped_untrusted: usize,
    pub remaining: usize,
    pub duration_ms: u64,
}

impl OcrRunSummary {
    fn empty() -> Self {
        Self {
            selected: 0,
            processed: 0,
            succeeded: 0,
            failed: 0,
            fallbacks: 0,
            skipped_existing_text: 0,
            skipped_too_large: 0,
            skipped_untrusted: 0,
            remaining: 0,
            duration_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum OcrRunStatus {
    Queued,
    Running,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OcrRunState {
    pub run_id: String,
    pub source_id: String,
    pub status: OcrRunStatus,
    pub started_at: u64,
    pub completed_at: Option<u64>,
    pub last_summary: Option<OcrRunSummary>,
    pub error: Option<String>,
}

pub type OcrRunRegistry = Arc<Mutex<HashMap<String, OcrRunState>>>;

pub fn new_run_registry() -> OcrRunRegistry {
    Arc::new(Mutex::new(HashMap::new()))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkerStatus {
    protocol_version: String,
    provider: String,
    ready: bool,
    model_loaded: bool,
    model_id: String,
    model_revision: String,
    runtime_version: String,
    inference_mode: String,
    one_shot_multi_page_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkerOcrRequest {
    protocol_version: String,
    mime_type: String,
    data_base64: String,
    max_pages: usize,
    max_output_chars: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OcrPage {
    pub page_number: usize,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OcrDocument {
    pub protocol_version: String,
    pub provider: String,
    pub model_id: String,
    pub model_revision: String,
    pub pages: Vec<OcrPage>,
    pub duration_ms: u64,
    pub warnings: Vec<String>,
    pub peak_rss_mb: Option<f64>,
}

trait OcrProvider: Send + Sync {
    fn recognize(
        &self,
        path: &Path,
        bytes: &[u8],
        mime_type: &str,
    ) -> ContextdResult<OcrDocument>;
}

struct AppleVisionProvider;

impl OcrProvider for AppleVisionProvider {
    fn recognize(
        &self,
        path: &Path,
        _bytes: &[u8],
        _mime_type: &str,
    ) -> ContextdResult<OcrDocument> {
        let extension = path.extension().and_then(|value| value.to_str()).unwrap_or("bin");
        let temporary_path = std::env::temp_dir().join(format!(
            "adaptive-surface-ocr-{}.{extension}",
            new_id("vision-input")
        ));
        let staged = (|| -> ContextdResult<()> {
            let mut temporary_file = std::fs::OpenOptions::new();
            temporary_file.write(true).create_new(true).mode(0o600);
            let mut temporary_file = temporary_file.open(&temporary_path).map_err(|error| {
                ContextdError::retryable(format!("could not stage OCR input: {error}"))
            })?;
            temporary_file.write_all(_bytes).map_err(|error| {
                ContextdError::retryable(format!("could not stage OCR input: {error}"))
            })?;
            Ok(())
        })();
        let result = staged.and_then(|_| vision_ocr_bridge::recognize_json(&temporary_path, MAX_OCR_PAGES));
        let _ = fs::remove_file(&temporary_path);
        let json = result?;
        let document: OcrDocument = serde_json::from_str(&json)
            .map_err(|error| ContextdError::new(format!("Vision OCR returned an invalid ocr.v1 response: {error}")))?;
        validate_document(document)
    }
}

#[derive(Clone)]
struct MlxUnlimitedOcrProvider {
    base_url: Url,
}

impl MlxUnlimitedOcrProvider {
    fn configured() -> ContextdResult<Self> {
        let configured = std::env::var("ADAPTIVE_SURFACE_OCR_BASE_URL")
            .unwrap_or_else(|_| DEFAULT_WORKER_BASE_URL.to_string());
        Ok(Self {
            base_url: validate_loopback_base_url(&configured)?,
        })
    }

    fn endpoint(&self, path: &str) -> ContextdResult<Url> {
        self.base_url
            .join(path)
            .map_err(|error| ContextdError::new(format!("could not construct OCR worker endpoint: {error}")))
    }

    fn status(&self) -> ContextdResult<WorkerStatus> {
        let response = worker_client(Duration::from_secs(3))?
            .get(self.endpoint("v1/status")?)
            .send()
            .map_err(|error| ContextdError::retryable(format!("Unlimited OCR worker is unavailable: {error}")))?;
        let status: WorkerStatus = parse_worker_response(response, 64 * 1024)?;
        validate_worker_status(status)
    }
}

impl OcrProvider for MlxUnlimitedOcrProvider {
    fn recognize(
        &self,
        _path: &Path,
        bytes: &[u8],
        mime_type: &str,
    ) -> ContextdResult<OcrDocument> {
        let request = WorkerOcrRequest {
            protocol_version: OCR_PROTOCOL_VERSION.to_string(),
            mime_type: mime_type.to_string(),
            data_base64: BASE64_STANDARD.encode(bytes),
            max_pages: MAX_OCR_PAGES,
            max_output_chars: MAX_OCR_OUTPUT_CHARS,
        };
        let response = worker_client(Duration::from_secs(30 * 60))?
            .post(self.endpoint("v1/ocr")?)
            .json(&request)
            .send()
            .map_err(|error| ContextdError::retryable(format!("Unlimited OCR request failed: {error}")))?;
        let document: OcrDocument = parse_worker_response(response, MAX_WORKER_RESPONSE_BYTES)?;
        let document = validate_document(document)?;
        if document.provider != "unlimited-ocr"
            || document.model_id != UNLIMITED_OCR_MODEL_ID
            || document.model_revision != UNLIMITED_OCR_MODEL_REVISION
        {
            return Err(ContextdError::new(
                "Unlimited OCR worker returned an unapproved model identity",
            ));
        }
        Ok(document)
    }
}

fn worker_client(timeout: Duration) -> ContextdResult<Client> {
    Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(2))
        .timeout(timeout)
        .build()
        .map_err(|error| ContextdError::new(format!("could not construct OCR worker client: {error}")))
}

fn parse_worker_response<T: for<'de> Deserialize<'de>>(
    response: Response,
    max_bytes: u64,
) -> ContextdResult<T> {
    if !response.status().is_success() {
        return Err(ContextdError::retryable(format!(
            "OCR worker returned HTTP {}",
            response.status().as_u16()
        )));
    }
    let mut bytes = Vec::new();
    response
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| ContextdError::retryable(format!("could not read OCR worker response: {error}")))?;
    if bytes.len() as u64 > max_bytes {
        return Err(ContextdError::new("OCR worker response exceeded the bounded response size"));
    }
    serde_json::from_slice(&bytes)
        .map_err(|error| ContextdError::new(format!("OCR worker returned invalid typed JSON: {error}")))
}

fn validate_worker_status(status: WorkerStatus) -> ContextdResult<WorkerStatus> {
    if status.protocol_version != OCR_PROTOCOL_VERSION
        || status.provider != "unlimited-ocr"
        || status.model_id != UNLIMITED_OCR_MODEL_ID
        || status.model_revision != UNLIMITED_OCR_MODEL_REVISION
        || status.runtime_version != "0.6.5"
        || status.inference_mode != "per-page"
        || status.one_shot_multi_page_enabled
    {
        return Err(ContextdError::new(
            "Unlimited OCR worker identity or protocol did not match the approved contract",
        ));
    }
    if !status.ready {
        return Err(ContextdError::retryable("Unlimited OCR worker reported that it is not ready"));
    }
    Ok(status)
}

fn validate_document(mut document: OcrDocument) -> ContextdResult<OcrDocument> {
    if document.protocol_version != OCR_PROTOCOL_VERSION {
        return Err(ContextdError::new("OCR provider returned an unsupported protocol version"));
    }
    if document.pages.len() > MAX_OCR_PAGES {
        return Err(ContextdError::new("OCR provider exceeded the page limit"));
    }
    let mut seen = HashSet::new();
    let mut output_chars = 0usize;
    for page in &mut document.pages {
        if page.page_number == 0
            || page.page_number > MAX_OCR_PAGES
            || !seen.insert(page.page_number)
        {
            return Err(ContextdError::new("OCR provider returned invalid page numbering"));
        }
        page.text = sanitize_ocr_text(&page.text, MAX_OCR_OUTPUT_CHARS.saturating_sub(output_chars));
        output_chars += page.text.chars().count();
        if output_chars > MAX_OCR_OUTPUT_CHARS {
            return Err(ContextdError::new("OCR provider exceeded the output character limit"));
        }
    }
    document.pages.sort_by_key(|page| page.page_number);
    document.warnings = document
        .warnings
        .into_iter()
        .map(|warning| sanitize_ocr_text(&warning, 500))
        .take(10)
        .collect();
    Ok(document)
}

fn validate_loopback_base_url(value: &str) -> ContextdResult<Url> {
    let mut url = Url::parse(value)
        .map_err(|error| ContextdError::new(format!("OCR worker URL is invalid: {error}")))?;
    if url.scheme() != "http"
        || url.username() != ""
        || url.password().is_some()
        || !matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "::1"))
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(ContextdError::new(
            "OCR worker URL must be an unauthenticated loopback HTTP endpoint",
        ));
    }
    if !url.path().ends_with('/') {
        url.set_path(&format!("{}/", url.path()));
    }
    Ok(url)
}

#[derive(Debug, Clone)]
struct OcrCandidate {
    object: ContextObject,
    path: PathBuf,
    existing_fts: Option<String>,
    had_prior_ocr: bool,
}

fn ocr_source(
    service: &ContextdService,
    source_id: &str,
    budget: Option<usize>,
) -> ContextdResult<OcrRunSummary> {
    let started = Instant::now();
    service.ensure_level(source_id, PermissionLevel::Content)?;
    let selection = configured_selection(service)?;
    if selection == OcrProviderSelection::Disabled {
        return Err(ContextdError::new("local OCR is disabled in Settings"));
    }
    let target_version = target_version(selection);
    let budget = budget.unwrap_or(DEFAULT_OCR_BUDGET).clamp(1, MAX_OCR_BUDGET);
    let source = {
        let index = service.index()?;
        super::source_registry::get_source(index.connection(), source_id)?
    };
    let root = file_indexer::resolve_source_root(&source)?;
    let (candidates, skipped_existing_text, skipped_untrusted) =
        pending_candidates(service, source_id, &target_version, budget, &root)?;
    let mut summary = OcrRunSummary::empty();
    summary.selected = candidates.len();
    summary.skipped_existing_text = skipped_existing_text;
    summary.skipped_untrusted = skipped_untrusted;

    let apple = AppleVisionProvider;
    let unlimited = MlxUnlimitedOcrProvider::configured();
    for candidate in candidates {
        service.ensure_level(source_id, PermissionLevel::Content)?;
        let candidate_id = candidate.object.id.clone();
        summary.processed += 1;
        let (bytes, metadata) = match read_bounded_candidate(&candidate.path) {
            Ok(value) => value,
            Err(CandidateReadError::TooLarge) => {
                let source_modified_at = fs::metadata(&candidate.path)
                    .ok()
                    .and_then(|metadata| metadata.modified().ok())
                    .map(system_time_to_epoch_ms);
                match mark_ocr_terminal_skip(
                    service,
                    &candidate,
                    selection,
                    target_version.as_str(),
                    source_modified_at,
                ) {
                    Ok(()) => summary.skipped_too_large += 1,
                    Err(_) => {
                        summary.failed += 1;
                        record_ocr_failure(
                            service,
                            source_id,
                            &candidate.object.id,
                            "file-too-large-raced",
                        )?;
                    }
                }
                continue;
            }
            Err(CandidateReadError::Unavailable) => {
                summary.failed += 1;
                record_ocr_failure(service, source_id, &candidate.object.id, "file-unavailable")?;
                continue;
            }
            Err(CandidateReadError::Failed) => {
                summary.failed += 1;
                record_ocr_failure(service, source_id, &candidate.object.id, "file-read-failed")?;
                continue;
            }
        };
        let mime_type = mime_type_for_path(&candidate.path);
        let unlimited_provider = unlimited
            .as_ref()
            .ok()
            .map(|provider| provider as &dyn OcrProvider);
        let result = recognize_with_fallback(
            selection,
            unlimited_provider,
            &apple,
            &candidate.path,
            &bytes,
            mime_type,
        );
        match result {
            Ok((document, used_fallback)) => {
                if used_fallback {
                    summary.fallbacks += 1;
                }
                let modified_at = metadata.modified().ok().map(system_time_to_epoch_ms);
                match apply_ocr(
                    service,
                    candidate,
                    document,
                    selection,
                    used_fallback,
                    modified_at,
                ) {
                    Ok(()) => summary.succeeded += 1,
                    Err(_) => {
                        summary.failed += 1;
                        record_ocr_failure(service, source_id, &candidate_id, "stale-or-raced")?;
                    }
                }
            }
            Err(_) => {
                summary.failed += 1;
                record_ocr_failure(service, source_id, &candidate.object.id, "providers-failed")?;
            }
        }
    }

    summary.remaining = count_pending_candidates(service, source_id, &target_version)?;
    summary.duration_ms = started.elapsed().as_millis() as u64;
    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "ocr.run".to_string(),
            object_id: None,
            source_id: Some(source_id.to_string()),
            details: json!({
                "protocolVersion": OCR_PROTOCOL_VERSION,
                "configuredProvider": selection.as_str(),
                "summary": summary,
            }),
        },
    )?;
    Ok(summary)
}

fn recognize_with_fallback(
    selection: OcrProviderSelection,
    unlimited: Option<&dyn OcrProvider>,
    apple: &dyn OcrProvider,
    path: &Path,
    bytes: &[u8],
    mime_type: &str,
) -> ContextdResult<(OcrDocument, bool)> {
    match selection {
        OcrProviderSelection::Disabled => Err(ContextdError::new("local OCR is disabled")),
        OcrProviderSelection::AppleVision => apple
            .recognize(path, bytes, mime_type)
            .map(|document| (document, false)),
        OcrProviderSelection::UnlimitedOcr => {
            if let Some(unlimited) = unlimited {
                if let Ok(document) = unlimited.recognize(path, bytes, mime_type) {
                    return Ok((document, false));
                }
            }
            apple
                .recognize(path, bytes, mime_type)
                .map(|document| (document, true))
        }
    }
}

fn pending_candidates(
    service: &ContextdService,
    source_id: &str,
    target_version: &str,
    limit: usize,
    root: &Path,
) -> ContextdResult<(Vec<OcrCandidate>, usize, usize)> {
    let query_limit = (limit.clamp(1, MAX_OCR_BUDGET) * 8).min(800);
    let index = service.index()?;
    let mut statement = index
        .connection()
        .prepare(
            "select o.json_payload, f.text_preview
             from context_objects o
             left join context_fts f on f.object_id = o.id
             where o.kind = 'file'
               and o.adapter = 'finder'
               and o.extension in ('pdf','jpg','jpeg','png','tif','tiff','webp','heic','heif')
               and (
                 json_extract(o.json_payload, '$.source.permissionScope.sourceId') = ?1
               )
             order by coalesce(o.modified_at, 0) desc, o.title asc
             limit ?2",
        )
        .map_err(sqlite_error("could not prepare pending OCR query"))?;
    let rows = statement
        .query_map(params![source_id, query_limit as i64], |row| {
            let payload = row.get::<_, String>(0)?;
            let object = serde_json::from_str::<ContextObject>(&payload).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(0, Type::Text, Box::new(error))
            })?;
            Ok((object, row.get::<_, Option<String>>(1)?))
        })
        .map_err(sqlite_error("could not query pending OCR objects"))?;

    let mut candidates = Vec::new();
    let mut skipped_existing_text = 0usize;
    let mut skipped_untrusted = 0usize;
    for row in rows {
        let (object, existing_fts) =
            row.map_err(sqlite_error("could not read pending OCR object"))?;
        let path = PathBuf::from(&object.source.external_id);
        if !path_is_inside_root(&path, root) {
            skipped_untrusted += 1;
            continue;
        }
        let had_prior_ocr = ocr_metadata(&object).is_some();
        if ocr_is_current(&object, target_version) {
            continue;
        }
        if path_extension(&path).as_deref() == Some("pdf")
            && !had_prior_ocr
            && object
                .text_preview
                .as_deref()
                .map(str::trim)
                .map(|text| text.chars().count() >= 80)
                .unwrap_or(false)
        {
            skipped_existing_text += 1;
            continue;
        }
        candidates.push(OcrCandidate {
            object,
            path,
            existing_fts,
            had_prior_ocr,
        });
        if candidates.len() >= limit {
            break;
        }
    }
    Ok((candidates, skipped_existing_text, skipped_untrusted))
}

fn count_pending_candidates(
    service: &ContextdService,
    source_id: &str,
    target_version: &str,
) -> ContextdResult<usize> {
    let index = service.index()?;
    index
        .connection()
        .query_row(
            "select count(*)
             from context_objects o
             where o.kind = 'file'
               and o.adapter = 'finder'
               and o.extension in ('pdf','jpg','jpeg','png','tif','tiff','webp','heic','heif')
               and json_extract(o.json_payload, '$.source.permissionScope.sourceId') = ?1
               and coalesce(json_extract(o.json_payload, '$.media.contentExtraction.ocr.version'), '') != ?2",
            params![source_id, target_version],
            |row| row.get::<_, i64>(0),
        )
        .map(|count| count.max(0) as usize)
        .map_err(sqlite_error("could not count pending OCR objects"))
}

fn path_is_inside_root(path: &Path, root: &Path) -> bool {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return false;
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return false;
    }
    let Ok(canonical_path) = path.canonicalize() else {
        return false;
    };
    canonical_path.starts_with(root) && canonical_path != root
}

fn read_bounded_candidate(path: &Path) -> Result<(Vec<u8>, Metadata), CandidateReadError> {
    let mut options = OpenOptions::new();
    options.read(true).custom_flags(libc::O_NOFOLLOW);
    let file = options.open(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            CandidateReadError::Unavailable
        } else {
            CandidateReadError::Failed
        }
    })?;
    let metadata = file.metadata().map_err(|_| CandidateReadError::Failed)?;
    if !metadata.is_file() {
        return Err(CandidateReadError::Unavailable);
    }
    if metadata.len() > MAX_INPUT_FILE_BYTES {
        return Err(CandidateReadError::TooLarge);
    }
    let mut bytes = Vec::with_capacity(metadata.len().min(MAX_INPUT_FILE_BYTES) as usize);
    file.take(MAX_INPUT_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| CandidateReadError::Failed)?;
    if bytes.len() as u64 > MAX_INPUT_FILE_BYTES {
        return Err(CandidateReadError::TooLarge);
    }
    Ok((bytes, metadata))
}

fn apply_ocr(
    service: &ContextdService,
    candidate: OcrCandidate,
    document: OcrDocument,
    requested_provider: OcrProviderSelection,
    fallback: bool,
    source_modified_at: Option<u64>,
) -> ContextdResult<()> {
    let now = epoch_ms();
    let mut object = candidate.object;
    let expected_modified_at = object.time.modified_at;
    let expected_source_updated_at = object.freshness.source_updated_at;
    let expected_last_verified_at = object.freshness.last_verified_at;
    let current_modified_at = fs::metadata(&candidate.path)
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .map(system_time_to_epoch_ms);
    let prior_ocr = ocr_metadata(&object).cloned();
    let prior_base_fts = prior_ocr
        .as_ref()
        .and_then(|metadata| metadata.get("baseFtsText"))
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let base_fts = prior_base_fts.or_else(|| {
        (!candidate.had_prior_ocr)
            .then(|| candidate.existing_fts.clone())
            .flatten()
    });
    let combined_text = document
        .pages
        .iter()
        .map(|page| page.text.trim())
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    if !combined_text.is_empty() || candidate.had_prior_ocr {
        object.text_preview = Some(truncate_chars(&combined_text, MAX_OBJECT_TEXT_PREVIEW_CHARS));
    }
    let version = ocr_version(&document.provider, &document.model_revision);
    object.media = merge_ocr_metadata(
        object.media,
        json!({
            "version": version,
            "protocolVersion": OCR_PROTOCOL_VERSION,
            "requestedProvider": requested_provider.as_str(),
            "provider": document.provider,
            "modelId": document.model_id,
            "modelRevision": document.model_revision,
            "pageCount": document.pages.len(),
            "text": truncate_chars(&combined_text, MAX_FTS_TEXT_CHARS),
            "processedAt": now,
            "sourceModifiedAt": source_modified_at,
            "fallback": fallback,
            "warnings": document.warnings,
            "durationMs": document.duration_ms,
            "baseFtsText": base_fts.clone(),
        }),
    );
    object.freshness.last_verified_at = Some(now);
    if let Some(source_modified_at) = source_modified_at {
        object.freshness.source_updated_at = Some(source_modified_at);
        object.time.modified_at = Some(source_modified_at);
    }
    object.retrieval.embedding_ids.clear();
    object.freshness.embedding_version = None;
    let evidence_label = format!(
        "local OCR text extracted by {} behind the content permission gate",
        document.provider
    );
    if let Some(evidence) = object
        .provenance
        .evidence
        .iter_mut()
        .find(|evidence| evidence.kind == "ocr-extraction")
    {
        evidence.label = evidence_label;
        evidence.uri = object.source.uri.clone();
        evidence.snippet = None;
    } else {
        object.provenance.evidence.push(super::ContextEvidence {
            kind: "ocr-extraction".to_string(),
            label: evidence_label,
            uri: object.source.uri.clone(),
            snippet: None,
        });
    }

    let mut fts_payload = object.retrieval.lexical_tokens.clone();
    fts_payload.push(object.title.clone());
    if let Some(existing) = base_fts
            .as_deref()
            .map(str::trim)
            .filter(|text| !text.is_empty())
    {
        fts_payload.push(truncate_chars(existing, MAX_FTS_TEXT_CHARS));
    }
    if !combined_text.is_empty() {
        fts_payload.push(truncate_chars(&combined_text, MAX_FTS_TEXT_CHARS));
    }

    let mut index = service.index()?;
    let Some(current) = context_index::get_context_object_by_id(index.connection(), &object.id)? else {
        return Err(ContextdError::retryable("OCR object disappeared before apply"));
    };
    if current.source.external_id != object.source.external_id
        || current.time.modified_at != expected_modified_at
        || current.freshness.source_updated_at != expected_source_updated_at
        || current.freshness.last_verified_at != expected_last_verified_at
        || current_modified_at != source_modified_at
    {
        return Err(ContextdError::retryable("OCR object changed while inference was running"));
    }
    context_index::delete_embedding_rows_for_object_ids(
        index.connection(),
        &[object.id.clone()],
    )?;
    context_index::upsert_context_object(index.connection_mut(), object.clone(), &fts_payload)?;
    let source_id = object_source_id(&object);
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "ocr.file.completed".to_string(),
            object_id: Some(object.id),
            source_id,
            details: json!({
                "protocolVersion": OCR_PROTOCOL_VERSION,
                "provider": document.provider,
                "modelId": document.model_id,
                "modelRevision": document.model_revision,
                "pageCount": document.pages.len(),
                "fallback": fallback,
                "textStored": !combined_text.is_empty(),
            }),
        },
    )?;
    Ok(())
}

fn mark_ocr_terminal_skip(
    service: &ContextdService,
    candidate: &OcrCandidate,
    requested_provider: OcrProviderSelection,
    target_version: &str,
    source_modified_at: Option<u64>,
) -> ContextdResult<()> {
    let now = epoch_ms();
    let current_modified_at = fs::metadata(&candidate.path)
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .map(system_time_to_epoch_ms);
    if current_modified_at != source_modified_at {
        return Err(ContextdError::retryable(
            "OCR file changed while applying the bounded-size skip",
        ));
    }
    let mut index = service.index()?;
    let Some(mut object) = context_index::get_context_object_by_id(
        index.connection(),
        &candidate.object.id,
    )? else {
        return Err(ContextdError::retryable("OCR object disappeared before applying the size skip"));
    };
    if object.source.external_id != candidate.object.source.external_id
        || object.time.modified_at != candidate.object.time.modified_at
        || object.freshness.source_updated_at != candidate.object.freshness.source_updated_at
        || object.freshness.last_verified_at != candidate.object.freshness.last_verified_at
    {
        return Err(ContextdError::retryable("OCR object changed while applying the size skip"));
    }
    object.media = merge_ocr_metadata(
        object.media,
        json!({
            "version": target_version,
            "protocolVersion": OCR_PROTOCOL_VERSION,
            "requestedProvider": requested_provider.as_str(),
            "provider": "none",
            "modelId": Value::Null,
            "modelRevision": Value::Null,
            "pageCount": 0,
            "text": "",
            "processedAt": now,
            "sourceModifiedAt": source_modified_at,
            "status": "skipped-too-large",
            "fallback": false,
            "warnings": ["File exceeded the local OCR input limit."],
            "durationMs": 0,
        }),
    );
    object.freshness.last_verified_at = Some(now);
    let mut fts_payload = object.retrieval.lexical_tokens.clone();
    fts_payload.push(object.title.clone());
    if let Some(existing) = candidate
        .existing_fts
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
    {
        fts_payload.push(truncate_chars(existing, MAX_FTS_TEXT_CHARS));
    }
    context_index::upsert_context_object(index.connection_mut(), object.clone(), &fts_payload)?;
    let object_id = object.id.clone();
    let source_id = object_source_id(&object);
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "ocr.file.skipped".to_string(),
            object_id: Some(object_id),
            source_id,
            details: json!({
                "protocolVersion": OCR_PROTOCOL_VERSION,
                "category": "file-too-large",
                "targetVersion": target_version,
            }),
        },
    )?;
    Ok(())
}

fn record_ocr_failure(
    service: &ContextdService,
    source_id: &str,
    object_id: &str,
    category: &str,
) -> ContextdResult<()> {
    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "ocr.file.failed".to_string(),
            object_id: Some(object_id.to_string()),
            source_id: Some(source_id.to_string()),
            details: json!({ "category": category, "protocolVersion": OCR_PROTOCOL_VERSION }),
        },
    )?;
    Ok(())
}

fn configured_selection(service: &ContextdService) -> ContextdResult<OcrProviderSelection> {
    let index = service.index()?;
    Ok(context_index::get_context_setting(index.connection(), OCR_PROVIDER_SETTING)?
        .as_deref()
        .map(OcrProviderSelection::parse)
        .unwrap_or(OcrProviderSelection::UnlimitedOcr))
}

fn target_version(selection: OcrProviderSelection) -> String {
    match selection {
        OcrProviderSelection::Disabled => "disabled".to_string(),
        OcrProviderSelection::AppleVision => {
            ocr_version("apple-vision", APPLE_VISION_MODEL_REVISION)
        }
        OcrProviderSelection::UnlimitedOcr => {
            ocr_version("unlimited-ocr", UNLIMITED_OCR_MODEL_REVISION)
        }
    }
}

fn ocr_version(provider: &str, revision: &str) -> String {
    format!("{OCR_PROTOCOL_VERSION}:{provider}:{revision}")
}

fn ocr_metadata(object: &ContextObject) -> Option<&Value> {
    object
        .media
        .get("contentExtraction")
        .and_then(|value| value.get("ocr"))
}

fn ocr_is_current(object: &ContextObject, target_version: &str) -> bool {
    let Some(metadata) = ocr_metadata(object) else {
        return false;
    };
    if metadata.get("version").and_then(Value::as_str) != Some(target_version) {
        return false;
    }
    let processed_modified = metadata.get("sourceModifiedAt").and_then(Value::as_u64);
    match (processed_modified, object.time.modified_at.or(object.freshness.source_updated_at)) {
        (Some(processed), Some(current)) => processed >= current,
        (_, None) => true,
        (None, Some(_)) => false,
    }
}

fn merge_ocr_metadata(media: Value, ocr: Value) -> Value {
    let mut media_map = match media {
        Value::Object(map) => map,
        _ => Map::new(),
    };
    let mut extraction_map = match media_map.remove("contentExtraction") {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    };
    extraction_map.insert("ocr".to_string(), ocr);
    media_map.insert(
        "contentExtraction".to_string(),
        Value::Object(extraction_map),
    );
    Value::Object(media_map)
}

fn sanitize_ocr_text(value: &str, max_chars: usize) -> String {
    value
        .chars()
        .filter(|character| {
            !character.is_control() || matches!(character, '\n' | '\r' | '\t')
        })
        .take(max_chars)
        .collect::<String>()
        .replace("\r\n", "\n")
        .replace('\r', "\n")
}

fn truncate_chars(value: &str, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

fn path_extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|value| value.to_str())
        .map(str::trim)
        .map(|value| value.to_ascii_lowercase())
        .filter(|value| !value.is_empty())
}

fn mime_type_for_path(path: &Path) -> &'static str {
    match path_extension(path).as_deref() {
        Some("pdf") => "application/pdf",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("tif" | "tiff") => "image/tiff",
        Some("webp") => "image/webp",
        Some("heic" | "heif") => "image/heic",
        _ => "application/octet-stream",
    }
}

fn object_source_id(object: &ContextObject) -> Option<String> {
    object
        .source
        .permission_scope
        .get("sourceId")
        .and_then(Value::as_str)
        .or_else(|| object.retrieval.rank_hints.get("sourceId").and_then(Value::as_str))
        .map(ToOwned::to_owned)
}

fn system_time_to_epoch_ms(value: SystemTime) -> u64 {
    value
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn set_run_state(
    registry: &OcrRunRegistry,
    source_id: &str,
    update: impl FnOnce(Option<OcrRunState>) -> OcrRunState,
) -> ContextdResult<()> {
    let mut registry = registry
        .lock()
        .map_err(|_| ContextdError::retryable("contextd OCR run registry lock was poisoned"))?;
    let previous = registry.remove(source_id);
    registry.insert(source_id.to_string(), update(previous));
    Ok(())
}

impl ContextdService {
    pub(crate) fn ocr_runs(
        &self,
    ) -> ContextdResult<MutexGuard<'_, HashMap<String, OcrRunState>>> {
        self.ocr_run_registry
            .lock()
            .map_err(|_| ContextdError::retryable("contextd OCR run registry lock was poisoned"))
    }

    pub fn get_ocr_status(&self) -> ContextdResult<OcrLayerStatus> {
        let configured_provider = configured_selection(self)?;
        if configured_provider == OcrProviderSelection::Disabled {
            return Ok(OcrLayerStatus {
                configured_provider,
                active_provider: None,
                state: "disabled".to_string(),
                protocol_version: OCR_PROTOCOL_VERSION.to_string(),
                endpoint: DEFAULT_WORKER_BASE_URL.to_string(),
                model_id: None,
                model_revision: None,
                worker_model_loaded: false,
                fallback_provider: None,
                one_shot_multi_page_enabled: false,
                message: "Local OCR is disabled. Existing OCR text remains local and searchable.".to_string(),
            });
        }
        if configured_provider == OcrProviderSelection::AppleVision {
            return Ok(OcrLayerStatus {
                configured_provider,
                active_provider: Some("apple-vision".to_string()),
                state: "ready".to_string(),
                protocol_version: OCR_PROTOCOL_VERSION.to_string(),
                endpoint: "in-process".to_string(),
                model_id: Some(APPLE_VISION_MODEL_ID.to_string()),
                model_revision: Some(APPLE_VISION_MODEL_REVISION.to_string()),
                worker_model_loaded: false,
                fallback_provider: None,
                one_shot_multi_page_enabled: false,
                message: "Apple Vision OCR is ready in process. Files and text stay on this Mac.".to_string(),
            });
        }

        match MlxUnlimitedOcrProvider::configured().and_then(|provider| {
            let endpoint = provider.base_url.to_string();
            provider.status().map(|status| (endpoint, status))
        }) {
            Ok((endpoint, status)) => Ok(OcrLayerStatus {
                configured_provider,
                active_provider: Some("unlimited-ocr".to_string()),
                state: "ready".to_string(),
                protocol_version: status.protocol_version,
                endpoint,
                model_id: Some(status.model_id),
                model_revision: Some(status.model_revision),
                worker_model_loaded: status.model_loaded,
                fallback_provider: Some("apple-vision".to_string()),
                one_shot_multi_page_enabled: false,
                message: "Unlimited OCR is ready through the pinned local MLX worker. PDFs are processed one page at a time; Apple Vision remains the automatic fallback.".to_string(),
            }),
            Err(_) => Ok(OcrLayerStatus {
                configured_provider,
                active_provider: Some("apple-vision".to_string()),
                state: "fallback".to_string(),
                protocol_version: OCR_PROTOCOL_VERSION.to_string(),
                endpoint: DEFAULT_WORKER_BASE_URL.to_string(),
                model_id: Some(APPLE_VISION_MODEL_ID.to_string()),
                model_revision: Some(APPLE_VISION_MODEL_REVISION.to_string()),
                worker_model_loaded: false,
                fallback_provider: Some("apple-vision".to_string()),
                one_shot_multi_page_enabled: false,
                message: "The MLX worker is not ready, so OCR will use Apple Vision locally and retry Unlimited OCR on the next run.".to_string(),
            }),
        }
    }

    pub fn set_ocr_provider(
        &self,
        provider: OcrProviderSelection,
    ) -> ContextdResult<OcrLayerStatus> {
        let index = self.index()?;
        context_index::upsert_context_setting(
            index.connection(),
            OCR_PROVIDER_SETTING,
            provider.as_str(),
            epoch_ms(),
        )?;
        drop(index);
        self.get_ocr_status()
    }

    pub fn start_ocr_source(
        &self,
        source_id: String,
        budget: Option<usize>,
    ) -> ContextdResult<String> {
        self.ensure_level(&source_id, PermissionLevel::Content)?;
        if configured_selection(self)? == OcrProviderSelection::Disabled {
            return Err(ContextdError::new("local OCR is disabled in Settings"));
        }
        let run_id = new_id("ocr-run");
        let db_path = self.index_path().ok_or_else(|| {
            ContextdError::new("background OCR requires a file-backed context index")
        })?;
        let previous_summary = {
            let registry = self.ocr_runs()?;
            match registry.get(&source_id) {
                Some(state) if matches!(state.status, OcrRunStatus::Queued | OcrRunStatus::Running) => {
                    return Err(ContextdError::retryable(format!(
                        "OCR run is already active for source {source_id}"
                    )));
                }
                Some(state) => state.last_summary.clone(),
                None => None,
            }
        };
        {
            let mut registry = self.ocr_runs()?;
            registry.insert(
                source_id.clone(),
                OcrRunState {
                    run_id: run_id.clone(),
                    source_id: source_id.clone(),
                    status: OcrRunStatus::Queued,
                    started_at: epoch_ms(),
                    completed_at: None,
                    last_summary: previous_summary,
                    error: None,
                },
            );
        }

        let registry = Arc::clone(&self.ocr_run_registry);
        let thread_source_id = source_id.clone();
        let thread_run_id = run_id.clone();
        thread::spawn(move || {
            let _ = set_run_state(&registry, &thread_source_id, |previous| OcrRunState {
                run_id: thread_run_id.clone(),
                source_id: thread_source_id.clone(),
                status: OcrRunStatus::Running,
                started_at: previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or_else(epoch_ms),
                completed_at: None,
                last_summary: previous.and_then(|state| state.last_summary),
                error: None,
            });
            let result = ContextdService::open(db_path)
                .and_then(|service| ocr_source(&service, &thread_source_id, budget));
            let completed_at = epoch_ms();
            let _ = set_run_state(&registry, &thread_source_id, |previous| {
                let started_at = previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or(completed_at);
                match result {
                    Ok(summary) => OcrRunState {
                        run_id: thread_run_id.clone(),
                        source_id: thread_source_id.clone(),
                        status: OcrRunStatus::Completed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: Some(summary),
                        error: None,
                    },
                    Err(error) => OcrRunState {
                        run_id: thread_run_id.clone(),
                        source_id: thread_source_id.clone(),
                        status: OcrRunStatus::Failed,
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

    pub fn get_ocr_run_status(
        &self,
        source_id: String,
    ) -> ContextdResult<Option<OcrRunState>> {
        self.ensure_level(&source_id, PermissionLevel::Content)?;
        let registry = self.ocr_runs()?;
        Ok(registry.get(&source_id).cloned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FixtureProvider {
        result: ContextdResult<OcrDocument>,
    }

    impl OcrProvider for FixtureProvider {
        fn recognize(
            &self,
            _path: &Path,
            _bytes: &[u8],
            _mime_type: &str,
        ) -> ContextdResult<OcrDocument> {
            self.result.clone()
        }
    }

    fn fixture_document(provider: &str) -> OcrDocument {
        OcrDocument {
            protocol_version: OCR_PROTOCOL_VERSION.to_string(),
            provider: provider.to_string(),
            model_id: "fixture".to_string(),
            model_revision: "fixture-v1".to_string(),
            pages: vec![OcrPage {
                page_number: 1,
                text: "Invoice 4827".to_string(),
            }],
            duration_ms: 2,
            warnings: vec![],
            peak_rss_mb: None,
        }
    }

    #[test]
    fn worker_url_accepts_only_plain_loopback_http() {
        assert!(validate_loopback_base_url("http://127.0.0.1:11436").is_ok());
        assert!(validate_loopback_base_url("http://localhost:11436/").is_ok());
        assert!(validate_loopback_base_url("https://127.0.0.1:11436").is_err());
        assert!(validate_loopback_base_url("http://example.com:11436").is_err());
        assert!(validate_loopback_base_url("http://user@127.0.0.1:11436").is_err());
    }

    #[test]
    fn unlimited_failure_falls_back_to_apple_vision() {
        let unlimited = FixtureProvider {
            result: Err(ContextdError::retryable("offline")),
        };
        let apple = FixtureProvider {
            result: Ok(fixture_document("apple-vision")),
        };
        let (document, fallback) = recognize_with_fallback(
            OcrProviderSelection::UnlimitedOcr,
            Some(&unlimited),
            &apple,
            Path::new("fixture.png"),
            b"fixture",
            "image/png",
        )
        .expect("Apple fallback should complete");
        assert!(fallback);
        assert_eq!(document.provider, "apple-vision");
    }

    #[test]
    fn typed_response_rejects_unknown_fields_and_invalid_pages() {
        let json = r#"{
          "protocolVersion":"ocr.v1",
          "provider":"unlimited-ocr",
          "modelId":"baidu/Unlimited-OCR",
          "modelRevision":"fixture",
          "pages":[],
          "durationMs":1,
          "warnings":[],
          "peakRssMb":null,
          "execute":"rm -rf"
        }"#;
        assert!(serde_json::from_str::<OcrDocument>(json).is_err());

        let mut document = fixture_document("fixture");
        document.pages.push(OcrPage {
            page_number: 1,
            text: "duplicate".to_string(),
        });
        assert!(validate_document(document).is_err());
    }

    #[test]
    fn text_sanitizer_removes_untrusted_controls_and_obeys_cap() {
        assert_eq!(sanitize_ocr_text("ab\0c\nxyz", 5), "abc\nx");
    }
}
