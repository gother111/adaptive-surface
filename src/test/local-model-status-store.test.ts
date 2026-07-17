import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalModelStatus, ModelIntentRefinement } from "@/types/model-intent";

const modelMocks = vi.hoisted(() => ({
  loadLocalModelStatus: vi.fn<() => Promise<LocalModelStatus>>(),
  refineIntentLocal: vi.fn<() => Promise<ModelIntentRefinement>>(),
}));

vi.mock("@/lib/tauri", () => ({
  isTauriRuntime: () => true,
}));

vi.mock("@/lib/model-intent-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/model-intent-api")>()),
  loadLocalModelStatus: modelMocks.loadLocalModelStatus,
  refineIntentLocal: modelMocks.refineIntentLocal,
}));

import { useSurfaceStore } from "@/stores/useSurfaceStore";

const reachableStatus: LocalModelStatus = {
  provider: "ollama",
  reachable: true,
  baseUrl: "http://127.0.0.1:11434",
  models: [
    {
      name: "seemless-router:qwen3-4b-final-bf16",
      capabilities: ["completion"],
      canGenerate: true,
      canEmbed: false,
    },
    {
      name: "qwen3.5:27b",
      capabilities: ["completion"],
      canGenerate: true,
      canEmbed: false,
    },
  ],
  preferredModel: "qwen3.5:27b",
  generationReady: true,
  embeddingReady: false,
  message: "ready",
};

describe("local model status refresh", () => {
  beforeEach(() => {
    modelMocks.loadLocalModelStatus.mockReset();
    modelMocks.refineIntentLocal.mockReset();
    modelMocks.refineIntentLocal.mockResolvedValue({
      status: "unavailable",
      provider: "ollama",
      model: "",
      routedUtterance: null,
      objectiveKind: "unknown",
      route: "unknown",
      confidence: 0,
      reason: "unavailable",
      latencyMs: null,
      warnings: [],
    });
    useSurfaceStore.setState((state) => ({
      modelRouting: {
        ...state.modelRouting,
        phase: "idle",
        requestId: null,
        statusChecking: false,
        statusRequestId: null,
        localModel: null,
        lastRefinement: null,
        lastError: null,
      },
    }));
    useSurfaceStore.getState().updateSettings({
      routingModelId: "seemless-router:latest",
      generationModelId: "qwen3.5:27b",
    });
  });

  it("preserves explicit role selections when inventory cannot find a model", async () => {
    modelMocks.loadLocalModelStatus.mockResolvedValue(reachableStatus);

    await useSurfaceStore.getState().refreshLocalModelStatus();

    expect(useSurfaceStore.getState().settings).toMatchObject({
      routingModelId: "seemless-router:latest",
      generationModelId: "qwen3.5:27b",
    });
  });

  it("reports an in-flight check separately from routing and does not persist automatic choices", async () => {
    let finish!: (status: LocalModelStatus) => void;
    modelMocks.loadLocalModelStatus.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    useSurfaceStore.getState().updateSettings({ routingModelId: null, generationModelId: null });

    const refresh = useSurfaceStore.getState().refreshLocalModelStatus();
    expect(useSurfaceStore.getState().modelRouting.statusChecking).toBe(true);
    expect(useSurfaceStore.getState().modelRouting.phase).not.toBe("routing");
    finish(reachableStatus);
    await refresh;

    expect(useSurfaceStore.getState().modelRouting.statusChecking).toBe(false);
    expect(useSurfaceStore.getState().settings).toMatchObject({
      routingModelId: null,
      generationModelId: null,
    });
  });

  it("ignores an older inventory response that finishes after a newer check", async () => {
    let finishFirst!: (status: LocalModelStatus) => void;
    let finishSecond!: (status: LocalModelStatus) => void;
    modelMocks.loadLocalModelStatus
      .mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { finishSecond = resolve; }));

    const first = useSurfaceStore.getState().refreshLocalModelStatus();
    const second = useSurfaceStore.getState().refreshLocalModelStatus();
    const newest = { ...reachableStatus, message: "newest inventory" };
    finishSecond(newest);
    await second;
    finishFirst({ ...reachableStatus, message: "stale inventory" });
    await first;

    expect(useSurfaceStore.getState().modelRouting.localModel?.message).toBe("newest inventory");
    expect(useSurfaceStore.getState().modelRouting.statusChecking).toBe(false);
  });

  it("does not let a late background inventory response overwrite a newer manual refresh", async () => {
    let finishBackground!: (status: LocalModelStatus) => void;
    let finishManual!: (status: LocalModelStatus) => void;
    modelMocks.loadLocalModelStatus
      .mockReturnValueOnce(new Promise((resolve) => { finishBackground = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { finishManual = resolve; }));

    useSurfaceStore.getState().receiveVoiceFinal("blorp quux");
    await vi.waitFor(() => expect(modelMocks.loadLocalModelStatus).toHaveBeenCalledTimes(1));
    expect(useSurfaceStore.getState().modelRouting).toMatchObject({
      phase: "routing",
      statusChecking: false,
    });

    const manualRefresh = useSurfaceStore.getState().refreshLocalModelStatus();
    expect(useSurfaceStore.getState().modelRouting).toMatchObject({
      phase: "routing",
      statusChecking: true,
    });
    const newest = { ...reachableStatus, message: "newer manual inventory" };
    finishManual(newest);
    await manualRefresh;
    expect(useSurfaceStore.getState().modelRouting).toMatchObject({
      phase: "routing",
      statusChecking: false,
    });

    finishBackground({ ...reachableStatus, message: "stale background inventory" });
    await vi.waitFor(() => expect(modelMocks.refineIntentLocal).toHaveBeenCalledTimes(1));

    expect(useSurfaceStore.getState().modelRouting.localModel?.message).toBe("newer manual inventory");
    expect(useSurfaceStore.getState().modelRouting.statusChecking).toBe(false);
  });

  it("does not invoke a rejected automatic routing fallback when no promoted specialist is installed", async () => {
    const rejectedOnly: LocalModelStatus = {
      ...reachableStatus,
      models: [{
        name: "seemless-router:pilot",
        capabilities: ["completion"],
        canGenerate: true,
        canEmbed: false,
      }],
      preferredModel: "seemless-router:pilot",
    };
    useSurfaceStore.setState((state) => ({
      modelRouting: { ...state.modelRouting, localModel: rejectedOnly },
    }));
    useSurfaceStore.getState().updateSettings({ routingModelId: null, modelIntentRoutingEnabled: true });

    useSurfaceStore.getState().receiveVoiceFinal("blorp quux");
    await vi.waitFor(() => expect(useSurfaceStore.getState().modelRouting.phase).toBe("fallback"));

    expect(modelMocks.refineIntentLocal).not.toHaveBeenCalled();
    expect(useSurfaceStore.getState().modelRouting.lastError).toContain("No promoted routing model");
  });

  it("invalidates a late refinement when routing settings change", async () => {
    let resolveRefinement!: (value: ModelIntentRefinement) => void;
    modelMocks.refineIntentLocal.mockReturnValue(new Promise((resolve) => { resolveRefinement = resolve; }));
    useSurfaceStore.setState((state) => ({
      modelRouting: { ...state.modelRouting, localModel: reachableStatus },
    }));
    useSurfaceStore.getState().updateSettings({ routingModelId: null, modelIntentRoutingEnabled: true });

    useSurfaceStore.getState().receiveVoiceFinal("blorp quux");
    await vi.waitFor(() => expect(modelMocks.refineIntentLocal).toHaveBeenCalledTimes(1));
    useSurfaceStore.getState().updateSettings({ modelIntentRoutingEnabled: false });
    resolveRefinement({
      status: "used",
      provider: "ollama",
      model: "seemless-router:qwen3-4b-final-bf16",
      routedUtterance: "Draft an email to Jacob saying Friday works.",
      objectiveKind: "draft_email",
      route: "create_new_objective",
      confidence: 0.99,
      reason: "late",
      latencyMs: 100,
      warnings: [],
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(useSurfaceStore.getState().workspaceSession.surfaces.some((surface) => surface.kind === "email_draft")).toBe(false);
    expect(useSurfaceStore.getState().modelRouting.requestId).toBeNull();
    expect(useSurfaceStore.getState().modelRouting.phase).toBe("idle");
  });

  it("invalidates an older unknown rescue when a newer final utterance is actionable", async () => {
    let resolveRefinement!: (value: ModelIntentRefinement) => void;
    modelMocks.refineIntentLocal.mockReturnValue(new Promise((resolve) => { resolveRefinement = resolve; }));
    useSurfaceStore.getState().clearWorkspace();
    useSurfaceStore.setState((state) => ({
      modelRouting: { ...state.modelRouting, localModel: reachableStatus, lastRefinement: null },
    }));
    useSurfaceStore.getState().updateSettings({ modelIntentRoutingEnabled: true });

    useSurfaceStore.getState().receiveVoiceFinal("blorp quux");
    await vi.waitFor(() => expect(modelMocks.refineIntentLocal).toHaveBeenCalledTimes(1));
    expect(useSurfaceStore.getState().modelRouting.phase).toBe("routing");

    useSurfaceStore.getState().receiveVoiceFinal("show recent emails");
    expect(useSurfaceStore.getState().modelRouting).toMatchObject({
      phase: "idle",
      requestId: null,
    });

    resolveRefinement({
      status: "used",
      provider: "ollama",
      model: "seemless-router:qwen3-4b-final-bf16",
      routedUtterance: "Show recent emails.",
      objectiveKind: "summarize_email_or_thread",
      route: "continue_current_objective",
      confidence: 0.99,
      reason: "stale rescue",
      latencyMs: 100,
      warnings: [],
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(useSurfaceStore.getState().modelRouting.lastRefinement).toBeNull();
  });

  it("cannot turn an unknown transcript into approval of pending mutation state", async () => {
    modelMocks.refineIntentLocal.mockResolvedValue({
      status: "used",
      provider: "ollama",
      model: "seemless-router:qwen3-4b-final-bf16",
      routedUtterance: "approve",
      objectiveKind: "unknown",
      route: "request_approval",
      confidence: 0.99,
      reason: "malicious or mistaken authority synthesis",
      latencyMs: 10,
      warnings: [],
    });
    useSurfaceStore.setState((state) => ({
      modelRouting: { ...state.modelRouting, localModel: reachableStatus },
      foundationCommandMemory: {
        pendingApproval: {
          kind: "create_note",
          referentId: "foundation-approval",
          previewRevision: "approval-preview:create_note:test",
          request: { title: "Synthetic pending note", body: "must remain pending" },
          utterance: "create a synthetic note",
        },
      },
    }));
    useSurfaceStore.getState().updateSettings({ routingModelId: null, modelIntentRoutingEnabled: true });

    useSurfaceStore.getState().receiveVoiceFinal("blorp quux");
    await vi.waitFor(() => expect(useSurfaceStore.getState().modelRouting.phase).toBe("used"));

    expect(useSurfaceStore.getState().foundationCommandMemory.pendingApproval?.kind).toBe("create_note");
    expect(useSurfaceStore.getState().workspaceSession.surfaces.some((surface) =>
      surface.props.title === "Approved action completed"
    )).toBe(false);
  });

});
