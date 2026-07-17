import type {
  CompletedActionReferenceV1,
  ContextActionReferenceV1,
} from "@/context-capsules/types";

export const SURFACE_COMPILER_VERSION = 1 as const;

export const REASONING_STATE_MAX_ITEMS_PER_GROUP = 4;
export const REASONING_STATE_MAX_LABEL_LENGTH = 160;
export const REASONING_STATE_MAX_CONSEQUENCE_LENGTH = 240;

export const COGNITIVE_GRAMMARS = [
  "orient",
  "investigate",
  "compare",
  "compose",
  "sequence",
  "spatialize",
  "monitor",
  "commit",
] as const;

export const DISCLOSURE_TIERS = [
  "essential",
  "supporting",
  "inspection",
  "ambient",
] as const;

export const DENSITY_MODES = ["focus", "standard", "dense"] as const;

export const REPRESENTATION_KINDS = [
  "resume_summary",
  "decision_brief",
  "aligned_table",
  "structured_form",
  "common_scale_chart",
  "comparison_matrix",
  "time_series",
  "small_multiples",
  "sequence_flow",
  "dependency_map",
  "relationship_matrix",
  "claim_source_matrix",
  "consequence_preview",
  "exception_dashboard",
  "document_editor",
  "spatial_canvas",
] as const;

export const WORKFLOW_OBJECT_TYPES = [
  "decision",
  "research_set",
  "plan",
  "record",
  "message",
  "schedule",
  "case",
  "dataset",
  "system",
  "transaction",
  "artifact",
] as const;

export const LIFECYCLE_OPERATIONS = [
  "frame",
  "collect",
  "inspect",
  "compare",
  "analyze",
  "approve",
  "execute",
  "monitor",
  "revise",
  "archive",
] as const;

export const PRECISION_REQUIREMENTS = [
  "exact_values",
  "magnitude_comparison",
  "pattern",
  "explanation",
  "exception",
  "binary_decision",
  "relationship",
  "temporal_change",
] as const;

export const REPRESENTATION_NEEDS = [
  "retrieve_edit_exact",
  "compare_magnitudes",
  "compare_against_criteria",
  "change_over_time",
  "compare_multiple_series",
  "understand_process",
  "understand_dependencies",
  "dense_pairwise_relationships",
  "read_conclusion",
  "inspect_evidence",
  "approve_action",
  "monitor_exceptions",
  "resume_work",
  "compose_artifact",
  "spatial_relationships",
] as const;

export const SURFACE_ZONES = [
  "continuity",
  "context",
  "stage",
  "inspector",
  "interaction",
] as const;

export const SOURCE_BINDING_KINDS = [
  "local_file",
  "mail",
  "calendar",
  "notes",
  "reminders",
  "browser",
  "web",
  "github",
  "slack",
  "manual",
  "memory",
  "external_system",
] as const;

export const COMPLEXITY_ADAPTATIONS = [
  "cluster_related_objects",
  "use_aligned_representation",
  "focus_one_relationship",
  "move_provenance_to_inspection",
  "stage_workflow",
  "ask_branch_choice",
  "preserve_completed_summary",
] as const;

export type CognitiveGrammar = (typeof COGNITIVE_GRAMMARS)[number];
export type DisclosureTier = (typeof DISCLOSURE_TIERS)[number];
export type DensityMode = (typeof DENSITY_MODES)[number];
export type RepresentationKind = (typeof REPRESENTATION_KINDS)[number];
export type WorkflowObjectType = (typeof WORKFLOW_OBJECT_TYPES)[number];
export type LifecycleOperation = (typeof LIFECYCLE_OPERATIONS)[number];
export type PrecisionRequirement = (typeof PRECISION_REQUIREMENTS)[number];
export type RepresentationNeed = (typeof REPRESENTATION_NEEDS)[number];
export type SurfaceZone = (typeof SURFACE_ZONES)[number];
export type SourceBindingKind = (typeof SOURCE_BINDING_KINDS)[number];
export type ComplexityAdaptation = (typeof COMPLEXITY_ADAPTATIONS)[number];

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export interface CompilerGoalV1 {
  id: string;
  label: string;
}

export interface CompilerWorkflowV1 {
  objectType: WorkflowObjectType;
  lifecycleOperation: LifecycleOperation;
}

export interface CompilerEntityV1 {
  id: string;
  label: string;
  kind: string;
  /** Semantic grouping only. This must never be interpreted as a screen zone. */
  groupId: string | null;
  /** Stable cognitive-shell placement, independent from semantic grouping. */
  zone: SurfaceZone;
  values: Record<string, JsonPrimitive>;
}

export interface CompilerRelationV1 {
  id: string;
  sourceId: string;
  targetId: string;
  kind: string;
  label: string;
  hidden: boolean;
}

export interface SourceBindingV1 {
  id: string;
  kind: SourceBindingKind;
  label: string;
  objectIds: string[];
  status: "planned" | "loading" | "available" | "stale" | "blocked" | "error";
  provenanceSummary: string;
  disclosure: DisclosureTier;
  updatedAt: string | null;
}

export interface CompilerSupportCandidateV1 {
  id: string;
  label: string;
  disclosure: DisclosureTier;
  itemIds: string[];
  priority: number;
}

export interface SupportGroupV1 extends CompilerSupportCandidateV1 {
  zone: SurfaceZone;
  collapsedByDefault: boolean;
}

export interface CompilerActionCandidateV1 {
  id: string;
  label: string;
  consequenceSummary: string;
  capabilityRef: string | null;
  referentId: string | null;
  controlSurfaceId: string | null;
  requiresApproval: boolean;
  preferredPrimary: boolean;
  priority: number;
}

export interface CompiledActionV1 {
  id: string;
  label: string;
  role: "primary" | "secondary";
  consequenceSummary: string;
  capabilityRef: string | null;
  referentId: string | null;
  controlSurfaceId: string | null;
  requiresApproval: boolean;
  authority: "presentation_only";
}

export interface StableAnchorV1 {
  id: string;
  objectId: string;
  label: string;
  zone: SurfaceZone;
  sourceBindingIds: string[];
  preserve: Array<"identity" | "selection" | "relative_position" | "source_binding">;
}

export interface ComparisonCriterionV1 {
  id: string;
  label: string;
  valueType: "number" | "date" | "risk" | "text";
  direction: "minimize" | "maximize" | "informational";
  weight: number;
  hardMinimum: number | null;
  hardMaximum: number | null;
}

export interface ComparisonAlternativeV1 {
  id: string;
  label: string;
  values: Record<string, JsonPrimitive>;
}

export interface CompilerComparisonV1 {
  criteria: ComparisonCriterionV1[];
  alternatives: ComparisonAlternativeV1[];
}

export interface CompiledRecommendationV1 {
  objectId: string;
  label: string;
  score: number;
  feasible: boolean;
  summary: string;
  violatedCriterionIds: string[];
}

export interface CompiledAlternativeEvaluationV1 {
  objectId: string;
  score: number;
  feasible: boolean;
  violatedCriterionIds: string[];
}

export interface CompiledComparisonV1 extends CompilerComparisonV1 {
  recommendation: CompiledRecommendationV1 | null;
  evaluations: CompiledAlternativeEvaluationV1[];
}

export interface CompilerRiskV1 {
  level: "low" | "medium" | "high" | "critical";
  reversibility: "reversible" | "partially_reversible" | "irreversible" | "unknown";
  affectsOtherPeople: boolean;
  affectsMoney: boolean;
  affectsAccess: boolean;
  affectsPublishing: boolean;
  affectsDeletion: boolean;
}

export interface CompilerComplexitySignalsV1 {
  simultaneousComparisonCount: number | null;
  crossPanelTravel: number;
  hiddenDependencyCount: number | null;
  ambiguity: number;
  layoutChangeMagnitude: number;
}

/**
 * Stable, privacy-bounded references derived from the same semantic concepts
 * used by Context Capsules. Labels are explicit presentation data, never raw
 * source bodies, transcripts, or arbitrary surface props.
 */
export interface CompilerReasoningStateInputV1 {
  assumptions: ContextActionReferenceV1[];
  unresolvedQuestions: ContextActionReferenceV1[];
  lastCompletedAction: CompletedActionReferenceV1 | null;
}

export interface PrimaryActionConsequenceV1 {
  actionId: string;
  summary: string;
}

export interface CompiledReasoningStateV1 extends CompilerReasoningStateInputV1 {
  primaryActionConsequence: PrimaryActionConsequenceV1;
}

export interface SurfaceCompilerInputV1 {
  version: typeof SURFACE_COMPILER_VERSION;
  requestId: string;
  sessionId: string;
  revision: number;
  goal: CompilerGoalV1;
  workflow: CompilerWorkflowV1;
  requestedGrammar: CognitiveGrammar | null;
  representationNeed: RepresentationNeed | null;
  precisionRequirement: PrecisionRequirement;
  entities: CompilerEntityV1[];
  relations: CompilerRelationV1[];
  comparison: CompilerComparisonV1 | null;
  focalObjectId: string | null;
  selectedObjectIds: string[];
  supportCandidates: CompilerSupportCandidateV1[];
  supportGrouping: "compiler_default" | "preserve_semantic_groups";
  /** Optional for backward compatibility with previously serialized v1 inputs. */
  reasoningState?: CompilerReasoningStateInputV1;
  actionCandidates: CompilerActionCandidateV1[];
  sourceBindings: SourceBindingV1[];
  risk: CompilerRiskV1;
  familiarity: "novel" | "occasional" | "familiar";
  interruption: "new" | "continuation" | "resumption";
  densityPreference: DensityMode | null;
  reducedMotion: boolean;
  complexitySignals: CompilerComplexitySignalsV1;
  previousPlan: CompiledSurfacePlanV1 | null;
}

export interface RepresentationSelectionV1 {
  kind: RepresentationKind;
  reason: string;
}

export interface SurfaceComplexityFactorsV1 {
  ungroupedEntities: number;
  simultaneousComparisons: number;
  relations: number;
  crossPanelTravel: number;
  hiddenDependencies: number;
  ambiguity: number;
  layoutChangeMagnitude: number;
  novelty: number;
  consequence: number;
}

export interface SurfaceComplexityIndexV1 {
  version: typeof SURFACE_COMPILER_VERSION;
  label: "surface_complexity_index";
  score: number;
  level: "low" | "moderate" | "high" | "very_high";
  factors: SurfaceComplexityFactorsV1;
  adaptations: ComplexityAdaptation[];
  interpretation: string;
}

export interface SurfaceDeltaItemV1 {
  id: string;
  kind: "added" | "removed" | "changed" | "recommendation_changed";
  objectId: string;
  /** Privacy-bounded semantic label that was visible in the current or previous plan. */
  objectLabel?: string;
  field: string;
  previousValue: JsonPrimitive;
  currentValue: JsonPrimitive;
  significance: "low" | "medium" | "high";
  reason: string;
}

export interface SurfaceDeltaV1 {
  version: typeof SURFACE_COMPILER_VERSION;
  changed: boolean;
  summary: string;
  items: SurfaceDeltaItemV1[];
  changedObjectIds: string[];
  recommendationChanged: boolean;
}

export type TransitionSemanticOperation =
  | "preserve_focus"
  | "compress_obsolete_support"
  | "introduce_structure"
  | "move_preserved_objects"
  | "highlight_delta";

export const TRANSITION_STAGE_DURATION_MS = {
  preserve_focus: 60,
  compress_obsolete_support: 100,
  introduce_structure: 140,
  move_preserved_objects: 180,
  highlight_delta: 180,
} as const satisfies Record<TransitionSemanticOperation, number>;

export const REDUCED_MOTION_TRANSITION_STAGE_DURATION_MS = {
  preserve_focus: 20,
  compress_obsolete_support: 20,
  introduce_structure: 20,
  move_preserved_objects: 20,
  highlight_delta: 120,
} as const satisfies Record<TransitionSemanticOperation, number>;

export const TRANSITION_STAGE_MAX_DURATION_MS = 180;
export const TRANSITION_TIMELINE_MAX_DURATION_MS = 660;
export const REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS = 200;

export interface TransitionStageV1 {
  id: string;
  semanticOperation: TransitionSemanticOperation;
  description: string;
  visualTreatment: "none" | "opacity" | "emphasis" | "layout_projection";
  targetObjectIds: string[];
  /** Zero-based offset in the plan's canonical, non-overlapping timeline. */
  startOffsetMs: number;
  /** Positive bounded duration for this semantic stage. */
  durationMs: number;
}

export interface TransitionPlanV1 {
  version: typeof SURFACE_COMPILER_VERSION;
  reason: string;
  explanation: string;
  reducedMotion: boolean;
  stages: TransitionStageV1[];
  /** Exact end of the final stage, or zero when no semantic change exists. */
  totalDurationMs: number;
}

export interface ApprovalMetadataV1 {
  required: boolean;
  reason: string | null;
  actionId: string | null;
  planRevision: number;
}

export interface RollbackMetadataV1 {
  available: boolean;
  label: string | null;
  checkpointId: string | null;
  scope: "presentation" | "workflow" | "external_system" | null;
}

export interface CognitiveSurfacePolicyV1 {
  oneGoal: true;
  oneActiveOperation: true;
  supportGroupDefault: {
    minimum: 2;
    maximum: 4;
    hardLimit: false;
  };
  primaryActionDefault: 1;
  secondaryActionMaximum: 2;
}

export interface CompiledSurfacePlanV1 {
  version: typeof SURFACE_COMPILER_VERSION;
  planId: string;
  sessionId: string;
  revision: number;
  goal: CompilerGoalV1;
  workflow: CompilerWorkflowV1;
  cognitiveGrammar: CognitiveGrammar;
  activeOperationLabel: string;
  focalObjectId: string | null;
  selectedObjectIds: string[];
  entities: CompilerEntityV1[];
  /** Validated producer relations retained for presentation and inspection. */
  relations: CompilerRelationV1[];
  /**
   * Presentation-only focus resolved from an unambiguous semantic selection.
   * Null means the compiler cannot choose safely.
   */
  focusedRelation: CompilerRelationV1 | null;
  supportGroups: SupportGroupV1[];
  /** Compiler output always declares this; optional keeps older v1 plans readable. */
  reasoningState?: CompiledReasoningStateV1;
  representation: RepresentationSelectionV1;
  density: DensityMode;
  actions: CompiledActionV1[];
  sourceBindings: SourceBindingV1[];
  stableAnchors: StableAnchorV1[];
  comparison: CompiledComparisonV1 | null;
  complexity: SurfaceComplexityIndexV1;
  delta: SurfaceDeltaV1;
  transition: TransitionPlanV1;
  approval: ApprovalMetadataV1;
  rollback: RollbackMetadataV1;
  policy: CognitiveSurfacePolicyV1;
  authority: {
    presentation: "seemless";
    domainState: "existing_domain_owners";
    execution: "typed_capability_policy";
  };
}

export interface ContractValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}
