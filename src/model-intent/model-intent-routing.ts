import type { IntegrationSettings } from "@/types/surface";
import type { LocalModelStatus, ModelIntentRefinement } from "@/types/model-intent";

const MIN_CONFIDENCE_FOR_ROUTING = 0.52;
const MAX_ROUTED_UTTERANCE_LENGTH = 700;

// The local model (Ollama) is the only model provider. Refinement never blocks
// routing because deterministic routing always runs first (D6).
export function shouldAttemptModelRouting(settings: IntegrationSettings, isDesktopRuntime: boolean) {
  return isDesktopRuntime && settings.modelIntentRoutingEnabled;
}

export function selectRoutedUtterance(original: string, refinement: ModelIntentRefinement | null) {
  if (!refinement || refinement.status !== "used") {
    return original;
  }

  const routed = refinement.routedUtterance?.trim();
  if (!routed || routed.length > MAX_ROUTED_UTTERANCE_LENGTH) {
    return original;
  }

  if (refinement.confidence < MIN_CONFIDENCE_FOR_ROUTING) {
    return original;
  }

  return routed;
}

export function selectGenerationModelId(
  selectedModelId: string | null | undefined,
  status: LocalModelStatus,
): string | null {
  if (
    selectedModelId &&
    status.models.some((model) => model.name === selectedModelId && model.canGenerate)
  ) {
    return selectedModelId;
  }
  return status.preferredModel;
}
