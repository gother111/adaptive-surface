use super::audit_log::{self, AuditEventInput};
use super::context_index::{json_error, sqlite_error};
use super::{epoch_ms, new_id, ContextdError, ContextdResult};
use rusqlite::{params, Connection, OptionalExtension};
use serde::de::{Error as DeError, Visitor};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{json, Value};
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum PermissionLevel {
    Detected = 0,
    Metadata = 1,
    Preview = 2,
    Content = 3,
    LiveContext = 4,
    Action = 5,
}

impl PermissionLevel {
    pub fn from_i64(value: i64) -> ContextdResult<Self> {
        match value {
            0 => Ok(Self::Detected),
            1 => Ok(Self::Metadata),
            2 => Ok(Self::Preview),
            3 => Ok(Self::Content),
            4 => Ok(Self::LiveContext),
            5 => Ok(Self::Action),
            _ => Err(ContextdError::new(format!("invalid permission level {value}"))),
        }
    }

    pub fn as_i64(self) -> i64 {
        self as i64
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Detected => "detected",
            Self::Metadata => "metadata",
            Self::Preview => "preview",
            Self::Content => "content",
            Self::LiveContext => "liveContext",
            Self::Action => "action",
        }
    }
}

impl Serialize for PermissionLevel {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_u8(*self as u8)
    }
}

impl<'de> Deserialize<'de> for PermissionLevel {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_any(PermissionLevelVisitor)
    }
}

struct PermissionLevelVisitor;

impl<'de> Visitor<'de> for PermissionLevelVisitor {
    type Value = PermissionLevel;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a permission level number 0 through 5")
    }

    fn visit_u64<E>(self, value: u64) -> Result<Self::Value, E>
    where
        E: DeError,
    {
        PermissionLevel::from_i64(value as i64).map_err(E::custom)
    }

    fn visit_i64<E>(self, value: i64) -> Result<Self::Value, E>
    where
        E: DeError,
    {
        PermissionLevel::from_i64(value).map_err(E::custom)
    }

    fn visit_str<E>(self, value: &str) -> Result<Self::Value, E>
    where
        E: DeError,
    {
        match value {
            "0" | "detected" => Ok(PermissionLevel::Detected),
            "1" | "metadata" => Ok(PermissionLevel::Metadata),
            "2" | "preview" => Ok(PermissionLevel::Preview),
            "3" | "content" => Ok(PermissionLevel::Content),
            "4" | "liveContext" | "live_context" => Ok(PermissionLevel::LiveContext),
            "5" | "action" => Ok(PermissionLevel::Action),
            _ => Err(E::custom(format!("invalid permission level {value}"))),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionGrantRequest {
    pub source_id: String,
    pub level: PermissionLevel,
    pub scope: Value,
    pub granted_via: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionGrantRecord {
    pub id: String,
    pub source_id: String,
    pub level: PermissionLevel,
    pub scope: Value,
    pub granted_at: u64,
    pub revoked_at: Option<u64>,
    pub granted_via: Option<String>,
}

pub fn grant(
    connection: &mut Connection,
    request: PermissionGrantRequest,
) -> ContextdResult<PermissionGrantRecord> {
    let record = PermissionGrantRecord {
        id: new_id("grant"),
        source_id: request.source_id,
        level: request.level,
        scope: request.scope,
        granted_at: epoch_ms(),
        revoked_at: None,
        granted_via: request.granted_via,
    };
    insert_grant(connection, &record)?;
    audit_log::append(
        connection,
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "permission.grant".to_string(),
            object_id: Some(record.id.clone()),
            source_id: Some(record.source_id.clone()),
            details: json!({
                "grantId": record.id.clone(),
                "level": record.level.as_i64(),
                "levelName": record.level.name(),
            }),
        },
    )?;
    Ok(record)
}

pub fn revoke(connection: &mut Connection, grant_id: &str) -> ContextdResult<PermissionGrantRecord> {
    let mut original = get_grant(connection, grant_id)?;
    if original.revoked_at.is_some() || original.level == PermissionLevel::Detected {
        return Err(ContextdError::new("permission grant cannot be revoked"));
    }

    let revoked_at = epoch_ms();
    let updated = connection
        .execute(
            "update permission_grants
             set revoked_at = ?2
             where id = ?1
               and revoked_at is null",
            params![grant_id, revoked_at as i64],
        )
        .map_err(sqlite_error("could not revoke permission grant"))?;
    if updated == 0 {
        return Err(ContextdError::new("permission grant cannot be revoked"));
    }

    original.revoked_at = Some(revoked_at);
    let effective = effective_level(connection, &original.source_id)?;
    audit_log::append(
        connection,
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "permission.revoke".to_string(),
            object_id: Some(original.id.clone()),
            source_id: Some(original.source_id.clone()),
            details: json!({
                "grantId": grant_id,
                "revokedAt": revoked_at,
                "effectiveLevel": effective.as_i64(),
                "effectiveLevelName": effective.name(),
            }),
        },
    )?;
    Ok(original)
}

pub fn effective_level(connection: &Connection, source_id: &str) -> ContextdResult<PermissionLevel> {
    let level = connection
        .query_row(
            "select coalesce(max(level), 0)
             from permission_grants
             where source_id = ?1
               and revoked_at is null",
            params![source_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(sqlite_error("could not read effective permission level"))?;
    PermissionLevel::from_i64(level)
}

pub fn list_grants(
    connection: &Connection,
    source_id: &str,
) -> ContextdResult<Vec<PermissionGrantRecord>> {
    let mut statement = connection
        .prepare(
            "select id, source_id, level, scope_json, granted_at, revoked_at, granted_via
             from permission_grants
             where source_id = ?1
             order by granted_at desc, rowid desc",
        )
        .map_err(sqlite_error("could not prepare permission grant list"))?;
    let rows = statement
        .query_map(params![source_id], row_to_grant)
        .map_err(sqlite_error("could not query permission grants"))?;
    let mut grants = Vec::new();
    for row in rows {
        grants.push(row.map_err(sqlite_error("could not read permission grant row"))?);
    }
    Ok(grants)
}

pub fn get_grant(connection: &Connection, id: &str) -> ContextdResult<PermissionGrantRecord> {
    connection
        .query_row(
            "select id, source_id, level, scope_json, granted_at, revoked_at, granted_via
             from permission_grants
             where id = ?1",
            params![id],
            row_to_grant,
        )
        .optional()
        .map_err(sqlite_error("could not read permission grant"))?
        .ok_or_else(|| ContextdError::new("permission grant was not found"))
}

fn insert_grant(connection: &Connection, record: &PermissionGrantRecord) -> ContextdResult<()> {
    let scope_json = serde_json::to_string(&record.scope)
        .map_err(json_error("could not serialize permission grant scope"))?;
    connection
        .execute(
            "insert into permission_grants
             (id, source_id, level, scope_json, granted_at, revoked_at, granted_via)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                record.id,
                record.source_id,
                record.level.as_i64(),
                scope_json,
                record.granted_at as i64,
                record.revoked_at.map(|value| value as i64),
                record.granted_via,
            ],
        )
        .map_err(sqlite_error("could not insert permission grant"))?;
    Ok(())
}

fn row_to_grant(row: &rusqlite::Row<'_>) -> rusqlite::Result<PermissionGrantRecord> {
    let scope_json: String = row.get(3)?;
    let scope = serde_json::from_str(&scope_json).unwrap_or(Value::Null);
    Ok(PermissionGrantRecord {
        id: row.get(0)?,
        source_id: row.get(1)?,
        level: PermissionLevel::from_i64(row.get::<_, i64>(2)?).unwrap_or(PermissionLevel::Detected),
        scope,
        granted_at: row.get::<_, i64>(4)? as u64,
        revoked_at: row.get::<_, Option<i64>>(5)?.map(|value| value as u64),
        granted_via: row.get(6)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::ContextIndex;
    use crate::contextd::source_registry::insert_fixture_source;

    #[test]
    fn grant_sets_effective_level() {
        let mut index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        insert_fixture_source(index.connection(), "fixture-source");

        grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: "fixture-source".to_string(),
                level: PermissionLevel::Content,
                scope: json!({ "paths": ["fixture"] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("grant should insert");

        assert_eq!(
            effective_level(index.connection(), "fixture-source").expect("level should load"),
            PermissionLevel::Content
        );
    }

    #[test]
    fn revoke_drops_effective_level() {
        let mut index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        insert_fixture_source(index.connection(), "fixture-source");

        let grant_record = grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: "fixture-source".to_string(),
                level: PermissionLevel::Preview,
                scope: json!({ "paths": ["fixture"] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("grant should insert");

        revoke(index.connection_mut(), &grant_record.id).expect("revoke should update row");

        assert_eq!(
            effective_level(index.connection(), "fixture-source").expect("level should load"),
            PermissionLevel::Detected
        );
    }

    #[test]
    fn grant_and_revoke_write_audit_rows() {
        let mut index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        insert_fixture_source(index.connection(), "fixture-source");

        let grant_record = grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: "fixture-source".to_string(),
                level: PermissionLevel::Metadata,
                scope: json!({ "paths": ["fixture"] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("grant should insert");
        revoke(index.connection_mut(), &grant_record.id).expect("revoke should update row");

        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let actions = audit_events
            .iter()
            .map(|event| event.action.as_str())
            .collect::<Vec<_>>();

        assert_eq!(audit_events.len(), 2);
        assert!(actions.contains(&"permission.grant"));
        assert!(actions.contains(&"permission.revoke"));
    }

    #[test]
    fn revoked_grant_remains_readable_with_revoked_at_set() {
        let mut index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        insert_fixture_source(index.connection(), "fixture-source");

        let grant_record = grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: "fixture-source".to_string(),
                level: PermissionLevel::Content,
                scope: json!({ "paths": ["fixture"] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("grant should insert");

        let revoked = revoke(index.connection_mut(), &grant_record.id).expect("revoke should update");
        let persisted = get_grant(index.connection(), &grant_record.id).expect("grant should remain readable");

        assert_eq!(revoked.id, grant_record.id);
        assert_eq!(persisted.id, grant_record.id);
        assert_eq!(persisted.level, PermissionLevel::Content);
        assert!(persisted.revoked_at.is_some());
    }

    #[test]
    fn effective_level_uses_highest_non_revoked_grant() {
        let mut index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        insert_fixture_source(index.connection(), "fixture-source");

        let metadata_grant = grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: "fixture-source".to_string(),
                level: PermissionLevel::Metadata,
                scope: json!({ "paths": ["fixture"] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("metadata grant should insert");
        let content_grant = grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: "fixture-source".to_string(),
                level: PermissionLevel::Content,
                scope: json!({ "paths": ["fixture"] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("content grant should insert");

        revoke(index.connection_mut(), &content_grant.id).expect("content grant should revoke");

        assert_eq!(
            effective_level(index.connection(), "fixture-source").expect("level should load"),
            PermissionLevel::Metadata
        );
        assert!(get_grant(index.connection(), &metadata_grant.id)
            .expect("metadata grant should load")
            .revoked_at
            .is_none());
    }

    #[test]
    fn list_grants_returns_active_and_revoked_newest_first() {
        let mut index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        insert_fixture_source(index.connection(), "fixture-source");

        let first = grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: "fixture-source".to_string(),
                level: PermissionLevel::Metadata,
                scope: json!({ "paths": ["fixture"] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("first grant should insert");
        let second = grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: "fixture-source".to_string(),
                level: PermissionLevel::Preview,
                scope: json!({ "paths": ["fixture"] }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("second grant should insert");

        revoke(index.connection_mut(), &first.id).expect("first grant should revoke");
        let grants = list_grants(index.connection(), "fixture-source").expect("grants should list");

        assert_eq!(grants.len(), 2);
        assert_eq!(grants[0].id, second.id);
        assert_eq!(grants[1].id, first.id);
        assert!(grants[1].revoked_at.is_some());
    }
}
