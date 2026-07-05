pub mod audit_log;
pub mod context_index;
pub mod permission_ledger;
pub mod source_detector;
pub mod source_registry;

pub use context_index::{
    ContextEvidence, ContextObject, ContextObjectFreshness, ContextObjectPrivacy,
    ContextObjectProvenance, ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
};
pub use permission_ledger::{PermissionGrantRecord, PermissionGrantRequest, PermissionLevel};
pub use source_registry::{ReadinessMap, SourceRecord, SourceWithGrantLevel};

use context_index::ContextIndex;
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
}

impl ContextdService {
    pub fn new_app() -> ContextdResult<Self> {
        Self::open(default_context_db_path())
    }

    pub fn open(path: PathBuf) -> ContextdResult<Self> {
        Ok(Self {
            index: Mutex::new(ContextIndex::open(path)?),
        })
    }

    #[cfg(test)]
    pub fn in_memory() -> Self {
        Self {
            index: Mutex::new(
                ContextIndex::open_in_memory()
                    .unwrap_or_else(|error| panic!("in-memory context index should initialize: {error}")),
            ),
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

    pub fn revoke_permission(&self, grant_id: String) -> ContextdResult<PermissionGrantRecord> {
        let mut index = self.index()?;
        permission_ledger::revoke(index.connection_mut(), &grant_id)
    }

    fn index(&self) -> ContextdResult<MutexGuard<'_, ContextIndex>> {
        self.index
            .lock()
            .map_err(|_| ContextdError::retryable("contextd index lock was poisoned"))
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

fn default_context_db_path() -> PathBuf {
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("Library")
        .join("Application Support")
        .join("Adaptive Surface")
        .join("context.db")
}
