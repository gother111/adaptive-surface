use super::audit_log::{self, AuditEventInput};
use super::context_index;
use super::extractors::{self, CONTENT_EXTRACTOR_VERSION};
use super::file_indexer::{
    self, FileChangeClassification, FileChangeIntent, MetadataFileUpsertStatus,
};
use super::permission_ledger::{self, PermissionLevel};
use super::source_registry::SourceRecord;
use super::{epoch_ms, ContextdError, ContextdResult, ContextdService};
use notify::event::{ModifyKind, RenameMode};
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const DEBOUNCE_WINDOW: Duration = Duration::from_millis(500);
const IDLE_RECV_TIMEOUT: Duration = Duration::from_secs(60);
const OPPORTUNISTIC_EXTRACT_DRAIN_BUDGET: usize = 25;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum WatchLifecycleState {
    Idle,
    Watching,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WatchApplySummary {
    pub upserted: usize,
    pub removed: usize,
    pub dropped: usize,
    pub invalidated: usize,
    pub enqueued: usize,
    pub duration_ms: u64,
    pub applied_at: u64,
}

impl WatchApplySummary {
    fn empty() -> Self {
        Self {
            upserted: 0,
            removed: 0,
            dropped: 0,
            invalidated: 0,
            enqueued: 0,
            duration_ms: 0,
            applied_at: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WatchStatus {
    pub source_id: String,
    pub state: WatchLifecycleState,
    pub applying: bool,
    pub started_at: Option<u64>,
    pub last_apply_summary: Option<WatchApplySummary>,
    pub error: Option<String>,
}

impl WatchStatus {
    fn idle(source_id: &str) -> Self {
        Self {
            source_id: source_id.to_string(),
            state: WatchLifecycleState::Idle,
            applying: false,
            started_at: None,
            last_apply_summary: None,
            error: None,
        }
    }
}

type WatchStateRegistry = Arc<Mutex<HashMap<String, WatchStatus>>>;

pub struct WatcherManager {
    handles: Mutex<HashMap<String, RunningWatch>>,
    states: WatchStateRegistry,
}

impl WatcherManager {
    pub fn new() -> Self {
        Self {
            handles: Mutex::new(HashMap::new()),
            states: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub(crate) fn start_watch(&self, input: WatchStartInput) -> ContextdResult<WatchStatus> {
        let mut handles = self.handles()?;
        if handles.contains_key(&input.source_id) {
            return Err(ContextdError::retryable(format!(
                "watch is already active for source {}; stop it before starting again",
                input.source_id
            )));
        }

        let (sender, receiver) = mpsc::channel::<WatchWorkerMessage>();
        let notify_sender = sender.clone();
        let mut watcher = match RecommendedWatcher::new(
            move |result: Result<notify::Event, notify::Error>| {
                let message = match result {
                    Ok(event) => WatchWorkerMessage::Notify(Ok(event)),
                    Err(error) => WatchWorkerMessage::Notify(Err(error.to_string())),
                };
                let _ = notify_sender.send(message);
            },
            Config::default(),
        ) {
            Ok(watcher) => watcher,
            Err(error) => {
                let message = format!("could not create filesystem watcher: {error}");
                set_failed_state(&self.states, &input.source_id, message.clone())?;
                return Err(ContextdError::retryable(message));
            }
        };

        if let Err(error) = watcher.watch(&input.root, RecursiveMode::Recursive) {
            let message = format!(
                "could not watch source root {}: {error}",
                input.root.display()
            );
            set_failed_state(&self.states, &input.source_id, message.clone())?;
            return Err(ContextdError::retryable(message));
        }

        let previous_summary = self
            .states()?
            .get(&input.source_id)
            .and_then(|state| state.last_apply_summary.clone());
        let started_at = epoch_ms();
        let status = WatchStatus {
            source_id: input.source_id.clone(),
            state: WatchLifecycleState::Watching,
            applying: false,
            started_at: Some(started_at),
            last_apply_summary: previous_summary,
            error: None,
        };
        self.states()?.insert(input.source_id.clone(), status.clone());

        let worker_states = Arc::clone(&self.states);
        let worker_input = WatchWorkerInput {
            source_id: input.source_id.clone(),
            source: input.source,
            root: input.root,
            db_path: input.db_path,
            receiver,
            states: worker_states,
        };
        let worker = thread::spawn(move || run_watch_worker(worker_input));
        handles.insert(
            input.source_id,
            RunningWatch {
                watcher,
                sender,
                worker: Some(worker),
            },
        );

        Ok(status)
    }

    pub(crate) fn stop_watch(&self, source_id: &str) -> ContextdResult<WatchStatus> {
        let handle = self.handles()?.remove(source_id);
        if let Some(mut handle) = handle {
            let _ = handle.sender.send(WatchWorkerMessage::Stop);
            drop(handle.watcher);
            if let Some(worker) = handle.worker.take() {
                let _ = worker.join();
            }
        }

        let previous_summary = self
            .states()?
            .get(source_id)
            .and_then(|state| state.last_apply_summary.clone());
        let status = WatchStatus {
            source_id: source_id.to_string(),
            state: WatchLifecycleState::Idle,
            applying: false,
            started_at: None,
            last_apply_summary: previous_summary,
            error: None,
        };
        self.states()?.insert(source_id.to_string(), status.clone());
        Ok(status)
    }

    pub(crate) fn get_status(&self, source_id: &str) -> ContextdResult<WatchStatus> {
        Ok(self
            .states()?
            .get(source_id)
            .cloned()
            .unwrap_or_else(|| WatchStatus::idle(source_id)))
    }

    fn handles(&self) -> ContextdResult<MutexGuard<'_, HashMap<String, RunningWatch>>> {
        self.handles
            .lock()
            .map_err(|_| ContextdError::retryable("contextd watcher registry lock was poisoned"))
    }

    fn states(&self) -> ContextdResult<MutexGuard<'_, HashMap<String, WatchStatus>>> {
        self.states
            .lock()
            .map_err(|_| ContextdError::retryable("contextd watch state registry lock was poisoned"))
    }
}

impl Drop for WatcherManager {
    fn drop(&mut self) {
        let Ok(mut handles) = self.handles.lock() else {
            return;
        };
        for (_, mut handle) in handles.drain() {
            let _ = handle.sender.send(WatchWorkerMessage::Stop);
            drop(handle.watcher);
            if let Some(worker) = handle.worker.take() {
                let _ = worker.join();
            }
        }
    }
}

pub(crate) struct WatchStartInput {
    pub source_id: String,
    pub source: SourceRecord,
    pub root: PathBuf,
    pub db_path: PathBuf,
}

struct RunningWatch {
    watcher: RecommendedWatcher,
    sender: mpsc::Sender<WatchWorkerMessage>,
    worker: Option<JoinHandle<()>>,
}

enum WatchWorkerMessage {
    Notify(Result<Event, String>),
    Stop,
}

struct WatchWorkerInput {
    source_id: String,
    source: SourceRecord,
    root: PathBuf,
    db_path: PathBuf,
    receiver: mpsc::Receiver<WatchWorkerMessage>,
    states: WatchStateRegistry,
}

fn run_watch_worker(input: WatchWorkerInput) {
    let mut pending = Vec::<Event>::new();
    let mut deadline = None::<Instant>;

    loop {
        let timeout = deadline
            .map(debounce_timeout)
            .unwrap_or(IDLE_RECV_TIMEOUT);
        match input.receiver.recv_timeout(timeout) {
            Ok(WatchWorkerMessage::Stop) => break,
            Ok(WatchWorkerMessage::Notify(Ok(event))) => {
                pending.push(event);
                deadline = Some(Instant::now() + DEBOUNCE_WINDOW);
            }
            Ok(WatchWorkerMessage::Notify(Err(message))) => {
                let _ = set_failed_state(&input.states, &input.source_id, message);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if pending.is_empty() {
                    deadline = None;
                    continue;
                }
                let events = std::mem::take(&mut pending);
                deadline = None;
                let _ = set_applying_state(&input.states, &input.source_id, true);
                match apply_watch_events(&input, &events) {
                    Ok(Some(summary)) => {
                        let _ = set_applied_state(&input.states, &input.source_id, summary);
                    }
                    Ok(None) => {
                        let _ = set_applying_state(&input.states, &input.source_id, false);
                    }
                    Err(error) => {
                        let _ = set_failed_state(&input.states, &input.source_id, error.message);
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}

fn debounce_timeout(deadline: Instant) -> Duration {
    let now = Instant::now();
    if deadline <= now {
        Duration::from_millis(0)
    } else {
        deadline.duration_since(now)
    }
}

fn apply_watch_events(
    input: &WatchWorkerInput,
    events: &[Event],
) -> ContextdResult<Option<WatchApplySummary>> {
    let actions = coalesce_notify_events(events);
    if actions.is_empty() {
        return Ok(None);
    }
    apply_watch_actions(
        &input.db_path,
        &input.source_id,
        &input.source,
        &input.root,
        &actions,
    )
    .map(Some)
}

fn apply_watch_actions(
    db_path: &Path,
    source_id: &str,
    source: &SourceRecord,
    root: &Path,
    actions: &[WatchAction],
) -> ContextdResult<WatchApplySummary> {
    let started = Instant::now();
    let service = ContextdService::open(db_path.to_path_buf())?;
    service.ensure_level(source_id, PermissionLevel::Metadata)?;
    let effective_level = {
        let index = service.index()?;
        permission_ledger::effective_level(index.connection(), source_id)?
    };
    let mut summary = WatchApplySummary::empty();
    let mut should_drain = false;

    {
        let mut index = service.index()?;
        let connection = index.connection_mut();

        for action in actions {
            match action {
                WatchAction::Upsert(path) => match file_indexer::classify_file_change(
                    root,
                    path,
                    FileChangeIntent::Upsert,
                ) {
                    FileChangeClassification::Upsert { path, depth } => apply_upsert(
                        connection,
                        source,
                        root,
                        &path,
                        depth,
                        effective_level,
                        &mut summary,
                        &mut should_drain,
                    )?,
                    FileChangeClassification::Remove { external_id } => {
                        summary.removed += file_indexer::remove_file_record(connection, &external_id)?;
                    }
                    FileChangeClassification::Drop => summary.dropped += 1,
                },
                WatchAction::Remove(path) => match file_indexer::classify_file_change(
                    root,
                    path,
                    FileChangeIntent::Remove,
                ) {
                    FileChangeClassification::Remove { external_id } => {
                        summary.removed += file_indexer::remove_file_record(connection, &external_id)?;
                    }
                    FileChangeClassification::Upsert { path, depth } => apply_upsert(
                        connection,
                        source,
                        root,
                        &path,
                        depth,
                        effective_level,
                        &mut summary,
                        &mut should_drain,
                    )?,
                    FileChangeClassification::Drop => summary.dropped += 1,
                },
                WatchAction::Drop(_) => summary.dropped += 1,
            }
        }
    }

    if should_drain {
        extractors::drain(
            &service,
            source_id,
            Some(OPPORTUNISTIC_EXTRACT_DRAIN_BUDGET),
        )?;
    }

    summary.duration_ms = started.elapsed().as_millis() as u64;
    summary.applied_at = epoch_ms();
    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "watch.apply".to_string(),
            object_id: None,
            source_id: Some(source_id.to_string()),
            details: json!(summary),
        },
    )?;
    Ok(summary)
}

fn apply_upsert(
    connection: &rusqlite::Connection,
    source: &SourceRecord,
    root: &Path,
    path: &Path,
    depth: usize,
    effective_level: PermissionLevel,
    summary: &mut WatchApplySummary,
    should_drain: &mut bool,
) -> ContextdResult<()> {
    let external_id = path.to_string_lossy().to_string();
    let previous = context_index::get_context_object_by_external_id(
        connection,
        "finder",
        &external_id,
    )?;
    let previous_was_content = previous
        .as_ref()
        .map(was_content_extracted)
        .unwrap_or(false);

    match file_indexer::upsert_file_record(connection, source, root, path, depth)? {
        MetadataFileUpsertStatus::Inserted | MetadataFileUpsertStatus::Updated => {
            summary.upserted += 1;
            if previous_was_content {
                let Some(object) = context_index::get_context_object_by_external_id(
                    connection,
                    "finder",
                    &external_id,
                )? else {
                    return Ok(());
                };
                context_index::mark_context_object_stale_after(
                    connection,
                    &object.id,
                    epoch_ms(),
                )?;
                summary.invalidated += 1;
                if effective_level >= PermissionLevel::Content
                    && extractors::enqueue_object(connection, &object)?
                {
                    summary.enqueued += 1;
                    *should_drain = true;
                }
            }
        }
        MetadataFileUpsertStatus::Dropped => summary.dropped += 1,
    }
    Ok(())
}

fn was_content_extracted(object: &super::ContextObject) -> bool {
    object.provenance.extractor_version == CONTENT_EXTRACTOR_VERSION
        || object.freshness.extraction_version == CONTENT_EXTRACTOR_VERSION
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum WatchAction {
    Upsert(PathBuf),
    Remove(PathBuf),
    Drop(PathBuf),
}

#[derive(Debug, Clone, Copy)]
enum WatchActionKind {
    Upsert,
    Remove,
    Drop,
}

fn coalesce_notify_events(events: &[Event]) -> Vec<WatchAction> {
    let mut latest_by_path = HashMap::<PathBuf, (usize, WatchActionKind)>::new();
    let mut sequence = 0usize;

    for event in events {
        for action in classify_notify_event(event) {
            let (path, kind) = match action {
                WatchAction::Upsert(path) => (path, WatchActionKind::Upsert),
                WatchAction::Remove(path) => (path, WatchActionKind::Remove),
                WatchAction::Drop(path) => (path, WatchActionKind::Drop),
            };
            latest_by_path.insert(path, (sequence, kind));
            sequence += 1;
        }
    }

    let mut entries = latest_by_path.into_iter().collect::<Vec<_>>();
    entries.sort_by_key(|(_, (sequence, _))| *sequence);
    entries
        .into_iter()
        .map(|(path, (_, kind))| match kind {
            WatchActionKind::Upsert => WatchAction::Upsert(path),
            WatchActionKind::Remove => WatchAction::Remove(path),
            WatchActionKind::Drop => WatchAction::Drop(path),
        })
        .collect()
}

fn classify_notify_event(event: &Event) -> Vec<WatchAction> {
    match &event.kind {
        EventKind::Remove(_) => event
            .paths
            .iter()
            .cloned()
            .map(WatchAction::Remove)
            .collect(),
        EventKind::Modify(ModifyKind::Name(RenameMode::From)) => event
            .paths
            .iter()
            .cloned()
            .map(WatchAction::Remove)
            .collect(),
        EventKind::Modify(ModifyKind::Name(RenameMode::To)) => event
            .paths
            .iter()
            .cloned()
            .map(WatchAction::Upsert)
            .collect(),
        EventKind::Modify(ModifyKind::Name(RenameMode::Both)) => {
            if event.paths.len() >= 2 {
                vec![
                    WatchAction::Remove(event.paths[0].clone()),
                    WatchAction::Upsert(event.paths[event.paths.len() - 1].clone()),
                ]
            } else {
                event
                    .paths
                    .iter()
                    .cloned()
                    .map(WatchAction::Upsert)
                    .collect()
            }
        }
        EventKind::Modify(ModifyKind::Name(_)) => {
            if event.paths.len() >= 2 {
                let mut actions = Vec::with_capacity(event.paths.len());
                actions.push(WatchAction::Remove(event.paths[0].clone()));
                actions.extend(event.paths.iter().skip(1).cloned().map(WatchAction::Upsert));
                actions
            } else {
                event
                    .paths
                    .iter()
                    .cloned()
                    .map(WatchAction::Upsert)
                    .collect()
            }
        }
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Any => event
            .paths
            .iter()
            .cloned()
            .map(WatchAction::Upsert)
            .collect(),
        EventKind::Access(_) | EventKind::Other => event
            .paths
            .iter()
            .cloned()
            .map(WatchAction::Drop)
            .collect(),
    }
}

fn set_applying_state(
    states: &WatchStateRegistry,
    source_id: &str,
    applying: bool,
) -> ContextdResult<()> {
    let mut states = states
        .lock()
        .map_err(|_| ContextdError::retryable("contextd watch state registry lock was poisoned"))?;
    let previous = states
        .remove(source_id)
        .unwrap_or_else(|| WatchStatus::idle(source_id));
    states.insert(
        source_id.to_string(),
        WatchStatus {
            source_id: source_id.to_string(),
            state: WatchLifecycleState::Watching,
            applying,
            started_at: previous.started_at.or_else(|| Some(epoch_ms())),
            last_apply_summary: previous.last_apply_summary,
            error: None,
        },
    );
    Ok(())
}

fn set_applied_state(
    states: &WatchStateRegistry,
    source_id: &str,
    summary: WatchApplySummary,
) -> ContextdResult<()> {
    let mut states = states
        .lock()
        .map_err(|_| ContextdError::retryable("contextd watch state registry lock was poisoned"))?;
    let previous = states
        .remove(source_id)
        .unwrap_or_else(|| WatchStatus::idle(source_id));
    states.insert(
        source_id.to_string(),
        WatchStatus {
            source_id: source_id.to_string(),
            state: WatchLifecycleState::Watching,
            applying: false,
            started_at: previous.started_at.or_else(|| Some(epoch_ms())),
            last_apply_summary: Some(summary),
            error: None,
        },
    );
    Ok(())
}

fn set_failed_state(
    states: &WatchStateRegistry,
    source_id: &str,
    message: String,
) -> ContextdResult<()> {
    let mut states = states
        .lock()
        .map_err(|_| ContextdError::retryable("contextd watch state registry lock was poisoned"))?;
    let previous = states
        .remove(source_id)
        .unwrap_or_else(|| WatchStatus::idle(source_id));
    states.insert(
        source_id.to_string(),
        WatchStatus {
            source_id: source_id.to_string(),
            state: WatchLifecycleState::Failed,
            applying: false,
            started_at: previous.started_at,
            last_apply_summary: previous.last_apply_summary,
            error: Some(message),
        },
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::{self, list_context_objects};
    use crate::contextd::extractors;
    use crate::contextd::permission_ledger::{self, PermissionGrantRequest};
    use crate::contextd::source_registry::{self, SourceInput};
    use notify::event::RemoveKind;
    use serde_json::Value;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::thread;

    static NEXT_TEST_DIR: AtomicU64 = AtomicU64::new(1);

    struct TempFixture {
        root: PathBuf,
        watched: PathBuf,
        db_path: PathBuf,
    }

    impl TempFixture {
        fn new(label: &str) -> Self {
            let id = NEXT_TEST_DIR.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "adaptive-surface-fs-events-{label}-{}-{id}",
                std::process::id()
            ));
            let watched = root.join("watched");
            fs::create_dir_all(&watched).expect("fixture watch root should be created");
            Self {
                db_path: root.join("context.db"),
                root,
                watched,
            }
        }

        fn write(&self, relative: &str, contents: &str) -> PathBuf {
            let path = self.watched.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).expect("fixture parent should be created");
            }
            fs::write(&path, contents).expect("fixture file should be written");
            path
        }

        fn write_bytes(&self, relative: &str, contents: &[u8]) -> PathBuf {
            let path = self.watched.join(relative);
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
    fn debounce_coalesces_same_path_and_preserves_rename_edges() {
        let first = PathBuf::from("/tmp/context-watch/file.txt");
        let old = PathBuf::from("/tmp/context-watch/old.txt");
        let new = PathBuf::from("/tmp/context-watch/new.txt");
        let events = vec![
            Event::new(EventKind::Any).add_path(first.clone()),
            Event::new(EventKind::Any).add_path(first.clone()),
            Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)))
                .add_path(old.clone())
                .add_path(new.clone()),
        ];

        assert_eq!(
            coalesce_notify_events(&events),
            vec![
                WatchAction::Upsert(first),
                WatchAction::Remove(old),
                WatchAction::Upsert(new),
            ]
        );
    }

    #[test]
    fn classify_remove_event_as_remove_action() {
        let removed = PathBuf::from("/tmp/context-watch/removed.txt");
        let event = Event::new(EventKind::Remove(RemoveKind::Any)).add_path(removed.clone());

        assert_eq!(
            classify_notify_event(&event),
            vec![WatchAction::Remove(removed)]
        );
    }

    #[test]
    fn skip_rule_parity_drops_node_modules_and_hidden_paths() {
        let fixture = TempFixture::new("skip");
        let node_module_path = fixture.write("node_modules/pkg/index.js", "skip");
        let hidden_path = fixture.write("notes/.secret/file.txt", "skip");
        let root = fixture
            .watched
            .canonicalize()
            .expect("watch root should canonicalize");

        assert_eq!(
            file_indexer::classify_file_change(
                &root,
                &node_module_path,
                FileChangeIntent::Upsert,
            ),
            FileChangeClassification::Drop
        );
        assert_eq!(
            file_indexer::classify_file_change(&root, &hidden_path, FileChangeIntent::Upsert),
            FileChangeClassification::Drop
        );
    }

    #[test]
    fn revocation_stops_watcher_when_source_drops_below_metadata() {
        let fixture = TempFixture::new("revoke");
        let service = ContextdService::open(fixture.db_path.clone()).expect("service should open");
        let grant = insert_finder_source(&service, "finder:revoke", &fixture.watched, true)
            .expect("grant should exist");

        service
            .start_watch("finder:revoke".to_string())
            .expect("watch should start");
        assert_eq!(
            service
                .get_watch_status("finder:revoke".to_string())
                .expect("watch status should load")
                .state,
            WatchLifecycleState::Watching
        );

        service
            .revoke_permission(grant.id)
            .expect("permission revoke should stop watch");

        assert_eq!(
            service
                .get_watch_status("finder:revoke".to_string())
                .expect("watch status should load")
                .state,
            WatchLifecycleState::Idle
        );
    }

    #[test]
    fn live_watcher_indexes_created_file() {
        let fixture = TempFixture::new("live");
        let service = ContextdService::open(fixture.db_path.clone()).expect("service should open");
        insert_finder_source(&service, "finder:live", &fixture.watched, true)
            .expect("grant should exist");

        service
            .start_watch("finder:live".to_string())
            .expect("watch should start");
        thread::sleep(Duration::from_millis(250));
        fixture.write("Live Note.md", "metadata only");

        let deadline = Instant::now() + Duration::from_secs(6);
        let mut found = false;
        while Instant::now() < deadline {
            let results = service
                .search_files("live".to_string(), 10)
                .expect("search should execute");
            if results.iter().any(|object| object.title == "Live Note.md") {
                found = true;
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        let _ = service.stop_watch("finder:live".to_string());

        assert!(found, "created file should appear in context index");
        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert!(objects.iter().all(|object| object.text_preview.is_none()));
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        assert!(audit_events
            .iter()
            .any(|event| event.action == "watch.apply"
                && event.details["upserted"].as_u64() == Some(1)));
    }

    #[test]
    fn watch_apply_invalidates_and_enqueues_content_level_file() {
        let fixture = TempFixture::new("content-invalidate");
        let source_id = "finder:content-invalidate";
        let path = fixture.write_bytes("Plan.pdf", &minimal_pdf_bytes("before needle"));
        let service = ContextdService::open(fixture.db_path.clone()).expect("service should open");
        insert_finder_source_with_level(
            &service,
            source_id,
            &fixture.watched,
            PermissionLevel::Content,
        );
        file_indexer::index_source(&service, source_id).expect("index should run");
        extractors::extract_source(&service, source_id, Some(10)).expect("extract should run");

        fs::write(&path, minimal_pdf_bytes("after needle")).expect("fixture file should update");
        let root = fixture
            .watched
            .canonicalize()
            .expect("watch root should canonicalize");
        let source = load_source(&service, source_id);
        let summary = apply_watch_actions(
            &fixture.db_path,
            source_id,
            &source,
            &root,
            &[WatchAction::Upsert(path.clone())],
        )
        .expect("watch apply should run");

        assert_eq!(summary.invalidated, 1);
        assert_eq!(summary.enqueued, 1);
        assert_eq!(queued_count(&service, source_id), 0);

        let index = service.index().expect("index should lock");
        let object = context_index::get_context_object_by_external_id(
            index.connection(),
            "finder",
            &path.to_string_lossy(),
        )
        .expect("object lookup should run")
        .expect("object should remain indexed");
        assert_eq!(
            object.provenance.extractor_version,
            extractors::CONTENT_EXTRACTOR_VERSION
        );
        assert_eq!(object.freshness.stale_after, None);
    }

    #[test]
    fn watch_apply_invalidates_without_enqueue_below_content_level() {
        let fixture = TempFixture::new("metadata-invalidate");
        let source_id = "finder:metadata-invalidate";
        let path = fixture.write_bytes("Plan.pdf", &minimal_pdf_bytes("before needle"));
        let service = ContextdService::open(fixture.db_path.clone()).expect("service should open");
        let content_grant = insert_finder_source_with_level(
            &service,
            source_id,
            &fixture.watched,
            PermissionLevel::Content,
        );
        file_indexer::index_source(&service, source_id).expect("index should run");
        extractors::extract_source(&service, source_id, Some(10)).expect("extract should run");
        service
            .revoke_permission(content_grant.id)
            .expect("content grant should revoke");
        service
            .grant_permission(PermissionGrantRequest {
                source_id: source_id.to_string(),
                level: PermissionLevel::Metadata,
                scope: json!({ "paths": [fixture.watched.to_string_lossy().to_string()] }),
                granted_via: Some("unit-test".to_string()),
            })
            .expect("metadata grant should insert");

        fs::write(&path, minimal_pdf_bytes("after needle")).expect("fixture file should update");
        let root = fixture
            .watched
            .canonicalize()
            .expect("watch root should canonicalize");
        let source = load_source(&service, source_id);
        let summary = apply_watch_actions(
            &fixture.db_path,
            source_id,
            &source,
            &root,
            &[WatchAction::Upsert(path.clone())],
        )
        .expect("watch apply should run");

        assert_eq!(summary.invalidated, 1);
        assert_eq!(summary.enqueued, 0);
        assert_eq!(queued_count(&service, source_id), 0);

        let index = service.index().expect("index should lock");
        let object = context_index::get_context_object_by_external_id(
            index.connection(),
            "finder",
            &path.to_string_lossy(),
        )
        .expect("object lookup should run")
        .expect("object should remain indexed");
        assert!(object.freshness.stale_after.is_some());
    }

    #[test]
    fn watch_status_exposes_applying_during_synthetic_batch() {
        let states = Arc::new(Mutex::new(HashMap::new()));
        set_applying_state(&states, "finder:status", true).expect("applying state should set");
        let applying = states
            .lock()
            .expect("state lock should succeed")
            .get("finder:status")
            .cloned()
            .expect("status should exist");
        assert_eq!(applying.state, WatchLifecycleState::Watching);
        assert!(applying.applying);

        set_applied_state(&states, "finder:status", WatchApplySummary::empty())
            .expect("applied state should set");
        let applied = states
            .lock()
            .expect("state lock should succeed")
            .get("finder:status")
            .cloned()
            .expect("status should exist");
        assert!(!applied.applying);
        assert!(applied.last_apply_summary.is_some());
    }

    #[test]
    fn watch_apply_opportunistic_drain_respects_budget() {
        let fixture = TempFixture::new("drain-budget");
        let source_id = "finder:drain-budget";
        let service = ContextdService::open(fixture.db_path.clone()).expect("service should open");
        insert_finder_source_with_level(
            &service,
            source_id,
            &fixture.watched,
            PermissionLevel::Content,
        );
        let mut paths = Vec::new();
        for index in 0..26 {
            paths.push(fixture.write_bytes(
                &format!("Plan-{index}.pdf"),
                &minimal_pdf_bytes(&format!("before {index}")),
            ));
        }
        file_indexer::index_source(&service, source_id).expect("index should run");
        extractors::extract_source(&service, source_id, Some(100)).expect("extract should run");

        for (index, path) in paths.iter().enumerate() {
            fs::write(path, minimal_pdf_bytes(&format!("after {index}")))
                .expect("fixture file should update");
        }

        let root = fixture
            .watched
            .canonicalize()
            .expect("watch root should canonicalize");
        let source = load_source(&service, source_id);
        let actions = paths
            .iter()
            .cloned()
            .map(WatchAction::Upsert)
            .collect::<Vec<_>>();
        let summary = apply_watch_actions(&fixture.db_path, source_id, &source, &root, &actions)
            .expect("watch apply should run");

        assert_eq!(summary.invalidated, 26);
        assert_eq!(summary.enqueued, 26);
        assert_eq!(queued_count(&service, source_id), 1);
    }

    fn insert_finder_source(
        service: &ContextdService,
        source_id: &str,
        root: &Path,
        grant: bool,
    ) -> Option<permission_ledger::PermissionGrantRecord> {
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
            return Some(
                grant_level(index.connection_mut(), source_id, root, PermissionLevel::Metadata),
            );
        }
        None
    }

    fn insert_finder_source_with_level(
        service: &ContextdService,
        source_id: &str,
        root: &Path,
        level: PermissionLevel,
    ) -> permission_ledger::PermissionGrantRecord {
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

        grant_level(index.connection_mut(), source_id, root, level)
    }

    fn grant_level(
        connection: &mut rusqlite::Connection,
        source_id: &str,
        root: &Path,
        level: PermissionLevel,
    ) -> permission_ledger::PermissionGrantRecord {
        permission_ledger::grant(
            connection,
            PermissionGrantRequest {
                source_id: source_id.to_string(),
                level,
                scope: json!({ "paths": [root.to_string_lossy().to_string()] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("grant should insert")
    }

    fn load_source(service: &ContextdService, source_id: &str) -> SourceRecord {
        let index = service.index().expect("index should lock");
        source_registry::get_source(index.connection(), source_id).expect("source should load")
    }

    fn queued_count(service: &ContextdService, source_id: &str) -> usize {
        let index = service.index().expect("index should lock");
        index
            .connection()
            .query_row(
                "select count(*)
                 from extraction_queue q
                 join context_objects o on o.id = q.object_id
                 where q.state = 'queued'
                   and json_extract(o.json_payload, '$.source.permissionScope.sourceId') = ?1",
                rusqlite::params![source_id],
                |row| row.get::<_, i64>(0),
            )
            .map(|count| count as usize)
            .expect("queued extraction count should query")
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
}
