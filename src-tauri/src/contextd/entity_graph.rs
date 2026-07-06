use super::audit_log::{self, AuditEventInput};
use super::context_index::{self, get_context_object_by_id, ContextObject};
use super::{epoch_ms, new_id, ContextdError, ContextdResult, ContextdService};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Instant;

const GRAPH_RUN_ID: &str = "context:entity-graph";
const EVENT_ENTITY_CONFIDENCE: f64 = 0.95;
const SAME_EVENT_WINDOW_CONFIDENCE: f64 = 0.80;
const EDGE_EVENT_WINDOW_CONFIDENCE: f64 = 0.30;
const TOKEN_OVERLAP_BASE_CONFIDENCE: f64 = 0.50;
const TOKEN_OVERLAP_EXTRA_TOKEN_BONUS: f64 = 0.10;
const TOKEN_OVERLAP_MAX_CONFIDENCE: f64 = 0.90;
const MIN_TOKEN_OVERLAP: usize = 2;
const DAY_MS: u64 = 86_400_000;
const TEMPORAL_BEFORE_WINDOW_MS: u64 = DAY_MS;
const TEMPORAL_AFTER_WINDOW_MS: u64 = 3 * DAY_MS;
const MAX_EDGE_EVIDENCE: usize = 10;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GraphCounts {
    pub node_count: usize,
    pub edge_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GraphBuildSummary {
    pub event_count: usize,
    pub linkable_object_count: usize,
    pub event_entity_edge_count: usize,
    pub temporal_edge_count: usize,
    pub lexical_edge_count: usize,
    pub total_node_count: usize,
    pub total_edge_count: usize,
    pub duration_ms: u64,
}

impl GraphBuildSummary {
    fn empty() -> Self {
        Self {
            event_count: 0,
            linkable_object_count: 0,
            event_entity_edge_count: 0,
            temporal_edge_count: 0,
            lexical_edge_count: 0,
            total_node_count: 0,
            total_edge_count: 0,
            duration_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GraphBuildRunStatus {
    Queued,
    Running,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GraphBuildRunState {
    pub run_id: String,
    pub status: GraphBuildRunStatus,
    pub started_at: u64,
    pub completed_at: Option<u64>,
    pub last_summary: Option<GraphBuildSummary>,
    pub error: Option<String>,
}

pub type GraphBuildRegistry = Arc<Mutex<HashMap<String, GraphBuildRunState>>>;

#[derive(Debug, Clone, PartialEq)]
pub struct RelatedObject {
    pub object_id: String,
    pub relation: String,
    pub confidence: f64,
    pub evidence: Vec<String>,
}

pub fn new_run_registry() -> GraphBuildRegistry {
    Arc::new(Mutex::new(HashMap::new()))
}

pub fn ensure_node(connection: &Connection, kind: &str, label: &str) -> ContextdResult<String> {
    validate_node_kind(kind)?;
    let normalized_key = normalize_label(label);
    if normalized_key.is_empty() {
        return Err(ContextdError::new("entity node label must not be empty"));
    }
    let id = deterministic_entity_node_id(kind, &normalized_key);
    upsert_node_with_key(connection, &id, kind, label.trim(), &normalized_key)
}

pub fn link(
    connection: &Connection,
    src_id: &str,
    dst_id: &str,
    relation: &str,
    evidence: &[String],
    confidence: f64,
) -> ContextdResult<()> {
    let relation = relation.trim();
    if relation.is_empty() {
        return Err(ContextdError::new("entity edge relation must not be empty"));
    }
    let confidence = confidence.clamp(0.0, 1.0);
    let cleaned_evidence = clean_evidence(evidence);
    let existing = connection
        .query_row(
            "select evidence_json, confidence
             from entity_edges
             where src_id = ?1 and dst_id = ?2 and relation = ?3",
            params![src_id, dst_id, relation],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?)),
        )
        .optional()
        .map_err(context_index::sqlite_error("could not read existing entity edge"))?;

    let (merged_evidence, merged_confidence) = match existing {
        Some((evidence_json, existing_confidence)) => (
            merge_evidence(parse_evidence_json(&evidence_json), cleaned_evidence),
            existing_confidence.max(confidence),
        ),
        None => (cleaned_evidence, confidence),
    };
    let evidence_json = serde_json::to_string(&merged_evidence)
        .map_err(context_index::json_error("could not serialize entity edge evidence"))?;

    connection
        .execute(
            "insert into entity_edges (src_id, dst_id, relation, evidence_json, confidence)
             values (?1, ?2, ?3, ?4, ?5)
             on conflict(src_id, dst_id, relation) do update set
               evidence_json = excluded.evidence_json,
               confidence = excluded.confidence",
            params![src_id, dst_id, relation, evidence_json, merged_confidence],
        )
        .map_err(context_index::sqlite_error("could not upsert entity edge"))?;
    Ok(())
}

pub fn rebuild_graph(service: &ContextdService) -> ContextdResult<GraphBuildSummary> {
    let started = Instant::now();
    let mut index = service.index()?;
    let connection = index.connection_mut();
    clear_graph(connection)?;
    let mut summary = build_graph_on_connection(connection, None)?;
    finalize_graph_build(connection, None, &mut summary, started)
}

pub fn build_graph_for_source(
    service: &ContextdService,
    source_id: &str,
) -> ContextdResult<GraphBuildSummary> {
    let started = Instant::now();
    let mut index = service.index()?;
    let connection = index.connection_mut();
    let mut summary = build_graph_on_connection(connection, Some(source_id))?;
    finalize_graph_build(connection, Some(source_id), &mut summary, started)
}

pub fn related_objects(
    connection: &Connection,
    event_node_id: &str,
    min_confidence: f64,
) -> ContextdResult<Vec<RelatedObject>> {
    let mut statement = connection
        .prepare(
            "select edge.dst_id, edge.relation, edge.confidence, edge.evidence_json
             from entity_edges edge
             join entity_nodes dst on dst.id = edge.dst_id
             where edge.src_id = ?1
               and dst.kind = 'object'
               and edge.confidence >= ?2
             order by edge.confidence desc, edge.relation asc, edge.dst_id asc",
        )
        .map_err(context_index::sqlite_error("could not prepare related object query"))?;
    let rows = statement
        .query_map(params![event_node_id, min_confidence], |row| {
            let evidence_json = row.get::<_, String>(3)?;
            Ok(RelatedObject {
                object_id: row.get(0)?,
                relation: row.get(1)?,
                confidence: row.get(2)?,
                evidence: parse_evidence_json(&evidence_json),
            })
        })
        .map_err(context_index::sqlite_error("could not query related objects"))?;

    let mut related = Vec::new();
    for row in rows {
        related.push(row.map_err(context_index::sqlite_error("could not read related object row"))?);
    }
    Ok(related)
}

pub fn graph_counts(connection: &Connection) -> ContextdResult<GraphCounts> {
    let node_count = connection
        .query_row("select count(*) from entity_nodes", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(context_index::sqlite_error("could not count entity graph nodes"))?;
    let edge_count = connection
        .query_row("select count(*) from entity_edges", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(context_index::sqlite_error("could not count entity graph edges"))?;
    Ok(GraphCounts {
        node_count: node_count as usize,
        edge_count: edge_count as usize,
    })
}

pub(crate) fn set_graph_build_state(
    registry: &GraphBuildRegistry,
    update: impl FnOnce(Option<GraphBuildRunState>) -> GraphBuildRunState,
) -> ContextdResult<()> {
    let mut registry = registry
        .lock()
        .map_err(|_| ContextdError::retryable("contextd graph build registry lock was poisoned"))?;
    let previous = registry.remove(GRAPH_RUN_ID);
    registry.insert(GRAPH_RUN_ID.to_string(), update(previous));
    Ok(())
}

impl ContextdService {
    pub fn start_rebuild_graph(&self) -> ContextdResult<String> {
        let run_id = new_id("graph-build");
        let db_path = self
            .index_path()
            .ok_or_else(|| ContextdError::new("background graph rebuild requires a file-backed context index"))?;
        let previous_summary = {
            let registry = self.graph_builds()?;
            match registry.get(GRAPH_RUN_ID) {
                Some(state)
                    if matches!(
                        state.status,
                        GraphBuildRunStatus::Queued | GraphBuildRunStatus::Running
                    ) =>
                {
                    return Err(ContextdError::retryable(
                        "entity graph rebuild is already active".to_string(),
                    ));
                }
                Some(state) => state.last_summary.clone(),
                None => None,
            }
        };

        let queued_state = GraphBuildRunState {
            run_id: run_id.clone(),
            status: GraphBuildRunStatus::Queued,
            started_at: epoch_ms(),
            completed_at: None,
            last_summary: previous_summary,
            error: None,
        };
        {
            let mut registry = self.graph_builds()?;
            registry.insert(GRAPH_RUN_ID.to_string(), queued_state);
        }

        let registry = Arc::clone(&self.graph_build_registry);
        let thread_run_id = run_id.clone();
        thread::spawn(move || {
            let _ = set_graph_build_state(&registry, |previous| GraphBuildRunState {
                run_id: thread_run_id.clone(),
                status: GraphBuildRunStatus::Running,
                started_at: previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or_else(epoch_ms),
                completed_at: None,
                last_summary: previous.and_then(|state| state.last_summary),
                error: None,
            });

            let result = ContextdService::open(db_path).and_then(|service| rebuild_graph(&service));
            let completed_at = epoch_ms();
            let final_run_id = thread_run_id.clone();
            let _ = set_graph_build_state(&registry, move |previous| {
                let started_at = previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or(completed_at);
                match result {
                    Ok(summary) => GraphBuildRunState {
                        run_id: final_run_id,
                        status: GraphBuildRunStatus::Completed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: Some(summary),
                        error: None,
                    },
                    Err(error) => GraphBuildRunState {
                        run_id: final_run_id,
                        status: GraphBuildRunStatus::Failed,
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

    pub fn get_graph_status(&self) -> ContextdResult<Option<GraphBuildRunState>> {
        let registry = self.graph_builds()?;
        Ok(registry.get(GRAPH_RUN_ID).cloned())
    }

    pub(crate) fn graph_builds(
        &self,
    ) -> ContextdResult<MutexGuard<'_, HashMap<String, GraphBuildRunState>>> {
        self.graph_build_registry
            .lock()
            .map_err(|_| ContextdError::retryable("contextd graph build registry lock was poisoned"))
    }
}

fn build_graph_on_connection(
    connection: &Connection,
    source_id: Option<&str>,
) -> ContextdResult<GraphBuildSummary> {
    let mut summary = GraphBuildSummary::empty();
    let all_events = load_event_objects(connection)?;
    let all_linkable_objects = load_linkable_objects(connection)?;
    let source_events = source_id
        .map(|source_id| {
            all_events
                .iter()
                .filter(|object| object_source_id(object).as_deref() == Some(source_id))
                .cloned()
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let source_linkable_objects = source_id
        .map(|source_id| {
            all_linkable_objects
                .iter()
                .filter(|object| object_source_id(object).as_deref() == Some(source_id))
                .cloned()
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let events = if source_id.is_some() {
        if source_events.is_empty() {
            all_events.clone()
        } else {
            source_events
        }
    } else {
        all_events.clone()
    };
    let linkable_objects = if source_id.is_some() {
        if source_linkable_objects.is_empty() {
            all_linkable_objects.clone()
        } else {
            source_linkable_objects
        }
    } else {
        all_linkable_objects.clone()
    };

    summary.event_count = events.len();
    summary.linkable_object_count = linkable_objects.len();

    for event in &events {
        let event_node_id = ensure_event_node(connection, event)?;
        summary.event_entity_edge_count += link_event_entities(connection, event, &event_node_id)?;
        summary.temporal_edge_count += link_temporal_proximity(connection, event, &event_node_id, &linkable_objects)?;
        summary.lexical_edge_count += link_token_overlap(connection, event, &event_node_id, &linkable_objects)?;
    }

    Ok(summary)
}

fn finalize_graph_build(
    connection: &Connection,
    source_id: Option<&str>,
    summary: &mut GraphBuildSummary,
    started: Instant,
) -> ContextdResult<GraphBuildSummary> {
    let counts = graph_counts(connection)?;
    summary.total_node_count = counts.node_count;
    summary.total_edge_count = counts.edge_count;
    summary.duration_ms = started.elapsed().as_millis() as u64;
    audit_log::append(
        connection,
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "graph.build".to_string(),
            object_id: None,
            source_id: source_id.map(ToOwned::to_owned),
            details: json!(summary),
        },
    )?;
    Ok(summary.clone())
}

fn clear_graph(connection: &Connection) -> ContextdResult<()> {
    connection
        .execute("delete from entity_edges", [])
        .map_err(context_index::sqlite_error("could not clear entity graph edges"))?;
    connection
        .execute("delete from entity_nodes", [])
        .map_err(context_index::sqlite_error("could not clear entity graph nodes"))?;
    Ok(())
}

fn link_event_entities(
    connection: &Connection,
    event: &ContextObject,
    event_node_id: &str,
) -> ContextdResult<usize> {
    let mut linked = 0;
    for person in entity_strings(&event.entities, "people") {
        let person_node_id = ensure_node(connection, "person", &person)?;
        link(
            connection,
            event_node_id,
            &person_node_id,
            "attended-by",
            &["from calendar event".to_string()],
            EVENT_ENTITY_CONFIDENCE,
        )?;
        linked += 1;
    }
    for place in entity_strings(&event.entities, "places") {
        let place_node_id = ensure_node(connection, "place", &place)?;
        link(
            connection,
            event_node_id,
            &place_node_id,
            "located-at",
            &["from calendar event".to_string()],
            EVENT_ENTITY_CONFIDENCE,
        )?;
        linked += 1;
    }
    Ok(linked)
}

fn link_temporal_proximity(
    connection: &Connection,
    event: &ContextObject,
    event_node_id: &str,
    objects: &[ContextObject],
) -> ContextdResult<usize> {
    let Some(event_start) = event.time.event_start else {
        return Ok(0);
    };
    let event_end = event.time.event_end.unwrap_or(event_start);
    let mut linked = 0;
    for object in objects {
        let Some((timestamp, evidence_label)) = temporal_timestamp_for_object(event, object) else {
            continue;
        };
        let Some(confidence) = temporal_confidence(event_start, event_end, timestamp) else {
            continue;
        };
        let object_node_id = ensure_object_node(connection, object)?;
        link(
            connection,
            event_node_id,
            &object_node_id,
            "temporal-proximity",
            &[evidence_label],
            confidence,
        )?;
        linked += 1;
    }
    Ok(linked)
}

fn link_token_overlap(
    connection: &Connection,
    event: &ContextObject,
    event_node_id: &str,
    objects: &[ContextObject],
) -> ContextdResult<usize> {
    let event_tokens = semantic_tokens(&event.title);
    if event_tokens.len() < MIN_TOKEN_OVERLAP {
        return Ok(0);
    }

    let mut linked = 0;
    for object in objects {
        let object_tokens = object_tokens(object);
        let shared = event_tokens
            .intersection(&object_tokens)
            .cloned()
            .collect::<Vec<_>>();
        if shared.len() < MIN_TOKEN_OVERLAP {
            continue;
        }
        let object_node_id = ensure_object_node(connection, object)?;
        let confidence = token_overlap_confidence(shared.len());
        link(
            connection,
            event_node_id,
            &object_node_id,
            "lexical-affinity",
            &[format!(
                "shares tokens [{}] with event title",
                shared.join(", ")
            )],
            confidence,
        )?;
        linked += 1;
    }
    Ok(linked)
}

fn temporal_confidence(event_start: u64, event_end: u64, modified_at: u64) -> Option<f64> {
    let window_start = event_start.saturating_sub(TEMPORAL_BEFORE_WINDOW_MS);
    let window_end = event_end.saturating_add(TEMPORAL_AFTER_WINDOW_MS);
    if modified_at < window_start || modified_at > window_end {
        return None;
    }
    if modified_at >= event_start && modified_at <= event_end {
        return Some(SAME_EVENT_WINDOW_CONFIDENCE);
    }

    let (distance, side_window) = if modified_at < event_start {
        (
            event_start.saturating_sub(modified_at),
            TEMPORAL_BEFORE_WINDOW_MS,
        )
    } else {
        (
            modified_at.saturating_sub(event_end),
            TEMPORAL_AFTER_WINDOW_MS,
        )
    };
    let ratio = if side_window == 0 {
        1.0
    } else {
        (distance as f64 / side_window as f64).clamp(0.0, 1.0)
    };
    Some(
        (SAME_EVENT_WINDOW_CONFIDENCE
            - (SAME_EVENT_WINDOW_CONFIDENCE - EDGE_EVENT_WINDOW_CONFIDENCE) * ratio)
            .clamp(EDGE_EVENT_WINDOW_CONFIDENCE, SAME_EVENT_WINDOW_CONFIDENCE),
    )
}

fn temporal_timestamp_for_object(
    event: &ContextObject,
    object: &ContextObject,
) -> Option<(u64, String)> {
    match object.kind.as_str() {
        "file" => object
            .time
            .modified_at
            .map(|modified_at| (modified_at, format!("modified during/near event {}", event.title))),
        "photo" => photo_capture_time(object)
            .map(|captured_at| (captured_at, format!("captured during/near event {}", event.title))),
        _ => None,
    }
}

fn photo_capture_time(object: &ContextObject) -> Option<u64> {
    object
        .retrieval
        .rank_hints
        .get("capturedAt")
        .and_then(Value::as_u64)
        .or_else(|| {
            object
                .media
                .get("attributes")
                .and_then(|attributes| attributes.get("capturedAt"))
                .and_then(Value::as_u64)
        })
        .or(object.time.created_at)
}

fn token_overlap_confidence(shared_count: usize) -> f64 {
    let extra_tokens = shared_count.saturating_sub(MIN_TOKEN_OVERLAP);
    (TOKEN_OVERLAP_BASE_CONFIDENCE + extra_tokens as f64 * TOKEN_OVERLAP_EXTRA_TOKEN_BONUS)
        .min(TOKEN_OVERLAP_MAX_CONFIDENCE)
}

fn ensure_event_node(connection: &Connection, event: &ContextObject) -> ContextdResult<String> {
    upsert_context_node_with_object_id(connection, "event", event)
}

fn ensure_object_node(connection: &Connection, object: &ContextObject) -> ContextdResult<String> {
    upsert_context_node_with_object_id(connection, "object", object)
}

fn upsert_context_node_with_object_id(
    connection: &Connection,
    kind: &str,
    object: &ContextObject,
) -> ContextdResult<String> {
    validate_node_kind(kind)?;
    upsert_node_with_key(connection, &object.id, kind, &object.title, &object.id)
}

fn upsert_node_with_key(
    connection: &Connection,
    id: &str,
    kind: &str,
    label: &str,
    normalized_key: &str,
) -> ContextdResult<String> {
    if let Some(existing_id) = connection
        .query_row(
            "select id from entity_nodes where kind = ?1 and normalized_key = ?2",
            params![kind, normalized_key],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(context_index::sqlite_error("could not read entity node"))?
    {
        connection
            .execute(
                "update entity_nodes set label = ?2 where id = ?1",
                params![&existing_id, label],
            )
            .map_err(context_index::sqlite_error("could not update entity node label"))?;
        return Ok(existing_id);
    }

    connection
        .execute(
            "insert into entity_nodes (id, kind, label, normalized_key)
             values (?1, ?2, ?3, ?4)",
            params![id, kind, label, normalized_key],
        )
        .map_err(context_index::sqlite_error("could not insert entity node"))?;
    Ok(id.to_string())
}

fn validate_node_kind(kind: &str) -> ContextdResult<()> {
    match kind {
        "person" | "place" | "project" | "topic" | "event" | "object" => Ok(()),
        _ => Err(ContextdError::new(format!(
            "unsupported entity node kind: {kind}"
        ))),
    }
}

fn load_event_objects(connection: &Connection) -> ContextdResult<Vec<ContextObject>> {
    load_context_objects(
        connection,
        "select json_payload
         from context_objects
         where kind = 'event'
         order by coalesce(event_start, 0) asc, title asc, id asc",
    )
}

fn load_linkable_objects(connection: &Connection) -> ContextdResult<Vec<ContextObject>> {
    load_context_objects(
        connection,
        "select json_payload
         from context_objects
         where kind in ('file', 'photo', 'web_page', 'browser_history_snapshot', 'browser_bookmark')
         order by title asc, id asc",
    )
}

fn load_context_objects(connection: &Connection, sql: &str) -> ContextdResult<Vec<ContextObject>> {
    let mut statement = connection
        .prepare(sql)
        .map_err(context_index::sqlite_error("could not prepare graph context object query"))?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(context_index::sqlite_error("could not query graph context objects"))?;
    let mut objects = Vec::new();
    for row in rows {
        let json_payload =
            row.map_err(context_index::sqlite_error("could not read graph context object row"))?;
        let object = serde_json::from_str::<ContextObject>(&json_payload)
            .map_err(context_index::json_error("could not deserialize graph context object"))?;
        objects.push(object);
    }
    Ok(objects)
}

pub(crate) fn object_for_related_edge(
    connection: &Connection,
    object_id: &str,
) -> ContextdResult<Option<ContextObject>> {
    get_context_object_by_id(connection, object_id)
}

fn entity_strings(entities: &Value, key: &str) -> Vec<String> {
    let Some(values) = entities.get(key).and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    values
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .filter_map(|value| {
            let normalized = normalize_label(value);
            if seen.insert(normalized) {
                Some(value.to_string())
            } else {
                None
            }
        })
        .collect()
}

fn object_source_id(object: &ContextObject) -> Option<String> {
    object
        .source
        .permission_scope
        .get("sourceId")
        .and_then(Value::as_str)
        .or_else(|| {
            object
                .retrieval
                .rank_hints
                .get("sourceId")
                .and_then(Value::as_str)
        })
        .map(ToOwned::to_owned)
}

fn object_tokens(object: &ContextObject) -> BTreeSet<String> {
    let mut tokens = semantic_tokens(&object.title);
    if let Some(text_preview) = object.text_preview.as_deref() {
        tokens.extend(semantic_tokens(text_preview));
    }
    if let Some(summary) = object.summary.as_deref() {
        tokens.extend(semantic_tokens(summary));
    }
    for token in &object.retrieval.lexical_tokens {
        tokens.extend(semantic_tokens(token));
    }
    tokens
}

fn semantic_tokens(value: &str) -> BTreeSet<String> {
    tokenize(value)
        .into_iter()
        .filter(|token| token.len() >= 2)
        .filter(|token| !is_stopword(token))
        .collect()
}

fn tokenize(value: &str) -> Vec<String> {
    let normalized = normalize_label(value);
    let mut tokens = Vec::new();
    let mut current = String::new();
    for character in normalized.chars() {
        if character.is_ascii_alphanumeric() || character == '_' {
            current.push(character);
        } else if !current.is_empty() {
            tokens.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn is_stopword(value: &str) -> bool {
    matches!(
        value,
        "a" | "an"
            | "and"
            | "are"
            | "as"
            | "at"
            | "be"
            | "by"
            | "for"
            | "from"
            | "in"
            | "into"
            | "is"
            | "it"
            | "near"
            | "of"
            | "on"
            | "or"
            | "the"
            | "to"
            | "with"
    )
}

fn normalize_label(label: &str) -> String {
    let mut normalized = String::new();
    let mut previous_space = false;
    for character in label.trim().chars() {
        let mapped = strip_diacritic(character);
        let mapped_chars = mapped
            .map(|value| value.chars().collect::<Vec<_>>())
            .unwrap_or_else(|| vec![character]);
        for lowered in mapped_chars
            .into_iter()
            .flat_map(|character| character.to_lowercase())
        {
            if is_combining_mark(lowered) {
                continue;
            }
            if lowered.is_whitespace() {
                if !previous_space && !normalized.is_empty() {
                    normalized.push(' ');
                    previous_space = true;
                }
            } else {
                normalized.push(lowered);
                previous_space = false;
            }
        }
    }
    normalized.trim().to_string()
}

fn strip_diacritic(character: char) -> Option<&'static str> {
    match character {
        'À' | 'Á' | 'Â' | 'Ã' | 'Ä' | 'Å' | 'Ā' | 'Ă' | 'Ą' | 'à' | 'á' | 'â' | 'ã' | 'ä' | 'å'
        | 'ā' | 'ă' | 'ą' => Some("a"),
        'Æ' | 'æ' => Some("ae"),
        'Ç' | 'Ć' | 'Ĉ' | 'Ċ' | 'Č' | 'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => Some("c"),
        'Ð' | 'Ď' | 'Đ' | 'ð' | 'ď' | 'đ' => Some("d"),
        'È' | 'É' | 'Ê' | 'Ë' | 'Ē' | 'Ĕ' | 'Ė' | 'Ę' | 'Ě' | 'è' | 'é' | 'ê' | 'ë' | 'ē'
        | 'ĕ' | 'ė' | 'ę' | 'ě' => Some("e"),
        'Ĝ' | 'Ğ' | 'Ġ' | 'Ģ' | 'ĝ' | 'ğ' | 'ġ' | 'ģ' => Some("g"),
        'Ĥ' | 'Ħ' | 'ĥ' | 'ħ' => Some("h"),
        'Ì' | 'Í' | 'Î' | 'Ï' | 'Ĩ' | 'Ī' | 'Ĭ' | 'Į' | 'İ' | 'ì' | 'í' | 'î' | 'ï' | 'ĩ'
        | 'ī' | 'ĭ' | 'į' | 'ı' => Some("i"),
        'Ĵ' | 'ĵ' => Some("j"),
        'Ķ' | 'ķ' | 'ĸ' => Some("k"),
        'Ĺ' | 'Ļ' | 'Ľ' | 'Ŀ' | 'Ł' | 'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' => Some("l"),
        'Ñ' | 'Ń' | 'Ņ' | 'Ň' | 'ñ' | 'ń' | 'ņ' | 'ň' => Some("n"),
        'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' | 'Ø' | 'Ō' | 'Ŏ' | 'Ő' | 'ò' | 'ó' | 'ô' | 'õ' | 'ö'
        | 'ø' | 'ō' | 'ŏ' | 'ő' => Some("o"),
        'Œ' | 'œ' => Some("oe"),
        'Ŕ' | 'Ŗ' | 'Ř' | 'ŕ' | 'ŗ' | 'ř' => Some("r"),
        'Ś' | 'Ŝ' | 'Ş' | 'Š' | 'ś' | 'ŝ' | 'ş' | 'š' | 'ß' => Some("s"),
        'Ţ' | 'Ť' | 'Ŧ' | 'ţ' | 'ť' | 'ŧ' => Some("t"),
        'Ù' | 'Ú' | 'Û' | 'Ü' | 'Ũ' | 'Ū' | 'Ŭ' | 'Ů' | 'Ű' | 'Ų' | 'ù' | 'ú' | 'û' | 'ü'
        | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => Some("u"),
        'Ŵ' | 'ŵ' => Some("w"),
        'Ý' | 'Ÿ' | 'Ŷ' | 'ý' | 'ÿ' | 'ŷ' => Some("y"),
        'Ź' | 'Ż' | 'Ž' | 'ź' | 'ż' | 'ž' => Some("z"),
        _ => None,
    }
}

fn is_combining_mark(character: char) -> bool {
    matches!(
        character as u32,
        0x0300..=0x036f | 0x1ab0..=0x1aff | 0x1dc0..=0x1dff | 0x20d0..=0x20ff | 0xfe20..=0xfe2f
    )
}

fn deterministic_entity_node_id(kind: &str, normalized_key: &str) -> String {
    let slug = slugify(normalized_key);
    let hash = fnv1a64(format!("{kind}:{normalized_key}").as_bytes());
    format!("entity:{kind}:{slug}:{hash:016x}")
}

fn slugify(value: &str) -> String {
    let mut slug = String::new();
    let mut previous_dash = false;
    for character in value.chars() {
        if character.is_ascii_alphanumeric() {
            slug.push(character);
            previous_dash = false;
        } else if !previous_dash && !slug.is_empty() {
            slug.push('-');
            previous_dash = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        "node".to_string()
    } else {
        slug.chars().take(48).collect()
    }
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash = 0xcbf29ce484222325_u64;
    for byte in bytes {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn clean_evidence(evidence: &[String]) -> Vec<String> {
    let mut cleaned = Vec::new();
    for item in evidence {
        let item = item.trim();
        if item.is_empty() || cleaned.iter().any(|existing| existing == item) {
            continue;
        }
        cleaned.push(item.to_string());
        if cleaned.len() >= MAX_EDGE_EVIDENCE {
            break;
        }
    }
    cleaned
}

fn merge_evidence(existing: Vec<String>, incoming: Vec<String>) -> Vec<String> {
    let mut merged = Vec::new();
    for item in existing.into_iter().chain(incoming) {
        if item.trim().is_empty() || merged.iter().any(|existing| existing == &item) {
            continue;
        }
        merged.push(item);
        if merged.len() >= MAX_EDGE_EVIDENCE {
            break;
        }
    }
    merged
}

fn parse_evidence_json(value: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(value).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::{
        upsert_context_object, ContextIndex, ContextObjectFreshness, ContextObjectPrivacy,
        ContextObjectProvenance, ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
    };
    use serde_json::json;

    const OCT_2025_START: u64 = 1_759_276_800_000;
    const OCT_14_2025: u64 = OCT_2025_START + 13 * DAY_MS;
    const OCT_15_2025: u64 = OCT_2025_START + 14 * DAY_MS;
    const OCT_17_2025: u64 = OCT_2025_START + 16 * DAY_MS;
    const OCT_20_2025: u64 = OCT_2025_START + 19 * DAY_MS;
    const DEC_1_2025: u64 = OCT_2025_START + 61 * DAY_MS;

    #[test]
    fn node_normalization_deduplicates_case_and_diacritics() {
        let index = ContextIndex::open_in_memory().expect("in-memory index should initialize");

        let first = ensure_node(index.connection(), "person", "Anna Berg")
            .expect("first node should upsert");
        let second = ensure_node(index.connection(), "person", " anna berg ")
            .expect("case-only duplicate should upsert");
        let third = ensure_node(index.connection(), "person", "Ánna Bérg")
            .expect("diacritic duplicate should upsert");
        let counts = graph_counts(index.connection()).expect("graph should count");

        assert_eq!(first, second);
        assert_eq!(first, third);
        assert_eq!(counts.node_count, 1);
    }

    #[test]
    fn temporal_linker_scales_by_event_window_distance() {
        let service = ContextdService::in_memory();
        insert_event(
            &service,
            "event-october-conference",
            "October Nordic AI Conference",
            OCT_14_2025,
            OCT_17_2025,
        );
        insert_file(&service, "file-oct-15", "Workshop Notes.md", OCT_15_2025);
        insert_file(&service, "file-oct-20", "Post Event Followup.md", OCT_20_2025);
        insert_file(&service, "file-dec-1", "December Notes.md", DEC_1_2025);

        rebuild_graph(&service).expect("graph should rebuild");
        let index = service.index().expect("index should lock");
        let related = related_objects(index.connection(), "event-october-conference", 0.0)
            .expect("related objects should load");

        let strong = related_edge(&related, "file-oct-15", "temporal-proximity");
        let weak = related_edge(&related, "file-oct-20", "temporal-proximity");
        assert!((strong.confidence - SAME_EVENT_WINDOW_CONFIDENCE).abs() < f64::EPSILON);
        assert!((weak.confidence - EDGE_EVENT_WINDOW_CONFIDENCE).abs() < f64::EPSILON);
        assert!(related_edge_optional(&related, "file-dec-1", "temporal-proximity").is_none());
    }

    #[test]
    fn temporal_linker_uses_photo_captured_at_against_event_windows() {
        let service = ContextdService::in_memory();
        insert_event(
            &service,
            "event-october-conference",
            "October Nordic AI Conference",
            OCT_14_2025,
            OCT_17_2025,
        );
        insert_photo(
            &service,
            "photo-oct-15",
            "IMG in October Conference",
            OCT_15_2025,
        );
        insert_photo(&service, "photo-dec-1", "December Photo", DEC_1_2025);

        rebuild_graph(&service).expect("graph should rebuild");
        let index = service.index().expect("index should lock");
        let related = related_objects(index.connection(), "event-october-conference", 0.0)
            .expect("related objects should load");

        let photo = related_edge(&related, "photo-oct-15", "temporal-proximity");
        assert!((photo.confidence - SAME_EVENT_WINDOW_CONFIDENCE).abs() < f64::EPSILON);
        assert!(photo
            .evidence
            .iter()
            .any(|evidence| evidence == "captured during/near event October Nordic AI Conference"));
        assert!(related_edge_optional(&related, "photo-dec-1", "temporal-proximity").is_none());
    }

    #[test]
    fn token_linker_connects_shared_event_title_tokens_without_decoys() {
        let service = ContextdService::in_memory();
        insert_event(
            &service,
            "event-october-conference",
            "October Nordic AI Conference",
            OCT_14_2025,
            OCT_17_2025,
        );
        insert_file(
            &service,
            "file-agenda",
            "Nordic AI Conference agenda.md",
            DEC_1_2025,
        );
        insert_file(&service, "file-groceries", "Groceries.md", DEC_1_2025);

        rebuild_graph(&service).expect("graph should rebuild");
        let index = service.index().expect("index should lock");
        let related = related_objects(index.connection(), "event-october-conference", 0.0)
            .expect("related objects should load");

        let agenda = related_edge(&related, "file-agenda", "lexical-affinity");
        assert!((agenda.confidence - 0.6).abs() < f64::EPSILON);
        assert!(agenda
            .evidence
            .iter()
            .any(|evidence| evidence == "shares tokens [ai, conference, nordic] with event title"));
        assert!(related_edge_optional(&related, "file-groceries", "lexical-affinity").is_none());
    }

    #[test]
    fn rebuild_is_idempotent_and_writes_one_audit_row_per_build() {
        let service = ContextdService::in_memory();
        insert_event(
            &service,
            "event-october-conference",
            "October Nordic AI Conference",
            OCT_14_2025,
            OCT_17_2025,
        );
        insert_file(&service, "file-oct-15", "Workshop Notes.md", OCT_15_2025);

        let first = rebuild_graph(&service).expect("first graph build should run");
        let second = rebuild_graph(&service).expect("second graph build should run");
        let index = service.index().expect("index should lock");
        let counts = graph_counts(index.connection()).expect("graph should count");
        let related = related_objects(index.connection(), "event-october-conference", 0.0)
            .expect("related objects should load");
        let audits = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let build_audits = audits
            .iter()
            .filter(|event| event.action == "graph.build")
            .count();

        assert_eq!(first.total_node_count, second.total_node_count);
        assert_eq!(first.total_edge_count, second.total_edge_count);
        assert_eq!(counts.edge_count, first.total_edge_count);
        assert_eq!(
            related
                .iter()
                .filter(|edge| edge.object_id == "file-oct-15" && edge.relation == "temporal-proximity")
                .count(),
            1
        );
        assert_eq!(build_audits, 2);
    }

    fn related_edge<'a>(
        related: &'a [RelatedObject],
        object_id: &str,
        relation: &str,
    ) -> &'a RelatedObject {
        related_edge_optional(related, object_id, relation).expect("related edge should exist")
    }

    fn related_edge_optional<'a>(
        related: &'a [RelatedObject],
        object_id: &str,
        relation: &str,
    ) -> Option<&'a RelatedObject> {
        related
            .iter()
            .find(|edge| edge.object_id == object_id && edge.relation == relation)
    }

    fn insert_event(
        service: &ContextdService,
        id: &str,
        title: &str,
        start: u64,
        end: u64,
    ) {
        let object = fixture_object(id, "event", title, None, Some(start), Some(end), json!({
            "people": ["Anna Berg", "anna berg"],
            "places": ["Stockholm Waterfront"]
        }));
        let index = service.index().expect("index should lock");
        upsert_context_object(index.connection(), object, &token_fixture(title))
            .expect("event should upsert");
    }

    fn insert_file(service: &ContextdService, id: &str, title: &str, modified_at: u64) {
        let object = fixture_object(id, "file", title, Some(modified_at), None, None, json!({}));
        let index = service.index().expect("index should lock");
        upsert_context_object(index.connection(), object, &token_fixture(title))
            .expect("file should upsert");
    }

    fn insert_photo(service: &ContextdService, id: &str, title: &str, captured_at: u64) {
        let object = ContextObject {
            id: id.to_string(),
            kind: "photo".to_string(),
            source: ContextObjectSource {
                adapter: "photos".to_string(),
                external_id: id.to_string(),
                uri: Some(format!("photos://asset/{id}")),
                permission_scope: json!({
                    "sourceId": "app:com.apple.Photos",
                    "level": "preview",
                    "metadataOnly": true,
                }),
            },
            title: title.to_string(),
            text_preview: None,
            summary: None,
            time: ContextObjectTime {
                created_at: Some(captured_at),
                modified_at: None,
                last_used_at: None,
                event_start: None,
                event_end: None,
            },
            entities: json!({}),
            media: json!({
                "attributes": {
                    "capturedAt": captured_at,
                }
            }),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: token_fixture(title),
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "capturedAt": captured_at,
                    "extension": "heic",
                    "sourceId": "app:com.apple.Photos",
                }),
                confidence: 1.0,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "low".to_string(),
                local_only: true,
                redaction_policy: "metadata-only".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: captured_at,
                extractor_version: "fixture".to_string(),
                evidence: Vec::new(),
            },
            freshness: ContextObjectFreshness {
                source_updated_at: Some(captured_at),
                indexed_at: captured_at,
                extraction_version: "fixture".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(captured_at),
            },
        };
        let index = service.index().expect("index should lock");
        upsert_context_object(index.connection(), object, &token_fixture(title))
            .expect("photo should upsert");
    }

    fn fixture_object(
        id: &str,
        kind: &str,
        title: &str,
        modified_at: Option<u64>,
        event_start: Option<u64>,
        event_end: Option<u64>,
        entities: Value,
    ) -> ContextObject {
        let extension = title
            .rsplit_once('.')
            .map(|(_, extension)| extension.to_ascii_lowercase());
        ContextObject {
            id: id.to_string(),
            kind: kind.to_string(),
            source: ContextObjectSource {
                adapter: if kind == "event" { "calendar" } else { "finder" }.to_string(),
                external_id: format!("/fixture/{id}-{title}"),
                uri: Some(format!("fixture://{id}")),
                permission_scope: json!({
                    "sourceId": if kind == "event" { "app:com.apple.iCal" } else { "finder:fixture" },
                    "level": "metadata",
                }),
            },
            title: title.to_string(),
            text_preview: None,
            summary: None,
            time: ContextObjectTime {
                created_at: None,
                modified_at,
                last_used_at: None,
                event_start,
                event_end,
            },
            entities,
            media: json!({}),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: token_fixture(title),
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "extension": extension,
                    "sourceId": if kind == "event" { "app:com.apple.iCal" } else { "finder:fixture" },
                }),
                confidence: 1.0,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: if kind == "event" { "medium" } else { "low" }.to_string(),
                local_only: true,
                redaction_policy: "fixture".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: OCT_2025_START,
                extractor_version: "fixture".to_string(),
                evidence: Vec::new(),
            },
            freshness: ContextObjectFreshness {
                source_updated_at: modified_at.or(event_start),
                indexed_at: OCT_2025_START,
                extraction_version: "fixture".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(OCT_2025_START),
            },
        }
    }

    fn token_fixture(value: &str) -> Vec<String> {
        tokenize(value)
    }
}
