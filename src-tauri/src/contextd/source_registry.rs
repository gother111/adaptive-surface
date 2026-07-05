use super::context_index::{json_error, sqlite_error};
use super::permission_ledger::{effective_level, PermissionLevel};
use super::{epoch_ms, new_id, ContextdError, ContextdResult};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceRecord {
    pub id: String,
    pub adapter: String,
    pub label: String,
    pub kind: String,
    pub root_uri: Option<String>,
    pub detected_at: u64,
    pub health: String,
    pub config: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceInput {
    pub id: Option<String>,
    pub adapter: String,
    pub label: String,
    pub kind: String,
    pub root_uri: Option<String>,
    pub health: String,
    pub config: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceWithGrantLevel {
    pub source: SourceRecord,
    pub effective_level: PermissionLevel,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceReadiness {
    pub source: SourceRecord,
    pub effective_level: PermissionLevel,
    pub status: String,
    pub recommended_next_step: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReadinessMap {
    pub detected_source_count: usize,
    pub granted_source_count: usize,
    pub sources: Vec<SourceReadiness>,
    pub recommended_next_steps: Vec<String>,
}

pub fn create_source(connection: &Connection, input: SourceInput) -> ContextdResult<SourceRecord> {
    let source = SourceRecord {
        id: input.id.unwrap_or_else(|| new_id("source")),
        adapter: input.adapter,
        label: input.label,
        kind: input.kind,
        root_uri: input.root_uri,
        detected_at: epoch_ms(),
        health: input.health,
        config: input.config,
    };
    let config_json = serde_json::to_string(&source.config)
        .map_err(json_error("could not serialize source config"))?;
    connection
        .execute(
            "insert into sources
             (id, adapter, label, kind, root_uri, detected_at, health, config_json)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                source.id,
                source.adapter,
                source.label,
                source.kind,
                source.root_uri,
                source.detected_at as i64,
                source.health,
                config_json,
            ],
        )
        .map_err(sqlite_error("could not create context source"))?;
    Ok(source)
}

pub fn update_source(
    connection: &Connection,
    id: &str,
    input: SourceInput,
) -> ContextdResult<SourceRecord> {
    let config_json = serde_json::to_string(&input.config)
        .map_err(json_error("could not serialize source config"))?;
    let updated = connection
        .execute(
            "update sources
             set adapter = ?2, label = ?3, kind = ?4, root_uri = ?5, health = ?6, config_json = ?7
             where id = ?1",
            params![
                id,
                input.adapter,
                input.label,
                input.kind,
                input.root_uri,
                input.health,
                config_json,
            ],
        )
        .map_err(sqlite_error("could not update context source"))?;
    if updated == 0 {
        return Err(ContextdError::new("context source was not found"));
    }
    get_source(connection, id)
}

pub fn get_source(connection: &Connection, id: &str) -> ContextdResult<SourceRecord> {
    connection
        .query_row(
            "select id, adapter, label, kind, root_uri, detected_at, health, config_json
             from sources
             where id = ?1",
            params![id],
            row_to_source,
        )
        .optional()
        .map_err(sqlite_error("could not read context source"))?
        .ok_or_else(|| ContextdError::new("context source was not found"))
}

pub fn list_sources(connection: &Connection) -> ContextdResult<Vec<SourceRecord>> {
    let mut statement = connection
        .prepare(
            "select id, adapter, label, kind, root_uri, detected_at, health, config_json
             from sources
             order by detected_at asc, label asc",
        )
        .map_err(sqlite_error("could not prepare context source list"))?;
    let rows = statement
        .query_map([], row_to_source)
        .map_err(sqlite_error("could not query context sources"))?;
    let mut sources = Vec::new();
    for row in rows {
        sources.push(row.map_err(sqlite_error("could not read context source row"))?);
    }
    Ok(sources)
}

pub fn list_sources_with_grants(connection: &Connection) -> ContextdResult<Vec<SourceWithGrantLevel>> {
    list_sources(connection)?
        .into_iter()
        .map(|source| {
            let effective_level = effective_level(connection, &source.id)?;
            Ok(SourceWithGrantLevel {
                source,
                effective_level,
            })
        })
        .collect()
}

pub fn readiness_map(connection: &Connection) -> ContextdResult<ReadinessMap> {
    let sources = list_sources_with_grants(connection)?;
    let granted_source_count = sources
        .iter()
        .filter(|source| source.effective_level != PermissionLevel::Detected)
        .count();
    let readiness_sources = sources
        .into_iter()
        .map(|source| {
            let status = if source.effective_level == PermissionLevel::Detected {
                "detected".to_string()
            } else {
                "permission-granted".to_string()
            };
            let recommended_next_step = if source.effective_level == PermissionLevel::Detected {
                "Grant metadata access when this source is ready for indexing.".to_string()
            } else {
                "Keep this source ledger entry available for later indexers.".to_string()
            };
            SourceReadiness {
                source: source.source,
                effective_level: source.effective_level,
                status,
                recommended_next_step,
            }
        })
        .collect::<Vec<_>>();
    let recommended_next_steps = if readiness_sources.is_empty() {
        vec!["No sources are registered yet; source detection lands in WP1.2.".to_string()]
    } else {
        readiness_sources
            .iter()
            .map(|source| source.recommended_next_step.clone())
            .collect()
    };

    Ok(ReadinessMap {
        detected_source_count: readiness_sources.len(),
        granted_source_count,
        sources: readiness_sources,
        recommended_next_steps,
    })
}

pub fn delete_source(connection: &Connection, id: &str) -> ContextdResult<bool> {
    let deleted = connection
        .execute("delete from sources where id = ?1", params![id])
        .map_err(sqlite_error("could not delete context source"))?;
    Ok(deleted > 0)
}

fn row_to_source(row: &rusqlite::Row<'_>) -> rusqlite::Result<SourceRecord> {
    let config_json: String = row.get(7)?;
    let config = serde_json::from_str(&config_json).unwrap_or(Value::Null);
    Ok(SourceRecord {
        id: row.get(0)?,
        adapter: row.get(1)?,
        label: row.get(2)?,
        kind: row.get(3)?,
        root_uri: row.get(4)?,
        detected_at: row.get::<_, i64>(5)? as u64,
        health: row.get(6)?,
        config,
    })
}

#[cfg(test)]
pub(crate) fn insert_fixture_source(connection: &Connection, id: &str) -> SourceRecord {
    create_source(
        connection,
        SourceInput {
            id: Some(id.to_string()),
            adapter: "fixture".to_string(),
            label: "Fixture Source".to_string(),
            kind: "fixture".to_string(),
            root_uri: None,
            health: "available".to_string(),
            config: Value::Null,
        },
    )
    .expect("fixture source should insert")
}
