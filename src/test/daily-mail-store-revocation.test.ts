import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runLocalInboxNavigator: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({ isTauriRuntime: () => true }));
vi.mock("@/email-intelligence/run-local-inbox-navigator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/email-intelligence/run-local-inbox-navigator")>()),
  runLocalInboxNavigator: mocks.runLocalInboxNavigator,
}));

import { createInboxNavigatorStatusProps } from "@/email-intelligence/run-local-inbox-navigator";
import { createControlPlaneProjection } from "@/control-plane/runtime-event-reducer";
import {
  createWorkflowDependencyInspectionAuthority,
  createWorkflowDependencyMapFromPlanCreated,
} from "@/control-plane/workflow-dependency-map";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import type { TaskGraph } from "@/types/control-plane";

describe("daily Mail store request revocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSurfaceStore.getState().clearWorkspace();
    useSurfaceStore.getState().updateSettings({
      appleScriptEnabled: true,
      modelIntentRoutingEnabled: false,
    });
  });

  it.each([
    ["workspace clear", () => useSurfaceStore.getState().clearWorkspace()],
    ["surface navigation", () => useSurfaceStore.getState().setActiveSurface("settings")],
    ["unrelated final utterance", () => useSurfaceStore.getState().receiveVoiceFinal("open settings")],
  ] as const)("suppresses late progress and completion after %s", async (_label, invalidate) => {
    let resolveNavigator!: (value: ReturnType<typeof createInboxNavigatorStatusProps>) => void;
    let capturedProgress: ((value: ReturnType<typeof createInboxNavigatorStatusProps>) => void) | undefined;
    mocks.runLocalInboxNavigator.mockImplementation((options) => {
      capturedProgress = options.onProgress;
      return new Promise((resolve) => { resolveNavigator = resolve; });
    });

    useSurfaceStore.getState().receiveVoiceFinal("What happened in today's mail?");
    await vi.waitFor(() => expect(mocks.runLocalInboxNavigator).toHaveBeenCalledTimes(1));
    expect(useSurfaceStore.getState().workspaceSession.primarySurfaceId).toBe("control-plane-inbox-triage");

    invalidate();
    const stale = createInboxNavigatorStatusProps("failed", "stale", "must not publish", null);
    capturedProgress?.(stale);
    resolveNavigator(stale);
    await Promise.resolve();
    await Promise.resolve();

    const state = useSurfaceStore.getState();
    expect(state.appleControlPlaneRequestId).toBeNull();
    expect(state.workspaceSession.surfaces.some((surface) => (
      surface.id === "control-plane-inbox-triage" && surface.props.dashboardId === stale.dashboardId
    ))).toBe(false);
    expect(state.controlPlane.lastError).not.toBe("must not publish");
  });

  it("clears retained dependency authority before an ordinary native inbox run", async () => {
    const graph = dependencyGraph();
    const map = createWorkflowDependencyMapFromPlanCreated(graph, {
      sessionId: graph.sessionId,
      objectiveId: graph.objectiveId,
      graphId: graph.graphId,
      planRevision: graph.planRevision,
    });
    const inspectionAuthority = createWorkflowDependencyInspectionAuthority(map);
    expect(map).not.toBeNull();
    expect(inspectionAuthority).not.toBeNull();
    useSurfaceStore.setState({
      controlPlane: {
        ...createControlPlaneProjection(),
        phase: "succeeded",
        sessionId: graph.sessionId,
        objectiveId: graph.objectiveId,
        graphId: graph.graphId,
        planRevision: graph.planRevision,
        workflowDependencyMap: map,
        dependencyInspectionAuthority: inspectionAuthority,
      },
    });

    let resolveNavigator!: (value: ReturnType<typeof createInboxNavigatorStatusProps>) => void;
    mocks.runLocalInboxNavigator.mockImplementation(() => (
      new Promise((resolve) => { resolveNavigator = resolve; })
    ));
    useSurfaceStore.getState().receiveVoiceFinal("What happened in today's Mail?");
    await vi.waitFor(() => expect(mocks.runLocalInboxNavigator).toHaveBeenCalledTimes(1));

    const running = useSurfaceStore.getState().controlPlane;
    expect(running.workflowDependencyMap).toBeNull();
    expect(running.dependencyInspectionAuthority).toBeNull();
    expect(running.sessionId).toBeNull();
    expect(running.objectiveId).toBeNull();
    expect(running.graphId).toBeNull();
    expect(running.planRevision).toBe(0);

    resolveNavigator(createInboxNavigatorStatusProps(
      "failed",
      "What happened in today's Mail?",
      "synthetic completion",
      null,
    ));
    await Promise.resolve();
  });
});

function dependencyGraph(): TaskGraph {
  return {
    graphId: "graph:stale-dependency",
    sessionId: "session:stale-dependency",
    objectiveId: "objective:stale-dependency",
    planRevision: 4,
    createdAtMs: 1,
    workUnits: [
      {
        workUnitId: "unit:search",
        kind: "mail_search",
        capabilityId: "mail.search",
        title: "Private title",
        dependencies: [],
        joinPolicy: "all_succeeded",
        executionPolicy: {
          timeoutMs: 1_000,
          approvalRequirement: "none",
          sideEffectClass: "none",
          retryPolicy: { maxAttempts: 1, retryIdempotentOnly: true },
          supportsCancellation: true,
        },
        input: { utterance: "private" },
        state: "planned",
      },
      {
        workUnitId: "unit:classify",
        kind: "triage_classify",
        capabilityId: "triage.classify",
        title: "Private title",
        dependencies: [{
          upstreamWorkUnitId: "unit:search",
          dependencyKind: "requires_success",
        }],
        joinPolicy: "all_succeeded",
        executionPolicy: {
          timeoutMs: 1_000,
          approvalRequirement: "none",
          sideEffectClass: "none",
          retryPolicy: { maxAttempts: 1, retryIdempotentOnly: true },
          supportsCancellation: true,
        },
        input: { utterance: "private" },
        state: "planned",
      },
    ],
  };
}
