use super::{ContextdError, ContextdResult};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;

pub const CURRENT_CONTEXT_SCHEMA_VERSION: u32 = 1;

pub struct ContextIndex {
    connection: Connection,
}

impl ContextIndex {
    pub fn open(path: PathBuf) -> ContextdResult<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                ContextdError::retryable(format!(
                    "could not create contextd data directory {}: {error}",
                    parent.display()
                ))
            })?;
        }

        let connection = Connection::open(&path).map_err(sqlite_error("could not open contextd SQLite index"))?;
        let mut index = Self { connection };
        index.initialize()?;
        Ok(index)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> ContextdResult<Self> {
        let connection = Connection::open_in_memory()
            .map_err(sqlite_error("could not open in-memory contextd SQLite index"))?;
        let mut index = Self { connection };
        index.initialize()?;
        Ok(index)
    }

    pub fn connection(&self) -> &Connection {
        &self.connection
    }

    pub fn connection_mut(&mut self) -> &mut Connection {
        &mut self.connection
    }

    pub fn schema_version(&self) -> ContextdResult<u32> {
        read_schema_version(&self.connection)
    }

    pub fn initialize(&mut self) -> ContextdResult<()> {
        self.connection
            .execute_batch(
                "pragma journal_mode = wal;
                 pragma foreign_keys = on;
                 pragma busy_timeout = 3000;
                 create table if not exists context_schema (
                   schema_key text primary key not null,
                   schema_value text not null
                 );",
            )
            .map_err(sqlite_error("could not initialize contextd SQLite pragmas"))?;
        self.run_migrations()
    }

    pub fn run_migrations(&mut self) -> ContextdResult<()> {
        let mut current_version = read_schema_version(&self.connection)?;
        for migration in migrations() {
            if migration.version <= current_version {
                continue;
            }

            let transaction = self
                .connection
                .transaction()
                .map_err(sqlite_error("could not start contextd schema migration"))?;
            transaction
                .execute_batch(migration.sql)
                .map_err(sqlite_error("could not apply contextd schema migration"))?;
            transaction
                .execute(
                    "insert into context_schema (schema_key, schema_value)
                     values ('version', ?1)
                     on conflict(schema_key) do update set schema_value = excluded.schema_value",
                    params![migration.version.to_string()],
                )
                .map_err(sqlite_error("could not store contextd schema version"))?;
            transaction
                .commit()
                .map_err(sqlite_error("could not commit contextd schema migration"))?;
            current_version = migration.version;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextObject {
    pub id: String,
    pub kind: String,
    pub source: ContextObjectSource,
    pub title: String,
    pub text_preview: Option<String>,
    pub summary: Option<String>,
    pub time: ContextObjectTime,
    pub entities: Value,
    pub media: Value,
    pub retrieval: ContextObjectRetrieval,
    pub privacy: ContextObjectPrivacy,
    pub provenance: ContextObjectProvenance,
    pub freshness: ContextObjectFreshness,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextObjectSource {
    pub adapter: String,
    pub external_id: String,
    pub uri: Option<String>,
    pub permission_scope: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextObjectTime {
    pub created_at: Option<u64>,
    pub modified_at: Option<u64>,
    pub event_start: Option<u64>,
    pub event_end: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextObjectRetrieval {
    pub lexical_tokens: Vec<String>,
    pub embedding_ids: Vec<String>,
    pub rank_hints: Value,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextObjectPrivacy {
    pub sensitivity: String,
    pub local_only: bool,
    pub redaction_policy: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextObjectProvenance {
    pub indexed_at: u64,
    pub extractor_version: String,
    pub evidence: Vec<ContextEvidence>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextEvidence {
    pub kind: String,
    pub label: String,
    pub uri: Option<String>,
    pub snippet: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextObjectFreshness {
    pub source_updated_at: Option<u64>,
    pub indexed_at: u64,
    pub extraction_version: String,
    pub embedding_version: Option<String>,
    pub stale_after: Option<u64>,
    pub last_verified_at: Option<u64>,
}

struct Migration {
    version: u32,
    sql: &'static str,
}

fn migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        sql: MIGRATION_1,
    }]
}

fn read_schema_version(connection: &Connection) -> ContextdResult<u32> {
    let value = connection
        .query_row(
            "select schema_value from context_schema where schema_key = 'version'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(sqlite_error("could not read contextd schema version"))?;
    Ok(value.and_then(|raw| raw.parse::<u32>().ok()).unwrap_or(0))
}

pub(crate) fn sqlite_error(message: &'static str) -> impl FnOnce(rusqlite::Error) -> ContextdError {
    move |error| ContextdError::retryable(format!("{message}: {error}"))
}

pub(crate) fn json_error(message: &'static str) -> impl FnOnce(serde_json::Error) -> ContextdError {
    move |error| ContextdError::new(format!("{message}: {error}"))
}

const MIGRATION_1: &str = "
create table if not exists context_objects (
  id text primary key not null,
  kind text not null,
  adapter text not null,
  external_id text not null,
  uri text,
  title text not null,
  text_preview text,
  summary text,
  json_payload text not null,
  created_at integer,
  modified_at integer,
  event_start integer,
  event_end integer,
  sensitivity text not null,
  local_only integer not null default 1,
  indexed_at integer not null,
  extractor_version text not null,
  stale_after integer
);

create index if not exists context_objects_source_idx
  on context_objects(adapter, external_id);
create index if not exists context_objects_indexed_at_idx
  on context_objects(indexed_at);

create virtual table if not exists context_fts using fts5(
  object_id unindexed,
  title,
  text_preview,
  summary
);

create table if not exists sources (
  id text primary key not null,
  adapter text not null,
  label text not null,
  kind text not null,
  root_uri text,
  detected_at integer not null,
  health text not null,
  config_json text not null
);

create index if not exists sources_adapter_idx on sources(adapter);
create index if not exists sources_kind_idx on sources(kind);

create table if not exists permission_grants (
  id text primary key not null,
  source_id text not null,
  level integer not null check(level >= 0 and level <= 5),
  scope_json text not null,
  granted_at integer not null,
  revoked_at integer,
  granted_via text,
  foreign key(source_id) references sources(id)
);

create index if not exists permission_grants_source_idx
  on permission_grants(source_id, granted_at);
create index if not exists permission_grants_revocation_idx
  on permission_grants(source_id, granted_via, revoked_at);

create table if not exists entity_nodes (
  id text primary key not null,
  kind text not null,
  label text not null,
  normalized_key text not null
);

create unique index if not exists entity_nodes_normalized_idx
  on entity_nodes(kind, normalized_key);

create table if not exists entity_edges (
  src_id text not null,
  dst_id text not null,
  relation text not null,
  evidence_json text not null,
  confidence real not null,
  primary key(src_id, dst_id, relation),
  foreign key(src_id) references entity_nodes(id),
  foreign key(dst_id) references entity_nodes(id)
);

create table if not exists extraction_queue (
  object_id text not null,
  task_kind text not null,
  priority integer not null,
  enqueued_at integer not null,
  attempts integer not null default 0,
  state text not null,
  primary key(object_id, task_kind),
  foreign key(object_id) references context_objects(id)
);

create index if not exists extraction_queue_state_idx
  on extraction_queue(state, priority, enqueued_at);

create table if not exists audit_events (
  id text primary key not null,
  ts integer not null,
  actor text not null,
  action text not null,
  object_id text,
  source_id text,
  details_json text not null
);

create index if not exists audit_events_ts_idx on audit_events(ts);
create index if not exists audit_events_source_idx on audit_events(source_id, ts);
";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_migration_is_idempotent() {
        let mut index = ContextIndex::open_in_memory().expect("in-memory index should initialize");

        assert_eq!(
            index.schema_version().expect("schema version should load"),
            CURRENT_CONTEXT_SCHEMA_VERSION
        );

        index
            .run_migrations()
            .expect("rerunning migrations should be safe");

        let version = index.schema_version().expect("schema version should remain readable");
        let table_count: i64 = index
            .connection()
            .query_row(
                "select count(*) from sqlite_master where type in ('table', 'index') and name in (
                  'context_objects',
                  'context_fts',
                  'sources',
                  'permission_grants',
                  'entity_nodes',
                  'entity_edges',
                  'extraction_queue',
                  'audit_events'
                )",
                [],
                |row| row.get(0),
            )
            .expect("schema objects should exist");

        assert_eq!(version, CURRENT_CONTEXT_SCHEMA_VERSION);
        assert_eq!(table_count, 8);
    }
}
