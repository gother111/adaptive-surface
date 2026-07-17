use super::contracts::{
    ControlPlaneError, ControlPlaneErrorKind, ControlPlaneSessionSnapshot, ObjectiveId,
    RequestLedgerRecord, RequestStatus, RuntimeEventEnvelope, SafeDiagnostic, SessionId,
    TaskGraphId, RunId, CONTROL_PLANE_PROTOCOL_VERSION,
};
use super::data_guard::{scrub_event_for_persistence, scrub_snapshot_for_persistence};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

pub trait ControlPlaneRepository: Send {
    fn append_event(&mut self, event: &RuntimeEventEnvelope) -> Result<(), ControlPlaneError>;
    fn save_snapshot(&mut self, snapshot: &ControlPlaneSessionSnapshot) -> Result<(), ControlPlaneError>;
    fn save_events_and_snapshot(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
    ) -> Result<(), ControlPlaneError>;
    fn save_events_snapshot_and_request(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
        request: Option<&RequestLedgerRecord>,
    ) -> Result<(), ControlPlaneError>;
    fn save_events_snapshot_and_request_status(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
        request_status: Option<RequestStatusUpdate<'_>>,
    ) -> Result<(), ControlPlaneError>;
    fn load_events(&mut self) -> Result<Vec<RuntimeEventEnvelope>, ControlPlaneError>;
    fn max_event_sequence(&mut self) -> Result<u64, ControlPlaneError>;
    fn load_events_after(
        &mut self,
        session_id: &SessionId,
        after_sequence: u64,
        limit: usize,
    ) -> Result<Vec<RuntimeEventEnvelope>, ControlPlaneError>;
    fn load_snapshots(&mut self) -> Result<Vec<ControlPlaneSessionSnapshot>, ControlPlaneError>;
    fn load_request(&mut self, client_request_id: &str)
        -> Result<Option<RequestLedgerRecord>, ControlPlaneError>;
    fn load_requests(&mut self) -> Result<Vec<RequestLedgerRecord>, ControlPlaneError>;
    fn update_request_status(
        &mut self,
        client_request_id: &str,
        status: RequestStatus,
        terminal_at_ms: Option<u64>,
        safe_diagnostic: Option<SafeDiagnostic>,
    ) -> Result<(), ControlPlaneError>;
}

#[derive(Clone)]
pub struct RequestStatusUpdate<'a> {
    pub client_request_id: &'a str,
    pub status: RequestStatus,
    pub terminal_at_ms: Option<u64>,
    pub safe_diagnostic: Option<&'a SafeDiagnostic>,
}

#[derive(Default)]
pub struct InMemoryControlPlaneRepository {
    events: Vec<RuntimeEventEnvelope>,
    snapshots: Vec<ControlPlaneSessionSnapshot>,
    requests: BTreeMap<String, RequestLedgerRecord>,
}

impl InMemoryControlPlaneRepository {
    pub fn new() -> Self {
        Self::default()
    }
}

impl ControlPlaneRepository for InMemoryControlPlaneRepository {
    fn append_event(&mut self, event: &RuntimeEventEnvelope) -> Result<(), ControlPlaneError> {
        let event = scrub_event_for_persistence(event);
        if self
            .events
            .iter()
            .any(|existing| existing.event_id == event.event_id || (existing.session_id == event.session_id && existing.sequence == event.sequence))
        {
            return Err(ControlPlaneError::new(
                ControlPlaneErrorKind::DuplicateDispatch,
                "runtime event identity or sequence already exists",
            ));
        }
        self.events.push(event);
        Ok(())
    }

    fn save_snapshot(&mut self, snapshot: &ControlPlaneSessionSnapshot) -> Result<(), ControlPlaneError> {
        let snapshot = scrub_snapshot_for_persistence(snapshot);
        self.snapshots
            .retain(|existing| existing.session_id != snapshot.session_id);
        self.snapshots.push(snapshot);
        Ok(())
    }

    fn save_events_and_snapshot(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
    ) -> Result<(), ControlPlaneError> {
        self.save_events_snapshot_and_request(events, snapshot, None)
    }

    fn save_events_snapshot_and_request(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
        request: Option<&RequestLedgerRecord>,
    ) -> Result<(), ControlPlaneError> {
        let events_before = self.events.clone();
        let snapshots_before = self.snapshots.clone();
        let requests_before = self.requests.clone();

        for event in events {
            if let Err(error) = self.append_event(event) {
                self.events = events_before;
                self.snapshots = snapshots_before;
                self.requests = requests_before;
                return Err(error);
            }
        }

        if let Some(request) = request {
            if self.requests.contains_key(&request.client_request_id) {
                self.events = events_before;
                self.snapshots = snapshots_before;
                self.requests = requests_before;
                return Err(ControlPlaneError::new(
                    ControlPlaneErrorKind::DuplicateDispatch,
                    "client request already exists",
                ));
            }
            self.requests
                .insert(request.client_request_id.clone(), request.clone());
        }

        if let Err(error) = self.save_snapshot(snapshot) {
            self.events = events_before;
            self.snapshots = snapshots_before;
            self.requests = requests_before;
            return Err(error);
        }
        Ok(())
    }

    fn save_events_snapshot_and_request_status(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
        request_status: Option<RequestStatusUpdate<'_>>,
    ) -> Result<(), ControlPlaneError> {
        let events_before = self.events.clone();
        let snapshots_before = self.snapshots.clone();
        let requests_before = self.requests.clone();
        if let Err(error) = self.save_events_and_snapshot(events, snapshot) {
            self.events = events_before;
            self.snapshots = snapshots_before;
            self.requests = requests_before;
            return Err(error);
        }
        if let Some(update) = request_status {
            let Some(request) = self.requests.get_mut(update.client_request_id) else {
                self.events = events_before;
                self.snapshots = snapshots_before;
                self.requests = requests_before;
                return Err(ControlPlaneError::new(
                    ControlPlaneErrorKind::RecoveryRequiresVerification,
                    "request ledger record was not found for status update",
                ));
            };
            request.status = update.status;
            request.terminal_at_ms = update.terminal_at_ms;
            request.safe_diagnostic = update.safe_diagnostic.cloned();
        }
        Ok(())
    }

    fn load_events(&mut self) -> Result<Vec<RuntimeEventEnvelope>, ControlPlaneError> {
        Ok(self.events.clone())
    }

    fn max_event_sequence(&mut self) -> Result<u64, ControlPlaneError> {
        Ok(self.events.iter().map(|event| event.sequence).max().unwrap_or(0))
    }

    fn load_events_after(
        &mut self,
        session_id: &SessionId,
        after_sequence: u64,
        limit: usize,
    ) -> Result<Vec<RuntimeEventEnvelope>, ControlPlaneError> {
        Ok(self
            .events
            .iter()
            .filter(|event| &event.session_id == session_id && event.sequence > after_sequence)
            .take(limit.clamp(1, 500))
            .cloned()
            .collect())
    }

    fn load_snapshots(&mut self) -> Result<Vec<ControlPlaneSessionSnapshot>, ControlPlaneError> {
        Ok(self.snapshots.clone())
    }

    fn load_request(
        &mut self,
        client_request_id: &str,
    ) -> Result<Option<RequestLedgerRecord>, ControlPlaneError> {
        Ok(self.requests.get(client_request_id).cloned())
    }

    fn load_requests(&mut self) -> Result<Vec<RequestLedgerRecord>, ControlPlaneError> {
        Ok(self.requests.values().cloned().collect())
    }

    fn update_request_status(
        &mut self,
        client_request_id: &str,
        status: RequestStatus,
        terminal_at_ms: Option<u64>,
        safe_diagnostic: Option<SafeDiagnostic>,
    ) -> Result<(), ControlPlaneError> {
        let Some(request) = self.requests.get_mut(client_request_id) else {
            return Err(ControlPlaneError::new(
                ControlPlaneErrorKind::RecoveryRequiresVerification,
                "request ledger record was not found for status update",
            ));
        };
        request.status = status;
        request.terminal_at_ms = terminal_at_ms;
        request.safe_diagnostic = safe_diagnostic;
        Ok(())
    }
}

pub struct SqliteControlPlaneRepository {
    connection: Connection,
}

pub(crate) const CURRENT_CONTROL_PLANE_SCHEMA_VERSION: u32 = 3;

impl SqliteControlPlaneRepository {
    pub fn open(path: PathBuf) -> Result<Self, ControlPlaneError> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| ControlPlaneError {
                kind: ControlPlaneErrorKind::Io,
                message: format!("could not create control-plane data directory {}", parent.display()),
                raw_diagnostic: Some(error.to_string()),
                retryable: true,
            })?;
        }

        let connection = Connection::open(&path)
            .map_err(sqlite_error("could not open control-plane SQLite repository"))?;
        let mut repository = Self { connection };
        repository.init()?;
        Ok(repository)
    }

    fn init(&mut self) -> Result<(), ControlPlaneError> {
        initialize_control_plane_schema(&mut self.connection)
    }

    fn save_events_snapshot_request_internal(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
        request: Option<&RequestLedgerRecord>,
        request_status: Option<RequestStatusUpdate<'_>>,
    ) -> Result<(), ControlPlaneError> {
        let persisted_snapshot = scrub_snapshot_for_persistence(snapshot);
        let json = serde_json::to_string(&persisted_snapshot)
            .map_err(json_error("could not serialize session snapshot"))?;
        let transaction = self
            .connection
            .transaction()
            .map_err(sqlite_error("could not start control-plane persistence transaction"))?;

        for event in events {
            let persisted_event = scrub_event_for_persistence(event);
            let event_json = serde_json::to_string(&persisted_event)
                .map_err(json_error("could not serialize runtime event"))?;
            transaction
                .execute(
                    "insert into runtime_events
                     (event_id, sequence, session_id, objective_id, occurred_at_ms, payload_json)
                     values (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        persisted_event.event_id.as_str(),
                        persisted_event.sequence as i64,
                        persisted_event.session_id.as_str(),
                        persisted_event.objective_id.as_str(),
                        persisted_event.occurred_at_ms as i64,
                        event_json,
                    ],
                )
                .map_err(sqlite_error("could not append runtime event"))?;
        }

        if let Some(request) = request {
            let diagnostic_json = request
                .safe_diagnostic
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(json_error("could not serialize request diagnostic"))?;
            transaction
                .execute(
                    "insert into request_ledger
                     (client_request_id, request_fingerprint, session_id, objective_id, run_id, graph_id,
                      plan_revision, status, accepted_at_ms, terminal_at_ms, safe_diagnostic_json)
                     values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        request.client_request_id,
                        request.request_fingerprint,
                        request.session_id.as_str(),
                        request.objective_id.as_str(),
                        request.run_id.as_str(),
                        request.graph_id.as_ref().map(|graph_id| graph_id.as_str()),
                        request.plan_revision as i64,
                        request_status_key(&request.status),
                        request.accepted_at_ms as i64,
                        request.terminal_at_ms.map(|value| value as i64),
                        diagnostic_json,
                    ],
                )
                .map_err(sqlite_error("could not insert request ledger record"))?;
        }

        transaction
            .execute(
                "insert into session_snapshots
                 (session_id, plan_revision, updated_sequence, snapshot_json)
                 values (?1, ?2, ?3, ?4)
                 on conflict(session_id) do update set
                   plan_revision=excluded.plan_revision,
                   updated_sequence=excluded.updated_sequence,
                   snapshot_json=excluded.snapshot_json",
                params![
                    snapshot.session_id.as_str(),
                    snapshot.plan_revision as i64,
                    snapshot.next_sequence.saturating_sub(1) as i64,
                    json,
                ],
            )
            .map_err(sqlite_error("could not save session snapshot"))?;

        if let Some(update) = request_status {
            let diagnostic_json = update
                .safe_diagnostic
                .map(serde_json::to_string)
                .transpose()
                .map_err(json_error("could not serialize request diagnostic"))?;
            let updated = transaction
                .execute(
                    "update request_ledger
                     set status = ?2, terminal_at_ms = ?3, safe_diagnostic_json = ?4
                     where client_request_id = ?1",
                    params![
                        update.client_request_id,
                        request_status_key(&update.status),
                        update.terminal_at_ms.map(|value| value as i64),
                        diagnostic_json,
                    ],
                )
                .map_err(sqlite_error("could not update request ledger status"))?;
            if updated == 0 {
                return Err(ControlPlaneError::new(
                    ControlPlaneErrorKind::RecoveryRequiresVerification,
                    "request ledger record was not found for status update",
                ));
            }
        }

        transaction
            .commit()
            .map_err(sqlite_error("could not commit control-plane persistence transaction"))?;
        Ok(())
    }
}

pub(crate) fn initialize_control_plane_schema(
    connection: &mut Connection,
) -> Result<(), ControlPlaneError> {
    connection
        .execute_batch(
            "pragma journal_mode = wal;
             pragma foreign_keys = on;
             pragma busy_timeout = 3000;
             pragma secure_delete = on;
             create table if not exists control_plane_schema (
               schema_key text primary key not null,
               schema_value text not null
             );",
        )
        .map_err(sqlite_error("could not initialize control-plane SQLite pragmas"))?;

    let raw_version = connection
        .query_row(
            "select schema_value from control_plane_schema where schema_key = 'version'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(sqlite_error("could not read control-plane schema version"))?;
    let version = match raw_version {
        None => 0,
        Some(raw) => raw.parse::<u32>().map_err(|_| {
            ControlPlaneError::new(
                ControlPlaneErrorKind::RecoveryRequiresVerification,
                "control-plane schema version is invalid",
            )
        })?,
    };

    match version {
        0 if database_has_no_unversioned_application_tables(connection)? => {
            apply_schema_migration(connection, CONTROL_PLANE_SCHEMA_V2, true)
        }
        0 => Err(ControlPlaneError::new(
            ControlPlaneErrorKind::RecoveryRequiresVerification,
            "unversioned control-plane database contains application tables",
        )),
        2 => apply_schema_migration(connection, CONTROL_PLANE_SCHEMA_V2, true),
        CURRENT_CONTROL_PLANE_SCHEMA_VERSION => {
            verify_base_control_plane_schema(connection)?;
            verify_context_capsule_schema(connection)
        }
        _ => Err(ControlPlaneError::new(
            ControlPlaneErrorKind::RecoveryRequiresVerification,
            "control-plane schema version is unsupported",
        )),
    }
}

fn database_has_no_unversioned_application_tables(
    connection: &Connection,
) -> Result<bool, ControlPlaneError> {
    connection
        .query_row(
            "select count(*) from sqlite_master
             where type = 'table'
               and name not like 'sqlite_%'
               and name <> 'control_plane_schema'",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map(|count| count == 0)
        .map_err(sqlite_error("could not inspect unversioned control-plane database"))
}

fn apply_schema_migration(
    connection: &mut Connection,
    base_schema: &str,
    add_context_capsules: bool,
) -> Result<(), ControlPlaneError> {
    let transaction = connection
        .transaction()
        .map_err(sqlite_error("could not start control-plane schema migration"))?;
    if !base_schema.is_empty() {
        transaction
            .execute_batch(base_schema)
            .map_err(sqlite_error("could not create control-plane v2 schema"))?;
        verify_base_control_plane_schema(&transaction)?;
    }
    if add_context_capsules {
        transaction
            .execute_batch(CONTEXT_CAPSULE_SCHEMA_V3)
            .map_err(sqlite_error("could not create context-capsule schema"))?;
        verify_context_capsule_schema(&transaction)?;
    }
    transaction
        .execute(
            "insert into control_plane_schema (schema_key, schema_value)
             values ('version', ?1)
             on conflict(schema_key) do update set schema_value = excluded.schema_value",
            params![CURRENT_CONTROL_PLANE_SCHEMA_VERSION.to_string()],
        )
        .map_err(sqlite_error("could not store control-plane schema version"))?;
    transaction
        .commit()
        .map_err(sqlite_error("could not commit control-plane schema migration"))?;
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
struct SchemaColumn {
    name: String,
    declared_type: String,
    not_null: bool,
    primary_key_position: i64,
}

fn verify_base_control_plane_schema(connection: &Connection) -> Result<(), ControlPlaneError> {
    let tables_match = schema_table_matches(
        connection,
        "runtime_events",
        &[
            ("event_id", "TEXT", true, 1),
            ("sequence", "INTEGER", true, 0),
            ("session_id", "TEXT", true, 0),
            ("objective_id", "TEXT", true, 0),
            ("occurred_at_ms", "INTEGER", true, 0),
            ("payload_json", "TEXT", true, 0),
        ],
    )? && schema_table_matches(
        connection,
        "session_snapshots",
        &[
            ("session_id", "TEXT", true, 1),
            ("plan_revision", "INTEGER", true, 0),
            ("updated_sequence", "INTEGER", true, 0),
            ("snapshot_json", "TEXT", true, 0),
        ],
    )? && schema_table_matches(
        connection,
        "request_ledger",
        &[
            ("client_request_id", "TEXT", true, 1),
            ("request_fingerprint", "TEXT", true, 0),
            ("session_id", "TEXT", true, 0),
            ("objective_id", "TEXT", true, 0),
            ("run_id", "TEXT", true, 0),
            ("graph_id", "TEXT", false, 0),
            ("plan_revision", "INTEGER", true, 0),
            ("status", "TEXT", true, 0),
            ("accepted_at_ms", "INTEGER", true, 0),
            ("terminal_at_ms", "INTEGER", false, 0),
            ("safe_diagnostic_json", "TEXT", false, 0),
        ],
    )?;
    let indexes_match = schema_index_matches(
        connection,
        "runtime_events",
        "runtime_events_sequence_idx",
        false,
        &["sequence"],
    )? && schema_index_matches(
        connection,
        "runtime_events",
        "runtime_events_session_sequence_idx",
        true,
        &["session_id", "sequence"],
    )? && schema_index_matches(
        connection,
        "request_ledger",
        "request_ledger_run_idx",
        false,
        &["run_id"],
    )?;
    if tables_match && indexes_match {
        Ok(())
    } else {
        Err(ControlPlaneError::new(
            ControlPlaneErrorKind::RecoveryRequiresVerification,
            "control-plane base schema is incomplete",
        ))
    }
}

fn schema_table_matches(
    connection: &Connection,
    table: &str,
    expected: &[(&str, &str, bool, i64)],
) -> Result<bool, ControlPlaneError> {
    let mut statement = connection
        .prepare(&format!("pragma table_info('{table}')"))
        .map_err(sqlite_error("could not inspect control-plane table"))?;
    let rows = statement
        .query_map([], |row| {
            Ok(SchemaColumn {
                name: row.get(1)?,
                declared_type: row.get::<_, String>(2)?.to_ascii_uppercase(),
                not_null: row.get::<_, i64>(3)? == 1,
                primary_key_position: row.get(5)?,
            })
        })
        .map_err(sqlite_error("could not query control-plane table"))?;
    let columns = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(sqlite_error("could not read control-plane table"))?;
    Ok(columns.len() == expected.len()
        && columns.iter().zip(expected).all(|(actual, expected)| {
            actual.name == expected.0
                && actual.declared_type == expected.1
                && actual.not_null == expected.2
                && actual.primary_key_position == expected.3
        }))
}

fn schema_index_matches(
    connection: &Connection,
    table: &str,
    index: &str,
    unique: bool,
    expected_columns: &[&str],
) -> Result<bool, ControlPlaneError> {
    let index_count = connection
        .query_row(
            &format!(
                "select count(*) from pragma_index_list('{table}')
                 where name = ?1 and \"unique\" = ?2 and partial = 0"
            ),
            params![index, i64::from(unique)],
            |row| row.get::<_, i64>(0),
        )
        .map_err(sqlite_error("could not inspect control-plane index"))?;
    let columns = connection
        .prepare(&format!("pragma index_info('{index}')"))
        .and_then(|mut statement| {
            let rows = statement.query_map([], |row| row.get::<_, String>(2))?;
            rows.collect::<Result<Vec<_>, _>>()
        })
        .map_err(sqlite_error("could not inspect control-plane index columns"))?;
    Ok(index_count == 1
        && columns
            == expected_columns
                .iter()
                .map(|column| (*column).to_string())
                .collect::<Vec<_>>())
}

fn verify_context_capsule_schema(connection: &Connection) -> Result<(), ControlPlaneError> {
    let expected_columns = [
        ("capsule_id", "TEXT", true, 1),
        ("envelope_version", "INTEGER", true, 0),
        ("capsule_version", "INTEGER", true, 0),
        ("captured_at_ms", "INTEGER", true, 0),
        ("expires_at_ms", "INTEGER", true, 0),
        ("permission_fingerprint", "TEXT", true, 0),
        ("ciphertext", "BLOB", true, 0),
        ("nonce", "BLOB", true, 0),
        ("created_at_ms", "INTEGER", true, 0),
        ("updated_at_ms", "INTEGER", true, 0),
    ];
    let mut statement = connection
        .prepare("pragma table_info('context_capsules')")
        .map_err(sqlite_error("could not inspect context-capsule columns"))?;
    let rows = statement
        .query_map([], |row| {
            Ok(SchemaColumn {
                name: row.get(1)?,
                declared_type: row.get::<_, String>(2)?.to_ascii_uppercase(),
                not_null: row.get::<_, i64>(3)? == 1,
                primary_key_position: row.get(5)?,
            })
        })
        .map_err(sqlite_error("could not query context-capsule columns"))?;
    let columns = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(sqlite_error("could not read context-capsule columns"))?;
    let columns_match = columns.len() == expected_columns.len()
        && columns.iter().zip(expected_columns).all(|(actual, expected)| {
            actual.name == expected.0
                && actual.declared_type == expected.1
                && actual.not_null == expected.2
                && actual.primary_key_position == expected.3
        });

    let expiry_index = connection
        .query_row(
            "select count(*) from pragma_index_list('context_capsules')
             where name = 'context_capsules_expiry_idx' and \"unique\" = 0 and partial = 0",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(sqlite_error("could not inspect context-capsule indexes"))?;
    let expiry_index_columns = connection
        .prepare("pragma index_info('context_capsules_expiry_idx')")
        .and_then(|mut statement| {
            let rows = statement.query_map([], |row| row.get::<_, String>(2))?;
            rows.collect::<Result<Vec<_>, _>>()
        })
        .map_err(sqlite_error("could not inspect context-capsule expiry index"))?;

    if columns_match
        && expiry_index == 1
        && expiry_index_columns == ["expires_at_ms".to_string()]
    {
        return Ok(());
    }

    Err(ControlPlaneError::new(
        ControlPlaneErrorKind::RecoveryRequiresVerification,
        "control-plane schema v3 is incomplete",
    ))
}

const CONTROL_PLANE_SCHEMA_V2: &str = "
create table if not exists runtime_events (
  event_id text primary key not null,
  sequence integer not null,
  session_id text not null,
  objective_id text not null,
  occurred_at_ms integer not null,
  payload_json text not null
);
create index if not exists runtime_events_sequence_idx on runtime_events(sequence);
create unique index if not exists runtime_events_session_sequence_idx
  on runtime_events(session_id, sequence);
create table if not exists session_snapshots (
  session_id text primary key not null,
  plan_revision integer not null,
  updated_sequence integer not null,
  snapshot_json text not null
);
create table if not exists request_ledger (
  client_request_id text primary key not null,
  request_fingerprint text not null,
  session_id text not null,
  objective_id text not null,
  run_id text not null,
  graph_id text,
  plan_revision integer not null,
  status text not null,
  accepted_at_ms integer not null,
  terminal_at_ms integer,
  safe_diagnostic_json text
);
create index if not exists request_ledger_run_idx on request_ledger(run_id);
";

pub(crate) const CONTEXT_CAPSULE_SCHEMA_V3: &str = "
create table if not exists context_capsules (
  capsule_id text primary key not null,
  envelope_version integer not null,
  capsule_version integer not null,
  captured_at_ms integer not null,
  expires_at_ms integer not null,
  permission_fingerprint text not null,
  ciphertext blob not null,
  nonce blob not null,
  created_at_ms integer not null,
  updated_at_ms integer not null,
  check(length(permission_fingerprint) = 64),
  check(length(nonce) = 12)
);
create index if not exists context_capsules_expiry_idx
  on context_capsules(expires_at_ms);
";

impl ControlPlaneRepository for SqliteControlPlaneRepository {
    fn append_event(&mut self, event: &RuntimeEventEnvelope) -> Result<(), ControlPlaneError> {
        let event = scrub_event_for_persistence(event);
        let json = serde_json::to_string(&event).map_err(json_error("could not serialize runtime event"))?;
        self.connection
            .execute(
                "insert into runtime_events
                 (event_id, sequence, session_id, objective_id, occurred_at_ms, payload_json)
                 values (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    event.event_id.as_str(),
                    event.sequence as i64,
                    event.session_id.as_str(),
                    event.objective_id.as_str(),
                    event.occurred_at_ms as i64,
                    json,
                ],
            )
            .map_err(sqlite_error("could not append runtime event"))?;
        Ok(())
    }

    fn save_snapshot(&mut self, snapshot: &ControlPlaneSessionSnapshot) -> Result<(), ControlPlaneError> {
        self.save_events_and_snapshot(&[], snapshot)
    }

    fn save_events_and_snapshot(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
    ) -> Result<(), ControlPlaneError> {
        self.save_events_snapshot_request_internal(events, snapshot, None, None)
    }

    fn save_events_snapshot_and_request(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
        request: Option<&RequestLedgerRecord>,
    ) -> Result<(), ControlPlaneError> {
        self.save_events_snapshot_request_internal(events, snapshot, request, None)
    }

    fn save_events_snapshot_and_request_status(
        &mut self,
        events: &[RuntimeEventEnvelope],
        snapshot: &ControlPlaneSessionSnapshot,
        request_status: Option<RequestStatusUpdate<'_>>,
    ) -> Result<(), ControlPlaneError> {
        self.save_events_snapshot_request_internal(events, snapshot, None, request_status)
    }

    fn load_events(&mut self) -> Result<Vec<RuntimeEventEnvelope>, ControlPlaneError> {
        let mut statement = self
            .connection
            .prepare("select payload_json from runtime_events order by sequence asc")
            .map_err(sqlite_error("could not prepare runtime event replay"))?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(sqlite_error("could not query runtime event replay"))?;
        parse_event_rows(rows)
    }

    fn max_event_sequence(&mut self) -> Result<u64, ControlPlaneError> {
        self.connection
            .query_row("select coalesce(max(sequence), 0) from runtime_events", [], |row| {
                row.get::<_, i64>(0)
            })
            .map(|value| value as u64)
            .map_err(sqlite_error("could not read max runtime event sequence"))
    }

    fn load_events_after(
        &mut self,
        session_id: &SessionId,
        after_sequence: u64,
        limit: usize,
    ) -> Result<Vec<RuntimeEventEnvelope>, ControlPlaneError> {
        let bounded_limit = limit.clamp(1, 500);
        let mut statement = self
            .connection
            .prepare(
                "select payload_json from runtime_events
                 where session_id = ?1 and sequence > ?2
                 order by sequence asc
                 limit ?3",
            )
            .map_err(sqlite_error("could not prepare runtime event catch-up"))?;
        let rows = statement
            .query_map(
                params![session_id.as_str(), after_sequence as i64, bounded_limit as i64],
                |row| row.get::<_, String>(0),
            )
            .map_err(sqlite_error("could not query runtime event catch-up"))?;
        parse_event_rows(rows)
    }

    fn load_snapshots(&mut self) -> Result<Vec<ControlPlaneSessionSnapshot>, ControlPlaneError> {
        let mut statement = self
            .connection
            .prepare("select snapshot_json from session_snapshots order by updated_sequence asc")
            .map_err(sqlite_error("could not prepare session snapshot replay"))?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(sqlite_error("could not query session snapshot replay"))?;
        let mut snapshots = Vec::new();
        for row in rows {
            let json = row.map_err(sqlite_error("could not read session snapshot row"))?;
            let Ok(snapshot) = serde_json::from_str::<ControlPlaneSessionSnapshot>(&json) else {
                continue;
            };
            if snapshot.protocol_version == CONTROL_PLANE_PROTOCOL_VERSION {
                snapshots.push(snapshot);
            }
        }
        Ok(snapshots)
    }

    fn load_request(
        &mut self,
        client_request_id: &str,
    ) -> Result<Option<RequestLedgerRecord>, ControlPlaneError> {
        let mut statement = self
            .connection
            .prepare(
                "select client_request_id, request_fingerprint, session_id, objective_id, run_id, graph_id,
                        plan_revision, status, accepted_at_ms, terminal_at_ms, safe_diagnostic_json
                 from request_ledger where client_request_id = ?1",
            )
            .map_err(sqlite_error("could not prepare request ledger lookup"))?;
        let result = statement.query_row(params![client_request_id], row_to_request);
        match result {
            Ok(request) => Ok(Some(request)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(error) => Err(sqlite_error("could not read request ledger record")(error)),
        }
    }

    fn load_requests(&mut self) -> Result<Vec<RequestLedgerRecord>, ControlPlaneError> {
        let mut statement = self
            .connection
            .prepare(
                "select client_request_id, request_fingerprint, session_id, objective_id, run_id, graph_id,
                        plan_revision, status, accepted_at_ms, terminal_at_ms, safe_diagnostic_json
                 from request_ledger order by accepted_at_ms asc",
            )
            .map_err(sqlite_error("could not prepare request ledger replay"))?;
        let rows = statement
            .query_map([], row_to_request)
            .map_err(sqlite_error("could not query request ledger replay"))?;
        let mut requests = Vec::new();
        for row in rows {
            requests.push(row.map_err(sqlite_error("could not read request ledger row"))?);
        }
        Ok(requests)
    }

    fn update_request_status(
        &mut self,
        client_request_id: &str,
        status: RequestStatus,
        terminal_at_ms: Option<u64>,
        safe_diagnostic: Option<SafeDiagnostic>,
    ) -> Result<(), ControlPlaneError> {
        let diagnostic_json = safe_diagnostic
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(json_error("could not serialize request diagnostic"))?;
        let updated = self.connection
            .execute(
                "update request_ledger
                 set status = ?2, terminal_at_ms = ?3, safe_diagnostic_json = ?4
                 where client_request_id = ?1",
                params![
                    client_request_id,
                    request_status_key(&status),
                    terminal_at_ms.map(|value| value as i64),
                    diagnostic_json,
                ],
            )
            .map_err(sqlite_error("could not update request ledger status"))?;
        if updated == 0 {
            return Err(ControlPlaneError::new(
                ControlPlaneErrorKind::RecoveryRequiresVerification,
                "request ledger record was not found for status update",
            ));
        }
        Ok(())
    }
}

fn parse_event_rows<F>(
    rows: rusqlite::MappedRows<'_, F>,
) -> Result<Vec<RuntimeEventEnvelope>, ControlPlaneError>
where
    F: FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<String>,
{
    let mut events = Vec::new();
    for row in rows {
        let json = row.map_err(sqlite_error("could not read runtime event row"))?;
        let Ok(event) = serde_json::from_str::<RuntimeEventEnvelope>(&json) else {
            continue;
        };
        if event.protocol_version == CONTROL_PLANE_PROTOCOL_VERSION {
            events.push(event);
        }
    }
    Ok(events)
}

fn row_to_request(row: &rusqlite::Row<'_>) -> rusqlite::Result<RequestLedgerRecord> {
    let status: String = row.get(7)?;
    let diagnostic_json: Option<String> = row.get(10)?;
    let safe_diagnostic = diagnostic_json.and_then(|json| serde_json::from_str(&json).ok());
    Ok(RequestLedgerRecord {
        client_request_id: row.get(0)?,
        request_fingerprint: row.get(1)?,
        session_id: SessionId::new(row.get::<_, String>(2)?),
        objective_id: ObjectiveId::new(row.get::<_, String>(3)?),
        run_id: RunId::new(row.get::<_, String>(4)?),
        graph_id: row.get::<_, Option<String>>(5)?.map(TaskGraphId::new),
        plan_revision: row.get::<_, i64>(6)? as u64,
        status: parse_request_status(&status),
        accepted_at_ms: row.get::<_, i64>(8)? as u64,
        terminal_at_ms: row.get::<_, Option<i64>>(9)?.map(|value| value as u64),
        safe_diagnostic,
    })
}

fn request_status_key(status: &RequestStatus) -> &'static str {
    match status {
        RequestStatus::Accepted => "accepted",
        RequestStatus::Running => "running",
        RequestStatus::Completed => "completed",
        RequestStatus::FailedRetryable => "failed_retryable",
        RequestStatus::FailedTerminal => "failed_terminal",
        RequestStatus::Cancelled => "cancelled",
        RequestStatus::TimedOut => "timed_out",
    }
}

fn parse_request_status(value: &str) -> RequestStatus {
    match value {
        "running" => RequestStatus::Running,
        "completed" => RequestStatus::Completed,
        "failed_retryable" => RequestStatus::FailedRetryable,
        "failed_terminal" => RequestStatus::FailedTerminal,
        "cancelled" => RequestStatus::Cancelled,
        "timed_out" => RequestStatus::TimedOut,
        _ => RequestStatus::Accepted,
    }
}

fn sqlite_error(message: &'static str) -> impl FnOnce(rusqlite::Error) -> ControlPlaneError {
    move |error| ControlPlaneError {
        kind: ControlPlaneErrorKind::Io,
        message: message.to_string(),
        raw_diagnostic: Some(error.to_string()),
        retryable: true,
    }
}

fn json_error(message: &'static str) -> impl FnOnce(serde_json::Error) -> ControlPlaneError {
    move |error| ControlPlaneError {
        kind: ControlPlaneErrorKind::Io,
        message: message.to_string(),
        raw_diagnostic: Some(error.to_string()),
        retryable: false,
    }
}

#[cfg(test)]
mod privacy_tests {
    use super::*;
    use crate::control_plane::contracts::{
        ArtifactEnvelope, ArtifactId, ArtifactStatus, Metadata, ObjectiveId, RunId,
        RuntimeEventId, RuntimeEventPayload,
    };
    use std::time::{SystemTime, UNIX_EPOCH};

    const UNIQUE_SUBJECT: &str = "RAW_SUBJECT_7F4A9C2E";
    const UNIQUE_SENDER: &str = "RAW_SENDER_1D8B6E30";
    const UNIQUE_PREVIEW: &str = "RAW_PREVIEW_5A2C0F91";
    const UNIQUE_BODY: &str = "RAW_BODY_9E3D7B14";
    const UNIQUE_MAIL_ID: &str = "RAW_MAIL_ID_4C8F2A61";
    const UNIQUE_FUTURE_METADATA: &str = "RAW_FUTURE_METADATA_6B1E9D53";

    #[test]
    fn sqlite_never_stores_raw_apple_mail_artifact_fields() {
        let path = std::env::temp_dir().join(format!(
            "adaptive-surface-mail-privacy-{}-{}.sqlite3",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock should be after epoch")
                .as_nanos()
        ));
        remove_sqlite_fixture(&path);

        let (event, snapshot) = raw_privacy_fixture();

        {
            let mut repository =
                SqliteControlPlaneRepository::open(path.clone()).expect("isolated SQLite should open");
            repository
                .save_events_and_snapshot(&[event], &snapshot)
                .expect("privacy-safe event and snapshot should persist");
        }

        for candidate in sqlite_fixture_paths(&path) {
            if !candidate.exists() {
                continue;
            }
            let bytes = fs::read(&candidate).expect("SQLite fixture bytes should be readable");
            for forbidden in forbidden_fixture_values() {
                assert!(
                    !bytes.windows(forbidden.len()).any(|window| window == forbidden.as_bytes()),
                    "{} must not contain raw Apple Mail fixture bytes {forbidden}",
                    candidate.display()
                );
            }
        }

        let mut repository =
            SqliteControlPlaneRepository::open(path.clone()).expect("isolated SQLite should reopen");
        let replay_json = serde_json::to_string(&(
            repository.load_events().expect("events should replay"),
            repository.load_snapshots().expect("snapshots should replay"),
        ))
        .expect("replayed records should serialize");
        for forbidden in forbidden_fixture_values() {
            assert!(!replay_json.contains(forbidden));
        }
        assert!(replay_json.contains("scrubbed_counts_and_provenance"));
        assert!(replay_json.contains("rawAppleContentPersisted"));
        drop(repository);
        remove_sqlite_fixture(&path);
    }

    #[test]
    fn journal_scrubs_historical_raw_rows_from_snapshot_and_catch_up() {
        let path = std::env::temp_dir().join(format!(
            "adaptive-surface-mail-replay-privacy-{}-{}.sqlite3",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock should be after epoch")
                .as_nanos()
        ));
        remove_sqlite_fixture(&path);
        let (event, snapshot) = raw_privacy_fixture();
        let session_id = snapshot.session_id.clone();

        {
            let repository =
                SqliteControlPlaneRepository::open(path.clone()).expect("isolated SQLite should open");
            let event_json = serde_json::to_string(&event).expect("historical event should serialize");
            let snapshot_json =
                serde_json::to_string(&snapshot).expect("historical snapshot should serialize");
            repository
                .connection
                .execute(
                    "insert into runtime_events
                     (event_id, sequence, session_id, objective_id, occurred_at_ms, payload_json)
                     values (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        event.event_id.as_str(),
                        event.sequence as i64,
                        event.session_id.as_str(),
                        event.objective_id.as_str(),
                        event.occurred_at_ms as i64,
                        event_json,
                    ],
                )
                .expect("historical raw event fixture should insert");
            repository
                .connection
                .execute(
                    "insert into session_snapshots
                     (session_id, plan_revision, updated_sequence, snapshot_json)
                     values (?1, ?2, ?3, ?4)",
                    params![session_id.as_str(), 1_i64, 1_i64, snapshot_json],
                )
                .expect("historical raw snapshot fixture should insert");
        }

        let repository =
            SqliteControlPlaneRepository::open(path.clone()).expect("isolated SQLite should reopen");
        let journal = crate::control_plane::journal::RuntimeJournal::new(
            Box::new(repository),
            crate::control_plane::publisher::SharedEventPublisher::noop(),
        )
        .expect("journal should load historical fixtures");
        let snapshot = journal
            .get_session_snapshot(session_id.clone())
            .expect("snapshot should be available");
        let catch_up = journal
            .get_runtime_events_after(crate::control_plane::contracts::RuntimeEventsAfterInput {
                session_id,
                after_sequence: 0,
                limit: Some(10),
            })
            .expect("catch-up should be available");
        let replay_json =
            serde_json::to_string(&(snapshot, catch_up)).expect("safe replay should serialize");
        for forbidden in forbidden_fixture_values() {
            assert!(!replay_json.contains(forbidden));
        }
        assert!(replay_json.contains("scrubbed_counts_and_provenance"));
        drop(journal);
        remove_sqlite_fixture(&path);
    }

    fn raw_privacy_fixture() -> (RuntimeEventEnvelope, ControlPlaneSessionSnapshot) {
        let session_id = SessionId::new("privacy-session");
        let objective_id = ObjectiveId::new("privacy-objective");
        let run_id = RunId::new("privacy-run");
        let mut item = Metadata::new();
        item.insert("subject".to_string(), UNIQUE_SUBJECT.to_string());
        item.insert("sender".to_string(), UNIQUE_SENDER.to_string());
        item.insert("preview".to_string(), UNIQUE_PREVIEW.to_string());
        let mut metadata = Metadata::new();
        metadata.insert("source".to_string(), "Apple Mail metadata".to_string());
        metadata.insert("mailCount".to_string(), "1".to_string());
        metadata.insert("unreadCount".to_string(), "1".to_string());
        metadata.insert("writesToDisk".to_string(), "false".to_string());
        metadata.insert(
            "futureUnreviewedPrivateField".to_string(),
            UNIQUE_FUTURE_METADATA.to_string(),
        );
        let artifact = ArtifactEnvelope {
            artifact_id: ArtifactId::new("privacy-artifact"),
            artifact_type: "text/markdown".to_string(),
            title: "Inbox triage catch-up".to_string(),
            summary: "One Apple Mail row was triaged.".to_string(),
            body: Some(UNIQUE_BODY.to_string()),
            items: vec![item],
            status: ArtifactStatus::DerivedInterpretation,
            source_capability_id: "artifact.create".to_string(),
            source_references: vec![UNIQUE_MAIL_ID.to_string()],
            metadata,
            created_at_ms: 1,
        };
        let event = RuntimeEventEnvelope {
            protocol_version: CONTROL_PLANE_PROTOCOL_VERSION.to_string(),
            event_id: RuntimeEventId::new("privacy-event"),
            sequence: 1,
            session_id: session_id.clone(),
            objective_id: objective_id.clone(),
            plan_revision: 1,
            graph_id: None,
            work_unit_id: None,
            run_id,
            occurred_at_ms: 1,
            payload: RuntimeEventPayload::ArtifactAdded {
                artifact: artifact.clone(),
            },
        };
        let snapshot = ControlPlaneSessionSnapshot {
            protocol_version: CONTROL_PLANE_PROTOCOL_VERSION.to_string(),
            session_id,
            objective_id: Some(objective_id),
            active_graph_id: None,
            plan_revision: 1,
            next_sequence: 2,
            task_graphs: Vec::new(),
            artifacts: vec![artifact],
            pending_approvals: Vec::new(),
            recent_events: vec![event.clone()],
        };
        (event, snapshot)
    }

    fn forbidden_fixture_values() -> [&'static str; 6] {
        [
            UNIQUE_SUBJECT,
            UNIQUE_SENDER,
            UNIQUE_PREVIEW,
            UNIQUE_BODY,
            UNIQUE_MAIL_ID,
            UNIQUE_FUTURE_METADATA,
        ]
    }

    fn sqlite_fixture_paths(path: &std::path::Path) -> Vec<PathBuf> {
        vec![
            path.to_path_buf(),
            PathBuf::from(format!("{}-wal", path.display())),
            PathBuf::from(format!("{}-shm", path.display())),
        ]
    }

    fn remove_sqlite_fixture(path: &std::path::Path) {
        for candidate in sqlite_fixture_paths(path) {
            let _ = fs::remove_file(candidate);
        }
    }
}
