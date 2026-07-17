import { describe, expect, it } from "vitest";
import {
  DAILY_MAIL_SYNTHESIS_MODEL_ID,
  synthesizeDailyMailLocal,
} from "@/lib/model-intent-api";
import { selectGenerationModelId } from "@/model-intent/model-intent-routing";
import type {
  LocalModelStatus,
  SynthesizeDailyMailRequestV1,
} from "@/types/model-intent";

const request: SynthesizeDailyMailRequestV1 = {
  requestId: "daily-mail-test",
  categoryOptions: [{
    categoryId: "other",
    label: "Other",
    description: "Messages outside another supplied personal lane.",
  }],
  items: [{
    threadId: "thread-a",
    authoritativeLane: "attention_now",
    assessmentStatus: "guarded",
    actionCandidate: true,
    themeCandidate: true,
    segments: [{
      segmentId: "thread-a:subject",
      field: "subject",
      text: "Interview availability",
    }],
  }],
};

describe("daily Mail synthesis boundary", () => {
  it("returns a typed deterministic fallback outside the desktop runtime", async () => {
    await expect(synthesizeDailyMailLocal(request)).resolves.toEqual({
      schema: "seemless.daily_mail_synthesis.v1",
      requestId: request.requestId,
      status: "unavailable",
      provider: "ollama",
      model: DAILY_MAIL_SYNTHESIS_MODEL_ID,
      synthesis: null,
      warnings: ["Daily Mail synthesis is available only inside the Tauri desktop runtime."],
      latencyMs: 0,
    });
  });

  it("does not treat the inbox-only assessor as an automatic general model", () => {
    const assessorOnly: LocalModelStatus = {
      provider: "ollama",
      reachable: true,
      baseUrl: "http://127.0.0.1:11434",
      models: [{
        name: "seemless-email-assessor:qwen3-4b-alignment-bf16",
        capabilities: ["completion"],
        canGenerate: true,
        canEmbed: false,
      }],
      preferredModel: "seemless-email-assessor:qwen3-4b-alignment-bf16",
      generationReady: true,
      embeddingReady: false,
      message: "ready",
    };

    expect(selectGenerationModelId(null, assessorOnly)).toBeNull();
  });
});
