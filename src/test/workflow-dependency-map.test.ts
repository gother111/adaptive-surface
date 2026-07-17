import { describe, expect, it } from "vitest";
import {
  createWorkflowDependencyInspectionAuthority,
  createWorkflowDependencyLayers,
  createWorkflowDependencyMapFromPlanCreated,
  readWorkflowDependencyMapV1,
  updateWorkflowDependencyUnitState,
  workflowDependencyAuthorityMatches,
} from "@/control-plane/workflow-dependency-map";
import type { TaskGraph, WorkUnit } from "@/types/control-plane";

const SECRET_INPUT = "private utterance that must never reach presentation";
const SECRET_TITLE = "Private user-specific plan title";
const SECRET_IDEMPOTENCY = "secret-idempotency-value";

describe("workflow dependency map", () => {
  it("derives a bounded topological model without retaining raw plan content", () => {
    const graph = validGraph();
    const model = createWorkflowDependencyMapFromPlanCreated(graph, authority());

    expect(model).not.toBeNull();
    expect(model?.units.map((unit) => unit.id)).toEqual([
      "unit:search",
      "unit:read",
      "unit:classify",
      "unit:artifact",
    ]);
    expect(model?.units.map((unit) => unit.label)).toEqual([
      "Search mail",
      "Read mail thread",
      "Classify triage",
      "Create artifact",
    ]);
    expect(model?.dependencyCount).toBe(3);
    expect(createWorkflowDependencyLayers(model!).map((layer) => (
      layer.units.map((unit) => unit.label)
    ))).toEqual([
      ["Search mail"],
      ["Read mail thread"],
      ["Classify triage"],
      ["Create artifact"],
    ]);

    const serialized = JSON.stringify(model);
    expect(serialized).not.toContain(SECRET_INPUT);
    expect(serialized).not.toContain(SECRET_TITLE);
    expect(serialized).not.toContain(SECRET_IDEMPOTENCY);
    expect(serialized).not.toContain("input");
    expect(serialized).not.toContain("executionPolicy");
    expect(serialized).not.toContain("capabilityId");
  });

  it("rejects mismatched authority, duplicates, dangling or self links, cycles, and incomplete graphs", () => {
    expect(createWorkflowDependencyMapFromPlanCreated(validGraph(), {
      ...authority(),
      planRevision: 8,
    })).toBeNull();

    const duplicate = validGraph();
    duplicate.workUnits[1] = { ...duplicate.workUnits[1]!, workUnitId: "unit:search" };
    expect(createWorkflowDependencyMapFromPlanCreated(duplicate, authority())).toBeNull();

    const dangling = validGraph();
    dangling.workUnits[1] = {
      ...dangling.workUnits[1]!,
      dependencies: [{ upstreamWorkUnitId: "unit:missing", dependencyKind: "requires_success" }],
    };
    expect(createWorkflowDependencyMapFromPlanCreated(dangling, authority())).toBeNull();

    const selfLinked = validGraph();
    selfLinked.workUnits[2] = {
      ...selfLinked.workUnits[2]!,
      dependencies: [{ upstreamWorkUnitId: "unit:search", dependencyKind: "requires_success" }],
    };
    expect(createWorkflowDependencyMapFromPlanCreated(selfLinked, authority())).toBeNull();

    const cyclic = validGraph();
    cyclic.workUnits[0] = {
      ...cyclic.workUnits[0]!,
      dependencies: [{ upstreamWorkUnitId: "unit:artifact", dependencyKind: "requires_terminal" }],
    };
    expect(createWorkflowDependencyMapFromPlanCreated(cyclic, authority())).toBeNull();

    const noDependencies = validGraph();
    noDependencies.workUnits = noDependencies.workUnits.map((unit) => ({
      ...unit,
      dependencies: [],
    }));
    expect(createWorkflowDependencyMapFromPlanCreated(noDependencies, authority())).toBeNull();
  });

  it("rejects oversized graphs and duplicate incoming declarations", () => {
    const oversized = validGraph();
    oversized.workUnits = Array.from({ length: 33 }, (_, index) => makeUnit(
      `unit:${index}`,
      "pure_synthesis",
      index === 0
        ? []
        : [{ upstreamWorkUnitId: `unit:${index - 1}`, dependencyKind: "requires_success" }],
    ));
    expect(createWorkflowDependencyMapFromPlanCreated(oversized, authority())).toBeNull();

    const duplicateDependency = validGraph();
    duplicateDependency.workUnits[1] = {
      ...duplicateDependency.workUnits[1]!,
      dependencies: [
        { upstreamWorkUnitId: "unit:search", dependencyKind: "requires_success" },
        { upstreamWorkUnitId: "unit:search", dependencyKind: "requires_terminal" },
      ],
    };
    expect(createWorkflowDependencyMapFromPlanCreated(duplicateDependency, authority())).toBeNull();
  });

  it("revalidates exact shape, derived labels, order, and dependency counts", () => {
    const model = createWorkflowDependencyMapFromPlanCreated(validGraph(), authority())!;
    expect(readWorkflowDependencyMapV1(model)).toEqual(model);

    expect(readWorkflowDependencyMapV1({ ...model, rawInput: SECRET_INPUT })).toBeNull();
    expect(readWorkflowDependencyMapV1({ ...model, complete: false })).toBeNull();
    expect(readWorkflowDependencyMapV1({ ...model, dependencyCount: 2 })).toBeNull();
    expect(readWorkflowDependencyMapV1({
      ...model,
      units: [model.units[1], model.units[0], ...model.units.slice(2)],
    })).toBeNull();
    expect(readWorkflowDependencyMapV1({
      ...model,
      units: model.units.map((unit, index) => (
        index === 0 ? { ...unit, label: SECRET_TITLE } : unit
      )),
    })).toBeNull();
  });

  it("updates only a known unit under the exact graph revision", () => {
    const model = createWorkflowDependencyMapFromPlanCreated(validGraph(), authority())!;
    const updated = updateWorkflowDependencyUnitState(model, {
      sessionId: model.sessionId,
      objectiveId: model.objectiveId,
      graphId: model.graphId,
      planRevision: model.planRevision,
      workUnitId: "unit:read",
      state: "running",
    });
    expect(updated?.units.find((unit) => unit.id === "unit:read")?.state).toBe("running");

    const stale = updateWorkflowDependencyUnitState(updated, {
      sessionId: model.sessionId,
      objectiveId: model.objectiveId,
      graphId: model.graphId,
      planRevision: model.planRevision + 1,
      workUnitId: "unit:read",
      state: "succeeded",
    });
    expect(stale).toBeNull();
    expect(updateWorkflowDependencyUnitState(updated, {
      sessionId: "session:other",
      objectiveId: model.objectiveId,
      graphId: model.graphId,
      planRevision: model.planRevision,
      workUnitId: "unit:read",
      state: "succeeded",
    })).toBeNull();
    expect(updateWorkflowDependencyUnitState(updated, {
      sessionId: model.sessionId,
      objectiveId: "objective:other",
      graphId: model.graphId,
      planRevision: model.planRevision,
      workUnitId: "unit:read",
      state: "succeeded",
    })).toBeNull();
    expect(updateWorkflowDependencyUnitState(updated, {
      sessionId: model.sessionId,
      objectiveId: model.objectiveId,
      graphId: model.graphId,
      planRevision: model.planRevision,
      workUnitId: "unit:missing",
      state: "succeeded",
    })).toBeNull();
  });

  it("binds inspection to the full plan authority", () => {
    const model = createWorkflowDependencyMapFromPlanCreated(validGraph(), authority())!;
    const inspectionAuthority = createWorkflowDependencyInspectionAuthority(model);
    expect(inspectionAuthority).toEqual({
      sessionId: model.sessionId,
      objectiveId: model.objectiveId,
      graphId: model.graphId,
      planRevision: model.planRevision,
    });
    expect(workflowDependencyAuthorityMatches(model, inspectionAuthority)).toBe(true);
    expect(workflowDependencyAuthorityMatches(model, {
      ...inspectionAuthority!,
      objectiveId: "objective:changed",
    })).toBe(false);
  });
});

function authority() {
  return {
    sessionId: "session:dependency-test",
    objectiveId: "objective:dependency-test",
    graphId: "graph:dependency-test",
    planRevision: 7,
  };
}

function validGraph(): TaskGraph {
  return {
    graphId: "graph:dependency-test",
    sessionId: "session:dependency-test",
    objectiveId: "objective:dependency-test",
    planRevision: 7,
    createdAtMs: 100,
    workUnits: [
      makeUnit("unit:artifact", "artifact_create", [
        { upstreamWorkUnitId: "unit:classify", dependencyKind: "requires_success" },
      ]),
      makeUnit("unit:classify", "triage_classify", [
        { upstreamWorkUnitId: "unit:read", dependencyKind: "requires_terminal" },
      ]),
      makeUnit("unit:search", "mail_search", []),
      makeUnit("unit:read", "mail_thread_read", [
        { upstreamWorkUnitId: "unit:search", dependencyKind: "requires_success" },
      ]),
    ],
  };
}

function makeUnit(
  workUnitId: string,
  kind: WorkUnit["kind"],
  dependencies: WorkUnit["dependencies"],
): WorkUnit {
  return {
    workUnitId,
    kind,
    capabilityId: "private.capability",
    title: SECRET_TITLE,
    dependencies,
    joinPolicy: "all_succeeded",
    executionPolicy: {
      timeoutMs: 1_000,
      approvalRequirement: "none",
      sideEffectClass: "none",
      retryPolicy: { maxAttempts: 1, retryIdempotentOnly: true },
      idempotencyKey: SECRET_IDEMPOTENCY,
      supportsCancellation: true,
    },
    input: { utterance: SECRET_INPUT, arbitraryMetadata: "private metadata" },
    state: "planned",
  };
}
