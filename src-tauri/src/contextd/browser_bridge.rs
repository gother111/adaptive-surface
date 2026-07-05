use super::audit_log::{self, AuditEventInput};
use super::context_index::{
    get_context_setting, upsert_context_object, upsert_context_setting, ContextObject,
    ContextObjectFreshness, ContextObjectPrivacy, ContextObjectProvenance,
    ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
    ContextObjectUpsertStatus,
};
use super::permission_ledger::{self, PermissionLevel};
use super::source_registry::{self, SourceInput, SourceRecord};
use super::{epoch_ms, ContextdError, ContextdResult, ContextdService};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::File;
use std::hash::{BuildHasher, Hasher};
use std::io::{Read, Write};

const PAIRING_TOKEN_KEY: &str = "browser.pairing_token";
const CHROME_DETECTED_SOURCE_ID: &str = "app:com.google.Chrome";
const CHROME_FALLBACK_SOURCE_ID: &str = "browser:chrome";
const CHROME_BUNDLE_ID: &str = "com.google.Chrome";
const HOST_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserCapturePayload {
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
pub struct IngestReceipt {
    pub object_id: String,
    pub source_id: String,
    pub external_id: String,
    pub status: String,
    pub indexed_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBridgeStatus {
    pub paired: bool,
    pub token_exists: bool,
    pub source: SourceRecord,
    pub effective_level: PermissionLevel,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type")]
pub enum NativeHostResponse {
    #[serde(rename = "pong")]
    Pong { version: String },
    #[serde(rename = "receipt")]
    Receipt {
        #[serde(rename = "objectId")]
        object_id: String,
        #[serde(rename = "sourceId")]
        source_id: String,
        #[serde(rename = "externalId")]
        external_id: String,
        status: String,
        #[serde(rename = "indexedAt")]
        indexed_at: u64,
    },
    #[serde(rename = "error")]
    Error { reason: String },
}

pub fn bridge_status(service: &ContextdService) -> ContextdResult<BrowserBridgeStatus> {
    let source = resolve_or_create_browser_source(service)?;
    let (token_exists, effective_level) = {
        let index = service.index()?;
        let token_exists = get_context_setting(index.connection(), PAIRING_TOKEN_KEY)?.is_some();
        let effective_level = permission_ledger::effective_level(index.connection(), &source.id)?;
        (token_exists, effective_level)
    };

    Ok(BrowserBridgeStatus {
        paired: token_exists && effective_level >= PermissionLevel::LiveContext,
        token_exists,
        source,
        effective_level,
    })
}

pub fn get_or_create_pairing_token(service: &ContextdService) -> ContextdResult<String> {
    if let Some(token) = read_pairing_token(service)? {
        return Ok(token);
    }
    rotate_pairing_token(service)
}

pub fn rotate_pairing_token(service: &ContextdService) -> ContextdResult<String> {
    let token = generate_pairing_token()?;
    let index = service.index()?;
    upsert_context_setting(index.connection(), PAIRING_TOKEN_KEY, &token, epoch_ms())?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "browser.pairing_rotated".to_string(),
            object_id: None,
            source_id: None,
            details: json!({ "tokenStored": true }),
        },
    )?;
    Ok(token)
}

pub fn ingest_capture(
    service: &ContextdService,
    payload: BrowserCapturePayload,
    token: Option<&str>,
) -> ContextdResult<IngestReceipt> {
    validate_pairing_token(service, token, &payload)?;

    let source = resolve_or_create_browser_source(service)?;
    service.ensure_level(&source.id, PermissionLevel::LiveContext)?;

    let canonical_url = canonicalize_capture_url(&payload.source.external_id)
        .ok_or_else(|| ContextdError::new("browser capture payload externalId must be an http(s) URL"))?;
    if payload.kind != "web_page" {
        return Err(ContextdError::new("browser capture payload kind must be web_page"));
    }
    if payload.source.adapter != "chrome" {
        return Err(ContextdError::new("browser capture payload adapter must be chrome"));
    }

    let object = payload.to_context_object(&source.id, &canonical_url);
    let fts_tokens = fts_tokens_for_payload(&object);
    let mut index = service.index()?;
    let result = upsert_context_object(index.connection_mut(), object, &fts_tokens)?;
    let status = match result.status {
        ContextObjectUpsertStatus::Inserted => "inserted",
        ContextObjectUpsertStatus::Updated => "updated",
    }
    .to_string();
    let host = host_from_web_url(&canonical_url).unwrap_or_else(|| "unknown".to_string());

    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "browser.capture".to_string(),
            object_id: None,
            source_id: Some(source.id.clone()),
            details: json!({
                "host": host,
                "title": result.object.title,
                "status": status,
            }),
        },
    )?;

    Ok(IngestReceipt {
        object_id: result.object.id,
        source_id: source.id,
        external_id: canonical_url,
        status,
        indexed_at: result.object.freshness.indexed_at,
    })
}

pub fn handle_native_message(
    service: &ContextdService,
    message: Value,
) -> NativeHostResponse {
    match message.get("type").and_then(Value::as_str) {
        Some("ping") => NativeHostResponse::Pong {
            version: HOST_VERSION.to_string(),
        },
        Some("capture") => {
            let token = message.get("token").and_then(Value::as_str);
            let Some(payload_value) = message.get("payload").cloned() else {
                return NativeHostResponse::Error {
                    reason: "missing capture payload".to_string(),
                };
            };
            let payload = match serde_json::from_value::<BrowserCapturePayload>(payload_value) {
                Ok(payload) => payload,
                Err(_) => {
                    return NativeHostResponse::Error {
                        reason: "invalid capture payload".to_string(),
                    };
                }
            };
            match ingest_capture(service, payload, token) {
                Ok(receipt) => NativeHostResponse::Receipt {
                    object_id: receipt.object_id,
                    source_id: receipt.source_id,
                    external_id: receipt.external_id,
                    status: receipt.status,
                    indexed_at: receipt.indexed_at,
                },
                Err(error) => NativeHostResponse::Error {
                    reason: error.message,
                },
            }
        }
        Some(_) => NativeHostResponse::Error {
            reason: "unsupported message type".to_string(),
        },
        None => NativeHostResponse::Error {
            reason: "missing message type".to_string(),
        },
    }
}

fn validate_pairing_token(
    service: &ContextdService,
    presented_token: Option<&str>,
    payload: &BrowserCapturePayload,
) -> ContextdResult<()> {
    let stored_token = read_pairing_token(service)?;
    let rejected_reason = match (stored_token.as_deref(), presented_token) {
        (Some(stored), Some(presented)) if constant_time_eq(stored.as_bytes(), presented.as_bytes()) => {
            return Ok(());
        }
        (None, _) => "missing_stored_token",
        (_, None) => "missing_presented_token",
        _ => "mismatched_token",
    };

    audit_pairing_rejected(service, rejected_reason, payload)?;
    Err(ContextdError::new("browser pairing rejected"))
}

fn read_pairing_token(service: &ContextdService) -> ContextdResult<Option<String>> {
    let index = service.index()?;
    get_context_setting(index.connection(), PAIRING_TOKEN_KEY)
}

fn audit_pairing_rejected(
    service: &ContextdService,
    reason: &str,
    payload: &BrowserCapturePayload,
) -> ContextdResult<()> {
    let index = service.index()?;
    let host = host_from_web_url(&payload.source.external_id).unwrap_or_else(|| "unknown".to_string());
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "browser.pairing_rejected".to_string(),
            object_id: None,
            source_id: None,
            details: json!({
                "reason": reason,
                "host": host,
                "title": payload.title,
            }),
        },
    )?;
    Ok(())
}

fn resolve_or_create_browser_source(service: &ContextdService) -> ContextdResult<SourceRecord> {
    let index = service.index()?;
    if let Ok(source) = source_registry::get_source(index.connection(), CHROME_DETECTED_SOURCE_ID) {
        return Ok(source);
    }

    source_registry::upsert_source(
        index.connection(),
        SourceInput {
            id: Some(CHROME_FALLBACK_SOURCE_ID.to_string()),
            adapter: "browser".to_string(),
            label: "Google Chrome".to_string(),
            kind: "browser".to_string(),
            root_uri: Some("chrome".to_string()),
            health: "available".to_string(),
            config: json!({
                "connectorRecipe": {
                    "adapter": "browser.chrome",
                    "kind": "browser",
                    "recommendedPack": "Web Work",
                    "recommendedConnector": "Install browser companion"
                },
                "detection": {
                    "level": 0,
                    "method": "browser-bridge"
                },
                "browserBundleId": CHROME_BUNDLE_ID
            }),
        },
    )
}

fn fts_tokens_for_payload(object: &ContextObject) -> Vec<String> {
    let mut tokens = object.retrieval.lexical_tokens.clone();
    tokens.push(object.title.clone());
    if let Some(text_preview) = &object.text_preview {
        tokens.push(text_preview.clone());
    }
    tokens
}

fn generate_pairing_token() -> ContextdResult<String> {
    let mut bytes = [0_u8; 32];
    match File::open("/dev/urandom").and_then(|mut file| file.read_exact(&mut bytes)) {
        Ok(()) => Ok(hex_encode(&bytes)),
        Err(_) => {
            let state = std::collections::hash_map::RandomState::new();
            let mut seed = Vec::new();
            seed.extend_from_slice(&epoch_ms().to_le_bytes());
            seed.extend_from_slice(&std::process::id().to_le_bytes());
            seed.extend_from_slice(format!("{:?}", std::thread::current().id()).as_bytes());

            for chunk in bytes.chunks_mut(8) {
                let mut hasher = state.build_hasher();
                hasher.write(&seed);
                hasher.write_usize(chunk.as_ptr() as usize);
                let value = hasher.finish().to_le_bytes();
                chunk.copy_from_slice(&value[..chunk.len()]);
            }
            Ok(hex_encode(&bytes))
        }
    }
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    let max_len = left.len().max(right.len());
    let mut diff = left.len() ^ right.len();
    for index in 0..max_len {
        let left_byte = *left.get(index).unwrap_or(&0);
        let right_byte = *right.get(index).unwrap_or(&0);
        diff |= (left_byte ^ right_byte) as usize;
    }
    diff == 0
}

fn canonicalize_capture_url(value: &str) -> Option<String> {
    let without_fragment = value.split('#').next().unwrap_or(value);
    if !without_fragment.starts_with("http://") && !without_fragment.starts_with("https://") {
        return None;
    }

    let Some((base, query)) = without_fragment.split_once('?') else {
        return Some(without_fragment.to_string());
    };
    let filtered = query
        .split('&')
        .filter(|part| {
            let key = part.split('=').next().unwrap_or_default();
            !key.to_ascii_lowercase().starts_with("utm_")
        })
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>();
    if filtered.is_empty() {
        Some(base.to_string())
    } else {
        Some(format!("{base}?{}", filtered.join("&")))
    }
}

fn host_from_web_url(value: &str) -> Option<String> {
    let without_scheme = value
        .strip_prefix("https://")
        .or_else(|| value.strip_prefix("http://"))?;
    let host_port = without_scheme
        .split(&['/', '?', '#'][..])
        .next()
        .unwrap_or_default()
        .rsplit('@')
        .next()
        .unwrap_or_default();
    let host = host_port
        .split(':')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    (!host.is_empty()).then_some(host)
}

impl BrowserCapturePayload {
    fn to_context_object(&self, source_id: &str, canonical_url: &str) -> ContextObject {
        let mut permission_scope = self.source.permission_scope.clone();
        if let Some(scope) = permission_scope.as_object_mut() {
            scope.insert("sourceId".to_string(), json!(source_id));
            scope.insert("level".to_string(), json!("liveContext"));
        }

        let mut rank_hints = self.retrieval.rank_hints.clone();
        if let Some(hints) = rank_hints.as_object_mut() {
            hints.insert("sourceId".to_string(), json!(source_id));
            if let Some(host) = host_from_web_url(canonical_url) {
                hints.insert("host".to_string(), json!(host));
            }
        }

        ContextObject {
            id: format!("chrome:web_page:{canonical_url}"),
            kind: "web_page".to_string(),
            source: ContextObjectSource {
                adapter: "chrome".to_string(),
                external_id: canonical_url.to_string(),
                uri: Some(canonical_url.to_string()),
                permission_scope,
            },
            title: self.title.clone(),
            text_preview: self.text_preview.clone(),
            summary: self.summary.clone(),
            time: self.time.clone(),
            entities: self.entities.clone(),
            media: self.media.clone(),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: self.retrieval.lexical_tokens.clone(),
                embedding_ids: self.retrieval.embedding_ids.clone(),
                rank_hints,
                confidence: self.retrieval.confidence,
            },
            privacy: self.privacy.clone(),
            provenance: self.provenance.clone(),
            freshness: self.freshness.clone(),
        }
    }
}

pub mod frame {
    use super::*;

    pub const MAX_MESSAGE_SIZE: usize = 1024 * 1024;

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub enum FrameError {
        Io(String),
        InvalidJson(String),
        Oversized { size: usize, max: usize },
        MessageTooLarge { size: usize, max: usize },
        UnexpectedEof,
    }

    impl std::fmt::Display for FrameError {
        fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            match self {
                Self::Io(message) => formatter.write_str(message),
                Self::InvalidJson(message) => formatter.write_str(message),
                Self::Oversized { size, max } => {
                    write!(formatter, "native message size {size} exceeds {max} byte limit")
                }
                Self::MessageTooLarge { size, max } => {
                    write!(formatter, "native response size {size} exceeds {max} byte limit")
                }
                Self::UnexpectedEof => formatter.write_str("native message ended mid-frame"),
            }
        }
    }

    impl std::error::Error for FrameError {}

    pub fn read_message<R: Read>(reader: &mut R) -> Result<Option<Value>, FrameError> {
        let mut prefix = [0_u8; 4];
        let mut read = 0;
        while read < prefix.len() {
            match reader.read(&mut prefix[read..]) {
                Ok(0) if read == 0 => return Ok(None),
                Ok(0) => return Err(FrameError::UnexpectedEof),
                Ok(count) => read += count,
                Err(error) => return Err(FrameError::Io(format!("could not read native message length: {error}"))),
            }
        }

        let size = u32::from_le_bytes(prefix) as usize;
        if size > MAX_MESSAGE_SIZE {
            let mut sink = std::io::sink();
            let mut limited = reader.take(size as u64);
            let _ = std::io::copy(&mut limited, &mut sink);
            return Err(FrameError::Oversized {
                size,
                max: MAX_MESSAGE_SIZE,
            });
        }

        let mut body = vec![0_u8; size];
        reader
            .read_exact(&mut body)
            .map_err(|error| FrameError::Io(format!("could not read native message body: {error}")))?;
        serde_json::from_slice(&body)
            .map(Some)
            .map_err(|error| FrameError::InvalidJson(format!("invalid native message JSON: {error}")))
    }

    pub fn write_message<W: Write, T: Serialize>(
        writer: &mut W,
        message: &T,
    ) -> Result<(), FrameError> {
        let body = serde_json::to_vec(message)
            .map_err(|error| FrameError::InvalidJson(format!("could not serialize native message: {error}")))?;
        if body.len() > MAX_MESSAGE_SIZE {
            return Err(FrameError::MessageTooLarge {
                size: body.len(),
                max: MAX_MESSAGE_SIZE,
            });
        }
        writer
            .write_all(&(body.len() as u32).to_le_bytes())
            .and_then(|_| writer.write_all(&body))
            .and_then(|_| writer.flush())
            .map_err(|error| FrameError::Io(format!("could not write native message: {error}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::{count_context_objects, list_context_objects};
    use crate::contextd::permission_ledger::PermissionGrantRequest;
    use rusqlite::params;
    use std::io::Cursor;

    #[test]
    fn frame_round_trips_json_messages() {
        let message = json!({ "type": "ping" });
        let mut output = Vec::new();

        frame::write_message(&mut output, &message).expect("message should write");
        let decoded = frame::read_message(&mut Cursor::new(output))
            .expect("message should read")
            .expect("frame should be present");

        assert_eq!(decoded, message);
    }

    #[test]
    fn frame_rejects_oversized_messages() {
        let mut input = Vec::new();
        input.extend_from_slice(&((frame::MAX_MESSAGE_SIZE + 1) as u32).to_le_bytes());

        let error = frame::read_message(&mut Cursor::new(input)).expect_err("oversized frame should reject");

        assert_eq!(
            error,
            frame::FrameError::Oversized {
                size: frame::MAX_MESSAGE_SIZE + 1,
                max: frame::MAX_MESSAGE_SIZE,
            }
        );
    }

    #[test]
    fn token_validation_accepts_rejects_and_rotate_invalidates_old_token() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");
        let source = resolve_or_create_browser_source(&service).expect("source should resolve");
        service
            .grant_permission(PermissionGrantRequest {
                source_id: source.id,
                level: PermissionLevel::LiveContext,
                scope: json!({ "browser": "chrome" }),
                granted_via: Some("unit-test".to_string()),
            })
            .expect("live grant should insert");

        ingest_capture(&service, fixture_payload("https://example.com/docs", 1_000), Some(&token))
            .expect("valid token should ingest");

        let rotated = rotate_pairing_token(&service).expect("token should rotate");
        assert_ne!(token, rotated);

        ingest_capture(
            &service,
            fixture_payload("https://example.com/rotated", 2_000),
            Some(&token),
        )
        .expect_err("old token should reject");
        ingest_capture(
            &service,
            fixture_payload("https://example.com/rotated", 2_000),
            Some(&rotated),
        )
        .expect("new token should ingest");

        let index = service.index().expect("index should lock");
        let audit_events = audit_log::query_recent(index.connection(), 20).expect("audit should query");
        assert!(audit_events
            .iter()
            .any(|event| event.action == "browser.pairing_rejected"));
    }

    #[test]
    fn ingest_happy_path_writes_object_fts_and_audit() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");
        let source = resolve_or_create_browser_source(&service).expect("source should resolve");
        service
            .grant_permission(PermissionGrantRequest {
                source_id: source.id.clone(),
                level: PermissionLevel::LiveContext,
                scope: json!({ "browser": "chrome" }),
                granted_via: Some("unit-test".to_string()),
            })
            .expect("live grant should insert");

        let receipt = ingest_capture(
            &service,
            fixture_payload("https://example.com/docs?utm_source=x&ref=planner#top", 10_000),
            Some(&token),
        )
        .expect("capture should ingest");

        assert_eq!(receipt.source_id, source.id);
        assert_eq!(receipt.external_id, "https://example.com/docs?ref=planner");
        assert_eq!(receipt.status, "inserted");

        let index = service.index().expect("index should lock");
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            1
        );
        let fts_count: i64 = index
            .connection()
            .query_row(
                "select count(*) from context_fts where object_id = ?1",
                params![receipt.object_id],
                |row| row.get(0),
            )
            .expect("fts row should count");
        assert_eq!(fts_count, 1);

        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let capture = audit_events
            .iter()
            .find(|event| event.action == "browser.capture")
            .expect("capture audit should exist");
        assert_eq!(capture.source_id.as_deref(), Some(source.id.as_str()));
        assert_eq!(capture.details["host"].as_str(), Some("example.com"));
        assert_eq!(capture.details["title"].as_str(), Some("Fixture Browser Page"));
        assert!(!capture.details.to_string().contains("Visible body text"));
    }

    #[test]
    fn ingest_denies_level_one_grant_and_audits_permission_denial() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");
        let source = resolve_or_create_browser_source(&service).expect("source should resolve");
        service
            .grant_permission(PermissionGrantRequest {
                source_id: source.id.clone(),
                level: PermissionLevel::Metadata,
                scope: json!({ "browser": "chrome" }),
                granted_via: Some("unit-test".to_string()),
            })
            .expect("metadata grant should insert");

        ingest_capture(
            &service,
            fixture_payload("https://example.com/denied", 10_000),
            Some(&token),
        )
        .expect_err("metadata grant should not satisfy live context");

        let index = service.index().expect("index should lock");
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let denial = audit_events
            .iter()
            .find(|event| event.action == "permission.denied")
            .expect("permission denial should be audited");
        assert_eq!(denial.source_id.as_deref(), Some(source.id.as_str()));
        assert_eq!(denial.details["requiredLevel"].as_i64(), Some(4));
        assert_eq!(denial.details["effectiveLevel"].as_i64(), Some(1));
    }

    #[test]
    fn recapture_dedups_by_canonical_url_and_bumps_freshness() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");
        let source = resolve_or_create_browser_source(&service).expect("source should resolve");
        service
            .grant_permission(PermissionGrantRequest {
                source_id: source.id,
                level: PermissionLevel::LiveContext,
                scope: json!({ "browser": "chrome" }),
                granted_via: Some("unit-test".to_string()),
            })
            .expect("live grant should insert");

        let first = ingest_capture(
            &service,
            fixture_payload("https://example.com/same?utm_campaign=x", 10_000),
            Some(&token),
        )
        .expect("first capture should ingest");
        let second = ingest_capture(
            &service,
            fixture_payload("https://example.com/same", 20_000),
            Some(&token),
        )
        .expect("second capture should update");

        assert_eq!(first.object_id, second.object_id);
        assert_eq!(second.status, "updated");

        let index = service.index().expect("index should lock");
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            1
        );
        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert_eq!(objects[0].freshness.indexed_at, 20_000);
        assert_eq!(objects[0].freshness.last_verified_at, Some(20_000));
        assert_eq!(objects[0].time.last_used_at, Some(20_000));
    }

    fn fixture_payload(url: &str, captured_at: u64) -> BrowserCapturePayload {
        BrowserCapturePayload {
            id: format!("chrome:web_page:{url}"),
            kind: "web_page".to_string(),
            source: ContextObjectSource {
                adapter: "chrome".to_string(),
                external_id: url.to_string(),
                uri: Some(url.to_string()),
                permission_scope: json!({
                    "browser": "chrome",
                    "permission": "activeTab",
                    "invocation": "explicit",
                }),
            },
            title: "Fixture Browser Page".to_string(),
            text_preview: Some("Selected text\n\nVisible body text".to_string()),
            summary: None,
            time: ContextObjectTime {
                created_at: None,
                modified_at: None,
                last_used_at: Some(captured_at),
                event_start: None,
                event_end: None,
            },
            entities: json!({}),
            media: json!({}),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: vec![
                    "fixture".to_string(),
                    "browser".to_string(),
                    "page".to_string(),
                ],
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "host": "example.com",
                    "path": "/docs",
                    "hasSelection": true,
                }),
                confidence: 1.0,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "medium".to_string(),
                local_only: true,
                redaction_policy: "local-only-active-tab-capture".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: captured_at,
                extractor_version: "adaptive-surface-browser@0.1.0".to_string(),
                evidence: Vec::new(),
            },
            freshness: ContextObjectFreshness {
                source_updated_at: None,
                indexed_at: captured_at,
                extraction_version: "adaptive-surface-browser@0.1.0".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(captured_at),
            },
        }
    }
}
