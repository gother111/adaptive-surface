use super::context_index::{json_error, sqlite_error};
use super::{epoch_ms, new_id, ContextdResult};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditEventRecord {
    pub id: String,
    pub ts: u64,
    pub actor: String,
    pub action: String,
    pub object_id: Option<String>,
    pub source_id: Option<String>,
    pub details: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditEventInput {
    pub actor: String,
    pub action: String,
    pub object_id: Option<String>,
    pub source_id: Option<String>,
    pub details: Value,
}

pub fn append(connection: &Connection, input: AuditEventInput) -> ContextdResult<AuditEventRecord> {
    let record = AuditEventRecord {
        id: new_id("audit"),
        ts: epoch_ms(),
        actor: input.actor,
        action: input.action,
        object_id: input.object_id,
        source_id: input.source_id,
        details: input.details,
    };
    let details_json = serde_json::to_string(&record.details)
        .map_err(json_error("could not serialize audit event details"))?;
    connection
        .execute(
            "insert into audit_events
             (id, ts, actor, action, object_id, source_id, details_json)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                record.id,
                record.ts as i64,
                record.actor,
                record.action,
                record.object_id,
                record.source_id,
                details_json,
            ],
        )
        .map_err(sqlite_error("could not append contextd audit event"))?;
    Ok(record)
}

pub fn query_recent(connection: &Connection, limit: usize) -> ContextdResult<Vec<AuditEventRecord>> {
    let bounded_limit = limit.clamp(1, 500);
    let mut statement = connection
        .prepare(
            "select id, ts, actor, action, object_id, source_id, details_json
             from audit_events
             order by ts desc, id desc
             limit ?1",
        )
        .map_err(sqlite_error("could not prepare contextd audit query"))?;
    let rows = statement
        .query_map(params![bounded_limit as i64], row_to_audit_event)
        .map_err(sqlite_error("could not query contextd audit events"))?;
    let mut events = Vec::new();
    for row in rows {
        events.push(row.map_err(sqlite_error("could not read contextd audit event"))?);
    }
    Ok(events)
}

fn row_to_audit_event(row: &rusqlite::Row<'_>) -> rusqlite::Result<AuditEventRecord> {
    let details_json: String = row.get(6)?;
    let details = serde_json::from_str(&details_json).unwrap_or(Value::Null);
    Ok(AuditEventRecord {
        id: row.get(0)?,
        ts: row.get::<_, i64>(1)? as u64,
        actor: row.get(2)?,
        action: row.get(3)?,
        object_id: row.get(4)?,
        source_id: row.get(5)?,
        details,
    })
}
