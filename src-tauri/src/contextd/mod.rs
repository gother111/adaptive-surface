pub mod audit_log;
pub mod browser_bridge;
pub mod calendar_adapter;
pub mod context_compiler;
pub mod context_index;
pub mod embeddings;
pub mod entity_graph;
pub mod extractors;
pub mod file_indexer;
pub mod fs_events;
pub mod metadata_spotlight;
pub mod ocr;
pub mod permission_ledger;
pub mod photos_adapter;
pub mod retrieval;
pub mod source_detector;
pub mod source_registry;

pub use context_index::{
    ContextEvidence, ContextObject, ContextObjectFreshness, ContextObjectPrivacy,
    ContextObjectProvenance, ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
};
pub use calendar_adapter::{CalendarSyncRunState, CalendarSyncRunStatus, CalendarSyncSummary};
pub use context_compiler::{
    CompiledRetrieval, PlanStep, RetrievalIntent, RetrievalPlan, RetrievalSurfaceHint,
    RetrievalTimeConstraint, RetrievalTimeConstraintKind, RetrieveTargetKind,
};
pub use embeddings::{EmbedRunState, EmbedRunStatus, EmbedRunSummary, SemanticLayerStatus};
pub use entity_graph::{GraphBuildRunState, GraphBuildRunStatus, GraphBuildSummary, GraphCounts};
pub use extractors::{ExtractRunState, ExtractRunStatus, ExtractRunSummary};
pub use file_indexer::{IndexRunState, IndexRunStatus, IndexRunSummary};
pub use fs_events::{WatchApplySummary, WatchLifecycleState, WatchStatus};
pub use metadata_spotlight::{EnrichRunState, EnrichRunStatus, EnrichRunSummary};
pub use ocr::{OcrLayerStatus, OcrProviderSelection, OcrRunState, OcrRunStatus, OcrRunSummary};
pub use permission_ledger::{PermissionGrantRecord, PermissionGrantRequest, PermissionLevel};
pub use photos_adapter::{PhotosSyncRunState, PhotosSyncRunStatus, PhotosSyncSummary};
pub use retrieval::{ContextQuery, RankedResult};
pub use source_registry::{ReadinessMap, SourceRecord, SourceWithGrantLevel};

use audit_log::AuditEventInput;
use context_index::ContextIndex;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::SystemTime;

static NEXT_CONTEXTD_ID: AtomicU64 = AtomicU64::new(1);

pub type ContextdResult<T> = Result<T, ContextdError>;

#[derive(Debug, Clone)]
pub struct ContextdError {
    pub message: String,
    pub retryable: bool,
}

impl ContextdError {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            retryable: false,
        }
    }

    pub fn retryable(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            retryable: true,
        }
    }
}

impl std::fmt::Display for ContextdError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for ContextdError {}

pub struct ContextdService {
    index: Mutex<ContextIndex>,
    index_path: Option<PathBuf>,
    index_run_registry: file_indexer::IndexRunRegistry,
    calendar_sync_registry: calendar_adapter::CalendarSyncRegistry,
    photos_sync_registry: photos_adapter::PhotosSyncRegistry,
    graph_build_registry: entity_graph::GraphBuildRegistry,
    extract_run_registry: extractors::ExtractRunRegistry,
    embed_run_registry: embeddings::EmbedRunRegistry,
    enrich_run_registry: metadata_spotlight::EnrichRunRegistry,
    ocr_run_registry: ocr::OcrRunRegistry,
    watcher_manager: fs_events::WatcherManager,
}

#[derive(Debug, Clone)]
pub(crate) struct SourcePermissionSnapshot {
    pub source: SourceRecord,
    pub effective_level: PermissionLevel,
    pub active_grants: Vec<PermissionGrantRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderSourceRegistration {
    pub source: SourceRecord,
    pub grant: PermissionGrantRecord,
}

impl ContextdService {
    pub fn new_app() -> ContextdResult<Self> {
        Self::open(default_context_db_path())
    }

    pub fn open(path: PathBuf) -> ContextdResult<Self> {
        Ok(Self {
            index: Mutex::new(ContextIndex::open(path.clone())?),
            index_path: Some(path),
            index_run_registry: file_indexer::new_run_registry(),
            calendar_sync_registry: calendar_adapter::new_sync_registry(),
            photos_sync_registry: photos_adapter::new_sync_registry(),
            graph_build_registry: entity_graph::new_run_registry(),
            extract_run_registry: extractors::new_run_registry(),
            embed_run_registry: embeddings::new_run_registry(),
            enrich_run_registry: metadata_spotlight::new_run_registry(),
            ocr_run_registry: ocr::new_run_registry(),
            watcher_manager: fs_events::WatcherManager::new(),
        })
    }

    #[cfg(test)]
    pub fn in_memory() -> Self {
        Self {
            index: Mutex::new(
                ContextIndex::open_in_memory()
                    .unwrap_or_else(|error| panic!("in-memory context index should initialize: {error}")),
            ),
            index_path: None,
            index_run_registry: file_indexer::new_run_registry(),
            calendar_sync_registry: calendar_adapter::new_sync_registry(),
            photos_sync_registry: photos_adapter::new_sync_registry(),
            graph_build_registry: entity_graph::new_run_registry(),
            extract_run_registry: extractors::new_run_registry(),
            embed_run_registry: embeddings::new_run_registry(),
            enrich_run_registry: metadata_spotlight::new_run_registry(),
            ocr_run_registry: ocr::new_run_registry(),
            watcher_manager: fs_events::WatcherManager::new(),
        }
    }

    pub fn list_sources(&self) -> ContextdResult<Vec<SourceWithGrantLevel>> {
        let index = self.index()?;
        source_registry::list_sources_with_grants(index.connection())
    }

    pub(crate) fn permission_snapshot(&self) -> ContextdResult<Vec<SourcePermissionSnapshot>> {
        let index = self.index()?;
        let sources = source_registry::list_sources_with_grants(index.connection())?;
        sources
            .into_iter()
            .map(|source| {
                let mut active_grants = permission_ledger::list_grants(
                    index.connection(),
                    &source.source.id,
                )?
                .into_iter()
                .filter(|grant| grant.revoked_at.is_none())
                .collect::<Vec<_>>();
                active_grants.sort_by(|left, right| left.id.cmp(&right.id));
                Ok(SourcePermissionSnapshot {
                    source: source.source,
                    effective_level: source.effective_level,
                    active_grants,
                })
            })
            .collect()
    }

    pub fn readiness_map(&self) -> ContextdResult<ReadinessMap> {
        let index = self.index()?;
        source_registry::readiness_map(index.connection())
    }

    pub fn detect_sources(&self) -> ContextdResult<ReadinessMap> {
        let index = self.index()?;
        source_detector::detect_all(index.connection())?;
        source_registry::readiness_map(index.connection())
    }

    pub fn grant_permission(
        &self,
        request: PermissionGrantRequest,
    ) -> ContextdResult<PermissionGrantRecord> {
        let mut index = self.index()?;
        permission_ledger::grant(index.connection_mut(), request)
    }

    pub fn list_grants(&self, source_id: String) -> ContextdResult<Vec<PermissionGrantRecord>> {
        let index = self.index()?;
        permission_ledger::list_grants(index.connection(), &source_id)
    }

    pub fn revoke_permission(&self, grant_id: String) -> ContextdResult<PermissionGrantRecord> {
        let (record, effective_level) = {
            let mut index = self.index()?;
            let record = permission_ledger::revoke(index.connection_mut(), &grant_id)?;
            let effective_level =
                permission_ledger::effective_level(index.connection(), &record.source_id)?;
            (record, effective_level)
        };

        if effective_level < PermissionLevel::Metadata {
            self.watcher_manager.stop_watch(&record.source_id)?;
        }

        Ok(record)
    }

    pub fn register_folder_source(&self, path: String) -> ContextdResult<FolderSourceRegistration> {
        let requested_path = PathBuf::from(path);
        let canonical_path = fs::canonicalize(&requested_path).map_err(|error| {
            ContextdError::new(format!(
                "folder source path does not exist or cannot be resolved: {}: {error}",
                requested_path.display()
            ))
        })?;
        let metadata = fs::metadata(&canonical_path).map_err(|error| {
            ContextdError::new(format!(
                "folder source path could not be inspected: {}: {error}",
                canonical_path.display()
            ))
        })?;
        if !metadata.is_dir() {
            return Err(ContextdError::new(format!(
                "folder source path is not a directory: {}",
                canonical_path.display()
            )));
        }

        let canonical_path_string = canonical_path.to_string_lossy().to_string();
        let source_input = source_detector::user_selected_folder_source(&canonical_path);
        let mut index = self.index()?;
        let source = source_registry::upsert_source(index.connection(), source_input)?;
        let grant = permission_ledger::grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: source.id.clone(),
                level: PermissionLevel::Metadata,
                scope: json!({
                    "paths": [canonical_path_string],
                    // Security-scoped bookmark data will be attached here after the native helper bridge exists.
                    "bookmark": null,
                }),
                granted_via: Some("folder-picker".to_string()),
            },
        )?;

        Ok(FolderSourceRegistration { source, grant })
    }

    pub fn start_watch(&self, source_id: String) -> ContextdResult<WatchStatus> {
        self.ensure_level(&source_id, PermissionLevel::Metadata)?;
        let db_path = self
            .index_path()
            .ok_or_else(|| ContextdError::new("filesystem watching requires a file-backed context index"))?;
        let source = {
            let index = self.index()?;
            source_registry::get_source(index.connection(), &source_id)?
        };
        let root = file_indexer::resolve_source_root(&source)?;
        self.watcher_manager.start_watch(fs_events::WatchStartInput {
            source_id,
            source,
            root,
            db_path,
        })
    }

    pub fn stop_watch(&self, source_id: String) -> ContextdResult<WatchStatus> {
        self.watcher_manager.stop_watch(&source_id)
    }

    pub fn get_watch_status(&self, source_id: String) -> ContextdResult<WatchStatus> {
        self.watcher_manager.get_status(&source_id)
    }

    pub fn get_object(&self, object_id: String) -> ContextdResult<Option<ContextObject>> {
        let Some(object) = ({
            let index = self.index()?;
            context_index::get_context_object_by_id(index.connection(), &object_id)?
        }) else {
            return Ok(None);
        };

        if object.kind != "file" {
            return Ok(Some(object));
        }

        self.hydrate_file_object(object)
    }

    fn hydrate_file_object(&self, object: ContextObject) -> ContextdResult<Option<ContextObject>> {
        let source_id = object_source_id(&object).ok_or_else(|| {
            ContextdError::new(format!(
                "file context object {} is missing a source id",
                object.id
            ))
        })?;
        self.ensure_level(&source_id, PermissionLevel::Metadata)?;

        let path = PathBuf::from(&object.source.external_id);
        if !path.exists() {
            self.delete_vanished_object(&object)?;
            return Ok(None);
        }

        let metadata = fs::metadata(&path).map_err(|error| {
            ContextdError::retryable(format!(
                "could not inspect file context object {}: {}: {error}",
                object.id,
                path.display()
            ))
        })?;
        let now = epoch_ms();
        let disk_modified_at = metadata.modified().ok().map(system_time_to_epoch_ms);
        let indexed_modified_at = object
            .time
            .modified_at
            .or(object.freshness.source_updated_at)
            .unwrap_or(0);

        if disk_modified_at
            .map(|modified_at| modified_at > indexed_modified_at)
            .unwrap_or(false)
        {
            return self.refresh_file_object_metadata(object, &source_id, &path, now);
        }

        let mut verified = object;
        {
            let index = self.index()?;
            context_index::touch_context_objects_verified_at(
                index.connection(),
                &[verified.id.clone()],
                now,
            )?;
        }
        verified.freshness.last_verified_at = Some(now);
        Ok(Some(verified))
    }

    fn refresh_file_object_metadata(
        &self,
        previous: ContextObject,
        source_id: &str,
        path: &Path,
        now: u64,
    ) -> ContextdResult<Option<ContextObject>> {
        let source = {
            let index = self.index()?;
            source_registry::get_source(index.connection(), source_id)?
        };
        let root = file_indexer::resolve_source_root(&source)?;
        let classification = file_indexer::classify_file_change(
            &root,
            path,
            file_indexer::FileChangeIntent::Upsert,
        );

        let (path, depth) = match classification {
            file_indexer::FileChangeClassification::Upsert { path, depth } => (path, depth),
            file_indexer::FileChangeClassification::Remove { .. }
            | file_indexer::FileChangeClassification::Drop => {
                self.delete_vanished_object(&previous)?;
                return Ok(None);
            }
        };

        let effective_level = {
            let index = self.index()?;
            permission_ledger::effective_level(index.connection(), source_id)?
        };
        let previous_was_content = object_was_content_extracted(&previous);

        let mut index = self.index()?;
        let connection = index.connection_mut();
        match file_indexer::upsert_file_record(connection, &source, &root, &path, depth)? {
            file_indexer::MetadataFileUpsertStatus::Inserted
            | file_indexer::MetadataFileUpsertStatus::Updated => {}
            file_indexer::MetadataFileUpsertStatus::Dropped => {
                context_index::delete_context_objects_by_ids(connection, &[previous.id])?;
                return Ok(None);
            }
        }

        let external_id = path.to_string_lossy().to_string();
        let Some(mut refreshed) =
            context_index::get_context_object_by_external_id(connection, "finder", &external_id)?
        else {
            return Ok(None);
        };

        if previous_was_content {
            context_index::mark_context_object_stale_after(connection, &refreshed.id, now)?;
            refreshed.freshness.stale_after = Some(now);
            if effective_level >= PermissionLevel::Content {
                let _ = extractors::enqueue_object(connection, &refreshed)?;
            }
        }

        context_index::touch_context_objects_verified_at(
            connection,
            &[refreshed.id.clone()],
            now,
        )?;
        refreshed.freshness.last_verified_at = Some(now);
        Ok(Some(refreshed))
    }

    fn delete_vanished_object(&self, object: &ContextObject) -> ContextdResult<()> {
        let index = self.index()?;
        context_index::delete_context_objects_by_ids(index.connection(), &[object.id.clone()])?;
        audit_log::append(
            index.connection(),
            AuditEventInput {
                actor: "contextd".to_string(),
                action: "freshness.vanished".to_string(),
                object_id: None,
                source_id: object_source_id(object),
                details: json!({
                    "count": 1,
                    "ids": [object.id.clone()],
                    "externalIds": [object.source.external_id.clone()],
                }),
            },
        )?;
        Ok(())
    }

    pub fn ensure_level(&self, source_id: &str, required: PermissionLevel) -> ContextdResult<()> {
        let index = self.index()?;
        let effective = permission_ledger::effective_level(index.connection(), source_id)?;
        if effective >= required {
            return Ok(());
        }

        audit_log::append(
            index.connection(),
            AuditEventInput {
                actor: "contextd".to_string(),
                action: "permission.denied".to_string(),
                object_id: None,
                source_id: Some(source_id.to_string()),
                details: json!({
                    "requiredLevel": required.as_i64(),
                    "requiredLevelName": required.name(),
                    "effectiveLevel": effective.as_i64(),
                    "effectiveLevelName": effective.name(),
                }),
            },
        )?;

        Err(ContextdError::new(format!(
            "permission denied for source {source_id}: requires {} ({}), effective {} ({})",
            required.name(),
            required.as_i64(),
            effective.name(),
            effective.as_i64()
        )))
    }

    fn index(&self) -> ContextdResult<MutexGuard<'_, ContextIndex>> {
        self.index
            .lock()
            .map_err(|_| ContextdError::retryable("contextd index lock was poisoned"))
    }

    pub(crate) fn index_path(&self) -> Option<PathBuf> {
        self.index_path.clone()
    }

    pub(crate) fn index_runs(
        &self,
    ) -> ContextdResult<MutexGuard<'_, HashMap<String, file_indexer::IndexRunState>>> {
        self.index_run_registry
            .lock()
            .map_err(|_| ContextdError::retryable("contextd index run registry lock was poisoned"))
    }

    pub(crate) fn enrich_runs(
        &self,
    ) -> ContextdResult<MutexGuard<'_, HashMap<String, metadata_spotlight::EnrichRunState>>> {
        self.enrich_run_registry
            .lock()
            .map_err(|_| ContextdError::retryable("contextd enrichment run registry lock was poisoned"))
    }

    pub(crate) fn extract_runs(
        &self,
    ) -> ContextdResult<MutexGuard<'_, HashMap<String, extractors::ExtractRunState>>> {
        self.extract_run_registry
            .lock()
            .map_err(|_| ContextdError::retryable("contextd extraction run registry lock was poisoned"))
    }

    pub(crate) fn embed_runs(
        &self,
    ) -> ContextdResult<MutexGuard<'_, HashMap<String, embeddings::EmbedRunState>>> {
        self.embed_run_registry
            .lock()
            .map_err(|_| ContextdError::retryable("contextd embedding run registry lock was poisoned"))
    }
}

fn object_source_id(object: &ContextObject) -> Option<String> {
    object
        .source
        .permission_scope
        .get("sourceId")
        .and_then(serde_json::Value::as_str)
        .or_else(|| {
            object
                .retrieval
                .rank_hints
                .get("sourceId")
                .and_then(serde_json::Value::as_str)
        })
        .map(ToOwned::to_owned)
}

fn object_was_content_extracted(object: &ContextObject) -> bool {
    object.provenance.extractor_version == extractors::CONTENT_EXTRACTOR_VERSION
        || object.freshness.extraction_version == extractors::CONTENT_EXTRACTOR_VERSION
}

pub(crate) fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn system_time_to_epoch_ms(value: SystemTime) -> u64 {
    value
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn new_id(prefix: &str) -> String {
    let counter = NEXT_CONTEXTD_ID.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{}-{counter}", epoch_ms())
}

pub fn default_context_db_path() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Some(root) = std::env::var_os("ADAPTIVE_SURFACE_TEST_DATA_DIR") {
        return PathBuf::from(root).join("context.db");
    }
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("Library")
        .join("Application Support")
        .join("Adaptive Surface")
        .join("context.db")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::source_registry::{self, insert_fixture_source, SourceInput};

    #[test]
    fn ensure_level_allows_sufficient_grant_without_denial_audit() {
        let service = ContextdService::in_memory();
        {
            let mut index = service.index().expect("index should lock");
            insert_fixture_source(index.connection(), "fixture-source");
            permission_ledger::grant(
                index.connection_mut(),
                PermissionGrantRequest {
                    source_id: "fixture-source".to_string(),
                    level: PermissionLevel::Metadata,
                    scope: json!({ "paths": ["fixture"] }),
                    granted_via: Some("unit-test".to_string()),
                },
            )
            .expect("grant should insert");
        }

        service
            .ensure_level("fixture-source", PermissionLevel::Metadata)
            .expect("metadata grant should satisfy metadata requirement");

        let index = service.index().expect("index should lock");
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        assert!(audit_events
            .iter()
            .all(|event| event.action != "permission.denied"));
    }

    #[test]
    fn ensure_level_denies_and_audits_insufficient_grant() {
        let service = ContextdService::in_memory();
        {
            let index = service.index().expect("index should lock");
            insert_fixture_source(index.connection(), "fixture-source");
        }

        let error = service
            .ensure_level("fixture-source", PermissionLevel::Content)
            .expect_err("detected-only source should not satisfy content requirement");

        assert!(error
            .message
            .contains("requires content (3), effective detected (0)"));

        let index = service.index().expect("index should lock");
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let denial = audit_events
            .iter()
            .find(|event| event.action == "permission.denied")
            .expect("denial audit should be written");
        assert_eq!(denial.actor, "contextd");
        assert_eq!(denial.source_id.as_deref(), Some("fixture-source"));
        assert_eq!(denial.details["requiredLevel"].as_i64(), Some(3));
        assert_eq!(denial.details["effectiveLevel"].as_i64(), Some(0));
    }

    #[test]
    fn get_object_refreshes_stale_file_metadata_inline() {
        let service = ContextdService::in_memory();
        let root = std::env::temp_dir().join(new_id("contextd-hydrate-test"));
        fs::create_dir_all(&root).expect("fixture root should be created");
        let file = root.join("Hydrate.txt");
        fs::write(&file, "fresh metadata").expect("fixture file should be written");
        let root = root.canonicalize().expect("fixture root should canonicalize");
        let file = file.canonicalize().expect("fixture file should canonicalize");
        let source_id = "finder:hydrate";

        {
            let mut index = service.index().expect("index should lock");
            source_registry::create_source(
                index.connection(),
                SourceInput {
                    id: Some(source_id.to_string()),
                    adapter: "finder".to_string(),
                    label: "Hydrate Root".to_string(),
                    kind: "local".to_string(),
                    root_uri: Some(root.to_string_lossy().to_string()),
                    health: "available".to_string(),
                    config: serde_json::Value::Null,
                },
            )
            .expect("source should insert");
            permission_ledger::grant(
                index.connection_mut(),
                PermissionGrantRequest {
                    source_id: source_id.to_string(),
                    level: PermissionLevel::Metadata,
                    scope: json!({ "paths": [root.to_string_lossy().to_string()] }),
                    granted_via: Some("unit-test".to_string()),
                },
            )
            .expect("grant should insert");
        }

        file_indexer::index_source(&service, source_id).expect("index should run");
        let mut object = {
            let index = service.index().expect("index should lock");
            context_index::get_context_object_by_external_id(
                index.connection(),
                "finder",
                &file.to_string_lossy(),
            )
            .expect("object lookup should run")
            .expect("object should be indexed")
        };
        object.time.modified_at = Some(1);
        object.freshness.source_updated_at = Some(1);
        object.freshness.last_verified_at = Some(1);
        let object_id = object.id.clone();
        {
            let index = service.index().expect("index should lock");
            context_index::upsert_context_object(
                index.connection(),
                object,
                &["hydrate".to_string()],
            )
            .expect("stale object should upsert");
        }

        let hydrated = service
            .get_object(object_id)
            .expect("object hydration should run")
            .expect("object should still exist");

        assert_eq!(hydrated.source.external_id, file.to_string_lossy());
        assert!(hydrated.time.modified_at.unwrap_or(0) > 1);
        assert!(hydrated.freshness.source_updated_at.unwrap_or(0) > 1);
        assert!(hydrated.freshness.last_verified_at.unwrap_or(0) > 1);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn register_folder_source_canonicalizes_upserts_and_grants_metadata() {
        let service = ContextdService::in_memory();
        let folder = std::env::temp_dir().join(new_id("contextd-folder-source-test"));
        fs::create_dir_all(&folder).expect("fixture folder should be created");
        let canonical = fs::canonicalize(&folder).expect("fixture folder should canonicalize");
        let canonical_string = canonical.to_string_lossy().to_string();

        let registration = service
            .register_folder_source(folder.to_string_lossy().to_string())
            .expect("folder source should register");

        assert_eq!(registration.source.id, format!("finder:{canonical_string}"));
        assert_eq!(registration.source.adapter, "finder");
        assert_eq!(registration.source.kind, "local");
        assert_eq!(registration.source.root_uri.as_deref(), Some(canonical_string.as_str()));
        assert_eq!(
            registration.source.config["connectorRecipe"]["adapter"],
            "files.finder"
        );
        assert_eq!(
            registration.source.config["detection"]["method"],
            "user-selected"
        );
        assert_eq!(registration.grant.source_id, registration.source.id);
        assert_eq!(registration.grant.level, PermissionLevel::Metadata);
        assert_eq!(registration.grant.scope["paths"][0].as_str(), Some(canonical_string.as_str()));
        assert!(registration.grant.scope["bookmark"].is_null());
        assert_eq!(registration.grant.granted_via.as_deref(), Some("folder-picker"));

        service
            .ensure_level(&registration.source.id, PermissionLevel::Metadata)
            .expect("registered folder should satisfy metadata requirement");

        let _ = fs::remove_dir_all(folder);
    }

    #[test]
    fn register_folder_source_rejects_files() {
        let service = ContextdService::in_memory();
        let folder = std::env::temp_dir().join(new_id("contextd-folder-source-file-test"));
        fs::create_dir_all(&folder).expect("fixture folder should be created");
        let file = folder.join("not-a-directory.txt");
        fs::write(&file, "fixture").expect("fixture file should be written");

        let error = service
            .register_folder_source(file.to_string_lossy().to_string())
            .expect_err("files should be rejected as folder sources");

        assert!(error.message.contains("folder source path is not a directory"));

        let _ = fs::remove_dir_all(folder);
    }
}
