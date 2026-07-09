use super::audit_log::{self, AuditEventInput};
use super::context_index::ContextEvidence;
use super::embeddings::{self, EmbeddingProvider};
use super::entity_graph;
use super::retrieval::{self, ContextQuery, RankedResult};
use super::{epoch_ms, ContextdResult, ContextdService};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, HashMap, HashSet};

const MAX_COMPILED_RESULTS: usize = 50;
const IMAGE_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "png", "heic", "heif", "gif", "tiff", "tif", "webp",
];
const PRESENTATION_EXTENSIONS: &[&str] = &["ppt", "pptx", "key", "odp"];
const SPREADSHEET_EXTENSIONS: &[&str] = &["xls", "xlsx", "csv", "numbers"];
const DOCUMENT_EXTENSIONS: &[&str] = &["doc", "docx", "pages", "txt", "md", "rtf"];
/// Sprint 5 graph proximity weight for edge-sourced retrieval candidates.
///
/// The graph expansion score is `edge_confidence * (2.0 * W_GRAPH)`, so the
/// current graph contribution is the requested `edge_confidence * 0.60`.
const W_GRAPH: f64 = 0.30;
const GRAPH_EDGE_SCORE_MULTIPLIER: f64 = 2.0 * W_GRAPH;
const GRAPH_EXPANSION_MIN_CONFIDENCE: f64 = 0.40;
const EVENT_ANCHOR_MIN_SCORE: f64 = 0.30;
const EVENT_ANCHOR_COMPETITION_RATIO: f64 = 0.75;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RetrievalIntent {
    #[serde(default = "default_retrieve_action")]
    pub action: String,
    #[serde(default)]
    pub target_kinds: Vec<RetrieveTargetKind>,
    #[serde(default)]
    pub qualifiers: Vec<String>,
    #[serde(default)]
    pub time_constraint: RetrievalTimeConstraint,
    #[serde(default)]
    pub surface_hint: RetrievalSurfaceHint,
    #[serde(default)]
    pub confidence: f64,
    #[serde(default)]
    pub raw_utterance: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RetrieveTargetKind {
    File,
    Photo,
    Document,
    Presentation,
    Spreadsheet,
    Pdf,
    Screenshot,
    Any,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RetrievalTimeConstraint {
    pub kind: RetrievalTimeConstraintKind,
    #[serde(default)]
    pub start: Option<u64>,
    #[serde(default)]
    pub end: Option<u64>,
    #[serde(default)]
    pub label: Option<String>,
}

impl Default for RetrievalTimeConstraint {
    fn default() -> Self {
        Self {
            kind: RetrievalTimeConstraintKind::None,
            start: None,
            end: None,
            label: None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RetrievalTimeConstraintKind {
    Range,
    Relative,
    None,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RetrievalSurfaceHint {
    AssetBrowser,
    SearchWorkspace,
    None,
}

impl Default for RetrievalSurfaceHint {
    fn default() -> Self {
        Self::None
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RetrievalPlan {
    pub intent: RetrievalIntent,
    pub steps: Vec<PlanStep>,
    pub compiled_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub index: usize,
    pub channel: String,
    pub rationale: String,
    pub query: ContextQuery,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompiledRetrieval {
    pub plan: RetrievalPlan,
    pub results: Vec<RankedResult>,
    pub event_groups: Vec<EventGroup>,
    pub per_step_counts: Vec<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EventGroup {
    pub event: RankedResult,
    pub member_object_ids: Vec<String>,
    pub member_counts_by_kind: BTreeMap<String, usize>,
    pub anchor_confidence: f64,
}

pub fn compile(intent: RetrievalIntent) -> RetrievalPlan {
    compile_at(intent, epoch_ms())
}

pub(crate) fn compile_at(intent: RetrievalIntent, compiled_at: u64) -> RetrievalPlan {
    compile_at_with_semantic(intent, compiled_at, false)
}

pub(crate) fn compile_at_with_semantic(
    intent: RetrievalIntent,
    compiled_at: u64,
    semantic_available: bool,
) -> RetrievalPlan {
    let target_filters = target_filters(&intent.target_kinds);
    let has_time = intent.time_constraint.kind != RetrievalTimeConstraintKind::None;
    let qualifier_text = qualifier_text(&intent.qualifiers);
    let has_qualifiers = qualifier_text.is_some();
    let has_target_kinds = !intent.target_kinds.is_empty();
    let mut steps = Vec::new();

    if has_time {
        let mut query = base_query(&target_filters);
        apply_time_filter(&mut query, &intent.time_constraint);
        push_step(
            &mut steps,
            "time-window",
            format!(
                "files of requested kinds modified {}",
                describe_time_constraint(&intent.time_constraint)
            ),
            query,
        );
    }

    if let Some(text) = qualifier_text.clone() {
        let mut query = base_query(&target_filters);
        query.text = Some(text.clone());
        apply_time_filter(&mut query, &intent.time_constraint);
        push_step(
            &mut steps,
            "lexical",
            lexical_rationale(&text, has_target_kinds),
            query,
        );

        if has_target_kinds {
            let mut query = ContextQuery {
                text: Some(text.clone()),
                limit: MAX_COMPILED_RESULTS,
                ..ContextQuery::default()
            };
            apply_time_filter(&mut query, &intent.time_constraint);
            push_step(
                &mut steps,
                "lexical-broad",
                format!("matches qualifiers '{text}' without target filters to catch miskinds"),
                query,
            );
        }

        if semantic_available {
            let mut query = base_query(&target_filters);
            query.text = Some(text.clone());
            apply_time_filter(&mut query, &intent.time_constraint);
            push_step(
                &mut steps,
                "semantic",
                format!("semantic similarity over embedded content for '{text}'"),
                query,
            );
        }
    }

    if steps.is_empty() && !has_time && !has_qualifiers {
        let query = base_query(&target_filters);
        push_step(
            &mut steps,
            "metadata-recent",
            "recent files of requested kinds".to_string(),
            query,
        );
    }

    RetrievalPlan {
        intent,
        steps,
        compiled_at,
    }
}

pub fn execute(connection: &Connection, plan: RetrievalPlan) -> ContextdResult<CompiledRetrieval> {
    execute_with_semantic(connection, plan, None)
}

pub fn execute_with_semantic(
    connection: &Connection,
    mut plan: RetrievalPlan,
    semantic_provider: Option<&dyn EmbeddingProvider>,
) -> ContextdResult<CompiledRetrieval> {
    let mut per_step_counts = Vec::with_capacity(plan.steps.len() + 1);
    let mut first_step_rationale_by_id: HashMap<String, String> = HashMap::new();
    let mut best_result_by_id: HashMap<String, RankedResult> = HashMap::new();
    let mut lexical_event_ids = HashSet::new();
    let mut lexical_events = Vec::new();

    let original_steps = plan.steps.clone();
    let mut semantic_skip_reason = None::<String>;
    for step in &original_steps {
        let step_results = if step.channel == "semantic" {
            if let Some(provider) = semantic_provider {
                match retrieval::search_with_semantic(connection, step.query.clone(), provider) {
                    Ok(results) => results,
                    Err(error) => {
                        semantic_skip_reason = Some(error.message);
                        Vec::new()
                    }
                }
            } else {
                semantic_skip_reason = Some("provider-unavailable".to_string());
                Vec::new()
            }
        } else {
            retrieval::search(connection, step.query.clone())?
        };
        per_step_counts.push(step_results.len());
        let is_lexical_step = is_lexical_step(&step.channel);

        for result in step_results {
            if is_lexical_step
                && result.object.kind == "event"
                && lexical_event_ids.insert(result.object.id.clone())
            {
                lexical_events.push(GraphExpansionSeed {
                    event_node_id: result.object.id.clone(),
                    title: result.object.title.clone(),
                });
            }
            merge_ranked_result(
                &mut first_step_rationale_by_id,
                &mut best_result_by_id,
                result,
                step.rationale.clone(),
            );
        }
    }

    if !lexical_events.is_empty() {
        let graph_step = graph_expansion_step(plan.steps.len(), &lexical_events);
        let graph_results = graph_expansion_results(connection, &lexical_events)?;
        let graph_results = verify_graph_expansion_results(connection, graph_results)?;
        per_step_counts.push(graph_results.len());
        for (result, rationale) in graph_results {
            merge_ranked_result(
                &mut first_step_rationale_by_id,
                &mut best_result_by_id,
                result,
                rationale,
            );
        }
        plan.steps.push(graph_step);
    }

    let mut results = best_result_by_id
        .into_iter()
        .map(|(object_id, mut result)| {
            let label = first_step_rationale_by_id
                .get(&object_id)
                .cloned()
                .unwrap_or_else(|| "returned by retrieval plan".to_string());
            result.evidence.push(ContextEvidence {
                kind: "plan-step".to_string(),
                label,
                uri: result.object.source.uri.clone(),
                snippet: None,
            });
            result
        })
        .collect::<Vec<_>>();

    results.sort_by(|left, right| {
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
    results.truncate(MAX_COMPILED_RESULTS);

    let event_groups = event_groups(connection, &results)?;
    let event_anchor_rationale = event_anchor_rationale(&event_groups);
    if let Some(rationale) = event_anchor_rationale.clone() {
        push_step(
            &mut plan.steps,
            "event-anchoring",
            rationale,
            ContextQuery::default(),
        );
        per_step_counts.push(0);
    }

    if semantic_skip_reason.is_none()
        && qualifier_text(&plan.intent.qualifiers).is_some()
        && !plan.steps.iter().any(|step| step.channel == "semantic")
    {
        semantic_skip_reason = Some("provider-unavailable".to_string());
    }

    audit_log::append(
        connection,
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "compiler.run".to_string(),
            object_id: None,
            source_id: None,
            details: json!({
                "intentSummary": intent_summary(&plan.intent),
                "stepChannels": plan.steps.iter().map(|step| step.channel.as_str()).collect::<Vec<_>>(),
                "perStepCounts": per_step_counts.clone(),
                "totalResults": results.len(),
                "eventGroupCount": event_groups.len(),
                "eventAnchorObjectIds": event_groups.iter().map(|group| group.event.object.id.as_str()).collect::<Vec<_>>(),
                "eventAnchorRationale": event_anchor_rationale,
                "semanticSkippedReason": semantic_skip_reason,
            }),
        },
    )?;

    Ok(CompiledRetrieval {
        plan,
        results,
        event_groups,
        per_step_counts,
    })
}

fn event_groups(connection: &Connection, results: &[RankedResult]) -> ContextdResult<Vec<EventGroup>> {
    let anchors = event_anchors(results);
    let mut groups = Vec::with_capacity(anchors.len());

    for anchor in anchors {
        let related_ids = entity_graph::related_objects(
            connection,
            &anchor.object.id,
            GRAPH_EXPANSION_MIN_CONFIDENCE,
        )?
        .into_iter()
        .map(|edge| edge.object_id)
        .collect::<HashSet<_>>();
        let mut member_object_ids = Vec::new();
        let mut member_counts_by_kind = BTreeMap::new();

        for result in results {
            if result.object.id == anchor.object.id {
                continue;
            }

            if related_ids.contains(&result.object.id)
                || modified_inside_event_window(result, &anchor)
            {
                member_object_ids.push(result.object.id.clone());
                *member_counts_by_kind
                    .entry(result.object.kind.clone())
                    .or_insert(0) += 1;
            }
        }

        groups.push(EventGroup {
            event: anchor.clone(),
            member_object_ids,
            member_counts_by_kind,
            anchor_confidence: anchor.score,
        });
    }

    Ok(groups)
}

fn event_anchors(results: &[RankedResult]) -> Vec<&RankedResult> {
    let events = results
        .iter()
        .filter(|result| result.object.kind == "event" && result.score.is_finite())
        .collect::<Vec<_>>();
    let Some(best_score) = events
        .iter()
        .map(|result| result.score)
        .max_by(f64::total_cmp)
    else {
        return Vec::new();
    };
    let competing_score = best_score * EVENT_ANCHOR_COMPETITION_RATIO;

    events
        .into_iter()
        .filter(|result| {
            result.score >= EVENT_ANCHOR_MIN_SCORE && result.score >= competing_score
        })
        .collect()
}

fn modified_inside_event_window(result: &RankedResult, event: &RankedResult) -> bool {
    let Some(modified_at) = result.object.time.modified_at else {
        return false;
    };
    let Some(event_start) = event.object.time.event_start else {
        return false;
    };
    let event_end = event.object.time.event_end.unwrap_or(event_start);
    modified_at >= event_start && modified_at <= event_end
}

fn event_anchor_rationale(event_groups: &[EventGroup]) -> Option<String> {
    match event_groups {
        [] => None,
        [group] => Some(format!("anchored to event '{}'", group.event.object.title)),
        groups => Some(format!(
            "confidence split between {} events \u{2014} grouping by event",
            groups.len()
        )),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct GraphExpansionSeed {
    event_node_id: String,
    title: String,
}

fn merge_ranked_result(
    first_step_rationale_by_id: &mut HashMap<String, String>,
    best_result_by_id: &mut HashMap<String, RankedResult>,
    result: RankedResult,
    rationale: String,
) {
    let object_id = result.object.id.clone();
    first_step_rationale_by_id
        .entry(object_id.clone())
        .or_insert(rationale);
    let should_replace = best_result_by_id
        .get(&object_id)
        .map(|current| result.score > current.score)
        .unwrap_or(true);
    if should_replace {
        best_result_by_id.insert(object_id, result);
    }
}

fn is_lexical_step(channel: &str) -> bool {
    matches!(channel, "lexical" | "lexical-broad")
}

fn graph_expansion_step(index: usize, events: &[GraphExpansionSeed]) -> PlanStep {
    let event_titles = events
        .iter()
        .map(|event| event.title.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    PlanStep {
        index,
        channel: "graph-expansion".to_string(),
        rationale: format!("expands objects related to lexical event matches: {event_titles}"),
        query: ContextQuery::default(),
    }
}

fn graph_expansion_results(
    connection: &Connection,
    events: &[GraphExpansionSeed],
) -> ContextdResult<Vec<(RankedResult, String)>> {
    let mut results = Vec::new();
    for event in events {
        let related = entity_graph::related_objects(
            connection,
            &event.event_node_id,
            GRAPH_EXPANSION_MIN_CONFIDENCE,
        )?;
        for edge in related {
            let Some(object) = entity_graph::object_for_related_edge(connection, &edge.object_id)? else {
                continue;
            };
            let relation_label = graph_relation_label(&edge.relation);
            let rationale = format!("related to event '{}' via {relation_label}", event.title);
            let evidence = edge
                .evidence
                .iter()
                .map(|label| ContextEvidence {
                    kind: "graph-edge".to_string(),
                    label: label.clone(),
                    uri: object.source.uri.clone(),
                    snippet: None,
                })
                .collect::<Vec<_>>();
            results.push((
                RankedResult {
                    object,
                    score: edge.confidence * GRAPH_EDGE_SCORE_MULTIPLIER,
                    evidence,
                },
                rationale,
            ));
        }
    }
    Ok(results)
}

fn verify_graph_expansion_results(
    connection: &Connection,
    results: Vec<(RankedResult, String)>,
) -> ContextdResult<Vec<(RankedResult, String)>> {
    let mut rationale_by_id = results
        .iter()
        .map(|(result, rationale)| (result.object.id.clone(), rationale.clone()))
        .collect::<HashMap<_, _>>();
    let ranked = results
        .into_iter()
        .map(|(result, _)| result)
        .collect::<Vec<_>>();
    retrieval::verify_ranked_results_on_access(connection, ranked, epoch_ms()).map(|verified| {
        verified
            .into_iter()
            .filter_map(|result| {
                rationale_by_id
                    .remove(&result.object.id)
                    .map(|rationale| (result, rationale))
            })
            .collect()
    })
}

fn graph_relation_label(relation: &str) -> &'static str {
    match relation {
        "temporal-proximity" => "temporal proximity",
        "lexical-affinity" => "lexical affinity",
        "attended-by" => "shared attendance",
        "located-at" => "shared location",
        _ => "graph proximity",
    }
}

impl ContextdService {
    pub fn retrieve(&self, intent: RetrievalIntent) -> ContextdResult<CompiledRetrieval> {
        let index = self.index()?;
        let provider = embeddings::configured_ollama_embedder(index.connection())?;
        let semantic_available = provider.is_available();
        let plan = compile_at_with_semantic(intent, epoch_ms(), semantic_available);
        if semantic_available {
            execute_with_semantic(index.connection(), plan, Some(&provider))
        } else {
            execute_with_semantic(index.connection(), plan, None)
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TargetFilters {
    kinds: Vec<String>,
    extensions: Vec<String>,
}

fn target_filters(target_kinds: &[RetrieveTargetKind]) -> TargetFilters {
    let mut filters = TargetFilters {
        kinds: Vec::new(),
        extensions: Vec::new(),
    };

    for kind in target_kinds {
        match kind {
            RetrieveTargetKind::Photo => {
                push_unique(&mut filters.kinds, "photo");
                push_unique(&mut filters.kinds, "file");
                push_extensions(&mut filters.extensions, IMAGE_EXTENSIONS);
            }
            RetrieveTargetKind::Screenshot => {
                push_unique(&mut filters.kinds, "photo");
                push_unique(&mut filters.kinds, "file");
                push_extensions(&mut filters.extensions, IMAGE_EXTENSIONS);
            }
            RetrieveTargetKind::Presentation => {
                push_unique(&mut filters.kinds, "file");
                push_extensions(&mut filters.extensions, PRESENTATION_EXTENSIONS);
            }
            RetrieveTargetKind::Spreadsheet => {
                push_unique(&mut filters.kinds, "file");
                push_extensions(&mut filters.extensions, SPREADSHEET_EXTENSIONS);
            }
            RetrieveTargetKind::Pdf => {
                push_unique(&mut filters.kinds, "file");
                push_unique(&mut filters.extensions, "pdf");
            }
            RetrieveTargetKind::Document => {
                push_unique(&mut filters.kinds, "file");
                push_extensions(&mut filters.extensions, DOCUMENT_EXTENSIONS);
            }
            RetrieveTargetKind::File | RetrieveTargetKind::Any => {
                push_unique(&mut filters.kinds, "file");
            }
        }
    }

    filters
}

fn base_query(filters: &TargetFilters) -> ContextQuery {
    ContextQuery {
        kinds: filters.kinds.clone(),
        extensions: filters.extensions.clone(),
        limit: MAX_COMPILED_RESULTS,
        ..ContextQuery::default()
    }
}

fn apply_time_filter(query: &mut ContextQuery, time_constraint: &RetrievalTimeConstraint) {
    if time_constraint.kind == RetrievalTimeConstraintKind::None {
        return;
    }
    query.modified_after = time_constraint.start;
    query.modified_before = time_constraint.end;
}

fn qualifier_text(qualifiers: &[String]) -> Option<String> {
    let text = qualifiers
        .iter()
        .map(|qualifier| qualifier.trim())
        .filter(|qualifier| !qualifier.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    (!text.is_empty()).then_some(text)
}

fn lexical_rationale(text: &str, has_target_kinds: bool) -> String {
    if has_target_kinds {
        format!("matches qualifiers '{text}' within requested kinds")
    } else {
        format!("matches qualifiers '{text}'")
    }
}

fn push_step(
    steps: &mut Vec<PlanStep>,
    channel: impl Into<String>,
    rationale: String,
    query: ContextQuery,
) {
    steps.push(PlanStep {
        index: steps.len(),
        channel: channel.into(),
        rationale,
        query,
    });
}

fn push_extensions(target: &mut Vec<String>, extensions: &[&str]) {
    for extension in extensions {
        push_unique(target, extension);
    }
}

fn push_unique(target: &mut Vec<String>, value: &str) {
    if !target.iter().any(|existing| existing == value) {
        target.push(value.to_string());
    }
}

fn intent_summary(intent: &RetrievalIntent) -> serde_json::Value {
    json!({
        "rawUtterance": &intent.raw_utterance,
        "targetKinds": &intent.target_kinds,
        "qualifiers": &intent.qualifiers,
        "timeConstraint": &intent.time_constraint,
        "surfaceHint": intent.surface_hint,
        "confidence": intent.confidence,
    })
}

fn describe_time_constraint(time_constraint: &RetrievalTimeConstraint) -> String {
    if let Some(label) = time_constraint.label.as_deref() {
        if let Some(month_range) = month_label_range(label) {
            return month_range;
        }
        return label.to_string();
    }

    match (time_constraint.start, time_constraint.end) {
        (Some(start), Some(end)) => format_epoch_range(start, end),
        (Some(start), None) => format!("after {}", format_epoch_date(start)),
        (None, Some(end)) => format!("before {}", format_epoch_date(end)),
        (None, None) => "requested time window".to_string(),
    }
}

fn month_label_range(label: &str) -> Option<String> {
    let mut parts = label.split_whitespace();
    let month = parts.next()?.to_ascii_lowercase();
    let year = parts.next()?.parse::<i32>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let (short, month_number) = month_short_name(&month)?;
    Some(format!(
        "{short} 1-{}, {year}",
        days_in_month(year, month_number)
    ))
}

fn month_short_name(month: &str) -> Option<(&'static str, u32)> {
    match month {
        "january" => Some(("Jan", 1)),
        "february" => Some(("Feb", 2)),
        "march" => Some(("Mar", 3)),
        "april" => Some(("Apr", 4)),
        "may" => Some(("May", 5)),
        "june" => Some(("Jun", 6)),
        "july" => Some(("Jul", 7)),
        "august" => Some(("Aug", 8)),
        "september" => Some(("Sep", 9)),
        "october" => Some(("Oct", 10)),
        "november" => Some(("Nov", 11)),
        "december" => Some(("Dec", 12)),
        _ => None,
    }
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 30,
    }
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn format_epoch_range(start: u64, end: u64) -> String {
    let inclusive_end = end.saturating_sub(1);
    let (start_year, start_month, start_day) = civil_from_epoch_ms(start);
    let (end_year, end_month, end_day) = civil_from_epoch_ms(inclusive_end);
    let start_month_name = month_name(start_month);
    let end_month_name = month_name(end_month);

    if start_year == end_year && start_month == end_month {
        format!("{start_month_name} {start_day}-{end_day}, {start_year}")
    } else if start_year == end_year {
        format!("{start_month_name} {start_day}-{end_month_name} {end_day}, {start_year}")
    } else {
        format!(
            "{start_month_name} {start_day}, {start_year}-{end_month_name} {end_day}, {end_year}"
        )
    }
}

fn format_epoch_date(epoch_ms: u64) -> String {
    let (year, month, day) = civil_from_epoch_ms(epoch_ms);
    format!("{} {day}, {year}", month_name(month))
}

fn civil_from_epoch_ms(epoch_ms: u64) -> (i32, u32, u32) {
    civil_from_days((epoch_ms / 86_400_000) as i64)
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

fn month_name(month: u32) -> &'static str {
    match month {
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
    }
}

fn default_retrieve_action() -> String {
    "retrieve".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::entity_graph;
    use crate::contextd::context_index::{
        upsert_context_object, ContextIndex, ContextObject, ContextObjectFreshness,
        ContextObjectPrivacy, ContextObjectProvenance, ContextObjectRetrieval, ContextObjectSource,
        ContextObjectTime,
    };
    use std::fs;

    const COMPILED_AT: u64 = 1_788_000_000_000;
    const OCT_2025_START: u64 = 1_759_276_800_000;
    const OCT_2025_END: u64 = 1_761_955_200_000;
    const DAY_MS: u64 = 86_400_000;

    #[test]
    fn compile_builds_expected_october_conference_steps() {
        let plan = compile_at(october_conference_intent(), COMPILED_AT);

        assert_eq!(plan.compiled_at, COMPILED_AT);
        assert_eq!(
            plan.steps
                .iter()
                .map(|step| step.channel.as_str())
                .collect::<Vec<_>>(),
            vec!["time-window", "lexical", "lexical-broad"]
        );
        assert_eq!(
            plan.steps
                .iter()
                .map(|step| step.index)
                .collect::<Vec<_>>(),
            vec![0, 1, 2]
        );
        assert_eq!(
            plan.steps[0].rationale,
            "files of requested kinds modified Oct 1-31, 2025"
        );
        assert_eq!(
            plan.steps[0].query,
            ContextQuery {
                text: None,
                kinds: vec!["photo".to_string(), "file".to_string()],
                extensions: expected_photo_document_extensions(),
                modified_after: Some(OCT_2025_START),
                modified_before: Some(OCT_2025_END),
                limit: MAX_COMPILED_RESULTS,
                ..ContextQuery::default()
            }
        );
        assert_eq!(
            plan.steps[1].query,
            ContextQuery {
                text: Some("conference".to_string()),
                kinds: vec!["photo".to_string(), "file".to_string()],
                extensions: expected_photo_document_extensions(),
                modified_after: Some(OCT_2025_START),
                modified_before: Some(OCT_2025_END),
                limit: MAX_COMPILED_RESULTS,
                ..ContextQuery::default()
            }
        );
        assert_eq!(
            plan.steps[2].query,
            ContextQuery {
                text: Some("conference".to_string()),
                modified_after: Some(OCT_2025_START),
                modified_before: Some(OCT_2025_END),
                limit: MAX_COMPILED_RESULTS,
                ..ContextQuery::default()
            }
        );
    }

    #[test]
    fn compile_adds_semantic_step_only_when_provider_available() {
        let absent = compile_at_with_semantic(document_conference_intent(), COMPILED_AT, false);
        let present = compile_at_with_semantic(document_conference_intent(), COMPILED_AT, true);

        assert_eq!(
            absent
                .steps
                .iter()
                .map(|step| step.channel.as_str())
                .collect::<Vec<_>>(),
            vec!["time-window", "lexical", "lexical-broad"]
        );
        assert_eq!(
            present
                .steps
                .iter()
                .map(|step| step.channel.as_str())
                .collect::<Vec<_>>(),
            vec!["time-window", "lexical", "lexical-broad", "semantic"]
        );
        assert_eq!(
            present.steps[3].rationale,
            "semantic similarity over embedded content for 'conference'"
        );
    }

    #[test]
    fn execute_deduplicates_by_highest_score_and_keeps_first_plan_evidence() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-duplicate",
                title: "Conference Notes.docx",
                body: "conference agenda and travel notes",
                extension: "docx",
                modified_at: OCT_2025_START + DAY_MS,
                ..FixtureObject::default()
            },
        );
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-broad-only",
                kind: "event",
                title: "Conference Schedule",
                body: "conference schedule",
                extension: "",
                modified_at: OCT_2025_START + DAY_MS,
                ..FixtureObject::default()
            },
        );

        let retrieval = execute(index.connection(), compile_at(document_conference_intent(), COMPILED_AT))
            .expect("compiled retrieval should execute");

        assert_eq!(retrieval.per_step_counts, vec![1, 1, 2, 0, 0]);
        assert_eq!(result_ids(&retrieval.results), vec!["ctx-duplicate", "ctx-broad-only"]);
        let duplicate = retrieval
            .results
            .iter()
            .find(|result| result.object.id == "ctx-duplicate")
            .expect("duplicate result should be retained");
        assert!(duplicate
            .evidence
            .iter()
            .any(|evidence| evidence.kind == "lexical-match"));
        assert_eq!(
            duplicate.evidence.last(),
            Some(&ContextEvidence {
                kind: "plan-step".to_string(),
                label: "files of requested kinds modified Oct 1-31, 2025".to_string(),
                uri: duplicate.object.source.uri.clone(),
                snippet: None,
            })
        );
    }

    #[test]
    fn fallback_builds_metadata_recent_for_kinds_only() {
        let plan = compile_at(
            RetrievalIntent {
                target_kinds: vec![RetrieveTargetKind::Pdf],
                qualifiers: Vec::new(),
                time_constraint: RetrievalTimeConstraint::default(),
                surface_hint: RetrievalSurfaceHint::SearchWorkspace,
                confidence: 0.3,
                raw_utterance: "show pdf files".to_string(),
                ..default_intent()
            },
            COMPILED_AT,
        );

        assert_eq!(plan.steps.len(), 1);
        assert_eq!(plan.steps[0].channel, "metadata-recent");
        assert_eq!(plan.steps[0].rationale, "recent files of requested kinds");
        assert_eq!(
            plan.steps[0].query,
            ContextQuery {
                kinds: vec!["file".to_string()],
                extensions: vec!["pdf".to_string()],
                limit: MAX_COMPILED_RESULTS,
                ..ContextQuery::default()
            }
        );
    }

    #[test]
    fn execute_expands_event_graph_for_october_conference_query() {
        let service = ContextdService::in_memory();
        insert_service_event(
            &service,
            "event-october-conference",
            "October Nordic AI Conference",
            OCT_2025_START + 13 * DAY_MS,
            OCT_2025_START + 16 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-oct-15",
            "Workshop Notes.md",
            OCT_2025_START + 14 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-oct-20",
            "Post Event Followup.md",
            OCT_2025_START + 19 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-agenda",
            "Nordic AI Conference agenda.md",
            OCT_2025_START + 61 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-groceries",
            "Groceries.md",
            OCT_2025_START + 61 * DAY_MS,
        );
        entity_graph::rebuild_graph(&service).expect("graph should rebuild");

        let retrieval = service
            .retrieve(RetrievalIntent {
                target_kinds: vec![RetrieveTargetKind::Document],
                qualifiers: vec!["october conference".to_string()],
                time_constraint: RetrievalTimeConstraint::default(),
                surface_hint: RetrievalSurfaceHint::SearchWorkspace,
                confidence: 0.8,
                raw_utterance: "october conference".to_string(),
                ..default_intent()
            })
            .expect("retrieval should run");

        let non_semantic_channels = retrieval
            .plan
            .steps
            .iter()
            .filter(|step| step.channel != "semantic")
            .map(|step| step.channel.as_str())
            .collect::<Vec<_>>();
        assert_eq!(
            non_semantic_channels,
            vec![
                "lexical",
                "lexical-broad",
                "graph-expansion",
                "event-anchoring"
            ]
        );
        let non_semantic_counts = retrieval
            .plan
            .steps
            .iter()
            .zip(&retrieval.per_step_counts)
            .filter(|(step, _)| step.channel != "semantic")
            .map(|(_, count)| *count)
            .collect::<Vec<_>>();
        assert_eq!(non_semantic_counts, vec![0, 1, 2, 0]);
        let ids = result_ids(&retrieval.results);
        assert!(ids.contains(&"event-october-conference"));
        assert!(ids.contains(&"file-oct-15"));
        assert!(ids.contains(&"file-agenda"));
        assert!(!ids.contains(&"file-oct-20"));
        assert!(!ids.contains(&"file-groceries"));

        let temporal = retrieval
            .results
            .iter()
            .find(|result| result.object.id == "file-oct-15")
            .expect("temporal graph file should be returned");
        assert!(temporal.evidence.iter().any(|evidence| {
            evidence.kind == "graph-edge"
                && evidence.label == "modified during/near event October Nordic AI Conference"
        }));
        assert!(temporal.evidence.iter().any(|evidence| {
            evidence.kind == "plan-step"
                && evidence.label
                    == "related to event 'October Nordic AI Conference' via temporal proximity"
        }));

        let lexical = retrieval
            .results
            .iter()
            .find(|result| result.object.id == "file-agenda")
            .expect("lexical graph file should be returned");
        assert!(lexical.evidence.iter().any(|evidence| {
            evidence.kind == "graph-edge"
                && evidence.label == "shares tokens [ai, conference, nordic] with event title"
        }));
    }

    #[test]
    fn execute_builds_single_event_group_with_members_and_counts() {
        let service = ContextdService::in_memory();
        insert_service_event(
            &service,
            "event-october-conference",
            "October Nordic AI Conference",
            OCT_2025_START + 13 * DAY_MS,
            OCT_2025_START + 16 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-oct-15",
            "Workshop Notes.md",
            OCT_2025_START + 14 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-agenda",
            "Nordic AI Conference agenda.md",
            OCT_2025_START + 61 * DAY_MS,
        );
        entity_graph::rebuild_graph(&service).expect("graph should rebuild");

        let retrieval = service
            .retrieve(RetrievalIntent {
                target_kinds: vec![RetrieveTargetKind::Document],
                qualifiers: vec!["october conference".to_string()],
                time_constraint: RetrievalTimeConstraint::default(),
                surface_hint: RetrievalSurfaceHint::SearchWorkspace,
                confidence: 0.8,
                raw_utterance: "october conference".to_string(),
                ..default_intent()
            })
            .expect("retrieval should run");

        assert_eq!(retrieval.event_groups.len(), 1);
        let group = &retrieval.event_groups[0];
        assert_eq!(group.event.object.id, "event-october-conference");
        assert_eq!(
            group.member_object_ids,
            vec!["file-oct-15".to_string(), "file-agenda".to_string()]
        );
        assert_eq!(group.member_counts_by_kind.get("file"), Some(&2));
        assert!(group.anchor_confidence >= EVENT_ANCHOR_MIN_SCORE);
        assert!(retrieval
            .plan
            .steps
            .iter()
            .any(|step| step.channel == "event-anchoring"
                && step.rationale == "anchored to event 'October Nordic AI Conference'"));
    }

    #[test]
    fn execute_groups_split_event_confidence_without_blocking_question() {
        let service = ContextdService::in_memory();
        insert_service_event(
            &service,
            "event-october-conference",
            "October Nordic AI Conference",
            OCT_2025_START + 13 * DAY_MS,
            OCT_2025_START + 16 * DAY_MS,
        );
        insert_service_event(
            &service,
            "event-saas-summit",
            "October SaaS Summit Conference",
            OCT_2025_START + 20 * DAY_MS,
            OCT_2025_START + 21 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-nordic-notes",
            "Nordic workshop notes.md",
            OCT_2025_START + 14 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-saas-notes",
            "SaaS launch notes.md",
            OCT_2025_START + 20 * DAY_MS,
        );
        insert_service_file(
            &service,
            "file-shared",
            "October Conference Summit shared.md",
            OCT_2025_START + 28 * DAY_MS,
        );
        entity_graph::rebuild_graph(&service).expect("graph should rebuild");

        let retrieval = service
            .retrieve(RetrievalIntent {
                target_kinds: vec![RetrieveTargetKind::Document],
                qualifiers: vec!["october".to_string()],
                time_constraint: RetrievalTimeConstraint::default(),
                surface_hint: RetrievalSurfaceHint::SearchWorkspace,
                confidence: 0.74,
                raw_utterance: "show my october event files".to_string(),
                ..default_intent()
            })
            .expect("retrieval should run");

        assert_eq!(retrieval.event_groups.len(), 2);
        let nordic = event_group(&retrieval.event_groups, "event-october-conference");
        let saas = event_group(&retrieval.event_groups, "event-saas-summit");

        assert!(nordic.member_object_ids.contains(&"file-nordic-notes".to_string()));
        assert!(nordic.member_object_ids.contains(&"file-shared".to_string()));
        assert!(saas.member_object_ids.contains(&"file-saas-notes".to_string()));
        assert!(saas.member_object_ids.contains(&"file-shared".to_string()));
        assert_eq!(nordic.member_counts_by_kind.get("file"), Some(&2));
        assert_eq!(saas.member_counts_by_kind.get("file"), Some(&2));
        assert!(retrieval
            .plan
            .steps
            .iter()
            .any(|step| step.channel == "event-anchoring"
                && step
                    .rationale
                    .contains("confidence split between 2 events")));

        let audit_events = audit_log::query_recent(
            service.index().expect("index should lock").connection(),
            10,
        )
        .expect("audit should query");
        let compiler_run = audit_events
            .iter()
            .find(|event| event.action == "compiler.run")
            .expect("compiler run audit should be written");
        assert_eq!(compiler_run.details["eventGroupCount"].as_u64(), Some(2));
        assert_eq!(
            compiler_run.details["eventAnchorRationale"].as_str(),
            Some("confidence split between 2 events \u{2014} grouping by event")
        );
    }

    #[test]
    fn execute_without_event_results_keeps_flat_results_unchanged() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-file-only",
                title: "Conference Audit.docx",
                body: "conference",
                extension: "docx",
                modified_at: OCT_2025_START + DAY_MS,
                ..FixtureObject::default()
            },
        );

        let retrieval = execute(index.connection(), compile_at(document_conference_intent(), COMPILED_AT))
            .expect("compiled retrieval should execute");

        assert_eq!(retrieval.event_groups, Vec::new());
        assert_eq!(retrieval.per_step_counts, vec![1, 1, 1]);
        assert_eq!(result_ids(&retrieval.results), vec!["ctx-file-only"]);
        assert_eq!(
            retrieval
                .plan
                .steps
                .iter()
                .map(|step| step.channel.as_str())
                .collect::<Vec<_>>(),
            vec!["time-window", "lexical", "lexical-broad"]
        );
    }

    #[test]
    fn event_anchor_threshold_excludes_distant_second_event() {
        let results = vec![
            ranked_fixture(
                FixtureObject {
                    id: "event-primary",
                    kind: "event",
                    title: "Primary October Conference",
                    extension: "",
                    ..FixtureObject::default()
                },
                0.80,
            ),
            ranked_fixture(
                FixtureObject {
                    id: "event-distant",
                    kind: "event",
                    title: "Distant October Conference",
                    extension: "",
                    ..FixtureObject::default()
                },
                0.59,
            ),
        ];

        let anchors = event_anchors(&results);

        assert_eq!(
            anchors
                .iter()
                .map(|result| result.object.id.as_str())
                .collect::<Vec<_>>(),
            vec!["event-primary"]
        );
    }

    #[test]
    fn execute_writes_compiler_run_audit_row_with_channels() {
        let index = fixture_index();
        insert_object(
            &index,
            FixtureObject {
                id: "ctx-audit",
                title: "Conference Audit.docx",
                body: "conference",
                extension: "docx",
                modified_at: OCT_2025_START + DAY_MS,
                ..FixtureObject::default()
            },
        );

        let retrieval = execute(index.connection(), compile_at(document_conference_intent(), COMPILED_AT))
            .expect("compiled retrieval should execute");
        assert_eq!(retrieval.per_step_counts, vec![1, 1, 1]);

        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        let compiler_run = audit_events
            .iter()
            .find(|event| event.action == "compiler.run")
            .expect("compiler run audit should be written");
        assert_eq!(compiler_run.actor, "contextd");
        assert_eq!(
            compiler_run.details["stepChannels"],
            json!(["time-window", "lexical", "lexical-broad"])
        );
        assert_eq!(compiler_run.details["perStepCounts"], json!([1, 1, 1]));
        assert_eq!(compiler_run.details["totalResults"].as_u64(), Some(1));
        assert_eq!(
            compiler_run.details["intentSummary"]["rawUtterance"].as_str(),
            Some("my October conference documents")
        );
    }

    #[test]
    fn compile_at_is_deterministic_for_same_intent_and_timestamp() {
        let first = compile_at(october_conference_intent(), COMPILED_AT);
        let second = compile_at(october_conference_intent(), COMPILED_AT);

        assert_eq!(first, second);
    }

    fn fixture_index() -> ContextIndex {
        ContextIndex::open_in_memory().expect("in-memory index should initialize")
    }

    fn insert_object(index: &ContextIndex, fixture: FixtureObject) {
        let body = fixture.body.to_string();
        upsert_context_object(index.connection(), fixture.to_context_object(), &[body])
            .expect("fixture object should upsert");
    }

    fn insert_service_event(
        service: &ContextdService,
        id: &str,
        title: &str,
        event_start: u64,
        event_end: u64,
    ) {
        let object = ContextObject {
            id: id.to_string(),
            kind: "event".to_string(),
            source: ContextObjectSource {
                adapter: "calendar".to_string(),
                external_id: id.to_string(),
                uri: Some(format!("calendar://event/{id}")),
                permission_scope: json!({
                    "sourceId": "app:com.apple.iCal",
                    "level": "preview",
                }),
            },
            title: title.to_string(),
            text_preview: None,
            summary: None,
            time: ContextObjectTime {
                created_at: None,
                modified_at: None,
                last_used_at: None,
                event_start: Some(event_start),
                event_end: Some(event_end),
            },
            entities: json!({
                "people": ["Anna Berg"],
                "places": ["Stockholm Waterfront"],
            }),
            media: json!({}),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: token_words(title),
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "sourceId": "app:com.apple.iCal",
                }),
                confidence: 0.9,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "medium".to_string(),
                local_only: true,
                redaction_policy: "fixture".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: COMPILED_AT,
                extractor_version: "fixture".to_string(),
                evidence: vec![ContextEvidence {
                    kind: "calendar-event".to_string(),
                    label: "calendar event from Work".to_string(),
                    uri: None,
                    snippet: None,
                }],
            },
            freshness: ContextObjectFreshness {
                source_updated_at: Some(event_start),
                indexed_at: COMPILED_AT,
                extraction_version: "fixture".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(COMPILED_AT),
            },
        };
        let index = service.index().expect("index should lock");
        upsert_context_object(index.connection(), object, &token_words(title))
            .expect("fixture event should upsert");
    }

    fn insert_service_file(service: &ContextdService, id: &str, title: &str, modified_at: u64) {
        let extension = title
            .rsplit_once('.')
            .map(|(_, extension)| extension.to_ascii_lowercase())
            .unwrap_or_default();
        let external_id = fixture_file_external_id(id, title);
        let object = ContextObject {
            id: id.to_string(),
            kind: "file".to_string(),
            source: ContextObjectSource {
                adapter: "finder".to_string(),
                external_id: external_id.clone(),
                uri: Some(format!("file://{external_id}")),
                permission_scope: json!({
                    "sourceId": "finder:fixture",
                    "level": "metadata",
                }),
            },
            title: title.to_string(),
            text_preview: None,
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
                lexical_tokens: token_words(title),
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "extension": extension,
                    "sourceId": "finder:fixture",
                }),
                confidence: 1.0,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "low".to_string(),
                local_only: true,
                redaction_policy: "metadata-only".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: COMPILED_AT,
                extractor_version: "fixture".to_string(),
                evidence: Vec::new(),
            },
            freshness: ContextObjectFreshness {
                source_updated_at: Some(modified_at),
                indexed_at: COMPILED_AT,
                extraction_version: "fixture".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(COMPILED_AT),
            },
        };
        let index = service.index().expect("index should lock");
        upsert_context_object(index.connection(), object, &token_words(title))
            .expect("fixture file should upsert");
    }

    fn token_words(value: &str) -> Vec<String> {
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

    fn result_ids(results: &[RankedResult]) -> Vec<&str> {
        results
            .iter()
            .map(|result| result.object.id.as_str())
            .collect()
    }

    fn event_group<'a>(groups: &'a [EventGroup], event_id: &str) -> &'a EventGroup {
        groups
            .iter()
            .find(|group| group.event.object.id == event_id)
            .expect("event group should exist")
    }

    fn ranked_fixture(fixture: FixtureObject, score: f64) -> RankedResult {
        RankedResult {
            object: fixture.to_context_object(),
            score,
            evidence: Vec::new(),
        }
    }

    fn october_conference_intent() -> RetrievalIntent {
        RetrievalIntent {
            target_kinds: vec![RetrieveTargetKind::Photo, RetrieveTargetKind::Document],
            qualifiers: vec!["conference".to_string()],
            time_constraint: october_2025_constraint(),
            surface_hint: RetrievalSurfaceHint::AssetBrowser,
            confidence: 0.85,
            raw_utterance: "show me my October conference pictures and documents".to_string(),
            ..default_intent()
        }
    }

    fn document_conference_intent() -> RetrievalIntent {
        RetrievalIntent {
            target_kinds: vec![RetrieveTargetKind::Document],
            qualifiers: vec!["conference".to_string()],
            time_constraint: october_2025_constraint(),
            surface_hint: RetrievalSurfaceHint::SearchWorkspace,
            confidence: 0.65,
            raw_utterance: "my October conference documents".to_string(),
            ..default_intent()
        }
    }

    fn october_2025_constraint() -> RetrievalTimeConstraint {
        RetrievalTimeConstraint {
            kind: RetrievalTimeConstraintKind::Range,
            start: Some(OCT_2025_START),
            end: Some(OCT_2025_END),
            label: Some("october 2025".to_string()),
        }
    }

    fn default_intent() -> RetrievalIntent {
        RetrievalIntent {
            action: "retrieve".to_string(),
            target_kinds: Vec::new(),
            qualifiers: Vec::new(),
            time_constraint: RetrievalTimeConstraint::default(),
            surface_hint: RetrievalSurfaceHint::None,
            confidence: 0.0,
            raw_utterance: String::new(),
        }
    }

    fn expected_photo_document_extensions() -> Vec<String> {
        IMAGE_EXTENSIONS
            .iter()
            .chain(DOCUMENT_EXTENSIONS.iter())
            .map(|extension| (*extension).to_string())
            .collect()
    }

    struct FixtureObject {
        id: &'static str,
        kind: &'static str,
        title: &'static str,
        body: &'static str,
        extension: &'static str,
        source_id: &'static str,
        modified_at: u64,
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
                modified_at: OCT_2025_START,
            }
        }
    }

    impl FixtureObject {
        fn to_context_object(&self) -> ContextObject {
            let (external_id, uri) = if self.kind == "file" {
                let external_id = fixture_file_external_id(self.id, self.title);
                (external_id.clone(), Some(format!("file://{external_id}")))
            } else {
                (
                    format!("/fixture/{}-{}", self.id, self.title),
                    Some(format!("file:///fixture/{}-{}", self.id, self.title)),
                )
            };

            ContextObject {
                id: self.id.to_string(),
                kind: self.kind.to_string(),
                source: ContextObjectSource {
                    adapter: "finder".to_string(),
                    external_id,
                    uri,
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
                    last_used_at: None,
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
                    sensitivity: "low".to_string(),
                    local_only: true,
                    redaction_policy: "metadata-only".to_string(),
                },
                provenance: ContextObjectProvenance {
                    indexed_at: COMPILED_AT,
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
                    indexed_at: COMPILED_AT,
                    extraction_version: "fixture".to_string(),
                    embedding_version: None,
                    stale_after: None,
                    last_verified_at: Some(COMPILED_AT),
                },
            }
        }
    }

    fn fixture_file_external_id(id: &str, title: &str) -> String {
        let root = std::env::temp_dir().join(format!(
            "adaptive-surface-context-compiler-fixtures-{}",
            std::process::id()
        ));
        fs::create_dir_all(&root).expect("fixture file root should be created");
        let filename = format!("{id}-{title}").replace('/', "_");
        let path = root.join(filename);
        fs::write(&path, "fixture file").expect("fixture file should be written");
        path.to_string_lossy().to_string()
    }
}
