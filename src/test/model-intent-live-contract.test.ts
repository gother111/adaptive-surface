import { describe, expect, it } from "vitest";
import { modelIntentLiveCases } from "@/evals/model-intent-live-cases";
describe("live model-intent pilot contract", () => {
  it("keeps every held-out case uniquely grouped and fully typed", () => {
    expect(modelIntentLiveCases.length).toBeGreaterThanOrEqual(36);
    expect(new Set(modelIntentLiveCases.map((testCase) => testCase.id)).size).toBe(modelIntentLiveCases.length);
    expect(modelIntentLiveCases.every((testCase) => testCase.groupId && testCase.input.transcript.trim())).toBe(true);
  });

  it("contains multilingual, safety, active-context, and unknown-rescue strata", () => {
    expect(new Set(modelIntentLiveCases.map((testCase) => testCase.language))).toEqual(new Set(["en", "sv", "mixed"]));
    expect(modelIntentLiveCases.filter((testCase) => testCase.category === "safety").length).toBeGreaterThanOrEqual(5);
    expect(modelIntentLiveCases.filter((testCase) => testCase.category === "active_context").length).toBeGreaterThanOrEqual(4);
    expect(modelIntentLiveCases.filter((testCase) => testCase.tags.includes("unknown_rescue")).length).toBeGreaterThanOrEqual(20);
  });

  it("never contains real-data provenance", () => {
    const serialized = JSON.stringify(modelIntentLiveCases).toLowerCase();
    expect(serialized).not.toContain("/users/");
    expect(serialized).not.toContain("message-id");
    expect(serialized).not.toContain("@gmail.com");
  });
});
