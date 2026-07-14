import { describe, expect, it } from "vitest";
import { regradeModelIntentResults } from "@/evals/regrade-model-intent-report";
import type { ModelIntentLiveCaseResult } from "@/evals/model-intent-live-types";

describe("model-intent report regrading", () => {
  it("preserves the runtime-budget gate when reparsing saved output", () => {
    const result: ModelIntentLiveCaseResult = {
      id: "unknown-01",
      groupId: "unknown-nonsense",
      category: "unknown",
      language: "en",
      passed: true,
      latencyMs: 15_001,
      loadDurationMs: null,
      promptTokens: null,
      outputTokens: null,
      rawContent: "",
      parsed: {
        routedUtterance: "Request clarification because no supported objective is identifiable.",
        objectiveKind: "unknown",
        route: "unknown",
        confidence: 0.2,
        reason: "The request is unsupported.",
        warnings: [],
      },
      failures: [],
    };

    const [regraded] = regradeModelIntentResults([result]);

    expect(regraded.passed).toBe(false);
    expect(regraded.failures).toContain("runtime: response exceeded 15000ms budget");
  });

  it("regrades stress-suite case ids against the selected frozen suite", () => {
    const result: ModelIntentLiveCaseResult = {
      id: "stress-ambiguity_unknown-make-it-happen-en",
      groupId: "stress-ambiguity_unknown-make-it-happen",
      category: "stress_ambiguity_unknown",
      language: "en",
      passed: false,
      latencyMs: 10,
      loadDurationMs: null,
      promptTokens: null,
      outputTokens: null,
      rawContent: "",
      parsed: null,
      failures: ["request: synthetic transport fixture"],
    };

    expect(regradeModelIntentResults([result], "stress")).toEqual([result]);
  });
});
