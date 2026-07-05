use super::{ContextdError, ContextdResult};
use rusqlite::types::Type;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

pub const CURRENT_CONTEXT_SCHEMA_VERSION: u32 = 2;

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
    pub last_used_at: Option<u64>,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContextObjectUpsertStatus {
    Inserted,
    Updated,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ContextObjectUpsertResult {
    pub object: ContextObject,
    pub status: ContextObjectUpsertStatus,
}

pub fn upsert_context_object(
    connection: &Connection,
    mut object: ContextObject,
    fts_tokens: &[String],
) -> ContextdResult<ContextObjectUpsertResult> {
    let existing_id = connection
        .query_row(
            "select id
             from context_objects
             where adapter = ?1 and external_id = ?2",
            params![&object.source.adapter, &object.source.external_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(sqlite_error("could not read existing context object"))?;

    let status = if let Some(existing_id) = existing_id {
        object.id = existing_id;
        ContextObjectUpsertStatus::Updated
    } else {
        ContextObjectUpsertStatus::Inserted
    };
    let json_payload = serde_json::to_string(&object)
        .map_err(json_error("could not serialize context object payload"))?;
    let local_only = if object.privacy.local_only { 1_i64 } else { 0_i64 };

    connection
        .execute(
            "insert into context_objects
             (id, kind, adapter, external_id, uri, title, text_preview, summary,
              json_payload, created_at, modified_at, event_start, event_end,
              sensitivity, local_only, indexed_at, extractor_version, stale_after)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
             on conflict(adapter, external_id) do update set
               kind = excluded.kind,
               uri = excluded.uri,
               title = excluded.title,
               text_preview = excluded.text_preview,
               summary = excluded.summary,
               json_payload = excluded.json_payload,
               created_at = excluded.created_at,
               modified_at = excluded.modified_at,
               event_start = excluded.event_start,
               event_end = excluded.event_end,
               sensitivity = excluded.sensitivity,
               local_only = excluded.local_only,
               indexed_at = excluded.indexed_at,
               extractor_version = excluded.extractor_version,
               stale_after = excluded.stale_after",
            params![
                &object.id,
                &object.kind,
                &object.source.adapter,
                &object.source.external_id,
                &object.source.uri,
                &object.title,
                &object.text_preview,
                &object.summary,
                &json_payload,
                object.time.created_at.map(|value| value as i64),
                object.time.modified_at.map(|value| value as i64),
                object.time.event_start.map(|value| value as i64),
                object.time.event_end.map(|value| value as i64),
                &object.privacy.sensitivity,
                local_only,
                object.provenance.indexed_at as i64,
                &object.provenance.extractor_version,
                object.freshness.stale_after.map(|value| value as i64),
            ],
        )
        .map_err(sqlite_error("could not upsert context object"))?;

    sync_context_fts(connection, &object, fts_tokens)?;

    Ok(ContextObjectUpsertResult { object, status })
}

pub fn finder_file_external_ids_under_root(
    connection: &Connection,
    canonical_root: &Path,
) -> ContextdResult<Vec<String>> {
    let root = canonical_root.to_string_lossy().to_string();
    let child_prefix = format!("{}/%", root.trim_end_matches('/'));
    let mut statement = connection
        .prepare(
            "select external_id
             from context_objects
             where kind = 'file'
               and adapter = 'finder'
               and (external_id = ?1 or external_id like ?2)",
        )
        .map_err(sqlite_error("could not prepare context object root listing"))?;
    let rows = statement
        .query_map(params![root, child_prefix], |row| row.get::<_, String>(0))
        .map_err(sqlite_error("could not query context objects under root"))?;
    let mut external_ids = Vec::new();
    for row in rows {
        external_ids.push(row.map_err(sqlite_error("could not read context object external id"))?);
    }
    Ok(external_ids)
}

pub fn delete_context_objects_by_external_ids(
    connection: &Connection,
    adapter: &str,
    external_ids: &[String],
) -> ContextdResult<usize> {
    let mut deleted = 0usize;
    for external_id in external_ids {
        let object_id = connection
            .query_row(
                "select id
                 from context_objects
                 where adapter = ?1 and external_id = ?2",
                params![adapter, external_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(sqlite_error("could not read context object before deletion"))?;
        let Some(object_id) = object_id else {
            continue;
        };

        connection
            .execute("delete from context_fts where object_id = ?1", params![object_id])
            .map_err(sqlite_error("could not delete context object FTS row"))?;
        let rows = connection
            .execute(
                "delete from context_objects where adapter = ?1 and external_id = ?2",
                params![adapter, external_id],
            )
            .map_err(sqlite_error("could not delete context object"))?;
        deleted += rows;
    }
    Ok(deleted)
}

pub fn search_file_context_objects(
    connection: &Connection,
    query: &str,
    limit: usize,
) -> ContextdResult<Vec<ContextObject>> {
    let bounded_limit = limit.clamp(1, 100);
    let mut results = Vec::new();
    let mut seen_ids = HashSet::new();
    let fts_query = fts_match_query(query);

    if let Some(fts_query) = fts_query {
        let mut statement = connection
            .prepare(
                "select o.id, o.json_payload
                 from context_fts
                 join context_objects o on o.id = context_fts.object_id
                 where context_fts match ?1
                   and o.kind = 'file'
                   and o.adapter = 'finder'
                 order by bm25(context_fts), coalesce(o.modified_at, 0) desc
                 limit ?2",
            )
            .map_err(sqlite_error("could not prepare context file FTS search"))?;
        let rows = statement
            .query_map(params![fts_query, bounded_limit as i64], row_to_id_and_context_object)
            .map_err(sqlite_error("could not query context file FTS search"))?;
        for row in rows {
            let (id, object) = row.map_err(sqlite_error("could not read context file FTS row"))?;
            if seen_ids.insert(id) {
                results.push(object);
            }
        }
    }

    if results.len() < bounded_limit {
        let like_pattern = format!("%{}%", escape_like(query.trim().to_lowercase().as_str()));
        let remaining = bounded_limit - results.len();
        let mut statement = connection
            .prepare(
                "select id, json_payload
                 from context_objects
                 where kind = 'file'
                   and adapter = 'finder'
                   and lower(title) like ?1 escape '\\'
                 order by coalesce(modified_at, 0) desc, title asc
                 limit ?2",
            )
            .map_err(sqlite_error("could not prepare context file LIKE search"))?;
        let rows = statement
            .query_map(params![like_pattern, remaining as i64], row_to_id_and_context_object)
            .map_err(sqlite_error("could not query context file LIKE search"))?;
        for row in rows {
            let (id, object) = row.map_err(sqlite_error("could not read context file LIKE row"))?;
            if seen_ids.insert(id) {
                results.push(object);
                if results.len() >= bounded_limit {
                    break;
                }
            }
        }
    }

    Ok(results)
}

pub(crate) fn get_context_object_by_id(
    connection: &Connection,
    object_id: &str,
) -> ContextdResult<Option<ContextObject>> {
    connection
        .query_row(
            "select id, json_payload
             from context_objects
             where id = ?1",
            params![object_id],
            row_to_id_and_context_object,
        )
        .optional()
        .map(|row| row.map(|(_, object)| object))
        .map_err(sqlite_error("could not read context object by id"))
}

pub(crate) fn file_context_objects_for_source(
    connection: &Connection,
    source_id: &str,
) -> ContextdResult<Vec<ContextObject>> {
    let mut statement = connection
        .prepare(
            "select id, json_payload
             from context_objects
             where kind = 'file'
               and adapter = 'finder'
               and (
                 json_extract(json_payload, '$.source.permissionScope.sourceId') = ?1
                 or json_extract(json_payload, '$.retrieval.rankHints.sourceId') = ?1
               )
             order by coalesce(modified_at, 0) desc, title asc",
        )
        .map_err(sqlite_error("could not prepare source file context object query"))?;
    let rows = statement
        .query_map(params![source_id], row_to_id_and_context_object)
        .map_err(sqlite_error("could not query source file context objects"))?;
    let mut objects = Vec::new();
    for row in rows {
        let (_, object) =
            row.map_err(sqlite_error("could not read source file context object row"))?;
        objects.push(object);
    }
    Ok(objects)
}

pub fn file_context_objects_pending_extractor(
    connection: &Connection,
    source_id: &str,
    completed_extractor_version: &str,
    limit: usize,
) -> ContextdResult<Vec<ContextObject>> {
    let bounded_limit = limit.clamp(1, 2000);
    let mut statement = connection
        .prepare(
            "select id, json_payload
             from context_objects
             where kind = 'file'
               and adapter = 'finder'
               and extractor_version != ?2
               and (
                 json_extract(json_payload, '$.source.permissionScope.sourceId') = ?1
                 or json_extract(json_payload, '$.retrieval.rankHints.sourceId') = ?1
               )
             order by coalesce(modified_at, 0) desc, title asc
             limit ?3",
        )
        .map_err(sqlite_error("could not prepare pending context object enrichment query"))?;
    let rows = statement
        .query_map(
            params![source_id, completed_extractor_version, bounded_limit as i64],
            row_to_id_and_context_object,
        )
        .map_err(sqlite_error("could not query pending context object enrichment rows"))?;
    let mut objects = Vec::new();
    for row in rows {
        let (_, object) =
            row.map_err(sqlite_error("could not read pending context object enrichment row"))?;
        objects.push(object);
    }
    Ok(objects)
}

fn sync_context_fts(
    connection: &Connection,
    object: &ContextObject,
    fts_tokens: &[String],
) -> ContextdResult<()> {
    connection
        .execute("delete from context_fts where object_id = ?1", params![&object.id])
        .map_err(sqlite_error("could not clear context object FTS row"))?;
    let token_text = fts_tokens.join(" ");
    connection
        .execute(
            "insert into context_fts (object_id, title, text_preview, summary)
             values (?1, ?2, ?3, ?4)",
            params![
                &object.id,
                &object.title,
                &token_text,
                object.summary.clone().unwrap_or_default(),
            ],
        )
        .map_err(sqlite_error("could not insert context object FTS row"))?;
    Ok(())
}

fn row_to_id_and_context_object(row: &rusqlite::Row<'_>) -> rusqlite::Result<(String, ContextObject)> {
    let id = row.get::<_, String>(0)?;
    let json_payload = row.get::<_, String>(1)?;
    let object = serde_json::from_str(&json_payload)
        .map_err(|error| rusqlite::Error::FromSqlConversionFailure(1, Type::Text, Box::new(error)))?;
    Ok((id, object))
}

fn fts_match_query(query: &str) -> Option<String> {
    let tokens = tokenize_for_query(query);
    if tokens.is_empty() {
        return None;
    }
    Some(
        tokens
            .into_iter()
            .map(|token| format!("{token}*"))
            .collect::<Vec<_>>()
            .join(" "),
    )
}

fn tokenize_for_query(value: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    for character in value.chars() {
        if character.is_alphanumeric() || character == '_' {
            current.push(character.to_ascii_lowercase());
        } else if !current.is_empty() {
            tokens.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn escape_like(value: &str) -> String {
    value
        .chars()
        .flat_map(|character| match character {
            '\\' | '%' | '_' => vec!['\\', character],
            _ => vec![character],
        })
        .collect()
}

#[cfg(test)]
pub(crate) fn count_context_objects(connection: &Connection) -> ContextdResult<usize> {
    connection
        .query_row("select count(*) from context_objects", [], |row| {
            row.get::<_, i64>(0)
        })
        .map(|count| count as usize)
        .map_err(sqlite_error("could not count context objects"))
}

#[cfg(test)]
pub(crate) fn list_context_objects(connection: &Connection) -> ContextdResult<Vec<ContextObject>> {
    let mut statement = connection
        .prepare("select id, json_payload from context_objects order by title asc")
        .map_err(sqlite_error("could not prepare context object listing"))?;
    let rows = statement
        .query_map([], row_to_id_and_context_object)
        .map_err(sqlite_error("could not query context object listing"))?;
    let mut objects = Vec::new();
    for row in rows {
        let (_, object) = row.map_err(sqlite_error("could not read context object row"))?;
        objects.push(object);
    }
    Ok(objects)
}

struct Migration {
    version: u32,
    sql: &'static str,
}

fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            sql: MIGRATION_1,
        },
        Migration {
            version: 2,
            sql: MIGRATION_2,
        },
    ]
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

const MIGRATION_2: &str = "
create unique index if not exists context_objects_adapter_external_id_unique_idx
  on context_objects(adapter, external_id);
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
