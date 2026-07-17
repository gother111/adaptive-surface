import {
  REDUCED_MOTION_TRANSITION_STAGE_DURATION_MS,
  SURFACE_COMPILER_VERSION,
  TRANSITION_STAGE_DURATION_MS,
  type CognitiveGrammar,
  type CompiledActionV1,
  type CompiledComparisonV1,
  type CompiledReasoningStateV1,
  type CompiledRecommendationV1,
  type CompiledSurfacePlanV1,
  type CompilerEntityV1,
  type CompilerRelationV1,
  type CompilerWorkflowV1,
  type ComparisonAlternativeV1,
  type ComparisonCriterionV1,
  type DensityMode,
  type JsonPrimitive,
  type SourceBindingV1,
  type StableAnchorV1,
  type SupportGroupV1,
  type SurfaceCompilerInputV1,
  type SurfaceZone,
  type SurfaceDeltaItemV1,
  type SurfaceDeltaV1,
  type TransitionPlanV1,
  type TransitionSemanticOperation,
  type TransitionStageV1,
} from "./contracts";
import {
  computeSurfaceComplexityIndex,
  deriveCognitiveGrammar,
  selectDensity,
  selectRepresentation,
} from "./policies";
import { compileReasoningState } from "./reasoning-state";
import { resolveFocusedRelation } from "./relationship-focus";
import { validateCompiledSurfacePlan, validateSurfaceCompilerInput } from "./validation";

const grammarLabels: Record<CognitiveGrammar, string> = {
  orient: "Orienting to the current state",
  investigate: "Investigating evidence",
  compare: "Comparing alternatives",
  compose: "Composing an artifact",
  sequence: "Sequencing work",
  spatialize: "Understanding relationships",
  monitor: "Monitoring status and exceptions",
  commit: "Verifying and committing an action",
};

const defaultActionLabels: Record<CognitiveGrammar, string> = {
  orient: "Continue",
  investigate: "Review evidence",
  compare: "Choose leading option",
  compose: "Review draft",
  sequence: "Confirm plan",
  spatialize: "Inspect selected path",
  monitor: "Review exception",
  commit: "Confirm action",
};

const comparePriority = <T extends { id: string; priority: number }>(a: T, b: T) =>
  b.priority - a.priority || a.id.localeCompare(b.id);

function compileSupportGroups(
  input: SurfaceCompilerInputV1,
): SupportGroupV1[] {
  const sorted = [...input.supportCandidates].sort(comparePriority);
  let candidates = sorted;

  if (input.supportGrouping === "compiler_default" && sorted.length > 4) {
    const overflow = sorted.slice(3);
    candidates = [
      ...sorted.slice(0, 3),
      {
        id: "support:additional-context",
        label: "Additional context",
        disclosure: "inspection",
        itemIds: [...new Set(overflow.flatMap((group) => group.itemIds))],
        priority: Math.max(...overflow.map((group) => group.priority)),
      },
    ];
  }

  return candidates.map((candidate) => ({
    ...candidate,
    itemIds: [...candidate.itemIds],
    zone:
      candidate.disclosure === "inspection"
        ? "inspector"
        : candidate.disclosure === "ambient"
          ? "continuity"
          : "context",
    collapsedByDefault:
      candidate.disclosure === "inspection" || candidate.disclosure === "ambient",
  }));
}

function compileActions(
  input: SurfaceCompilerInputV1,
  grammar: CognitiveGrammar,
): CompiledActionV1[] {
  const sorted = [...input.actionCandidates].sort((a, b) => {
    if (a.preferredPrimary !== b.preferredPrimary) return a.preferredPrimary ? -1 : 1;
    return comparePriority(a, b);
  });
  const primary = sorted[0] ?? {
    id: `action:default:${grammar}`,
    label: defaultActionLabels[grammar],
    consequenceSummary: "Advance the current cognitive operation.",
    capabilityRef: null,
    referentId: input.focalObjectId,
    controlSurfaceId: null,
    requiresApproval: false,
    preferredPrimary: true,
    priority: 0,
  };
  const secondary = sorted.filter((candidate) => candidate.id !== primary.id).slice(0, 2);

  return [primary, ...secondary].map((candidate, index) => ({
    id: candidate.id,
    label: candidate.label,
    role: index === 0 ? "primary" : "secondary",
    consequenceSummary: candidate.consequenceSummary,
    capabilityRef: candidate.capabilityRef,
    referentId: candidate.referentId,
    controlSurfaceId: candidate.controlSurfaceId,
    requiresApproval: candidate.requiresApproval,
    authority: "presentation_only",
  }));
}

function compileStableAnchors(input: SurfaceCompilerInputV1): StableAnchorV1[] {
  const sourceIdsByObject = new Map<string, string[]>();
  for (const source of input.sourceBindings) {
    for (const objectId of source.objectIds) {
      const sourceIds = sourceIdsByObject.get(objectId) ?? [];
      sourceIdsByObject.set(objectId, [...sourceIds, source.id]);
    }
  }

  const objects = new Map<string, string>();
  const zones = new Map<string, SurfaceZone>();
  for (const entity of input.entities) {
    objects.set(entity.id, entity.label);
    zones.set(entity.id, entity.zone);
  }
  for (const criterion of input.comparison?.criteria ?? []) {
    objects.set(criterion.id, criterion.label);
  }
  for (const alternative of input.comparison?.alternatives ?? []) {
    objects.set(alternative.id, alternative.label);
  }

  return [...objects.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([objectId, label]) => ({
      id: `anchor:${objectId}`,
      objectId,
      label,
      zone: zones.get(objectId) ?? "stage",
      sourceBindingIds: [...new Set(sourceIdsByObject.get(objectId) ?? [])].sort(),
      preserve: ["identity", "selection", "relative_position", "source_binding"],
    }));
}

function numericValue(value: JsonPrimitive, criterion: ComparisonCriterionV1): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (criterion.valueType === "risk" && typeof value === "string") {
    const risk = { low: 1, medium: 2, high: 3, critical: 4 }[value.toLowerCase()];
    return risk ?? null;
  }
  if (criterion.valueType === "date" && typeof value === "string") {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  return null;
}

function violatedCriteria(
  alternative: ComparisonAlternativeV1,
  criteria: ComparisonCriterionV1[],
): string[] {
  return criteria.flatMap((criterion) => {
    const value = numericValue(alternative.values[criterion.id] ?? null, criterion);
    if (value === null) {
      return criterion.hardMinimum !== null || criterion.hardMaximum !== null
        ? [criterion.id]
        : [];
    }
    if (criterion.hardMinimum !== null && value < criterion.hardMinimum) return [criterion.id];
    if (criterion.hardMaximum !== null && value > criterion.hardMaximum) return [criterion.id];
    return [];
  });
}

function scoreAlternative(
  alternative: ComparisonAlternativeV1,
  criteria: ComparisonCriterionV1[],
  alternatives: ComparisonAlternativeV1[],
): number {
  let weightedScore = 0;
  let weightTotal = 0;
  for (const criterion of criteria) {
    if (criterion.direction === "informational" || criterion.weight <= 0) continue;
    weightTotal += criterion.weight;
    const value = numericValue(alternative.values[criterion.id] ?? null, criterion);
    const values = alternatives
      .map((candidate) => numericValue(candidate.values[criterion.id] ?? null, criterion))
      .filter((candidate): candidate is number => candidate !== null);
    if (value === null || values.length === 0) continue;
    const minimum = Math.min(...values);
    const maximum = Math.max(...values);
    const normalized =
      maximum === minimum
        ? 1
        : criterion.direction === "minimize"
          ? (maximum - value) / (maximum - minimum)
          : (value - minimum) / (maximum - minimum);
    weightedScore += normalized * criterion.weight;
  }
  return weightTotal === 0 ? 0 : Number((weightedScore / weightTotal).toFixed(4));
}

function compileComparison(input: SurfaceCompilerInputV1): CompiledComparisonV1 | null {
  if (input.comparison === null) return null;
  const criteria = input.comparison.criteria.map((criterion) => ({ ...criterion }));
  const alternatives = input.comparison.alternatives.map((alternative) => ({
    ...alternative,
    values: { ...alternative.values },
  }));
  const evaluations = alternatives.map((alternative) => {
      const violations = violatedCriteria(alternative, criteria);
      return {
        objectId: alternative.id,
        feasible: violations.length === 0,
        violatedCriterionIds: violations,
        score: scoreAlternative(alternative, criteria, alternatives),
      };
    });
  const alternativesById = new Map(alternatives.map((alternative) => [alternative.id, alternative]));
  const ranked = [...evaluations]
    .sort(
      (left, right) =>
        Number(right.feasible) - Number(left.feasible) ||
        right.score - left.score ||
        left.objectId.localeCompare(right.objectId),
    );
  const leader = ranked[0] ?? null;
  const leaderAlternative = leader ? alternativesById.get(leader.objectId) ?? null : null;
  const recommendation: CompiledRecommendationV1 | null =
    leader === null || leaderAlternative === null
      ? null
      : {
          objectId: leader.objectId,
          label: leaderAlternative.label,
          score: leader.score,
          feasible: leader.feasible,
          summary: leader.feasible
            ? `${leaderAlternative.label} is the leading feasible option.`
            : `${leaderAlternative.label} ranks highest, but no option satisfies every hard constraint.`,
          violatedCriterionIds: [...leader.violatedCriterionIds],
        };
  return { criteria, alternatives, evaluations, recommendation };
}

function primitiveEqual(left: JsonPrimitive, right: JsonPrimitive) {
  return Object.is(left, right);
}

function createDelta(
  previous: CompiledSurfacePlanV1 | null,
  goalLabel: string,
  workflow: CompilerWorkflowV1,
  grammar: CognitiveGrammar,
  focalObjectId: string | null,
  selectedObjectIds: string[],
  entities: CompilerEntityV1[],
  relations: CompilerRelationV1[],
  focusedRelation: CompilerRelationV1 | null,
  representationKind: string,
  density: DensityMode,
  anchors: StableAnchorV1[],
  supportGroups: SupportGroupV1[],
  reasoningState: CompiledReasoningStateV1,
  actions: CompiledActionV1[],
  sourceBindings: SourceBindingV1[],
  comparison: CompiledComparisonV1 | null,
  approvalRequired: boolean,
  approvalActionId: string | null,
): SurfaceDeltaV1 {
  if (previous === null) {
    return {
      version: SURFACE_COMPILER_VERSION,
      changed: false,
      summary: "Initial surface compiled.",
      items: [],
      changedObjectIds: [],
      recommendationChanged: false,
    };
  }

  const items: SurfaceDeltaItemV1[] = [];
  const add = (item: SurfaceDeltaItemV1) => items.push(item);
  const addChanged = (
    id: string,
    objectId: string,
    field: string,
    previousValue: JsonPrimitive,
    currentValue: JsonPrimitive,
    significance: SurfaceDeltaItemV1["significance"],
    reason: string,
  ) => {
    if (primitiveEqual(previousValue, currentValue)) return;
    add({
      id,
      kind: "changed",
      objectId,
      field,
      previousValue,
      currentValue,
      significance,
      reason,
    });
  };
  if (previous.goal.label !== goalLabel) {
    add({
      id: "delta:goal",
      kind: "changed",
      objectId: previous.goal.id,
      field: "goal.label",
      previousValue: previous.goal.label,
      currentValue: goalLabel,
      significance: "high",
      reason: "The visible objective changed.",
    });
  }
  if (previous.cognitiveGrammar !== grammar) {
    add({
      id: "delta:cognitive-grammar",
      kind: "changed",
      objectId: "surface",
      field: "cognitiveGrammar",
      previousValue: previous.cognitiveGrammar,
      currentValue: grammar,
      significance: "high",
      reason: "The dominant cognitive operation changed.",
    });
  }
  addChanged(
    "delta:workflow:object-type",
    "workflow",
    "workflow.objectType",
    previous.workflow.objectType,
    workflow.objectType,
    "high",
    "The workflow object changed.",
  );
  addChanged(
    "delta:workflow:lifecycle-operation",
    "workflow",
    "workflow.lifecycleOperation",
    previous.workflow.lifecycleOperation,
    workflow.lifecycleOperation,
    "high",
    "The active workflow step changed.",
  );
  addChanged(
    "delta:focal-object",
    focalObjectId ?? previous.focalObjectId ?? "surface",
    "focalObjectId",
    previous.focalObjectId,
    focalObjectId,
    "high",
    "The focal object changed.",
  );
  const previousSelection = new Set(previous.selectedObjectIds);
  const currentSelection = new Set(selectedObjectIds);
  for (const objectId of [...currentSelection].sort()) {
    if (previousSelection.has(objectId)) continue;
    add({
      id: `delta:selection:selected:${objectId}`,
      kind: "changed",
      objectId,
      field: "selectedObjectIds",
      previousValue: false,
      currentValue: true,
      significance: "medium",
      reason: "The object became selected.",
    });
  }
  for (const objectId of [...previousSelection].sort()) {
    if (currentSelection.has(objectId)) continue;
    add({
      id: `delta:selection:unselected:${objectId}`,
      kind: "changed",
      objectId,
      field: "selectedObjectIds",
      previousValue: true,
      currentValue: false,
      significance: "medium",
      reason: "The object is no longer selected.",
    });
  }
  addChanged(
    "delta:focused-relation",
    focusedRelation?.id ?? previous.focusedRelation?.id ?? "relationship-focus",
    "focusedRelation.id",
    previous.focusedRelation?.id ?? null,
    focusedRelation?.id ?? null,
    "medium",
    focusedRelation === null
      ? "The current relationship focus is unresolved."
      : "The focused relationship changed.",
  );
  if (previous.representation.kind !== representationKind) {
    add({
      id: "delta:representation",
      kind: "changed",
      objectId: "surface",
      field: "representation.kind",
      previousValue: previous.representation.kind,
      currentValue: representationKind,
      significance: "medium",
      reason: "A different representation better externalizes the current operation.",
    });
  }
  addChanged(
    "delta:density",
    "surface",
    "density",
    previous.density,
    density,
    "medium",
    "The surface density changed.",
  );

  appendEntityDeltas(previous.entities ?? [], entities, add);
  appendRelationDeltas(previous.relations ?? [], relations, add);

  const previousAnchors = new Map(
    previous.stableAnchors.map((anchor) => [anchor.objectId, anchor]),
  );
  const currentAnchors = new Map(anchors.map((anchor) => [anchor.objectId, anchor]));
  for (const [objectId, anchor] of [...currentAnchors.entries()].sort(([left], [right]) => (
    left.localeCompare(right)
  ))) {
    const prior = previousAnchors.get(objectId);
    if (prior === undefined) {
      add({
        id: `delta:anchor:added:${objectId}`,
        kind: "added",
        objectId,
        field: "stableAnchor",
        previousValue: null,
        currentValue: objectId,
        significance: "low",
        reason: "A new stable object entered the surface.",
      });
      continue;
    }
    if (prior.zone !== anchor.zone) {
      add({
        id: `delta:anchor:${objectId}:zone`,
        kind: "changed",
        objectId,
        field: "stableAnchor.zone",
        previousValue: prior.zone,
        currentValue: anchor.zone,
        significance: "medium",
        reason: "A stable object moved to a different semantic zone.",
      });
    }
  }
  for (const objectId of [...previousAnchors.keys()].sort()) {
    if (!currentAnchors.has(objectId)) {
      add({
        id: `delta:anchor:removed:${objectId}`,
        kind: "removed",
        objectId,
        field: "stableAnchor",
        previousValue: objectId,
        currentValue: null,
        significance: "medium",
        reason: "A stable object left the current scope.",
      });
    }
  }

  const previousCriteria = new Map(
    (previous.comparison?.criteria ?? []).map((criterion) => [criterion.id, criterion]),
  );
  const currentCriteria = new Map(
    (comparison?.criteria ?? []).map((criterion) => [criterion.id, criterion]),
  );
  for (const criterion of comparison?.criteria ?? []) {
    const oldCriterion = previousCriteria.get(criterion.id);
    if (oldCriterion === undefined) {
      add({
        id: `delta:criterion:added:${criterion.id}`,
        kind: "added",
        objectId: criterion.id,
        field: "comparison.criterion",
        previousValue: null,
        currentValue: criterion.label,
        significance: "medium",
        reason: `Decision criterion ${criterion.label} was added.`,
      });
      continue;
    }
    const fields: Array<keyof Pick<ComparisonCriterionV1,
      "label" | "valueType" | "direction" | "weight" | "hardMinimum" | "hardMaximum"
    >> = [
      "label",
      "valueType",
      "direction",
      "weight",
      "hardMinimum",
      "hardMaximum",
    ];
    for (const field of fields) {
      addChanged(
        `delta:criterion:${criterion.id}:${field}`,
        criterion.id,
        field,
        oldCriterion[field],
        criterion[field],
        field === "label" ? "medium" : "high",
        `Decision criterion ${criterion.label} changed.`,
      );
    }
  }
  for (const criterion of previous.comparison?.criteria ?? []) {
    if (currentCriteria.has(criterion.id)) continue;
    add({
      id: `delta:criterion:removed:${criterion.id}`,
      kind: "removed",
      objectId: criterion.id,
      field: "comparison.criterion",
      previousValue: criterion.label,
      currentValue: null,
      significance: "high",
      reason: `Decision criterion ${criterion.label} was removed.`,
    });
  }

  const previousAlternatives = new Map(
    (previous.comparison?.alternatives ?? []).map((alternative) => [alternative.id, alternative]),
  );
  const currentAlternatives = new Map(
    (comparison?.alternatives ?? []).map((alternative) => [alternative.id, alternative]),
  );
  for (const alternative of comparison?.alternatives ?? []) {
    const oldAlternative = previousAlternatives.get(alternative.id);
    if (oldAlternative === undefined) {
      add({
        id: `delta:alternative:added:${alternative.id}`,
        kind: "added",
        objectId: alternative.id,
        field: "comparison.alternative",
        previousValue: null,
        currentValue: alternative.label,
        significance: "medium",
        reason: `${alternative.label} was added to the comparison.`,
      });
      continue;
    }
    addChanged(
      `delta:alternative:${alternative.id}:label`,
      alternative.id,
      "label",
      oldAlternative.label,
      alternative.label,
      "medium",
      `The label for ${alternative.label} changed.`,
    );
    const criterionIds = new Set([
      ...Object.keys(oldAlternative.values),
      ...Object.keys(alternative.values),
    ]);
    for (const criterionId of [...criterionIds].sort()) {
      const oldValue = oldAlternative.values[criterionId] ?? null;
      const value = alternative.values[criterionId] ?? null;
      addChanged(
        `delta:alternative:${alternative.id}:${criterionId}`,
        alternative.id,
        `values.${criterionId}`,
        oldValue,
        value,
        "medium",
        `${alternative.label} received an updated value.`,
      );
    }
  }
  for (const alternative of previous.comparison?.alternatives ?? []) {
    if (currentAlternatives.has(alternative.id)) continue;
    add({
      id: `delta:alternative:removed:${alternative.id}`,
      kind: "removed",
      objectId: alternative.id,
      field: "comparison.alternative",
      previousValue: alternative.label,
      currentValue: null,
      significance: "high",
      reason: `${alternative.label} was removed from the comparison.`,
    });
  }

  appendActionDeltas(previous.actions, actions, add);
  appendReasoningStateDeltas(previous.reasoningState, reasoningState, add);
  appendSupportDeltas(previous.supportGroups, supportGroups, add);
  appendSourceDeltas(previous.sourceBindings, sourceBindings, add);
  addChanged(
    "delta:approval:required",
    approvalActionId ?? previous.approval.actionId ?? "approval",
    "approval.required",
    previous.approval.required,
    approvalRequired,
    "high",
    approvalRequired ? "The next action now requires approval." : "The approval requirement was removed.",
  );
  addChanged(
    "delta:approval:action",
    approvalActionId ?? previous.approval.actionId ?? "approval",
    "approval.actionId",
    previous.approval.actionId,
    approvalActionId,
    "high",
    "The action governed by approval changed.",
  );

  const previousRecommendation = previous.comparison?.recommendation?.objectId ?? null;
  const currentRecommendation = comparison?.recommendation?.objectId ?? null;
  const recommendationChanged = previousRecommendation !== currentRecommendation;
  if (recommendationChanged) {
    add({
      id: "delta:recommendation",
      kind: "recommendation_changed",
      objectId: currentRecommendation ?? "recommendation",
      field: "comparison.recommendation.objectId",
      previousValue: previousRecommendation,
      currentValue: currentRecommendation,
      significance: "high",
      reason: "Updated evidence or constraints changed the leading option.",
    });
  }

  const objectLabels = createDeltaObjectLabelIndex({
    previous,
    goalLabel,
    entities,
    relations,
    anchors,
    supportGroups,
    reasoningState,
    actions,
    sourceBindings,
    comparison,
  });
  const labeledItems = items.map((item) => {
    const objectLabel = objectLabels.get(item.objectId);
    return objectLabel ? { ...item, objectLabel } : item;
  });
  const changedObjectIds = [...new Set(labeledItems.map((item) => item.objectId))].sort();
  const previousLabel = previous.comparison?.recommendation?.label ?? "none";
  const currentLabel = comparison?.recommendation?.label ?? "none";
  return {
    version: SURFACE_COMPILER_VERSION,
    changed: items.length > 0,
    summary: recommendationChanged
      ? `Recommendation changed from ${previousLabel} to ${currentLabel}.`
      : items.length === 0
        ? "No semantic changes."
        : `${items.length} semantic ${items.length === 1 ? "change" : "changes"}.`,
    items: labeledItems,
    changedObjectIds,
    recommendationChanged,
  };
}

function createDeltaObjectLabelIndex({
  previous,
  goalLabel,
  entities,
  relations,
  anchors,
  supportGroups,
  reasoningState,
  actions,
  sourceBindings,
  comparison,
}: {
  previous: CompiledSurfacePlanV1;
  goalLabel: string;
  entities: CompilerEntityV1[];
  relations: CompilerRelationV1[];
  anchors: StableAnchorV1[];
  supportGroups: SupportGroupV1[];
  reasoningState: CompiledReasoningStateV1;
  actions: CompiledActionV1[];
  sourceBindings: SourceBindingV1[];
  comparison: CompiledComparisonV1 | null;
}) {
  const labels = new Map<string, string>();
  const add = (id: string | null | undefined, label: string | null | undefined) => {
    const normalizedId = id?.trim();
    const normalizedLabel = label?.trim();
    if (normalizedId && normalizedLabel && !labels.has(normalizedId)) {
      labels.set(normalizedId, normalizedLabel);
    }
  };
  const addPlan = (plan: CompiledSurfacePlanV1) => {
    add(plan.goal.id, plan.goal.label);
    for (const entity of plan.entities ?? []) add(entity.id, entity.label);
    for (const relation of plan.relations ?? []) add(relation.id, relation.label);
    for (const anchor of plan.stableAnchors) add(anchor.objectId, anchor.label);
    for (const group of plan.supportGroups) add(group.id, group.label);
    for (const assumption of plan.reasoningState?.assumptions ?? []) add(assumption.id, assumption.label);
    for (const question of plan.reasoningState?.unresolvedQuestions ?? []) add(question.id, question.label);
    add(plan.reasoningState?.lastCompletedAction?.id, plan.reasoningState?.lastCompletedAction?.label);
    for (const action of plan.actions) add(action.id, action.label);
    for (const source of plan.sourceBindings) add(source.id, source.label);
    for (const criterion of plan.comparison?.criteria ?? []) add(criterion.id, criterion.label);
    for (const alternative of plan.comparison?.alternatives ?? []) add(alternative.id, alternative.label);
  };

  add(previous.goal.id, goalLabel);
  for (const entity of entities) add(entity.id, entity.label);
  for (const relation of relations) add(relation.id, relation.label);
  for (const anchor of anchors) add(anchor.objectId, anchor.label);
  for (const group of supportGroups) add(group.id, group.label);
  for (const assumption of reasoningState.assumptions) add(assumption.id, assumption.label);
  for (const question of reasoningState.unresolvedQuestions) add(question.id, question.label);
  add(reasoningState.lastCompletedAction?.id, reasoningState.lastCompletedAction?.label);
  for (const action of actions) add(action.id, action.label);
  for (const source of sourceBindings) add(source.id, source.label);
  for (const criterion of comparison?.criteria ?? []) add(criterion.id, criterion.label);
  for (const alternative of comparison?.alternatives ?? []) add(alternative.id, alternative.label);
  addPlan(previous);
  add("surface", "Surface");
  add("workflow", "Workflow");
  add("relationship-focus", "Relationship focus");
  add("approval", "Approval");
  add("recommendation", "Recommendation");
  return labels;
}

function appendEntityDeltas(
  previousEntities: CompilerEntityV1[],
  entities: CompilerEntityV1[],
  add: (item: SurfaceDeltaItemV1) => void,
) {
  const previousById = new Map(previousEntities.map((entity) => [entity.id, entity]));
  for (const entity of entities) {
    const prior = previousById.get(entity.id);
    if (!prior) continue;
    if (prior.label !== entity.label) {
      add({
        id: `delta:entity:${entity.id}:label`,
        kind: "changed",
        objectId: entity.id,
        field: "entities.label",
        previousValue: prior.label,
        currentValue: entity.label,
        significance: "medium",
        reason: "The semantic object label changed.",
      });
    }
    const valueKeys = new Set([...Object.keys(prior.values), ...Object.keys(entity.values)]);
    for (const key of [...valueKeys].sort()) {
      const hadPreviousValue = Object.hasOwn(prior.values, key);
      const hasCurrentValue = Object.hasOwn(entity.values, key);
      const previousValue = prior.values[key] ?? null;
      const currentValue = entity.values[key] ?? null;
      if (hadPreviousValue === hasCurrentValue && primitiveEqual(previousValue, currentValue)) continue;
      add({
        id: `delta:entity:${entity.id}:value:${key}`,
        kind: "changed",
        objectId: entity.id,
        field: `entities.values.${key}`,
        previousValue,
        currentValue,
        significance: "medium",
        reason: "A semantic object value changed.",
      });
    }
  }
}

function appendRelationDeltas(
  previousRelations: CompilerRelationV1[],
  relations: CompilerRelationV1[],
  add: (item: SurfaceDeltaItemV1) => void,
) {
  const previousById = new Map(previousRelations.map((relation) => [relation.id, relation]));
  const currentById = new Map(relations.map((relation) => [relation.id, relation]));

  for (const relation of [...relations].sort((left, right) => left.id.localeCompare(right.id))) {
    const prior = previousById.get(relation.id);
    if (prior === undefined) {
      add({
        id: `delta:relation:added:${relation.id}`,
        kind: "added",
        objectId: relation.id,
        field: "relations",
        previousValue: null,
        currentValue: relation.label,
        significance: "high",
        reason: "A declared relationship was added.",
      });
      continue;
    }

    const fields = ["sourceId", "targetId", "kind", "label", "hidden"] as const;
    for (const field of fields) {
      if (Object.is(prior[field], relation[field])) continue;
      add({
        id: `delta:relation:${relation.id}:${field}`,
        kind: "changed",
        objectId: relation.id,
        field: `relations.${field}`,
        previousValue: prior[field],
        currentValue: relation[field],
        significance: field === "label" || field === "hidden" ? "medium" : "high",
        reason: "A declared relationship changed.",
      });
    }
  }

  for (const relation of [...previousRelations].sort((left, right) => left.id.localeCompare(right.id))) {
    if (currentById.has(relation.id)) continue;
    add({
      id: `delta:relation:removed:${relation.id}`,
      kind: "removed",
      objectId: relation.id,
      field: "relations",
      previousValue: relation.label,
      currentValue: null,
      significance: "high",
      reason: "A declared relationship was removed.",
    });
  }
}

function appendActionDeltas(
  previousActions: CompiledActionV1[],
  actions: CompiledActionV1[],
  add: (item: SurfaceDeltaItemV1) => void,
) {
  const previousById = new Map(previousActions.map((action) => [action.id, action]));
  const currentById = new Map(actions.map((action) => [action.id, action]));
  for (const action of actions) {
    const prior = previousById.get(action.id);
    if (!prior) {
      add({ id: `delta:action:added:${action.id}`, kind: "added", objectId: action.id, field: "actions", previousValue: null, currentValue: action.label, significance: "high", reason: "A consequential action became available." });
      continue;
    }
    const fields = ["label", "role", "consequenceSummary", "referentId", "controlSurfaceId", "capabilityRef", "requiresApproval"] as const;
    for (const field of fields) {
      if (primitiveEqual(prior[field], action[field])) continue;
      add({ id: `delta:action:${action.id}:${field}`, kind: "changed", objectId: action.id, field: `actions.${field}`, previousValue: prior[field], currentValue: action[field], significance: "high", reason: "The available action changed." });
    }
  }
  for (const action of previousActions) {
    if (currentById.has(action.id)) continue;
    add({ id: `delta:action:removed:${action.id}`, kind: "removed", objectId: action.id, field: "actions", previousValue: action.label, currentValue: null, significance: "high", reason: "A consequential action is no longer available." });
  }
}

function appendReasoningStateDeltas(
  previous: CompiledReasoningStateV1 | undefined,
  current: CompiledReasoningStateV1,
  add: (item: SurfaceDeltaItemV1) => void,
) {
  appendReasoningReferenceDeltas(
    previous?.assumptions ?? [],
    current.assumptions,
    "assumptions",
    "assumption",
    add,
  );
  appendReasoningReferenceDeltas(
    previous?.unresolvedQuestions ?? [],
    current.unresolvedQuestions,
    "unresolvedQuestions",
    "open question",
    add,
  );

  const previousCompleted = previous?.lastCompletedAction ?? null;
  const currentCompleted = current.lastCompletedAction;
  const previousIdentity = previousCompleted
    ? `${previousCompleted.id}|${previousCompleted.label}|${String(previousCompleted.completedAt)}`
    : null;
  const currentIdentity = currentCompleted
    ? `${currentCompleted.id}|${currentCompleted.label}|${String(currentCompleted.completedAt)}`
    : null;
  if (previousIdentity === currentIdentity) return;

  add({
    id: "delta:reasoning:last-completed-action",
    kind: previousCompleted === null
      ? "added"
      : currentCompleted === null
        ? "removed"
        : "changed",
    objectId: currentCompleted?.id ?? previousCompleted?.id ?? "last-completed-action",
    objectLabel: currentCompleted?.label ?? previousCompleted?.label,
    field: "reasoningState.lastCompletedAction",
    previousValue: previousCompleted?.id ?? null,
    currentValue: currentCompleted?.id ?? null,
    significance: "medium",
    reason: currentCompleted === null
      ? "The prior completion is no longer part of the active reasoning state."
      : "The latest completed operation changed.",
  });
}

function appendReasoningReferenceDeltas(
  previousItems: CompiledReasoningStateV1["assumptions"],
  currentItems: CompiledReasoningStateV1["assumptions"],
  field: "assumptions" | "unresolvedQuestions",
  itemLabel: "assumption" | "open question",
  add: (item: SurfaceDeltaItemV1) => void,
) {
  const previousById = new Map(previousItems.map((item) => [item.id, item]));
  const currentById = new Map(currentItems.map((item) => [item.id, item]));
  for (const item of currentItems) {
    const prior = previousById.get(item.id);
    if (!prior) {
      add({
        id: `delta:reasoning:${field}:added:${item.id}`,
        kind: "added",
        objectId: item.id,
        objectLabel: item.label,
        field: `reasoningState.${field}`,
        previousValue: null,
        currentValue: true,
        significance: "medium",
        reason: `An explicit ${itemLabel} was added.`,
      });
    } else if (prior.label !== item.label) {
      add({
        id: `delta:reasoning:${field}:changed:${item.id}`,
        kind: "changed",
        objectId: item.id,
        objectLabel: item.label,
        field: `reasoningState.${field}`,
        previousValue: prior.label,
        currentValue: item.label,
        significance: "medium",
        reason: `An explicit ${itemLabel} changed.`,
      });
    }
  }
  for (const item of previousItems) {
    if (currentById.has(item.id)) continue;
    add({
      id: `delta:reasoning:${field}:removed:${item.id}`,
      kind: "removed",
      objectId: item.id,
      objectLabel: item.label,
      field: `reasoningState.${field}`,
      previousValue: true,
      currentValue: null,
      significance: "medium",
      reason: `An explicit ${itemLabel} was removed.`,
    });
  }
}

function appendSupportDeltas(
  previousGroups: SupportGroupV1[],
  groups: SupportGroupV1[],
  add: (item: SurfaceDeltaItemV1) => void,
) {
  const previousById = new Map(previousGroups.map((group) => [group.id, group]));
  const currentById = new Map(groups.map((group) => [group.id, group]));
  for (const group of groups) {
    const prior = previousById.get(group.id);
    if (!prior) {
      add({ id: `delta:support:added:${group.id}`, kind: "added", objectId: group.id, field: "supportGroups", previousValue: null, currentValue: group.label, significance: "low", reason: "A support group entered the surface." });
      continue;
    }
    const priorItems = [...prior.itemIds].sort().join("|");
    const currentItems = [...group.itemIds].sort().join("|");
    if (priorItems !== currentItems || prior.zone !== group.zone || prior.disclosure !== group.disclosure || prior.collapsedByDefault !== group.collapsedByDefault || prior.label !== group.label) {
      add({ id: `delta:support:${group.id}`, kind: "changed", objectId: group.id, field: "supportGroups", previousValue: `${prior.label}|${prior.zone}|${prior.disclosure}|${String(prior.collapsedByDefault)}|${priorItems}`, currentValue: `${group.label}|${group.zone}|${group.disclosure}|${String(group.collapsedByDefault)}|${currentItems}`, significance: "medium", reason: "Supporting information changed." });
    }
  }
  for (const group of previousGroups) {
    if (currentById.has(group.id)) continue;
    add({ id: `delta:support:removed:${group.id}`, kind: "removed", objectId: group.id, field: "supportGroups", previousValue: group.label, currentValue: null, significance: "medium", reason: "A support group left the surface." });
  }
}

function appendSourceDeltas(
  previousBindings: SourceBindingV1[],
  bindings: SourceBindingV1[],
  add: (item: SurfaceDeltaItemV1) => void,
) {
  const previousById = new Map(previousBindings.map((binding) => [binding.id, binding]));
  const currentById = new Map(bindings.map((binding) => [binding.id, binding]));
  for (const binding of bindings) {
    const prior = previousById.get(binding.id);
    if (!prior) {
      add({ id: `delta:source:added:${binding.id}`, kind: "added", objectId: binding.id, field: "sourceBindings", previousValue: null, currentValue: binding.label, significance: "medium", reason: "A source binding entered the surface." });
      continue;
    }
    const priorSnapshot = sourceBindingDeltaSnapshot(prior);
    const currentSnapshot = sourceBindingDeltaSnapshot(binding);
    if (priorSnapshot !== currentSnapshot) {
      add({ id: `delta:source:${binding.id}`, kind: "changed", objectId: binding.id, field: "sourceBindings", previousValue: priorSnapshot, currentValue: currentSnapshot, significance: "medium", reason: "Source identity, availability, provenance, disclosure, or scope changed." });
    }
  }
  for (const binding of previousBindings) {
    if (currentById.has(binding.id)) continue;
    add({ id: `delta:source:removed:${binding.id}`, kind: "removed", objectId: binding.id, field: "sourceBindings", previousValue: binding.label, currentValue: null, significance: "high", reason: "A source binding left the surface." });
  }
}

function sourceBindingDeltaSnapshot(binding: SourceBindingV1): string {
  return JSON.stringify({
    label: binding.label,
    kind: binding.kind,
    status: binding.status,
    provenanceSummary: binding.provenanceSummary,
    disclosure: binding.disclosure,
    updatedAt: binding.updatedAt,
    objectIds: [...binding.objectIds].sort(),
  });
}

const transitionOperations: TransitionSemanticOperation[] = [
  "preserve_focus",
  "compress_obsolete_support",
  "introduce_structure",
  "move_preserved_objects",
  "highlight_delta",
];

function compileTransition(
  grammar: CognitiveGrammar,
  previous: CompiledSurfacePlanV1 | null,
  delta: SurfaceDeltaV1,
  reducedMotion: boolean,
  focalObjectId: string | null,
): TransitionPlanV1 {
  const hasExecutableChange = previous !== null && delta.changed;
  const changedObjectIds = [...new Set(delta.changedObjectIds)].sort();
  const removedSupportIds = uniqueTransitionTargets(delta.items.flatMap((item) => (
    item.kind === "removed"
    && (item.field === "supportGroups" || item.field === "sourceBindings")
      ? [item.objectId]
      : []
  )));
  const structuralItems = delta.items.filter(isStructuralTransitionDelta);
  const structuralTargetIds = uniqueTransitionTargets(
    structuralItems.map((item) => item.objectId),
  );
  const movedPreservedObjectIds = uniqueTransitionTargets(
    delta.items.flatMap((item) => (
      item.kind === "changed" && item.field === "stableAnchor.zone"
        ? [item.objectId]
        : []
    )),
  );
  const semanticStages = hasExecutableChange
    ? [
        ...(focalObjectId !== null && previous?.focalObjectId === focalObjectId
          ? [transitionStage(
              "preserve_focus",
              "Preserve focus on the current object.",
              "none",
              [focalObjectId],
            )]
          : []),
        ...(removedSupportIds.length > 0
          ? [transitionStage(
              "compress_obsolete_support",
              "Compress support that left the active surface.",
              reducedMotion ? "none" : "opacity",
              removedSupportIds,
            )]
          : []),
        ...(structuralTargetIds.length > 0
          ? [transitionStage(
              "introduce_structure",
              "Introduce the changed surface structure.",
              reducedMotion ? "none" : "opacity",
              structuralTargetIds,
            )]
          : []),
        ...(movedPreservedObjectIds.length > 0
          ? [transitionStage(
              "move_preserved_objects",
              "Move preserved objects into their updated roles.",
              reducedMotion ? "none" : "layout_projection",
              movedPreservedObjectIds,
            )]
          : []),
        ...(changedObjectIds.length > 0
          ? [transitionStage(
              "highlight_delta",
              "Highlight the resulting semantic delta.",
              "emphasis",
              changedObjectIds,
            )]
          : []),
      ]
    : [];
  const stages = applyTransitionTiming(semanticStages, reducedMotion);
  const totalDurationMs = stages.length === 0
    ? 0
    : stages[stages.length - 1]!.startOffsetMs + stages[stages.length - 1]!.durationMs;
  return {
    version: SURFACE_COMPILER_VERSION,
    reason:
      previous === null
        ? "Initial cognitive surface"
        : previous.cognitiveGrammar === grammar
          ? "Incremental update within the current cognitive operation"
          : "Dominant cognitive operation changed",
    explanation:
      previous !== null && previous.cognitiveGrammar !== grammar
        ? `You are now ${grammarLabels[grammar].toLowerCase()}.`
        : delta.summary,
    reducedMotion,
    stages,
    totalDurationMs,
  };
}

type UntimedTransitionStage = Omit<TransitionStageV1, "startOffsetMs" | "durationMs">;

function transitionStage(
  semanticOperation: TransitionSemanticOperation,
  description: string,
  visualTreatment: TransitionPlanV1["stages"][number]["visualTreatment"],
  targetObjectIds: string[],
): UntimedTransitionStage {
  const sequence = transitionOperations.indexOf(semanticOperation) + 1;
  return {
    id: `transition:${sequence}:${semanticOperation}`,
    semanticOperation,
    description,
    visualTreatment,
    targetObjectIds: uniqueTransitionTargets(targetObjectIds),
  };
}

function applyTransitionTiming(
  stages: UntimedTransitionStage[],
  reducedMotion: boolean,
): TransitionStageV1[] {
  const durations = reducedMotion
    ? REDUCED_MOTION_TRANSITION_STAGE_DURATION_MS
    : TRANSITION_STAGE_DURATION_MS;
  let startOffsetMs = 0;
  return stages.map((stage) => {
    const durationMs = durations[stage.semanticOperation];
    const timedStage = {
      ...stage,
      startOffsetMs,
      durationMs,
    };
    startOffsetMs += durationMs;
    return timedStage;
  });
}

function uniqueTransitionTargets(values: string[]) {
  return [...new Set(values.filter((value) => value.trim().length > 0))].sort();
}

function isStructuralTransitionDelta(item: SurfaceDeltaItemV1) {
  return item.field === "cognitiveGrammar"
    || item.field === "representation.kind"
    || item.field === "stableAnchor.zone"
    || item.field === "supportGroups"
    || item.field === "actions"
    || item.field === "relations"
    || item.field === "relations.sourceId"
    || item.field === "relations.targetId"
    || (
      (item.field === "comparison.criterion" || item.field === "comparison.alternative")
      && (item.kind === "added" || item.kind === "removed")
    );
}

export function compileCognitiveSurface(input: SurfaceCompilerInputV1): CompiledSurfacePlanV1 {
  const inputValidation = validateSurfaceCompilerInput(input);
  if (!inputValidation.valid) {
    throw new Error(`Invalid cognitive surface input: ${inputValidation.errors.join(" ")}`);
  }

  const cognitiveGrammar = deriveCognitiveGrammar(input);
  const representation = selectRepresentation(input, cognitiveGrammar);
  const complexity = computeSurfaceComplexityIndex(input);
  const relations = input.relations.map((relation) => ({ ...relation }));
  const focusedRelation = resolveFocusedRelation(
    relations,
    input.selectedObjectIds,
    input.focalObjectId,
    complexity.adaptations.includes("focus_one_relationship"),
  );
  const density = selectDensity(input, complexity);
  const supportGroups = compileSupportGroups(input);
  const actions = compileActions(input, cognitiveGrammar);
  const reasoningState = compileReasoningState(input.reasoningState, actions[0]);
  const stableAnchors = compileStableAnchors(input);
  const comparison = compileComparison(input);
  const primaryAction = actions[0];
  const approvalRequired =
    primaryAction.requiresApproval ||
    (cognitiveGrammar === "commit" &&
      (input.risk.level === "high" || input.risk.level === "critical"));
  const delta = createDelta(
    input.previousPlan,
    input.goal.label,
    input.workflow,
    cognitiveGrammar,
    input.focalObjectId,
    input.selectedObjectIds,
    input.entities,
    relations,
    focusedRelation,
    representation.kind,
    density,
    stableAnchors,
    supportGroups,
    reasoningState,
    actions,
    input.sourceBindings,
    comparison,
    approvalRequired,
    approvalRequired ? primaryAction.id : null,
  );

  const plan: CompiledSurfacePlanV1 = {
    version: SURFACE_COMPILER_VERSION,
    planId: `surface-plan:${input.sessionId}:${input.revision}`,
    sessionId: input.sessionId,
    revision: input.revision,
    goal: { ...input.goal },
    workflow: { ...input.workflow },
    cognitiveGrammar,
    activeOperationLabel: grammarLabels[cognitiveGrammar],
    focalObjectId: input.focalObjectId,
    selectedObjectIds: [...input.selectedObjectIds],
    entities: input.entities.map((entity) => ({
      ...entity,
      values: { ...entity.values },
    })),
    relations,
    focusedRelation,
    supportGroups,
    reasoningState,
    representation,
    density,
    actions,
    sourceBindings: input.sourceBindings.map((source) => ({
      ...source,
      objectIds: [...source.objectIds],
    })),
    stableAnchors,
    comparison,
    complexity,
    delta,
    transition: compileTransition(
      cognitiveGrammar,
      input.previousPlan,
      delta,
      input.reducedMotion,
      input.focalObjectId,
    ),
    approval: {
      required: approvalRequired,
      reason: approvalRequired
        ? primaryAction.consequenceSummary || "The primary action requires policy approval."
        : null,
      actionId: approvalRequired ? primaryAction.id : null,
      planRevision: input.revision,
    },
    rollback: {
      available: false,
      label: null,
      checkpointId: null,
      scope: null,
    },
    policy: {
      oneGoal: true,
      oneActiveOperation: true,
      supportGroupDefault: { minimum: 2, maximum: 4, hardLimit: false },
      primaryActionDefault: 1,
      secondaryActionMaximum: 2,
    },
    authority: {
      presentation: "seemless",
      domainState: "existing_domain_owners",
      execution: "typed_capability_policy",
    },
  };

  const planValidation = validateCompiledSurfacePlan(plan);
  if (!planValidation.valid) {
    throw new Error(`Compiler produced an invalid plan: ${planValidation.errors.join(" ")}`);
  }
  return plan;
}
