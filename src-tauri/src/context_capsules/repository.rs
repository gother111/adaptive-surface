use super::contracts::{
    CapsuleFailure, DurableContextCapsuleHeaderV1, CONTEXT_CAPSULE_PERSISTENCE_VERSION,
};
use super::crypto::{
    EnvelopeMetadataV1, SealedPayloadV1, AEAD_TAG_BYTES, MAX_CIPHERTEXT_BYTES, NONCE_BYTES,
};
use crate::control_plane::repository::initialize_control_plane_schema;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use std::{fs, path::PathBuf};

pub const MAX_DURABLE_CAPSULES: usize = 8;
const APPLE_CONSENT_EPOCH_KEY: &str = "apple_consent_epoch";
const APPLE_CONSENT_ENABLED_KEY: &str = "apple_consent_enabled";

pub struct ContextCapsuleRepository {
    connection: Connection,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SavePreparation {
    pub created_at_ms: Option<u64>,
    pub requires_existing_key: bool,
}

impl ContextCapsuleRepository {
    pub fn open(path: PathBuf) -> Result<Self, CapsuleFailure> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|_| CapsuleFailure::unavailable())?;
        }
        let connection = Connection::open(path).map_err(|_| CapsuleFailure::unavailable())?;
        let mut repository = Self { connection };
        initialize_control_plane_schema(&mut repository.connection)
            .map_err(|error| match error.kind {
                crate::control_plane::contracts::ControlPlaneErrorKind::RecoveryRequiresVerification => {
                    CapsuleFailure::unsupported_version()
                }
                _ => CapsuleFailure::unavailable(),
            })?;
        Ok(repository)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, CapsuleFailure> {
        let connection = Connection::open_in_memory().map_err(|_| CapsuleFailure::unavailable())?;
        let mut repository = Self { connection };
        initialize_control_plane_schema(&mut repository.connection)
            .map_err(|_| CapsuleFailure::unsupported_version())?;
        Ok(repository)
    }

    pub fn load_apple_consent_authority(&self) -> Result<(u64, bool), CapsuleFailure> {
        read_apple_consent_authority(&self.connection)
    }

    pub fn store_apple_consent_authority(
        &mut self,
        expected: (u64, bool),
        desired: (u64, bool),
    ) -> Result<(), CapsuleFailure> {
        // Reserve the maximum value as malformed. The preceding value is a
        // terminal fail-closed gate state and cannot authorize another read.
        if expected.0 == u64::MAX || desired.0 == u64::MAX {
            return Err(CapsuleFailure::source_access_changed());
        }
        let valid_transition = match (expected.1, desired.1) {
            (true, false) => expected.0.checked_add(1) == Some(desired.0),
            (true, true) => {
                expected.0 == desired.0 || expected.0.checked_add(1) == Some(desired.0)
            }
            _ => expected.0 == desired.0,
        };
        if !valid_transition {
            return Err(CapsuleFailure::source_access_changed());
        }

        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| CapsuleFailure::unavailable())?;
        let current = read_apple_consent_authority(&transaction)?;
        if current == desired {
            transaction
                .commit()
                .map_err(|_| CapsuleFailure::unavailable())?;
            return Ok(());
        }
        if current != expected {
            return Err(CapsuleFailure::source_access_changed());
        }
        transaction
            .execute(
                "insert into control_plane_schema (schema_key, schema_value)
                 values (?1, ?2)
                 on conflict(schema_key) do update set schema_value = excluded.schema_value",
                params![APPLE_CONSENT_EPOCH_KEY, desired.0.to_string()],
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        transaction
            .execute(
                "insert into control_plane_schema (schema_key, schema_value)
                 values (?1, ?2)
                 on conflict(schema_key) do update set schema_value = excluded.schema_value",
                params![APPLE_CONSENT_ENABLED_KEY, desired.1.to_string()],
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        transaction
            .commit()
            .map_err(|_| CapsuleFailure::unavailable())?;
        Ok(())
    }

    #[cfg(test)]
    pub fn save(
        &mut self,
        sealed: &SealedPayloadV1,
        now_ms: u64,
    ) -> Result<DurableContextCapsuleHeaderV1, CapsuleFailure> {
        self.save_with(&sealed.metadata.capsule_id, now_ms, |_| Ok(sealed.clone()))
    }

    pub fn save_with<Build>(
        &mut self,
        capsule_id: &str,
        now_ms: u64,
        build: Build,
    ) -> Result<DurableContextCapsuleHeaderV1, CapsuleFailure>
    where
        Build: FnOnce(SavePreparation) -> Result<SealedPayloadV1, CapsuleFailure>,
    {
        super::contracts::validate_identifier(capsule_id)?;
        let now_sql = to_sql_integer(now_ms)?;
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| CapsuleFailure::unavailable())?;
        let purged = transaction
            .execute(
                "delete from context_capsules where expires_at_ms <= ?1",
                params![now_sql],
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        let remaining_rows = transaction
            .query_row("select count(*) from context_capsules", [], |row| {
                row.get::<_, i64>(0)
            })
            .map_err(|_| CapsuleFailure::unavailable())?;
        let existing_created_at_ms = transaction
            .query_row(
                "select created_at_ms from context_capsules where capsule_id = ?1",
                params![capsule_id],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .map_err(|_| CapsuleFailure::unavailable())?
            .map(from_sql_integer)
            .transpose()?;
        let sealed = build(SavePreparation {
            created_at_ms: existing_created_at_ms,
            requires_existing_key: remaining_rows > 0,
        })?;
        sealed.metadata.validate()?;
        if sealed.metadata.capsule_id != capsule_id {
            return Err(CapsuleFailure::corrupt());
        }
        if sealed.metadata.expires_at_ms <= now_ms {
            return Err(CapsuleFailure::expired());
        }
        if sealed.ciphertext.len() < AEAD_TAG_BYTES
            || sealed.ciphertext.len() > MAX_CIPHERTEXT_BYTES
        {
            return Err(CapsuleFailure::corrupt());
        }
        if existing_created_at_ms
            .is_some_and(|created_at_ms| created_at_ms != sealed.metadata.created_at_ms)
        {
            return Err(CapsuleFailure::corrupt());
        }
        transaction
            .execute(
                "insert into context_capsules (
                   capsule_id, envelope_version, capsule_version, captured_at_ms, expires_at_ms,
                   permission_fingerprint, ciphertext, nonce, created_at_ms, updated_at_ms
                 ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 on conflict(capsule_id) do update set
                   envelope_version = excluded.envelope_version,
                   capsule_version = excluded.capsule_version,
                   captured_at_ms = excluded.captured_at_ms,
                   expires_at_ms = excluded.expires_at_ms,
                   permission_fingerprint = excluded.permission_fingerprint,
                   ciphertext = excluded.ciphertext,
                   nonce = excluded.nonce,
                   created_at_ms = excluded.created_at_ms,
                   updated_at_ms = excluded.updated_at_ms",
                params![
                    &sealed.metadata.capsule_id,
                    i64::from(sealed.metadata.envelope_version),
                    i64::from(sealed.metadata.capsule_version),
                    to_sql_integer(sealed.metadata.captured_at_ms)?,
                    to_sql_integer(sealed.metadata.expires_at_ms)?,
                    &sealed.metadata.permission_fingerprint,
                    &sealed.ciphertext,
                    sealed.nonce.as_slice(),
                    to_sql_integer(sealed.metadata.created_at_ms)?,
                    to_sql_integer(sealed.metadata.updated_at_ms)?,
                ],
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        transaction
            .execute(
                "delete from context_capsules
                 where capsule_id in (
                   select capsule_id from context_capsules
                   order by updated_at_ms desc, captured_at_ms desc, capsule_id desc
                   limit -1 offset ?1
                 )",
                params![MAX_DURABLE_CAPSULES as i64],
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        transaction
            .commit()
            .map_err(|_| CapsuleFailure::unavailable())?;
        // A save may replace an older encrypted generation, so checkpoint even
        // when no expiry or retention eviction occurred.
        let _ = purged;
        checkpoint_deleted_content(&self.connection);
        header_from_metadata(&sealed.metadata)
    }

    #[cfg(test)]
    pub fn created_at_ms(&self, capsule_id: &str) -> Result<Option<u64>, CapsuleFailure> {
        self.connection
            .query_row(
                "select created_at_ms from context_capsules where capsule_id = ?1",
                params![capsule_id],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .map_err(|_| CapsuleFailure::unavailable())?
            .map(from_sql_integer)
            .transpose()
    }

    #[cfg(test)]
    pub fn list_headers(
        &mut self,
        now_ms: u64,
    ) -> Result<Vec<DurableContextCapsuleHeaderV1>, CapsuleFailure> {
        self.list_headers_with_purge(now_ms, || Ok(()))
    }

    pub fn list_headers_with_purge<OnEmpty>(
        &mut self,
        now_ms: u64,
        on_empty_after_purge: OnEmpty,
    ) -> Result<Vec<DurableContextCapsuleHeaderV1>, CapsuleFailure>
    where
        OnEmpty: FnOnce() -> Result<(), CapsuleFailure>,
    {
        self.purge_expired_with(now_ms, on_empty_after_purge)?;
        let mut statement = self
            .connection
            .prepare(
                "select capsule_id, capsule_version, captured_at_ms, expires_at_ms
                 from context_capsules
                 order by captured_at_ms desc, capsule_id asc
                 limit ?1",
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        let rows = statement
            .query_map(params![MAX_DURABLE_CAPSULES as i64], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            })
            .map_err(|_| CapsuleFailure::unavailable())?;
        let mut headers = Vec::new();
        for row in rows {
            let (capsule_id, capsule_version, captured_at_ms, expires_at_ms) =
                row.map_err(|_| CapsuleFailure::unavailable())?;
            let header = DurableContextCapsuleHeaderV1 {
                persistence_version: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
                capsule_version: u8::try_from(capsule_version)
                    .map_err(|_| CapsuleFailure::unsupported_version())?,
                capsule_id,
                captured_at_ms: from_sql_integer(captured_at_ms)?,
                expires_at_ms: from_sql_integer(expires_at_ms)?,
            };
            header.validate()?;
            headers.push(header);
        }
        Ok(headers)
    }

    pub fn load(&mut self, capsule_id: &str) -> Result<SealedPayloadV1, CapsuleFailure> {
        let transaction = self
            .connection
            .transaction()
            .map_err(|_| CapsuleFailure::unavailable())?;
        let row = transaction
            .query_row(
                "select envelope_version, capsule_version, captured_at_ms, expires_at_ms,
                        created_at_ms, updated_at_ms, length(permission_fingerprint),
                        length(ciphertext), length(nonce)
                 from context_capsules where capsule_id = ?1",
                params![capsule_id],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, i64>(4)?,
                        row.get::<_, i64>(5)?,
                        row.get::<_, i64>(6)?,
                        row.get::<_, i64>(7)?,
                        row.get::<_, i64>(8)?,
                    ))
                },
            )
            .optional()
            .map_err(|_| CapsuleFailure::unavailable())?
            .ok_or_else(CapsuleFailure::unavailable_terminal)?;
        let (
            envelope_version,
            capsule_version,
            captured_at_ms,
            expires_at_ms,
            created_at_ms,
            updated_at_ms,
            fingerprint_len,
            ciphertext_len,
            nonce_len,
        ) = row;
        if fingerprint_len != 64
            || ciphertext_len < AEAD_TAG_BYTES as i64
            || ciphertext_len > MAX_CIPHERTEXT_BYTES as i64
            || nonce_len != NONCE_BYTES as i64
        {
            return Err(CapsuleFailure::corrupt());
        }
        let (permission_fingerprint, ciphertext, nonce) = transaction
            .query_row(
                "select permission_fingerprint, ciphertext, nonce
                 from context_capsules where capsule_id = ?1",
                params![capsule_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Vec<u8>>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                    ))
                },
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        let nonce: [u8; NONCE_BYTES] = nonce.try_into().map_err(|_| CapsuleFailure::corrupt())?;
        let sealed = SealedPayloadV1 {
            metadata: EnvelopeMetadataV1 {
                envelope_version: u8::try_from(envelope_version)
                    .map_err(|_| CapsuleFailure::corrupt())?,
                capsule_version: u8::try_from(capsule_version)
                    .map_err(|_| CapsuleFailure::corrupt())?,
                capsule_id: capsule_id.to_string(),
                captured_at_ms: from_sql_integer(captured_at_ms)?,
                expires_at_ms: from_sql_integer(expires_at_ms)?,
                permission_fingerprint,
                created_at_ms: from_sql_integer(created_at_ms)?,
                updated_at_ms: from_sql_integer(updated_at_ms)?,
            },
            ciphertext,
            nonce,
        };
        transaction
            .commit()
            .map_err(|_| CapsuleFailure::unavailable())?;
        Ok(sealed)
    }

    pub fn sealed_payload_is_current(
        &mut self,
        expected: &SealedPayloadV1,
    ) -> Result<bool, CapsuleFailure> {
        expected.metadata.validate()?;
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| CapsuleFailure::unavailable())?;
        let matches = transaction
            .query_row(
                "select exists(
                   select 1 from context_capsules
                   where capsule_id = ?1
                     and envelope_version = ?2
                     and capsule_version = ?3
                     and captured_at_ms = ?4
                     and expires_at_ms = ?5
                     and permission_fingerprint = ?6
                     and ciphertext = ?7
                     and nonce = ?8
                     and created_at_ms = ?9
                     and updated_at_ms = ?10
                 )",
                params![
                    &expected.metadata.capsule_id,
                    i64::from(expected.metadata.envelope_version),
                    i64::from(expected.metadata.capsule_version),
                    to_sql_integer(expected.metadata.captured_at_ms)?,
                    to_sql_integer(expected.metadata.expires_at_ms)?,
                    &expected.metadata.permission_fingerprint,
                    &expected.ciphertext,
                    expected.nonce.as_slice(),
                    to_sql_integer(expected.metadata.created_at_ms)?,
                    to_sql_integer(expected.metadata.updated_at_ms)?,
                ],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        // BEGIN IMMEDIATE serializes this final identity check with cross-process
        // save/delete/clear operations. Once committed, the load is ordered
        // before any mutation that was waiting for the writer reservation.
        transaction
            .commit()
            .map_err(|_| CapsuleFailure::unavailable())?;
        Ok(matches)
    }

    #[cfg(test)]
    pub fn delete(&mut self, capsule_id: &str) -> Result<bool, CapsuleFailure> {
        self.delete_with(capsule_id, || Ok(()))
    }

    pub fn delete_with<OnEmpty>(
        &mut self,
        capsule_id: &str,
        on_empty_after_delete: OnEmpty,
    ) -> Result<bool, CapsuleFailure>
    where
        OnEmpty: FnOnce() -> Result<(), CapsuleFailure>,
    {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| CapsuleFailure::unavailable())?;
        let deleted = transaction
            .execute("delete from context_capsules where capsule_id = ?1", params![capsule_id])
            .map_err(|_| CapsuleFailure::unavailable())?;
        let remaining = transaction
            .query_row("select count(*) from context_capsules", [], |row| {
                row.get::<_, i64>(0)
            })
            .map_err(|_| CapsuleFailure::unavailable())?;
        if deleted > 0 && remaining == 0 {
            // Delete the key before commit to remain fail-secure: a later commit
            // failure can leave an unreadable row, never readable plaintext.
            // The returned Unavailable result then carries completion
            // uncertainty and callers must re-list instead of assuming success.
            on_empty_after_delete()?;
        }
        transaction
            .commit()
            .map_err(|_| CapsuleFailure::unavailable())?;
        if deleted > 0 {
            checkpoint_deleted_content(&self.connection);
        }
        Ok(deleted > 0)
    }

    #[cfg(test)]
    pub fn clear(&mut self) -> Result<usize, CapsuleFailure> {
        self.clear_with(|| Ok(()))
    }

    pub fn clear_with<DeleteKey>(
        &mut self,
        delete_key: DeleteKey,
    ) -> Result<usize, CapsuleFailure>
    where
        DeleteKey: FnOnce() -> Result<(), CapsuleFailure>,
    {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| CapsuleFailure::unavailable())?;
        let deleted = transaction
            .execute("delete from context_capsules", [])
            .map_err(|_| CapsuleFailure::unavailable())?;
        // Key-first deletion intentionally favors confidentiality over atomic
        // recoverability. If SQLite commit later fails, Unavailable means the
        // clear outcome is uncertain and any surviving rows remain unreadable.
        delete_key()?;
        transaction
            .commit()
            .map_err(|_| CapsuleFailure::unavailable())?;
        if deleted > 0 {
            checkpoint_deleted_content(&self.connection);
        }
        Ok(deleted)
    }

    #[cfg(test)]
    pub fn purge_expired(&mut self, now_ms: u64) -> Result<usize, CapsuleFailure> {
        self.purge_expired_with(now_ms, || Ok(()))
    }

    pub fn purge_expired_with<OnEmpty>(
        &mut self,
        now_ms: u64,
        on_empty_after_purge: OnEmpty,
    ) -> Result<usize, CapsuleFailure>
    where
        OnEmpty: FnOnce() -> Result<(), CapsuleFailure>,
    {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| CapsuleFailure::unavailable())?;
        let deleted = transaction
            .execute(
                "delete from context_capsules where expires_at_ms <= ?1",
                params![to_sql_integer(now_ms)?],
            )
            .map_err(|_| CapsuleFailure::unavailable())?;
        let remaining = transaction
            .query_row("select count(*) from context_capsules", [], |row| {
                row.get::<_, i64>(0)
            })
            .map_err(|_| CapsuleFailure::unavailable())?;
        if deleted > 0 && remaining == 0 {
            on_empty_after_purge()?;
        }
        transaction
            .commit()
            .map_err(|_| CapsuleFailure::unavailable())?;
        if deleted > 0 {
            checkpoint_deleted_content(&self.connection);
        }
        Ok(deleted)
    }
}

fn read_apple_consent_authority(
    connection: &Connection,
) -> Result<(u64, bool), CapsuleFailure> {
    let read_value = |key: &str| {
        connection
            .query_row(
                "select schema_value from control_plane_schema where schema_key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|_| CapsuleFailure::unavailable())
    };
    let epoch = read_value(APPLE_CONSENT_EPOCH_KEY)?;
    let enabled = read_value(APPLE_CONSENT_ENABLED_KEY)?;
    match (epoch, enabled) {
        (None, None) => Ok((0, false)),
        (Some(epoch), Some(enabled)) => {
            let epoch = epoch.parse::<u64>().map_err(|_| CapsuleFailure::corrupt())?;
            if epoch == u64::MAX {
                return Err(CapsuleFailure::corrupt());
            }
            let enabled = match enabled.as_str() {
                "true" => true,
                "false" => false,
                _ => return Err(CapsuleFailure::corrupt()),
            };
            Ok((epoch, enabled))
        }
        _ => Err(CapsuleFailure::corrupt()),
    }
}

fn checkpoint_deleted_content(connection: &Connection) {
    // Decrypted continuity never reaches SQLite. secure_delete plus a best-effort
    // truncate checkpoint reduces retention of obsolete encrypted generations;
    // checkpoint contention cannot roll back an already committed deletion.
    let _ = connection.execute_batch("pragma wal_checkpoint(truncate);");
}

fn header_from_metadata(
    metadata: &EnvelopeMetadataV1,
) -> Result<DurableContextCapsuleHeaderV1, CapsuleFailure> {
    let header = DurableContextCapsuleHeaderV1 {
        persistence_version: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
        capsule_version: metadata.capsule_version,
        capsule_id: metadata.capsule_id.clone(),
        captured_at_ms: metadata.captured_at_ms,
        expires_at_ms: metadata.expires_at_ms,
    };
    header.validate()?;
    Ok(header)
}

fn to_sql_integer(value: u64) -> Result<i64, CapsuleFailure> {
    i64::try_from(value).map_err(|_| CapsuleFailure::corrupt())
}

fn from_sql_integer(value: i64) -> Result<u64, CapsuleFailure> {
    u64::try_from(value).map_err(|_| CapsuleFailure::corrupt())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::context_capsules::crypto::{
        compute_permission_fingerprint, seal_payload, PermissionFact, MASTER_KEY_BYTES,
    };
    use crate::control_plane::repository::{
        initialize_control_plane_schema, CURRENT_CONTROL_PLANE_SCHEMA_VERSION,
    };
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn sealed(id: &str, captured: u64, updated: u64, expires: u64) -> SealedPayloadV1 {
        sealed_with_created(id, captured, updated, updated, expires)
    }

    fn sealed_with_created(
        id: &str,
        captured: u64,
        created: u64,
        updated: u64,
        expires: u64,
    ) -> SealedPayloadV1 {
        let master = [4_u8; MASTER_KEY_BYTES];
        let fingerprint = compute_permission_fingerprint(
            &master,
            &[PermissionFact::new("apple-bridge", "enabled", "false")],
        )
        .unwrap();
        seal_payload(
            &master,
            [captured as u8; NONCE_BYTES],
            EnvelopeMetadataV1 {
                envelope_version: 1,
                capsule_version: 1,
                capsule_id: id.to_string(),
                captured_at_ms: captured,
                expires_at_ms: expires,
                permission_fingerprint: fingerprint,
                created_at_ms: created,
                updated_at_ms: updated,
            },
            format!("encrypted:{id}").as_bytes(),
        )
        .unwrap()
    }

    #[test]
    fn migrates_v2_transactionally_and_refuses_future_versions() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(
            "create table control_plane_schema (
               schema_key text primary key not null,
               schema_value text not null
             );
             insert into control_plane_schema values ('version', '2');",
        ).unwrap();
        initialize_control_plane_schema(&mut connection).unwrap();
        let version: String = connection.query_row(
            "select schema_value from control_plane_schema where schema_key = 'version'",
            [],
            |row| row.get(0),
        ).unwrap();
        assert_eq!(version, CURRENT_CONTROL_PLANE_SCHEMA_VERSION.to_string());
        let table_count: i64 = connection.query_row(
            "select count(*) from sqlite_master where type = 'table' and name = 'context_capsules'",
            [],
            |row| row.get(0),
        ).unwrap();
        assert_eq!(table_count, 1);
        let runtime_table_count: i64 = connection.query_row(
            "select count(*) from sqlite_master where type = 'table' and name = 'runtime_events'",
            [],
            |row| row.get(0),
        ).unwrap();
        assert_eq!(runtime_table_count, 1, "v2 repair must also restore base tables");

        let mut future = Connection::open_in_memory().unwrap();
        future.execute_batch(
            "create table control_plane_schema (
               schema_key text primary key not null,
               schema_value text not null
             );
             insert into control_plane_schema values ('version', '99');",
        ).unwrap();
        assert!(initialize_control_plane_schema(&mut future).is_err());
        let version: String = future.query_row(
            "select schema_value from control_plane_schema where schema_key = 'version'",
            [],
            |row| row.get(0),
        ).unwrap();
        assert_eq!(version, "99");
    }

    #[test]
    fn refuses_unversioned_existing_tables_and_incomplete_v3_schemas() {
        let mut unversioned = Connection::open_in_memory().unwrap();
        unversioned
            .execute_batch("create table runtime_events (event_id text);")
            .unwrap();
        assert!(initialize_control_plane_schema(&mut unversioned).is_err());
        let marker_count: i64 = unversioned
            .query_row(
                "select count(*) from control_plane_schema where schema_key = 'version'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(marker_count, 0);

        let mut malformed_v2 = Connection::open_in_memory().unwrap();
        malformed_v2
            .execute_batch(
                "create table control_plane_schema (
                   schema_key text primary key not null,
                   schema_value text not null
                 );
                 insert into control_plane_schema values ('version', '2');
                 create table runtime_events (event_id text);",
            )
            .unwrap();
        assert!(initialize_control_plane_schema(&mut malformed_v2).is_err());
        let version: String = malformed_v2
            .query_row(
                "select schema_value from control_plane_schema where schema_key = 'version'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(version, "2");

        let mut incomplete = Connection::open_in_memory().unwrap();
        incomplete
            .execute_batch(
                "create table control_plane_schema (
                   schema_key text primary key not null,
                   schema_value text not null
                 );
                 insert into control_plane_schema values ('version', '3');
                 create table context_capsules (capsule_id text primary key not null);",
            )
            .unwrap();
        assert!(initialize_control_plane_schema(&mut incomplete).is_err());
    }

    #[test]
    fn retention_expiry_delete_and_clear_are_bounded() {
        let mut repository = ContextCapsuleRepository::open_in_memory().unwrap();
        for index in 0..9_u64 {
            repository.save(
                &sealed(&format!("capsule:{index}"), index + 1, index + 1, 1_000),
                0,
            ).unwrap();
        }
        let headers = repository.list_headers(0).unwrap();
        assert_eq!(headers.len(), MAX_DURABLE_CAPSULES);
        assert!(!headers.iter().any(|header| header.capsule_id == "capsule:0"));
        assert!(repository.delete("capsule:1").unwrap());
        assert!(!repository.delete("capsule:missing").unwrap());
        assert_eq!(repository.clear().unwrap(), 7);
        assert!(repository.list_headers(0).unwrap().is_empty());

        repository.save(&sealed("capsule:expired", 1, 1, 10), 0).unwrap();
        assert_eq!(repository.purge_expired(10).unwrap(), 1);
        assert!(repository.list_headers(10).unwrap().is_empty());
        assert_eq!(
            repository.save(&sealed("capsule:already-expired", 1, 1, 10), 10),
            Err(CapsuleFailure::expired()),
        );
    }

    #[test]
    fn apple_consent_authority_survives_reopen_and_capsule_clear() {
        let path = temp_database_path("apple-consent-authority");
        remove_database(&path);
        let mut repository = ContextCapsuleRepository::open(path.clone()).unwrap();
        assert_eq!(repository.load_apple_consent_authority().unwrap(), (0, false));
        repository
            .store_apple_consent_authority((0, false), (0, true))
            .unwrap();
        repository
            .save(&sealed("capsule:authority", 1, 1, 1_000), 0)
            .unwrap();
        assert_eq!(repository.clear().unwrap(), 1);
        drop(repository);

        let mut reopened = ContextCapsuleRepository::open(path.clone()).unwrap();
        assert_eq!(reopened.load_apple_consent_authority().unwrap(), (0, true));
        reopened
            .store_apple_consent_authority((0, true), (1, false))
            .unwrap();
        reopened
            .store_apple_consent_authority((0, true), (1, false))
            .expect("a committed revocation retry must be idempotent");
        drop(reopened);

        let reopened = ContextCapsuleRepository::open(path.clone()).unwrap();
        assert_eq!(reopened.load_apple_consent_authority().unwrap(), (1, false));
        drop(reopened);
        remove_database(&path);
    }

    #[test]
    fn apple_consent_authority_rejects_the_reserved_maximum_epoch() {
        let mut repository = ContextCapsuleRepository::open_in_memory().unwrap();
        assert_eq!(
            repository.store_apple_consent_authority(
                (u64::MAX - 1, true),
                (u64::MAX, false),
            ),
            Err(CapsuleFailure::source_access_changed()),
        );

        repository
            .connection
            .execute(
                "insert into control_plane_schema (schema_key, schema_value)
                 values (?1, ?2)
                 on conflict(schema_key) do update set schema_value = excluded.schema_value",
                params![APPLE_CONSENT_EPOCH_KEY, u64::MAX.to_string()],
            )
            .unwrap();
        repository
            .connection
            .execute(
                "insert into control_plane_schema (schema_key, schema_value)
                 values (?1, 'false')
                 on conflict(schema_key) do update set schema_value = excluded.schema_value",
                params![APPLE_CONSENT_ENABLED_KEY],
            )
            .unwrap();
        assert_eq!(
            repository.load_apple_consent_authority(),
            Err(CapsuleFailure::corrupt()),
        );
    }

    #[test]
    fn upsert_requires_and_preserves_the_original_authenticated_creation_time() {
        let mut repository = ContextCapsuleRepository::open_in_memory().unwrap();
        repository
            .save(&sealed("capsule:stable-created", 1, 10, 1_000), 0)
            .unwrap();
        assert_eq!(
            repository.created_at_ms("capsule:stable-created").unwrap(),
            Some(10),
        );

        let replacement = sealed_with_created("capsule:stable-created", 2, 10, 20, 1_000);
        repository.save(&replacement, 0).unwrap();
        assert_eq!(
            repository.created_at_ms("capsule:stable-created").unwrap(),
            Some(10),
        );

        let inconsistent = sealed("capsule:stable-created", 3, 30, 1_000);
        assert_eq!(repository.save(&inconsistent, 0), Err(CapsuleFailure::corrupt()));
    }

    #[test]
    fn list_rejects_structurally_invalid_unauthenticated_headers() {
        let mut repository = ContextCapsuleRepository::open_in_memory().unwrap();
        repository.save(&sealed("capsule:header", 1, 1, 1_000), 0).unwrap();
        repository
            .connection
            .execute(
                "update context_capsules set captured_at_ms = 2000 where capsule_id = 'capsule:header'",
                [],
            )
            .unwrap();
        assert_eq!(repository.list_headers(0), Err(CapsuleFailure::corrupt()));
    }

    #[test]
    fn load_rejects_oversized_ciphertext_before_materializing_the_blob() {
        let mut repository = ContextCapsuleRepository::open_in_memory().unwrap();
        repository.save(&sealed("capsule:oversized", 1, 1, 1_000), 0).unwrap();
        repository
            .connection
            .execute(
                "update context_capsules set ciphertext = zeroblob(?1)
                 where capsule_id = 'capsule:oversized'",
                params![(MAX_CIPHERTEXT_BYTES + 1) as i64],
            )
            .unwrap();
        assert_eq!(
            repository.load("capsule:oversized"),
            Err(CapsuleFailure::corrupt()),
        );
    }

    #[test]
    fn immediate_transactions_serialize_save_and_clear_across_connections() {
        let path = temp_database_path("save-clear-serialization");
        remove_database(&path);
        let mut saving_repository = ContextCapsuleRepository::open(path.clone()).unwrap();
        let mut clearing_repository = ContextCapsuleRepository::open(path.clone()).unwrap();
        let value = sealed("capsule:serialized", 1, 1, 1_000);
        let (save_entered_tx, save_entered_rx) = mpsc::channel();
        let (release_save_tx, release_save_rx) = mpsc::channel();
        let save_thread = thread::spawn(move || {
            saving_repository.save_with("capsule:serialized", 0, |_| {
                save_entered_tx.send(()).unwrap();
                release_save_rx.recv().unwrap();
                Ok(value)
            })
        });
        save_entered_rx.recv().unwrap();

        let (clear_done_tx, clear_done_rx) = mpsc::channel();
        let clear_thread = thread::spawn(move || {
            let result = clearing_repository.clear_with(|| Ok(()));
            clear_done_tx.send(result).unwrap();
        });
        assert!(
            clear_done_rx.recv_timeout(Duration::from_millis(100)).is_err(),
            "clear must wait while save owns the cross-process write transaction",
        );
        release_save_tx.send(()).unwrap();
        assert!(save_thread.join().unwrap().is_ok());
        assert_eq!(clear_done_rx.recv_timeout(Duration::from_secs(2)).unwrap(), Ok(1));
        clear_thread.join().unwrap();

        let mut verifier = ContextCapsuleRepository::open(path.clone()).unwrap();
        assert!(verifier.list_headers(0).unwrap().is_empty());
        drop(verifier);
        remove_database(&path);
    }

    #[test]
    fn sqlite_and_wal_never_contain_capsule_plaintext() {
        let path = temp_database_path("plaintext");
        remove_database(&path);
        let master = [8_u8; MASTER_KEY_BYTES];
        let private_plaintext = b"PRIVATE_GOAL_9041 PRIVATE_PATH_7712 PRIVATE_NEXT_1168";
        let sentinels: [&[u8]; 4] = [
            b"PRIVATE_GOAL_9041",
            b"PRIVATE_PATH_7712",
            b"PRIVATE_NEXT_1168",
            b"private-source-id",
        ];
        let fingerprint = compute_permission_fingerprint(
            &master,
            &[PermissionFact::new("context-source", "private-source-id", "content")],
        ).unwrap();
        let sealed = seal_payload(
            &master,
            [2_u8; NONCE_BYTES],
            EnvelopeMetadataV1 {
                envelope_version: 1,
                capsule_version: 1,
                capsule_id: "capsule:privacy".into(),
                captured_at_ms: 1,
                expires_at_ms: 1_000,
                permission_fingerprint: fingerprint,
                created_at_ms: 1,
                updated_at_ms: 1,
            },
            private_plaintext,
        ).unwrap();
        let mut repository = ContextCapsuleRepository::open(path.clone()).unwrap();
        repository
            .connection
            .execute_batch("pragma wal_autocheckpoint = 0;")
            .unwrap();
        repository.save(&sealed, 0).unwrap();
        for candidate in database_files(&path) {
            if !candidate.exists() { continue; }
            let bytes = fs::read(candidate).unwrap();
            for sentinel in sentinels {
                assert!(
                    !bytes.windows(sentinel.len()).any(|window| window == sentinel),
                    "{} contained a private plaintext sentinel",
                    path.display(),
                );
            }
        }
        drop(repository);
        remove_database(&path);
    }

    fn temp_database_path(label: &str) -> PathBuf {
        let unique = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        std::env::temp_dir().join(format!(
            "adaptive-surface-context-capsules-{label}-{}-{unique}.sqlite3",
            std::process::id(),
        ))
    }

    fn database_files(path: &std::path::Path) -> Vec<PathBuf> {
        vec![
            path.to_path_buf(),
            PathBuf::from(format!("{}-wal", path.display())),
            PathBuf::from(format!("{}-shm", path.display())),
        ]
    }

    fn remove_database(path: &std::path::Path) {
        for candidate in database_files(path) {
            let _ = fs::remove_file(candidate);
        }
    }
}
