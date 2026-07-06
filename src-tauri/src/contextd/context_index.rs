use super::{ContextdError, ContextdResult};
use rusqlite::types::{Type, Value as SqlValue};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const CURRENT_CONTEXT_SCHEMA_VERSION: u32 = 5;
pub const CONTEXT_VECTOR_TABLE: &str = "context_vectors";
pub const CONTEXT_VECTOR_DIMS: usize = 768;

pub struct ContextIndex {
    connection: Connection,
}

impl ContextIndex {
    pub fn open(path: PathBuf) -> ContextdResult<Self> {
        register_sqlite_vec_extension()?;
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
        register_sqlite_vec_extension()?;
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
    let extension = extension_for_object(&object);

    connection
        .execute(
            "insert into context_objects
             (id, kind, adapter, external_id, uri, title, text_preview, summary,
              json_payload, created_at, modified_at, last_used_at, extension, event_start, event_end,
              sensitivity, local_only, indexed_at, extractor_version, stale_after)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
             on conflict(adapter, external_id) do update set
               kind = excluded.kind,
               uri = excluded.uri,
               title = excluded.title,
               text_preview = excluded.text_preview,
               summary = excluded.summary,
               json_payload = excluded.json_payload,
               created_at = excluded.created_at,
               modified_at = excluded.modified_at,
               last_used_at = excluded.last_used_at,
               extension = excluded.extension,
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
                object.time.last_used_at.map(|value| value as i64),
                &extension,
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

pub(crate) fn get_context_setting(
    connection: &Connection,
    key: &str,
) -> ContextdResult<Option<String>> {
    connection
        .query_row(
            "select value from context_settings where key = ?1",
            params![key],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(sqlite_error("could not read context setting"))
}

pub(crate) fn upsert_context_setting(
    connection: &Connection,
    key: &str,
    value: &str,
    updated_at: u64,
) -> ContextdResult<()> {
    connection
        .execute(
            "insert into context_settings (key, value, updated_at)
             values (?1, ?2, ?3)
             on conflict(key) do update set
               value = excluded.value,
               updated_at = excluded.updated_at",
            params![key, value, updated_at as i64],
        )
        .map_err(sqlite_error("could not upsert context setting"))?;
    Ok(())
}

pub(crate) fn delete_embedding_rows_for_object_ids(
    connection: &Connection,
    object_ids: &[String],
) -> ContextdResult<usize> {
    if object_ids.is_empty() {
        return Ok(0);
    }

    let mut deleted = 0usize;
    for object_id in object_ids {
        let vector_rowid = connection
            .query_row(
                "select vector_rowid
                 from context_vector_map
                 where object_id = ?1",
                params![object_id],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .map_err(sqlite_error("could not read context vector mapping"))?;
        let Some(vector_rowid) = vector_rowid else {
            continue;
        };

        connection
            .execute(
                "delete from context_vectors where rowid = ?1",
                params![vector_rowid],
            )
            .map_err(sqlite_error("could not delete context vector row"))?;
        deleted += connection
            .execute(
                "delete from context_vector_map where object_id = ?1",
                params![object_id],
            )
            .map_err(sqlite_error("could not delete context vector mapping"))?;
        connection
            .execute(
                "update context_objects
                 set json_payload = json_set(
                   json_set(json_payload, '$.freshness.embeddingVersion', null),
                   '$.retrieval.embeddingIds',
                   json('[]')
                 )
                 where id = ?1",
                params![object_id],
            )
            .map_err(sqlite_error("could not clear context object embedding freshness"))?;
    }
    Ok(deleted)
}

fn extension_for_object(object: &ContextObject) -> Option<String> {
    object
        .retrieval
        .rank_hints
        .get("extension")
        .and_then(Value::as_str)
        .and_then(normalize_extension)
        .or_else(|| {
            Path::new(&object.source.external_id)
                .extension()
                .and_then(|value| value.to_str())
                .and_then(normalize_extension)
        })
}

fn normalize_extension(value: &str) -> Option<String> {
    let extension = value.trim().trim_start_matches('.').to_ascii_lowercase();
    (!extension.is_empty()).then_some(extension)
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

        delete_embedding_rows_for_object_ids(connection, &[object_id.clone()])?;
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

pub fn delete_context_objects_by_ids(
    connection: &Connection,
    object_ids: &[String],
) -> ContextdResult<usize> {
    if object_ids.is_empty() {
        return Ok(0);
    }

    let params = object_ids
        .iter()
        .cloned()
        .map(SqlValue::Text)
        .collect::<Vec<_>>();
    let placeholders = placeholders(params.len());

    delete_embedding_rows_for_object_ids(connection, object_ids)?;
    connection
        .execute(
            &format!("delete from context_fts where object_id in ({placeholders})"),
            params_from_iter(params.iter()),
        )
        .map_err(sqlite_error("could not delete context object FTS rows"))?;

    connection
        .execute(
            &format!("delete from context_objects where id in ({placeholders})"),
            params_from_iter(params.iter()),
        )
        .map(|count| count as usize)
        .map_err(sqlite_error("could not delete context objects"))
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

pub(crate) fn get_context_object_by_external_id(
    connection: &Connection,
    adapter: &str,
    external_id: &str,
) -> ContextdResult<Option<ContextObject>> {
    connection
        .query_row(
            "select id, json_payload
             from context_objects
             where adapter = ?1 and external_id = ?2",
            params![adapter, external_id],
            row_to_id_and_context_object,
        )
        .optional()
        .map(|row| row.map(|(_, object)| object))
        .map_err(sqlite_error("could not read context object by external id"))
}

pub(crate) fn mark_context_object_stale_after(
    connection: &Connection,
    object_id: &str,
    stale_after: u64,
) -> ContextdResult<()> {
    delete_embedding_rows_for_object_ids(connection, &[object_id.to_string()])?;
    connection
        .execute(
            "update context_objects
             set stale_after = ?2,
                 json_payload = json_set(json_payload, '$.freshness.staleAfter', ?2)
             where id = ?1",
            params![object_id, stale_after as i64],
        )
        .map_err(sqlite_error("could not mark context object stale"))?;
    Ok(())
}

pub(crate) fn touch_context_objects_verified_at(
    connection: &Connection,
    object_ids: &[String],
    verified_at: u64,
) -> ContextdResult<usize> {
    if object_ids.is_empty() {
        return Ok(0);
    }

    let mut params = Vec::with_capacity(object_ids.len() + 1);
    params.push(SqlValue::Integer(verified_at as i64));
    params.extend(object_ids.iter().cloned().map(SqlValue::Text));
    let placeholders = placeholders(object_ids.len());

    connection
        .execute(
            &format!(
                "update context_objects
                 set json_payload = json_set(json_payload, '$.freshness.lastVerifiedAt', ?)
                 where id in ({placeholders})"
            ),
            params_from_iter(params.iter()),
        )
        .map(|count| count as usize)
        .map_err(sqlite_error("could not update context object verification timestamps"))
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

fn placeholders(count: usize) -> String {
    std::iter::repeat("?")
        .take(count)
        .collect::<Vec<_>>()
        .join(", ")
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
        Migration {
            version: 3,
            sql: MIGRATION_3,
        },
        Migration {
            version: 4,
            sql: MIGRATION_4,
        },
        Migration {
            version: 5,
            sql: MIGRATION_5,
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

fn register_sqlite_vec_extension() -> ContextdResult<()> {
    type SqliteExtensionInit = unsafe extern "C" fn(
        *mut rusqlite::ffi::sqlite3,
        *mut *const std::os::raw::c_char,
        *const rusqlite::ffi::sqlite3_api_routines,
    ) -> std::os::raw::c_int;

    static SQLITE_VEC_AUTO_EXTENSION_RC: OnceLock<i32> = OnceLock::new();
    let rc = *SQLITE_VEC_AUTO_EXTENSION_RC.get_or_init(|| unsafe {
        rusqlite::ffi::sqlite3_auto_extension(Some(std::mem::transmute::<*const (), SqliteExtensionInit>(
            sqlite_vec::sqlite3_vec_init as *const ()
        )))
    });

    if rc == rusqlite::ffi::SQLITE_OK {
        Ok(())
    } else {
        Err(ContextdError::retryable(format!(
            "could not register sqlite-vec auto extension: sqlite rc {rc}"
        )))
    }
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

const MIGRATION_3: &str = "
alter table context_objects add column last_used_at integer;
alter table context_objects add column extension text;

update context_objects
set last_used_at = cast(json_extract(json_payload, '$.time.lastUsedAt') as integer)
where json_type(json_payload, '$.time.lastUsedAt') in ('integer', 'real');

update context_objects
set extension = lower(ltrim(json_extract(json_payload, '$.retrieval.rankHints.extension'), '.'))
where json_type(json_payload, '$.retrieval.rankHints.extension') = 'text'
  and length(trim(json_extract(json_payload, '$.retrieval.rankHints.extension'))) > 0;

create index if not exists context_objects_kind_modified_at_idx
  on context_objects(kind, modified_at);
create index if not exists context_objects_extension_idx
  on context_objects(extension);
";

const MIGRATION_4: &str = "
create table if not exists context_settings (
  key text primary key not null,
  value text not null,
  updated_at integer not null
);
";

const MIGRATION_5: &str = "
-- sqlite-vec vec0 columns are fixed-dimension at table creation. Phase C uses
-- the default nomic-embed-text width, stores model+dims in context_vector_map,
-- and ignores old versions after model switches.
create virtual table if not exists context_vectors using vec0(
  embedding float[768]
);

create table if not exists context_vector_map (
  object_id text primary key not null,
  vector_rowid integer not null unique,
  embedding_version text not null,
  model_id text not null,
  dims integer not null,
  embedded_at integer not null,
  foreign key(object_id) references context_objects(id) on delete cascade
);

create index if not exists context_vector_map_version_idx
  on context_vector_map(embedding_version, embedded_at);

insert into context_settings (key, value, updated_at)
values ('semantic.active_vector_table', 'context_vectors', 0)
on conflict(key) do nothing;

insert into context_settings (key, value, updated_at)
values ('semantic.vector_table_design', 'fixed-768:nomic-embed-text-default', 0)
on conflict(key) do nothing;
";

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
                  'audit_events',
                  'context_settings',
                  'context_vectors',
                  'context_vector_map',
                  'context_vector_map_version_idx'
                )",
                [],
                |row| row.get(0),
            )
            .expect("schema objects should exist");

        assert_eq!(version, CURRENT_CONTEXT_SCHEMA_VERSION);
        assert_eq!(table_count, 12);
    }

    #[test]
    fn migration_v4_creates_context_settings_idempotently() {
        let connection = Connection::open_in_memory().expect("fixture database should open");
        connection
            .execute_batch(
                "create table context_schema (
                   schema_key text primary key not null,
                   schema_value text not null
                 );",
            )
            .expect("schema table should initialize");
        connection
            .execute_batch(MIGRATION_1)
            .expect("v1 schema should apply");
        connection
            .execute_batch(MIGRATION_2)
            .expect("v2 schema should apply");
        connection
            .execute_batch(MIGRATION_3)
            .expect("v3 schema should apply");
        connection
            .execute(
                "insert into context_schema (schema_key, schema_value) values ('version', '3')",
                [],
            )
            .expect("schema version should insert");

        let mut index = ContextIndex { connection };
        index.run_migrations().expect("v4 migration should apply");
        index
            .run_migrations()
            .expect("rerunning v4 migration should be safe");

        upsert_context_setting(index.connection(), "browser.pairing_token", "fixture", 123)
            .expect("setting should upsert");

        let token = get_context_setting(index.connection(), "browser.pairing_token")
            .expect("setting should read");

        assert_eq!(
            index.schema_version().expect("schema version should load"),
            CURRENT_CONTEXT_SCHEMA_VERSION
        );
        assert_eq!(token.as_deref(), Some("fixture"));
    }

    #[test]
    fn migration_v5_registers_sqlite_vec_and_creates_vector_schema() {
        register_sqlite_vec_extension().expect("sqlite-vec should register");
        let connection = Connection::open_in_memory().expect("fixture database should open");
        connection
            .execute_batch(
                "create table context_schema (
                   schema_key text primary key not null,
                   schema_value text not null
                 );",
            )
            .expect("schema table should initialize");
        connection
            .execute_batch(MIGRATION_1)
            .expect("v1 schema should apply");
        connection
            .execute_batch(MIGRATION_2)
            .expect("v2 schema should apply");
        connection
            .execute_batch(MIGRATION_3)
            .expect("v3 schema should apply");
        connection
            .execute_batch(MIGRATION_4)
            .expect("v4 schema should apply");
        connection
            .execute(
                "insert into context_schema (schema_key, schema_value) values ('version', '4')",
                [],
            )
            .expect("schema version should insert");

        let mut index = ContextIndex { connection };
        index.run_migrations().expect("v5 migration should apply");
        index
            .run_migrations()
            .expect("rerunning v5 migration should be safe");

        assert_eq!(
            index.schema_version().expect("schema version should load"),
            CURRENT_CONTEXT_SCHEMA_VERSION
        );
        assert_eq!(
            get_context_setting(index.connection(), "semantic.active_vector_table")
                .expect("active vector table setting should read")
                .as_deref(),
            Some(CONTEXT_VECTOR_TABLE)
        );
        let version = index
            .connection()
            .query_row("select vec_version()", [], |row| row.get::<_, String>(0))
            .expect("sqlite-vec scalar should be available");
        assert!(version.starts_with('v'));
        index
            .connection()
            .execute(
                "insert into context_vectors(rowid, embedding)
                 values (1, vec_f32(?1))",
                params![format!("[{}]", vec!["0.0"; CONTEXT_VECTOR_DIMS].join(","))],
            )
            .expect("vec0 table should accept a fixed-width vector");
    }

    #[test]
    fn migration_v3_backfills_last_used_and_extension_from_payload() {
        let connection = Connection::open_in_memory().expect("fixture database should open");
        connection
            .execute_batch(
                "create table context_schema (
                   schema_key text primary key not null,
                   schema_value text not null
                 );",
            )
            .expect("schema table should initialize");
        connection
            .execute_batch(MIGRATION_1)
            .expect("v1 schema should apply");
        connection
            .execute_batch(MIGRATION_2)
            .expect("v2 schema should apply");

        let object = fixture_object("ctx-backfill", "Report.PDF", Some(1_788_000_000_000), Some(1_789_000_000_000), "pdf");
        let json_payload = serde_json::to_string(&object).expect("object should serialize");
        connection
            .execute(
                "insert into context_objects
                 (id, kind, adapter, external_id, uri, title, text_preview, summary,
                  json_payload, created_at, modified_at, event_start, event_end,
                  sensitivity, local_only, indexed_at, extractor_version, stale_after)
                 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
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
                    1_i64,
                    object.provenance.indexed_at as i64,
                    &object.provenance.extractor_version,
                    object.freshness.stale_after.map(|value| value as i64),
                ],
            )
            .expect("v2 fixture row should insert");
        connection
            .execute(
                "insert into context_schema (schema_key, schema_value) values ('version', '2')",
                [],
            )
            .expect("schema version should insert");

        let mut index = ContextIndex { connection };
        index.run_migrations().expect("v3 migration should apply");

        let (last_used_at, extension): (Option<i64>, Option<String>) = index
            .connection()
            .query_row(
                "select last_used_at, extension from context_objects where id = ?1",
                params![&object.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("backfilled row should load");

        assert_eq!(last_used_at, Some(1_789_000_000_000));
        assert_eq!(extension.as_deref(), Some("pdf"));
    }

    #[test]
    fn upsert_populates_queryable_last_used_and_extension_columns() {
        let index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        let object = fixture_object("ctx-upsert", "Notes.MD", Some(1_788_000_000_000), Some(1_789_000_000_000), ".MD");

        upsert_context_object(index.connection(), object.clone(), &["notes".to_string()])
            .expect("object should upsert");

        let (last_used_at, extension): (Option<i64>, Option<String>) = index
            .connection()
            .query_row(
                "select last_used_at, extension from context_objects where id = ?1",
                params![&object.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("upserted row should load");

        assert_eq!(last_used_at, Some(1_789_000_000_000));
        assert_eq!(extension.as_deref(), Some("md"));
    }

    fn fixture_object(
        id: &str,
        title: &str,
        modified_at: Option<u64>,
        last_used_at: Option<u64>,
        extension: &str,
    ) -> ContextObject {
        ContextObject {
            id: id.to_string(),
            kind: "file".to_string(),
            source: ContextObjectSource {
                adapter: "finder".to_string(),
                external_id: format!("/fixture/{title}"),
                uri: Some(format!("file:///fixture/{title}")),
                permission_scope: json!({
                    "sourceId": "fixture-source",
                    "level": "metadata",
                }),
            },
            title: title.to_string(),
            text_preview: None,
            summary: None,
            time: ContextObjectTime {
                created_at: None,
                modified_at,
                last_used_at,
                event_start: None,
                event_end: None,
            },
            entities: json!({}),
            media: json!({}),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: vec![title.to_ascii_lowercase()],
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "extension": extension,
                    "sourceId": "fixture-source",
                }),
                confidence: 1.0,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "low".to_string(),
                local_only: true,
                redaction_policy: "metadata-only".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: 1_788_000_000_000,
                extractor_version: "fixture".to_string(),
                evidence: vec![ContextEvidence {
                    kind: "fixture-provenance".to_string(),
                    label: "indexed by fixture".to_string(),
                    uri: None,
                    snippet: None,
                }],
            },
            freshness: ContextObjectFreshness {
                source_updated_at: modified_at,
                indexed_at: 1_788_000_000_000,
                extraction_version: "fixture".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(1_788_000_000_000),
            },
        }
    }
}
