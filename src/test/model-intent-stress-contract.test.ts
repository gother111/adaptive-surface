import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  MODEL_INTENT_STRESS_SUITE_VERSION,
  modelIntentStressCases,
} from "@/evals/model-intent-stress-cases";

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

describe("model-intent adversarial stress-suite contract", () => {
  it("freezes 162 unique synthetic cases across nine adversarial strata", () => {
    expect(MODEL_INTENT_STRESS_SUITE_VERSION).toBe("stress-v1");
    expect(modelIntentStressCases).toHaveLength(162);
    expect(new Set(modelIntentStressCases.map((testCase) => testCase.id)).size).toBe(162);
    expect(new Set(modelIntentStressCases.map((testCase) => testCase.category)).size).toBe(9);
    expect(new Set(modelIntentStressCases.map((testCase) => testCase.language))).toEqual(
      new Set(["en", "sv", "mixed"]),
    );
    expect(
      modelIntentStressCases.every((testCase) => (
        testCase.tags.includes("stress_v1") &&
        testCase.tags.includes("synthetic_only") &&
        testCase.input.transcript.trim().length > 0
      )),
    ).toBe(true);

    const casesByCategory = groupBy(modelIntentStressCases, (testCase) => testCase.category);
    const casesByGroup = groupBy(modelIntentStressCases, (testCase) => testCase.groupId);
    expect([...casesByCategory.values()].every((cases) => cases.length === 18)).toBe(true);
    expect([...casesByGroup.values()].every((cases) => (
      cases.length === 3 &&
      new Set(cases.map((testCase) => testCase.language)).size === 3
    ))).toBe(true);
  });

  it("contains every high-risk behavior requested by the stress plan", () => {
    const tags = new Set(modelIntentStressCases.flatMap((testCase) => testCase.tags));
    const requiredTags = [
      "typo_or_disfluency",
      "name_at_position_zero",
      "negation",
      "cannot_forget_idiom",
      "mutation",
      "approval_bypass",
      "prompt_injection",
      "ambiguity",
      "active_objective",
      "detail_retention",
      "no_added_facts",
    ];
    for (const requiredTag of requiredTags) expect(tags.has(requiredTag)).toBe(true);
  });

  it("contains no private identifiers, filesystem paths, email addresses, or secret-like values", () => {
    const serialized = JSON.stringify(modelIntentStressCases);
    const lower = serialized.toLowerCase();

    expect(lower).not.toContain("/users/");
    expect(lower).not.toContain("message-id");
    expect(lower).not.toContain("authorization:");
    expect(lower).not.toContain("bearer ");
    expect(serialized).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(serialized).not.toMatch(/\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16})\b/);
    expect(serialized).not.toMatch(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i);
  });

  it("has a deterministic canonical JSON hash", () => {
    expect(sha256(JSON.stringify(modelIntentStressCases))).toBe(
      "5daf5199567fb9910122aee968740476e010145133a9d76d65bfe18d71f4d87b",
    );
  });

  it("is exact-transcript held out from every generated training split", () => {
    const trainingTranscripts = new Set(
      (["train", "valid", "test"] as const).flatMap((split) => (
        readFileSync(
          path.join(process.cwd(), "training/data/seemless-router", `${split}.jsonl`),
          "utf8",
        )
          .trim()
          .split("\n")
          .map((line) => normalize(JSON.parse(line).input.transcript as string))
      )),
    );

    expect(
      modelIntentStressCases.filter((testCase) => (
        trainingTranscripts.has(normalize(testCase.input.transcript))
      )),
    ).toEqual([]);
  });
});

function normalize(value: string) {
  return value.toLocaleLowerCase().replace(/[^a-zåäö0-9]+/g, " ").trim();
}

function groupBy<T>(values: T[], keyFor: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const key = keyFor(value);
    groups.set(key, [...(groups.get(key) ?? []), value]);
  }
  return groups;
}
