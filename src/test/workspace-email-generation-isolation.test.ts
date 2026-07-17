import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalModelStatus } from "@/types/model-intent";

const generationMocks = vi.hoisted(() => ({
  starts: [] as Array<{
    request: { surfaceId: string };
    callbacks: {
      applyBody: (surfaceId: string, body: string, streaming: boolean) => void;
      setPhase: (phase: "streaming" | "idle" | "error", error?: string) => void;
    };
  }>,
  startEmailGeneration: vi.fn((
    request: { surfaceId: string },
    callbacks: {
      applyBody: (surfaceId: string, body: string, streaming: boolean) => void;
      setPhase: (phase: "streaming" | "idle" | "error", error?: string) => void;
    },
  ) => {
    generationMocks.starts.push({ request, callbacks });
    return Promise.resolve();
  }),
}));

vi.mock("@/lib/tauri", () => ({
  isTauriRuntime: () => true,
}));

vi.mock("@/agents/email-draft-generator", () => ({
  isGenerationSafeUtterance: () => true,
  startEmailGeneration: generationMocks.startEmailGeneration,
}));

import { useSurfaceStore } from "@/stores/useSurfaceStore";
import {
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  readWorkspaceEmailDraftSurfacePropsV1,
} from "@/workspace/email-draft-contract";

const GENERATION_MODEL_ID = "qwen3.5:27b";
const reachableStatus: LocalModelStatus = {
  provider: "ollama",
  reachable: true,
  baseUrl: "http://127.0.0.1:11434",
  models: [{
    name: GENERATION_MODEL_ID,
    capabilities: ["completion"],
    canGenerate: true,
    canEmbed: false,
  }],
  preferredModel: GENERATION_MODEL_ID,
  generationReady: true,
  embeddingReady: false,
  message: "ready",
};

function startDraftGeneration(utterance: string) {
  const previousCount = generationMocks.starts.length;
  useSurfaceStore.getState().receiveVoiceFinal(utterance);
  expect(generationMocks.starts).toHaveLength(previousCount + 1);
  return generationMocks.starts[previousCount]!;
}

function readDraftSnapshot() {
  const state = useSurfaceStore.getState();
  const surface = state.workspaceSession.surfaces.find(
    (candidate) => candidate.id === WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  );
  const props = readWorkspaceEmailDraftSurfacePropsV1(surface?.props);
  if (!props) throw new Error("Expected a V1 workspace email draft.");
  return { state, surface: surface!, props };
}

function expectLateCallbacksToBeIgnored(
  generation: (typeof generationMocks.starts)[number],
  body = "Late body from draft A",
) {
  const beforeLateBody = useSurfaceStore.getState();
  generation.callbacks.applyBody(WORKSPACE_EMAIL_DRAFT_SURFACE_ID, body, false);
  expect(useSurfaceStore.getState()).toBe(beforeLateBody);

  generation.callbacks.setPhase("error", "Late phase from draft A");
  expect(useSurfaceStore.getState()).toBe(beforeLateBody);
}

describe("workspace email-generation isolation", () => {
  beforeEach(() => {
    generationMocks.starts.length = 0;
    generationMocks.startEmailGeneration.mockClear();
    useSurfaceStore.getState().clearWorkspace();
    useSurfaceStore.setState((state) => ({
      settings: {
        ...state.settings,
        appleScriptEnabled: false,
        modelIntentRoutingEnabled: false,
        generationModelId: GENERATION_MODEL_ID,
      },
      modelRouting: {
        ...state.modelRouting,
        phase: "idle",
        requestId: null,
        localModel: reachableStatus,
        lastError: null,
      },
      emailGeneration: { phase: "idle", error: null },
    }));
  });

  it("drops draft-A callbacks after a newer final utterance with the same routing identity", () => {
    const draftA = startDraftGeneration("Write an email to Alice saying the review is Friday.");
    const snapshotA = readDraftSnapshot();

    useSurfaceStore.getState().receiveVoiceFinal("Continue.");
    expect(generationMocks.starts).toHaveLength(1);
    const snapshotB = readDraftSnapshot();
    expect(snapshotB.state.workspaceGeneration).toBe(snapshotA.state.workspaceGeneration);
    expect(snapshotB.state.workspaceSession.id).toBe(snapshotA.state.workspaceSession.id);
    expect(snapshotB.surface.id).toBe(snapshotA.surface.id);
    expect(snapshotB.props.contentRevision).toBe(snapshotA.props.contentRevision);

    expectLateCallbacksToBeIgnored(draftA);
    expect(readDraftSnapshot().props.body).toBe(snapshotB.props.body);
  });

  it("drops draft-A callbacks after clear and a new context reuse the fixed ID and revision", () => {
    const draftA = startDraftGeneration("Write an email to Alice saying context A is ready.");
    const snapshotA = readDraftSnapshot();

    useSurfaceStore.getState().receiveVoiceFinal("Clear workspace.");
    startDraftGeneration("Write an email to Bob saying context B is ready.");
    const snapshotB = readDraftSnapshot();
    expect(snapshotB.state.workspaceGeneration).toBeGreaterThan(snapshotA.state.workspaceGeneration);
    expect(snapshotB.state.workspaceSession.id).toBe(snapshotA.state.workspaceSession.id);
    expect(snapshotB.surface.id).toBe(snapshotA.surface.id);
    expect(snapshotB.props.contentRevision).toBe(snapshotA.props.contentRevision);

    expectLateCallbacksToBeIgnored(draftA);
    expect(readDraftSnapshot().props.body).toBe(snapshotB.props.body);
  });

  it("binds callbacks to the originating workspace-session identity", () => {
    const draftA = startDraftGeneration("Write an email to Alice saying the session is ready.");
    const snapshotA = readDraftSnapshot();

    useSurfaceStore.setState({
      workspaceSession: {
        ...snapshotA.state.workspaceSession,
        id: "workspace-session-resumed",
      },
      emailGeneration: { phase: "idle", error: null },
    });
    const resumed = readDraftSnapshot();
    expect(resumed.state.workspaceGeneration).toBe(snapshotA.state.workspaceGeneration);
    expect(resumed.surface.id).toBe(snapshotA.surface.id);
    expect(resumed.props.contentRevision).toBe(snapshotA.props.contentRevision);

    expectLateCallbacksToBeIgnored(draftA);
    expect(readDraftSnapshot().props.body).toBe(resumed.props.body);
  });
});
