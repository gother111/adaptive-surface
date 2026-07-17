import {
  COGNITIVE_GRAMMARS,
  DENSITY_MODES,
  DISCLOSURE_TIERS,
  LIFECYCLE_OPERATIONS,
  PRECISION_REQUIREMENTS,
  REASONING_STATE_MAX_CONSEQUENCE_LENGTH,
  REASONING_STATE_MAX_ITEMS_PER_GROUP,
  REASONING_STATE_MAX_LABEL_LENGTH,
  REDUCED_MOTION_TRANSITION_STAGE_DURATION_MS,
  REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS,
  REPRESENTATION_KINDS,
  REPRESENTATION_NEEDS,
  SURFACE_COMPILER_VERSION,
  SURFACE_ZONES,
  TRANSITION_STAGE_DURATION_MS,
  TRANSITION_STAGE_MAX_DURATION_MS,
  TRANSITION_TIMELINE_MAX_DURATION_MS,
  WORKFLOW_OBJECT_TYPES,
  type CompiledSurfacePlanV1,
  type CompilerRelationV1,
  type ContractValidationResult,
  type JsonValue,
  type SurfaceDeltaItemV1,
  type SurfaceCompilerInputV1,
} from "./contracts";
import {
  DEFAULT_PRIMARY_ACTION_CONSEQUENCE,
  boundedReasoningText,
} from "./reasoning-state";
import { relationsEqual, resolveFocusedRelation } from "./relationship-focus";

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const hasDuplicates = (values: string[]) => new Set(values).size !== values.length;

const enumContains = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === "string" && values.includes(value as T);

const transitionSemanticOperations = [
  "preserve_focus",
  "compress_obsolete_support",
  "introduce_structure",
  "move_preserved_objects",
  "highlight_delta",
] as const;

const transitionVisualTreatments = [
  "none",
  "opacity",
  "emphasis",
  "layout_projection",
] as const;

type TransitionSemanticOperation = (typeof transitionSemanticOperations)[number];

const uniqueSortedStrings = (values: string[]) => [...new Set(values)].sort();

const hasSameStringMembers = (left: string[], right: string[]) => {
  const normalizedLeft = uniqueSortedStrings(left);
  const normalizedRight = uniqueSortedStrings(right);
  return normalizedLeft.length === normalizedRight.length
    && normalizedLeft.every((value, index) => value === normalizedRight[index]);
};

const isStructuralTransitionDelta = (item: SurfaceDeltaItemV1) => (
  item.field === "cognitiveGrammar"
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
  )
);

export function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return true;
  }

  if (typeof value === "number") {
    return Number.isFinite(value);
  }

  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }

  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).every(
      ([key, item]) => isNonEmptyString(key) && isJsonValue(item),
    );
  }

  return false;
}

function validateReasoningState(
  value: unknown,
  path: "reasoningState" | "Compiled reasoningState",
  errors: string[],
  primaryActionId?: string | null,
  primaryActionConsequence?: string | null,
) {
  if (!isPlainRecord(value)) {
    errors.push(`${path} must be an object.`);
    return;
  }

  const compiled = primaryActionId !== undefined;
  const allowedKeys = new Set([
    "assumptions",
    "unresolvedQuestions",
    "lastCompletedAction",
    ...(compiled ? ["primaryActionConsequence"] : []),
  ]);
  const unknownKeys = Object.keys(value).filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length > 0) {
    errors.push(`${path} contains unsupported fields: ${unknownKeys.join(", ")}.`);
  }

  validateReasoningReferences(value.assumptions, `${path}.assumptions`, errors);
  validateReasoningReferences(
    value.unresolvedQuestions,
    `${path}.unresolvedQuestions`,
    errors,
  );
  validateCompletedActionReference(value.lastCompletedAction, path, errors);

  if (!compiled) return;
  if (!isPlainRecord(value.primaryActionConsequence)) {
    errors.push(`${path}.primaryActionConsequence must be an object.`);
    return;
  }
  const consequence = value.primaryActionConsequence;
  const consequenceKeys = Object.keys(consequence);
  if (
    consequenceKeys.length !== 2
    || !consequenceKeys.includes("actionId")
    || !consequenceKeys.includes("summary")
  ) {
    errors.push(`${path}.primaryActionConsequence has unsupported fields.`);
  }
  if (!isNonEmptyString(consequence.actionId) || consequence.actionId !== primaryActionId) {
    errors.push(`${path}.primaryActionConsequence must bind the current primary action.`);
  }
  if (!isBoundedReasoningLabel(consequence.summary, REASONING_STATE_MAX_CONSEQUENCE_LENGTH)) {
    errors.push(`${path}.primaryActionConsequence summary is invalid or exceeds its bound.`);
  } else {
    const expectedSummary = boundedReasoningText(
      primaryActionConsequence,
      REASONING_STATE_MAX_CONSEQUENCE_LENGTH,
    ) ?? DEFAULT_PRIMARY_ACTION_CONSEQUENCE;
    if (consequence.summary !== expectedSummary) {
      errors.push(`${path}.primaryActionConsequence must match the primary action.`);
    }
  }
}

function validateReasoningReferences(
  value: unknown,
  path: string,
  errors: string[],
) {
  if (!Array.isArray(value)) {
    errors.push(`${path} must be an array.`);
    return;
  }
  if (value.length > REASONING_STATE_MAX_ITEMS_PER_GROUP) {
    errors.push(`${path} may contain at most ${REASONING_STATE_MAX_ITEMS_PER_GROUP} items.`);
  }
  const ids: string[] = [];
  for (const [index, item] of value.entries()) {
    if (!isPlainRecord(item)) {
      errors.push(`${path}[${index}] must be an object.`);
      continue;
    }
    const keys = Object.keys(item);
    if (keys.length !== 2 || !keys.includes("id") || !keys.includes("label")) {
      errors.push(`${path}[${index}] has unsupported fields.`);
    }
    if (!isNonEmptyString(item.id)) {
      errors.push(`${path}[${index}].id is required.`);
    } else {
      ids.push(item.id);
    }
    if (!isBoundedReasoningLabel(item.label, REASONING_STATE_MAX_LABEL_LENGTH)) {
      errors.push(`${path}[${index}].label is invalid or exceeds its bound.`);
    }
  }
  if (hasDuplicates(ids)) errors.push(`${path} ids must be unique.`);
}

function validateCompletedActionReference(
  value: unknown,
  path: string,
  errors: string[],
) {
  if (value === null) return;
  if (!isPlainRecord(value)) {
    errors.push(`${path}.lastCompletedAction must be null or an object.`);
    return;
  }
  const keys = Object.keys(value);
  if (
    keys.length !== 3
    || !keys.includes("id")
    || !keys.includes("label")
    || !keys.includes("completedAt")
  ) {
    errors.push(`${path}.lastCompletedAction has unsupported fields.`);
  }
  if (!isNonEmptyString(value.id)) {
    errors.push(`${path}.lastCompletedAction.id is required.`);
  }
  if (!isBoundedReasoningLabel(value.label, REASONING_STATE_MAX_LABEL_LENGTH)) {
    errors.push(`${path}.lastCompletedAction.label is invalid or exceeds its bound.`);
  }
  if (
    value.completedAt !== null
    && (!isFiniteNumber(value.completedAt) || value.completedAt < 0)
  ) {
    errors.push(`${path}.lastCompletedAction.completedAt must be null or non-negative.`);
  }
}

function isBoundedReasoningLabel(value: unknown, maximumLength: number) {
  return isNonEmptyString(value) && Array.from(value).length <= maximumLength;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateSurfaceCompilerInput(
  input: SurfaceCompilerInputV1,
): ContractValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (input.version !== SURFACE_COMPILER_VERSION) {
    errors.push(`Unsupported compiler input version: ${String(input.version)}.`);
  }
  if (!isNonEmptyString(input.requestId)) errors.push("requestId is required.");
  if (!isNonEmptyString(input.sessionId)) errors.push("sessionId is required.");
  if (!Number.isInteger(input.revision) || input.revision < 0) {
    errors.push("revision must be a non-negative integer.");
  }
  if (!isNonEmptyString(input.goal.id) || !isNonEmptyString(input.goal.label)) {
    errors.push("goal.id and goal.label are required.");
  }
  if (!enumContains(WORKFLOW_OBJECT_TYPES, input.workflow.objectType)) {
    errors.push("workflow.objectType is invalid.");
  }
  if (!enumContains(LIFECYCLE_OPERATIONS, input.workflow.lifecycleOperation)) {
    errors.push("workflow.lifecycleOperation is invalid.");
  }
  if (
    input.requestedGrammar !== null &&
    !enumContains(COGNITIVE_GRAMMARS, input.requestedGrammar)
  ) {
    errors.push("requestedGrammar is invalid.");
  }
  if (
    input.representationNeed !== null &&
    !enumContains(REPRESENTATION_NEEDS, input.representationNeed)
  ) {
    errors.push("representationNeed is invalid.");
  }
  if (!enumContains(PRECISION_REQUIREMENTS, input.precisionRequirement)) {
    errors.push("precisionRequirement is invalid.");
  }
  if (
    input.densityPreference !== null &&
    !enumContains(DENSITY_MODES, input.densityPreference)
  ) {
    errors.push("densityPreference is invalid.");
  }
  if (input.previousPlan !== null) {
    if (input.previousPlan.sessionId !== input.sessionId) {
      errors.push("previousPlan must belong to the same compiler session.");
    }
    if (input.previousPlan.revision >= input.revision) {
      errors.push("previousPlan revision must precede the new input revision.");
    }
  }

  const entityIds = input.entities.map((entity) => entity.id);
  if (entityIds.some((id) => !isNonEmptyString(id)) || hasDuplicates(entityIds)) {
    errors.push("Entity ids must be non-empty and unique.");
  }
  for (const entity of input.entities) {
    if (!isNonEmptyString(entity.label) || !isNonEmptyString(entity.kind)) {
      errors.push(`Entity ${entity.id || "<unknown>"} requires a label and kind.`);
    }
    if (!isJsonValue(entity.values)) {
      errors.push(`Entity ${entity.id || "<unknown>"} values are not JSON-safe.`);
    }
    if (entity.groupId !== null && !isNonEmptyString(entity.groupId)) {
      errors.push(`Entity ${entity.id || "<unknown>"} has an invalid semantic group id.`);
    }
    if (!enumContains(SURFACE_ZONES, entity.zone)) {
      errors.push(`Entity ${entity.id || "<unknown>"} has an invalid semantic zone.`);
    }
  }

  const relationObjectIds = new Set([
    ...entityIds,
    ...(input.comparison?.criteria.map((criterion) => criterion.id) ?? []),
    ...(input.comparison?.alternatives.map((alternative) => alternative.id) ?? []),
  ]);
  const relationIds = input.relations.map((relation) => relation.id);
  if (relationIds.some((id) => !isNonEmptyString(id)) || hasDuplicates(relationIds)) {
    errors.push("Relation ids must be non-empty and unique.");
  }
  for (const relation of input.relations) {
    if (!relationObjectIds.has(relation.sourceId) || !relationObjectIds.has(relation.targetId)) {
      errors.push(`Relation ${relation.id} references an unknown semantic object.`);
    }
    if (
      !isNonEmptyString(relation.kind)
      || !isNonEmptyString(relation.label)
      || typeof relation.hidden !== "boolean"
    ) {
      errors.push(`Relation ${relation.id || "<unknown>"} is invalid.`);
    }
  }
  if (
    hasDuplicates(input.selectedObjectIds)
    || input.selectedObjectIds.some((id) => !relationObjectIds.has(id))
  ) {
    errors.push("selectedObjectIds must contain unique known semantic objects.");
  }

  const supportIds = input.supportCandidates.map((group) => group.id);
  if (supportIds.some((id) => !isNonEmptyString(id)) || hasDuplicates(supportIds)) {
    errors.push("Support candidate ids must be non-empty and unique.");
  }
  for (const group of input.supportCandidates) {
    if (!enumContains(DISCLOSURE_TIERS, group.disclosure)) {
      errors.push(`Support candidate ${group.id} has an invalid disclosure tier.`);
    }
    if (!isFiniteNumber(group.priority)) {
      errors.push(`Support candidate ${group.id} priority must be finite.`);
    }
  }

  if (input.reasoningState !== undefined) {
    validateReasoningState(input.reasoningState, "reasoningState", errors);
  }

  const actionIds = input.actionCandidates.map((action) => action.id);
  if (actionIds.some((id) => !isNonEmptyString(id)) || hasDuplicates(actionIds)) {
    errors.push("Action candidate ids must be non-empty and unique.");
  }
  for (const action of input.actionCandidates) {
    if (
      !isNonEmptyString(action.label)
      || !isNonEmptyString(action.consequenceSummary)
      || !isFiniteNumber(action.priority)
    ) {
      errors.push(`Action candidate ${action.id} requires a label, consequence, and finite priority.`);
    }
    if (action.referentId !== null && !relationObjectIds.has(action.referentId)) {
      errors.push(`Action candidate ${action.id} has an unknown semantic referent.`);
    }
    if (action.controlSurfaceId !== null && !entityIds.includes(action.controlSurfaceId)) {
      errors.push(`Action candidate ${action.id} has an unknown control surface.`);
    }
  }

  const sourceIds = input.sourceBindings.map((source) => source.id);
  if (sourceIds.some((id) => !isNonEmptyString(id)) || hasDuplicates(sourceIds)) {
    errors.push("Source binding ids must be non-empty and unique.");
  }
  for (const source of input.sourceBindings) {
    if (source.objectIds.some((id) => !relationObjectIds.has(id))) {
      errors.push(`Source binding ${source.id} references an unknown semantic object.`);
    }
  }

  const unitSignals: Array<[string, number]> = [
    ["crossPanelTravel", input.complexitySignals.crossPanelTravel],
    ["ambiguity", input.complexitySignals.ambiguity],
    ["layoutChangeMagnitude", input.complexitySignals.layoutChangeMagnitude],
  ];
  for (const [name, value] of unitSignals) {
    if (!isFiniteNumber(value) || value < 0 || value > 1) {
      errors.push(`complexitySignals.${name} must be between 0 and 1.`);
    }
  }

  if (input.comparison !== null) {
    const criterionIds = input.comparison.criteria.map((criterion) => criterion.id);
    const alternativeIds = input.comparison.alternatives.map((alternative) => alternative.id);
    if (hasDuplicates(criterionIds) || criterionIds.some((id) => !isNonEmptyString(id))) {
      errors.push("Comparison criterion ids must be non-empty and unique.");
    }
    if (hasDuplicates(alternativeIds) || alternativeIds.some((id) => !isNonEmptyString(id))) {
      errors.push("Comparison alternative ids must be non-empty and unique.");
    }
    for (const criterion of input.comparison.criteria) {
      if (!isFiniteNumber(criterion.weight) || criterion.weight < 0) {
        errors.push(`Criterion ${criterion.id} weight must be a finite non-negative number.`);
      }
    }
    for (const alternative of input.comparison.alternatives) {
      const unknownKeys = Object.keys(alternative.values).filter(
        (key) => !criterionIds.includes(key),
      );
      if (unknownKeys.length > 0) {
        errors.push(
          `Alternative ${alternative.id} references unknown criteria: ${unknownKeys.join(", ")}.`,
        );
      }
      if (!isJsonValue(alternative.values)) {
        errors.push(`Alternative ${alternative.id} values are not JSON-safe.`);
      }
    }
  }

  if (
    input.supportGrouping === "preserve_semantic_groups" &&
    input.supportCandidates.length > 4
  ) {
    warnings.push(
      "More than four support groups are preserved by request; the 2-4 range is a default policy, not a hard cap.",
    );
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function validateCompiledSurfacePlan(
  plan: CompiledSurfacePlanV1,
): ContractValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (plan.version !== SURFACE_COMPILER_VERSION) errors.push("Unsupported plan version.");
  if (!isNonEmptyString(plan.planId) || !isNonEmptyString(plan.sessionId)) {
    errors.push("planId and sessionId are required.");
  }
  if (!enumContains(COGNITIVE_GRAMMARS, plan.cognitiveGrammar)) {
    errors.push("cognitiveGrammar is invalid.");
  }
  if (!enumContains(REPRESENTATION_KINDS, plan.representation.kind)) {
    errors.push("representation.kind is invalid.");
  }
  if (!enumContains(DENSITY_MODES, plan.density)) errors.push("density is invalid.");
  if (!Array.isArray(plan.entities)) {
    errors.push("Compiled plan entities must be an array.");
  } else {
    const entityIds = plan.entities.map((entity) => entity.id);
    if (entityIds.some((id) => !isNonEmptyString(id)) || hasDuplicates(entityIds)) {
      errors.push("Compiled plan entity ids must be non-empty and unique.");
    }
    for (const entity of plan.entities) {
      if (!isNonEmptyString(entity.label) || !isNonEmptyString(entity.kind) || !isJsonValue(entity.values)) {
        errors.push(`Compiled entity ${entity.id || "<unknown>"} is invalid.`);
      }
      if (entity.groupId !== null && !isNonEmptyString(entity.groupId)) {
        errors.push(`Compiled entity ${entity.id || "<unknown>"} has an invalid semantic group id.`);
      }
      if (!enumContains(SURFACE_ZONES, entity.zone)) {
        errors.push(`Compiled entity ${entity.id || "<unknown>"} has an invalid semantic zone.`);
      }
    }
  }
  const compiledRelationObjectIds = new Set([
    ...(Array.isArray(plan.entities) ? plan.entities.map((entity) => entity.id) : []),
    ...(plan.comparison?.criteria.map((criterion) => criterion.id) ?? []),
    ...(plan.comparison?.alternatives.map((alternative) => alternative.id) ?? []),
  ]);
  if (
    hasDuplicates(plan.selectedObjectIds)
    || plan.selectedObjectIds.some((id) => !compiledRelationObjectIds.has(id))
  ) {
    errors.push("Compiled selectedObjectIds must contain unique known semantic objects.");
  }
  if (!Array.isArray(plan.relations)) {
    errors.push("Compiled plan relations must be an array.");
  } else {
    const relationIds = plan.relations.map((relation) => relation.id);
    if (relationIds.some((id) => !isNonEmptyString(id)) || hasDuplicates(relationIds)) {
      errors.push("Compiled relation ids must be non-empty and unique.");
    }
    for (const relation of plan.relations) {
      if (
        !isCompilerRelation(relation)
        || !compiledRelationObjectIds.has(relation.sourceId)
        || !compiledRelationObjectIds.has(relation.targetId)
      ) {
        errors.push(`Compiled relation ${relation.id || "<unknown>"} is invalid.`);
      }
    }
  }
  if (!Object.hasOwn(plan, "focusedRelation")) {
    errors.push("Compiled plan must declare focusedRelation.");
  } else if (plan.focusedRelation !== null && !isCompilerRelation(plan.focusedRelation)) {
    errors.push("Compiled focusedRelation is invalid.");
  } else if (Array.isArray(plan.relations)) {
    const expectedFocusedRelation = resolveFocusedRelation(
      plan.relations,
      plan.selectedObjectIds,
      plan.focalObjectId,
      plan.complexity.adaptations.includes("focus_one_relationship"),
    );
    if (!relationsEqual(expectedFocusedRelation, plan.focusedRelation)) {
      errors.push("Compiled focusedRelation must match the unambiguous semantic selection.");
    }
  }
  if (!isFiniteNumber(plan.complexity.score) || plan.complexity.score < 0 || plan.complexity.score > 100) {
    errors.push("complexity.score must be between 0 and 100.");
  }
  const derivedChangedObjectIds = uniqueSortedStrings(
    plan.delta.items.map((item) => item.objectId),
  );
  if (plan.delta.version !== SURFACE_COMPILER_VERSION) {
    errors.push("Unsupported delta version.");
  }
  if (plan.delta.changed !== (plan.delta.items.length > 0)) {
    errors.push("delta.changed must match the presence of semantic delta items.");
  }
  if (plan.delta.items.some((item) => (
    Object.hasOwn(item, "objectLabel") && !isNonEmptyString(item.objectLabel)
  ))) {
    errors.push("delta.objectLabel must be a non-empty semantic label when provided.");
  }
  if (
    hasDuplicates(plan.delta.changedObjectIds)
    || !hasSameStringMembers(plan.delta.changedObjectIds, derivedChangedObjectIds)
  ) {
    errors.push("delta.changedObjectIds must exactly match the semantic delta items.");
  }
  if (plan.transition.version !== SURFACE_COMPILER_VERSION) {
    errors.push("Unsupported transition version.");
  }
  if (!isNonEmptyString(plan.transition.reason) || !isNonEmptyString(plan.transition.explanation)) {
    errors.push("transition requires a reason and explanation.");
  }
  if (typeof plan.transition.reducedMotion !== "boolean") {
    errors.push("transition.reducedMotion must be boolean.");
  }
  if (
    !Number.isSafeInteger(plan.transition.totalDurationMs)
    || plan.transition.totalDurationMs < 0
  ) {
    errors.push("transition.totalDurationMs must be a non-negative safe integer.");
  }
  const transitionDurationCap = plan.transition.reducedMotion
    ? REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS
    : TRANSITION_TIMELINE_MAX_DURATION_MS;
  if (plan.transition.totalDurationMs > transitionDurationCap) {
    errors.push("Transition timeline exceeds its motion-mode duration cap.");
  }
  if (plan.transition.stages.length === 0 && plan.transition.totalDurationMs !== 0) {
    errors.push("A transition without stages must have zero total duration.");
  }
  if (hasDuplicates(plan.transition.stages.map((stage) => stage.id))) {
    errors.push("Transition stage ids must be unique.");
  }
  if (!plan.delta.changed && plan.transition.stages.length > 0) {
    errors.push("A plan without semantic changes must not expose transition stages.");
  }
  if (
    plan.delta.changed
    && !plan.transition.stages.some((stage) => stage.semanticOperation === "highlight_delta")
  ) {
    errors.push("A changed plan must expose a delta-highlight stage.");
  }
  if (hasDuplicates(plan.transition.stages.map((stage) => stage.semanticOperation))) {
    errors.push("Transition semantic operations must be unique.");
  }
  const allowedTransitionTargetIds = new Set([
    ...plan.delta.changedObjectIds,
    ...plan.stableAnchors.map((anchor) => anchor.objectId),
    ...(plan.focalObjectId === null ? [] : [plan.focalObjectId]),
  ]);
  const expectedTransitionTargetIds = {
    preserve_focus: plan.focalObjectId === null ? [] : [plan.focalObjectId],
    compress_obsolete_support: uniqueSortedStrings(plan.delta.items.flatMap((item) => (
      item.kind === "removed"
      && (item.field === "supportGroups" || item.field === "sourceBindings")
        ? [item.objectId]
        : []
    ))),
    introduce_structure: uniqueSortedStrings(
      plan.delta.items.filter(isStructuralTransitionDelta).map((item) => item.objectId),
    ),
    move_preserved_objects: uniqueSortedStrings(plan.delta.items.flatMap((item) => (
      item.kind === "changed" && item.field === "stableAnchor.zone"
        ? [item.objectId]
        : []
    ))),
    highlight_delta: derivedChangedObjectIds,
  } satisfies Record<TransitionSemanticOperation, string[]>;
  for (const operation of [
    "compress_obsolete_support",
    "introduce_structure",
    "move_preserved_objects",
    "highlight_delta",
  ] as const) {
    const required = expectedTransitionTargetIds[operation].length > 0;
    const present = plan.transition.stages.some((stage) => stage.semanticOperation === operation);
    if (required && !present) {
      errors.push(`Transition requires a ${operation} stage for its semantic delta.`);
    }
  }
  let previousTransitionSequence = -1;
  let expectedStageStartOffsetMs = 0;
  for (const [index, stage] of plan.transition.stages.entries()) {
    if (!isNonEmptyString(stage.id) || !isNonEmptyString(stage.description)) {
      errors.push(`Transition stage ${index + 1} requires an id and description.`);
    }
    if (!enumContains(transitionSemanticOperations, stage.semanticOperation)) {
      errors.push(`Transition stage ${stage.id} has an invalid semantic operation.`);
    } else if (
      transitionSemanticOperations.indexOf(stage.semanticOperation)
      <= previousTransitionSequence
    ) {
      errors.push(`Transition stage ${stage.id} is outside the canonical sequence.`);
    } else {
      previousTransitionSequence = transitionSemanticOperations.indexOf(stage.semanticOperation);
    }
    if (!enumContains(transitionVisualTreatments, stage.visualTreatment)) {
      errors.push(`Transition stage ${stage.id} has an invalid visual treatment.`);
    }
    if (!Number.isSafeInteger(stage.startOffsetMs) || stage.startOffsetMs < 0) {
      errors.push(`Transition stage ${stage.id} requires a non-negative safe start offset.`);
    } else if (stage.startOffsetMs !== expectedStageStartOffsetMs) {
      errors.push(`Transition stage ${stage.id} is outside the canonical non-overlapping timeline.`);
    }
    if (
      !Number.isSafeInteger(stage.durationMs)
      || stage.durationMs <= 0
      || stage.durationMs > TRANSITION_STAGE_MAX_DURATION_MS
    ) {
      errors.push(`Transition stage ${stage.id} exceeds the bounded duration contract.`);
    }
    if (
      enumContains(transitionSemanticOperations, stage.semanticOperation)
      && Number.isSafeInteger(stage.durationMs)
    ) {
      const expectedDurationMs = plan.transition.reducedMotion
        ? REDUCED_MOTION_TRANSITION_STAGE_DURATION_MS[stage.semanticOperation]
        : TRANSITION_STAGE_DURATION_MS[stage.semanticOperation];
      if (stage.durationMs !== expectedDurationMs) {
        errors.push(`Transition stage ${stage.id} does not use its canonical duration.`);
      }
    }
    if (Number.isSafeInteger(stage.durationMs) && stage.durationMs > 0) {
      expectedStageStartOffsetMs += stage.durationMs;
    }
    const hasValidTargetIds = (
      !Array.isArray(stage.targetObjectIds)
      || stage.targetObjectIds.length === 0
      || stage.targetObjectIds.some((targetId) => !isNonEmptyString(targetId))
      || hasDuplicates(stage.targetObjectIds)
    ) === false;
    if (!hasValidTargetIds) {
      errors.push(`Transition stage ${stage.id} requires unique target object ids.`);
    } else if (stage.targetObjectIds.some((targetId) => !allowedTransitionTargetIds.has(targetId))) {
      errors.push(`Transition stage ${stage.id} targets an unknown object.`);
    }
    if (
      hasValidTargetIds
      && enumContains(transitionSemanticOperations, stage.semanticOperation)
      && !hasSameStringMembers(
        stage.targetObjectIds,
        expectedTransitionTargetIds[stage.semanticOperation],
      )
    ) {
      errors.push(`Transition stage ${stage.id} targets the wrong semantic objects.`);
    }
    if (
      stage.visualTreatment === "layout_projection"
      && stage.semanticOperation !== "move_preserved_objects"
    ) {
      errors.push("Layout projection is reserved for preserved-object movement.");
    }
    if (plan.transition.reducedMotion && stage.visualTreatment === "layout_projection") {
      errors.push("Reduced-motion transitions must not request layout projection.");
    }
    if (
      plan.transition.reducedMotion
      && stage.semanticOperation !== "highlight_delta"
      && stage.visualTreatment !== "none"
    ) {
      errors.push("Reduced-motion structural stages must use static treatment.");
    }
    if (
      stage.semanticOperation === "highlight_delta"
      && stage.visualTreatment !== "emphasis"
    ) {
      errors.push("The delta-highlight stage must use emphasis treatment.");
    }
  }
  if (
    plan.transition.stages.length > 0
    && plan.transition.totalDurationMs !== expectedStageStartOffsetMs
  ) {
    errors.push("transition.totalDurationMs must equal the end of the final stage.");
  }

  const primaryActions = plan.actions.filter((action) => action.role === "primary");
  const secondaryActions = plan.actions.filter((action) => action.role === "secondary");
  if (primaryActions.length !== 1) errors.push("A compiled plan must expose one primary action.");
  if (secondaryActions.length > 2) errors.push("A compiled plan may expose at most two secondary actions.");
  if (hasDuplicates(plan.actions.map((action) => action.id))) {
    errors.push("Compiled action ids must be unique.");
  }
  for (const action of plan.actions) {
    if (!isNonEmptyString(action.label) || !isNonEmptyString(action.consequenceSummary)) {
      errors.push(`Compiled action ${action.id} requires a label and consequence.`);
    }
    if (action.referentId !== null && !isNonEmptyString(action.referentId)) {
      errors.push(`Compiled action ${action.id} has an invalid semantic referent.`);
    }
    if (action.controlSurfaceId !== null && !isNonEmptyString(action.controlSurfaceId)) {
      errors.push(`Compiled action ${action.id} has an invalid control surface.`);
    }
  }
  if (plan.reasoningState !== undefined) {
    const primaryAction = primaryActions[0] ?? null;
    validateReasoningState(
      plan.reasoningState,
      "Compiled reasoningState",
      errors,
      primaryAction?.id ?? null,
      primaryAction?.consequenceSummary ?? null,
    );
  }
  if (plan.approval.planRevision !== plan.revision) {
    errors.push("Approval metadata must reference the current plan revision.");
  }
  if (plan.approval.required) {
    const approvalAction = plan.actions.find((action) => action.id === plan.approval.actionId);
    if (
      !isNonEmptyString(plan.approval.reason)
      || !isNonEmptyString(plan.approval.actionId)
      || approvalAction?.role !== "primary"
    ) {
      errors.push("Required approval must bind the current primary action and visible reason.");
    }
  } else if (plan.approval.reason !== null || plan.approval.actionId !== null) {
    errors.push("Approval metadata must be empty when approval is not required.");
  }
  if (plan.rollback.available) {
    errors.push("Rollback cannot be advertised until a registered executable checkpoint contract exists.");
  } else if (
    plan.rollback.label !== null
    || plan.rollback.checkpointId !== null
    || plan.rollback.scope !== null
  ) {
    errors.push("Unavailable rollback metadata must not advertise a checkpoint.");
  }
  if (hasDuplicates(plan.supportGroups.map((group) => group.id))) {
    errors.push("Support group ids must be unique.");
  }
  if (hasDuplicates(plan.stableAnchors.map((anchor) => anchor.id))) {
    errors.push("Stable anchor ids must be unique.");
  }
  if (plan.comparison !== null) {
    const alternativeIds = new Set(plan.comparison.alternatives.map((alternative) => alternative.id));
    const criterionIds = new Set(plan.comparison.criteria.map((criterion) => criterion.id));
    const evaluationIds = plan.comparison.evaluations.map((evaluation) => evaluation.objectId);
    if (hasDuplicates(evaluationIds) || evaluationIds.some((id) => !alternativeIds.has(id))) {
      errors.push("Comparison evaluations must uniquely reference known alternatives.");
    }
    if (
      evaluationIds.length !== alternativeIds.size ||
      [...alternativeIds].some((id) => !evaluationIds.includes(id))
    ) {
      errors.push("Every comparison alternative requires exactly one evaluation.");
    }
    for (const evaluation of plan.comparison.evaluations) {
      if (
        !isFiniteNumber(evaluation.score) ||
        evaluation.violatedCriterionIds.some((id) => !criterionIds.has(id))
      ) {
        errors.push(`Comparison evaluation ${evaluation.objectId} is invalid.`);
      }
    }
  }

  if (plan.supportGroups.length > 4) {
    warnings.push(
      "The plan has more than four semantic support groups; this is permitted because the 2-4 range is not a hard cap.",
    );
  } else if (plan.supportGroups.length < 2) {
    warnings.push(
      "The plan has fewer than two meaningful support groups; empty groups were not fabricated to satisfy the 2-4 default.",
    );
  }
  if (!isJsonValue(plan)) errors.push("Compiled plan is not JSON-safe.");

  return { valid: errors.length === 0, errors, warnings };
}

function isCompilerRelation(value: unknown): value is CompilerRelationV1 {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const relation = value as Partial<CompilerRelationV1>;
  return isNonEmptyString(relation.id)
    && isNonEmptyString(relation.sourceId)
    && isNonEmptyString(relation.targetId)
    && isNonEmptyString(relation.kind)
    && isNonEmptyString(relation.label)
    && typeof relation.hidden === "boolean";
}
