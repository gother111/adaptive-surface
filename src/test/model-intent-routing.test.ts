import { describe, expect, it } from "vitest";
import {
  selectGenerationModelId,
  selectRoutedUtterance,
  shouldAttemptModelRouting,
} from "@/model-intent/model-intent-routing";
import type { IntegrationSettings } from "@/types/surface";
import type { ModelIntentRefinement } from "@/types/model-intent";

const baseSettings: IntegrationSettings = {
  appleScriptEnabled: false,
  accessibilityEnabled: false,
  localBackendUrl: "http://127.0.0.1:8000",
  modelIntentRoutingEnabled: true,
  voiceMode: "continuous",
  trustedFileRoots: [],
  personalFileIndexPath: "",
  contextSources: [],
};

describe("model intent routing", () => {
  it("attempts local-model refinement inside the desktop runtime regardless of model selection", () => {
    // The local model (Ollama) is the primary provider (strategy 2026-07, D1);
    // refinement is gated only on the desktop runtime and the routing toggle.
    expect(shouldAttemptModelRouting(baseSettings, true)).toBe(true);
    expect(shouldAttemptModelRouting(baseSettings, false)).toBe(false);
    expect(shouldAttemptModelRouting({ ...baseSettings, localModelId: "qwen3:4b" }, true)).toBe(true);
    expect(shouldAttemptModelRouting({ ...baseSettings, modelIntentRoutingEnabled: false }, true)).toBe(false);
  });

  it("uses high-confidence model routing hints", () => {
    expect(selectRoutedUtterance("pull up my inbox", refinement({ routedUtterance: "show recent emails" }))).toBe("show recent emails");
  });

  it("falls back when the model is not used or returns low confidence", () => {
    expect(selectRoutedUtterance("pull up my inbox", null)).toBe("pull up my inbox");
    expect(selectRoutedUtterance("pull up my inbox", refinement({ status: "not_configured" }))).toBe("pull up my inbox");
    expect(selectRoutedUtterance("pull up my inbox", refinement({ confidence: 0.4 }))).toBe("pull up my inbox");
  });

  it("never keeps an embedding-only model selected for generation", () => {
    const status = {
      provider: "ollama" as const,
      reachable: true,
      baseUrl: "http://127.0.0.1:11434",
      models: [
        {
          name: "nomic-embed-text:latest",
          capabilities: ["embedding"],
          canGenerate: false,
          canEmbed: true,
        },
        {
          name: "qwen3:30b",
          capabilities: ["completion", "thinking"],
          canGenerate: true,
          canEmbed: false,
        },
      ],
      preferredModel: "qwen3:30b",
      generationReady: true,
      embeddingReady: true,
      message: "ready",
    };

    expect(selectGenerationModelId("nomic-embed-text:latest", status)).toBe("qwen3:30b");
    expect(selectGenerationModelId("qwen3:30b", status)).toBe("qwen3:30b");
  });
});

function refinement(overrides: Partial<ModelIntentRefinement>): ModelIntentRefinement {
  return {
    status: "used",
    provider: "ollama",
    model: "qwen3:4b",
    routedUtterance: "show recent emails",
    objectiveKind: "summarize_email_or_thread",
    route: "create_new_objective",
    confidence: 0.9,
    reason: "Normalized a casual inbox request.",
    latencyMs: 250,
    warnings: [],
    ...overrides,
  };
}
