use super::audit_log::{self, AuditEventInput};
use super::context_index::{self, ContextObject};
use super::permission_ledger::PermissionLevel;
use super::{epoch_ms, new_id, ContextdError, ContextdResult, ContextdService};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

pub const DEFAULT_ENRICH_LIMIT: usize = 500;
pub const MAX_ENRICH_LIMIT: usize = 2000;
pub const SPOTLIGHT_EXTRACTOR_VERSION: &str = "spotlight-v1";

const MDLS_ATTRIBUTES: [&str; 6] = [
    "kMDItemLastUsedDate",
    "kMDItemContentType",
    "kMDItemContentTypeTree",
    "kMDItemTitle",
    "kMDItemAuthors",
    "kMDItemDisplayName",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EnrichRunSummary {
    pub selected: usize,
    pub enriched: usize,
    pub skipped: usize,
    pub failed: usize,
    pub duration_ms: u64,
}

impl EnrichRunSummary {
    fn empty() -> Self {
        Self {
            selected: 0,
            enriched: 0,
            skipped: 0,
            failed: 0,
            duration_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum EnrichRunStatus {
    Queued,
    Running,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EnrichRunState {
    pub run_id: String,
    pub source_id: String,
    pub status: EnrichRunStatus,
    pub started_at: u64,
    pub completed_at: Option<u64>,
    pub last_summary: Option<EnrichRunSummary>,
    pub error: Option<String>,
}

pub type EnrichRunRegistry = Arc<Mutex<HashMap<String, EnrichRunState>>>;

pub fn new_run_registry() -> EnrichRunRegistry {
    Arc::new(Mutex::new(HashMap::new()))
}

pub trait SpotlightClient: Send + Sync {
    fn mdls(&self, path: &Path) -> ContextdResult<String>;
}

pub struct SystemSpotlight;

impl SpotlightClient for SystemSpotlight {
    fn mdls(&self, path: &Path) -> ContextdResult<String> {
        let mut command = Command::new("/usr/bin/mdls");
        for attribute in MDLS_ATTRIBUTES {
            command.arg("-name").arg(attribute);
        }
        let output = command.arg(path).output().map_err(|error| {
            ContextdError::retryable(format!(
                "could not invoke /usr/bin/mdls for {}: {error}",
                path.display()
            ))
        })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(ContextdError::retryable(format!(
                "mdls failed for {}: {}",
                path.display(),
                stderr.trim()
            )));
        }

        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpotlightMetadata {
    pub last_used_at: Option<u64>,
    pub content_type: Option<String>,
    pub content_type_tree: Vec<String>,
    pub title: Option<String>,
    pub authors: Vec<String>,
    pub display_name: Option<String>,
}

impl SpotlightMetadata {
    #[cfg(test)]
    fn empty() -> Self {
        Self {
            last_used_at: None,
            content_type: None,
            content_type_tree: Vec::new(),
            title: None,
            authors: Vec::new(),
            display_name: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum MdlsValue {
    Null,
    Scalar(String),
    Array(Vec<String>),
}

pub fn parse_mdls_output(output: &str) -> SpotlightMetadata {
    let values = parse_mdls_values(output);
    SpotlightMetadata {
        last_used_at: values
            .get("kMDItemLastUsedDate")
            .and_then(mdls_value_as_scalar)
            .and_then(parse_mdls_date_to_epoch_ms),
        content_type: values
            .get("kMDItemContentType")
            .and_then(mdls_value_as_scalar)
            .filter(|value| !value.trim().is_empty()),
        content_type_tree: values
            .get("kMDItemContentTypeTree")
            .map(mdls_value_as_array)
            .unwrap_or_default(),
        title: values
            .get("kMDItemTitle")
            .and_then(mdls_value_as_scalar)
            .filter(|value| !value.trim().is_empty()),
        authors: values
            .get("kMDItemAuthors")
            .map(mdls_value_as_array)
            .unwrap_or_default(),
        display_name: values
            .get("kMDItemDisplayName")
            .and_then(mdls_value_as_scalar)
            .filter(|value| !value.trim().is_empty()),
    }
}

fn parse_mdls_values(output: &str) -> HashMap<String, MdlsValue> {
    let lines = output.lines().collect::<Vec<_>>();
    let mut values = HashMap::new();
    let mut index = 0usize;

    while index < lines.len() {
        let line = lines[index].trim();
        index += 1;
        if line.is_empty() {
            continue;
        }

        let Some((key, raw_value)) = line.split_once(" = ") else {
            continue;
        };
        let raw_value = raw_value.trim();
        if raw_value == "(" {
            let mut items = Vec::new();
            while index < lines.len() {
                let item_line = lines[index].trim();
                index += 1;
                if item_line == ")" {
                    break;
                }
                if let Some(item) = parse_mdls_array_item(item_line) {
                    items.push(item);
                }
            }
            values.insert(key.to_string(), MdlsValue::Array(items));
            continue;
        }

        values.insert(key.to_string(), parse_mdls_scalar(raw_value));
    }

    values
}

fn parse_mdls_scalar(raw_value: &str) -> MdlsValue {
    let value = raw_value.trim().trim_end_matches(',').trim();
    if value == "(null)" {
        return MdlsValue::Null;
    }
    if value.starts_with('(') && value.ends_with(')') {
        let inner = value.trim_start_matches('(').trim_end_matches(')');
        let items = inner
            .split(',')
            .filter_map(parse_mdls_array_item)
            .collect::<Vec<_>>();
        return MdlsValue::Array(items);
    }
    MdlsValue::Scalar(parse_mdls_string(value))
}

fn parse_mdls_array_item(raw_value: &str) -> Option<String> {
    let value = raw_value.trim().trim_end_matches(',').trim();
    if value.is_empty() || value == "(null)" {
        return None;
    }
    Some(parse_mdls_string(value)).filter(|item| !item.trim().is_empty())
}

fn parse_mdls_string(raw_value: &str) -> String {
    let value = raw_value.trim();
    if !(value.starts_with('"') && value.ends_with('"') && value.len() >= 2) {
        return value.to_string();
    }

    let mut decoded = String::new();
    let mut escaped = false;
    for character in value[1..value.len() - 1].chars() {
        if escaped {
            match character {
                'n' => decoded.push('\n'),
                'r' => decoded.push('\r'),
                't' => decoded.push('\t'),
                '"' => decoded.push('"'),
                '\\' => decoded.push('\\'),
                other => decoded.push(other),
            }
            escaped = false;
            continue;
        }
        if character == '\\' {
            escaped = true;
        } else {
            decoded.push(character);
        }
    }
    if escaped {
        decoded.push('\\');
    }
    decoded
}

fn mdls_value_as_scalar(value: &MdlsValue) -> Option<String> {
    match value {
        MdlsValue::Scalar(value) => Some(value.clone()),
        MdlsValue::Array(values) => values.first().cloned(),
        MdlsValue::Null => None,
    }
}

fn mdls_value_as_array(value: &MdlsValue) -> Vec<String> {
    match value {
        MdlsValue::Array(values) => values.clone(),
        MdlsValue::Scalar(value) if !value.trim().is_empty() => vec![value.clone()],
        MdlsValue::Scalar(_) | MdlsValue::Null => Vec::new(),
    }
}

pub fn parse_mdls_date_to_epoch_ms(value: String) -> Option<u64> {
    let mut parts = value.split_whitespace();
    let date = parts.next()?;
    let time = parts.next()?;
    let offset = parts.next()?;
    if parts.next().is_some() {
        return None;
    }

    let mut date_parts = date.split('-');
    let year = date_parts.next()?.parse::<i32>().ok()?;
    let month = date_parts.next()?.parse::<u32>().ok()?;
    let day = date_parts.next()?.parse::<u32>().ok()?;
    if date_parts.next().is_some() {
        return None;
    }

    let mut time_parts = time.split(':');
    let hour = time_parts.next()?.parse::<i64>().ok()?;
    let minute = time_parts.next()?.parse::<i64>().ok()?;
    let second = time_parts.next()?.parse::<i64>().ok()?;
    if time_parts.next().is_some() {
        return None;
    }

    let offset_seconds = parse_timezone_offset_seconds(offset)?;
    let days = days_from_civil(year, month, day);
    let local_seconds = days
        .checked_mul(86_400)?
        .checked_add(hour.checked_mul(3_600)?)?
        .checked_add(minute.checked_mul(60)?)?
        .checked_add(second)?;
    let utc_seconds = local_seconds.checked_sub(offset_seconds)?;
    u64::try_from(utc_seconds.checked_mul(1000)?).ok()
}

fn parse_timezone_offset_seconds(offset: &str) -> Option<i64> {
    if offset.len() != 5 {
        return None;
    }
    let sign = match &offset[0..1] {
        "+" => 1_i64,
        "-" => -1_i64,
        _ => return None,
    };
    let hours = offset[1..3].parse::<i64>().ok()?;
    let minutes = offset[3..5].parse::<i64>().ok()?;
    if hours > 23 || minutes > 59 {
        return None;
    }
    Some(sign * (hours * 3_600 + minutes * 60))
}

fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let adjusted_year = year - i32::from(month <= 2);
    let era = if adjusted_year >= 0 {
        adjusted_year
    } else {
        adjusted_year - 399
    } / 400;
    let year_of_era = adjusted_year - era * 400;
    let month_prime = month as i32 + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * month_prime + 2) / 5 + day as i32 - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era as i64 * 146_097 + day_of_era as i64 - 719_468
}

pub fn enrich_source(
    service: &ContextdService,
    source_id: &str,
    limit: Option<usize>,
) -> ContextdResult<EnrichRunSummary> {
    enrich_source_with_client(service, source_id, limit, &SystemSpotlight)
}

pub(crate) fn enrich_source_with_client(
    service: &ContextdService,
    source_id: &str,
    limit: Option<usize>,
    client: &dyn SpotlightClient,
) -> ContextdResult<EnrichRunSummary> {
    let started = Instant::now();
    service.ensure_level(source_id, PermissionLevel::Metadata)?;

    let bounded_limit = limit
        .unwrap_or(DEFAULT_ENRICH_LIMIT)
        .clamp(1, MAX_ENRICH_LIMIT);
    let candidates = {
        let index = service.index()?;
        context_index::file_context_objects_pending_extractor(
            index.connection(),
            source_id,
            SPOTLIGHT_EXTRACTOR_VERSION,
            bounded_limit,
        )?
    };

    let mut summary = EnrichRunSummary::empty();
    summary.selected = candidates.len();

    for object in candidates {
        let path = PathBuf::from(&object.source.external_id);
        if !path.exists() {
            summary.skipped += 1;
            continue;
        }

        let raw_metadata = match client.mdls(&path) {
            Ok(output) => output,
            Err(_) => {
                summary.failed += 1;
                continue;
            }
        };
        let metadata = parse_mdls_output(&raw_metadata);
        let (object, fts_tokens) = merge_spotlight_metadata(object, metadata);
        let mut index = service.index()?;
        context_index::upsert_context_object(index.connection_mut(), object, &fts_tokens)?;
        summary.enriched += 1;
    }

    summary.duration_ms = started.elapsed().as_millis() as u64;
    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "enrich.run".to_string(),
            object_id: None,
            source_id: Some(source_id.to_string()),
            details: json!(summary),
        },
    )?;

    Ok(summary)
}

fn merge_spotlight_metadata(
    mut object: ContextObject,
    metadata: SpotlightMetadata,
) -> (ContextObject, Vec<String>) {
    let now = epoch_ms();
    if let Some(title) = metadata.title.as_ref().filter(|title| !title.trim().is_empty()) {
        object.title = title.trim().to_string();
    }
    if let Some(last_used_at) = metadata.last_used_at {
        object.time.last_used_at = Some(last_used_at);
    }

    object.entities = merge_json_object(
        object.entities,
        "spotlight",
        json!({
            "authors": metadata.authors,
        }),
    );
    object.media = merge_json_object(
        object.media,
        "spotlight",
        json!({
            "contentType": metadata.content_type,
            "contentTypeTree": metadata.content_type_tree,
        }),
    );
    object.retrieval.rank_hints = merge_json_object(
        object.retrieval.rank_hints,
        "spotlight",
        json!({
            "lastUsedAt": object.time.last_used_at,
            "contentType": object.media["spotlight"]["contentType"].clone(),
            "contentTypeTree": object.media["spotlight"]["contentTypeTree"].clone(),
            "title": metadata.title,
            "authors": object.entities["spotlight"]["authors"].clone(),
            "displayName": metadata.display_name,
            "enrichedAt": now,
        }),
    );

    let mut fts_tokens = object.retrieval.lexical_tokens.clone();
    push_tokens(&object.title, &mut fts_tokens);
    push_tokens(
        object
            .retrieval
            .rank_hints
            .get("spotlight")
            .and_then(|value| value.get("displayName"))
            .and_then(Value::as_str)
            .unwrap_or_default(),
        &mut fts_tokens,
    );
    push_json_tokens(&object.entities["spotlight"]["authors"], &mut fts_tokens);
    push_json_tokens(&object.media["spotlight"]["contentType"], &mut fts_tokens);
    push_json_tokens(&object.media["spotlight"]["contentTypeTree"], &mut fts_tokens);
    object.retrieval.lexical_tokens = fts_tokens.clone();

    object.provenance.extractor_version = SPOTLIGHT_EXTRACTOR_VERSION.to_string();
    object.freshness.extraction_version = SPOTLIGHT_EXTRACTOR_VERSION.to_string();
    object.freshness.last_verified_at = Some(now);
    if !object
        .provenance
        .evidence
        .iter()
        .any(|evidence| evidence.kind == "spotlight-mdls")
    {
        object.provenance.evidence.push(super::ContextEvidence {
            kind: "spotlight-mdls".to_string(),
            label: "enriched with macOS Spotlight metadata".to_string(),
            uri: object.source.uri.clone(),
            snippet: None,
        });
    }

    (object, fts_tokens)
}

fn merge_json_object(base: Value, key: &str, value: Value) -> Value {
    let mut map = match base {
        Value::Object(map) => map,
        _ => Map::new(),
    };
    map.insert(key.to_string(), value);
    Value::Object(map)
}

fn push_json_tokens(value: &Value, tokens: &mut Vec<String>) {
    match value {
        Value::String(value) => push_tokens(value, tokens),
        Value::Array(values) => {
            for value in values {
                push_json_tokens(value, tokens);
            }
        }
        _ => {}
    }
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

pub(crate) fn set_run_state(
    registry: &EnrichRunRegistry,
    source_id: &str,
    update: impl FnOnce(Option<EnrichRunState>) -> EnrichRunState,
) -> ContextdResult<()> {
    let mut registry = registry.lock().map_err(|_| {
        ContextdError::retryable("contextd enrichment run registry lock was poisoned")
    })?;
    let previous = registry.remove(source_id);
    registry.insert(source_id.to_string(), update(previous));
    Ok(())
}

impl ContextdService {
    pub fn start_enrich_source(
        &self,
        source_id: String,
        limit: Option<usize>,
    ) -> ContextdResult<String> {
        self.ensure_level(&source_id, PermissionLevel::Metadata)?;
        let run_id = new_id("enrich-run");
        let db_path = self.index_path().ok_or_else(|| {
            ContextdError::new("background enrichment requires a file-backed context index")
        })?;
        let previous_summary = {
            let registry = self.enrich_runs()?;
            match registry.get(&source_id) {
                Some(state)
                    if matches!(state.status, EnrichRunStatus::Queued | EnrichRunStatus::Running) =>
                {
                    return Err(ContextdError::retryable(format!(
                        "enrichment run is already active for source {source_id}"
                    )));
                }
                Some(state) => state.last_summary.clone(),
                None => None,
            }
        };

        let queued_state = EnrichRunState {
            run_id: run_id.clone(),
            source_id: source_id.clone(),
            status: EnrichRunStatus::Queued,
            started_at: epoch_ms(),
            completed_at: None,
            last_summary: previous_summary,
            error: None,
        };
        {
            let mut registry = self.enrich_runs()?;
            registry.insert(source_id.clone(), queued_state);
        }

        let registry = Arc::clone(&self.enrich_run_registry);
        let thread_source_id = source_id.clone();
        let thread_run_id = run_id.clone();
        thread::spawn(move || {
            let _ = set_run_state(&registry, &thread_source_id, |previous| EnrichRunState {
                run_id: thread_run_id.clone(),
                source_id: thread_source_id.clone(),
                status: EnrichRunStatus::Running,
                started_at: previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or_else(epoch_ms),
                completed_at: None,
                last_summary: previous.and_then(|state| state.last_summary),
                error: None,
            });

            let result = ContextdService::open(db_path)
                .and_then(|service| enrich_source(&service, &thread_source_id, limit));
            let completed_at = epoch_ms();
            let final_run_id = thread_run_id.clone();
            let final_source_id = thread_source_id.clone();
            let _ = set_run_state(&registry, &thread_source_id, move |previous| {
                let started_at = previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or(completed_at);
                match result {
                    Ok(summary) => EnrichRunState {
                        run_id: final_run_id.clone(),
                        source_id: final_source_id.clone(),
                        status: EnrichRunStatus::Completed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: Some(summary),
                        error: None,
                    },
                    Err(error) => EnrichRunState {
                        run_id: final_run_id,
                        source_id: final_source_id,
                        status: EnrichRunStatus::Failed,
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

    pub fn get_enrich_status(&self, source_id: String) -> ContextdResult<Option<EnrichRunState>> {
        let registry = self.enrich_runs()?;
        Ok(registry.get(&source_id).cloned())
    }
}

#[cfg(test)]
pub(crate) mod tests_support {
    use super::*;
    use std::sync::MutexGuard;

    #[derive(Clone)]
    pub(crate) struct FixtureSpotlight {
        outputs: Arc<Mutex<HashMap<String, FixtureResult>>>,
        calls: Arc<Mutex<Vec<PathBuf>>>,
    }

    #[derive(Clone)]
    enum FixtureResult {
        Output(String),
        Error(String),
    }

    impl FixtureSpotlight {
        pub(crate) fn new() -> Self {
            Self {
                outputs: Arc::new(Mutex::new(HashMap::new())),
                calls: Arc::new(Mutex::new(Vec::new())),
            }
        }

        pub(crate) fn add_output(&self, path: &Path, output: &str) {
            self.outputs().insert(
                path.to_string_lossy().to_string(),
                FixtureResult::Output(output.to_string()),
            );
        }

        pub(crate) fn add_error(&self, path: &Path, message: &str) {
            self.outputs().insert(
                path.to_string_lossy().to_string(),
                FixtureResult::Error(message.to_string()),
            );
        }

        pub(crate) fn calls(&self) -> Vec<PathBuf> {
            self.calls.lock().expect("fixture calls should lock").clone()
        }

        fn outputs(&self) -> MutexGuard<'_, HashMap<String, FixtureResult>> {
            self.outputs.lock().expect("fixture outputs should lock")
        }
    }

    impl SpotlightClient for FixtureSpotlight {
        fn mdls(&self, path: &Path) -> ContextdResult<String> {
            self.calls
                .lock()
                .expect("fixture calls should lock")
                .push(path.to_path_buf());
            match self
                .outputs()
                .get(&path.to_string_lossy().to_string())
                .cloned()
            {
                Some(FixtureResult::Output(output)) => Ok(output),
                Some(FixtureResult::Error(message)) => Err(ContextdError::retryable(message)),
                None => Err(ContextdError::retryable(format!(
                    "no fixture mdls output for {}",
                    path.display()
                ))),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::tests_support::FixtureSpotlight;
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::{self, list_context_objects};
    use crate::contextd::file_indexer::{self, FileIndexerCaps, DEFAULT_MAX_DEPTH};
    use crate::contextd::permission_ledger::{self, PermissionGrantRequest};
    use crate::contextd::source_registry::{self, SourceInput};
    use serde_json::Value;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_TEST_DIR: AtomicU64 = AtomicU64::new(1);

    struct TempFixture {
        root: PathBuf,
    }

    impl TempFixture {
        fn new(label: &str) -> Self {
            let id = NEXT_TEST_DIR.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "adaptive-surface-spotlight-{label}-{}-{id}",
                std::process::id()
            ));
            fs::create_dir_all(&root).expect("fixture root should be created");
            Self { root }
        }

        fn write(&self, relative: &str, contents: &str) -> PathBuf {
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
    fn parser_handles_dates_arrays_null_and_missing_attributes() {
        let output = r#"
kMDItemLastUsedDate = 2024-01-02 03:04:05 +0000
kMDItemContentType = "com.adobe.pdf"
kMDItemContentTypeTree = (
    "com.adobe.pdf",
    "public.data",
    "public.item"
)
kMDItemTitle = (null)
kMDItemAuthors = (
    "Ada Lovelace",
    "Grace Hopper"
)
kMDItemDisplayName = "Launch Plan.pdf"
"#;

        let metadata = parse_mdls_output(output);

        assert_eq!(metadata.last_used_at, Some(1_704_164_645_000));
        assert_eq!(metadata.content_type.as_deref(), Some("com.adobe.pdf"));
        assert_eq!(
            metadata.content_type_tree,
            vec!["com.adobe.pdf", "public.data", "public.item"]
        );
        assert_eq!(metadata.title, None);
        assert_eq!(metadata.authors, vec!["Ada Lovelace", "Grace Hopper"]);
        assert_eq!(metadata.display_name.as_deref(), Some("Launch Plan.pdf"));

        let missing = parse_mdls_output("kMDItemContentType = (null)\n");
        assert_eq!(missing, SpotlightMetadata::empty());
    }

    #[test]
    fn parser_converts_timezone_offsets_to_utc_epoch_ms() {
        assert_eq!(
            parse_mdls_date_to_epoch_ms("2024-01-02 03:04:05 +0100".to_string()),
            Some(1_704_161_045_000)
        );
        assert_eq!(
            parse_mdls_date_to_epoch_ms("2024-01-02 03:04:05 -0230".to_string()),
            Some(1_704_173_645_000)
        );
        assert_eq!(parse_mdls_date_to_epoch_ms("not a date".to_string()), None);
    }

    #[test]
    fn enrich_happy_path_updates_objects_fts_and_audit() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("happy");
        let path = fixture.write("Alpha Budget.pdf", "not read by spotlight tests");
        insert_finder_source(&service, "finder:spotlight-happy", &fixture.root, true);
        file_indexer::index_source_with_caps(
            &service,
            "finder:spotlight-happy",
            FileIndexerCaps {
                max_files: 10,
                max_depth: DEFAULT_MAX_DEPTH,
            },
        )
        .expect("metadata indexing should run");

        let client = FixtureSpotlight::new();
        client.add_output(
            &path,
            r#"
kMDItemLastUsedDate = 2024-01-02 03:04:05 +0000
kMDItemContentType = "com.adobe.pdf"
kMDItemContentTypeTree = (
    "com.adobe.pdf",
    "public.data",
    "public.item"
)
kMDItemTitle = "Board Launch Budget"
kMDItemAuthors = (
    "Ada Lovelace",
    "Grace Hopper"
)
kMDItemDisplayName = "Alpha Budget.pdf"
"#,
        );

        let summary = enrich_source_with_client(
            &service,
            "finder:spotlight-happy",
            Some(500),
            &client,
        )
        .expect("enrichment should run");

        assert_eq!(summary.selected, 1);
        assert_eq!(summary.enriched, 1);
        assert_eq!(summary.skipped, 0);
        assert_eq!(summary.failed, 0);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects.len(), 1);
        let object = &objects[0];
        assert_eq!(object.title, "Board Launch Budget");
        assert_eq!(object.time.last_used_at, Some(1_704_164_645_000));
        assert_eq!(
            object.media["spotlight"]["contentType"].as_str(),
            Some("com.adobe.pdf")
        );
        assert_eq!(
            object.entities["spotlight"]["authors"][0].as_str(),
            Some("Ada Lovelace")
        );
        assert_eq!(
            object.provenance.extractor_version,
            SPOTLIGHT_EXTRACTOR_VERSION
        );
        assert_eq!(
            object.freshness.extraction_version,
            SPOTLIGHT_EXTRACTOR_VERSION
        );

        let author_results =
            context_index::search_file_context_objects(index.connection(), "lovelace", 10)
                .expect("FTS search should run");
        assert_eq!(author_results.len(), 1);
        assert_eq!(author_results[0].title, "Board Launch Budget");

        let audit_events =
            audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let enrich_audit = audit_events
            .iter()
            .find(|event| event.action == "enrich.run")
            .expect("enrich run audit should exist");
        assert_eq!(enrich_audit.source_id.as_deref(), Some("finder:spotlight-happy"));
        assert_eq!(enrich_audit.details["enriched"].as_u64(), Some(1));
    }

    #[test]
    fn ungranted_source_is_refused_before_client_call() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("denial");
        fixture.write("Denied.txt", "fixture");
        insert_finder_source(&service, "finder:spotlight-denied", &fixture.root, false);
        let client = FixtureSpotlight::new();

        let error = enrich_source_with_client(
            &service,
            "finder:spotlight-denied",
            Some(10),
            &client,
        )
        .expect_err("ungranted source should be denied");

        assert!(error.message.contains("permission denied"));
        assert!(client.calls().is_empty());
    }

    #[test]
    fn one_mdls_failure_does_not_abort_the_run() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("failure");
        let good_path = fixture.write("Good.md", "good");
        let bad_path = fixture.write("Bad.md", "bad");
        insert_finder_source(&service, "finder:spotlight-failure", &fixture.root, true);
        file_indexer::index_source_with_caps(
            &service,
            "finder:spotlight-failure",
            FileIndexerCaps {
                max_files: 10,
                max_depth: DEFAULT_MAX_DEPTH,
            },
        )
        .expect("metadata indexing should run");

        let client = FixtureSpotlight::new();
        client.add_output(
            &good_path,
            r#"
kMDItemLastUsedDate = (null)
kMDItemContentType = "net.daringfireball.markdown"
kMDItemContentTypeTree = (
    "public.text"
)
kMDItemTitle = "Good Spotlight Title"
kMDItemAuthors = (null)
kMDItemDisplayName = "Good.md"
"#,
        );
        client.add_error(&bad_path, "fixture mdls failure");

        let summary = enrich_source_with_client(
            &service,
            "finder:spotlight-failure",
            Some(10),
            &client,
        )
        .expect("enrichment should not abort on one file failure");

        assert_eq!(summary.selected, 2);
        assert_eq!(summary.enriched, 1);
        assert_eq!(summary.failed, 1);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        let good_path = good_path.to_string_lossy().to_string();
        let bad_path = bad_path.to_string_lossy().to_string();
        let good = objects
            .iter()
            .find(|object| object.source.external_id == good_path)
            .expect("good object should exist");
        let bad = objects
            .iter()
            .find(|object| object.source.external_id == bad_path)
            .expect("bad object should exist");
        assert_eq!(
            good.provenance.extractor_version,
            SPOTLIGHT_EXTRACTOR_VERSION
        );
        assert_eq!(bad.provenance.extractor_version, "metadata-v1");
    }

    #[test]
    #[ignore = "developer-only smoke test that invokes the real /usr/bin/mdls binary"]
    fn live_mdls_smoke_test_for_temp_file() {
        let fixture = TempFixture::new("live");
        let path = fixture.write("Live.txt", "metadata only");
        let output = SystemSpotlight.mdls(&path).expect("real mdls should return metadata");
        let metadata = parse_mdls_output(&output);
        assert!(metadata.display_name.is_some() || metadata.content_type.is_some());
    }

    fn insert_finder_source(service: &ContextdService, source_id: &str, root: &Path, grant: bool) {
        let mut index = service.index().expect("index should lock");
        source_registry::create_source(
            index.connection(),
            SourceInput {
                id: Some(source_id.to_string()),
                adapter: "finder".to_string(),
                label: "Spotlight Fixture Root".to_string(),
                kind: "local".to_string(),
                root_uri: Some(root.to_string_lossy().to_string()),
                health: "available".to_string(),
                config: Value::Null,
            },
        )
        .expect("source should insert");

        if grant {
            permission_ledger::grant(
                index.connection_mut(),
                PermissionGrantRequest {
                    source_id: source_id.to_string(),
                    level: PermissionLevel::Metadata,
                    scope: json!({ "paths": [root.to_string_lossy().to_string()] }),
                    granted_via: Some("unit-test".to_string()),
                },
            )
            .expect("metadata grant should insert");
        }
    }
}
