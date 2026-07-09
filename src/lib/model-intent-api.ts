import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "@/lib/tauri";
import type {
  GenerateChunkPayload,
  GenerateSurfaceTextRequest,
  LocalIntentRefineRequest,
  LocalModelStatus,
  ModelIntentRefinement,
} from "@/types/model-intent";

export const defaultLocalModelStatus: LocalModelStatus = {
  provider: "ollama",
  reachable: false,
  baseUrl: "http://127.0.0.1:11434",
  models: [],
  preferredModel: null,
  generationReady: false,
  embeddingReady: false,
  message: "Local model status is available only inside the Tauri desktop runtime.",
};

/** Reachability + installed-model inventory of the local Ollama server. */
export async function loadLocalModelStatus(): Promise<LocalModelStatus> {
  if (!isTauriRuntime()) {
    return defaultLocalModelStatus;
  }

  return invoke<LocalModelStatus>("load_local_model_status");
}

/** Local (Ollama) voice-intent refinement. Soft-fails to deterministic routing. */
export async function refineIntentLocal(
  request: LocalIntentRefineRequest,
): Promise<ModelIntentRefinement> {
  if (!isTauriRuntime()) {
    return {
      status: "unavailable",
      provider: "ollama",
      model: request.model ?? "",
      routedUtterance: null,
      objectiveKind: "unknown",
      route: "unknown",
      confidence: 0,
      reason: "Local model routing is available only inside the Tauri desktop runtime.",
      latencyMs: null,
      warnings: ["Fell back to deterministic local routing."],
    };
  }

  return invoke<ModelIntentRefinement>("refine_intent_local", { request });
}

/** Starts a streaming local generation; chunks arrive via onGenerationChunk. */
export async function generateSurfaceText(request: GenerateSurfaceTextRequest): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("Local text generation is available only inside the Tauri desktop runtime.");
  }

  return invoke<void>("generate_surface_text", { request });
}

export async function cancelSurfaceGeneration(requestId: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }

  return invoke<void>("cancel_surface_generation", { requestId });
}

/** Subscribes to streamed generation chunks. Returns an unlisten function. */
export async function onGenerationChunk(
  handler: (payload: GenerateChunkPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => undefined;
  }

  return listen<GenerateChunkPayload>("ollama-generation-chunk", (event) => {
    handler(event.payload);
  });
}
