import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "@/lib/tauri";
import type {
  AssessEmailBatchRequestV1,
  AssessEmailBatchResponseV1,
  ClassifyMailTopicsRequestV1,
  ClassifyMailTopicsResponseV1,
  GenerateChunkPayload,
  GenerateSurfaceTextRequest,
  LocalIntentRefineRequest,
  LocalModelStatus,
  ModelIntentRefinement,
  SynthesizeDailyMailRequestV1,
  SynthesizeDailyMailResponseV1,
} from "@/types/model-intent";

export const DAILY_MAIL_SYNTHESIS_MODEL_ID = "qwen3.5:27b" as const;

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

/** Local-only email assessment. Raw email data is sent only to Ollama on localhost. */
export async function assessEmailBatchLocal(
  request: AssessEmailBatchRequestV1,
): Promise<AssessEmailBatchResponseV1> {
  if (!isTauriRuntime()) {
    return {
      schema: "seemless.email_assessment.v1",
      status: "unavailable",
      provider: "ollama",
      model: request.model ?? "",
      assessments: [],
      warnings: ["Local email assessment is available only inside the Tauri desktop runtime."],
      latencyMs: 0,
      calibratedConfidenceAvailable: false,
    };
  }
  return invoke<AssessEmailBatchResponseV1>("assess_email_batch_local", { request });
}

/**
 * One bounded, presentation-only Qwen 27B review over one already-authorized
 * Mail thread. The caller isolates threads and may keep the model warm between
 * reviews. It cannot read Mail, change scope, or execute actions.
 */
export async function synthesizeDailyMailLocal(
  request: SynthesizeDailyMailRequestV1,
): Promise<SynthesizeDailyMailResponseV1> {
  if (!isTauriRuntime()) {
    return {
      schema: "seemless.daily_mail_synthesis.v1",
      requestId: request.requestId,
      status: "unavailable",
      provider: "ollama",
      model: DAILY_MAIL_SYNTHESIS_MODEL_ID,
      synthesis: null,
      warnings: ["Daily Mail synthesis is available only inside the Tauri desktop runtime."],
      latencyMs: 0,
    };
  }
  return invoke<SynthesizeDailyMailResponseV1>("synthesize_daily_mail_local", { request });
}

/** Local-only topic classification. Raw email excerpts stay on localhost. */
export async function classifyMailTopicsLocal(
  request: ClassifyMailTopicsRequestV1,
): Promise<ClassifyMailTopicsResponseV1> {
  if (!isTauriRuntime()) {
    return {
      schema: "seemless.mail_topic_relevance.v1",
      status: "unavailable",
      provider: "ollama",
      model: request.model ?? "",
      classifications: [],
      warnings: ["Local Mail topic classification is available only inside the Tauri desktop runtime."],
      latencyMs: 0,
      calibratedConfidenceAvailable: false,
    };
  }
  return invoke<ClassifyMailTopicsResponseV1>("classify_mail_topics_local", { request });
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
