import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  selectCompiledDependencyMap,
} from "@/components/workspace/CompiledDependencyMap";
import {
  selectWorkspaceRepresentation,
} from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import {
  CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
  createWorkflowDependencyMapFromPlanCreated,
  workflowDependencyEntityId,
  workflowDependencyRelationId,
} from "@/control-plane/workflow-dependency-map";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";
import type { TaskGraph, WorkUnit } from "@/types/control-plane";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

const PRIVATE_INPUT = "private user utterance";

describe("workspace dependency map", () => {
  it("compiles and renders only after an explicit dependency inspection request", () => {
    const map = makeMap();
    const surface = makeSurface();
    const session = makeSession(surface);
    const plan = compileDependencyPlan(session, map);

    expect(plan.cognitiveGrammar).toBe("spatialize");
    expect(plan.representation.kind).toBe("dependency_map");
    expect(plan.comparison).toBeNull();
    expect(plan.entities).toEqual(expect.arrayContaining(map.units.map((unit) => (
      expect.objectContaining({
        id: workflowDependencyEntityId(map, unit.id),
        label: unit.label,
        zone: "stage",
      })
    ))));
    expect(plan.relations).toContainEqual(expect.objectContaining({
      id: workflowDependencyRelationId(
        map,
        "unit:search",
        "unit:read",
        "requires_success",
      ),
      sourceId: workflowDependencyEntityId(map, "unit:search"),
      targetId: workflowDependencyEntityId(map, "unit:read"),
      kind: "requires_success",
    }));

    const selection = selectWorkspaceRepresentation(surface, plan, {
      resumedContextCapsule: null,
      resumedContextBrief: null,
      workflowDependencyMap: map,
    });
    expect(selection).toMatchObject({
      representationKind: "dependency_map",
      rendererId: "compiled_dependency_map",
    });

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan, {
      resumedContextCapsule: null,
      resumedContextBrief: null,
      workflowDependencyMap: map,
      onCloseDependencyInspection: () => undefined,
    }));
    expect(html).toContain('data-compiler-representation="dependency_map"');
    expect(html).toContain('data-workspace-representation-renderer="compiled_dependency_map"');
    expect(html).toContain("Search mail");
    expect(html).toContain("Read mail thread");
    expect(html).toContain("Read the complete dependency list");
    expect(html).toContain("Back to workflow summary");
    expect(html).not.toContain(PRIVATE_INPUT);
    expect(html).not.toContain("Private title");
    expect(html).not.toContain("private.capability");
    expect(html).not.toContain("secret-idempotency");
    expect(html).not.toContain("unit:search");
  });

  it("does not auto-morph when the sanitized graph is present without explicit inspection", () => {
    const map = makeMap();
    const surface = makeSurface();
    const session = makeSession(surface);
    const implicitPlan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      session,
      null,
      {
        requestId: "request:implicit-dependency",
        revision: 1,
        previousPlan: null,
        requestedGrammar: null,
        representationNeed: null,
        precisionRequirement: null,
        densityPreference: null,
        familiarity: "occasional",
        interruption: "continuation",
        reducedMotion: true,
        workflowDependencyMap: map,
      },
    ));

    expect(implicitPlan.representation.kind).not.toBe("dependency_map");
    expect(implicitPlan.entities.some((entity) => entity.id.startsWith("dependency-unit:"))).toBe(false);
    expect(selectWorkspaceRepresentation(surface, implicitPlan, {
      resumedContextCapsule: null,
      resumedContextBrief: null,
      workflowDependencyMap: map,
    })?.representationKind).not.toBe("dependency_map");
  });

  it("fails closed for a missing model or changed dependency direction", () => {
    const map = makeMap();
    const surface = makeSurface();
    const plan = compileDependencyPlan(makeSession(surface), map);
    expect(selectCompiledDependencyMap(surface, plan, null)).toBeNull();

    const relation = plan.relations[0]!;
    const reversedPlan: CompiledSurfacePlanV1 = {
      ...plan,
      relations: [{
        ...relation,
        sourceId: relation.targetId,
        targetId: relation.sourceId,
      }, ...plan.relations.slice(1)],
    };
    expect(selectCompiledDependencyMap(surface, reversedPlan, map)).toBeNull();
  });
});

function compileDependencyPlan(
  session: WorkspaceSession,
  map: ReturnType<typeof makeMap>,
) {
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: "request:explicit-dependency",
    revision: 1,
    previousPlan: null,
    requestedGrammar: "spatialize",
    representationNeed: "understand_dependencies",
    precisionRequirement: "explanation",
    densityPreference: null,
    familiarity: "occasional",
    interruption: "continuation",
    reducedMotion: true,
    workflowDependencyMap: map,
  }));
}

function makeMap() {
  return createWorkflowDependencyMapFromPlanCreated(makeGraph(), {
    sessionId: "control-session:dependency",
    objectiveId: "control-objective:dependency",
    graphId: "control-graph:dependency",
    planRevision: 3,
  })!;
}

function makeGraph(): TaskGraph {
  return {
    graphId: "control-graph:dependency",
    sessionId: "control-session:dependency",
    objectiveId: "control-objective:dependency",
    planRevision: 3,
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
    title: "Private title",
    dependencies,
    joinPolicy: "all_succeeded",
    executionPolicy: {
      timeoutMs: 1_000,
      approvalRequirement: "none",
      sideEffectClass: "none",
      retryPolicy: { maxAttempts: 1, retryIdempotentOnly: true },
      idempotencyKey: "secret-idempotency",
      supportsCancellation: true,
    },
    input: { utterance: PRIVATE_INPUT },
    state: "planned",
  };
}

function makeSurface(): SurfaceInstance {
  return {
    id: CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
    kind: "document",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 100,
    updatedAt: 100,
    props: {
      title: "Inbox triage",
      status: "loading",
      command: "Inbox triage",
      adapter: "control-plane",
      summary: "The workflow is running.",
    },
  };
}

function makeSession(surface: SurfaceInstance): WorkspaceSession {
  return {
    id: "workspace-session:dependency",
    active: true,
    primarySurfaceId: surface.id,
    surfaces: [surface],
    currentGoal: "Inspect the workflow plan",
    mode: "researching",
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
}
