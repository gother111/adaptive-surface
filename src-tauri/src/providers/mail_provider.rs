use crate::apple::applescript::{
    clean_field, optional_field, quote_applescript, run_optional_applescript_fallback_only_if_running,
    FIELD_SEPARATOR,
};
use crate::apple::models::{
    AccountRoleCoverageStatusV1, AccountRoleScanCoverageV1, AppleMailMessage,
    AppleMailMessageDetail, MailBodyFetchItemV1, MailBodyFetchRequestV1,
    MailBodyFetchResponseV1, MailBodyStatus, MailIdentityStatusV1, MailQuery,
    MailScanCoverageV1, MailScanCursorV1, MailScanMessageV1, MailScanPageV1,
    MailScanRequestV1, MailScanSchemaCapabilitiesV1, MailSourceSnapshotV1, MailboxRole,
    MailboxScanCoverageV1,
};
use crate::providers::provider_status::{ProviderError, ProviderErrorKind, ProviderStatus};
use mail_parser::MessageParser;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;

const PROVIDER_NAME: &str = "EnvelopeIndexProvider";
const FNV1A_64_OFFSET_BASIS: u64 = 0xcbf29ce484222325;
const FNV1A_64_PRIME: u64 = 0x100000001b3;
const MAX_EMLX_RAW_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Clone, Copy, Debug)]
struct MailIndexCapabilities {
    conversation_identity_available: bool,
    exact_duplicate_identity_available: bool,
    mailbox_source_fallback_available: bool,
}

impl From<MailIndexCapabilities> for MailScanSchemaCapabilitiesV1 {
    fn from(value: MailIndexCapabilities) -> Self {
        Self {
            conversation_identity_available: value.conversation_identity_available,
            exact_duplicate_identity_available: value.exact_duplicate_identity_available,
            mailbox_source_fallback_available: value.mailbox_source_fallback_available,
        }
    }
}

#[derive(Clone, Debug)]
struct AccountIdentity {
    id: String,
    status: MailIdentityStatusV1,
}

pub fn status() -> ProviderStatus {
    let diagnostics = mail_metadata_diagnostics();
    if diagnostics.envelope_index_found && diagnostics.envelope_index_readable {
        ProviderStatus::available(PROVIDER_NAME)
    } else {
        ProviderStatus::unavailable(
            PROVIDER_NAME,
            diagnostics.error_kind(),
            diagnostics.summary(),
        )
    }
}

pub fn list(query: MailQuery) -> Result<Vec<AppleMailMessage>, ProviderError> {
    let limit = query.limit.unwrap_or(25).clamp(1, 100);
    let _unread_first = query.unread_first.unwrap_or(true);
    match load_mail_messages_from_envelope_index(limit) {
        Ok(messages) => Ok(messages),
        Err(envelope_error) => {
            let fallback = run_optional_applescript_fallback_only_if_running("Mail", &mail_script(limit));
            match fallback {
                Ok(output) => parse_mail_rows(run_osascript_records_from_output(&output)?, limit),
                Err(script_error) => Err(ProviderError::new(
                    "MailProviderChain",
                    if is_full_disk_access_error(&envelope_error) {
                        ProviderErrorKind::Permission
                    } else {
                        ProviderErrorKind::Unavailable
                    },
                    format!("{envelope_error}; AppleScript fallback also unavailable: {script_error}"),
                )),
            }
        }
    }
}

pub fn scan_page(request: MailScanRequestV1) -> Result<MailScanPageV1, ProviderError> {
    let diagnostics = mail_metadata_diagnostics();
    let index_path = diagnostics.envelope_index_path.clone().ok_or_else(|| {
        ProviderError::new(PROVIDER_NAME, diagnostics.error_kind(), diagnostics.summary())
    })?;
    if !diagnostics.envelope_index_readable {
        return Err(ProviderError::new(
            PROVIDER_NAME,
            diagnostics.error_kind(),
            diagnostics.summary(),
        ));
    }
    let mail_root = diagnostics
        .home_path
        .as_ref()
        .map(|home| PathBuf::from(home).join("Library/Mail"));
    scan_page_from_index(Path::new(&index_path), mail_root.as_deref(), request)
        .map_err(|message| ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Adapter, message))
}

pub fn fetch_bodies(
    request: MailBodyFetchRequestV1,
) -> Result<MailBodyFetchResponseV1, ProviderError> {
    if request.message_ids.is_empty() || request.message_ids.len() > 24 {
        return Err(ProviderError::new(
            PROVIDER_NAME,
            ProviderErrorKind::Adapter,
            "mail_body_fetch_invalid_request: Provide 1 to 24 Mail message ids.",
        ));
    }

    let diagnostics = mail_metadata_diagnostics();
    if !diagnostics.envelope_index_readable {
        return Err(ProviderError::new(
            PROVIDER_NAME,
            diagnostics.error_kind(),
            diagnostics.summary(),
        ));
    }
    let home = diagnostics.home_path.as_ref().ok_or_else(|| {
        ProviderError::new(
            PROVIDER_NAME,
            ProviderErrorKind::Unavailable,
            "mail_home_unavailable: The local Mail storage root could not be resolved.",
        )
    })?;

    let mut seen = HashSet::new();
    let mut file_ids = HashSet::new();
    let mut ordered = Vec::with_capacity(request.message_ids.len());
    for id in request.message_ids {
        if !seen.insert(id.clone()) {
            return Err(ProviderError::new(
                PROVIDER_NAME,
                ProviderErrorKind::Adapter,
                "mail_body_fetch_invalid_request: Duplicate Mail message id.",
            ));
        }
        let row_id = id
            .strip_prefix("mail-sqlite-row-")
            .and_then(|value| value.parse::<i64>().ok())
            .filter(|value| *value > 0)
            .ok_or_else(|| {
                ProviderError::new(
                    PROVIDER_NAME,
                    ProviderErrorKind::Adapter,
                    "mail_body_fetch_invalid_request: Mail message id is not a scan row id.",
                )
            })?;
        let file_id = row_id.to_string();
        file_ids.insert(file_id.clone());
        ordered.push((id, file_id));
    }

    let mail_root = PathBuf::from(home).join("Library/Mail");
    let bodies = load_emlx_bodies(&mail_root, &file_ids);
    let items = ordered
        .into_iter()
        .map(|(id, file_id)| match bodies.get(&file_id) {
            Some(Ok(body)) => MailBodyFetchItemV1 {
                id,
                body: Some(body.clone()),
                body_status: MailBodyStatus::Available,
                body_error_code: None,
            },
            Some(Err(code)) => MailBodyFetchItemV1 {
                id,
                body: None,
                body_status: MailBodyStatus::Unavailable,
                body_error_code: Some(code.clone()),
            },
            None => MailBodyFetchItemV1 {
                id,
                body: None,
                body_status: MailBodyStatus::Unavailable,
                body_error_code: Some("emlx_not_found".to_string()),
            },
        })
        .collect();

    Ok(MailBodyFetchResponseV1 {
        schema: "seemless.mail_bodies.v1",
        items,
        raw_mail_content_persisted: false,
        writes_to_mailbox: false,
    })
}

fn scan_page_from_index(
    index_path: &Path,
    mail_root: Option<&Path>,
    request: MailScanRequestV1,
) -> Result<MailScanPageV1, String> {
    let source_snapshot = load_mail_source_snapshot(index_path)?;
    let capabilities = probe_mail_index_schema(index_path)?;
    let subject_sender_keyword = normalize_subject_sender_keyword(request.subject_sender_keyword.clone())?;
    let applied_since_received_at_seconds = request.since_received_at_seconds;
    let applied_before_received_at_seconds = request.before_received_at_seconds;
    validate_received_at_window(
        applied_since_received_at_seconds,
        applied_before_received_at_seconds,
    )?;
    let requested_roles = normalize_requested_roles(request.mailbox_roles);
    let roles_sql = requested_roles
        .iter()
        .map(|role| format!("'{}'", role.as_str()))
        .collect::<Vec<_>>()
        .join(",");
    let (since_clause, since_scope) = match request.since_received_at_seconds {
        Some(seconds) => (
            format!(" and coalesce(m.date_received,0)>={seconds}"),
            format!("since:{seconds}"),
        ),
        None => (String::new(), "since:none".to_string()),
    };
    let (before_clause, before_scope) = match request.before_received_at_seconds {
        Some(seconds) => (
            format!(" and coalesce(m.date_received,0)<{seconds}"),
            format!("before:{seconds}"),
        ),
        None => (String::new(), "before:none".to_string()),
    };
    let role_expression = mailbox_role_sql("mb.url");
    let subject_sender_clause = subject_sender_keyword
        .as_deref()
        .map(subject_sender_search_clause)
        .unwrap_or_default();
    let scope_where = format!(
        "m.deleted=0 and ({role_expression}) in ({roles_sql}){since_clause}{before_clause}{subject_sender_clause}"
    );
    let capability_scope = format!(
        "conversation:{}|global:{}|source:{}",
        capabilities.conversation_identity_available,
        capabilities.exact_duplicate_identity_available,
        capabilities.mailbox_source_fallback_available,
    );
    let scope_fingerprint = namespaced_id("scope", "mail-scan-scope-v2", &[
        &roles_sql,
        &since_scope,
        &before_scope,
        subject_sender_keyword.as_deref().unwrap_or(""),
        &capability_scope,
    ]);
    let (upper_received_at_seconds, upper_row_id) = match request.cursor.as_ref() {
        Some(cursor) => validate_scan_cursor(cursor, &scope_fingerprint)?,
        None => query_snapshot_bounds(
            index_path,
            &format!(
                "select coalesce(max(m.date_received),0), coalesce(max(m.ROWID),0) from messages m \
                 left join subjects s on s.ROWID=m.subject \
                 left join addresses a on a.ROWID=m.sender \
                 left join mailboxes mb on mb.ROWID=m.mailbox \
                 where {scope_where};"
            ),
        )?,
    };
    let page_size = request.page_size.unwrap_or(50).clamp(1, 100);
    let keyset_clause = match request.cursor.as_ref() {
        Some(cursor) => format!(
            " and (coalesce(m.date_received,0)<{} or (coalesce(m.date_received,0)={} and m.ROWID<{}))",
            cursor.last_received_at_seconds.expect("validated scan cursor"),
            cursor.last_received_at_seconds.expect("validated scan cursor"),
            cursor.last_row_id.expect("validated scan cursor"),
        ),
        None => String::new(),
    };
    let mailbox_source_expression = if capabilities.mailbox_source_fallback_available {
        "coalesce(mb.source,'')"
    } else {
        "''"
    };
    let conversation_expression = if capabilities.conversation_identity_available {
        "coalesce(m.conversation_id,0)"
    } else {
        "0"
    };
    let exact_duplicate_expression = if capabilities.exact_duplicate_identity_available {
        "coalesce(m.global_message_id,0)"
    } else {
        "0"
    };
    let query = format!(
        "select m.ROWID, coalesce(m.message_id,''), coalesce(s.subject,''), coalesce(a.address,''), \
         coalesce(m.date_received,0), datetime(m.date_received, 'unixepoch'), coalesce(m.read,0), \
         coalesce(mb.url,''), ({role_expression}), coalesce(sm.summary,''), coalesce(mb.ROWID,0), \
         {mailbox_source_expression}, {conversation_expression}, {exact_duplicate_expression} \
         from messages m \
         left join subjects s on s.ROWID=m.subject \
         left join addresses a on a.ROWID=m.sender \
         left join mailboxes mb on mb.ROWID=m.mailbox \
         left join summaries sm on sm.ROWID=m.summary \
         where {scope_where} and coalesce(m.date_received,0)<={upper_received_at_seconds} and m.ROWID<={upper_row_id}{keyset_clause} \
         order by coalesce(m.date_received,0) desc, m.ROWID desc limit {};",
        page_size + 1,
    );
    let mut rows = run_sqlite_rows(index_path, &query)?;
    let has_more = rows.len() > page_size;
    rows.truncate(page_size);

    let include_bodies = request.include_bodies.unwrap_or(false);
    let body_ids = rows
        .iter()
        .filter_map(|row| row.first().map(String::as_str))
        .filter(|id| !id.is_empty())
        .map(str::to_string)
        .collect::<HashSet<_>>();
    let bodies = if include_bodies {
        mail_root
            .map(|root| load_emlx_bodies(root, &body_ids))
            .unwrap_or_default()
    } else {
        HashMap::new()
    };

    let mut messages = Vec::with_capacity(rows.len());
    for row in rows {
        let row_id = parse_i64(row.first(), "message row id")?;
        // Apple Mail stores local message bodies as `<messages.ROWID>.emlx`.
        // `messages.message_id` is a different identifier and does not map to
        // the on-disk filename on current macOS Mail stores.
        let file_id = row_id.to_string();
        let mailbox_url = row.get(7).cloned().unwrap_or_default();
        let mailbox_role = parse_mailbox_role(row.get(8).map(String::as_str).unwrap_or("other"));
        let mailbox_row_id = parse_i64(row.get(10), "mailbox row id")?;
        let mailbox_source = parse_optional_i64(row.get(11), "mailbox source")?;
        let conversation_id = parse_i64(row.get(12), "conversation id")?;
        let global_message_id = parse_i64(row.get(13), "global message id")?;
        let account_identity = account_identity(&mailbox_url, mailbox_source, mailbox_row_id);
        let (thread_id, thread_identity_status) = thread_identity(
            row_id,
            conversation_id,
            capabilities.conversation_identity_available,
        );
        let (body, body_status, body_error_code) = if !include_bodies {
            (None, MailBodyStatus::NotRequested, None)
        } else {
            match bodies.get(&file_id) {
                Some(Ok(body)) => (Some(body.clone()), MailBodyStatus::Available, None),
                Some(Err(code)) => (None, MailBodyStatus::Unavailable, Some(code.clone())),
                None => (None, MailBodyStatus::Unavailable, Some("emlx_not_found".to_string())),
            }
        };
        let id = format!("mail-sqlite-row-{row_id}");
        messages.push(MailScanMessageV1 {
            id,
            thread_id,
            thread_identity_status,
            account_id: account_identity.id,
            account_identity_status: account_identity.status,
            mailbox_id: namespaced_id("mailbox", "mail-mailbox-v1", &[&mailbox_url]),
            mailbox_label: mailbox_label(&mailbox_url, mailbox_role),
            mailbox_role,
            exact_duplicate_group_id: exact_duplicate_group_id(
                global_message_id,
                capabilities.exact_duplicate_identity_available,
            ),
            subject: row.get(2).filter(|value| !value.is_empty()).cloned().unwrap_or_else(|| "(No subject)".to_string()),
            sender: row.get(3).cloned().unwrap_or_default(),
            preview: optional_field(row.get(9)),
            received_at: optional_field(row.get(5)),
            received_at_seconds: parse_i64(row.get(4), "received timestamp")?,
            is_read: row.get(6).map(|value| value == "1").unwrap_or(false),
            body,
            body_status,
            body_error_code,
        });
    }

    let coverage_scope_where = format!(
        "{scope_where} and coalesce(m.date_received,0)<={upper_received_at_seconds} and m.ROWID<={upper_row_id}"
    );
    let coverage = load_scan_coverage(
        index_path,
        &coverage_scope_where,
        &role_expression,
        &requested_roles,
        capabilities,
        &messages,
    )?;
    let next_cursor = if has_more {
        messages.last().map(|message| MailScanCursorV1 {
            upper_received_at_seconds,
            upper_row_id: Some(upper_row_id),
            scope_fingerprint: Some(scope_fingerprint.clone()),
            last_received_at_seconds: Some(message.received_at_seconds),
            last_row_id: message.id.strip_prefix("mail-sqlite-row-").and_then(|value| value.parse().ok()),
        })
    } else {
        None
    };
    Ok(MailScanPageV1 {
        schema: "seemless.mail_scan.v1".to_string(),
        scan_id: namespaced_id("scan", "mail-scan-v2", &[
            &scope_fingerprint,
            &upper_received_at_seconds.to_string(),
            &upper_row_id.to_string(),
            &roles_sql,
            &since_scope,
            &before_scope,
            subject_sender_keyword.as_deref().unwrap_or(""),
        ]),
        requested_roles,
        upper_received_at_seconds,
        next_cursor,
        complete: !has_more,
        messages,
        coverage,
        schema_capabilities: capabilities.into(),
        source_snapshot,
        raw_mail_content_persisted: false,
        writes_to_mailbox: false,
        applied_subject_sender_keyword: subject_sender_keyword,
        applied_since_received_at_seconds,
        applied_before_received_at_seconds,
    })
}

fn load_mail_source_snapshot(index_path: &Path) -> Result<MailSourceSnapshotV1, String> {
    let observed_at_seconds = system_time_seconds(std::time::SystemTime::now())
        .ok_or_else(|| "mail_snapshot_clock_invalid: system clock predates the Unix epoch".to_string())?;
    let store_updated_at_seconds = [
        index_path.to_path_buf(),
        adjacent_sqlite_path(index_path, "-wal"),
    ]
    .into_iter()
    .filter_map(|path| fs::metadata(path).ok())
    .filter_map(|metadata| metadata.modified().ok())
    .filter_map(system_time_seconds)
    .max();
    let newest_message_received_at_seconds = query_snapshot_bounds(
        index_path,
        "select coalesce(max(m.date_received),0), coalesce(max(m.ROWID),0) \
         from messages m where m.deleted=0;",
    )?
    .0;

    Ok(MailSourceSnapshotV1 {
        observed_at_seconds,
        store_updated_at_seconds,
        newest_message_received_at_seconds: (newest_message_received_at_seconds > 0)
            .then_some(newest_message_received_at_seconds),
    })
}

fn adjacent_sqlite_path(index_path: &Path, suffix: &str) -> PathBuf {
    let mut value = index_path.as_os_str().to_os_string();
    value.push(suffix);
    PathBuf::from(value)
}

fn system_time_seconds(value: std::time::SystemTime) -> Option<i64> {
    value
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|duration| i64::try_from(duration.as_secs()).ok())
}

pub fn read(id: String) -> Result<AppleMailMessageDetail, ProviderError> {
    if let Some(message_id) = id.strip_prefix("mail-sqlite-") {
        return read_envelope_index_message(message_id, id.clone());
    }

    let output = run_optional_applescript_fallback_only_if_running("Mail", &read_mail_script(&id))
        .map_err(|error| ProviderError::new("MailAppleScriptProvider", ProviderErrorKind::Unavailable, error))?;
    let rows = run_osascript_records_from_output(&output)?;
    let row = rows
        .into_iter()
        .next()
        .ok_or_else(|| ProviderError::new("MailAppleScriptProvider", ProviderErrorKind::Unavailable, format!("No Mail message found for id {id}.")))?;

    Ok(AppleMailMessageDetail {
        id,
        mailbox: row.first().cloned().unwrap_or_else(|| "Inbox".to_string()),
        subject: row.get(1).cloned().unwrap_or_else(|| "(No subject)".to_string()),
        sender: row.get(2).cloned().unwrap_or_default(),
        received_at: optional_field(row.get(3)),
        is_read: row.get(4).map(|value| value == "true").unwrap_or(false),
        body: row.get(5).cloned().unwrap_or_default(),
    })
}

fn load_mail_messages_from_envelope_index(limit: usize) -> Result<Vec<AppleMailMessage>, String> {
    let diagnostics = mail_metadata_diagnostics();
    let index_path = diagnostics.envelope_index_path.clone().ok_or_else(|| diagnostics.summary())?;
    if !diagnostics.envelope_index_readable {
        return Err(diagnostics.summary());
    }
    let query = format!(
        "select m.message_id, coalesce(s.subject,''), coalesce(a.address,''), datetime(m.date_received, 'unixepoch'), m.read, coalesce(mb.url,'') \
         from messages m \
         left join subjects s on s.ROWID=m.subject \
         left join addresses a on a.ROWID=m.sender \
         left join mailboxes mb on mb.ROWID=m.mailbox \
         where m.deleted=0 \
         order by m.date_received desc limit {limit};"
    );
    let output = Command::new("/usr/bin/sqlite3")
        .arg("-readonly")
        .arg("-separator")
        .arg(FIELD_SEPARATOR.to_string())
        .arg(index_path)
        .arg(query)
        .output()
        .map_err(|error| format!("sqlite_query_failed: Failed to launch sqlite3 for Apple Mail Envelope Index: {error}"))?;

    if !output.status.success() {
        return Err(format!("sqlite_query_failed: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }

    let stdout = String::from_utf8(output.stdout)
        .map_err(|error| format!("sqlite_query_failed: Apple Mail Envelope Index returned invalid UTF-8: {error}"))?;

    Ok(stdout
        .lines()
        .filter_map(|line| {
            let row = line.split(FIELD_SEPARATOR).map(clean_field).collect::<Vec<String>>();
            let message_id = row.first()?.trim();
            let subject = row.get(1).cloned().unwrap_or_default();
            let sender = row.get(2).cloned().unwrap_or_default();
            Some(AppleMailMessage {
                id: format!("mail-sqlite-{message_id}"),
                mailbox: row.get(5).cloned().unwrap_or_else(|| "Mail".to_string()),
                subject: if subject.is_empty() { "(No subject)".to_string() } else { subject },
                sender,
                received_at: optional_field(row.get(3)),
                is_read: row.get(4).map(|value| value == "1").unwrap_or(false),
                preview: Some("Metadata loaded from Apple Mail Envelope Index. Mail was not opened.".to_string()),
            })
        })
        .collect())
}

fn read_envelope_index_message(message_id: &str, id: String) -> Result<AppleMailMessageDetail, ProviderError> {
    let numeric_id = message_id
        .parse::<i64>()
        .map_err(|_| ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Adapter, "Apple Mail Envelope Index id is invalid."))?;
    let diagnostics = mail_metadata_diagnostics();
    let index_path = diagnostics.envelope_index_path.clone().ok_or_else(|| {
        ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Unavailable, diagnostics.summary())
    })?;
    let query = format!(
        "select coalesce(s.subject,''), coalesce(a.address,''), datetime(m.date_received, 'unixepoch'), m.read, coalesce(mb.url,'') \
         from messages m \
         left join subjects s on s.ROWID=m.subject \
         left join addresses a on a.ROWID=m.sender \
         left join mailboxes mb on mb.ROWID=m.mailbox \
         where m.message_id={numeric_id} limit 1;"
    );
    let output = Command::new("/usr/bin/sqlite3")
        .arg("-readonly")
        .arg("-separator")
        .arg(FIELD_SEPARATOR.to_string())
        .arg(index_path)
        .arg(query)
        .output()
        .map_err(|error| ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Adapter, format!("Failed to launch sqlite3 for Apple Mail detail: {error}")))?;

    if !output.status.success() {
        return Err(ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Adapter, String::from_utf8_lossy(&output.stderr).trim()));
    }

    let stdout = String::from_utf8(output.stdout)
        .map_err(|error| ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Adapter, format!("Apple Mail detail returned invalid UTF-8: {error}")))?;
    let row = stdout
        .lines()
        .next()
        .map(|line| line.split(FIELD_SEPARATOR).map(clean_field).collect::<Vec<String>>())
        .ok_or_else(|| ProviderError::new(PROVIDER_NAME, ProviderErrorKind::Unavailable, format!("No Apple Mail Envelope Index row found for id {message_id}.")))?;

    let body = find_emlx_body(message_id).unwrap_or_else(|| {
        "Full body was not found in local .emlx files. Metadata is loaded from the local Apple Mail Envelope Index; Mail was not opened.".to_string()
    });

    Ok(AppleMailMessageDetail {
        id,
        mailbox: row.get(4).cloned().unwrap_or_else(|| "Mail".to_string()),
        subject: row.first().cloned().unwrap_or_else(|| "(No subject)".to_string()),
        sender: row.get(1).cloned().unwrap_or_default(),
        received_at: optional_field(row.get(2)),
        is_read: row.get(3).map(|value| value == "1").unwrap_or(false),
        body,
    })
}

fn find_emlx_body(message_id: &str) -> Option<String> {
    let home = std::env::var("HOME").ok()?;
    let mail_dir = PathBuf::from(home).join("Library/Mail");
    find_file_named(&mail_dir, &format!("{message_id}.emlx"), 0)
        .and_then(|path| read_emlx_file_bounded(&path).ok())
        .and_then(|contents| extract_emlx_body(&contents).ok())
}

fn find_file_named(dir: &Path, file_name: &str, depth: usize) -> Option<PathBuf> {
    if depth > 12 {
        return None;
    }
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.file_name().and_then(|value| value.to_str()) == Some(file_name) {
            return Some(path);
        }
        if path.is_dir() {
            if let Some(found) = find_file_named(&path, file_name, depth + 1) {
                return Some(found);
            }
        }
    }
    None
}

fn normalize_requested_roles(roles: Option<Vec<MailboxRole>>) -> Vec<MailboxRole> {
    let mut roles = roles.unwrap_or_else(|| vec![MailboxRole::Inbox, MailboxRole::Junk, MailboxRole::Trash]);
    roles.sort();
    roles.dedup();
    if roles.is_empty() {
        roles.extend([MailboxRole::Inbox, MailboxRole::Junk, MailboxRole::Trash]);
    }
    roles
}

fn normalize_subject_sender_keyword(keyword: Option<String>) -> Result<Option<String>, String> {
    let Some(raw) = keyword else {
        return Ok(None);
    };
    if raw.chars().any(char::is_control) {
        return Err("invalid_search_keyword: control characters are not allowed".to_string());
    }
    let normalized = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        return Err("invalid_search_keyword: explicit search keyword cannot be blank".to_string());
    }
    if normalized.chars().count() > 256 {
        return Err("invalid_search_keyword: maximum length is 256 characters".to_string());
    }
    Ok(Some(normalized))
}

fn validate_received_at_window(
    since_received_at_seconds: Option<i64>,
    before_received_at_seconds: Option<i64>,
) -> Result<(), String> {
    if since_received_at_seconds.is_some_and(|seconds| seconds <= 0) {
        return Err("invalid_mail_scan_window: sinceReceivedAtSeconds must be positive".to_string());
    }
    if before_received_at_seconds.is_some_and(|seconds| seconds <= 0) {
        return Err("invalid_mail_scan_window: beforeReceivedAtSeconds must be positive".to_string());
    }
    if matches!(
        (since_received_at_seconds, before_received_at_seconds),
        (Some(since), Some(before)) if before <= since
    ) {
        return Err(
            "invalid_mail_scan_window: beforeReceivedAtSeconds must be after sinceReceivedAtSeconds"
                .to_string(),
        );
    }
    Ok(())
}

fn validate_scan_cursor(
    cursor: &MailScanCursorV1,
    expected_scope_fingerprint: &str,
) -> Result<(i64, i64), String> {
    let upper_row_id = cursor
        .upper_row_id
        .ok_or_else(|| "invalid_mail_scan_cursor: upperRowId is required".to_string())?;
    let scope_fingerprint = cursor
        .scope_fingerprint
        .as_deref()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "invalid_mail_scan_cursor: scopeFingerprint is required".to_string())?;
    let last_received_at_seconds = cursor
        .last_received_at_seconds
        .ok_or_else(|| "invalid_mail_scan_cursor: lastReceivedAtSeconds is required".to_string())?;
    let last_row_id = cursor
        .last_row_id
        .ok_or_else(|| "invalid_mail_scan_cursor: lastRowId is required".to_string())?;

    if scope_fingerprint != expected_scope_fingerprint {
        return Err("mail_scan_cursor_scope_mismatch: cursor cannot be reused for a different Mail scan scope".to_string());
    }
    if upper_row_id <= 0
        || last_row_id <= 0
        || last_row_id > upper_row_id
        || last_received_at_seconds > cursor.upper_received_at_seconds
    {
        return Err("invalid_mail_scan_cursor: snapshot bounds are inconsistent".to_string());
    }

    Ok((cursor.upper_received_at_seconds, upper_row_id))
}

fn subject_sender_search_clause(keyword: &str) -> String {
    let literal = sqlite_utf8_text_literal(keyword);
    format!(
        " and (instr(lower(coalesce(s.subject,'')), lower({literal})) > 0 or instr(lower(coalesce(a.address,'')), lower({literal})) > 0)"
    )
}

fn sqlite_utf8_text_literal(value: &str) -> String {
    let hex = value
        .as_bytes()
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<String>();
    format!("CAST(X'{hex}' AS TEXT)")
}

fn mailbox_role_sql(column: &str) -> String {
    let inbox = mailbox_terminal_alias_sql(
        column,
        &["inbox", "inbox.mbox", "inkorg", "inkorg.mbox"],
    );
    let junk = mailbox_terminal_alias_sql(
        column,
        &[
            "junk",
            "junk.mbox",
            "spam",
            "spam.mbox",
            "junk%20e-mail",
            "junk%20e-mail.mbox",
            "junk%20email",
            "junk%20email.mbox",
            "junk email",
            "junk email.mbox",
            "skr%c3%a4ppost",
            "skr%c3%a4ppost.mbox",
            "skräppost",
            "skräppost.mbox",
        ],
    );
    let trash = mailbox_terminal_alias_sql(
        column,
        &[
            "trash",
            "trash.mbox",
            "deleted%20messages",
            "deleted%20messages.mbox",
            "deleted messages",
            "deleted messages.mbox",
            "deleted%20items",
            "deleted%20items.mbox",
            "deleted items",
            "deleted items.mbox",
            "bin",
            "bin.mbox",
            "papperskorg",
            "papperskorg.mbox",
        ],
    );
    let archive = mailbox_terminal_alias_sql(
        column,
        &[
            "archive",
            "archive.mbox",
            "all%20mail",
            "all%20mail.mbox",
            "all mail",
            "all mail.mbox",
            "arkiv",
            "arkiv.mbox",
        ],
    );
    let sent = mailbox_terminal_alias_sql(
        column,
        &[
            "sent",
            "sent.mbox",
            "sent%20messages",
            "sent%20messages.mbox",
            "sent messages",
            "sent messages.mbox",
            "skickat",
            "skickat.mbox",
        ],
    );
    format!(
        "case \
         when {junk} then 'junk' \
         when {trash} then 'trash' \
         when {inbox} then 'inbox' \
         when {archive} then 'archive' \
         when {sent} then 'sent' \
         else 'other' end"
    )
}

fn mailbox_terminal_alias_sql(column: &str, aliases: &[&str]) -> String {
    let normalized = format!("lower(rtrim(coalesce({column},''), '/'))");
    aliases
        .iter()
        .map(|alias| {
            let terminal = format!("/{alias}");
            format!(
                "({normalized}='{}' or substr({normalized},-{})='{}')",
                alias,
                terminal.chars().count(),
                terminal,
            )
        })
        .collect::<Vec<_>>()
        .join(" or ")
}

fn parse_mailbox_role(value: &str) -> MailboxRole {
    match value {
        "inbox" => MailboxRole::Inbox,
        "junk" => MailboxRole::Junk,
        "trash" => MailboxRole::Trash,
        "archive" => MailboxRole::Archive,
        "sent" => MailboxRole::Sent,
        _ => MailboxRole::Other,
    }
}

fn mailbox_label(url: &str, role: MailboxRole) -> String {
    let mailbox_path = url
        .trim()
        .split_once("://")
        .and_then(|(_, remainder)| remainder.split_once('/').map(|(_, path)| path))
        .unwrap_or("");
    let candidate = mailbox_path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("")
        .trim_end_matches(".mbox")
        .replace("%20", " ");
    if candidate.is_empty() {
        let mut label = role.as_str().to_string();
        if let Some(first) = label.get_mut(0..1) {
            first.make_ascii_uppercase();
        }
        label
    } else {
        candidate
    }
}

fn query_snapshot_bounds(index_path: &Path, query: &str) -> Result<(i64, i64), String> {
    let rows = run_sqlite_rows(index_path, query)?;
    let row = rows.first();
    Ok((
        parse_i64(
            row.and_then(|values| values.first()),
            "snapshot upper received timestamp",
        )?,
        parse_i64(
            row.and_then(|values| values.get(1)),
            "snapshot upper row id",
        )?,
    ))
}

fn parse_i64(value: Option<&String>, label: &str) -> Result<i64, String> {
    value
        .map(String::as_str)
        .unwrap_or("0")
        .parse::<i64>()
        .map_err(|_| format!("sqlite_query_failed: {label} was not an integer"))
}

fn parse_optional_i64(value: Option<&String>, label: &str) -> Result<Option<i64>, String> {
    let value = value.map(String::as_str).unwrap_or("").trim();
    if value.is_empty() {
        return Ok(None);
    }
    value
        .parse::<i64>()
        .map(Some)
        .map_err(|_| format!("sqlite_query_failed: {label} was not an integer"))
}

fn probe_mail_index_schema(index_path: &Path) -> Result<MailIndexCapabilities, String> {
    let messages = table_columns(index_path, "messages")?;
    let mailboxes = table_columns(index_path, "mailboxes")?;
    let subjects = table_columns(index_path, "subjects")?;
    let addresses = table_columns(index_path, "addresses")?;
    let summaries = table_columns(index_path, "summaries")?;

    require_columns(
        "messages",
        &messages,
        &[
            "rowid",
            "message_id",
            "subject",
            "sender",
            "date_received",
            "read",
            "mailbox",
            "deleted",
            "summary",
        ],
    )?;
    require_columns("mailboxes", &mailboxes, &["rowid", "url"])?;
    require_columns("subjects", &subjects, &["rowid", "subject"])?;
    require_columns("addresses", &addresses, &["rowid", "address"])?;
    require_columns("summaries", &summaries, &["rowid", "summary"])?;

    Ok(MailIndexCapabilities {
        conversation_identity_available: messages.contains("conversation_id"),
        exact_duplicate_identity_available: messages.contains("global_message_id"),
        mailbox_source_fallback_available: mailboxes.contains("source"),
    })
}

fn table_columns(index_path: &Path, table: &str) -> Result<HashSet<String>, String> {
    let rows = run_sqlite_rows(index_path, &format!("pragma table_info('{table}');"))?;
    if rows.is_empty() {
        return Err(format!(
            "mail_schema_unsupported: required table {table} is missing"
        ));
    }
    Ok(rows
        .into_iter()
        .filter_map(|row| row.get(1).map(|column| column.to_ascii_lowercase()))
        .collect())
}

fn require_columns(
    table: &str,
    available: &HashSet<String>,
    required: &[&str],
) -> Result<(), String> {
    let missing = required
        .iter()
        .filter(|column| !available.contains(**column))
        .copied()
        .collect::<Vec<_>>();
    if missing.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "mail_schema_unsupported: required columns missing from {table}: {}",
            missing.join(",")
        ))
    }
}

fn account_identity(
    mailbox_url: &str,
    mailbox_source: Option<i64>,
    mailbox_row_id: i64,
) -> AccountIdentity {
    if let Some(locator) = account_locator(mailbox_url) {
        return AccountIdentity {
            id: namespaced_id("account", "mail-account-v1", &[&locator]),
            status: MailIdentityStatusV1::Stable,
        };
    }
    if let Some(source) = mailbox_source {
        return AccountIdentity {
            id: namespaced_id(
                "account",
                "mail-account-source-fallback-v1",
                &[&source.to_string()],
            ),
            status: MailIdentityStatusV1::Degraded,
        };
    }
    AccountIdentity {
        id: namespaced_id(
            "account",
            "mail-account-mailbox-fallback-v1",
            &[&mailbox_row_id.to_string()],
        ),
        status: MailIdentityStatusV1::Degraded,
    }
}

fn account_locator(mailbox_url: &str) -> Option<String> {
    let (scheme, remainder) = mailbox_url.trim().split_once("://")?;
    let authority = remainder.split('/').next()?.trim();
    let scheme = scheme.trim();
    if scheme.is_empty() || authority.is_empty() {
        return None;
    }
    Some(format!(
        "{}://{}",
        scheme.to_ascii_lowercase(),
        authority.to_ascii_lowercase()
    ))
}

fn thread_identity(
    message_row_id: i64,
    conversation_id: i64,
    conversation_identity_available: bool,
) -> (String, MailIdentityStatusV1) {
    if conversation_identity_available && conversation_id > 0 {
        return (
            namespaced_id(
                "thread",
                "mail-conversation-v1",
                &[&conversation_id.to_string()],
            ),
            MailIdentityStatusV1::Stable,
        );
    }
    (
        namespaced_id(
            "thread",
            "mail-message-thread-fallback-v1",
            &[&message_row_id.to_string()],
        ),
        MailIdentityStatusV1::Degraded,
    )
}

fn exact_duplicate_group_id(
    global_message_id: i64,
    exact_duplicate_identity_available: bool,
) -> Option<String> {
    (exact_duplicate_identity_available && global_message_id > 0).then(|| {
        namespaced_id(
            "duplicate",
            "mail-exact-duplicate-v1",
            &[&global_message_id.to_string()],
        )
    })
}

fn run_sqlite_rows(index_path: &Path, query: &str) -> Result<Vec<Vec<String>>, String> {
    let output = Command::new("/usr/bin/sqlite3")
        .arg("-readonly")
        .arg("-separator")
        .arg(FIELD_SEPARATOR.to_string())
        .arg(index_path)
        .arg(query)
        .output()
        .map_err(|error| format!("sqlite_query_failed: Failed to launch sqlite3: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "sqlite_query_failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let stdout = String::from_utf8(output.stdout)
        .map_err(|error| format!("sqlite_query_failed: invalid UTF-8: {error}"))?;
    Ok(stdout
        .lines()
        .map(|line| line.split(FIELD_SEPARATOR).map(clean_field).collect())
        .collect())
}

fn load_scan_coverage(
    index_path: &Path,
    scope_where: &str,
    role_expression: &str,
    requested_roles: &[MailboxRole],
    capabilities: MailIndexCapabilities,
    messages: &[MailScanMessageV1],
) -> Result<MailScanCoverageV1, String> {
    #[derive(Clone)]
    struct InventoryMailbox {
        mailbox_id: String,
        account_id: String,
        account_identity_status: MailIdentityStatusV1,
        mailbox_label: String,
        mailbox_role: MailboxRole,
        discovered_in_scope: usize,
    }

    let mailbox_source_expression = if capabilities.mailbox_source_fallback_available {
        "coalesce(mb.source,'')"
    } else {
        "''"
    };
    let query = format!(
        "with scoped_counts as ( \
           select m.mailbox as mailbox_row_id, count(m.ROWID) as discovered \
           from messages m \
           left join subjects s on s.ROWID=m.subject \
           left join addresses a on a.ROWID=m.sender \
           left join mailboxes mb on mb.ROWID=m.mailbox \
           where {scope_where} group by m.mailbox \
         ) \
         select coalesce(mb.ROWID,0), coalesce(mb.url,''), {mailbox_source_expression}, \
                ({role_expression}), coalesce(sc.discovered,0) \
         from mailboxes mb \
         left join scoped_counts sc on sc.mailbox_row_id=mb.ROWID \
         order by ({role_expression}), mb.url;"
    );
    let inventory = run_sqlite_rows(index_path, &query)?
        .into_iter()
        .map(|row| {
            let mailbox_row_id = parse_i64(row.first(), "coverage mailbox row id")?;
            let url = row.get(1).cloned().unwrap_or_default();
            let mailbox_source = parse_optional_i64(row.get(2), "coverage mailbox source")?;
            let mailbox_role = parse_mailbox_role(row.get(3).map(String::as_str).unwrap_or("other"));
            let account_identity = account_identity(&url, mailbox_source, mailbox_row_id);
            Ok(InventoryMailbox {
                mailbox_id: namespaced_id("mailbox", "mail-mailbox-v1", &[&url]),
                account_id: account_identity.id,
                account_identity_status: account_identity.status,
                mailbox_label: mailbox_label(&url, mailbox_role),
                mailbox_role,
                discovered_in_scope: usize::try_from(parse_i64(row.get(4), "mailbox count")?)
                    .map_err(|_| "sqlite_query_failed: mailbox count was negative".to_string())?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;

    let mut accounts = BTreeMap::<String, MailIdentityStatusV1>::new();
    for mailbox in &inventory {
        accounts
            .entry(mailbox.account_id.clone())
            .and_modify(|status| {
                if mailbox.account_identity_status == MailIdentityStatusV1::Degraded {
                    *status = MailIdentityStatusV1::Degraded;
                }
            })
            .or_insert(mailbox.account_identity_status);
    }

    let mailboxes = inventory
        .iter()
        .filter(|mailbox| requested_roles.contains(&mailbox.mailbox_role))
        .map(|mailbox| MailboxScanCoverageV1 {
            mailbox_id: mailbox.mailbox_id.clone(),
            account_id: mailbox.account_id.clone(),
            account_identity_status: mailbox.account_identity_status,
            mailbox_label: mailbox.mailbox_label.clone(),
            mailbox_role: mailbox.mailbox_role,
            discovered_in_scope: mailbox.discovered_in_scope,
        })
        .collect::<Vec<_>>();

    let mut account_roles = Vec::with_capacity(accounts.len() * requested_roles.len());
    for (account_id, account_identity_status) in accounts {
        for mailbox_role in requested_roles {
            let matching = inventory
                .iter()
                .filter(|mailbox| {
                    mailbox.account_id == account_id && mailbox.mailbox_role == *mailbox_role
                })
                .collect::<Vec<_>>();
            let discovered_in_scope = matching
                .iter()
                .map(|mailbox| mailbox.discovered_in_scope)
                .sum();
            let status = if matching.is_empty() {
                AccountRoleCoverageStatusV1::RoleNotDiscovered
            } else if discovered_in_scope == 0 {
                AccountRoleCoverageStatusV1::PresentZero
            } else {
                AccountRoleCoverageStatusV1::PresentWithMessages
            };
            let mut mailbox_ids = matching
                .into_iter()
                .map(|mailbox| mailbox.mailbox_id.clone())
                .collect::<Vec<_>>();
            mailbox_ids.sort();
            account_roles.push(AccountRoleScanCoverageV1 {
                account_id: account_id.clone(),
                account_identity_status,
                mailbox_role: *mailbox_role,
                status,
                mailbox_ids,
                discovered_in_scope,
            });
        }
    }

    Ok(MailScanCoverageV1 {
        discovered_in_scope: mailboxes.iter().map(|mailbox| mailbox.discovered_in_scope).sum(),
        returned_this_page: messages.len(),
        bodies_available_this_page: messages
            .iter()
            .filter(|message| message.body_status == MailBodyStatus::Available)
            .count(),
        bodies_unavailable_this_page: messages
            .iter()
            .filter(|message| message.body_status == MailBodyStatus::Unavailable)
            .count(),
        mailboxes,
        account_roles,
    })
}

fn load_emlx_bodies(root: &Path, ids: &HashSet<String>) -> HashMap<String, Result<String, String>> {
    let mut bodies = HashMap::new();
    collect_emlx_bodies(root, ids, 0, &mut bodies);
    bodies
}

fn collect_emlx_bodies(
    dir: &Path,
    ids: &HashSet<String>,
    depth: usize,
    bodies: &mut HashMap<String, Result<String, String>>,
) {
    if depth > 12 || (bodies.len() == ids.len() && bodies.values().all(Result::is_ok)) {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_emlx_bodies(&path, ids, depth + 1, bodies);
        } else if let Some(name) = path.file_name().and_then(|value| value.to_str()) {
            let (id, partial) = if let Some(id) = name.strip_suffix(".partial.emlx") {
                (Some(id), true)
            } else {
                (name.strip_suffix(".emlx"), false)
            };
            if let Some(id) = id.filter(|id| ids.contains(*id)) {
                let body = read_emlx_file_bounded(&path)
                    .and_then(|contents| extract_emlx_body(&contents));
                if partial {
                    if !bodies.get(id).is_some_and(Result::is_ok) {
                        bodies.insert(id.to_string(), body);
                    }
                } else {
                    bodies.insert(id.to_string(), body);
                }
            }
        }
        if bodies.len() == ids.len() && bodies.values().all(Result::is_ok) {
            return;
        }
    }
}

fn read_emlx_file_bounded(path: &Path) -> Result<Vec<u8>, String> {
    let metadata = fs::metadata(path).map_err(|_| "emlx_unreadable".to_string())?;
    if metadata.len() > MAX_EMLX_RAW_BYTES {
        return Err("emlx_too_large".to_string());
    }
    let file = fs::File::open(path).map_err(|_| "emlx_unreadable".to_string())?;
    let mut contents = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_EMLX_RAW_BYTES + 1)
        .read_to_end(&mut contents)
        .map_err(|_| "emlx_unreadable".to_string())?;
    if contents.len() as u64 > MAX_EMLX_RAW_BYTES {
        return Err("emlx_too_large".to_string());
    }
    Ok(contents)
}

fn extract_emlx_body(contents: &[u8]) -> Result<String, String> {
    // The first line is Apple's byte-count prefix. The remainder begins with
    // the original RFC 5322 message and may contain multipart MIME, encoded
    // text, HTML-only bodies, or binary attachments.
    let message_bytes = contents
        .iter()
        .position(|byte| *byte == b'\n')
        .and_then(|index| contents.get(index + 1..))
        .ok_or_else(|| "emlx_message_missing".to_string())?;
    let parsed = MessageParser::default()
        .parse(message_bytes)
        .ok_or_else(|| "emlx_mime_parse_failed".to_string())?;
    let body = parsed
        .body_text(0)
        .map(|value| value.trim().chars().take(65_536).collect::<String>())
        .unwrap_or_default();
    if body.is_empty() {
        Err("emlx_body_empty".to_string())
    } else {
        Ok(body)
    }
}

#[derive(Default, Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MailMetadataDiagnostics {
    home_resolved: bool,
    home_path: Option<String>,
    library_mail_exists: bool,
    library_mail_readable: bool,
    v_folders: Vec<String>,
    mail_data_folders: Vec<String>,
    envelope_index_path: Option<String>,
    envelope_index_found: bool,
    envelope_index_readable: bool,
    read_error: Option<String>,
    mail_running: bool,
    full_disk_access_missing: bool,
}

impl MailMetadataDiagnostics {
    fn summary(&self) -> String {
        if self.full_disk_access_missing {
            return format!(
                "full_disk_access_missing: Apple Mail metadata exists but macOS blocked Adaptive Surface from reading it. Add Adaptive Surface to System Settings > Privacy & Security > Full Disk Access. If running with npm run tauri:dev, add the dev runner or Terminal too. readError={}",
                self.read_error.clone().unwrap_or_else(|| "(none)".to_string())
            );
        }
        if !self.library_mail_exists {
            return "mail_library_not_found: ~/Library/Mail was not found. Adaptive Surface did not open Mail.".to_string();
        }
        if !self.library_mail_readable {
            return format!(
                "mail_library_unreadable: ~/Library/Mail exists but is not readable. readError={}",
                self.read_error.clone().unwrap_or_else(|| "(none)".to_string())
            );
        }
        if self.v_folders.is_empty() {
            return "mail_v_folder_not_found: ~/Library/Mail has no V-folder. Adaptive Surface did not open Mail.".to_string();
        }
        if self.envelope_index_found && !self.envelope_index_readable {
            return format!(
                "envelope_index_unreadable: Apple Mail Envelope Index was found but cannot be opened. readError={}",
                self.read_error.clone().unwrap_or_else(|| "(none)".to_string())
            );
        }
        if !self.envelope_index_found {
            return "envelope_index_not_found: Apple Mail Envelope Index was not found in the current V-folder MailData directories. Adaptive Surface did not open Mail.".to_string();
        }
        format!(
            "Apple Mail local metadata unavailable. homeResolved={} homePath={} libraryMailExists={} libraryMailReadable={} vFoldersFound={} mailDataFound={} envelopeIndexFound={} envelopeIndexReadable={} readError={} mailRunning={}. Adaptive Surface did not open Mail.",
            self.home_resolved,
            self.home_path.clone().unwrap_or_else(|| "(none)".to_string()),
            self.library_mail_exists,
            self.library_mail_readable,
            self.v_folders.len(),
            self.mail_data_folders.len(),
            self.envelope_index_found,
            self.envelope_index_readable,
            self.read_error.clone().unwrap_or_else(|| "(none)".to_string()),
            self.mail_running
        )
    }

    fn error_kind(&self) -> ProviderErrorKind {
        if self.full_disk_access_missing {
            ProviderErrorKind::Permission
        } else {
            ProviderErrorKind::Unavailable
        }
    }
}

pub fn mail_metadata_diagnostics() -> MailMetadataDiagnostics {
    let mut diagnostics = MailMetadataDiagnostics::default();
    diagnostics.mail_running = crate::apple::applescript::is_application_running("Mail");
    let Ok(home) = std::env::var("HOME") else {
        diagnostics.read_error = Some("HOME is unavailable.".to_string());
        return diagnostics;
    };

    diagnostics.home_resolved = true;
    diagnostics.home_path = Some(home.clone());
    let mail_dir = PathBuf::from(home).join("Library/Mail");
    diagnostics.library_mail_exists = mail_dir.exists();

    let entries = match fs::read_dir(&mail_dir) {
        Ok(entries) => {
            diagnostics.library_mail_readable = true;
            entries
        }
        Err(error) => {
            diagnostics.read_error = Some(error.to_string());
            diagnostics.full_disk_access_missing = is_full_disk_access_error(&error.to_string());
            return diagnostics;
        }
    };

    let mut v_folders = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| mail_store_version(path).is_some())
        .collect::<Vec<PathBuf>>();
    v_folders.sort_by(|left, right| {
        mail_store_version(left)
            .cmp(&mail_store_version(right))
            .then_with(|| left.cmp(right))
    });
    diagnostics.v_folders = v_folders.iter().map(|path| path.display().to_string()).collect();

    diagnostics.mail_data_folders = v_folders
        .iter()
        .map(|path| path.join("MailData"))
        .filter(|path| path.is_dir())
        .map(|path| path.display().to_string())
        .collect();

    let envelope_index_path = v_folders
        .into_iter()
        .rev()
        .flat_map(|path| {
            [
                path.join("MailData/Envelope Index"),
                path.join("MailData/Envelope Index-wal"),
                path.join("MailData/Protected Index"),
            ]
        })
        .find(|path| path.is_file() && path.file_name().and_then(|name| name.to_str()) == Some("Envelope Index"));
    diagnostics.envelope_index_path = envelope_index_path.as_ref().map(|path| path.display().to_string());
    diagnostics.envelope_index_found = envelope_index_path.is_some();
    if let Some(path) = envelope_index_path {
        match fs::File::open(&path) {
            Ok(_) => diagnostics.envelope_index_readable = true,
            Err(error) => {
                diagnostics.read_error = Some(error.to_string());
                diagnostics.full_disk_access_missing = is_full_disk_access_error(&error.to_string());
            }
        }
    }
    diagnostics
}

fn mail_store_version(path: &Path) -> Option<u64> {
    path.file_name()
        .and_then(|value| value.to_str())
        .and_then(|name| name.strip_prefix('V'))
        .filter(|version| !version.is_empty() && version.bytes().all(|byte| byte.is_ascii_digit()))
        .and_then(|version| version.parse().ok())
}

pub fn is_full_disk_access_error(message: &str) -> bool {
    let lower = message.to_lowercase();
    lower.contains("operation not permitted")
        || lower.contains("os error 1")
        || lower.contains("full_disk_access_missing")
}

fn parse_mail_rows(rows: Vec<Vec<String>>, limit: usize) -> Result<Vec<AppleMailMessage>, ProviderError> {
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let mailbox = row.first()?.trim().to_string();
            let subject = row.get(1)?.trim().to_string();
            let sender = row.get(2)?.trim().to_string();
            let received_at = optional_field(row.get(3));
            let is_read = row.get(4).map(|value| value == "true").unwrap_or(false);
            let preview = optional_field(row.get(5));
            let native_id = optional_field(row.get(6));

            if mailbox.is_empty() || (subject.is_empty() && sender.is_empty()) {
                return None;
            }

            let id = native_id.unwrap_or_else(|| {
                namespaced_id(
                    "fallback-message",
                    "mail-applescript-fallback-message-v1",
                    &[&mailbox, &subject, &sender, received_at.as_deref().unwrap_or("")],
                )
            });

            Some(AppleMailMessage {
                id,
                mailbox,
                subject: if subject.is_empty() { "(No subject)".to_string() } else { subject },
                sender,
                received_at,
                is_read,
                preview,
            })
        })
        .take(limit)
        .collect())
}

fn run_osascript_records_from_output(output: &str) -> Result<Vec<Vec<String>>, ProviderError> {
    Ok(output
        .split(crate::apple::applescript::RECORD_SEPARATOR)
        .map(str::trim)
        .filter(|record| !record.is_empty())
        .map(|record| record.split(FIELD_SEPARATOR).map(clean_field).collect::<Vec<String>>())
        .collect())
}

fn mail_script(limit: usize) -> String {
    format!(
        r#"
set fieldSeparator to ASCII character 31
set recordSeparator to ASCII character 30
set outputRows to {{}}
set maxRows to {limit}
tell application "Mail"
	set candidateMessages to {{}}
	try
		set inboxMessages to messages 1 thru maxRows of inbox
	on error
		set inboxMessages to messages of inbox
	end try
	repeat with msg in inboxMessages
		set end of candidateMessages to msg
		if (count of candidateMessages) >= maxRows then exit repeat
	end repeat
	repeat with msg in candidateMessages
		set mailboxName to "Inbox"
		set subjectText to ""
		set senderText to ""
		set receivedText to ""
		set readText to "false"
		set previewText to ""
		set nativeId to ""
		try
			set subjectText to subject of msg as text
		end try
		try
			set senderText to sender of msg as text
		end try
		try
			set receivedText to date received of msg as text
		end try
		try
			if read status of msg is true then set readText to "true"
		end try
			set previewText to "Metadata loaded from Apple Mail while Mail was already running. Open the latest email fully to read the body."
		try
			set nativeId to id of msg as text
		end try
		set end of outputRows to mailboxName & fieldSeparator & subjectText & fieldSeparator & senderText & fieldSeparator & receivedText & fieldSeparator & readText & fieldSeparator & previewText & fieldSeparator & nativeId
	end repeat
end tell
set AppleScript's text item delimiters to recordSeparator
set outputText to outputRows as text
set AppleScript's text item delimiters to ""
return outputText
"#
    )
}

fn read_mail_script(id: &str) -> String {
    let id = quote_applescript(id);
    format!(
        r#"
set fieldSeparator to ASCII character 31
set targetId to {id}
set outputText to ""
tell application "Mail"
	repeat with msg in messages of inbox
		set nativeId to ""
		try
			set nativeId to id of msg as text
		end try
		if nativeId is targetId then
			set outputText to "Inbox" & fieldSeparator & (subject of msg as text) & fieldSeparator & (sender of msg as text) & fieldSeparator & (date received of msg as text) & fieldSeparator & ((read status of msg) as text) & fieldSeparator & (content of msg as text)
			exit repeat
		end if
	end repeat
end tell
return outputText
"#
    )
}

fn namespaced_id(prefix: &str, namespace: &str, parts: &[&str]) -> String {
    let mut hash = FNV1A_64_OFFSET_BASIS;
    fnv1a_write_field(&mut hash, namespace.as_bytes());
    for part in parts {
        fnv1a_write_field(&mut hash, part.as_bytes());
    }
    format!("mail-{prefix}-{hash:016x}")
}

fn fnv1a_write_field(hash: &mut u64, value: &[u8]) {
    for byte in (value.len() as u64).to_le_bytes().iter().chain(value) {
        *hash ^= u64::from(*byte);
        *hash = hash.wrapping_mul(FNV1A_64_PRIME);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn temporary_test_root(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "seemless-mail-{label}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ))
    }

    #[test]
    fn classifies_operation_not_permitted_as_full_disk_access_missing() {
        assert!(is_full_disk_access_error("Operation not permitted (os error 1)"));
        assert!(is_full_disk_access_error("full_disk_access_missing: Apple Mail metadata exists"));
    }

    #[test]
    fn mail_list_fallback_does_not_read_message_bodies() {
        let script = mail_script(25);

        assert!(script.contains("Metadata loaded from Apple Mail while Mail was already running."));
        assert!(!script.contains("content of msg as text"));
    }

    #[test]
    fn mailbox_roles_cover_inbox_junk_and_trash_variants() {
        let expression = mailbox_role_sql("url");
        let connection = Connection::open_in_memory().expect("test database");
        let classify = |url: &str| {
            connection
                .query_row(
                    &format!("select {expression} from (select ?1 as url)"),
                    [url],
                    |row| row.get::<_, String>(0),
                )
                .expect("classify mailbox URL")
        };
        assert_eq!(classify("imap://account/INBOX.mbox"), "inbox");
        assert_eq!(classify("imap://account/Inkorg.mbox"), "inbox");
        assert_eq!(classify("imap://account/Junk.mbox"), "junk");
        assert_eq!(classify("imap://account/Spam"), "junk");
        assert_eq!(classify("imap://account/Junk%20Email.mbox"), "junk");
        assert_eq!(classify("imap://account/Skr%C3%A4ppost.mbox"), "junk");
        assert_eq!(classify("imap://account/Skräppost.mbox"), "junk");
        assert_eq!(classify("imap://account/Trash.mbox"), "trash");
        assert_eq!(classify("imap://account/Deleted%20Messages.mbox"), "trash");
        assert_eq!(classify("imap://account/Deleted%20Items.mbox"), "trash");
        assert_eq!(classify("imap://account/Papperskorg.mbox"), "trash");
        assert_eq!(classify("imap://account/Archive/Junk%20receipts.mbox"), "other");
        assert_eq!(classify("imap://account/inbox-backup.mbox"), "other");
        assert_eq!(parse_mailbox_role("inbox"), MailboxRole::Inbox);
        assert_eq!(parse_mailbox_role("junk"), MailboxRole::Junk);
        assert_eq!(parse_mailbox_role("trash"), MailboxRole::Trash);
    }

    #[test]
    fn namespaced_ids_use_a_fixed_fnv1a_contract() {
        let account = namespaced_id(
            "account",
            "mail-account-v1",
            &["imap://account-a"],
        );

        assert_eq!(account, "mail-account-303a59f6362342cd");
        assert_eq!(
            account,
            namespaced_id(
                "account",
                "mail-account-v1",
                &["imap://account-a"],
            )
        );
        assert_ne!(
            account,
            namespaced_id(
                "account",
                "mail-account-v2",
                &["imap://account-a"],
            )
        );
        assert_ne!(
            account,
            namespaced_id(
                "account",
                "mail-account-v1",
                &["imap://account-b"],
            )
        );
    }

    #[test]
    fn account_identity_uses_only_scheme_and_authority_with_degraded_fallbacks() {
        let inbox = account_identity("imap://private-account/INBOX.mbox", None, 1);
        let junk = account_identity("IMAP://PRIVATE-ACCOUNT/Junk.mbox", Some(41), 2);
        let another = account_identity("imap://another-account/INBOX.mbox", Some(41), 3);
        let source_fallback = account_identity("malformed-mailbox", Some(41), 4);
        let same_source_fallback = account_identity("another-malformed-mailbox", Some(41), 5);
        let mailbox_fallback = account_identity("malformed-mailbox", None, 6);

        assert_eq!(inbox.id, junk.id);
        assert_eq!(inbox.status, MailIdentityStatusV1::Stable);
        assert_eq!(junk.status, MailIdentityStatusV1::Stable);
        assert_ne!(inbox.id, another.id);
        assert!(!inbox.id.contains("private-account"));
        assert_eq!(source_fallback.id, same_source_fallback.id);
        assert_eq!(source_fallback.status, MailIdentityStatusV1::Degraded);
        assert_eq!(mailbox_fallback.status, MailIdentityStatusV1::Degraded);
        assert_ne!(source_fallback.id, mailbox_fallback.id);
        assert_eq!(
            mailbox_label("private-account-INBOX.mbox", MailboxRole::Inbox),
            "Inbox"
        );
        assert_eq!(
            mailbox_label("imap://private-account/INBOX.mbox", MailboxRole::Inbox),
            "INBOX"
        );
    }

    #[test]
    fn identity_helpers_group_conversations_and_exact_copies_without_merging_fallbacks() {
        let (first_thread, first_status) = thread_identity(10, 900, true);
        let (second_thread, second_status) = thread_identity(11, 900, true);
        let (fallback_one, fallback_one_status) = thread_identity(10, 0, true);
        let (fallback_two, fallback_two_status) = thread_identity(11, 0, false);

        assert_eq!(first_thread, second_thread);
        assert_eq!(first_status, MailIdentityStatusV1::Stable);
        assert_eq!(second_status, MailIdentityStatusV1::Stable);
        assert_ne!(fallback_one, fallback_two);
        assert_eq!(fallback_one_status, MailIdentityStatusV1::Degraded);
        assert_eq!(fallback_two_status, MailIdentityStatusV1::Degraded);
        assert_eq!(
            exact_duplicate_group_id(700, true),
            exact_duplicate_group_id(700, true)
        );
        assert_ne!(
            exact_duplicate_group_id(700, true),
            exact_duplicate_group_id(701, true)
        );
        assert_eq!(exact_duplicate_group_id(0, true), None);
        assert_eq!(exact_duplicate_group_id(700, false), None);
    }

    #[test]
    fn mail_store_versions_are_compared_numerically() {
        let mut versions = vec![
            PathBuf::from("/tmp/V9"),
            PathBuf::from("/tmp/V11"),
            PathBuf::from("/tmp/V10"),
        ];
        versions.sort_by(|left, right| {
            mail_store_version(left)
                .cmp(&mail_store_version(right))
                .then_with(|| left.cmp(right))
        });

        assert_eq!(mail_store_version(Path::new("/tmp/V10")), Some(10));
        assert_eq!(mail_store_version(Path::new("/tmp/Versions")), None);
        assert_eq!(
            versions
                .last()
                .and_then(|path| path.file_name())
                .and_then(|name| name.to_str()),
            Some("V11")
        );
    }

    #[test]
    fn schema_probe_degrades_optional_identity_columns_and_rejects_missing_base_columns() {
        let root = temporary_test_root("schema-probe");
        fs::create_dir_all(&root).expect("create schema fixture root");
        let index_path = root.join("Envelope Index");
        let connection = Connection::open(&index_path).expect("open schema fixture");
        connection
            .execute_batch(
                "create table subjects (ROWID integer primary key, subject text); \
                 create table addresses (ROWID integer primary key, address text); \
                 create table mailboxes (ROWID integer primary key, url text); \
                 create table summaries (ROWID integer primary key, summary text); \
                 create table messages (ROWID integer primary key, message_id integer, subject integer, sender integer, date_received integer, read integer, mailbox integer, deleted integer, summary integer);",
            )
            .expect("create schema fixture");

        let capabilities = probe_mail_index_schema(&index_path).expect("probe optional schema");
        assert!(!capabilities.conversation_identity_available);
        assert!(!capabilities.exact_duplicate_identity_available);
        assert!(!capabilities.mailbox_source_fallback_available);

        connection
            .execute_batch("alter table summaries rename to summaries_complete; create table summaries (ROWID integer primary key);")
            .expect("remove required summary column");
        let error = probe_mail_index_schema(&index_path).expect_err("missing required column");
        assert_eq!(
            error,
            "mail_schema_unsupported: required columns missing from summaries: summary"
        );

        drop(connection);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn scan_uses_real_identity_and_preserves_zero_and_missing_account_roles() {
        let root = temporary_test_root("identity-coverage");
        fs::create_dir_all(&root).expect("create identity fixture root");
        let index_path = root.join("Envelope Index");
        let connection = Connection::open(&index_path).expect("open identity fixture");
        connection
            .execute_batch(
                "create table subjects (ROWID integer primary key, subject text); \
                 create table addresses (ROWID integer primary key, address text); \
                 create table mailboxes (ROWID integer primary key, url text, source integer); \
                 create table summaries (ROWID integer primary key, summary text); \
                 create table messages (ROWID integer primary key, message_id integer, global_message_id integer, subject integer, sender integer, date_received integer, read integer, mailbox integer, deleted integer, summary integer, conversation_id integer); \
                 insert into subjects values (1, 'First'), (2, 'Second'), (3, 'Deleted'), (4, 'Old'); \
                 insert into addresses values (1, 'sender@example.test'); \
                 insert into mailboxes values \
                   (1, 'imap://account-a/INBOX.mbox', 11), \
                   (2, 'imap://account-a/Junk.mbox', null), \
                   (3, 'imap://account-a/Deleted Messages.mbox', 11), \
                   (4, 'imap://account-b/INBOX.mbox', 22), \
                   (5, 'imap://account-b/Deleted Messages.mbox', null), \
                   (6, 'INBOX.mbox', 33); \
                 insert into messages values \
                   (11, 101, 900, 1, 1, 300, 0, 1, 0, null, 500), \
                   (12, 102, 900, 1, 1, 300, 0, 3, 0, null, 500), \
                   (13, 103, 901, 2, 1, 200, 0, 4, 0, null, 501), \
                   (14, 104, 902, 3, 1, 250, 0, 2, 1, null, 502), \
                   (15, 105, 903, 4, 1, 50, 0, 5, 0, null, 503), \
                   (16, 106, 904, 2, 1, 150, 0, 6, 0, null, 0);",
            )
            .expect("seed identity fixture");

        let page = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                mailbox_roles: Some(vec![
                    MailboxRole::Inbox,
                    MailboxRole::Junk,
                    MailboxRole::Trash,
                ]),
                page_size: Some(100),
                since_received_at_seconds: Some(100),
                before_received_at_seconds: Some(400),
                ..MailScanRequestV1::default()
            },
        )
        .expect("identity-aware scan");

        assert!(page.complete);
        assert_eq!(page.messages.len(), 4);
        assert_eq!(page.coverage.discovered_in_scope, 4);
        assert_eq!(page.coverage.mailboxes.len(), 6);
        assert_eq!(page.coverage.account_roles.len(), 9);
        assert!(page.schema_capabilities.conversation_identity_available);
        assert!(page.schema_capabilities.exact_duplicate_identity_available);
        assert!(page.schema_capabilities.mailbox_source_fallback_available);
        assert_eq!(
            page.source_snapshot.newest_message_received_at_seconds,
            Some(300)
        );
        assert!(page.source_snapshot.store_updated_at_seconds.is_some());
        assert!(page.source_snapshot.observed_at_seconds > 0);

        let duplicate_messages = page
            .messages
            .iter()
            .filter(|message| message.exact_duplicate_group_id == page.messages[0].exact_duplicate_group_id)
            .collect::<Vec<_>>();
        assert_eq!(duplicate_messages.len(), 2);
        assert_eq!(duplicate_messages[0].thread_id, duplicate_messages[1].thread_id);
        assert!(duplicate_messages.iter().all(|message| {
            message.thread_identity_status == MailIdentityStatusV1::Stable
                && message.account_identity_status == MailIdentityStatusV1::Stable
        }));
        let degraded_message = page
            .messages
            .iter()
            .find(|message| message.account_identity_status == MailIdentityStatusV1::Degraded)
            .expect("degraded account fallback remains visible");
        assert_eq!(
            degraded_message.thread_identity_status,
            MailIdentityStatusV1::Degraded
        );
        assert_eq!(degraded_message.mailbox_label, "Inbox");

        let account_a = account_identity("imap://account-a/INBOX.mbox", Some(11), 1).id;
        let account_b = account_identity("imap://account-b/INBOX.mbox", Some(22), 4).id;
        let account_a_junk = page
            .coverage
            .account_roles
            .iter()
            .find(|item| item.account_id == account_a && item.mailbox_role == MailboxRole::Junk)
            .expect("account A Junk coverage");
        assert_eq!(account_a_junk.status, AccountRoleCoverageStatusV1::PresentZero);
        assert_eq!(account_a_junk.discovered_in_scope, 0);
        assert_eq!(account_a_junk.mailbox_ids.len(), 1);

        let account_b_junk = page
            .coverage
            .account_roles
            .iter()
            .find(|item| item.account_id == account_b && item.mailbox_role == MailboxRole::Junk)
            .expect("account B missing Junk coverage");
        assert_eq!(
            account_b_junk.status,
            AccountRoleCoverageStatusV1::RoleNotDiscovered
        );
        assert!(account_b_junk.mailbox_ids.is_empty());

        let account_b_trash = page
            .coverage
            .account_roles
            .iter()
            .find(|item| item.account_id == account_b && item.mailbox_role == MailboxRole::Trash)
            .expect("account B Trash coverage");
        assert_eq!(
            account_b_trash.status,
            AccountRoleCoverageStatusV1::PresentZero
        );

        let serialized = serde_json::to_string(&page).expect("serialize scan page");
        assert!(!serialized.contains("imap://account-a"));
        assert!(!serialized.contains("imap://account-b"));
        assert!(!serialized.contains("private-account-c"));
        assert!(serialized.contains("accountIdentityStatus"));
        assert!(serialized.contains("threadIdentityStatus"));
        assert!(serialized.contains("exactDuplicateGroupId"));
        assert!(serialized.contains("accountRoles"));
        assert!(serialized.contains("sourceSnapshot"));
        assert!(serialized.contains("storeUpdatedAtSeconds"));
        assert!(!serialized.contains("Envelope Index"));
        assert!(!serialized.contains(root.to_string_lossy().as_ref()));

        drop(connection);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn emlx_body_parser_decodes_multipart_and_transfer_encoding() {
        let emlx = b"256\nFrom: sender@example.test\r\nSubject: Encoded\r\nContent-Type: multipart/alternative; boundary=part\r\n\r\n--part\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\nUGxlYXNlIHJlcGx5IGJ5IEZyaWRheS4=\r\n--part\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Please reply by Friday.</p>\r\n--part--\r\n";

        assert_eq!(
            extract_emlx_body(emlx).as_deref(),
            Ok("Please reply by Friday.")
        );
    }

    #[test]
    fn emlx_reader_rejects_oversized_raw_messages_before_parsing() {
        let root = temporary_test_root("oversized-emlx");
        fs::create_dir_all(&root).expect("create fixture root");
        let path = root.join("oversized.emlx");
        let file = fs::File::create(&path).expect("create oversized fixture");
        file.set_len(MAX_EMLX_RAW_BYTES + 1)
            .expect("size oversized fixture");

        assert_eq!(read_emlx_file_bounded(&path).unwrap_err(), "emlx_too_large");

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn scan_page_uses_a_fixed_snapshot_and_accounts_for_recovery_mailboxes() {
        let root = std::env::temp_dir().join(format!(
            "seemless-mail-scan-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        fs::create_dir_all(&root).expect("create temp mail root");
        let index_path = root.join("Envelope Index");
        let connection = Connection::open(&index_path).expect("open fixture index");
        connection
            .execute_batch(
                "create table subjects (ROWID integer primary key, subject text); \
                 create table addresses (ROWID integer primary key, address text); \
                 create table mailboxes (ROWID integer primary key, url text); \
                 create table summaries (ROWID integer primary key, summary text); \
                 create table messages (ROWID integer primary key, message_id integer, subject integer, sender integer, date_received integer, read integer, mailbox integer, deleted integer, summary integer); \
                 insert into subjects values (1, 'Inbox deadline'), (2, 'Junk recovery'), (3, 'Trash recovery'), (4, 'Arrived later'); \
                 insert into addresses values (1, 'one@example.test'); \
                 insert into mailboxes values (1, 'imap://local/INBOX.mbox'), (2, 'imap://local/Junk.mbox'), (3, 'imap://local/Deleted Messages.mbox'); \
                 insert into messages values (11, 101, 1, 1, 300, 0, 1, 0, null); \
                 insert into messages values (12, 102, 2, 1, 200, 0, 2, 0, null); \
                 insert into messages values (13, 103, 3, 1, 100, 1, 3, 0, null);"
            )
            .expect("seed fixture index");
        fs::write(
            root.join("11.emlx"),
            "48\nFrom: one@example.test\nSubject: Inbox deadline\n\nPlease reply by Friday.\n",
        )
        .expect("write fixture body");
        fs::write(
            root.join("12.partial.emlx"),
            "58\nFrom: one@example.test\nSubject: Junk recovery\n\nA locally cached partial body.\n",
        )
        .expect("write partial fixture body");

        let first = scan_page_from_index(
            &index_path,
            Some(&root),
            MailScanRequestV1 {
                page_size: Some(2),
                include_bodies: Some(true),
                ..MailScanRequestV1::default()
            },
        )
        .expect("first page");
        assert_eq!(first.schema, "seemless.mail_scan.v1");
        assert_eq!(first.coverage.discovered_in_scope, 3);
        assert_eq!(first.messages.len(), 2);
        assert!(!first.complete);
        assert!(!first.schema_capabilities.conversation_identity_available);
        assert!(!first.schema_capabilities.exact_duplicate_identity_available);
        assert!(!first.schema_capabilities.mailbox_source_fallback_available);
        assert!(first.messages.iter().all(|message| {
            message.thread_identity_status == MailIdentityStatusV1::Degraded
                && message.account_identity_status == MailIdentityStatusV1::Stable
                && message.exact_duplicate_group_id.is_none()
        }));
        assert_eq!(first.coverage.account_roles.len(), 3);
        assert!(first.coverage.account_roles.iter().all(|item| {
            item.status == AccountRoleCoverageStatusV1::PresentWithMessages
        }));
        assert_eq!(first.messages[0].mailbox_role, MailboxRole::Inbox);
        assert_eq!(first.messages[0].body_status, MailBodyStatus::Available);
        assert_eq!(
            first.messages[0].body.as_deref(),
            Some("Please reply by Friday.")
        );
        assert_eq!(first.messages[1].mailbox_role, MailboxRole::Junk);
        assert_eq!(first.messages[1].body_status, MailBodyStatus::Available);
        assert_eq!(first.messages[1].body.as_deref(), Some("A locally cached partial body."));
        let first_cursor = first.next_cursor.as_ref().expect("first page cursor");
        assert_eq!(first_cursor.upper_row_id, Some(13));
        assert!(first_cursor
            .scope_fingerprint
            .as_deref()
            .is_some_and(|value| !value.is_empty()));

        connection
            .execute_batch(
                "insert into messages values (14, 104, 4, 1, 400, 0, 1, 0, null); \
                 insert into messages values (15, 105, 4, 1, 150, 0, 1, 0, null);",
            )
            .expect("insert newer and backfilled messages after snapshot");
        drop(connection);

        let second = scan_page_from_index(
            &index_path,
            Some(&root),
            MailScanRequestV1 {
                page_size: Some(2),
                cursor: first.next_cursor.clone(),
                ..MailScanRequestV1::default()
            },
        )
        .expect("second page");
        assert!(second.complete);
        assert_eq!(second.coverage.discovered_in_scope, 3);
        assert_eq!(second.messages.len(), 1);
        assert_eq!(second.messages[0].mailbox_role, MailboxRole::Trash);
        assert_eq!(second.scan_id, first.scan_id);
        assert!(second
            .messages
            .iter()
            .all(|message| message.id != "mail-sqlite-row-14" && message.id != "mail-sqlite-row-15"));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn scan_page_filters_subject_and_sender_with_literal_safe_query() {
        let root = std::env::temp_dir().join(format!(
            "seemless-mail-search-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        fs::create_dir_all(&root).expect("create temp mail root");
        let index_path = root.join("Envelope Index");
        let connection = Connection::open(&index_path).expect("open fixture index");
        connection
            .execute_batch(
                "create table subjects (ROWID integer primary key, subject text); \
                 create table addresses (ROWID integer primary key, address text); \
                 create table mailboxes (ROWID integer primary key, url text); \
                 create table summaries (ROWID integer primary key, summary text); \
                 create table messages (ROWID integer primary key, message_id integer, subject integer, sender integer, date_received integer, read integer, mailbox integer, deleted integer, summary integer); \
                 insert into subjects values (1, 'Samas renovation'), (2, 'Project update'), (3, 'O''Malley''s 100%_plan'), (4, 'Unrelated'); \
                 insert into addresses values (1, 'other@example.test'), (2, 'hello@samas.se'); \
                 insert into mailboxes values (1, 'imap://local/INBOX.mbox'); \
                 insert into messages values (11, 101, 1, 1, 400, 0, 1, 0, null); \
                 insert into messages values (12, 102, 2, 2, 300, 0, 1, 0, null); \
                 insert into messages values (13, 103, 3, 1, 200, 0, 1, 0, null); \
                 insert into messages values (14, 104, 4, 1, 100, 0, 1, 0, null); \
                 insert into messages values (15, 105, 1, 1, 500, 0, 1, 0, null);"
            )
            .expect("seed search fixture index");

        let first = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                page_size: Some(1),
                subject_sender_keyword: Some("sAmAs".to_string()),
                since_received_at_seconds: Some(250),
                before_received_at_seconds: Some(450),
                ..MailScanRequestV1::default()
            },
        )
        .expect("first search page");
        assert_eq!(first.coverage.discovered_in_scope, 2);
        assert_eq!(first.messages.len(), 1);
        assert!(!first.complete);
        assert_eq!(first.applied_subject_sender_keyword.as_deref(), Some("sAmAs"));
        assert_eq!(first.applied_since_received_at_seconds, Some(250));
        assert_eq!(first.applied_before_received_at_seconds, Some(450));
        assert!(first.messages.iter().all(|message| {
            message.received_at_seconds >= 250 && message.received_at_seconds < 450
        }));

        let second = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                page_size: Some(1),
                cursor: first.next_cursor.clone(),
                subject_sender_keyword: Some("sAmAs".to_string()),
                since_received_at_seconds: Some(250),
                before_received_at_seconds: Some(450),
                ..MailScanRequestV1::default()
            },
        )
        .expect("second search page");
        assert_eq!(second.coverage.discovered_in_scope, 2);
        assert_eq!(second.messages.len(), 1);
        assert!(second.complete);
        assert_eq!(second.scan_id, first.scan_id);

        let changed_query = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                cursor: first.next_cursor.clone(),
                subject_sender_keyword: Some("O'Malley".to_string()),
                ..MailScanRequestV1::default()
            },
        )
        .expect_err("cursor must not be reusable with another query");
        assert!(changed_query.contains("mail_scan_cursor_scope_mismatch"));

        let changed_roles = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                mailbox_roles: Some(vec![MailboxRole::Inbox]),
                cursor: first.next_cursor.clone(),
                subject_sender_keyword: Some("sAmAs".to_string()),
                ..MailScanRequestV1::default()
            },
        )
        .expect_err("cursor must not be reusable with another role scope");
        assert!(changed_roles.contains("mail_scan_cursor_scope_mismatch"));

        let mut missing_upper_row = first.next_cursor.clone().expect("search cursor");
        missing_upper_row.upper_row_id = None;
        let incomplete_upper_row = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                cursor: Some(missing_upper_row),
                subject_sender_keyword: Some("sAmAs".to_string()),
                ..MailScanRequestV1::default()
            },
        )
        .expect_err("cursor without upper row bound must fail closed");
        assert!(incomplete_upper_row.contains("invalid_mail_scan_cursor"));

        let mut missing_scope = first.next_cursor.clone().expect("search cursor");
        missing_scope.scope_fingerprint = None;
        let incomplete_scope = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                cursor: Some(missing_scope),
                subject_sender_keyword: Some("sAmAs".to_string()),
                ..MailScanRequestV1::default()
            },
        )
        .expect_err("cursor without scope fingerprint must fail closed");
        assert!(incomplete_scope.contains("invalid_mail_scan_cursor"));

        let mut missing_keyset = first.next_cursor.clone().expect("search cursor");
        missing_keyset.last_row_id = None;
        let incomplete_keyset = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                cursor: Some(missing_keyset),
                subject_sender_keyword: Some("sAmAs".to_string()),
                ..MailScanRequestV1::default()
            },
        )
        .expect_err("cursor without keyset must fail closed");
        assert!(incomplete_keyset.contains("invalid_mail_scan_cursor"));

        let injection = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                subject_sender_keyword: Some("' OR 1=1 --".to_string()),
                ..MailScanRequestV1::default()
            },
        )
        .expect("literal injection-like query");
        assert_eq!(injection.coverage.discovered_in_scope, 0);
        assert!(injection.messages.is_empty());
        assert_eq!(injection.coverage.mailboxes.len(), 1);
        assert_eq!(injection.coverage.mailboxes[0].discovered_in_scope, 0);
        assert!(injection.coverage.account_roles.iter().any(|item| {
            item.mailbox_role == MailboxRole::Inbox
                && item.status == AccountRoleCoverageStatusV1::PresentZero
        }));
        assert!(injection.coverage.account_roles.iter().any(|item| {
            item.mailbox_role == MailboxRole::Junk
                && item.status == AccountRoleCoverageStatusV1::RoleNotDiscovered
        }));

        let apostrophe = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                subject_sender_keyword: Some("O'Malley".to_string()),
                ..MailScanRequestV1::default()
            },
        )
        .expect("apostrophe query");
        assert_eq!(apostrophe.messages.len(), 1);

        let wildcards_are_literal = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                subject_sender_keyword: Some("%_".to_string()),
                ..MailScanRequestV1::default()
            },
        )
        .expect("literal wildcard query");
        assert_eq!(wildcards_are_literal.messages.len(), 1);
        assert_ne!(first.scan_id, apostrophe.scan_id);

        let too_long = scan_page_from_index(
            &index_path,
            None,
            MailScanRequestV1 {
                subject_sender_keyword: Some("x".repeat(257)),
                ..MailScanRequestV1::default()
            },
        )
        .expect_err("oversized search query must fail closed");
        assert!(too_long.contains("invalid_search_keyword"));

        for invalid_keyword in ["   ", "Samas\n"] {
            let invalid = scan_page_from_index(
                &index_path,
                None,
                MailScanRequestV1 {
                    subject_sender_keyword: Some(invalid_keyword.to_string()),
                    ..MailScanRequestV1::default()
                },
            )
            .expect_err("blank and control-character queries must fail closed");
            assert!(invalid.contains("invalid_search_keyword"));
        }

        drop(connection);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn mail_body_fetch_rejects_unbounded_requests_before_touching_mail() {
        let error = fetch_bodies(MailBodyFetchRequestV1 {
            message_ids: (1..=25)
                .map(|row_id| format!("mail-sqlite-row-{row_id}"))
                .collect(),
        })
        .expect_err("body fetches above the privacy cap must fail closed");

        assert!(matches!(error.kind, ProviderErrorKind::Adapter));
        assert!(error.exact_error.contains("1 to 24"));
    }

    #[test]
    #[ignore = "explicit read-only developer smoke test against the current Mac Mail store"]
    fn live_scan_reports_aggregate_coverage_without_persisting_or_writing_mail() {
        let local_date = std::env::var("SEEMLESS_LIVE_MAIL_DATE").unwrap_or_else(|_| {
            let local_date_output = std::process::Command::new("/bin/date")
                .arg("+%Y-%m-%d")
                .output()
                .expect("read local date");
            String::from_utf8(local_date_output.stdout)
                .expect("local date is utf8")
                .trim()
                .to_string()
        });
        let midnight_input = format!("{local_date} 00:00:00");
        let midnight_output = std::process::Command::new("/bin/date")
            .args(["-j", "-f", "%Y-%m-%d %H:%M:%S", midnight_input.as_str(), "+%s"])
            .output()
            .expect("resolve local midnight");
        let since_received_at_seconds = String::from_utf8(midnight_output.stdout)
            .expect("midnight is utf8")
            .trim()
            .parse::<i64>()
            .expect("midnight is epoch seconds");
        let next_midnight_output = std::process::Command::new("/bin/date")
            .args(["-j", "-v+1d", "-f", "%Y-%m-%d %H:%M:%S", midnight_input.as_str(), "+%s"])
            .output()
            .expect("resolve next local midnight");
        let before_received_at_seconds = String::from_utf8(next_midnight_output.stdout)
            .expect("next midnight is utf8")
            .trim()
            .parse::<i64>()
            .expect("next midnight is epoch seconds");
        let page = scan_page(MailScanRequestV1 {
            mailbox_roles: Some(vec![
                MailboxRole::Inbox,
                MailboxRole::Junk,
                MailboxRole::Trash,
                MailboxRole::Archive,
                MailboxRole::Other,
            ]),
            page_size: Some(100),
            include_bodies: Some(false),
            since_received_at_seconds: Some(since_received_at_seconds),
            before_received_at_seconds: Some(before_received_at_seconds),
            cursor: None,
            subject_sender_keyword: None,
        })
        .expect("live read-only Mail scan");

        assert!(!page.raw_mail_content_persisted);
        assert!(!page.writes_to_mailbox);
        assert!(page.coverage.discovered_in_scope >= page.messages.len());
        assert!(page.requested_roles.contains(&MailboxRole::Inbox));
        assert!(page.requested_roles.contains(&MailboxRole::Junk));
        assert!(page.requested_roles.contains(&MailboxRole::Trash));
        assert_eq!(page.applied_since_received_at_seconds, Some(since_received_at_seconds));
        assert_eq!(page.applied_before_received_at_seconds, Some(before_received_at_seconds));
        assert!(page.messages.iter().all(|message| {
            message.received_at_seconds >= since_received_at_seconds
                && message.received_at_seconds < before_received_at_seconds
                && message.mailbox_role != MailboxRole::Sent
                && message.body_status == MailBodyStatus::NotRequested
        }));
        let body_responses = page.messages.chunks(24).map(|messages| {
            fetch_bodies(MailBodyFetchRequestV1 {
                message_ids: messages.iter().map(|message| message.id.clone()).collect(),
            })
            .expect("bounded live Mail body fetch")
        }).collect::<Vec<_>>();
        let available = body_responses.iter().flat_map(|response| response.items.iter()).filter(|item| item.body_status == MailBodyStatus::Available).count();
        let unavailable = body_responses.iter().flat_map(|response| response.items.iter()).filter(|item| item.body_status == MailBodyStatus::Unavailable).count();
        let previews_available = page.messages.iter().filter(|message| message.preview.as_deref().is_some_and(|preview| !preview.is_empty())).count();
        let mut body_error_counts = std::collections::BTreeMap::<String, usize>::new();
        let message_role_by_id = page.messages.iter().map(|message| (message.id.as_str(), message.mailbox_role)).collect::<std::collections::BTreeMap<_, _>>();
        let mut unavailable_by_role = std::collections::BTreeMap::<String, usize>::new();
        for response in &body_responses {
            for code in response.items.iter().filter_map(|item| item.body_error_code.as_ref()) {
                *body_error_counts.entry(code.clone()).or_default() += 1;
            }
            for item in response.items.iter().filter(|item| item.body_status == MailBodyStatus::Unavailable) {
                let role = message_role_by_id.get(item.id.as_str()).map(|role| role.as_str()).unwrap_or("unknown");
                *unavailable_by_role.entry(role.to_string()).or_default() += 1;
            }
        }
        assert!(body_responses.iter().all(|response| !response.raw_mail_content_persisted && !response.writes_to_mailbox));
        let by_role = [MailboxRole::Inbox, MailboxRole::Junk, MailboxRole::Trash, MailboxRole::Archive, MailboxRole::Other]
            .into_iter()
            .map(|role| {
                let discovered = page.messages.iter().filter(|message| message.mailbox_role == role).count();
                format!("{}:{discovered}", role.as_str())
            })
            .collect::<Vec<_>>()
            .join(",");
        eprintln!(
            "live-mail-smoke date={} discovered={} returned={} previews_available={} bounded_bodies_available={} bounded_bodies_unavailable={} body_errors={:?} unavailable_by_role={:?} by_role={} complete={} persisted={} writes={}",
            local_date,
            page.coverage.discovered_in_scope,
            page.messages.len(),
            previews_available,
            available,
            unavailable,
            body_error_counts,
            unavailable_by_role,
            by_role,
            page.complete,
            page.raw_mail_content_persisted,
            page.writes_to_mailbox,
        );
    }
}
