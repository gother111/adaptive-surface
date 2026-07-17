import { afterEach, describe, expect, it } from "vitest";
import {
  applyRuntimeEventsToWorkspace,
  createControlPlaneProjection,
  projectionFromSnapshot,
} from "@/control-plane/runtime-event-reducer";
import {
  CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
  createWorkflowDependencyInspectionAuthority,
} from "@/control-plane/workflow-dependency-map";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import {
  CONTROL_PLANE_PROTOCOL_VERSION,
  type ControlPlaneSessionSnapshot,
  type RuntimeEventEnvelope,
  type TaskGraph,
  type WorkUnit,
} from "@/types/control-plane";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";

describe("control-plane dependency projection", () => {
  afterEach(() => {
    useSurfaceStore.setState({
      workspaceSession: createInitialWorkspaceSession(),
      controlPlane: createControlPlaneProjection(),
    });
  });

  it("retains only the sanitized plan-created model and keeps inspection closed", () => {
    const graph = makeGraph();
    const reduced = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [acceptedEvent(), planEvent(graph)],
    );

    expect(reduced.projection.workflowDependencyMap).toMatchObject({
      authority: "control_plane_plan_created",
      complete: true,
      graphId: graph.graphId,
      dependencyCount: 2,
    });
    expect(reduced.projection.dependencyInspectionAuthority).toBeNull();
    expect(JSON.stringify(reduced.projection.workflowDependencyMap)).not.toContain("private input");
    expect(JSON.stringify(reduced.projection.workflowDependencyMap)).not.toContain("private title");
    expect(reduced.workspaceSession.primarySurfaceId).toBe(
      CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
    );
  });

  it("updates allowlisted lifecycle state and opens only through the exact presentation action", () => {
    const graph = makeGraph();
    const reduced = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [acceptedEvent(), planEvent(graph), lifecycleEvent("unit:read", "running")],
    );
    expect(reduced.projection.workflowDependencyMap?.units.find((unit) => (
      unit.id === "unit:read"
    ))?.state).toBe("running");

    useSurfaceStore.setState({
      workspaceSession: reduced.workspaceSession,
      controlPlane: reduced.projection,
    });
    expect(useSurfaceStore.getState().controlPlane.dependencyInspectionAuthority).toBeNull();
    expect(useSurfaceStore.getState().setControlPlaneDependencyInspection(
      "surface:wrong",
      true,
    )).toBe(false);
    expect(useSurfaceStore.getState().setControlPlaneDependencyInspection(
      CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
      true,
    )).toBe(true);
    expect(useSurfaceStore.getState().controlPlane.dependencyInspectionAuthority).toEqual({
      sessionId: graph.sessionId,
      objectiveId: graph.objectiveId,
      graphId: graph.graphId,
      planRevision: graph.planRevision,
    });
    expect(useSurfaceStore.getState().setControlPlaneDependencyInspection(
      CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
      false,
    )).toBe(true);
    expect(useSurfaceStore.getState().controlPlane.dependencyInspectionAuthority).toBeNull();

    useSurfaceStore.setState((state) => ({
      controlPlane: { ...state.controlPlane, sessionId: "control-session:changed" },
    }));
    expect(useSurfaceStore.getState().setControlPlaneDependencyInspection(
      CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
      true,
    )).toBe(false);
  });

  it("rebuilds a closed sanitized model only for one exact active snapshot graph", () => {
    const graph = makeGraph();
    const snapshot: ControlPlaneSessionSnapshot = {
      protocolVersion: CONTROL_PLANE_PROTOCOL_VERSION,
      sessionId: graph.sessionId,
      objectiveId: graph.objectiveId,
      activeGraphId: graph.graphId,
      planRevision: graph.planRevision,
      nextSequence: 3,
      taskGraphs: [graph],
      artifacts: [],
      pendingApprovals: [],
      recentEvents: [acceptedEvent(), planEvent(graph)],
    };

    const projection = projectionFromSnapshot(snapshot);
    expect(projection.workflowDependencyMap?.graphId).toBe(graph.graphId);
    expect(projection.dependencyInspectionAuthority).toBeNull();

    const ambiguous = projectionFromSnapshot({
      ...snapshot,
      taskGraphs: [graph, { ...graph }],
    });
    expect(ambiguous.workflowDependencyMap).toBeNull();
  });

  it("drops the retained map and inspection mode on any accepted authority mismatch", () => {
    const graph = makeGraph();
    const planned = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [acceptedEvent(), planEvent(graph)],
    );
    const inspectionAuthority = createWorkflowDependencyInspectionAuthority(
      planned.projection.workflowDependencyMap,
    );
    expect(inspectionAuthority).not.toBeNull();

    const lifecycle = lifecycleEvent("unit:read", "running");
    const mismatches: RuntimeEventEnvelope[] = [
      { ...lifecycle, eventId: "event:mismatch-objective", objectiveId: "objective:changed" },
      { ...lifecycle, eventId: "event:mismatch-graph", graphId: "graph:changed" },
      { ...lifecycle, eventId: "event:mismatch-revision", planRevision: graph.planRevision + 1 },
      lifecycleEvent("unit:missing", "running"),
    ];

    for (const mismatch of mismatches) {
      const reduced = applyRuntimeEventsToWorkspace(
        planned.workspaceSession,
        {
          ...planned.projection,
          dependencyInspectionAuthority: inspectionAuthority,
        },
        [mismatch],
      );
      expect(reduced.projection.workflowDependencyMap).toBeNull();
      expect(reduced.projection.dependencyInspectionAuthority).toBeNull();
    }
  });

  it("closes inspection while accepting a new exact revision of the same graph", () => {
    const graph = makeGraph();
    const planned = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [acceptedEvent(), planEvent(graph)],
    );
    const inspectionAuthority = createWorkflowDependencyInspectionAuthority(
      planned.projection.workflowDependencyMap,
    );
    const revisedGraph = { ...graph, planRevision: graph.planRevision + 1 };
    const revisedPlan: RuntimeEventEnvelope = {
      ...planEvent(revisedGraph),
      eventId: "event:replanned",
      sequence: 3,
      planRevision: revisedGraph.planRevision,
    };
    const revised = applyRuntimeEventsToWorkspace(
      planned.workspaceSession,
      {
        ...planned.projection,
        dependencyInspectionAuthority: inspectionAuthority,
      },
      [revisedPlan],
    );

    expect(revised.projection.workflowDependencyMap?.planRevision).toBe(
      revisedGraph.planRevision,
    );
    expect(revised.projection.dependencyInspectionAuthority).toBeNull();
  });
});

function acceptedEvent(): RuntimeEventEnvelope {
  return event(1, {
    type: "objective_accepted",
    data: {
      utterance: "Inspect inbox workflow",
      objective: "Run inbox workflow",
      routedBy: "test",
    },
  });
}

function planEvent(graph: TaskGraph): RuntimeEventEnvelope {
  return event(2, {
    type: "plan_created",
    data: { graph, summary: "Workflow plan created." },
  });
}

function lifecycleEvent(
  workUnitId: string,
  state: "running" | "succeeded",
): RuntimeEventEnvelope {
  return event(3, {
    type: "work_unit_lifecycle",
    data: {
      workUnitId,
      state,
      progress: state === "succeeded" ? 1 : 0.5,
      message: "Workflow state updated.",
    },
  });
}

function event(
  sequence: number,
  payload: RuntimeEventEnvelope["payload"],
): RuntimeEventEnvelope {
  return {
    protocolVersion: CONTROL_PLANE_PROTOCOL_VERSION,
    eventId: `event:${sequence}`,
    sequence,
    sessionId: "control-session:projection",
    objectiveId: "control-objective:projection",
    planRevision: 4,
    graphId: "control-graph:projection",
    workUnitId: payload.type === "work_unit_lifecycle"
      ? payload.data.workUnitId
      : null,
    runId: "run:projection",
    occurredAtMs: 100 + sequence,
    payload,
  };
}

function makeGraph(): TaskGraph {
  return {
    graphId: "control-graph:projection",
    sessionId: "control-session:projection",
    objectiveId: "control-objective:projection",
    planRevision: 4,
    createdAtMs: 100,
    workUnits: [
      unit("unit:search", "mail_search", []),
      unit("unit:read", "mail_thread_read", [
        { upstreamWorkUnitId: "unit:search", dependencyKind: "requires_success" },
      ]),
      unit("unit:synthesis", "pure_synthesis", [
        { upstreamWorkUnitId: "unit:read", dependencyKind: "requires_terminal" },
      ]),
    ],
  };
}

function unit(
  workUnitId: string,
  kind: WorkUnit["kind"],
  dependencies: WorkUnit["dependencies"],
): WorkUnit {
  return {
    workUnitId,
    kind,
    capabilityId: "private.capability",
    title: "private title",
    dependencies,
    joinPolicy: "all_succeeded",
    executionPolicy: {
      timeoutMs: 1_000,
      approvalRequirement: "none",
      sideEffectClass: "none",
      retryPolicy: { maxAttempts: 1, retryIdempotentOnly: true },
      idempotencyKey: "private idempotency",
      supportsCancellation: true,
    },
    input: { utterance: "private input" },
    state: "planned",
  };
}
