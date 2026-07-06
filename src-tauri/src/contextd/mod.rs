pub mod audit_log;
pub mod browser_bridge;
pub mod calendar_adapter;
pub mod context_compiler;
pub mod context_index;
pub mod entity_graph;
pub mod extractors;
pub mod file_indexer;
pub mod fs_events;
pub mod metadata_spotlight;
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
pub use entity_graph::{GraphBuildRunState, GraphBuildRunStatus, GraphBuildSummary, GraphCounts};
pub use extractors::{ExtractRunState, ExtractRunStatus, ExtractRunSummary};
pub use file_indexer::{IndexRunState, IndexRunStatus, IndexRunSummary};
pub use fs_events::{WatchApplySummary, WatchLifecycleState, WatchStatus};
pub use metadata_spotlight::{EnrichRunState, EnrichRunStatus, EnrichRunSummary};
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
use std::path::PathBuf;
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
    enrich_run_registry: metadata_spotlight::EnrichRunRegistry,
    watcher_manager: fs_events::WatcherManager,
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
            enrich_run_registry: metadata_spotlight::new_run_registry(),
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
            enrich_run_registry: metadata_spotlight::new_run_registry(),
            watcher_manager: fs_events::WatcherManager::new(),
        }
    }

    pub fn list_sources(&self) -> ContextdResult<Vec<SourceWithGrantLevel>> {
        let index = self.index()?;
        source_registry::list_sources_with_grants(index.connection())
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
}

pub(crate) fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn new_id(prefix: &str) -> String {
    let counter = NEXT_CONTEXTD_ID.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{}-{counter}", epoch_ms())
}

pub fn default_context_db_path() -> PathBuf {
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
    use crate::contextd::source_registry::insert_fixture_source;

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
