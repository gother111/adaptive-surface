use super::audit_log::{self, AuditEventInput};
use super::context_index::{self, sqlite_error, ContextObject, CONTEXT_VECTOR_DIMS};
use super::extractors::CONTENT_EXTRACTOR_VERSION;
use super::permission_ledger::PermissionLevel;
use super::{epoch_ms, new_id, ContextdError, ContextdResult, ContextdService};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub const DEFAULT_EMBEDDING_MODEL: &str = "nomic-embed-text";
const EMBEDDING_MODEL_ENV: &str = "ADAPTIVE_SURFACE_OLLAMA_EMBEDDING_MODEL";
const EMBEDDING_MODEL_SETTING: &str = "semantic.embedding_model";
const EMBED_BATCH_SIZE: usize = 16;
const DEFAULT_EMBED_BUDGET: usize = 500;
const MAX_EMBED_BUDGET: usize = 5_000;
const MAX_EMBED_TEXT_CHARS: usize = 2_000;
const MODEL_CLEANUP_BUDGET: usize = 100;
const AVAILABILITY_TIMEOUT: Duration = Duration::from_millis(300);
const EMBED_HTTP_TIMEOUT: Duration = Duration::from_secs(8);

pub trait EmbeddingProvider: Send + Sync {
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String>;
    fn model_id(&self) -> String;
    fn dimensions(&self) -> usize {
        CONTEXT_VECTOR_DIMS
    }
    fn is_available(&self) -> bool {
        true
    }
}

pub struct OllamaEmbedder {
    base_url: String,
    model_id: String,
    availability_cache: Mutex<Option<(Instant, bool)>>,
}

impl Default for OllamaEmbedder {
    fn default() -> Self {
        Self::new(default_embedding_model())
    }
}

impl OllamaEmbedder {
    pub fn new(model_id: String) -> Self {
        Self {
            base_url: crate::ollama::base_url(),
            model_id,
            availability_cache: Mutex::new(None),
        }
    }

    fn parsed_url(&self) -> Result<ParsedHttpUrl, String> {
        ParsedHttpUrl::parse(&self.base_url)
    }
}

impl EmbeddingProvider for OllamaEmbedder {
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        if texts.is_empty() {
            return Ok(Vec::new());
        }

        let url = self.parsed_url()?;
        let body = serde_json::to_string(&json!({
            "model": self.model_id,
            "input": texts,
        }))
        .map_err(|error| format!("could not serialize Ollama embedding request: {error}"))?;
        let response = http_post_json(&url, "/api/embed", &body, EMBED_HTTP_TIMEOUT)?;
        if !(200..300).contains(&response.status) {
            return Err(format!("Ollama returned HTTP {} for embeddings", response.status));
        }

        let parsed: OllamaEmbedResponse = serde_json::from_str(&response.body)
            .map_err(|error| format!("Ollama embedding response was invalid JSON: {error}"))?;
        let embeddings = parsed
            .embeddings
            .or_else(|| parsed.embedding.map(|embedding| vec![embedding]))
            .ok_or_else(|| "Ollama embedding response did not include embeddings".to_string())?;
        if embeddings.len() != texts.len() {
            return Err(format!(
                "Ollama returned {} embeddings for {} inputs",
                embeddings.len(),
                texts.len()
            ));
        }
        Ok(embeddings.into_iter().map(normalized_vector).collect())
    }

    fn model_id(&self) -> String {
        self.model_id.clone()
    }

    fn is_available(&self) -> bool {
        if let Ok(cache) = self.availability_cache.lock() {
            if let Some((checked_at, available)) = *cache {
                if checked_at.elapsed() < Duration::from_secs(2) {
                    return available;
                }
            }
        }

        let available = self.parsed_url().ok().is_some_and(|url| {
            let body = serde_json::to_string(&json!({ "model": self.model_id }))
                .unwrap_or_else(|_| "{}".to_string());
            http_post_json(&url, "/api/show", &body, AVAILABILITY_TIMEOUT)
                .ok()
                .filter(|response| (200..300).contains(&response.status))
                .and_then(|response| serde_json::from_str::<OllamaShowResponse>(&response.body).ok())
                .is_some_and(|response| {
                    response
                        .capabilities
                        .iter()
                        .any(|capability| capability == "embedding")
                })
        });
        if let Ok(mut cache) = self.availability_cache.lock() {
            *cache = Some((Instant::now(), available));
        }
        available
    }
}

#[derive(Debug, Deserialize)]
struct OllamaEmbedResponse {
    #[serde(default)]
    embeddings: Option<Vec<Vec<f32>>>,
    #[serde(default)]
    embedding: Option<Vec<f32>>,
}

#[derive(Debug, Deserialize)]
struct OllamaShowResponse {
    #[serde(default)]
    capabilities: Vec<String>,
}

pub struct FixtureEmbedder {
    model_id: String,
    dimensions: usize,
    available: bool,
}

impl FixtureEmbedder {
    #[cfg(test)]
    pub fn new(model_id: impl Into<String>) -> Self {
        Self {
            model_id: model_id.into(),
            dimensions: CONTEXT_VECTOR_DIMS,
            available: true,
        }
    }

    #[cfg(test)]
    pub fn unavailable() -> Self {
        Self {
            model_id: "fixture-embed".to_string(),
            dimensions: CONTEXT_VECTOR_DIMS,
            available: false,
        }
    }
}

impl Default for FixtureEmbedder {
    fn default() -> Self {
        Self {
            model_id: "fixture-embed".to_string(),
            dimensions: CONTEXT_VECTOR_DIMS,
            available: true,
        }
    }
}

impl EmbeddingProvider for FixtureEmbedder {
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        Ok(texts
            .iter()
            .map(|text| fixture_embedding(text, self.dimensions))
            .collect())
    }

    fn model_id(&self) -> String {
        self.model_id.clone()
    }

    fn dimensions(&self) -> usize {
        self.dimensions
    }

    fn is_available(&self) -> bool {
        self.available
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EmbedRunSummary {
    pub selected: usize,
    pub embedded: usize,
    pub skipped_no_text: usize,
    pub skipped_wrong_dims: usize,
    pub failed: usize,
    pub cleaned_old_versions: usize,
    pub remaining: usize,
    pub duration_ms: u64,
}

impl EmbedRunSummary {
    fn empty() -> Self {
        Self {
            selected: 0,
            embedded: 0,
            skipped_no_text: 0,
            skipped_wrong_dims: 0,
            failed: 0,
            cleaned_old_versions: 0,
            remaining: 0,
            duration_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum EmbedRunStatus {
    Queued,
    Running,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EmbedRunState {
    pub run_id: String,
    pub source_id: String,
    pub status: EmbedRunStatus,
    pub started_at: u64,
    pub completed_at: Option<u64>,
    pub last_summary: Option<EmbedRunSummary>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SemanticLayerStatus {
    pub provider: String,
    pub available: bool,
    pub model_id: String,
    pub dimensions: usize,
    pub embedded_object_count: usize,
}

pub type EmbedRunRegistry = Arc<Mutex<HashMap<String, EmbedRunState>>>;

pub fn new_run_registry() -> EmbedRunRegistry {
    Arc::new(Mutex::new(HashMap::new()))
}

pub fn embedding_version(provider: &dyn EmbeddingProvider) -> String {
    format!("{}@{}", provider.model_id(), provider.dimensions())
}

pub fn configured_ollama_embedder(
    connection: &rusqlite::Connection,
) -> ContextdResult<OllamaEmbedder> {
    Ok(OllamaEmbedder::new(configured_model_id(connection)?))
}

pub fn configured_model_id(connection: &rusqlite::Connection) -> ContextdResult<String> {
    Ok(context_index::get_context_setting(connection, EMBEDDING_MODEL_SETTING)?
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(default_embedding_model))
}

pub fn embed_source(
    service: &ContextdService,
    provider: &dyn EmbeddingProvider,
    source_id: &str,
    budget: Option<usize>,
) -> ContextdResult<EmbedRunSummary> {
    let started = Instant::now();
    if let Err(error) = service.ensure_level(source_id, PermissionLevel::Content) {
        audit_embed_refusal(service, source_id, &error.message)?;
        return Err(error);
    }

    let version = embedding_version(provider);
    let budget = normalized_budget(budget);
    let mut summary = EmbedRunSummary::empty();
    let mut last_provider_error: Option<String> = None;

    {
        let index = service.index()?;
        summary.cleaned_old_versions = cleanup_old_versions(index.connection(), &version)?;
    }

    let pending = {
        let index = service.index()?;
        pending_embedding_objects(index.connection(), source_id, &version, budget)?
    };
    summary.selected = pending.len();

    for batch in pending.chunks(EMBED_BATCH_SIZE) {
        let mut texts = Vec::new();
        let mut objects = Vec::new();
        for candidate in batch {
            match embedding_text(&candidate.object, candidate.fts_text.as_deref()) {
                Some(text) => {
                    texts.push(text);
                    objects.push(candidate.object.clone());
                }
                None => summary.skipped_no_text += 1,
            }
        }
        if texts.is_empty() {
            continue;
        }

        let embeddings = match provider.embed(&texts) {
            Ok(embeddings) => embeddings,
            Err(error) => {
                summary.failed += texts.len();
                last_provider_error = Some(error);
                continue;
            }
        };

        for (object, embedding) in objects.iter().zip(embeddings.into_iter()) {
            if embedding.len() != CONTEXT_VECTOR_DIMS || provider.dimensions() != CONTEXT_VECTOR_DIMS {
                summary.skipped_wrong_dims += 1;
                continue;
            }
            let normalized = normalized_vector(embedding);
            let index = service.index()?;
            store_embedding(index.connection(), object, &normalized, provider, &version)?;
            summary.embedded += 1;
        }
    }

    {
        let index = service.index()?;
        summary.remaining = count_pending(index.connection(), source_id, &version)?;
    }
    summary.duration_ms = started.elapsed().as_millis() as u64;

    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "embed.run".to_string(),
            object_id: None,
            source_id: Some(source_id.to_string()),
            details: json!({
                "summary": summary,
                "embeddingVersion": version,
                "modelId": provider.model_id(),
                "dims": provider.dimensions(),
            }),
        },
    )?;

    if summary.embedded == 0 && summary.failed > 0 {
        return Err(ContextdError::new(format!(
            "Ollama embedding run failed for every selected object: {}",
            last_provider_error.unwrap_or_else(|| "unknown provider error".to_string())
        )));
    }

    Ok(summary)
}

pub fn semantic_status(
    connection: &rusqlite::Connection,
    provider: &dyn EmbeddingProvider,
) -> ContextdResult<SemanticLayerStatus> {
    let version = embedding_version(provider);
    Ok(SemanticLayerStatus {
        provider: "ollama".to_string(),
        available: provider.is_available(),
        model_id: provider.model_id(),
        dimensions: provider.dimensions(),
        embedded_object_count: embedded_count(connection, &version)?,
    })
}

fn audit_embed_refusal(
    service: &ContextdService,
    source_id: &str,
    reason: &str,
) -> ContextdResult<()> {
    let index = service.index()?;
    audit_log::append(
        index.connection(),
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "embed.run".to_string(),
            object_id: None,
            source_id: Some(source_id.to_string()),
            details: json!({
                "refused": true,
                "requiredLevel": PermissionLevel::Content.as_i64(),
                "reason": reason,
            }),
        },
    )
    .map(|_| ())
}

#[derive(Debug, Clone)]
struct PendingEmbeddingObject {
    object: ContextObject,
    fts_text: Option<String>,
}

fn pending_embedding_objects(
    connection: &rusqlite::Connection,
    source_id: &str,
    version: &str,
    limit: usize,
) -> ContextdResult<Vec<PendingEmbeddingObject>> {
    let mut statement = connection
        .prepare(
            "select o.json_payload, f.text_preview
             from context_objects o
             left join context_fts f on f.object_id = o.id
             left join context_vector_map current
               on current.object_id = o.id
              and current.embedding_version = ?2
             where current.object_id is null
               and (
                 json_extract(o.json_payload, '$.source.permissionScope.sourceId') = ?1
                 or json_extract(o.json_payload, '$.retrieval.rankHints.sourceId') = ?1
               )
               and (
                 json_extract(o.json_payload, '$.source.permissionScope.level') = 'content'
                 or o.extractor_version = ?3
                 or json_extract(o.json_payload, '$.freshness.extractionVersion') = ?3
               )
               and (
                 length(coalesce(o.text_preview, '')) > 0
                 or length(coalesce(f.text_preview, '')) > 0
                 or length(coalesce(o.summary, '')) > 0
               )
             order by coalesce(o.modified_at, o.indexed_at) desc, o.title asc
             limit ?4",
        )
        .map_err(sqlite_error("could not prepare pending embedding query"))?;
    let rows = statement
        .query_map(
            params![source_id, version, CONTENT_EXTRACTOR_VERSION, limit as i64],
            |row| {
                let payload = row.get::<_, String>(0)?;
                let object = serde_json::from_str::<ContextObject>(&payload).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        0,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                Ok(PendingEmbeddingObject {
                    object,
                    fts_text: row.get(1)?,
                })
            },
        )
        .map_err(sqlite_error("could not query pending embedding rows"))?;

    let mut objects = Vec::new();
    for row in rows {
        objects.push(row.map_err(sqlite_error("could not read pending embedding row"))?);
    }
    Ok(objects)
}

fn count_pending(
    connection: &rusqlite::Connection,
    source_id: &str,
    version: &str,
) -> ContextdResult<usize> {
    connection
        .query_row(
            "select count(*)
             from context_objects o
             left join context_fts f on f.object_id = o.id
             left join context_vector_map current
               on current.object_id = o.id
              and current.embedding_version = ?2
             where current.object_id is null
               and (
                 json_extract(o.json_payload, '$.source.permissionScope.sourceId') = ?1
                 or json_extract(o.json_payload, '$.retrieval.rankHints.sourceId') = ?1
               )
               and (
                 json_extract(o.json_payload, '$.source.permissionScope.level') = 'content'
                 or o.extractor_version = ?3
                 or json_extract(o.json_payload, '$.freshness.extractionVersion') = ?3
               )
               and (
                 length(coalesce(o.text_preview, '')) > 0
                 or length(coalesce(f.text_preview, '')) > 0
                 or length(coalesce(o.summary, '')) > 0
               )",
            params![source_id, version, CONTENT_EXTRACTOR_VERSION],
            |row| row.get::<_, i64>(0),
        )
        .map(|count| count as usize)
        .map_err(sqlite_error("could not count pending embedding rows"))
}

fn cleanup_old_versions(
    connection: &rusqlite::Connection,
    current_version: &str,
) -> ContextdResult<usize> {
    let mut statement = connection
        .prepare(
            "select object_id
             from context_vector_map
             where embedding_version != ?1
             order by embedded_at asc
             limit ?2",
        )
        .map_err(sqlite_error("could not prepare old embedding cleanup query"))?;
    let rows = statement
        .query_map(params![current_version, MODEL_CLEANUP_BUDGET as i64], |row| {
            row.get::<_, String>(0)
        })
        .map_err(sqlite_error("could not query old embedding rows"))?;
    let mut object_ids = Vec::new();
    for row in rows {
        object_ids.push(row.map_err(sqlite_error("could not read old embedding row"))?);
    }
    context_index::delete_embedding_rows_for_object_ids(connection, &object_ids)
}

fn store_embedding(
    connection: &rusqlite::Connection,
    object: &ContextObject,
    embedding: &[f32],
    provider: &dyn EmbeddingProvider,
    version: &str,
) -> ContextdResult<()> {
    context_index::delete_embedding_rows_for_object_ids(connection, &[object.id.clone()])?;
    let vector_rowid = next_vector_rowid(connection)?;
    let embedding_json = vector_to_json(embedding);
    connection
        .execute(
            "insert into context_vectors(rowid, embedding)
             values (?1, vec_f32(?2))",
            params![vector_rowid, embedding_json],
        )
        .map_err(sqlite_error("could not insert context vector row"))?;
    let embedded_at = epoch_ms();
    connection
        .execute(
            "insert into context_vector_map
             (object_id, vector_rowid, embedding_version, model_id, dims, embedded_at)
             values (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                &object.id,
                vector_rowid,
                version,
                provider.model_id(),
                provider.dimensions() as i64,
                embedded_at as i64,
            ],
        )
        .map_err(sqlite_error("could not insert context vector mapping"))?;
    let embedding_id = format!("context_vectors:{vector_rowid}");
    connection
        .execute(
            "update context_objects
             set json_payload = json_set(
               json_set(json_payload, '$.freshness.embeddingVersion', ?2),
               '$.retrieval.embeddingIds',
               json_array(?3)
             )
             where id = ?1",
            params![&object.id, version, embedding_id],
        )
        .map_err(sqlite_error("could not update context object embedding freshness"))?;
    Ok(())
}

fn embedded_count(connection: &rusqlite::Connection, version: &str) -> ContextdResult<usize> {
    connection
        .query_row(
            "select count(*) from context_vector_map where embedding_version = ?1",
            params![version],
            |row| row.get::<_, i64>(0),
        )
        .map(|count| count as usize)
        .map_err(sqlite_error("could not count embedded context vectors"))
}

fn next_vector_rowid(connection: &rusqlite::Connection) -> ContextdResult<i64> {
    connection
        .query_row(
            "select coalesce(max(vector_rowid), 0) + 1 from context_vector_map",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(sqlite_error("could not allocate context vector rowid"))
}

fn embedding_text(object: &ContextObject, fts_text: Option<&str>) -> Option<String> {
    let body = object
        .text_preview
        .as_deref()
        .or_else(|| object.summary.as_deref())
        .or(fts_text)
        .map(str::trim)
        .filter(|text| !text.is_empty())?;
    let text = format!("{}\n{}", object.title.trim(), body);
    Some(truncate_chars(&text, MAX_EMBED_TEXT_CHARS))
}

fn normalized_budget(budget: Option<usize>) -> usize {
    budget
        .unwrap_or(DEFAULT_EMBED_BUDGET)
        .clamp(1, MAX_EMBED_BUDGET)
}

fn default_embedding_model() -> String {
    std::env::var(EMBEDDING_MODEL_ENV)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_EMBEDDING_MODEL.to_string())
}

fn normalized_vector(mut vector: Vec<f32>) -> Vec<f32> {
    let norm = vector
        .iter()
        .map(|value| (*value as f64) * (*value as f64))
        .sum::<f64>()
        .sqrt();
    if norm > f64::EPSILON {
        for value in &mut vector {
            *value = (*value as f64 / norm) as f32;
        }
    }
    vector
}

pub(crate) fn vector_to_json(vector: &[f32]) -> String {
    let mut output = String::with_capacity(vector.len() * 8);
    output.push('[');
    for (index, value) in vector.iter().enumerate() {
        if index > 0 {
            output.push(',');
        }
        output.push_str(&format!("{value:.8}"));
    }
    output.push(']');
    output
}

fn truncate_chars(value: &str, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

#[derive(Debug, Clone)]
struct ParsedHttpUrl {
    host: String,
    port: u16,
    path_prefix: String,
}

impl ParsedHttpUrl {
    fn parse(value: &str) -> Result<Self, String> {
        let trimmed = value.trim().trim_end_matches('/');
        let without_scheme = trimmed
            .strip_prefix("http://")
            .ok_or_else(|| "Ollama embedding endpoint must use http://".to_string())?;
        let (authority, path_prefix) = without_scheme
            .split_once('/')
            .map(|(authority, path)| (authority, format!("/{path}")))
            .unwrap_or((without_scheme, String::new()));
        let (host, port) = authority
            .rsplit_once(':')
            .and_then(|(host, port)| port.parse::<u16>().ok().map(|port| (host, port)))
            .unwrap_or((authority, 80));
        if host.trim().is_empty() {
            return Err("Ollama embedding endpoint host was empty".to_string());
        }
        Ok(Self {
            host: host.to_string(),
            port,
            path_prefix,
        })
    }

    fn first_socket_addr(&self) -> Result<SocketAddr, String> {
        (self.host.as_str(), self.port)
            .to_socket_addrs()
            .map_err(|error| format!("could not resolve Ollama host {}: {error}", self.host))?
            .next()
            .ok_or_else(|| format!("Ollama host {} resolved no addresses", self.host))
    }
}

struct HttpResponse {
    status: u16,
    body: String,
}

fn http_post_json(
    url: &ParsedHttpUrl,
    path: &str,
    body: &str,
    timeout: Duration,
) -> Result<HttpResponse, String> {
    let addr = url.first_socket_addr()?;
    let mut stream = TcpStream::connect_timeout(&addr, AVAILABILITY_TIMEOUT)
        .map_err(|_| "Ollama is not reachable on this Mac".to_string())?;
    stream
        .set_read_timeout(Some(timeout))
        .map_err(|error| format!("could not set Ollama read timeout: {error}"))?;
    stream
        .set_write_timeout(Some(timeout))
        .map_err(|error| format!("could not set Ollama write timeout: {error}"))?;

    let request_path = format!("{}{}", url.path_prefix, path);
    let request = format!(
        "POST {request_path} HTTP/1.1\r\nHost: {}:{}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        url.host,
        url.port,
        body.as_bytes().len(),
        body
    );
    stream
        .write_all(request.as_bytes())
        .map_err(|error| format!("could not write Ollama embedding request: {error}"))?;

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|error| format!("could not read Ollama embedding response: {error}"))?;
    let response = String::from_utf8_lossy(&raw);
    let (headers, encoded_body) = response
        .split_once("\r\n\r\n")
        .ok_or_else(|| "Ollama embedding response was not valid HTTP".to_string())?;
    let status = headers
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or_else(|| "Ollama embedding response did not include an HTTP status".to_string())?;
    let body = if headers.lines().any(|line| {
        line.split_once(':').is_some_and(|(name, value)| {
            name.trim().eq_ignore_ascii_case("transfer-encoding")
                && value
                    .split(',')
                    .any(|encoding| encoding.trim().eq_ignore_ascii_case("chunked"))
        })
    }) {
        decode_chunked_body(encoded_body.as_bytes())?
    } else {
        encoded_body.as_bytes().to_vec()
    };
    let body = String::from_utf8(body)
        .map_err(|error| format!("Ollama embedding response body was not UTF-8: {error}"))?;
    Ok(HttpResponse { status, body })
}

fn decode_chunked_body(encoded: &[u8]) -> Result<Vec<u8>, String> {
    let mut cursor = 0usize;
    let mut decoded = Vec::new();

    loop {
        let size_line_end = find_crlf(encoded, cursor)
            .ok_or_else(|| "Ollama chunked response was missing a chunk size terminator".to_string())?;
        let size_line = std::str::from_utf8(&encoded[cursor..size_line_end])
            .map_err(|_| "Ollama chunk size was not UTF-8".to_string())?;
        let size_hex = size_line.split(';').next().unwrap_or_default().trim();
        let chunk_size = usize::from_str_radix(size_hex, 16)
            .map_err(|_| format!("Ollama chunk size was invalid: {size_hex}"))?;
        cursor = size_line_end + 2;

        if chunk_size == 0 {
            return Ok(decoded);
        }
        let chunk_end = cursor
            .checked_add(chunk_size)
            .filter(|end| *end <= encoded.len())
            .ok_or_else(|| "Ollama chunked response ended before the chunk payload".to_string())?;
        decoded.extend_from_slice(&encoded[cursor..chunk_end]);
        cursor = chunk_end;
        if encoded.get(cursor..cursor + 2) != Some(b"\r\n") {
            return Err("Ollama chunked response was missing a payload terminator".to_string());
        }
        cursor += 2;
    }
}

fn find_crlf(bytes: &[u8], start: usize) -> Option<usize> {
    bytes
        .get(start..)?
        .windows(2)
        .position(|window| window == b"\r\n")
        .map(|offset| start + offset)
}

fn fixture_embedding(text: &str, dimensions: usize) -> Vec<f32> {
    let mut vector = vec![0.0_f32; dimensions];
    for token in tokenize(text) {
        let canonical = canonical_fixture_token(&token);
        let index = stable_hash(canonical) % dimensions;
        vector[index] += 1.0;
    }
    normalized_vector(vector)
}

fn tokenize(value: &str) -> Vec<String> {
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

fn canonical_fixture_token(token: &str) -> &str {
    match token {
        "cost" | "costs" | "price" | "prices" | "pricing" | "budget" | "budgets"
        | "funding" | "sponsor" | "sponsors" | "sponsorship" | "estimate" | "estimates" => {
            "pricing"
        }
        "conference" | "event" | "summit" | "meetup" => "conference",
        "proposal" | "pitch" | "deck" | "slides" => "deck",
        "agenda" | "schedule" | "program" => "agenda",
        "trip" | "travel" | "journey" => "travel",
        _ => token,
    }
}

fn stable_hash(value: &str) -> usize {
    let mut hasher = StableHasher(0xcbf29ce484222325);
    value.hash(&mut hasher);
    hasher.finish() as usize
}

struct StableHasher(u64);

impl Hasher for StableHasher {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.0 ^= *byte as u64;
            self.0 = self.0.wrapping_mul(0x100000001b3);
        }
    }
}

pub(crate) fn set_run_state(
    registry: &EmbedRunRegistry,
    source_id: &str,
    update: impl FnOnce(Option<EmbedRunState>) -> EmbedRunState,
) -> ContextdResult<()> {
    let mut registry = registry.lock().map_err(|_| {
        ContextdError::retryable("contextd embedding run registry lock was poisoned")
    })?;
    let previous = registry.remove(source_id);
    registry.insert(source_id.to_string(), update(previous));
    Ok(())
}

impl ContextdService {
    pub fn start_embed_source(
        &self,
        source_id: String,
        budget: Option<usize>,
    ) -> ContextdResult<String> {
        if let Err(error) = self.ensure_level(&source_id, PermissionLevel::Content) {
            let _ = audit_embed_refusal(self, &source_id, &error.message);
            return Err(error);
        }
        let run_id = new_id("embed-run");
        let db_path = self.index_path().ok_or_else(|| {
            ContextdError::new("background embedding requires a file-backed context index")
        })?;
        let previous_summary = {
            let registry = self.embed_runs()?;
            match registry.get(&source_id) {
                Some(state)
                    if matches!(state.status, EmbedRunStatus::Queued | EmbedRunStatus::Running) =>
                {
                    return Err(ContextdError::retryable(format!(
                        "embedding run is already active for source {source_id}"
                    )));
                }
                Some(state) => state.last_summary.clone(),
                None => None,
            }
        };

        let provider = {
            let index = self.index()?;
            configured_ollama_embedder(index.connection())?
        };
        if !provider.is_available() {
            let summary = EmbedRunSummary::empty();
            let now = epoch_ms();
            {
                let mut registry = self.embed_runs()?;
                registry.insert(
                    source_id.clone(),
                    EmbedRunState {
                        run_id: run_id.clone(),
                        source_id: source_id.clone(),
                        status: EmbedRunStatus::Completed,
                        started_at: now,
                        completed_at: Some(now),
                        last_summary: Some(summary.clone()),
                        error: None,
                    },
                );
            }
            let index = self.index()?;
            audit_log::append(
                index.connection(),
                AuditEventInput {
                    actor: "contextd".to_string(),
                    action: "embed.run".to_string(),
                    object_id: None,
                    source_id: Some(source_id),
                    details: json!({
                        "skipped": true,
                        "reason": "ollama-unavailable",
                        "summary": summary,
                    }),
                },
            )?;
            return Ok(run_id);
        }

        let queued_state = EmbedRunState {
            run_id: run_id.clone(),
            source_id: source_id.clone(),
            status: EmbedRunStatus::Queued,
            started_at: epoch_ms(),
            completed_at: None,
            last_summary: previous_summary,
            error: None,
        };
        {
            let mut registry = self.embed_runs()?;
            registry.insert(source_id.clone(), queued_state);
        }

        let thread_model_id = provider.model_id();
        let registry = Arc::clone(&self.embed_run_registry);
        let thread_source_id = source_id.clone();
        let thread_run_id = run_id.clone();
        thread::spawn(move || {
            let _ = set_run_state(&registry, &thread_source_id, |previous| EmbedRunState {
                run_id: thread_run_id.clone(),
                source_id: thread_source_id.clone(),
                status: EmbedRunStatus::Running,
                started_at: previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or_else(epoch_ms),
                completed_at: None,
                last_summary: previous.and_then(|state| state.last_summary),
                error: None,
            });

            let provider = OllamaEmbedder::new(thread_model_id);
            let result = ContextdService::open(db_path)
                .and_then(|service| embed_source(&service, &provider, &thread_source_id, budget));
            let completed_at = epoch_ms();
            let final_run_id = thread_run_id.clone();
            let final_source_id = thread_source_id.clone();
            let _ = set_run_state(&registry, &thread_source_id, move |previous| {
                let started_at = previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or(completed_at);
                match result {
                    Ok(summary) => EmbedRunState {
                        run_id: final_run_id.clone(),
                        source_id: final_source_id.clone(),
                        status: EmbedRunStatus::Completed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: Some(summary),
                        error: None,
                    },
                    Err(error) => EmbedRunState {
                        run_id: final_run_id,
                        source_id: final_source_id,
                        status: EmbedRunStatus::Failed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: previous.and_then(|state| state.last_summary),
                        error: Some(error.message),
                    },
                }
            });
        });

        Ok(run_id)
    }

    pub fn get_embed_status(&self, source_id: String) -> ContextdResult<Option<EmbedRunState>> {
        self.ensure_level(&source_id, PermissionLevel::Content)?;
        let registry = self.embed_runs()?;
        Ok(registry.get(&source_id).cloned())
    }

    pub fn get_semantic_status(&self) -> ContextdResult<SemanticLayerStatus> {
        let index = self.index()?;
        let provider = configured_ollama_embedder(index.connection())?;
        semantic_status(index.connection(), &provider)
    }

    pub fn set_embedding_model(&self, model_id: Option<String>) -> ContextdResult<SemanticLayerStatus> {
        let model_id = model_id
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(default_embedding_model);
        let index = self.index()?;
        context_index::upsert_context_setting(
            index.connection(),
            EMBEDDING_MODEL_SETTING,
            &model_id,
            epoch_ms(),
        )?;
        let provider = OllamaEmbedder::new(model_id);
        semantic_status(index.connection(), &provider)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::{
        upsert_context_object, ContextObjectFreshness, ContextObjectPrivacy,
        ContextObjectProvenance, ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
    };
    use crate::contextd::permission_ledger::{self, PermissionGrantRequest};
    use crate::contextd::source_registry::{self, SourceInput};
    use serde_json::json;

    const SOURCE_ID: &str = "source-fixture";

    struct FailingEmbedder;

    impl EmbeddingProvider for FailingEmbedder {
        fn embed(&self, _texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
            Err("fixture transport failure".to_string())
        }

        fn model_id(&self) -> String {
            "fixture-failing".to_string()
        }
    }

    #[test]
    fn decodes_chunked_ollama_json_responses() {
        let encoded = b"6\r\n{\"embe\r\n7\r\nddings\"\r\n4\r\n:[]}\r\n0\r\n\r\n";
        let decoded = decode_chunked_body(encoded).expect("chunked response should decode");

        assert_eq!(String::from_utf8(decoded).expect("decoded body should be UTF-8"), "{\"embeddings\":[]}");
    }

    #[test]
    fn rejects_truncated_chunked_responses() {
        let result = decode_chunked_body(b"8\r\nshort\r\n0\r\n\r\n");

        assert!(result.is_err());
    }

    #[test]
    fn level_three_gate_refuses_and_audits_below_content() {
        let service = fixture_service(PermissionLevel::Preview);
        insert_fixture_object(&service, "ctx-a", "Pricing Notes", "sponsor pricing overview", 1);

        let result = embed_source(&service, &FixtureEmbedder::default(), SOURCE_ID, Some(10));

        assert!(result.is_err());
        let events = audit_log::query_recent(
            service.index().expect("index should lock").connection(),
            10,
        )
        .expect("audit should query");
        let event = events
            .iter()
            .find(|event| event.action == "embed.run")
            .expect("embed refusal should be audited");
        assert_eq!(event.details["refused"].as_bool(), Some(true));
    }

    #[test]
    fn embed_run_versions_rows_and_noops_on_rerun() {
        let service = fixture_service(PermissionLevel::Content);
        insert_fixture_object(&service, "ctx-a", "Pricing Notes", "sponsor pricing overview", 1);
        insert_fixture_object(&service, "ctx-b", "Travel Notes", "flight hotel checklist", 2);

        let provider = FixtureEmbedder::new("fixture-v1");
        let first = embed_source(&service, &provider, SOURCE_ID, Some(10)).expect("embed should run");
        let second = embed_source(&service, &provider, SOURCE_ID, Some(10)).expect("rerun should run");

        assert_eq!(first.embedded, 2);
        assert_eq!(first.remaining, 0);
        assert_eq!(second.embedded, 0);
        assert_eq!(
            embedded_count(
                service.index().expect("index should lock").connection(),
                &embedding_version(&provider)
            )
            .expect("count should run"),
            2
        );
        let object = context_index::get_context_object_by_id(
            service.index().expect("index should lock").connection(),
            "ctx-a",
        )
        .expect("object lookup should run")
        .expect("object should exist");
        assert_eq!(
            object.freshness.embedding_version.as_deref(),
            Some("fixture-v1@768")
        );
    }

    #[test]
    fn embed_run_respects_budget() {
        let service = fixture_service(PermissionLevel::Content);
        insert_fixture_object(&service, "ctx-a", "A", "pricing", 1);
        insert_fixture_object(&service, "ctx-b", "B", "travel", 2);

        let provider = FixtureEmbedder::default();
        let summary = embed_source(&service, &provider, SOURCE_ID, Some(1)).expect("embed should run");

        assert_eq!(summary.selected, 1);
        assert_eq!(summary.embedded, 1);
        assert_eq!(summary.remaining, 1);
    }

    #[test]
    fn embed_run_fails_instead_of_reporting_false_green_when_every_batch_fails() {
        let service = fixture_service(PermissionLevel::Content);
        insert_fixture_object(&service, "ctx-a", "A", "pricing", 1);

        let error = embed_source(&service, &FailingEmbedder, SOURCE_ID, Some(10))
            .expect_err("an all-failed provider run must fail");

        assert!(error.message.contains("fixture transport failure"));
    }

    #[test]
    fn content_invalidation_clears_embedding_row() {
        let service = fixture_service(PermissionLevel::Content);
        insert_fixture_object(&service, "ctx-a", "Pricing Notes", "sponsor pricing overview", 1);
        let provider = FixtureEmbedder::default();
        embed_source(&service, &provider, SOURCE_ID, Some(10)).expect("embed should run");

        {
            let index = service.index().expect("index should lock");
            context_index::mark_context_object_stale_after(index.connection(), "ctx-a", 42)
                .expect("stale mark should clear embedding");
        }

        assert_eq!(
            embedded_count(
                service.index().expect("index should lock").connection(),
                &embedding_version(&provider)
            )
            .expect("count should run"),
            0
        );
        let summary = embed_source(&service, &provider, SOURCE_ID, Some(10)).expect("re-embed should run");
        assert_eq!(summary.embedded, 1);
    }

    fn fixture_service(level: PermissionLevel) -> ContextdService {
        let service = ContextdService::in_memory();
        {
            let mut index = service.index().expect("index should lock");
            source_registry::upsert_source(
                index.connection(),
                SourceInput {
                    id: Some(SOURCE_ID.to_string()),
                    adapter: "finder".to_string(),
                    label: "Fixture".to_string(),
                    kind: "local".to_string(),
                    root_uri: Some("/tmp/fixture".to_string()),
                    health: "available".to_string(),
                    config: json!({}),
                },
            )
            .expect("source should insert");
            permission_ledger::grant(
                index.connection_mut(),
                PermissionGrantRequest {
                    source_id: SOURCE_ID.to_string(),
                    level,
                    scope: json!({ "fixture": true }),
                    granted_via: Some("unit-test".to_string()),
                },
            )
            .expect("grant should insert");
        }
        service
    }

    fn insert_fixture_object(
        service: &ContextdService,
        id: &str,
        title: &str,
        text: &str,
        modified_at: u64,
    ) {
        let object = ContextObject {
            id: id.to_string(),
            kind: "file".to_string(),
            source: ContextObjectSource {
                adapter: "finder".to_string(),
                external_id: format!("/tmp/{id}.txt"),
                uri: Some(format!("file:///tmp/{id}.txt")),
                permission_scope: json!({
                    "sourceId": SOURCE_ID,
                    "level": "content",
                }),
            },
            title: title.to_string(),
            text_preview: Some(text.to_string()),
            summary: None,
            time: ContextObjectTime {
                created_at: None,
                modified_at: Some(modified_at),
                last_used_at: None,
                event_start: None,
                event_end: None,
            },
            entities: json!({}),
            media: json!({}),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: vec![title.to_string(), text.to_string()],
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "sourceId": SOURCE_ID,
                    "extension": "txt",
                }),
                confidence: 1.0,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "low".to_string(),
                local_only: true,
                redaction_policy: "local-only".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: modified_at,
                extractor_version: CONTENT_EXTRACTOR_VERSION.to_string(),
                evidence: Vec::new(),
            },
            freshness: ContextObjectFreshness {
                source_updated_at: Some(modified_at),
                indexed_at: modified_at,
                extraction_version: CONTENT_EXTRACTOR_VERSION.to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(modified_at),
            },
        };

        let mut index = service.index().expect("index should lock");
        upsert_context_object(index.connection_mut(), object, &[text.to_string()])
            .expect("object should upsert");
    }
}
