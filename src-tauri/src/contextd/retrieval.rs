use super::audit_log::{self, AuditEventInput};
use super::context_index::{self, ContextEvidence, ContextObject};
use super::embeddings::{self, EmbeddingProvider};
use super::{epoch_ms, ContextdResult, ContextdService};
use rusqlite::types::{Type, Value as SqlValue};
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::Path;

/// Hybrid retrieval scoring constants for WP2.5.
///
/// Formula:
/// `score = 0.50 * lexical + 0.25 * recency_decay(modified_at)
///        + 0.15 * used_decay(last_used_at)
///        + 0.35 * semantic_similarity
///        - 1.00 * sensitivity_penalty - 1.00 * staleness_penalty`.
/// Recency and usage use an exponential 14-day half-life. Sensitivity penalties
/// are low=0.00, medium=0.05, high=0.15. Stale objects subtract 0.10 after
/// `freshness.staleAfter`.
const WEIGHT_LEXICAL: f64 = 0.50;
const WEIGHT_RECENCY: f64 = 0.25;
const WEIGHT_USED: f64 = 0.15;
pub(crate) const W_SEMANTIC: f64 = 0.35;
const WEIGHT_SENSITIVITY: f64 = 1.00;
const WEIGHT_STALENESS: f64 = 1.00;
const HALF_LIFE_MS: f64 = 14.0 * 24.0 * 60.0 * 60.0 * 1000.0;
const SENSITIVITY_MEDIUM_PENALTY: f64 = 0.05;
const SENSITIVITY_HIGH_PENALTY: f64 = 0.15;
const STALENESS_PENALTY: f64 = 0.10;
const DEFAULT_LIMIT: usize = 25;
const MAX_LIMIT: usize = 100;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextQuery {
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub kinds: Vec<String>,
    #[serde(default)]
    pub extensions: Vec<String>,
    #[serde(default)]
    pub source_ids: Vec<String>,
    #[serde(default)]
    pub modified_after: Option<u64>,
    #[serde(default)]
    pub modified_before: Option<u64>,
    #[serde(default)]
    pub used_after: Option<u64>,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

impl Default for ContextQuery {
    fn default() -> Self {
        Self {
            text: None,
            kinds: Vec::new(),
            extensions: Vec::new(),
            source_ids: Vec::new(),
            modified_after: None,
            modified_before: None,
            used_after: None,
            limit: DEFAULT_LIMIT,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RankedResult {
    pub object: ContextObject,
    pub score: f64,
    pub evidence: Vec<ContextEvidence>,
}

struct SearchCandidate {
    object: ContextObject,
    bm25_rank: Option<f64>,
    snippet: Option<String>,
    semantic_similarity: Option<f64>,
}

struct FtsQuery {
    match_query: String,
    terms: Vec<String>,
}

enum TextMode {
    MetadataOnly,
    Fts(FtsQuery),
    NoMatches,
}

pub fn search(connection: &Connection, query: ContextQuery) -> ContextdResult<Vec<RankedResult>> {
    search_internal(connection, query, epoch_ms(), true, None)
}

pub fn search_with_semantic(
    connection: &Connection,
    query: ContextQuery,
    provider: &dyn EmbeddingProvider,
) -> ContextdResult<Vec<RankedResult>> {
    search_internal(connection, query, epoch_ms(), true, Some(provider))
}

#[cfg(test)]
pub(crate) fn search_at(
    connection: &Connection,
    query: ContextQuery,
    now_ms: u64,
) -> ContextdResult<Vec<RankedResult>> {
    search_internal(connection, query, now_ms, false, None)
}

fn search_internal(
    connection: &Connection,
    query: ContextQuery,
    now_ms: u64,
    verify_on_access: bool,
    semantic_provider: Option<&dyn EmbeddingProvider>,
) -> ContextdResult<Vec<RankedResult>> {
    let limit = bounded_limit(query.limit);
    let text_mode = text_mode(query.text.as_deref());
    if matches!(text_mode, TextMode::NoMatches) {
        return Ok(Vec::new());
    }

    let mut candidates = query_candidates(connection, &query, &text_mode)?;
    if let Some(provider) = semantic_provider.filter(|provider| provider.is_available()) {
        merge_semantic_candidates(
            &mut candidates,
            semantic_candidates_for_query(connection, provider, &query, limit)?,
        );
    }
    let mut ranked = rank_candidates(candidates, &text_mode, now_ms);
    ranked.sort_by(|left, right| {
        right
            .score
            .total_cmp(&left.score)
            .then_with(|| {
                right
                    .object
                    .time
                    .modified_at
                    .unwrap_or(0)
                    .cmp(&left.object.time.modified_at.unwrap_or(0))
            })
            .then_with(|| left.object.title.cmp(&right.object.title))
            .then_with(|| left.object.id.cmp(&right.object.id))
    });
    ranked.truncate(limit);
    if verify_on_access {
        verify_ranked_results_on_access(connection, ranked, now_ms)
    } else {
        Ok(ranked)
    }
}

impl ContextdService {
    pub fn search(&self, query: ContextQuery) -> ContextdResult<Vec<RankedResult>> {
        let index = self.index()?;
        let provider = embeddings::configured_ollama_embedder(index.connection())?;
        if provider.is_available() {
            match search_with_semantic(index.connection(), query.clone(), &provider) {
                Ok(results) => Ok(results),
                Err(error) => {
                    audit_log::append(
                        index.connection(),
                        AuditEventInput {
                            actor: "contextd".to_string(),
                            action: "semantic.search.skipped".to_string(),
                            object_id: None,
                            source_id: None,
                            details: json!({
                                "reason": error.message,
                                "queryText": query.text,
                            }),
                        },
                    )?;
                    search(index.connection(), query)
                }
            }
        } else {
            audit_log::append(
                index.connection(),
                AuditEventInput {
                    actor: "contextd".to_string(),
                    action: "semantic.search.skipped".to_string(),
                    object_id: None,
                    source_id: None,
                    details: json!({
                        "reason": "provider-unavailable",
                        "queryText": query.text,
                    }),
                },
            )?;
            search(index.connection(), query)
        }
    }
}

fn query_candidates(
    connection: &Connection,
    query: &ContextQuery,
    text_mode: &TextMode,
) -> ContextdResult<Vec<SearchCandidate>> {
    let mut params = Vec::new();
    let mut sql = match text_mode {
        TextMode::Fts(fts_query) => {
            params.push(SqlValue::Text(fts_query.match_query.clone()));
            "select o.json_payload,
                    bm25(context_fts, 0.0, 4.0, 1.0, 1.5) as bm25_rank,
                    snippet(context_fts, -1, '[', ']', '...', 18) as match_snippet
             from context_fts
             join context_objects o on o.id = context_fts.object_id
             where context_fts match ?"
                .to_string()
        }
        TextMode::MetadataOnly => {
            "select o.json_payload,
                    cast(null as real) as bm25_rank,
                    cast(null as text) as match_snippet
             from context_objects o
             where 1 = 1"
                .to_string()
        }
        TextMode::NoMatches => return Ok(Vec::new()),
    };

    append_filters(&mut sql, &mut params, query);

    let mut statement = connection
        .prepare(&sql)
        .map_err(context_index::sqlite_error("could not prepare context retrieval query"))?;
    let rows = statement
        .query_map(params_from_iter(params.iter()), row_to_candidate)
        .map_err(context_index::sqlite_error("could not query context retrieval rows"))?;

    let mut candidates = Vec::new();
    for row in rows {
        candidates.push(row.map_err(context_index::sqlite_error(
            "could not read context retrieval row",
        ))?);
    }
    Ok(candidates)
}

pub fn semantic_search(
    connection: &Connection,
    provider: &dyn EmbeddingProvider,
    query_text: &str,
    limit: usize,
) -> ContextdResult<Vec<(String, f64)>> {
    let query_text = query_text.trim();
    if query_text.is_empty() || provider.dimensions() != context_index::CONTEXT_VECTOR_DIMS {
        return Ok(Vec::new());
    }
    let embeddings = provider
        .embed(&[query_text.to_string()])
        .map_err(|error| super::ContextdError::retryable(format!("semantic embedding failed: {error}")))?;
    let Some(query_embedding) = embeddings.first() else {
        return Ok(Vec::new());
    };
    if query_embedding.len() != context_index::CONTEXT_VECTOR_DIMS {
        return Ok(Vec::new());
    }

    let version = embeddings::embedding_version(provider);
    let vector_json = embeddings::vector_to_json(query_embedding);
    let bounded_limit = bounded_limit(limit);
    let mut statement = connection
        .prepare(
            "select m.object_id, v.distance
             from context_vectors v
             join context_vector_map m on m.vector_rowid = v.rowid
             where v.embedding match vec_f32(?1)
               and v.k = ?2
               and m.embedding_version = ?3
             order by v.distance
             limit ?2",
        )
        .map_err(context_index::sqlite_error("could not prepare semantic vector query"))?;
    let rows = statement
        .query_map(params_from_iter(
            [
                SqlValue::Text(vector_json),
                SqlValue::Integer(bounded_limit as i64),
                SqlValue::Text(version),
            ]
            .iter(),
        ), |row| {
            let object_id = row.get::<_, String>(0)?;
            let distance = row.get::<_, f64>(1)?;
            Ok((object_id, distance_to_similarity(distance)))
        })
        .map_err(context_index::sqlite_error("could not query semantic vector rows"))?;

    let mut results = Vec::new();
    for row in rows {
        results.push(row.map_err(context_index::sqlite_error(
            "could not read semantic vector row",
        ))?);
    }
    Ok(results)
}

fn semantic_candidates_for_query(
    connection: &Connection,
    provider: &dyn EmbeddingProvider,
    query: &ContextQuery,
    limit: usize,
) -> ContextdResult<Vec<SearchCandidate>> {
    let Some(text) = query
        .text
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
    else {
        return Ok(Vec::new());
    };
    let mut candidates = Vec::new();
    for (object_id, similarity) in semantic_search(connection, provider, text, limit.saturating_mul(3))? {
        let Some(object) = context_index::get_context_object_by_id(connection, &object_id)? else {
            continue;
        };
        if !object_matches_query(&object, query) {
            continue;
        }
        candidates.push(SearchCandidate {
            object,
            bm25_rank: None,
            snippet: None,
            semantic_similarity: Some(similarity),
        });
        if candidates.len() >= limit {
            break;
        }
    }
    Ok(candidates)
}

fn merge_semantic_candidates(
    candidates: &mut Vec<SearchCandidate>,
    semantic_candidates: Vec<SearchCandidate>,
) {
    for semantic in semantic_candidates {
        if let Some(existing) = candidates
            .iter_mut()
            .find(|candidate| candidate.object.id == semantic.object.id)
        {
            existing.semantic_similarity = semantic.semantic_similarity;
        } else {
            candidates.push(semantic);
        }
    }
}

fn append_filters(sql: &mut String, params: &mut Vec<SqlValue>, query: &ContextQuery) {
    let kinds = normalized_values(&query.kinds);
    append_in_filter(sql, params, "o.kind", &kinds);

    let extensions = query
        .extensions
        .iter()
        .filter_map(|extension| normalize_extension(extension))
        .collect::<Vec<_>>();
    append_in_filter(sql, params, "o.extension", &extensions);

    let source_ids = normalized_values(&query.source_ids);
    if !source_ids.is_empty() {
        let placeholders = placeholders(source_ids.len());
        sql.push_str(" and (json_extract(o.json_payload, '$.source.permissionScope.sourceId') in (");
        sql.push_str(&placeholders);
        sql.push_str(") or json_extract(o.json_payload, '$.retrieval.rankHints.sourceId') in (");
        sql.push_str(&placeholders);
        sql.push_str("))");
        for source_id in &source_ids {
            params.push(SqlValue::Text(source_id.clone()));
        }
        for source_id in &source_ids {
            params.push(SqlValue::Text(source_id.clone()));
        }
    }

    if let Some(modified_after) = query.modified_after {
        sql.push_str(" and (o.modified_at >= ? or (o.kind = 'event' and o.event_start >= ?))");
        params.push(SqlValue::Integer(modified_after as i64));
        params.push(SqlValue::Integer(modified_after as i64));
    }
    if let Some(modified_before) = query.modified_before {
        sql.push_str(" and (o.modified_at <= ? or (o.kind = 'event' and o.event_start <= ?))");
        params.push(SqlValue::Integer(modified_before as i64));
        params.push(SqlValue::Integer(modified_before as i64));
    }
    if let Some(used_after) = query.used_after {
        sql.push_str(" and o.last_used_at >= ?");
        params.push(SqlValue::Integer(used_after as i64));
    }
}

fn append_in_filter(
    sql: &mut String,
    params: &mut Vec<SqlValue>,
    column: &str,
    values: &[String],
) {
    if values.is_empty() {
        return;
    }

    sql.push_str(" and ");
    sql.push_str(column);
    sql.push_str(" in (");
    sql.push_str(&placeholders(values.len()));
    sql.push(')');
    for value in values {
        params.push(SqlValue::Text(value.clone()));
    }
}

fn placeholders(count: usize) -> String {
    std::iter::repeat("?")
        .take(count)
        .collect::<Vec<_>>()
        .join(", ")
}

fn row_to_candidate(row: &rusqlite::Row<'_>) -> rusqlite::Result<SearchCandidate> {
    let json_payload = row.get::<_, String>(0)?;
    let object = serde_json::from_str::<ContextObject>(&json_payload)
        .map_err(|error| rusqlite::Error::FromSqlConversionFailure(0, Type::Text, Box::new(error)))?;
    Ok(SearchCandidate {
        object,
        bm25_rank: row.get(1)?,
        snippet: row.get(2)?,
        semantic_similarity: None,
    })
}

fn rank_candidates(
    candidates: Vec<SearchCandidate>,
    text_mode: &TextMode,
    now_ms: u64,
) -> Vec<RankedResult> {
    let ranks = candidates
        .iter()
        .filter_map(|candidate| candidate.bm25_rank)
        .filter(|rank| rank.is_finite())
        .collect::<Vec<_>>();
    let min_rank = ranks.iter().copied().reduce(f64::min);
    let max_rank = ranks.iter().copied().reduce(f64::max);
    let fts_terms = match text_mode {
        TextMode::Fts(fts_query) => Some(fts_query.terms.as_slice()),
        TextMode::MetadataOnly | TextMode::NoMatches => None,
    };

    candidates
        .into_iter()
        .map(|candidate| {
            let lexical = lexical_score(candidate.bm25_rank, min_rank, max_rank);
            let recency = decay_score(candidate.object.time.modified_at, now_ms);
            let used = decay_score(candidate.object.time.last_used_at, now_ms);
            let semantic = candidate.semantic_similarity.unwrap_or(0.0);
            let sensitivity = sensitivity_penalty(&candidate.object.privacy.sensitivity);
            let staleness = staleness_penalty(candidate.object.freshness.stale_after, now_ms);
            let score = WEIGHT_LEXICAL * lexical
                + WEIGHT_RECENCY * recency
                + WEIGHT_USED * used
                + W_SEMANTIC * semantic
                - WEIGHT_SENSITIVITY * sensitivity
                - WEIGHT_STALENESS * staleness;
            let evidence = evidence_for_candidate(
                &candidate,
                fts_terms,
                recency,
                used,
                sensitivity,
                staleness,
                now_ms,
            );

            RankedResult {
                object: candidate.object,
                score,
                evidence,
            }
        })
        .collect()
}

pub(crate) fn verify_ranked_results_on_access(
    connection: &Connection,
    results: Vec<RankedResult>,
    now_ms: u64,
) -> ContextdResult<Vec<RankedResult>> {
    let mut vanished_object_ids = Vec::new();
    let mut vanished_external_ids = Vec::new();
    let mut survivor_object_ids = Vec::new();
    let mut verified_results = Vec::with_capacity(results.len());

    for mut result in results {
        if !is_file_result(&result.object) {
            verified_results.push(result);
            continue;
        }

        if !Path::new(&result.object.source.external_id).exists() {
            vanished_external_ids.push(result.object.source.external_id.clone());
            vanished_object_ids.push(result.object.id.clone());
            continue;
        }

        result.object.freshness.last_verified_at = Some(now_ms);
        survivor_object_ids.push(result.object.id.clone());
        verified_results.push(result);
    }

    if !vanished_object_ids.is_empty() {
        context_index::delete_context_objects_by_ids(connection, &vanished_object_ids)?;
        audit_log::append(
            connection,
            AuditEventInput {
                actor: "contextd".to_string(),
                action: "freshness.vanished".to_string(),
                object_id: None,
                source_id: None,
                details: json!({
                    "count": vanished_object_ids.len(),
                    "ids": vanished_object_ids,
                    "externalIds": vanished_external_ids,
                }),
            },
        )?;
    }

    context_index::touch_context_objects_verified_at(connection, &survivor_object_ids, now_ms)?;
    Ok(verified_results)
}

fn is_file_result(object: &ContextObject) -> bool {
    object.kind == "file"
}

fn lexical_score(rank: Option<f64>, min_rank: Option<f64>, max_rank: Option<f64>) -> f64 {
    let Some(rank) = rank.filter(|rank| rank.is_finite()) else {
        return 0.0;
    };
    let (Some(min_rank), Some(max_rank)) = (min_rank, max_rank) else {
        return 0.0;
    };
    if (max_rank - min_rank).abs() < f64::EPSILON {
        return 1.0;
    }
    (1.0 - ((rank - min_rank) / (max_rank - min_rank))).clamp(0.0, 1.0)
}

fn decay_score(timestamp_ms: Option<u64>, now_ms: u64) -> f64 {
    let Some(timestamp_ms) = timestamp_ms else {
        return 0.0;
    };
    if timestamp_ms >= now_ms {
        return 1.0;
    }
    let age_ms = (now_ms - timestamp_ms) as f64;
    0.5_f64.powf(age_ms / HALF_LIFE_MS)
}

fn sensitivity_penalty(sensitivity: &str) -> f64 {
    match sensitivity {
        "medium" => SENSITIVITY_MEDIUM_PENALTY,
        "high" => SENSITIVITY_HIGH_PENALTY,
        _ => 0.0,
    }
}

fn staleness_penalty(stale_after: Option<u64>, now_ms: u64) -> f64 {
    stale_after
        .filter(|stale_after| *stale_after < now_ms)
        .map(|_| STALENESS_PENALTY)
        .unwrap_or(0.0)
}

fn evidence_for_candidate(
    candidate: &SearchCandidate,
    fts_terms: Option<&[String]>,
    recency: f64,
    used: f64,
    sensitivity: f64,
    staleness: f64,
    now_ms: u64,
) -> Vec<ContextEvidence> {
    let object = &candidate.object;
    let mut evidence = Vec::new();

    if let (Some(terms), Some(_rank)) = (fts_terms, candidate.bm25_rank) {
        evidence.push(ContextEvidence {
            kind: "lexical-match".to_string(),
            label: format!("matched '{}' in indexed text", terms.join(" ")),
            uri: object.source.uri.clone(),
            snippet: candidate
                .snippet
                .as_deref()
                .map(str::trim)
                .filter(|snippet| !snippet.is_empty())
                .map(ToOwned::to_owned),
        });
    }

    if let Some(similarity) = candidate.semantic_similarity {
        evidence.push(ContextEvidence {
            kind: "semantic-match".to_string(),
            label: format!(
                "semantically similar to your query ({:.0}%)",
                (similarity * 100.0).clamp(0.0, 100.0)
            ),
            uri: object.source.uri.clone(),
            snippet: None,
        });
    }

    if recency > 0.0 {
        if let Some(modified_at) = object.time.modified_at {
            evidence.push(ContextEvidence {
                kind: "modified-recency".to_string(),
                label: format!("modified {}", format_epoch_date(modified_at)),
                uri: object.source.uri.clone(),
                snippet: None,
            });
        }
    }

    if used > 0.0 {
        if let Some(last_used_at) = object.time.last_used_at {
            let label = if last_used_at.saturating_add((HALF_LIFE_MS * 2.0) as u64) >= now_ms {
                "opened recently"
            } else {
                "opened previously"
            };
            evidence.push(ContextEvidence {
                kind: "usage-recency".to_string(),
                label: format!("{label} ({})", format_epoch_date(last_used_at)),
                uri: object.source.uri.clone(),
                snippet: None,
            });
        }
    }

    if sensitivity > 0.0 {
        evidence.push(ContextEvidence {
            kind: "sensitivity-penalty".to_string(),
            label: format!("{} sensitivity penalty applied", object.privacy.sensitivity),
            uri: object.source.uri.clone(),
            snippet: None,
        });
    }

    if staleness > 0.0 {
        if let Some(stale_after) = object.freshness.stale_after {
            evidence.push(ContextEvidence {
                kind: "staleness-penalty".to_string(),
                label: format!("stale after {}", format_epoch_date(stale_after)),
                uri: object.source.uri.clone(),
                snippet: None,
            });
        }
    }

    evidence.extend(object.provenance.evidence.clone());
    evidence
}

fn text_mode(text: Option<&str>) -> TextMode {
    let Some(text) = text else {
        return TextMode::MetadataOnly;
    };
    if text.trim().is_empty() {
        return TextMode::MetadataOnly;
    }
    let terms = tokenize_for_fts(text)
        .into_iter()
        .filter(|term| !is_fts_operator(term))
        .collect::<Vec<_>>();
    if terms.is_empty() {
        return TextMode::NoMatches;
    }
    let match_query = terms
        .iter()
        .map(|term| format!("\"{term}\""))
        .collect::<Vec<_>>()
        .join(" ");
    TextMode::Fts(FtsQuery { match_query, terms })
}

fn tokenize_for_fts(value: &str) -> Vec<String> {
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

fn is_fts_operator(value: &str) -> bool {
    matches!(value, "and" | "or" | "not" | "near")
}

fn bounded_limit(limit: usize) -> usize {
    if limit == 0 {
        DEFAULT_LIMIT
    } else {
        limit.min(MAX_LIMIT)
    }
}

fn normalized_values(values: &[String]) -> Vec<String> {
    values
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn object_matches_query(object: &ContextObject, query: &ContextQuery) -> bool {
    let kinds = normalized_values(&query.kinds);
    if !kinds.is_empty() && !kinds.iter().any(|kind| kind == &object.kind) {
        return false;
    }

    let extensions = query
        .extensions
        .iter()
        .filter_map(|extension| normalize_extension(extension))
        .collect::<Vec<_>>();
    if !extensions.is_empty() {
        let extension = object
            .retrieval
            .rank_hints
            .get("extension")
            .and_then(serde_json::Value::as_str)
            .and_then(normalize_extension);
        if !extension
            .as_ref()
            .map(|extension| extensions.iter().any(|candidate| candidate == extension))
            .unwrap_or(false)
        {
            return false;
        }
    }

    let source_ids = normalized_values(&query.source_ids);
    if !source_ids.is_empty() {
        let source_id = object
            .source
            .permission_scope
            .get("sourceId")
            .and_then(serde_json::Value::as_str)
            .or_else(|| {
                object
                    .retrieval
                    .rank_hints
                    .get("sourceId")
                    .and_then(serde_json::Value::as_str)
            });
        if !source_id
            .map(|source_id| source_ids.iter().any(|candidate| candidate == source_id))
            .unwrap_or(false)
        {
            return false;
        }
    }

    if let Some(modified_after) = query.modified_after {
        let modified = object
            .time
            .modified_at
            .or_else(|| (object.kind == "event").then_some(object.time.event_start).flatten());
        if modified.map(|value| value < modified_after).unwrap_or(true) {
            return false;
        }
    }
    if let Some(modified_before) = query.modified_before {
        let modified = object
            .time
            .modified_at
            .or_else(|| (object.kind == "event").then_some(object.time.event_start).flatten());
        if modified.map(|value| value > modified_before).unwrap_or(true) {
            return false;
        }
    }
    if let Some(used_after) = query.used_after {
        if object.time.last_used_at.map(|value| value < used_after).unwrap_or(true) {
            return false;
        }
    }

    true
}

fn distance_to_similarity(distance: f64) -> f64 {
    if !distance.is_finite() {
        return 0.0;
    }
    (1.0 - (distance / 2.0)).clamp(0.0, 1.0)
}

fn normalize_extension(value: &str) -> Option<String> {
    let extension = value.trim().trim_start_matches('.').to_ascii_lowercase();
    (!extension.is_empty()).then_some(extension)
}

fn format_epoch_date(epoch_ms: u64) -> String {
    let days = (epoch_ms / 86_400_000) as i64;
    let (year, month, day) = civil_from_days(days);
    let month_name = match month {
        1 => "Jan",
        2 => "Feb",
        3 => "Mar",
        4 => "Apr",
        5 => "May",
        6 => "Jun",
        7 => "Jul",
        8 => "Aug",
        9 => "Sep",
        10 => "Oct",
        11 => "Nov",
        _ => "Dec",
    };
    format!("{month_name} {day}, {year}")
}

fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let days = days + 719_468;
    let era = if days >= 0 { days } else { days - 146_096 } / 146_097;
    let day_of_era = days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    let year = year + if month <= 2 { 1 } else { 0 };
    (year as i32, month as u32, day as u32)
}

fn default_limit() -> usize {
    DEFAULT_LIMIT
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::context_index::{
        upsert_context_object, ContextIndex, ContextObjectFreshness, ContextObjectPrivacy,
        ContextObjectProvenance, ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
    };
    use crate::contextd::embeddings::{self, EmbeddingProvider, FixtureEmbedder};
    use crate::contextd::permission_ledger::{self, PermissionGrantRequest, PermissionLevel};
    use crate::contextd::source_registry;
    use crate::contextd::{audit_log, context_index};
    use serde_json::json;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    const NOW: u64 = 1_788_000_000_000;
    const DAY_MS: u64 = 86_400_000;
    static NEXT_TEST_DIR: AtomicU64 = AtomicU64::new(1);

    #[test]
    fn text_search_respects_bm25_title_over_body_ordering() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-title",
                title: "October Roadmap",
                body: "planning notes",
                modified_at: NOW,
                ..FixtureObject::default()
            },
        );
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-body",
                title: "Roadmap Notes",
                body: "october planning notes",
                modified_at: NOW,
                ..FixtureObject::default()
            },
        );

        let results = search_at(
            index.connection(),
            ContextQuery {
                text: Some("october".to_string()),
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
        )
        .expect("search should run");

        assert_eq!(result_ids(&results), vec!["ctx-title", "ctx-body"]);
        assert!(results[0].score > results[1].score);
    }

    #[test]
    fn filters_narrow_by_kind_extension_date_and_source() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-report",
                title: "Report.pdf",
                extension: "pdf",
                source_id: "source-a",
                modified_at: NOW - 4 * DAY_MS,
                ..FixtureObject::default()
            },
        );
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-note",
                title: "Note.md",
                extension: "md",
                source_id: "source-a",
                modified_at: NOW - 2 * DAY_MS,
                ..FixtureObject::default()
            },
        );
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-event",
                kind: "event",
                title: "Review Event",
                extension: "",
                source_id: "source-b",
                modified_at: NOW - DAY_MS,
                ..FixtureObject::default()
            },
        );

        let files = search_at(
            index.connection(),
            ContextQuery {
                kinds: vec!["file".to_string()],
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
        )
        .expect("kind filter should run");
        assert_eq!(result_ids(&files), vec!["ctx-note", "ctx-report"]);

        let pdfs = search_at(
            index.connection(),
            ContextQuery {
                extensions: vec![".PDF".to_string()],
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
        )
        .expect("extension filter should run");
        assert_eq!(result_ids(&pdfs), vec!["ctx-report"]);

        let date_range = search_at(
            index.connection(),
            ContextQuery {
                modified_after: Some(NOW - 3 * DAY_MS),
                modified_before: Some(NOW - DAY_MS),
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
        )
        .expect("date filter should run");
        assert_eq!(result_ids(&date_range), vec!["ctx-event", "ctx-note"]);

        let source_b = search_at(
            index.connection(),
            ContextQuery {
                source_ids: vec!["source-b".to_string()],
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
        )
        .expect("source filter should run");
        assert_eq!(result_ids(&source_b), vec!["ctx-event"]);
    }

    #[test]
    fn recency_breaks_equal_lexical_matches() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-old",
                title: "October Notes",
                body: "october",
                modified_at: NOW - 10 * DAY_MS,
                ..FixtureObject::default()
            },
        );
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-new",
                title: "October Notes",
                body: "october",
                modified_at: NOW - DAY_MS,
                ..FixtureObject::default()
            },
        );

        let results = search_at(
            index.connection(),
            ContextQuery {
                text: Some("october".to_string()),
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
        )
        .expect("search should run");

        assert_eq!(result_ids(&results), vec!["ctx-new", "ctx-old"]);
    }

    #[test]
    fn medium_sensitivity_ranks_below_equal_low_sensitivity_match() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-low",
                title: "October Image",
                body: "october",
                modified_at: NOW,
                sensitivity: "low",
                ..FixtureObject::default()
            },
        );
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-gps-medium",
                title: "October Image",
                body: "october",
                modified_at: NOW,
                sensitivity: "medium",
                ..FixtureObject::default()
            },
        );

        let results = search_at(
            index.connection(),
            ContextQuery {
                text: Some("october".to_string()),
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
        )
        .expect("search should run");

        assert_eq!(result_ids(&results), vec!["ctx-low", "ctx-gps-medium"]);
        assert!(results[0].score > results[1].score);
        assert!(!results[0]
            .evidence
            .iter()
            .any(|evidence| evidence.kind == "sensitivity-penalty"));
        assert!(results[1]
            .evidence
            .iter()
            .any(|evidence| evidence.kind == "sensitivity-penalty"));
    }

    #[test]
    fn fts_operator_input_is_sanitized_without_sql_errors() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-alpha",
                title: "Alpha Notes",
                body: "alpha beta",
                modified_at: NOW,
                ..FixtureObject::default()
            },
        );

        for query in ["\"alpha", "alpha*", "(alpha)", "-alpha", "NEAR(alpha beta)"] {
            let results = search_at(
                index.connection(),
                ContextQuery {
                    text: Some(query.to_string()),
                    limit: 10,
                    ..ContextQuery::default()
                },
                NOW,
            )
            .unwrap_or_else(|error| panic!("query {query:?} should not error: {error}"));
            assert_eq!(result_ids(&results), vec!["ctx-alpha"]);
        }

        for query in ["\"", "*", "(", "-", "NEAR"] {
            let results = search_at(
                index.connection(),
                ContextQuery {
                    text: Some(query.to_string()),
                    limit: 10,
                    ..ContextQuery::default()
                },
                NOW,
            )
            .unwrap_or_else(|error| panic!("operator-only query {query:?} should not error: {error}"));
            assert!(results.is_empty());
        }
    }

    #[test]
    fn evidence_matches_only_fired_channels_plus_stored_provenance() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-evidence",
                title: "October Notes",
                body: "october extracted body",
                modified_at: NOW - DAY_MS,
                ..FixtureObject::default()
            },
        );

        let results = search_at(
            index.connection(),
            ContextQuery {
                text: Some("october".to_string()),
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
        )
        .expect("search should run");

        assert_eq!(results.len(), 1);
        assert_eq!(
            results[0]
                .evidence
                .iter()
                .map(|evidence| evidence.kind.as_str())
                .collect::<Vec<_>>(),
            vec!["lexical-match", "modified-recency", "fixture-provenance"]
        );
        assert!(results[0].evidence[0]
            .snippet
            .as_deref()
            .unwrap_or_default()
            .to_ascii_lowercase()
            .contains("october"));
    }

    #[test]
    fn verify_on_access_drops_vanished_files_and_touches_survivors() {
        let fixture = TempFixture::new("verify");
        let survivor = fixture.write("Survivor.txt", "needle survivor");
        let vanished = fixture.write("Vanished.txt", "needle vanished");
        fs::remove_file(&vanished).expect("fixture vanished file should be removed");

        let index = fixture_index();
        insert_path_object(&index, "ctx-survivor", &survivor, "needle survivor", Some(1));
        insert_path_object(&index, "ctx-vanished", &vanished, "needle vanished", Some(1));

        let results = search(
            index.connection(),
            ContextQuery {
                text: Some("needle".to_string()),
                kinds: vec!["file".to_string()],
                limit: 10,
                ..ContextQuery::default()
            },
        )
        .expect("search should verify file freshness");

        assert_eq!(result_ids(&results), vec!["ctx-survivor"]);
        assert!(results[0].object.freshness.last_verified_at.unwrap_or(0) > 1);
        assert!(context_index::get_context_object_by_id(index.connection(), "ctx-vanished")
            .expect("vanished lookup should run")
            .is_none());

        let fts_count: i64 = index
            .connection()
            .query_row(
                "select count(*) from context_fts where object_id = 'ctx-vanished'",
                [],
                |row| row.get(0),
            )
            .expect("FTS row count should query");
        assert_eq!(fts_count, 0);

        let survivor = context_index::get_context_object_by_id(index.connection(), "ctx-survivor")
            .expect("survivor lookup should run")
            .expect("survivor should remain indexed");
        assert!(survivor.freshness.last_verified_at.unwrap_or(0) > 1);

        let events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let vanished_event = events
            .iter()
            .find(|event| event.action == "freshness.vanished")
            .expect("vanished audit should be recorded");
        assert_eq!(vanished_event.details["count"].as_u64(), Some(1));
        assert_eq!(vanished_event.details["ids"], json!(["ctx-vanished"]));
    }

    #[test]
    fn semantic_search_orders_seeded_fixture_vectors() {
        let service = fixture_service_with_content_grant("source-a");
        {
            let index = service.index().expect("index should lock");
            insert_object(
                &index,
                FixtureObject {
                    id: "ctx-pricing",
                    title: "Sponsor pricing overview",
                    body: "sponsor pricing overview",
                    ..FixtureObject::default()
                },
            );
            insert_object(
                &index,
                FixtureObject {
                    id: "ctx-travel",
                    title: "Travel checklist",
                    body: "flight hotel charger",
                    ..FixtureObject::default()
                },
            );
        }
        let provider = FixtureEmbedder::default();
        embeddings::embed_source(&service, &provider, "source-a", Some(10))
            .expect("fixture embeddings should run");

        let results = semantic_search(
            service.index().expect("index should lock").connection(),
            &provider,
            "funding estimate",
            10,
        )
        .expect("semantic search should run");

        assert_eq!(results.first().map(|(id, _)| id.as_str()), Some("ctx-pricing"));
        assert!(results[0].1 > results[1].1);
    }

    #[test]
    fn semantic_only_hit_enters_results_with_evidence() {
        let service = fixture_service_with_content_grant("source-a");
        {
            let index = service.index().expect("index should lock");
            insert_object(
                &index,
                FixtureObject {
                    id: "ctx-pricing",
                    title: "Sponsor packet",
                    body: "sponsor pricing overview",
                    ..FixtureObject::default()
                },
            );
        }
        let provider = FixtureEmbedder::default();
        embeddings::embed_source(&service, &provider, "source-a", Some(10))
            .expect("fixture embeddings should run");

        let results = search_internal(
            service.index().expect("index should lock").connection(),
            ContextQuery {
                text: Some("funding estimate".to_string()),
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
            false,
            Some(&provider),
        )
        .expect("semantic search should run");

        assert_eq!(result_ids(&results), vec!["ctx-pricing"]);
        assert!(results[0].evidence.iter().any(|evidence| {
            evidence.kind == "semantic-match"
                && evidence.label.starts_with("semantically similar to your query")
        }));
    }

    #[test]
    fn lexical_plus_semantic_outranks_equal_lexical_only() {
        let service = fixture_service_with_content_grant("source-a");
        {
            let index = service.index().expect("index should lock");
            insert_object(
                &index,
                FixtureObject {
                    id: "ctx-semantic-a",
                    title: "Alpha semantic-a",
                    body: "alpha semantic-a",
                    modified_at: NOW,
                    ..FixtureObject::default()
                },
            );
            insert_object(
                &index,
                FixtureObject {
                    id: "ctx-semantic-b",
                    title: "Alpha semantic-b",
                    body: "alpha semantic-b",
                    modified_at: NOW,
                    ..FixtureObject::default()
                },
            );
        }
        let provider = AxisProvider;
        embeddings::embed_source(&service, &provider, "source-a", Some(10))
            .expect("fixture embeddings should run");

        let results = search_internal(
            service.index().expect("index should lock").connection(),
            ContextQuery {
                text: Some("alpha".to_string()),
                limit: 10,
                ..ContextQuery::default()
            },
            NOW,
            false,
            Some(&provider),
        )
        .expect("blended search should run");

        assert_eq!(result_ids(&results), vec!["ctx-semantic-a", "ctx-semantic-b"]);
        assert!(results[0].score > results[1].score);
        assert!(results[0]
            .evidence
            .iter()
            .any(|evidence| evidence.kind == "semantic-match"));
    }

    fn fixture_index() -> ContextIndex {
        ContextIndex::open_in_memory().expect("in-memory index should initialize")
    }

    fn fixture_service_with_content_grant(source_id: &str) -> ContextdService {
        let service = ContextdService::in_memory();
        {
            let mut index = service.index().expect("index should lock");
            source_registry::insert_fixture_source(index.connection(), source_id);
            permission_ledger::grant(
                index.connection_mut(),
                PermissionGrantRequest {
                    source_id: source_id.to_string(),
                    level: PermissionLevel::Content,
                    scope: json!({ "fixture": true }),
                    granted_via: Some("unit-test".to_string()),
                },
            )
            .expect("content grant should insert");
        }
        service
    }

    fn insert_object(index: &ContextIndex, fixture: FixtureObject) {
        let object = fixture.to_context_object();
        upsert_context_object(index.connection(), object, &[fixture.body.to_string()])
            .expect("fixture object should upsert");
    }

    fn result_ids(results: &[RankedResult]) -> Vec<&str> {
        results
            .iter()
            .map(|result| result.object.id.as_str())
            .collect()
    }

    struct AxisProvider;

    impl EmbeddingProvider for AxisProvider {
        fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
            Ok(texts
                .iter()
                .map(|text| {
                    let lower = text.to_ascii_lowercase();
                    let mut vector = vec![0.0_f32; context_index::CONTEXT_VECTOR_DIMS];
                    if lower.contains("semantic-b") {
                        vector[1] = 1.0;
                    } else {
                        vector[0] = 1.0;
                    }
                    vector
                })
                .collect())
        }

        fn model_id(&self) -> String {
            "axis-fixture".to_string()
        }
    }

    struct TempFixture {
        root: PathBuf,
    }

    impl TempFixture {
        fn new(label: &str) -> Self {
            let id = NEXT_TEST_DIR.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "adaptive-surface-retrieval-{label}-{}-{id}",
                std::process::id()
            ));
            fs::create_dir_all(&root).expect("fixture root should be created");
            Self { root }
        }

        fn write(&self, relative: &str, contents: &str) -> PathBuf {
            let path = self.root.join(relative);
            fs::write(&path, contents).expect("fixture file should be written");
            path.canonicalize().expect("fixture file should canonicalize")
        }
    }

    impl Drop for TempFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn insert_path_object(
        index: &ContextIndex,
        id: &str,
        path: &Path,
        body: &str,
        last_verified_at: Option<u64>,
    ) {
        let title = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("Fixture.txt")
            .to_string();
        let external_id = path.to_string_lossy().to_string();
        let object = ContextObject {
            id: id.to_string(),
            kind: "file".to_string(),
            source: ContextObjectSource {
                adapter: "finder".to_string(),
                external_id: external_id.clone(),
                uri: Some(format!("file://{external_id}")),
                permission_scope: json!({
                    "sourceId": "source-a",
                    "level": "content",
                }),
            },
            title: title.clone(),
            text_preview: Some(body.to_string()),
            summary: None,
            time: ContextObjectTime {
                created_at: None,
                modified_at: Some(1),
                last_used_at: None,
                event_start: None,
                event_end: None,
            },
            entities: json!({}),
            media: json!({}),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: vec![title.to_ascii_lowercase(), body.to_string()],
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "extension": "txt",
                    "sourceId": "source-a",
                }),
                confidence: 1.0,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "low".to_string(),
                local_only: true,
                redaction_policy: "metadata-only".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: 1,
                extractor_version: "content-v1".to_string(),
                evidence: vec![ContextEvidence {
                    kind: "fixture-provenance".to_string(),
                    label: "fixture object".to_string(),
                    uri: Some(format!("file://{external_id}")),
                    snippet: None,
                }],
            },
            freshness: ContextObjectFreshness {
                source_updated_at: Some(1),
                indexed_at: 1,
                extraction_version: "content-v1".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at,
            },
        };
        upsert_context_object(index.connection(), object, &[body.to_string()])
            .expect("path fixture object should upsert");
    }

    struct FixtureObject {
        id: &'static str,
        kind: &'static str,
        title: &'static str,
        body: &'static str,
        extension: &'static str,
        source_id: &'static str,
        modified_at: u64,
        last_used_at: Option<u64>,
        sensitivity: &'static str,
        stale_after: Option<u64>,
    }

    impl Default for FixtureObject {
        fn default() -> Self {
            Self {
                id: "ctx-fixture",
                kind: "file",
                title: "Fixture.txt",
                body: "fixture",
                extension: "txt",
                source_id: "source-a",
                modified_at: NOW,
                last_used_at: None,
                sensitivity: "low",
                stale_after: None,
            }
        }
    }

    impl FixtureObject {
        fn to_context_object(&self) -> ContextObject {
            ContextObject {
                id: self.id.to_string(),
                kind: self.kind.to_string(),
                source: ContextObjectSource {
                    adapter: "finder".to_string(),
                    external_id: format!("/fixture/{}-{}", self.id, self.title),
                    uri: Some(format!("file:///fixture/{}-{}", self.id, self.title)),
                    permission_scope: json!({
                        "sourceId": self.source_id,
                        "level": "content",
                    }),
                },
                title: self.title.to_string(),
                text_preview: Some(self.body.to_string()),
                summary: None,
                time: ContextObjectTime {
                    created_at: None,
                    modified_at: Some(self.modified_at),
                    last_used_at: self.last_used_at,
                    event_start: None,
                    event_end: None,
                },
                entities: json!({}),
                media: json!({}),
                retrieval: ContextObjectRetrieval {
                    lexical_tokens: vec![self.title.to_ascii_lowercase()],
                    embedding_ids: Vec::new(),
                    rank_hints: json!({
                        "extension": self.extension,
                        "sourceId": self.source_id,
                    }),
                    confidence: 1.0,
                },
                privacy: ContextObjectPrivacy {
                    sensitivity: self.sensitivity.to_string(),
                    local_only: true,
                    redaction_policy: "metadata-only".to_string(),
                },
                provenance: ContextObjectProvenance {
                    indexed_at: NOW,
                    extractor_version: "fixture".to_string(),
                    evidence: vec![ContextEvidence {
                        kind: "fixture-provenance".to_string(),
                        label: "indexed by fixture".to_string(),
                        uri: None,
                        snippet: None,
                    }],
                },
                freshness: ContextObjectFreshness {
                    source_updated_at: Some(self.modified_at),
                    indexed_at: NOW,
                    extraction_version: "fixture".to_string(),
                    embedding_version: None,
                    stale_after: self.stale_after,
                    last_verified_at: Some(NOW),
                },
            }
        }
    }
}
