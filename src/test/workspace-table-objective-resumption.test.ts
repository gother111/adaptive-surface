import { describe, expect, it } from "vitest";
import { resolveWorkspaceTransitionRuntime } from "@/components/workspace/workspace-transition-runtime";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";

function compileCurrentWorkspace(
  previousPlan: CompiledSurfacePlanV1 | null,
  revision: number,
) {
  const state = useSurfaceStore.getState();
  const objective = state.objectives.find((candidate) => (
    candidate.id === state.activeObjectiveId
  ));
  if (!objective) {
    throw new Error("Expected an active objective.");
  }

  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(
    state.workspaceSession,
    objective,
    {
      requestId: `request:table-resumption:${revision}`,
      revision,
      previousPlan,
      requestedGrammar: null,
      representationNeed: null,
      precisionRequirement: null,
      densityPreference: null,
      familiarity: "occasional",
      interruption: "continuation",
      reducedMotion: false,
      routingConfidence: state.lastObjectiveRoutingDecision?.confidence ?? null,
    },
  ));
}

describe("workspace table objective resumption", () => {
  it("restores the evidence-bound table without ambiguity, duplicate objectives, or a fake file action", () => {
    const store = useSurfaceStore.getState();
    store.clearWorkspace();
    store.receiveVoiceFinal("show a table");

    const initialState = useSurfaceStore.getState();
    const tableObjective = initialState.objectives.find((objective) => (
      objective.kind === "analyze_file_or_table"
    ));
    expect(tableObjective).toMatchObject({
      primarySurfaceId: "workspace-table",
      requiredContext: [expect.objectContaining({
        source: "surface",
        status: "available",
      })],
      plannedActions: [],
    });
    expect(tableObjective?.activeObjectIds).toContain("workspace-table");

    useSurfaceStore.getState().receiveVoiceFinal("write an email to Jacob");
    const emailPlan = compileCurrentWorkspace(null, 1);
    expect(emailPlan.representation.kind).toBe("document_editor");

    useSurfaceStore.getState().receiveVoiceFinal("inspect the table");
    const resumedState = useSurfaceStore.getState();
    const resumedObjective = resumedState.objectives.find((objective) => (
      objective.id === resumedState.activeObjectiveId
    ));
    const tablePlan = compileCurrentWorkspace(emailPlan, 2);
    const transition = resolveWorkspaceTransitionRuntime({
      lastAcceptedPlan: emailPlan,
      latestPlan: tablePlan,
      protectedInteraction: false,
      reducedMotion: false,
    });

    expect(resumedState.objectives).toHaveLength(2);
    expect(resumedState.activeObjectiveId).toBe(tableObjective?.id);
    expect(resumedState.lastObjectiveRoutingDecision).toMatchObject({
      route: "switch_to_previous_objective",
      confidence: 0.92,
      targetObjectiveId: tableObjective?.id,
    });
    expect(resumedObjective).toMatchObject({
      kind: "analyze_file_or_table",
      primarySurfaceId: "workspace-table",
      requiredContext: [expect.objectContaining({
        source: "surface",
        status: "available",
      })],
      plannedActions: [],
    });
    expect(tablePlan.representation.kind).toBe("aligned_table");
    expect(tablePlan.complexity.adaptations).not.toContain("ask_branch_choice");
    expect(tablePlan.actions.some((action) => action.capabilityRef === "files.read")).toBe(false);
    expect(transition.state).not.toBe("deferred");
    expect(transition.acceptedPlan?.planId).toBe(tablePlan.planId);

    useSurfaceStore.getState().receiveVoiceFinal("inspect the table");
    const repeatedState = useSurfaceStore.getState();
    expect(repeatedState.objectives).toHaveLength(2);
    expect(repeatedState.activeObjectiveId).toBe(tableObjective?.id);
    expect(repeatedState.lastObjectiveRoutingDecision?.route).toBe("continue_current_objective");
  });

  it("fails closed when the referenced table loses its typed semantic contract", () => {
    const store = useSurfaceStore.getState();
    store.clearWorkspace();
    store.receiveVoiceFinal("show a table");
    const originalTableObjectiveId = useSurfaceStore.getState().activeObjectiveId;

    useSurfaceStore.setState((state) => ({
      workspaceSession: {
        ...state.workspaceSession,
        surfaces: state.workspaceSession.surfaces.map((surface) => (
          surface.id === "workspace-table"
            ? {
                ...surface,
                props: {
                  ...surface.props,
                  surfaceCompilerMetadata: { version: 999 },
                },
              }
            : surface
        )),
      },
    }));
    useSurfaceStore.getState().receiveVoiceFinal("write an email to Jacob");
    useSurfaceStore.getState().receiveVoiceFinal("inspect the table");

    const state = useSurfaceStore.getState();
    const activeObjective = state.objectives.find((objective) => (
      objective.id === state.activeObjectiveId
    ));
    const plan = compileCurrentWorkspace(null, 1);

    expect(state.activeObjectiveId).not.toBe(originalTableObjectiveId);
    expect(state.objectives).toHaveLength(3);
    expect(activeObjective).toMatchObject({
      kind: "analyze_file_or_table",
      requiredContext: [expect.objectContaining({
        source: "files",
        status: "missing",
      })],
    });
    expect(plan.complexity.adaptations).toContain("ask_branch_choice");
  });
});
