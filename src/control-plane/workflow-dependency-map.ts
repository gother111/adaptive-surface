import type {
  DependencyKind,
  JoinPolicy,
  OperationState,
  TaskGraph,
  WorkUnitKind,
} from "@/types/control-plane";

export const WORKFLOW_DEPENDENCY_MAP_VERSION = 1 as const;
export const CONTROL_PLANE_DEPENDENCY_SURFACE_ID = "control-plane-inbox-triage" as const;

const MIN_WORK_UNITS = 2;
const MAX_WORK_UNITS = 32;
const MAX_DEPENDENCIES = 96;
const MAX_DEPENDENCIES_PER_UNIT = 16;
const MAX_IDENTIFIER_LENGTH = 160;

const WORK_UNIT_KINDS = new Set<WorkUnitKind>([
  "mail_search",
  "mail_thread_read",
  "triage_classify",
  "artifact_create",
  "pure_synthesis",
  "legacy_fallback",
]);
const DEPENDENCY_KINDS = new Set<DependencyKind>([
  "requires_success",
  "requires_terminal",
]);
const JOIN_POLICIES = new Set<JoinPolicy>([
  "all_succeeded",
  "any_terminal",
  "best_effort",
]);
const OPERATION_STATES = new Set<OperationState>([
  "planned",
  "awaiting_approval",
  "ready",
  "dispatched",
  "acknowledged",
  "running",
  "paused",
  "succeeded",
  "partially_succeeded",
  "failed",
  "cancelled",
  "expired",
]);

const MODEL_KEYS = new Set([
  "version",
  "authority",
  "complete",
  "graphId",
  "sessionId",
  "objectiveId",
  "planRevision",
  "dependencyCount",
  "units",
]);
const UNIT_KEYS = new Set([
  "id",
  "kind",
  "label",
  "state",
  "joinPolicy",
  "dependencies",
]);
const DEPENDENCY_KEYS = new Set(["upstreamUnitId", "kind"]);

export interface WorkflowDependencyAuthorityV1 {
  sessionId: string;
  objectiveId: string;
  graphId: string | null;
  planRevision: number;
}

export interface WorkflowDependencyInspectionAuthorityV1 {
  sessionId: string;
  objectiveId: string;
  graphId: string;
  planRevision: number;
}

export interface WorkflowDependencyV1 {
  upstreamUnitId: string;
  kind: DependencyKind;
}

export interface WorkflowDependencyUnitV1 {
  id: string;
  kind: WorkUnitKind;
  label: string;
  state: OperationState;
  joinPolicy: JoinPolicy;
  dependencies: WorkflowDependencyV1[];
}

export interface WorkflowDependencyMapV1 {
  version: typeof WORKFLOW_DEPENDENCY_MAP_VERSION;
  authority: "control_plane_plan_created";
  complete: true;
  graphId: string;
  sessionId: string;
  objectiveId: string;
  planRevision: number;
  dependencyCount: number;
  units: WorkflowDependencyUnitV1[];
}

export interface WorkflowDependencyLayerV1 {
  index: number;
  units: WorkflowDependencyUnitV1[];
}

/**
 * Converts the authoritative `plan_created` TaskGraph into the only graph shape
 * allowed into presentation state. Raw inputs, utterances, titles,
 * capabilities, execution policies, idempotency values, and arbitrary
 * metadata are deliberately never read or retained.
 */
export function createWorkflowDependencyMapFromPlanCreated(
  graph: TaskGraph,
  authority: WorkflowDependencyAuthorityV1,
): WorkflowDependencyMapV1 | null {
  if (
    !isIdentifier(graph.graphId)
    || !isIdentifier(graph.sessionId)
    || !isIdentifier(graph.objectiveId)
    || authority.graphId !== graph.graphId
    || authority.sessionId !== graph.sessionId
    || authority.objectiveId !== graph.objectiveId
    || authority.planRevision !== graph.planRevision
    || !isRevision(graph.planRevision)
    || !Number.isFinite(graph.createdAtMs)
    || graph.createdAtMs < 0
    || !Array.isArray(graph.workUnits)
    || graph.workUnits.length < MIN_WORK_UNITS
    || graph.workUnits.length > MAX_WORK_UNITS
  ) {
    return null;
  }

  const units: Array<Omit<WorkflowDependencyUnitV1, "label">> = [];
  for (const workUnit of graph.workUnits) {
    if (
      !isIdentifier(workUnit.workUnitId)
      || !WORK_UNIT_KINDS.has(workUnit.kind)
      || !JOIN_POLICIES.has(workUnit.joinPolicy)
      || !OPERATION_STATES.has(workUnit.state)
      || !Array.isArray(workUnit.dependencies)
      || workUnit.dependencies.length > MAX_DEPENDENCIES_PER_UNIT
    ) {
      return null;
    }

    const upstreamIds = new Set<string>();
    const dependencies: WorkflowDependencyV1[] = [];
    for (const dependency of workUnit.dependencies) {
      if (
        !isIdentifier(dependency.upstreamWorkUnitId)
        || !DEPENDENCY_KINDS.has(dependency.dependencyKind)
        || upstreamIds.has(dependency.upstreamWorkUnitId)
      ) {
        return null;
      }
      upstreamIds.add(dependency.upstreamWorkUnitId);
      dependencies.push({
        upstreamUnitId: dependency.upstreamWorkUnitId,
        kind: dependency.dependencyKind,
      });
    }

    units.push({
      id: workUnit.workUnitId,
      kind: workUnit.kind,
      state: workUnit.state,
      joinPolicy: workUnit.joinPolicy,
      dependencies,
    });
  }

  const normalized = normalizeUnits(units);
  if (normalized === null) return null;

  return {
    version: WORKFLOW_DEPENDENCY_MAP_VERSION,
    authority: "control_plane_plan_created",
    complete: true,
    graphId: graph.graphId,
    sessionId: graph.sessionId,
    objectiveId: graph.objectiveId,
    planRevision: graph.planRevision,
    dependencyCount: normalized.reduce(
      (count, unit) => count + unit.dependencies.length,
      0,
    ),
    units: normalized,
  };
}

/** Revalidates an unknown boundary value and returns a defensive clone. */
export function readWorkflowDependencyMapV1(
  value: unknown,
): WorkflowDependencyMapV1 | null {
  if (!isRecord(value) || !hasExactKeys(value, MODEL_KEYS)) return null;
  if (
    value.version !== WORKFLOW_DEPENDENCY_MAP_VERSION
    || value.authority !== "control_plane_plan_created"
    || value.complete !== true
    || !isIdentifier(value.graphId)
    || !isIdentifier(value.sessionId)
    || !isIdentifier(value.objectiveId)
    || !isRevision(value.planRevision)
    || typeof value.dependencyCount !== "number"
    || !Number.isInteger(value.dependencyCount)
    || value.dependencyCount < 1
    || value.dependencyCount > MAX_DEPENDENCIES
    || !Array.isArray(value.units)
    || value.units.length < MIN_WORK_UNITS
    || value.units.length > MAX_WORK_UNITS
  ) {
    return null;
  }

  const units: WorkflowDependencyUnitV1[] = [];
  for (const candidate of value.units) {
    if (!isRecord(candidate) || !hasExactKeys(candidate, UNIT_KEYS)) return null;
    if (
      !isIdentifier(candidate.id)
      || !WORK_UNIT_KINDS.has(candidate.kind as WorkUnitKind)
      || !isBoundedLabel(candidate.label)
      || !OPERATION_STATES.has(candidate.state as OperationState)
      || !JOIN_POLICIES.has(candidate.joinPolicy as JoinPolicy)
      || !Array.isArray(candidate.dependencies)
      || candidate.dependencies.length > MAX_DEPENDENCIES_PER_UNIT
    ) {
      return null;
    }

    const dependencies: WorkflowDependencyV1[] = [];
    const upstreamIds = new Set<string>();
    for (const dependency of candidate.dependencies) {
      if (!isRecord(dependency) || !hasExactKeys(dependency, DEPENDENCY_KEYS)) return null;
      if (
        !isIdentifier(dependency.upstreamUnitId)
        || !DEPENDENCY_KINDS.has(dependency.kind as DependencyKind)
        || upstreamIds.has(dependency.upstreamUnitId)
      ) {
        return null;
      }
      upstreamIds.add(dependency.upstreamUnitId);
      dependencies.push({
        upstreamUnitId: dependency.upstreamUnitId,
        kind: dependency.kind as DependencyKind,
      });
    }

    units.push({
      id: candidate.id,
      kind: candidate.kind as WorkUnitKind,
      label: candidate.label.trim(),
      state: candidate.state as OperationState,
      joinPolicy: candidate.joinPolicy as JoinPolicy,
      dependencies,
    });
  }

  const normalized = normalizeUnits(units.map(({ label: _label, ...unit }) => unit));
  if (
    normalized === null
    || normalized.length !== units.length
    || normalized.some((unit, index) => (
      unit.id !== units[index]?.id
      || unit.label !== units[index]?.label
    ))
  ) {
    return null;
  }
  const dependencyCount = normalized.reduce(
    (count, unit) => count + unit.dependencies.length,
    0,
  );
  if (dependencyCount !== value.dependencyCount) return null;

  return {
    version: WORKFLOW_DEPENDENCY_MAP_VERSION,
    authority: "control_plane_plan_created",
    complete: true,
    graphId: value.graphId,
    sessionId: value.sessionId,
    objectiveId: value.objectiveId,
    planRevision: value.planRevision,
    dependencyCount,
    units: normalized,
  };
}

export function updateWorkflowDependencyUnitState(
  model: WorkflowDependencyMapV1 | null,
  input: {
    sessionId: string;
    objectiveId: string;
    graphId: string | null;
    planRevision: number;
    workUnitId: string;
    state: OperationState;
  },
): WorkflowDependencyMapV1 | null {
  const validated = readWorkflowDependencyMapV1(model);
  if (
    validated === null
    || input.sessionId !== validated.sessionId
    || input.objectiveId !== validated.objectiveId
    || input.graphId !== validated.graphId
    || input.planRevision !== validated.planRevision
    || !OPERATION_STATES.has(input.state)
  ) {
    return null;
  }
  if (!validated.units.some((unit) => unit.id === input.workUnitId)) {
    return null;
  }

  return {
    ...validated,
    units: validated.units.map((unit) => (
      unit.id === input.workUnitId ? { ...unit, state: input.state } : unit
    )),
  };
}

export function createWorkflowDependencyInspectionAuthority(
  model: WorkflowDependencyMapV1 | null,
): WorkflowDependencyInspectionAuthorityV1 | null {
  const validated = readWorkflowDependencyMapV1(model);
  return validated === null
    ? null
    : {
        sessionId: validated.sessionId,
        objectiveId: validated.objectiveId,
        graphId: validated.graphId,
        planRevision: validated.planRevision,
      };
}

export function workflowDependencyAuthorityMatches(
  model: WorkflowDependencyMapV1 | null,
  authority: WorkflowDependencyAuthorityV1 | null,
) {
  const validated = readWorkflowDependencyMapV1(model);
  return validated !== null
    && authority !== null
    && authority.sessionId === validated.sessionId
    && authority.objectiveId === validated.objectiveId
    && authority.graphId === validated.graphId
    && authority.planRevision === validated.planRevision;
}

export function createWorkflowDependencyLayers(
  model: WorkflowDependencyMapV1,
): WorkflowDependencyLayerV1[] {
  const validated = readWorkflowDependencyMapV1(model);
  if (validated === null) return [];

  const layerByUnitId = new Map<string, number>();
  const layers = new Map<number, WorkflowDependencyUnitV1[]>();
  for (const unit of validated.units) {
    const layer = unit.dependencies.length === 0
      ? 0
      : Math.max(...unit.dependencies.map((dependency) => (
          layerByUnitId.get(dependency.upstreamUnitId) ?? 0
        ))) + 1;
    layerByUnitId.set(unit.id, layer);
    layers.set(layer, [...(layers.get(layer) ?? []), unit]);
  }

  return [...layers.entries()].map(([index, units]) => ({ index, units }));
}

export function workflowDependencyEntityId(
  model: Pick<WorkflowDependencyMapV1, "graphId">,
  unitId: string,
) {
  return `dependency-unit:${model.graphId.length}:${model.graphId}:${unitId.length}:${unitId}`;
}

export function workflowDependencyRelationId(
  model: Pick<WorkflowDependencyMapV1, "graphId">,
  upstreamUnitId: string,
  downstreamUnitId: string,
  kind: DependencyKind,
) {
  return [
    "dependency-relation",
    `${model.graphId.length}:${model.graphId}`,
    `${upstreamUnitId.length}:${upstreamUnitId}`,
    `${downstreamUnitId.length}:${downstreamUnitId}`,
    kind,
  ].join(":");
}

export function workflowDependencyRelationLabel(kind: DependencyKind) {
  return kind === "requires_success"
    ? "Requires successful completion"
    : "Requires a terminal result";
}

function normalizeUnits(
  candidates: Array<Omit<WorkflowDependencyUnitV1, "label">>,
): WorkflowDependencyUnitV1[] | null {
  const unitById = new Map<string, Omit<WorkflowDependencyUnitV1, "label">>();
  for (const candidate of candidates) {
    if (unitById.has(candidate.id)) return null;
    unitById.set(candidate.id, candidate);
  }

  let dependencyCount = 0;
  const downstreamByUpstream = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const candidate of candidates) {
    indegree.set(candidate.id, candidate.dependencies.length);
    dependencyCount += candidate.dependencies.length;
    if (dependencyCount > MAX_DEPENDENCIES) return null;
    for (const dependency of candidate.dependencies) {
      if (
        dependency.upstreamUnitId === candidate.id
        || !unitById.has(dependency.upstreamUnitId)
      ) {
        return null;
      }
      downstreamByUpstream.set(dependency.upstreamUnitId, [
        ...(downstreamByUpstream.get(dependency.upstreamUnitId) ?? []),
        candidate.id,
      ]);
    }
  }
  if (dependencyCount === 0) return null;

  const ready = [...indegree.entries()]
    .filter(([, count]) => count === 0)
    .map(([id]) => id)
    .sort(compareIdentifiers);
  const orderedIds: string[] = [];
  while (ready.length > 0) {
    const unitId = ready.shift()!;
    orderedIds.push(unitId);
    for (const downstreamId of [...(downstreamByUpstream.get(unitId) ?? [])].sort(compareIdentifiers)) {
      const nextIndegree = (indegree.get(downstreamId) ?? 0) - 1;
      indegree.set(downstreamId, nextIndegree);
      if (nextIndegree === 0) {
        ready.push(downstreamId);
        ready.sort(compareIdentifiers);
      }
    }
  }
  if (orderedIds.length !== candidates.length) return null;

  const kindCounts = new Map<WorkUnitKind, number>();
  for (const unitId of orderedIds) {
    const unit = unitById.get(unitId)!;
    kindCounts.set(unit.kind, (kindCounts.get(unit.kind) ?? 0) + 1);
  }
  const kindIndexes = new Map<WorkUnitKind, number>();

  return orderedIds.map((unitId) => {
    const unit = unitById.get(unitId)!;
    const nextIndex = (kindIndexes.get(unit.kind) ?? 0) + 1;
    kindIndexes.set(unit.kind, nextIndex);
    const duplicateKind = (kindCounts.get(unit.kind) ?? 0) > 1;
    return {
      ...unit,
      label: duplicateKind
        ? `${workUnitKindLabel(unit.kind)} ${nextIndex}`
        : workUnitKindLabel(unit.kind),
      dependencies: [...unit.dependencies].sort((left, right) => (
        compareIdentifiers(left.upstreamUnitId, right.upstreamUnitId)
      )),
    };
  });
}

function workUnitKindLabel(kind: WorkUnitKind) {
  switch (kind) {
    case "mail_search": return "Search mail";
    case "mail_thread_read": return "Read mail thread";
    case "triage_classify": return "Classify triage";
    case "artifact_create": return "Create artifact";
    case "pure_synthesis": return "Synthesize result";
    case "legacy_fallback": return "Legacy fallback";
  }
}

function compareIdentifiers(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string"
    && value.trim() === value
    && value.length > 0
    && value.length <= MAX_IDENTIFIER_LENGTH;
}

function isBoundedLabel(value: unknown): value is string {
  return typeof value === "string"
    && value.trim() === value
    && value.length > 0
    && value.length <= 120;
}

function isRevision(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: ReadonlySet<string>) {
  const actual = Object.keys(value);
  return actual.length === keys.size && actual.every((key) => keys.has(key));
}
