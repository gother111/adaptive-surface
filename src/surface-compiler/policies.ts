import {
  type CognitiveGrammar,
  type CompilerWorkflowV1,
  type ComplexityAdaptation,
  type DensityMode,
  type RepresentationNeed,
  type RepresentationSelectionV1,
  type SurfaceCompilerInputV1,
  type SurfaceComplexityFactorsV1,
  type SurfaceComplexityIndexV1,
  SURFACE_COMPILER_VERSION,
} from "./contracts";

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const clamp100 = (value: number) => Math.min(100, Math.max(0, Math.round(value)));

interface CognitiveGrammarWorkflowOptions {
  requestedGrammar?: CognitiveGrammar | null;
  interruption?: SurfaceCompilerInputV1["interruption"];
  representationNeed?: RepresentationNeed | null;
}

export function deriveCognitiveGrammarFromWorkflow(
  workflow: CompilerWorkflowV1,
  options: CognitiveGrammarWorkflowOptions = {},
): CognitiveGrammar {
  if (options.requestedGrammar) return options.requestedGrammar;
  if (options.interruption === "resumption") return "orient";

  const { objectType, lifecycleOperation } = workflow;
  if (lifecycleOperation === "approve" || lifecycleOperation === "execute") return "commit";
  if (lifecycleOperation === "monitor") return "monitor";
  if (lifecycleOperation === "compare") return "compare";
  if (objectType === "message" || lifecycleOperation === "revise") return "compose";
  if (objectType === "plan" || objectType === "schedule") return "sequence";
  if (
    objectType === "system" &&
    (options.representationNeed === "understand_dependencies" ||
      options.representationNeed === "dense_pairwise_relationships" ||
      options.representationNeed === "spatial_relationships")
  ) {
    return "spatialize";
  }
  if (
    objectType === "research_set" ||
    lifecycleOperation === "collect" ||
    lifecycleOperation === "inspect" ||
    lifecycleOperation === "analyze"
  ) {
    return "investigate";
  }
  return "orient";
}

export function deriveCognitiveGrammar(input: SurfaceCompilerInputV1): CognitiveGrammar {
  return deriveCognitiveGrammarFromWorkflow(input.workflow, {
    interruption: input.interruption,
    representationNeed: input.representationNeed,
    requestedGrammar: input.requestedGrammar,
  });
}

export function selectRepresentation(
  input: SurfaceCompilerInputV1,
  grammar: CognitiveGrammar = deriveCognitiveGrammar(input),
): RepresentationSelectionV1 {
  const need = input.representationNeed;

  if (input.interruption === "resumption" || need === "resume_work") {
    return { kind: "resume_summary", reason: "Resumption needs goal, state, and next step together." };
  }
  if (need === "approve_action" || grammar === "commit") {
    return { kind: "consequence_preview", reason: "Commit operations require visible consequences before action." };
  }
  if (need === "retrieve_edit_exact" || input.precisionRequirement === "exact_values") {
    return grammar === "compose" || input.workflow.objectType === "transaction"
      ? { kind: "structured_form", reason: "Exact editable values need labeled fields." }
      : { kind: "aligned_table", reason: "Exact values are easiest to retrieve from stable aligned positions." };
  }
  if (need === "compare_against_criteria" || input.comparison !== null) {
    return { kind: "comparison_matrix", reason: "Options and criteria should remain aligned in the world." };
  }
  if (need === "compare_magnitudes" || input.precisionRequirement === "magnitude_comparison") {
    return { kind: "common_scale_chart", reason: "A common baseline supports precise magnitude comparison." };
  }
  if (need === "compare_multiple_series") {
    return {
      kind: "small_multiples",
      reason: "Explicitly comparable series need aligned panels on a shared scale.",
    };
  }
  if (need === "change_over_time" || input.precisionRequirement === "temporal_change") {
    return { kind: "time_series", reason: "Temporal change is clearest on a shared time axis." };
  }
  if (need === "understand_process") {
    return { kind: "sequence_flow", reason: "A labeled sequence externalizes process order." };
  }
  if (need === "understand_dependencies") {
    return { kind: "dependency_map", reason: "A selected dependency path externalizes prerequisite relationships." };
  }
  if (need === "dense_pairwise_relationships") {
    return { kind: "relationship_matrix", reason: "Dense pairwise relations are safer in a matrix than a node cloud." };
  }
  if (need === "inspect_evidence") {
    return { kind: "claim_source_matrix", reason: "Claims and sources need inline provenance alignment." };
  }
  if (need === "read_conclusion") {
    return { kind: "decision_brief", reason: "A conclusion-first brief minimizes reconstruction." };
  }
  if (need === "monitor_exceptions" || grammar === "monitor") {
    return { kind: "exception_dashboard", reason: "Monitoring should elevate exceptions and compress normal states." };
  }
  if (need === "compose_artifact" || grammar === "compose") {
    return { kind: "document_editor", reason: "Composition needs a stable editable artifact." };
  }
  if (need === "spatial_relationships" || grammar === "spatialize") {
    return { kind: "spatial_canvas", reason: "Spatial relations need a persistent manipulable field." };
  }

  const defaults: Record<CognitiveGrammar, RepresentationSelectionV1> = {
    orient: { kind: "decision_brief", reason: "Orientation needs current state and conclusion first." },
    investigate: { kind: "claim_source_matrix", reason: "Investigation needs evidence bound to its claims." },
    compare: { kind: "comparison_matrix", reason: "Comparison needs stable aligned alternatives." },
    compose: { kind: "document_editor", reason: "Composition needs a stable editable artifact." },
    sequence: { kind: "sequence_flow", reason: "Sequencing needs visible ordered work." },
    spatialize: { kind: "spatial_canvas", reason: "Spatialization needs persistent relations." },
    monitor: { kind: "exception_dashboard", reason: "Monitoring needs exception-first status." },
    commit: { kind: "consequence_preview", reason: "Commit needs consequence verification." },
  };
  return defaults[grammar];
}

function consequenceFactor(input: SurfaceCompilerInputV1): number {
  const flags = [
    input.risk.affectsOtherPeople,
    input.risk.affectsMoney,
    input.risk.affectsAccess,
    input.risk.affectsPublishing,
    input.risk.affectsDeletion,
  ].filter(Boolean).length;
  const riskBase = { low: 0.1, medium: 0.4, high: 0.7, critical: 1 }[input.risk.level];
  const reversibility = {
    reversible: 0,
    partially_reversible: 0.35,
    irreversible: 0.75,
    unknown: 0.5,
  }[input.risk.reversibility];
  return clamp01(riskBase * 0.45 + reversibility * 0.35 + Math.min(1, flags / 3) * 0.2);
}

export function computeSurfaceComplexityIndex(
  input: SurfaceCompilerInputV1,
): SurfaceComplexityIndexV1 {
  const ungrouped = input.entities.filter((entity) => entity.groupId === null).length;
  const comparisons =
    input.complexitySignals.simultaneousComparisonCount ??
    (input.comparison === null
      ? 0
      : input.comparison.criteria.length * Math.max(0, input.comparison.alternatives.length - 1));
  const hidden =
    input.complexitySignals.hiddenDependencyCount ??
    input.relations.filter((relation) => relation.hidden).length;

  const factors: SurfaceComplexityFactorsV1 = {
    ungroupedEntities: clamp01(ungrouped / 8),
    simultaneousComparisons: clamp01(comparisons / 16),
    relations: clamp01(input.relations.length / 20),
    crossPanelTravel: clamp01(input.complexitySignals.crossPanelTravel),
    hiddenDependencies: clamp01(hidden / 6),
    ambiguity: clamp01(input.complexitySignals.ambiguity),
    layoutChangeMagnitude: clamp01(input.complexitySignals.layoutChangeMagnitude),
    novelty: input.familiarity === "novel" ? 1 : input.familiarity === "occasional" ? 0.5 : 0.1,
    consequence: consequenceFactor(input),
  };

  const weights: Record<keyof SurfaceComplexityFactorsV1, number> = {
    ungroupedEntities: 0.12,
    simultaneousComparisons: 0.14,
    relations: 0.08,
    crossPanelTravel: 0.1,
    hiddenDependencies: 0.13,
    ambiguity: 0.13,
    layoutChangeMagnitude: 0.09,
    novelty: 0.08,
    consequence: 0.13,
  };
  const weighted = (Object.keys(weights) as Array<keyof typeof weights>).reduce(
    (sum, key) => sum + factors[key] * weights[key],
    0,
  );
  const score = clamp100(weighted * 100);
  const level = score >= 75 ? "very_high" : score >= 50 ? "high" : score >= 25 ? "moderate" : "low";
  const adaptations: ComplexityAdaptation[] = [];
  const semanticGroupCounts = new Map<string, number>();
  for (const entity of input.entities) {
    if (entity.groupId === null) continue;
    semanticGroupCounts.set(entity.groupId, (semanticGroupCounts.get(entity.groupId) ?? 0) + 1);
  }
  if ([...semanticGroupCounts.values()].some((count) => count > 1)) {
    adaptations.push("cluster_related_objects");
  }
  if (factors.simultaneousComparisons >= 0.45) adaptations.push("use_aligned_representation");
  if (factors.relations >= 0.5 || factors.hiddenDependencies >= 0.5) adaptations.push("focus_one_relationship");
  if (input.sourceBindings.length > 2 || factors.crossPanelTravel >= 0.5) {
    adaptations.push("move_provenance_to_inspection");
  }
  if (score >= 50) adaptations.push("stage_workflow");
  if (factors.ambiguity >= 0.65) adaptations.push("ask_branch_choice");
  if (input.interruption !== "new" || factors.layoutChangeMagnitude >= 0.5) {
    adaptations.push("preserve_completed_summary");
  }

  return {
    version: SURFACE_COMPILER_VERSION,
    label: "surface_complexity_index",
    score,
    level,
    factors,
    adaptations: [...new Set(adaptations)],
    interpretation:
      "A structural rendering heuristic derived from observable task properties; it is not a measurement of cognitive load.",
  };
}

export function selectDensity(
  input: SurfaceCompilerInputV1,
  complexity: SurfaceComplexityIndexV1 = computeSurfaceComplexityIndex(input),
): DensityMode {
  if (input.densityPreference !== null) return input.densityPreference;
  if (complexity.level === "high" || complexity.level === "very_high") return "focus";
  if (complexity.level === "moderate" && input.familiarity === "novel") return "focus";
  if (complexity.level === "low" && input.familiarity === "familiar") return "dense";
  return "standard";
}
