import type {
  CompiledSurfacePlanV1,
  DisclosureTier,
  SourceBindingV1,
  SupportGroupV1,
} from "@/surface-compiler";

const MAX_COMPLETED_ACTIONS = 3;
const MAX_VISIBLE_DELTA_ITEMS = 8;
const MAX_RETAINED_DELTA_ITEMS = 32;
const MAX_DELTA_LABEL_LENGTH = 96;
const MAX_DELTA_REASON_LENGTH = 240;
const MAX_REASONING_ITEMS_PER_GROUP = 4;
const MAX_REASONING_LABEL_LENGTH = 160;
const MAX_ACTION_CONSEQUENCE_LENGTH = 240;

export interface WorkspaceCompletedActionEvidence {
  id: string;
  label: string;
  completedAt: number;
}

export interface WorkspaceCompletedActionEvidenceSet {
  objectiveId: string;
  actions: readonly WorkspaceCompletedActionEvidence[];
}

export type WorkspaceSourcePromotionReason = "blocked_or_error" | "stale" | null;

export interface WorkspaceDisclosureSource {
  id: string;
  kind: SourceBindingV1["kind"];
  label: string;
  objectIds: string[];
  status: SourceBindingV1["status"];
  provenanceSummary: string;
  declaredDisclosure: DisclosureTier;
  effectiveDisclosure: DisclosureTier;
  promotionReason: WorkspaceSourcePromotionReason;
  updatedAt: string | null;
}

export interface WorkspaceDisclosureGroup {
  id: string;
  label: string;
  itemIds: string[];
  priority: number;
  declaredDisclosure: DisclosureTier;
  effectiveDisclosure: DisclosureTier;
  staged: boolean;
}

export interface WorkspaceDisclosureRelation {
  id: string;
  sourceId: string;
  sourceLabel: string;
  targetId: string;
  targetLabel: string;
  kind: string;
  label: string;
  hidden: boolean;
  focused: boolean;
}

export interface WorkspaceDisclosureDeltaItem {
  id: string;
  kind: CompiledSurfacePlanV1["delta"]["items"][number]["kind"];
  objectLabel: string | null;
  significance: CompiledSurfacePlanV1["delta"]["items"][number]["significance"];
  reason: string;
}

export interface WorkspaceReasoningReference {
  id: string;
  label: string;
}

export interface WorkspaceLastCompletedAction extends WorkspaceReasoningReference {
  completedAt: number | null;
}

export interface WorkspacePrimaryActionConsequence {
  actionId: string;
  summary: string;
}

export interface WorkspaceDisclosureRuntimeModel {
  contextSources: WorkspaceDisclosureSource[];
  inspectionSources: WorkspaceDisclosureSource[];
  ambientSources: WorkspaceDisclosureSource[];
  blockingSources: WorkspaceDisclosureSource[];
  staleSources: WorkspaceDisclosureSource[];
  stagedGroups: WorkspaceDisclosureGroup[];
  focusedRelation: WorkspaceDisclosureRelation | null;
  inspectionRelations: WorkspaceDisclosureRelation[];
  relationshipFocusUnresolved: boolean;
  deltaSummary: string | null;
  deltaItems: WorkspaceDisclosureDeltaItem[];
  overflowDeltaItems: WorkspaceDisclosureDeltaItem[];
  totalDeltaCount: number;
  omittedDeltaCount: number;
  completedActions: WorkspaceCompletedActionEvidence[];
  assumptions: WorkspaceReasoningReference[];
  unresolvedQuestions: WorkspaceReasoningReference[];
  lastCompletedAction: WorkspaceLastCompletedAction | null;
  primaryActionConsequence: WorkspacePrimaryActionConsequence | null;
  hasContextContent: boolean;
  hasInspectorContent: boolean;
  hasContinuityContent: boolean;
  adaptations: {
    askBranchChoice: boolean;
    stageWorkflow: boolean;
    focusOneRelationship: boolean;
    moveProvenanceToInspection: boolean;
    preserveCompletedSummary: boolean;
  };
}

const emptyRuntimeModel: WorkspaceDisclosureRuntimeModel = {
  contextSources: [],
  inspectionSources: [],
  ambientSources: [],
  blockingSources: [],
  staleSources: [],
  stagedGroups: [],
  focusedRelation: null,
  inspectionRelations: [],
  relationshipFocusUnresolved: false,
  deltaSummary: null,
  deltaItems: [],
  overflowDeltaItems: [],
  totalDeltaCount: 0,
  omittedDeltaCount: 0,
  completedActions: [],
  assumptions: [],
  unresolvedQuestions: [],
  lastCompletedAction: null,
  primaryActionConsequence: null,
  hasContextContent: false,
  hasInspectorContent: false,
  hasContinuityContent: false,
  adaptations: {
    askBranchChoice: false,
    stageWorkflow: false,
    focusOneRelationship: false,
    moveProvenanceToInspection: false,
    preserveCompletedSummary: false,
  },
};

export function resolveWorkspaceSourceDisclosure(
  source: Pick<SourceBindingV1, "status" | "disclosure">,
): Pick<WorkspaceDisclosureSource, "effectiveDisclosure" | "promotionReason"> {
  if (source.status === "blocked" || source.status === "error") {
    return {
      effectiveDisclosure: "essential",
      promotionReason: "blocked_or_error",
    };
  }

  if (source.status === "stale") {
    return {
      effectiveDisclosure: "supporting",
      promotionReason: "stale",
    };
  }

  return {
    effectiveDisclosure: source.disclosure,
    promotionReason: null,
  };
}

export function resolveWorkspaceSupportGroupDisclosure(
  plan: Pick<CompiledSurfacePlanV1, "supportGroups">
    & Partial<Pick<CompiledSurfacePlanV1, "complexity">>,
  group: SupportGroupV1,
): DisclosureTier {
  if (
    group.itemIds.length === 0
    || group.disclosure !== "supporting"
    || !plan.complexity?.adaptations.includes("stage_workflow")
  ) {
    return group.disclosure;
  }

  const leadingSupportingGroup = plan.supportGroups
    .map((candidate, index) => ({ candidate, index }))
    .filter(({ candidate }) => (
      candidate.disclosure === "supporting" && candidate.itemIds.length > 0
    ))
    .sort((left, right) => (
      right.candidate.priority - left.candidate.priority
      || left.index - right.index
      || left.candidate.id.localeCompare(right.candidate.id)
    ))[0]?.candidate;

  return leadingSupportingGroup?.id === group.id ? "supporting" : "inspection";
}

export function resolveWorkspaceDisclosureRuntime(
  plan: CompiledSurfacePlanV1 | null | undefined,
  completedActionEvidence?: WorkspaceCompletedActionEvidenceSet | null,
): WorkspaceDisclosureRuntimeModel {
  if (!plan) {
    return emptyRuntimeModel;
  }

  const stageWorkflow = plan.complexity.adaptations.includes("stage_workflow");
  const focusOneRelationship = plan.complexity.adaptations.includes("focus_one_relationship");
  const askBranchChoice = plan.complexity.adaptations.includes("ask_branch_choice");
  const moveProvenanceToInspection = plan.complexity.adaptations.includes(
    "move_provenance_to_inspection",
  );
  const preserveCompletedSummary = plan.complexity.adaptations.includes(
    "preserve_completed_summary",
  );
  const sources = plan.sourceBindings.map(toDisclosureSource);
  const contextSources = sources.filter((source) => (
    source.effectiveDisclosure === "essential"
    || source.effectiveDisclosure === "supporting"
  ));
  const contextSourceIds = new Set(contextSources.map((source) => source.id));
  const inspectionSources = sources.filter((source) => (
    moveProvenanceToInspection
    || source.declaredDisclosure === "inspection"
    || contextSourceIds.has(source.id)
  ));
  const ambientSources = sources.filter((source) => source.effectiveDisclosure === "ambient");
  const blockingSources = sources.filter((source) => (
    source.status === "blocked" || source.status === "error"
  ));
  const staleSources = sources.filter((source) => source.status === "stale");
  const stagedGroups = plan.supportGroups.flatMap((group) => {
    if (group.itemIds.length === 0) return [];
    const effectiveDisclosure = resolveWorkspaceSupportGroupDisclosure(plan, group);
    if (effectiveDisclosure !== "inspection" || group.disclosure === "inspection") return [];
    return [{
      id: group.id,
      label: group.label,
      itemIds: [...group.itemIds],
      priority: group.priority,
      declaredDisclosure: group.disclosure,
      effectiveDisclosure,
      staged: true,
    } satisfies WorkspaceDisclosureGroup];
  });
  const relationshipModel = resolveRelationshipDisclosure(plan, focusOneRelationship);
  const deltaModel = resolveDeltaDisclosure(plan);
  const reasoningModel = resolveReasoningState(plan);
  const completedActions = resolveCompletedActionSummary(
    plan,
    preserveCompletedSummary,
    completedActionEvidence,
  );

  return {
    contextSources,
    inspectionSources,
    ambientSources,
    blockingSources,
    staleSources,
    stagedGroups,
    completedActions,
    focusedRelation: relationshipModel.focusedRelation,
    inspectionRelations: relationshipModel.inspectionRelations,
    relationshipFocusUnresolved: relationshipModel.relationshipFocusUnresolved,
    deltaSummary: deltaModel.summary,
    deltaItems: deltaModel.items,
    overflowDeltaItems: deltaModel.overflowItems,
    totalDeltaCount: deltaModel.totalCount,
    omittedDeltaCount: deltaModel.omittedCount,
    assumptions: reasoningModel.assumptions,
    unresolvedQuestions: reasoningModel.unresolvedQuestions,
    lastCompletedAction: reasoningModel.lastCompletedAction,
    primaryActionConsequence: reasoningModel.primaryActionConsequence,
    hasContextContent:
      contextSources.length > 0
      || relationshipModel.focusedRelation !== null
      || relationshipModel.relationshipFocusUnresolved,
    hasInspectorContent:
      inspectionSources.length > 0
      || stagedGroups.length > 0
      || relationshipModel.inspectionRelations.length > 0
      || deltaModel.items.length > 0
      || reasoningModel.assumptions.length > 0
      || reasoningModel.unresolvedQuestions.length > 0
      || completedActions.length > 0,
    hasContinuityContent:
      askBranchChoice
      || relationshipModel.relationshipFocusUnresolved
      || blockingSources.length > 0
      || staleSources.length > 0
      || ambientSources.length > 0
      || reasoningModel.lastCompletedAction !== null
      || completedActions.length > 0,
    adaptations: {
      askBranchChoice,
      stageWorkflow,
      focusOneRelationship,
      moveProvenanceToInspection,
      preserveCompletedSummary,
    },
  };
}

function resolveReasoningState(plan: CompiledSurfacePlanV1) {
  const assumptions = resolveReasoningReferences(plan.reasoningState?.assumptions);
  const unresolvedQuestions = resolveReasoningReferences(
    plan.reasoningState?.unresolvedQuestions,
  );
  const completed = plan.reasoningState?.lastCompletedAction;
  const completedLabel = boundedDisclosureText(
    completed?.label ?? "",
    MAX_REASONING_LABEL_LENGTH,
  );
  const lastCompletedAction = completed
    && completed.id.trim()
    && completedLabel
    && (
      completed.completedAt === null
      || (Number.isFinite(completed.completedAt) && completed.completedAt >= 0)
    )
    ? {
        id: completed.id,
        label: completedLabel,
        completedAt: completed.completedAt,
      }
    : null;
  const primaryAction = plan.actions.find((action) => action.role === "primary")
    ?? plan.actions[0]
    ?? null;
  const declaredConsequence = plan.reasoningState?.primaryActionConsequence;
  const actionConsequenceSummary = boundedDisclosureText(
    primaryAction?.consequenceSummary ?? "",
    MAX_ACTION_CONSEQUENCE_LENGTH,
  );
  const declaredConsequenceSummary = boundedDisclosureText(
    declaredConsequence?.summary ?? "",
    MAX_ACTION_CONSEQUENCE_LENGTH,
  );
  const consequenceSummary = declaredConsequence
    && primaryAction
    && declaredConsequence.actionId === primaryAction.id
    && declaredConsequenceSummary === actionConsequenceSummary
    ? declaredConsequenceSummary
    : actionConsequenceSummary;
  const primaryActionConsequence = primaryAction && consequenceSummary
    ? { actionId: primaryAction.id, summary: consequenceSummary }
    : null;

  return {
    assumptions,
    unresolvedQuestions,
    lastCompletedAction,
    primaryActionConsequence,
  };
}

function resolveReasoningReferences(
  values: readonly { id: string; label: string }[] | undefined,
) {
  const result: WorkspaceReasoningReference[] = [];
  const seen = new Set<string>();
  for (const value of values ?? []) {
    const id = value.id.trim();
    const label = boundedDisclosureText(value.label, MAX_REASONING_LABEL_LENGTH);
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, label });
    if (result.length === MAX_REASONING_ITEMS_PER_GROUP) break;
  }
  return result;
}

function resolveDeltaDisclosure(plan: CompiledSurfacePlanV1) {
  if (!plan.delta.changed || plan.delta.items.length === 0) {
    return {
      summary: null,
      items: [],
      overflowItems: [],
      totalCount: 0,
      omittedCount: 0,
    };
  }

  const labels = new Map<string, string>();
  const addLabel = (id: string, label: string) => {
    const bounded = boundedDisclosureText(label, MAX_DELTA_LABEL_LENGTH);
    if (id.trim() && bounded && !labels.has(id)) labels.set(id, bounded);
  };

  addLabel(plan.goal.id, plan.goal.label);
  for (const anchor of plan.stableAnchors) addLabel(anchor.objectId, anchor.label);
  for (const action of plan.actions) addLabel(action.id, action.label);
  for (const source of plan.sourceBindings) addLabel(source.id, source.label);
  for (const group of plan.supportGroups) addLabel(group.id, group.label);
  for (const relation of plan.relations) addLabel(relation.id, relation.label);
  for (const criterion of plan.comparison?.criteria ?? []) addLabel(criterion.id, criterion.label);
  for (const alternative of plan.comparison?.alternatives ?? []) addLabel(alternative.id, alternative.label);
  addLabel("recommendation", "Recommendation");

  const significanceOrder = { high: 0, medium: 1, low: 2 } as const;
  const seen = new Set<string>();
  const candidates = plan.delta.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      if (!item.id.trim() || seen.has(item.id)) return false;
      seen.add(item.id);
      return boundedDisclosureText(item.reason, MAX_DELTA_REASON_LENGTH) !== null;
    })
    .sort((left, right) => (
      significanceOrder[left.item.significance] - significanceOrder[right.item.significance]
      || left.index - right.index
      || left.item.id.localeCompare(right.item.id)
    ));
  const retainedItems = candidates.slice(0, MAX_RETAINED_DELTA_ITEMS).map(({ item }) => ({
    id: item.id,
    kind: item.kind,
    objectLabel: boundedDisclosureText(
      typeof item.objectLabel === "string" ? item.objectLabel : "",
      MAX_DELTA_LABEL_LENGTH,
    )
      ?? labels.get(item.objectId)
      ?? null,
    significance: item.significance,
    reason: boundedDisclosureText(item.reason, MAX_DELTA_REASON_LENGTH)!,
  } satisfies WorkspaceDisclosureDeltaItem));
  const items = retainedItems.slice(0, MAX_VISIBLE_DELTA_ITEMS);
  const overflowItems = retainedItems.slice(MAX_VISIBLE_DELTA_ITEMS);

  return {
    summary: boundedDisclosureText(plan.delta.summary, MAX_DELTA_REASON_LENGTH),
    items,
    overflowItems,
    totalCount: candidates.length,
    omittedCount: Math.max(0, candidates.length - retainedItems.length),
  };
}

function boundedDisclosureText(value: string, limit: number) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit - 1)}…`;
}

function resolveRelationshipDisclosure(
  plan: CompiledSurfacePlanV1,
  enabled: boolean,
) {
  if (!enabled || !Array.isArray(plan.relations) || plan.relations.length === 0) {
    return {
      focusedRelation: null,
      inspectionRelations: [],
      relationshipFocusUnresolved: false,
    };
  }

  const labels = new Map(plan.stableAnchors.map((anchor) => [anchor.objectId, anchor.label]));
  const focusedRelationId = plan.focusedRelation?.id ?? null;
  const inspectionRelations = plan.relations.map((relation) => ({
    id: relation.id,
    sourceId: relation.sourceId,
    sourceLabel: labels.get(relation.sourceId) ?? relation.sourceId,
    targetId: relation.targetId,
    targetLabel: labels.get(relation.targetId) ?? relation.targetId,
    kind: relation.kind,
    label: relation.label,
    hidden: relation.hidden,
    focused: relation.id === focusedRelationId,
  } satisfies WorkspaceDisclosureRelation));

  return {
    focusedRelation:
      inspectionRelations.find((relation) => relation.focused) ?? null,
    inspectionRelations,
    relationshipFocusUnresolved: focusedRelationId === null,
  };
}

function toDisclosureSource(source: SourceBindingV1): WorkspaceDisclosureSource {
  const disclosure = resolveWorkspaceSourceDisclosure(source);
  return {
    id: source.id,
    kind: source.kind,
    label: source.label,
    objectIds: [...source.objectIds],
    status: source.status,
    provenanceSummary: source.provenanceSummary,
    declaredDisclosure: source.disclosure,
    effectiveDisclosure: disclosure.effectiveDisclosure,
    promotionReason: disclosure.promotionReason,
    updatedAt: source.updatedAt,
  };
}

function resolveCompletedActionSummary(
  plan: CompiledSurfacePlanV1,
  preserveCompletedSummary: boolean,
  evidence: WorkspaceCompletedActionEvidenceSet | null | undefined,
) {
  if (
    !preserveCompletedSummary
    || !evidence
    || evidence.objectiveId.trim() === ""
    || evidence.objectiveId !== plan.goal.id
  ) {
    return [];
  }

  const seen = new Set<string>();
  return [...evidence.actions]
    .filter((action) => (
      action.id.trim() !== ""
      && action.label.trim() !== ""
      && Number.isFinite(action.completedAt)
      && Number.isFinite(new Date(action.completedAt).getTime())
    ))
    .sort((left, right) => right.completedAt - left.completedAt || left.id.localeCompare(right.id))
    .filter((action) => {
      if (seen.has(action.id)) return false;
      seen.add(action.id);
      return true;
    })
    .slice(0, MAX_COMPLETED_ACTIONS)
    .map((action) => ({
      id: action.id,
      label: action.label.trim(),
      completedAt: action.completedAt,
    }));
}
