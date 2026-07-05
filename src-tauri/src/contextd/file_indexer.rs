use super::audit_log::{self, AuditEventInput};
use super::context_index::{
    self, ContextEvidence, ContextObject, ContextObjectFreshness, ContextObjectPrivacy,
    ContextObjectProvenance, ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
    ContextObjectUpsertStatus,
};
use super::permission_ledger::PermissionLevel;
use super::source_registry::{self, SourceRecord};
use super::{epoch_ms, new_id, ContextdError, ContextdResult, ContextdService};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Instant, SystemTime};

/// Default per-source leaf cap for a single metadata pass. Large trees are resumed by later runs.
pub const DEFAULT_MAX_FILES_PER_SOURCE: usize = 50_000;
/// Default walk depth cap, counted from the granted root. Prevents runaway traversal in deep trees.
pub const DEFAULT_MAX_DEPTH: usize = 12;

const FILE_EXTRACTOR_VERSION: &str = "metadata-v1";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileIndexerCaps {
    pub max_files: usize,
    pub max_depth: usize,
}

impl Default for FileIndexerCaps {
    fn default() -> Self {
        Self {
            max_files: DEFAULT_MAX_FILES_PER_SOURCE,
            max_depth: DEFAULT_MAX_DEPTH,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IndexRunSummary {
    pub files_seen: usize,
    pub indexed: usize,
    pub updated: usize,
    pub removed: usize,
    pub skipped: usize,
    pub truncated: bool,
    pub duration_ms: u64,
}

impl IndexRunSummary {
    fn empty() -> Self {
        Self {
            files_seen: 0,
            indexed: 0,
            updated: 0,
            removed: 0,
            skipped: 0,
            truncated: false,
            duration_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum IndexRunStatus {
    Queued,
    Running,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IndexRunState {
    pub run_id: String,
    pub source_id: String,
    pub status: IndexRunStatus,
    pub started_at: u64,
    pub completed_at: Option<u64>,
    pub last_summary: Option<IndexRunSummary>,
    pub error: Option<String>,
}

pub type IndexRunRegistry = Arc<Mutex<HashMap<String, IndexRunState>>>;

pub fn new_run_registry() -> IndexRunRegistry {
    Arc::new(Mutex::new(HashMap::new()))
}

pub fn index_source(service: &ContextdService, source_id: &str) -> ContextdResult<IndexRunSummary> {
    index_source_with_caps(service, source_id, FileIndexerCaps::default())
}

pub(crate) fn index_source_with_caps(
    service: &ContextdService,
    source_id: &str,
    caps: FileIndexerCaps,
) -> ContextdResult<IndexRunSummary> {
    let started = Instant::now();
    service.ensure_level(source_id, PermissionLevel::Metadata)?;

    let source = {
        let index = service.index()?;
        source_registry::get_source(index.connection(), source_id)?
    };
    let root = resolve_source_root(&source)?;

    let mut walk = walk_root(&source, &root, caps);
    let mut index = service.index()?;
    let connection = index.connection_mut();
    let mut seen_external_ids = HashSet::new();

    for candidate in walk.objects {
        seen_external_ids.insert(candidate.object.source.external_id.clone());
        match upsert_indexed_file_candidate(connection, candidate)? {
            MetadataFileUpsertStatus::Inserted => walk.summary.indexed += 1,
            MetadataFileUpsertStatus::Updated => walk.summary.updated += 1,
            MetadataFileUpsertStatus::Dropped => walk.summary.skipped += 1,
        }
    }

    if !walk.summary.truncated {
        let existing = context_index::finder_file_external_ids_under_root(connection, &root)?;
        let stale = existing
            .into_iter()
            .filter(|external_id| !seen_external_ids.contains(external_id))
            .filter(|external_id| !Path::new(external_id).exists())
            .collect::<Vec<_>>();
        walk.summary.removed =
            context_index::delete_context_objects_by_external_ids(connection, "finder", &stale)?;
    }

    walk.summary.duration_ms = started.elapsed().as_millis() as u64;
    audit_log::append(
        connection,
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "index.run".to_string(),
            object_id: None,
            source_id: Some(source_id.to_string()),
            details: json!(walk.summary),
        },
    )?;

    Ok(walk.summary)
}

struct WalkOutput {
    objects: Vec<IndexedFileCandidate>,
    summary: IndexRunSummary,
}

pub(crate) struct IndexedFileCandidate {
    object: ContextObject,
    fts_tokens: Vec<String>,
}

struct WalkItem {
    path: PathBuf,
    depth: usize,
}

fn walk_root(source: &SourceRecord, root: &Path, caps: FileIndexerCaps) -> WalkOutput {
    let mut summary = IndexRunSummary::empty();
    let mut objects = Vec::new();
    let mut stack = vec![WalkItem {
        path: root.to_path_buf(),
        depth: 0,
    }];

    'walk: while let Some(item) = stack.pop() {
        if item.depth >= caps.max_depth {
            summary.truncated = true;
            summary.skipped += 1;
            continue;
        }

        let entries = match fs::read_dir(&item.path) {
            Ok(entries) => entries,
            Err(_) => {
                summary.skipped += 1;
                continue;
            }
        };

        for entry in entries {
            let Ok(entry) = entry else {
                summary.skipped += 1;
                continue;
            };
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
                summary.skipped += 1;
                continue;
            };
            if should_skip_name(name) {
                summary.skipped += 1;
                continue;
            }

            let Ok(file_type) = entry.file_type() else {
                summary.skipped += 1;
                continue;
            };
            if file_type.is_symlink() {
                summary.skipped += 1;
                continue;
            }

            let depth = item.depth + 1;
            let Ok(metadata) = entry.metadata() else {
                summary.skipped += 1;
                continue;
            };

            if file_type.is_dir() && !is_bundle_leaf(&path) {
                if depth >= caps.max_depth {
                    summary.truncated = true;
                    summary.skipped += 1;
                    continue;
                }
                stack.push(WalkItem { path, depth });
                continue;
            }

            if !file_type.is_file() && !is_bundle_leaf(&path) {
                summary.skipped += 1;
                continue;
            }

            if objects.len() >= caps.max_files {
                summary.truncated = true;
                break 'walk;
            }

            let Some(candidate) = indexed_candidate_from_path(source, root, &path, &metadata, depth)
            else {
                summary.skipped += 1;
                continue;
            };
            summary.files_seen += 1;
            objects.push(candidate);
        }
    }

    WalkOutput { objects, summary }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FileChangeIntent {
    Upsert,
    Remove,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum FileChangeClassification {
    Upsert { path: PathBuf, depth: usize },
    Remove { external_id: String },
    Drop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum MetadataFileUpsertStatus {
    Inserted,
    Updated,
    Dropped,
}

pub(crate) fn classify_file_change(
    root: &Path,
    path: &Path,
    intent: FileChangeIntent,
) -> FileChangeClassification {
    let event_path = absolute_event_path(root, path);
    let Ok(relative) = event_path.strip_prefix(root) else {
        return FileChangeClassification::Drop;
    };
    if relative_has_skipped_component(relative) {
        return FileChangeClassification::Drop;
    }

    if intent == FileChangeIntent::Remove {
        return FileChangeClassification::Remove {
            external_id: external_id_for_event_path(root, &event_path),
        };
    }

    let metadata = match fs::symlink_metadata(&event_path) {
        Ok(metadata) => metadata,
        Err(_) => {
            return FileChangeClassification::Remove {
                external_id: external_id_for_event_path(root, &event_path),
            }
        }
    };

    if metadata.file_type().is_symlink() {
        return FileChangeClassification::Drop;
    }
    if metadata.is_dir() && !is_bundle_leaf(&event_path) {
        return FileChangeClassification::Drop;
    }
    if !metadata.is_file() && !is_bundle_leaf(&event_path) {
        return FileChangeClassification::Drop;
    }

    let canonical_path = match event_path.canonicalize() {
        Ok(path) => path,
        Err(_) => return FileChangeClassification::Drop,
    };
    let depth = {
        let Ok(relative) = canonical_path.strip_prefix(root) else {
            return FileChangeClassification::Drop;
        };
        if relative_has_skipped_component(relative) {
            return FileChangeClassification::Drop;
        }
        depth_under_root(relative)
    };

    FileChangeClassification::Upsert {
        path: canonical_path,
        depth,
    }
}

pub(crate) fn upsert_file_record(
    connection: &rusqlite::Connection,
    source: &SourceRecord,
    root: &Path,
    path: &Path,
    depth: usize,
) -> ContextdResult<MetadataFileUpsertStatus> {
    let metadata = match fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(_) => return Ok(MetadataFileUpsertStatus::Dropped),
    };
    let Some(candidate) = indexed_candidate_from_path(source, root, path, &metadata, depth) else {
        return Ok(MetadataFileUpsertStatus::Dropped);
    };
    upsert_indexed_file_candidate(connection, candidate)
}

pub(crate) fn remove_file_record(
    connection: &rusqlite::Connection,
    external_id: &str,
) -> ContextdResult<usize> {
    context_index::delete_context_objects_by_external_ids(
        connection,
        "finder",
        &[external_id.to_string()],
    )
}

fn upsert_indexed_file_candidate(
    connection: &rusqlite::Connection,
    candidate: IndexedFileCandidate,
) -> ContextdResult<MetadataFileUpsertStatus> {
    let result = context_index::upsert_context_object(
        connection,
        candidate.object,
        &candidate.fts_tokens,
    )?;
    Ok(match result.status {
        ContextObjectUpsertStatus::Inserted => MetadataFileUpsertStatus::Inserted,
        ContextObjectUpsertStatus::Updated => MetadataFileUpsertStatus::Updated,
    })
}

fn indexed_candidate_from_path(
    source: &SourceRecord,
    root: &Path,
    path: &Path,
    metadata: &fs::Metadata,
    depth: usize,
) -> Option<IndexedFileCandidate> {
    let canonical_path = path.canonicalize().ok()?;
    let filename = canonical_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("(unnamed)")
        .to_string();
    let extension = canonical_path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .filter(|value| !value.is_empty());
    let readable_type = readable_type(extension.as_deref()).to_string();
    let canonical_path_string = canonical_path.to_string_lossy().to_string();
    let root_string = root.to_string_lossy().to_string();
    let indexed_at = epoch_ms();
    let modified_at = metadata.modified().ok().map(system_time_to_epoch_ms);
    let created_at = metadata.created().ok().map(system_time_to_epoch_ms);
    let lexical_tokens = lexical_tokens(&canonical_path, &filename, extension.as_deref(), &readable_type);

    let object = ContextObject {
        id: new_id("ctx-file"),
        kind: "file".to_string(),
        source: ContextObjectSource {
            adapter: "finder".to_string(),
            external_id: canonical_path_string.clone(),
            uri: Some(format!("file://{canonical_path_string}")),
            permission_scope: json!({
                "sourceId": source.id.clone(),
                "root": root_string.clone(),
                "level": "metadata",
            }),
        },
        title: filename.clone(),
        text_preview: None,
        summary: None,
        time: ContextObjectTime {
            created_at,
            modified_at,
            last_used_at: None,
            event_start: None,
            event_end: None,
        },
        entities: json!({}),
        media: json!({}),
        retrieval: ContextObjectRetrieval {
            lexical_tokens: lexical_tokens.clone(),
            embedding_ids: Vec::new(),
            rank_hints: json!({
                "path": canonical_path_string.clone(),
                "filename": filename.clone(),
                "extension": extension.clone(),
                "size": metadata.len(),
                "readableType": readable_type.clone(),
                "sourceId": source.id.clone(),
                "root": root_string.clone(),
                "depth": depth,
            }),
            confidence: 1.0,
        },
        privacy: ContextObjectPrivacy {
            sensitivity: "low".to_string(),
            local_only: true,
            redaction_policy: "metadata-only".to_string(),
        },
        provenance: ContextObjectProvenance {
            indexed_at,
            extractor_version: FILE_EXTRACTOR_VERSION.to_string(),
            evidence: vec![ContextEvidence {
                kind: "filesystem-walk".to_string(),
                label: format!("walked from granted root {root_string}"),
                uri: Some(format!("file://{root_string}")),
                snippet: None,
            }],
        },
        freshness: ContextObjectFreshness {
            source_updated_at: modified_at,
            indexed_at,
            extraction_version: FILE_EXTRACTOR_VERSION.to_string(),
            embedding_version: None,
            stale_after: None,
            last_verified_at: Some(indexed_at),
        },
    };

    Some(IndexedFileCandidate {
        object,
        fts_tokens: lexical_tokens,
    })
}

pub(crate) fn resolve_source_root(source: &SourceRecord) -> ContextdResult<PathBuf> {
    let root_uri = source
        .root_uri
        .as_deref()
        .ok_or_else(|| ContextdError::new("context source does not have a filesystem root"))?;
    let path = expand_root_uri(root_uri)?;
    let metadata = fs::symlink_metadata(&path).map_err(|error| {
        ContextdError::new(format!(
            "source root could not be inspected: {}: {error}",
            path.display()
        ))
    })?;
    if metadata.file_type().is_symlink() {
        return Err(ContextdError::new(format!(
            "source root is a symlink and will not be followed: {}",
            path.display()
        )));
    }
    if !metadata.is_dir() {
        return Err(ContextdError::new(format!(
            "source root is not a directory: {}",
            path.display()
        )));
    }
    path.canonicalize().map_err(|error| {
        ContextdError::new(format!(
            "source root could not be canonicalized: {}: {error}",
            path.display()
        ))
    })
}

fn expand_root_uri(root_uri: &str) -> ContextdResult<PathBuf> {
    let raw = root_uri.strip_prefix("file://").unwrap_or(root_uri);
    if raw == "~" {
        return home_dir();
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        return Ok(home_dir()?.join(rest));
    }
    let path = PathBuf::from(raw);
    if path.is_absolute() {
        return Ok(path);
    }
    Err(ContextdError::new(format!(
        "context source root is not a supported filesystem path: {root_uri}"
    )))
}

fn home_dir() -> ContextdResult<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| ContextdError::new("HOME is unavailable; cannot resolve source root"))
}

fn should_skip_name(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name,
            "node_modules" | ".git" | "target" | "dist" | "build" | "Library" | ".Trash"
        )
}

fn absolute_event_path(root: &Path, path: &Path) -> PathBuf {
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        root.join(path)
    }
}

fn external_id_for_event_path(root: &Path, path: &Path) -> String {
    path.canonicalize()
        .unwrap_or_else(|_| absolute_event_path(root, path))
        .to_string_lossy()
        .to_string()
}

fn relative_has_skipped_component(relative: &Path) -> bool {
    for component in relative.components() {
        let std::path::Component::Normal(name) = component else {
            return true;
        };
        let Some(name) = name.to_str() else {
            return true;
        };
        if should_skip_name(name) {
            return true;
        }
    }
    false
}

fn depth_under_root(relative: &Path) -> usize {
    relative
        .components()
        .filter(|component| matches!(component, std::path::Component::Normal(_)))
        .count()
}

fn is_bundle_leaf(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase())
            .as_deref(),
        Some("app" | "photoslibrary" | "framework")
    )
}

fn readable_type(extension: Option<&str>) -> &'static str {
    match extension {
        Some("txt" | "md" | "json" | "csv" | "html" | "htm") => "text",
        Some("pdf") => "pdf-indexed-unsupported",
        Some("docx") => "docx-indexed-unsupported",
        Some("xlsx") => "xlsx-indexed-unsupported",
        _ => "metadata-only",
    }
}

fn lexical_tokens(
    path: &Path,
    filename: &str,
    extension: Option<&str>,
    readable_type: &str,
) -> Vec<String> {
    let mut tokens = Vec::new();
    for component in path.components() {
        let Some(value) = component.as_os_str().to_str() else {
            continue;
        };
        push_tokens(value, &mut tokens);
    }
    push_tokens(filename, &mut tokens);
    if let Some(extension) = extension {
        push_tokens(extension, &mut tokens);
    }
    push_tokens(readable_type, &mut tokens);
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

fn system_time_to_epoch_ms(value: SystemTime) -> u64 {
    value
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn set_run_state(
    registry: &IndexRunRegistry,
    source_id: &str,
    update: impl FnOnce(Option<IndexRunState>) -> IndexRunState,
) -> ContextdResult<()> {
    let mut registry = registry
        .lock()
        .map_err(|_| ContextdError::retryable("contextd index run registry lock was poisoned"))?;
    let previous = registry.remove(source_id);
    registry.insert(source_id.to_string(), update(previous));
    Ok(())
}

impl ContextdService {
    pub fn start_index_source(&self, source_id: String) -> ContextdResult<String> {
        self.ensure_level(&source_id, PermissionLevel::Metadata)?;
        let run_id = new_id("index-run");
        let db_path = self
            .index_path()
            .ok_or_else(|| ContextdError::new("background indexing requires a file-backed context index"))?;
        let previous_summary = {
            let registry = self.index_runs()?;
            match registry.get(&source_id) {
                Some(state)
                    if matches!(state.status, IndexRunStatus::Queued | IndexRunStatus::Running) =>
                {
                    return Err(ContextdError::retryable(format!(
                        "index run is already active for source {source_id}"
                    )));
                }
                Some(state) => state.last_summary.clone(),
                None => None,
            }
        };

        let queued_state = IndexRunState {
            run_id: run_id.clone(),
            source_id: source_id.clone(),
            status: IndexRunStatus::Queued,
            started_at: epoch_ms(),
            completed_at: None,
            last_summary: previous_summary,
            error: None,
        };
        {
            let mut registry = self.index_runs()?;
            registry.insert(source_id.clone(), queued_state);
        }

        let registry = Arc::clone(&self.index_run_registry);
        let thread_source_id = source_id.clone();
        let thread_run_id = run_id.clone();
        thread::spawn(move || {
            let _ = set_run_state(&registry, &thread_source_id, |previous| IndexRunState {
                run_id: thread_run_id.clone(),
                source_id: thread_source_id.clone(),
                status: IndexRunStatus::Running,
                started_at: previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or_else(epoch_ms),
                completed_at: None,
                last_summary: previous.and_then(|state| state.last_summary),
                error: None,
            });

            let result = ContextdService::open(db_path)
                .and_then(|service| index_source(&service, &thread_source_id));
            let completed_at = epoch_ms();
            let final_run_id = thread_run_id.clone();
            let final_source_id = thread_source_id.clone();
            let _ = set_run_state(&registry, &thread_source_id, move |previous| {
                let started_at = previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or(completed_at);
                match result {
                    Ok(summary) => IndexRunState {
                        run_id: final_run_id.clone(),
                        source_id: final_source_id.clone(),
                        status: IndexRunStatus::Completed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: Some(summary),
                        error: None,
                    },
                    Err(error) => IndexRunState {
                        run_id: final_run_id,
                        source_id: final_source_id,
                        status: IndexRunStatus::Failed,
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

    pub fn get_index_status(&self, source_id: String) -> ContextdResult<Option<IndexRunState>> {
        let registry = self.index_runs()?;
        Ok(registry.get(&source_id).cloned())
    }

    // Deprecated: keep the legacy file-only command as a thin adapter over hybrid retrieval.
    pub fn search_files(&self, query: String, limit: usize) -> ContextdResult<Vec<ContextObject>> {
        let results = self.search(super::retrieval::ContextQuery {
            text: Some(query),
            kinds: vec!["file".to_string()],
            limit,
            ..super::retrieval::ContextQuery::default()
        })?;
        Ok(results.into_iter().map(|result| result.object).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::{count_context_objects, list_context_objects};
    use crate::contextd::permission_ledger::{self, PermissionGrantRequest};
    use crate::contextd::source_registry::{self, SourceInput};
    use serde_json::Value;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_TEST_DIR: AtomicU64 = AtomicU64::new(1);

    struct TempFixture {
        root: PathBuf,
    }

    impl TempFixture {
        fn new(label: &str) -> Self {
            let id = NEXT_TEST_DIR.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "adaptive-surface-file-indexer-{label}-{}-{id}",
                std::process::id()
            ));
            fs::create_dir_all(&root).expect("fixture root should be created");
            Self { root }
        }

        fn write(&self, relative: &str, contents: &str) {
            let path = self.root.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).expect("fixture parent should be created");
            }
            fs::write(path, contents).expect("fixture file should be written");
        }
    }

    impl Drop for TempFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn ungranted_source_is_refused_before_indexing() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("denial");
        insert_finder_source(&service, "finder:denied", &fixture.root, false);

        let error = index_source_with_caps(&service, "finder:denied", FileIndexerCaps::default())
            .expect_err("ungranted source should be denied");

        assert!(error.message.contains("permission denied"));
        let index = service.index().expect("index should lock");
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            0
        );
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        assert!(audit_events
            .iter()
            .any(|event| event.action == "permission.denied"));
    }

    #[test]
    fn happy_path_indexes_metadata_and_searches_by_name_fragment() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("happy");
        fixture.write("Alpha Budget.md", "# metadata only");
        fixture.write("notes/Launch-Brief.txt", "not read by indexer");
        fixture.write("node_modules/skip.js", "skip");
        fixture.write(".hidden.txt", "skip");
        fixture.write("notes/.secret", "skip");
        fixture.write(".git/config", "skip");
        insert_finder_source(&service, "finder:happy", &fixture.root, true);

        let summary =
            index_source_with_caps(&service, "finder:happy", FileIndexerCaps::default())
                .expect("index should run");

        assert_eq!(summary.indexed, 2);
        assert_eq!(summary.updated, 0);
        assert!(!summary.truncated);
        assert!(summary.skipped >= 4);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects.len(), 2);
        assert!(objects.iter().all(|object| object.text_preview.is_none()));
        assert!(objects.iter().all(|object| object.summary.is_none()));
        assert!(objects.iter().all(|object| object.privacy.local_only));
        assert!(objects
            .iter()
            .all(|object| object.provenance.extractor_version == FILE_EXTRACTOR_VERSION));
        assert!(objects.iter().any(|object| object.title == "Alpha Budget.md"
            && object
                .retrieval
                .lexical_tokens
                .iter()
                .any(|token| token == "budget")));
        assert!(!objects.iter().any(|object| object.title == "skip.js"));

        let results = context_index::search_file_context_objects(index.connection(), "budget", 10)
            .expect("search should run");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].title, "Alpha Budget.md");
    }

    #[test]
    fn reindex_updates_without_duplicates_and_removes_deleted_files() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("idempotent");
        fixture.write("a.txt", "a");
        fixture.write("b.txt", "b");
        insert_finder_source(&service, "finder:idempotent", &fixture.root, true);

        let first =
            index_source_with_caps(&service, "finder:idempotent", FileIndexerCaps::default())
                .expect("first index should run");
        assert_eq!(first.indexed, 2);

        let second =
            index_source_with_caps(&service, "finder:idempotent", FileIndexerCaps::default())
                .expect("second index should run");
        assert_eq!(second.indexed, 0);
        assert_eq!(second.updated, 2);

        {
            let index = service.index().expect("index should lock");
            assert_eq!(
                count_context_objects(index.connection()).expect("objects should count"),
                2
            );
        }

        fs::remove_file(fixture.root.join("b.txt")).expect("fixture file should delete");
        let third =
            index_source_with_caps(&service, "finder:idempotent", FileIndexerCaps::default())
                .expect("third index should run");
        assert_eq!(third.removed, 1);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects.len(), 1);
        assert_eq!(objects[0].title, "a.txt");
    }

    #[test]
    fn cap_truncation_is_reported_with_injected_small_cap() {
        let service = ContextdService::in_memory();
        let fixture = TempFixture::new("cap");
        fixture.write("one.txt", "1");
        fixture.write("two.txt", "2");
        fixture.write("three.txt", "3");
        insert_finder_source(&service, "finder:cap", &fixture.root, true);

        let summary = index_source_with_caps(
            &service,
            "finder:cap",
            FileIndexerCaps {
                max_files: 2,
                max_depth: DEFAULT_MAX_DEPTH,
            },
        )
        .expect("capped index should run");

        assert!(summary.truncated);
        assert_eq!(summary.indexed, 2);
        let index = service.index().expect("index should lock");
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            2
        );
    }

    fn insert_finder_source(service: &ContextdService, source_id: &str, root: &Path, grant: bool) {
        let mut index = service.index().expect("index should lock");
        source_registry::create_source(
            index.connection(),
            SourceInput {
                id: Some(source_id.to_string()),
                adapter: "finder".to_string(),
                label: "Fixture Root".to_string(),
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
