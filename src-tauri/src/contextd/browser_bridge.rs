use super::audit_log::{self, AuditEventInput};
use super::context_index::{
    get_context_setting, json_error, sqlite_error, upsert_context_object,
    upsert_context_setting, ContextEvidence, ContextObject, ContextObjectFreshness,
    ContextObjectPrivacy, ContextObjectProvenance,
    ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
    ContextObjectUpsertStatus,
};
use super::permission_ledger::{self, PermissionLevel};
use super::source_registry::{self, SourceInput, SourceRecord};
use super::{epoch_ms, ContextdError, ContextdResult, ContextdService};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs::File;
use std::hash::{BuildHasher, Hasher};
use std::io::{Read, Write};

const PAIRING_TOKEN_KEY: &str = "browser.pairing_token";
const CHROME_DETECTED_SOURCE_ID: &str = "app:com.google.Chrome";
const CHROME_FALLBACK_SOURCE_ID: &str = "browser:chrome";
const CHROME_BUNDLE_ID: &str = "com.google.Chrome";
const HOST_VERSION: &str = env!("CARGO_PKG_VERSION");
const CONNECTOR_EXTRACTOR_VERSION: &str = "adaptive-surface-browser-connectors@0.1.0";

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

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BrowserConnector {
    History,
    Bookmarks,
}

impl BrowserConnector {
    fn as_str(self) -> &'static str {
        match self {
            Self::History => "history",
            Self::Bookmarks => "bookmarks",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorSnapshotEntry {
    pub canonical_url: String,
    pub title: String,
    pub last_visit_time: Option<u64>,
    pub visit_count: Option<u64>,
    pub typed_count: Option<u64>,
    pub folder_path: Option<String>,
    pub date_added: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorSnapshotPayload {
    pub connector: BrowserConnector,
    pub entries: Vec<ConnectorSnapshotEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorDisabledPayload {
    pub connector: BrowserConnector,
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
pub struct ConnectorSnapshotReceipt {
    pub source_id: String,
    pub connector: BrowserConnector,
    pub indexed_count: usize,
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

pub fn ingest_connector_snapshot(
    service: &ContextdService,
    payload: ConnectorSnapshotPayload,
    token: Option<&str>,
) -> ContextdResult<ConnectorSnapshotReceipt> {
    validate_connector_pairing_token(service, token, payload.connector)?;

    let source = resolve_or_create_browser_source(service)?;
    service.ensure_level(&source.id, PermissionLevel::Preview)?;

    let indexed_at = epoch_ms();
    let mut indexed_count = 0_usize;
    {
        let index = service.index()?;
        for entry in &payload.entries {
            let Some(object) = connector_entry_to_context_object(
                index.connection(),
                &source.id,
                payload.connector,
                entry,
                indexed_at,
            )? else {
                continue;
            };
            let fts_tokens = fts_tokens_for_payload(&object);
            upsert_context_object(index.connection(), object, &fts_tokens)?;
            indexed_count += 1;
        }

        audit_log::append(
            index.connection(),
            AuditEventInput {
                actor: "contextd".to_string(),
                action: "browser.connector_snapshot".to_string(),
                object_id: None,
                source_id: Some(source.id.clone()),
                details: json!({
                    "connector": payload.connector.as_str(),
                    "count": indexed_count,
                }),
            },
        )?;
    }

    Ok(ConnectorSnapshotReceipt {
        source_id: source.id,
        connector: payload.connector,
        indexed_count,
        indexed_at,
    })
}

pub fn handle_connector_disabled(
    service: &ContextdService,
    payload: ConnectorDisabledPayload,
    token: Option<&str>,
) -> ContextdResult<ConnectorSnapshotReceipt> {
    validate_connector_pairing_token(service, token, payload.connector)?;

    let source = resolve_or_create_browser_source(service)?;
    let indexed_at = epoch_ms();
    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "browser.connector_disabled".to_string(),
            object_id: None,
            source_id: Some(source.id.clone()),
            details: json!({
                "connector": payload.connector.as_str(),
            }),
        },
    )?;

    Ok(ConnectorSnapshotReceipt {
        source_id: source.id,
        connector: payload.connector,
        indexed_count: 0,
        indexed_at,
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
        Some("connector_snapshot") => {
            let token = message.get("token").and_then(Value::as_str);
            let payload = match serde_json::from_value::<ConnectorSnapshotPayload>(message.clone()) {
                Ok(payload) => payload,
                Err(_) => {
                    return NativeHostResponse::Error {
                        reason: "invalid connector snapshot payload".to_string(),
                    };
                }
            };
            match ingest_connector_snapshot(service, payload, token) {
                Ok(receipt) => NativeHostResponse::Receipt {
                    object_id: format!("browser:connector_snapshot:{}", receipt.connector.as_str()),
                    source_id: receipt.source_id,
                    external_id: receipt.connector.as_str().to_string(),
                    status: "indexed".to_string(),
                    indexed_at: receipt.indexed_at,
                },
                Err(error) => NativeHostResponse::Error {
                    reason: error.message,
                },
            }
        }
        Some("connector_disabled") => {
            let token = message.get("token").and_then(Value::as_str);
            let payload = match serde_json::from_value::<ConnectorDisabledPayload>(message.clone()) {
                Ok(payload) => payload,
                Err(_) => {
                    return NativeHostResponse::Error {
                        reason: "invalid connector disabled payload".to_string(),
                    };
                }
            };
            match handle_connector_disabled(service, payload, token) {
                Ok(receipt) => NativeHostResponse::Receipt {
                    object_id: format!("browser:connector_disabled:{}", receipt.connector.as_str()),
                    source_id: receipt.source_id,
                    external_id: receipt.connector.as_str().to_string(),
                    status: "disabled".to_string(),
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
    let Some(rejected_reason) = pairing_token_rejection_reason(service, presented_token)? else {
        return Ok(());
    };

    audit_pairing_rejected(service, rejected_reason, payload)?;
    Err(ContextdError::new("browser pairing rejected"))
}

fn validate_connector_pairing_token(
    service: &ContextdService,
    presented_token: Option<&str>,
    connector: BrowserConnector,
) -> ContextdResult<()> {
    let Some(rejected_reason) = pairing_token_rejection_reason(service, presented_token)? else {
        return Ok(());
    };

    audit_connector_pairing_rejected(service, rejected_reason, connector)?;
    Err(ContextdError::new("browser pairing rejected"))
}

fn pairing_token_rejection_reason(
    service: &ContextdService,
    presented_token: Option<&str>,
) -> ContextdResult<Option<&'static str>> {
    let stored_token = read_pairing_token(service)?;
    Ok(match (stored_token.as_deref(), presented_token) {
        (Some(stored), Some(presented)) if constant_time_eq(stored.as_bytes(), presented.as_bytes()) => None,
        (None, _) => Some("missing_stored_token"),
        (_, None) => Some("missing_presented_token"),
        _ => Some("mismatched_token"),
    })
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

fn audit_connector_pairing_rejected(
    service: &ContextdService,
    reason: &str,
    connector: BrowserConnector,
) -> ContextdResult<()> {
    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "browser.pairing_rejected".to_string(),
            object_id: None,
            source_id: None,
            details: json!({
                "reason": reason,
                "connector": connector.as_str(),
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

fn connector_entry_to_context_object(
    connection: &rusqlite::Connection,
    source_id: &str,
    connector: BrowserConnector,
    entry: &ConnectorSnapshotEntry,
    indexed_at: u64,
) -> ContextdResult<Option<ContextObject>> {
    let Some(canonical_url) = canonicalize_capture_url(&entry.canonical_url) else {
        return Ok(None);
    };

    let title = normalize_connector_title(&entry.title, &canonical_url);
    let existing = get_chrome_context_object_by_external_id(connection, &canonical_url)?;
    let mut object = existing.unwrap_or_else(|| empty_connector_context_object(source_id, &canonical_url, &title, indexed_at));
    merge_connector_metadata(&mut object, source_id, connector, entry, &canonical_url, &title, indexed_at);
    Ok(Some(object))
}

fn empty_connector_context_object(
    source_id: &str,
    canonical_url: &str,
    title: &str,
    indexed_at: u64,
) -> ContextObject {
    ContextObject {
        id: format!("chrome:web_page:{canonical_url}"),
        kind: "web_page".to_string(),
        source: ContextObjectSource {
            adapter: "chrome".to_string(),
            external_id: canonical_url.to_string(),
            uri: Some(canonical_url.to_string()),
            permission_scope: json!({
                "browser": "chrome",
                "sourceId": source_id,
                "level": "preview",
                "connectors": {},
            }),
        },
        title: title.to_string(),
        text_preview: None,
        summary: None,
        time: ContextObjectTime {
            created_at: None,
            modified_at: None,
            last_used_at: None,
            event_start: None,
            event_end: None,
        },
        entities: json!({}),
        media: json!({}),
        retrieval: ContextObjectRetrieval {
            lexical_tokens: Vec::new(),
            embedding_ids: Vec::new(),
            rank_hints: json!({}),
            confidence: 0.72,
        },
        privacy: ContextObjectPrivacy {
            sensitivity: "medium".to_string(),
            local_only: true,
            redaction_policy: "local-only-browser-metadata".to_string(),
        },
        provenance: ContextObjectProvenance {
            indexed_at,
            extractor_version: CONNECTOR_EXTRACTOR_VERSION.to_string(),
            evidence: Vec::new(),
        },
        freshness: ContextObjectFreshness {
            source_updated_at: None,
            indexed_at,
            extraction_version: CONNECTOR_EXTRACTOR_VERSION.to_string(),
            embedding_version: None,
            stale_after: None,
            last_verified_at: Some(indexed_at),
        },
    }
}

fn merge_connector_metadata(
    object: &mut ContextObject,
    source_id: &str,
    connector: BrowserConnector,
    entry: &ConnectorSnapshotEntry,
    canonical_url: &str,
    title: &str,
    indexed_at: u64,
) {
    object.kind = "web_page".to_string();
    object.source.adapter = "chrome".to_string();
    object.source.external_id = canonical_url.to_string();
    object.source.uri = Some(canonical_url.to_string());
    apply_connector_permission_scope(&mut object.source.permission_scope, source_id, connector);

    if object.title.trim().is_empty() || object.title == canonical_url || title != canonical_url {
        object.title = title.to_string();
    }

    match connector {
        BrowserConnector::History => {
            object.time.last_used_at = max_optional_u64(object.time.last_used_at, entry.last_visit_time);
        }
        BrowserConnector::Bookmarks => {
            object.time.created_at = object.time.created_at.or(entry.date_added);
        }
    }

    object.provenance.indexed_at = indexed_at;
    object.provenance.extractor_version = CONNECTOR_EXTRACTOR_VERSION.to_string();
    push_unique_evidence(
        &mut object.provenance.evidence,
        connector_evidence(connector, entry, canonical_url),
    );

    let source_updated_at = match connector {
        BrowserConnector::History => entry.last_visit_time,
        BrowserConnector::Bookmarks => entry.date_added,
    };
    object.freshness.source_updated_at =
        max_optional_u64(object.freshness.source_updated_at, source_updated_at);
    object.freshness.indexed_at = indexed_at;
    object.freshness.extraction_version = CONNECTOR_EXTRACTOR_VERSION.to_string();
    object.freshness.last_verified_at = Some(indexed_at);

    merge_lexical_tokens(
        &mut object.retrieval.lexical_tokens,
        lexical_tokens_for_connector_entry(title, canonical_url, entry.folder_path.as_deref()),
    );
    apply_connector_rank_hints(&mut object.retrieval.rank_hints, source_id, connector, entry, canonical_url);
    object.retrieval.confidence = object.retrieval.confidence.max(0.72_f32);
}

fn apply_connector_permission_scope(
    permission_scope: &mut Value,
    source_id: &str,
    connector: BrowserConnector,
) {
    let scope = ensure_json_object(permission_scope);
    scope.insert("browser".to_string(), json!("chrome"));
    scope.insert("sourceId".to_string(), json!(source_id));
    scope.entry("level".to_string()).or_insert_with(|| json!("preview"));
    let connectors = ensure_nested_json_object(scope, "connectors");
    connectors.insert(connector.as_str().to_string(), json!("preview"));
}

fn apply_connector_rank_hints(
    rank_hints: &mut Value,
    source_id: &str,
    connector: BrowserConnector,
    entry: &ConnectorSnapshotEntry,
    canonical_url: &str,
) {
    let hints = ensure_json_object(rank_hints);
    hints.insert("sourceId".to_string(), json!(source_id));
    if let Some(host) = host_from_web_url(canonical_url) {
        hints.insert("host".to_string(), json!(host));
    }
    if let Some(path) = path_from_web_url(canonical_url) {
        hints.insert("path".to_string(), json!(path));
    }

    match connector {
        BrowserConnector::History => {
            let visit_count = entry.visit_count.unwrap_or(0);
            let typed_count = entry.typed_count.unwrap_or(0);
            hints.insert("visitCount".to_string(), json!(visit_count));
            hints.insert("typedCount".to_string(), json!(typed_count));
            let browser_connectors = ensure_nested_json_object(hints, "browserConnectors");
            browser_connectors.insert(
                "history".to_string(),
                json!({
                    "lastVisitTime": entry.last_visit_time,
                    "visitCount": visit_count,
                    "typedCount": typed_count,
                }),
            );
        }
        BrowserConnector::Bookmarks => {
            let bookmark = json!({
                "folderPath": normalize_folder_path(entry.folder_path.as_deref()),
                "dateAdded": entry.date_added,
            });
            let browser_connectors = ensure_nested_json_object(hints, "browserConnectors");
            let bookmarks = browser_connectors
                .entry("bookmarks".to_string())
                .or_insert_with(|| json!([]));
            if !bookmarks.is_array() {
                *bookmarks = json!([]);
            }
            let list = bookmarks.as_array_mut().expect("bookmarks rank hint should be an array");
            if !list.iter().any(|existing| existing == &bookmark) {
                list.push(bookmark);
            }
        }
    }
}

fn get_chrome_context_object_by_external_id(
    connection: &rusqlite::Connection,
    canonical_url: &str,
) -> ContextdResult<Option<ContextObject>> {
    let payload = connection
        .query_row(
            "select json_payload
             from context_objects
             where adapter = 'chrome'
               and external_id = ?1",
            params![canonical_url],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(sqlite_error("could not read existing browser context object"))?;

    payload
        .map(|value| {
            serde_json::from_str(&value)
                .map_err(json_error("could not deserialize existing browser context object"))
        })
        .transpose()
}

fn ensure_json_object(value: &mut Value) -> &mut serde_json::Map<String, Value> {
    if !value.is_object() {
        *value = json!({});
    }
    value.as_object_mut().expect("value should be an object")
}

fn ensure_nested_json_object<'a>(
    object: &'a mut serde_json::Map<String, Value>,
    key: &str,
) -> &'a mut serde_json::Map<String, Value> {
    let value = object.entry(key.to_string()).or_insert_with(|| json!({}));
    ensure_json_object(value)
}

fn normalize_connector_title(title: &str, fallback: &str) -> String {
    let normalized = normalize_whitespace(title);
    if normalized.is_empty() {
        fallback.to_string()
    } else {
        normalized
    }
}

fn normalize_folder_path(value: Option<&str>) -> String {
    let normalized = normalize_whitespace(value.unwrap_or_default());
    if normalized.is_empty() {
        "root".to_string()
    } else {
        normalized
    }
}

fn normalize_whitespace(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn connector_evidence(
    connector: BrowserConnector,
    entry: &ConnectorSnapshotEntry,
    canonical_url: &str,
) -> ContextEvidence {
    match connector {
        BrowserConnector::History => ContextEvidence {
            kind: "browser_history_snapshot".to_string(),
            label: "history snapshot".to_string(),
            uri: Some(canonical_url.to_string()),
            snippet: None,
        },
        BrowserConnector::Bookmarks => ContextEvidence {
            kind: "browser_bookmark".to_string(),
            label: format!("bookmark: {}", normalize_folder_path(entry.folder_path.as_deref())),
            uri: Some(canonical_url.to_string()),
            snippet: None,
        },
    }
}

fn push_unique_evidence(evidence: &mut Vec<ContextEvidence>, next: ContextEvidence) {
    if !evidence.iter().any(|existing| existing == &next) {
        evidence.push(next);
    }
}

fn merge_lexical_tokens(existing: &mut Vec<String>, next: Vec<String>) {
    let mut seen = existing.iter().cloned().collect::<HashSet<_>>();
    for token in next {
        if seen.insert(token.clone()) {
            existing.push(token);
        }
    }
}

fn lexical_tokens_for_connector_entry(
    title: &str,
    canonical_url: &str,
    folder_path: Option<&str>,
) -> Vec<String> {
    let mut source = String::new();
    source.push_str(title);
    source.push(' ');
    if let Some(host) = host_from_web_url(canonical_url) {
        source.push_str(&replace_separators(&host, &['.', '-']));
        source.push(' ');
    }
    if let Some(path) = path_from_web_url(canonical_url) {
        source.push_str(&replace_separators(&path, &['/', '_', '.', '-']));
        source.push(' ');
    }
    if let Some(folder_path) = folder_path {
        source.push_str(folder_path);
    }

    tokenize_text(&source, 100)
}

fn replace_separators(value: &str, separators: &[char]) -> String {
    value
        .chars()
        .map(|character| {
            if separators.contains(&character) {
                ' '
            } else {
                character
            }
        })
        .collect()
}

fn tokenize_text(value: &str, max_tokens: usize) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut seen = HashSet::new();
    let mut current = String::new();

    for character in value.chars() {
        if character.is_alphanumeric() {
            current.extend(character.to_lowercase());
            continue;
        }

        push_token(&mut tokens, &mut seen, &mut current, max_tokens);
        if tokens.len() >= max_tokens {
            return tokens;
        }
    }
    push_token(&mut tokens, &mut seen, &mut current, max_tokens);
    tokens
}

fn push_token(
    tokens: &mut Vec<String>,
    seen: &mut HashSet<String>,
    current: &mut String,
    max_tokens: usize,
) {
    if current.len() >= 2 && tokens.len() < max_tokens && seen.insert(current.clone()) {
        tokens.push(current.clone());
    }
    current.clear();
}

fn max_optional_u64(left: Option<u64>, right: Option<u64>) -> Option<u64> {
    match (left, right) {
        (Some(left), Some(right)) => Some(left.max(right)),
        (Some(value), None) | (None, Some(value)) => Some(value),
        (None, None) => None,
    }
}

fn path_from_web_url(value: &str) -> Option<String> {
    let without_scheme = value
        .strip_prefix("https://")
        .or_else(|| value.strip_prefix("http://"))?;
    let path_start = without_scheme.find('/')?;
    let path = without_scheme[path_start..]
        .split(&['?', '#'][..])
        .next()
        .unwrap_or_default();
    (!path.is_empty()).then_some(path.to_string())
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

    #[test]
    fn connector_snapshot_happy_path_requires_preview_and_indexes_metadata_only() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");
        let source = grant_browser_source(&service, PermissionLevel::Preview);

        let receipt = ingest_connector_snapshot(
            &service,
            ConnectorSnapshotPayload {
                connector: BrowserConnector::History,
                entries: vec![
                    fixture_history_entry("https://example.com/a?utm_source=x&ref=planner#top", 4, 1),
                    fixture_history_entry("https://example.com/b", 2, 0),
                ],
            },
            Some(&token),
        )
        .expect("history snapshot should ingest");

        assert_eq!(receipt.source_id, source.id);
        assert_eq!(receipt.indexed_count, 2);

        let index = service.index().expect("index should lock");
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            2
        );
        let fts_count: i64 = index
            .connection()
            .query_row("select count(*) from context_fts", [], |row| row.get(0))
            .expect("fts rows should count");
        assert_eq!(fts_count, 2);

        let objects = list_context_objects(index.connection()).expect("objects should load");
        assert!(objects.iter().all(|object| object.text_preview.is_none()));
        assert!(objects.iter().any(|object| object.source.external_id == "https://example.com/a?ref=planner"));

        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let snapshot = audit_events
            .iter()
            .find(|event| event.action == "browser.connector_snapshot")
            .expect("snapshot audit should exist");
        assert_eq!(snapshot.details["connector"].as_str(), Some("history"));
        assert_eq!(snapshot.details["count"].as_i64(), Some(2));
        assert!(!snapshot.details.to_string().contains("example.com"));
    }

    #[test]
    fn connector_snapshot_denies_level_one_grant() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");
        let source = grant_browser_source(&service, PermissionLevel::Metadata);

        ingest_connector_snapshot(
            &service,
            ConnectorSnapshotPayload {
                connector: BrowserConnector::History,
                entries: vec![fixture_history_entry("https://example.com/denied", 3, 1)],
            },
            Some(&token),
        )
        .expect_err("metadata grant should not satisfy preview connector snapshot");

        let index = service.index().expect("index should lock");
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let denial = audit_events
            .iter()
            .find(|event| event.action == "permission.denied")
            .expect("permission denial should be audited");
        assert_eq!(denial.source_id.as_deref(), Some(source.id.as_str()));
        assert_eq!(denial.details["requiredLevel"].as_i64(), Some(2));
        assert_eq!(denial.details["effectiveLevel"].as_i64(), Some(1));
    }

    #[test]
    fn connector_snapshot_merges_history_and_bookmark_facets_for_same_url() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");
        grant_browser_source(&service, PermissionLevel::Preview);

        ingest_connector_snapshot(
            &service,
            ConnectorSnapshotPayload {
                connector: BrowserConnector::History,
                entries: vec![fixture_history_entry("https://example.com/same?utm_campaign=x", 9, 2)],
            },
            Some(&token),
        )
        .expect("history snapshot should ingest");
        ingest_connector_snapshot(
            &service,
            ConnectorSnapshotPayload {
                connector: BrowserConnector::Bookmarks,
                entries: vec![fixture_bookmark_entry(
                    "https://example.com/same",
                    "Bookmarks Bar / Work",
                )],
            },
            Some(&token),
        )
        .expect("bookmark snapshot should merge");

        let index = service.index().expect("index should lock");
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            1
        );
        let objects = list_context_objects(index.connection()).expect("objects should load");
        let object = &objects[0];
        assert_eq!(object.source.external_id, "https://example.com/same");
        assert_eq!(
            object.retrieval.rank_hints["browserConnectors"]["history"]["visitCount"].as_i64(),
            Some(9)
        );
        assert_eq!(
            object.retrieval.rank_hints["browserConnectors"]["history"]["typedCount"].as_i64(),
            Some(2)
        );
        assert_eq!(
            object.retrieval.rank_hints["browserConnectors"]["bookmarks"][0]["folderPath"].as_str(),
            Some("Bookmarks Bar / Work")
        );
        assert!(object
            .provenance
            .evidence
            .iter()
            .any(|evidence| evidence.label == "history snapshot"));
        assert!(object
            .provenance
            .evidence
            .iter()
            .any(|evidence| evidence.label == "bookmark: Bookmarks Bar / Work"));
    }

    #[test]
    fn connector_snapshot_writes_one_count_only_audit_per_chunk() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");
        grant_browser_source(&service, PermissionLevel::Preview);

        ingest_connector_snapshot(
            &service,
            ConnectorSnapshotPayload {
                connector: BrowserConnector::History,
                entries: vec![fixture_history_entry("https://example.com/chunk-a", 1, 0)],
            },
            Some(&token),
        )
        .expect("first chunk should ingest");
        ingest_connector_snapshot(
            &service,
            ConnectorSnapshotPayload {
                connector: BrowserConnector::History,
                entries: vec![fixture_history_entry("https://example.com/chunk-b", 1, 0)],
            },
            Some(&token),
        )
        .expect("second chunk should ingest");

        let index = service.index().expect("index should lock");
        let audit_events = audit_log::query_recent(index.connection(), 20).expect("audit should query");
        let snapshot_events = audit_events
            .iter()
            .filter(|event| event.action == "browser.connector_snapshot")
            .collect::<Vec<_>>();
        assert_eq!(snapshot_events.len(), 2);
        for event in snapshot_events {
            let details = event.details.as_object().expect("details should be an object");
            assert_eq!(details.len(), 2);
            assert_eq!(event.details["connector"].as_str(), Some("history"));
            assert_eq!(event.details["count"].as_i64(), Some(1));
            assert!(!event.details.to_string().contains("example.com"));
        }
    }

    #[test]
    fn connector_disabled_writes_audit_only() {
        let service = ContextdService::in_memory();
        let token = get_or_create_pairing_token(&service).expect("token should create");

        let receipt = handle_connector_disabled(
            &service,
            ConnectorDisabledPayload {
                connector: BrowserConnector::Bookmarks,
            },
            Some(&token),
        )
        .expect("disabled connector should audit");

        let index = service.index().expect("index should lock");
        assert_eq!(receipt.indexed_count, 0);
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            0
        );
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let disabled = audit_events
            .iter()
            .find(|event| event.action == "browser.connector_disabled")
            .expect("disabled audit should exist");
        assert_eq!(disabled.details["connector"].as_str(), Some("bookmarks"));
    }

    fn grant_browser_source(service: &ContextdService, level: PermissionLevel) -> SourceRecord {
        let source = resolve_or_create_browser_source(service).expect("source should resolve");
        service
            .grant_permission(PermissionGrantRequest {
                source_id: source.id.clone(),
                level,
                scope: json!({ "browser": "chrome" }),
                granted_via: Some("unit-test".to_string()),
            })
            .expect("browser grant should insert");
        source
    }

    fn fixture_history_entry(url: &str, visit_count: u64, typed_count: u64) -> ConnectorSnapshotEntry {
        ConnectorSnapshotEntry {
            canonical_url: url.to_string(),
            title: "Fixture history page".to_string(),
            last_visit_time: Some(1_789_000_000_000),
            visit_count: Some(visit_count),
            typed_count: Some(typed_count),
            folder_path: None,
            date_added: None,
        }
    }

    fn fixture_bookmark_entry(url: &str, folder_path: &str) -> ConnectorSnapshotEntry {
        ConnectorSnapshotEntry {
            canonical_url: url.to_string(),
            title: "Fixture bookmark page".to_string(),
            last_visit_time: None,
            visit_count: None,
            typed_count: None,
            folder_path: Some(folder_path.to_string()),
            date_added: Some(1_788_000_000_000),
        }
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
