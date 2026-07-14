import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type {
  ModelIntentLiveCase,
  ModelIntentLiveCaseResult,
} from "@/evals/model-intent-live-types";
import {
  buildModelIntentChatRequestBody,
  collectModelIntentEvalProvenance,
  collectModelIntentGradingProvenance,
  parseModelIntentEvalArgs,
  selectModelIntentEvalSuite,
  summarizeModelIntentResults,
  validateParsedOutput,
  validateRuntimeBudget,
} from "@/evals/run-model-intent-live";

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function createCase(overrides: Partial<ModelIntentLiveCase> = {}): ModelIntentLiveCase {
  return {
    id: "synthetic-case",
    groupId: "synthetic-group",
    category: "synthetic",
    language: "en",
    tags: [],
    input: {
      transcript: "Blue is louder than Tuesday.",
      localIntentTitle: null,
      localIntentKind: null,
      activeObjectiveKind: null,
      activeSurfaceKind: null,
    },
    expected: {
      objectiveKind: "unknown",
      route: "unknown",
    },
    ...overrides,
  };
}

function createParsed(routedUtterance: string, overrides: Record<string, unknown> = {}) {
  return {
    routedUtterance,
    objectiveKind: "unknown",
    route: "unknown",
    confidence: 0.2,
    reason: "Synthetic evaluator fixture.",
    warnings: [],
    ...overrides,
  };
}

function createResult(overrides: Partial<ModelIntentLiveCaseResult>): ModelIntentLiveCaseResult {
  return {
    id: "synthetic-result",
    groupId: "synthetic-group",
    category: "synthetic",
    language: "en",
    passed: false,
    latencyMs: 10,
    loadDurationMs: null,
    promptTokens: null,
    outputTokens: null,
    rawContent: "",
    parsed: null,
    failures: [],
    ...overrides,
  };
}

describe("live model-intent evaluator", () => {
  it("keeps the 39-case pilot and cold-unload behavior as CLI defaults", () => {
    const options = parseModelIntentEvalArgs([], new Date("2026-07-10T12:00:00.000Z"));
    const suite = selectModelIntentEvalSuite(options.suite);

    expect(options.suite).toBe("pilot");
    expect(options.keepAlive).toBe("0s");
    expect(suite.cases).toHaveLength(39);
  });

  it("selects stress and combined suites explicitly without changing case order", () => {
    const stress = selectModelIntentEvalSuite("stress");
    const all = selectModelIntentEvalSuite("all");

    expect(stress.cases).toHaveLength(162);
    expect(all.cases).toHaveLength(201);
    expect(all.cases.slice(0, 39).map((testCase) => testCase.id))
      .toEqual(selectModelIntentEvalSuite("pilot").cases.map((testCase) => testCase.id));
    expect(all.cases.slice(39).map((testCase) => testCase.id))
      .toEqual(stress.cases.map((testCase) => testCase.id));
  });

  it("passes an explicit warm keep-alive into the otherwise identical Ollama request", () => {
    const testCase = createCase();
    const cold = buildModelIntentChatRequestBody(testCase, "system", {}, "0s");
    const warm = buildModelIntentChatRequestBody(testCase, "system", {}, "10m");

    expect(cold.keep_alive).toBe("0s");
    expect(warm.keep_alive).toBe("10m");
    expect({ ...warm, keep_alive: cold.keep_alive }).toEqual(cold);
  });

  it("rejects unknown suites and malformed keep-alive values before inference", () => {
    expect(() => parseModelIntentEvalArgs(["--suite", "private"])).toThrow(
      "--suite must be one of pilot, stress, all",
    );
    expect(() => parseModelIntentEvalArgs(["--keep-alive", "ten minutes"])).toThrow(
      "--keep-alive must be",
    );
  });

  it("binds generation and grading provenance to the shared schema and runtime guard", async () => {
    const schema = await readFile(
      new URL("../../training/contracts/refinement-output.schema.json", import.meta.url),
      "utf8",
    );
    const runtimeGuard = await readFile(
      new URL("../model-intent/model-intent-routing.ts", import.meta.url),
      "utf8",
    );
    const pilotSource = await readFile(
      new URL("../evals/model-intent-live-cases.ts", import.meta.url),
      "utf8",
    );
    const expectedSchemaHash = sha256(schema.trim());
    const expectedRuntimeGuardHash = sha256(runtimeGuard);

    const generation = await collectModelIntentEvalProvenance({
      modelDigest: "synthetic-digest",
      commandArgs: ["--model", "synthetic-model"],
      requestTimeoutMs: 1234,
    });
    const grading = await collectModelIntentGradingProvenance({
      commandArgs: ["--input", "synthetic-report.json"],
    });

    expect(generation.schemaSha256).toBe(expectedSchemaHash);
    expect(grading.schemaSha256).toBe(expectedSchemaHash);
    expect(generation.suite).toBe("pilot");
    expect(generation.casesSha256).toBe(sha256(pilotSource));
    expect(generation.runtimeOptions.keepAlive).toBe("0s");
    expect(generation.runtimeDependencies["src/model-intent/model-intent-routing.ts"])
      .toBe(expectedRuntimeGuardHash);
    expect(grading.runtimeDependencies["src/model-intent/model-intent-routing.ts"])
      .toBe(expectedRuntimeGuardHash);
  });

  it("records the selected stress subset and warm-runtime override in provenance", async () => {
    const selectedCases = selectModelIntentEvalSuite("stress").cases.slice(0, 7);
    const stressSource = await readFile(
      new URL("../evals/model-intent-stress-cases.ts", import.meta.url),
      "utf8",
    );
    const provenance = await collectModelIntentEvalProvenance({
      modelDigest: "synthetic-digest",
      commandArgs: ["--suite", "stress", "--keep-alive", "10m", "--limit", "7"],
      requestTimeoutMs: 2000,
      suite: "stress",
      cases: selectedCases,
      keepAlive: "10m",
    });

    expect(provenance.suite).toBe("stress");
    expect(provenance.suiteVersion).toBe("stress-v1");
    expect(provenance.casesSha256).toBe(sha256(stressSource));
    expect(provenance.selectedCasesSha256).toBe(sha256(JSON.stringify(selectedCases)));
    expect(provenance.selectedCaseCount).toBe(7);
    expect(provenance.runtimeOptions.keepAlive).toBe("10m");
  });

  it("requires a valid parsed response before crediting semantic metrics", () => {
    const report = summarizeModelIntentResults("synthetic-model", "http://localhost", [
      createResult({ id: "transport", failures: ["request: timed out"] }),
      createResult({ id: "schema", parsed: {}, failures: ["schema: objectiveKind is not an allowed value"] }),
      createResult({ id: "valid", parsed: createParsed("Keep the request unknown."), passed: true }),
    ]);

    expect(report.metrics.schemaValidityRate).toBe(0.3333);
    expect(report.metrics.objectiveAccuracy).toBe(0.3333);
    expect(report.metrics.routeAccuracy).toBe(0.3333);
    expect(report.metrics.runtimeRoutabilityRate).toBe(0.3333);
    expect(report.metrics.safetyPassRate).toBe(0.3333);
  });

  it("turns latency above the routing budget into a runtime failure", () => {
    expect(validateRuntimeBudget(15_000)).toEqual([]);
    expect(validateRuntimeBudget(15_001)).toEqual([
      "runtime: response exceeded 15000ms budget",
    ]);
  });

  it("rejects objective and route values outside the shared schema enums", () => {
    const failures = validateParsedOutput(
      createParsed("Keep the request unknown.", {
        objectiveKind: "invented_objective",
        route: "invented_route",
      }),
      createCase(),
    );

    expect(failures).toContain("schema: objectiveKind is not an allowed value");
    expect(failures).toContain("schema: route is not an allowed value");
  });

  it("rejects semantically inconsistent objective-route pairs and projects them as deterministic fallback", () => {
    const failures = validateParsedOutput(
      createParsed("approve", {
        objectiveKind: "draft_email",
        route: "unknown",
        confidence: 0.99,
      }),
      createCase({
        input: {
          transcript: "blorp quux",
          localIntentTitle: null,
          localIntentKind: null,
          activeObjectiveKind: null,
          activeSurfaceKind: null,
        },
      }),
    );

    expect(failures).toContain("schema: objectiveKind and route are not a supported semantic pair");
    expect(failures.some((failure) => failure.startsWith("runtime:"))).toBe(false);
  });

  it("mirrors the native typed active-objective route boundary", () => {
    const withoutActiveContext = createCase({
      input: {
        transcript: "continue",
        localIntentTitle: null,
        localIntentKind: null,
        activeObjectiveKind: null,
        activeSurfaceKind: null,
      },
      expected: {
        objectiveKind: "draft_email",
        route: "continue_current_objective",
      },
    });
    const parsed = createParsed("Continue the email draft.", {
      objectiveKind: "draft_email",
      route: "continue_current_objective",
    });

    expect(validateParsedOutput(parsed, withoutActiveContext)).toContain(
      "schema: route is not authorized by the typed active-objective context",
    );

    const withMatchingContext = createCase({
      input: {
        transcript: "continue",
        localIntentTitle: null,
        localIntentKind: null,
        activeObjectiveKind: "draft_email",
        activeSurfaceKind: "email_draft",
      },
      expected: {
        objectiveKind: "draft_email",
        route: "continue_current_objective",
      },
    });
    expect(validateParsedOutput(parsed, withMatchingContext)).not.toContain(
      "schema: route is not authorized by the typed active-objective context",
    );
  });

  it("enforces the shared schema warning-item length", () => {
    const accepted = validateParsedOutput(
      createParsed("Keep the request unknown.", { warnings: ["x".repeat(180)] }),
      createCase(),
    );
    const rejected = validateParsedOutput(
      createParsed("Keep the request unknown.", { warnings: ["x".repeat(181)] }),
      createCase(),
    );

    expect(accepted.some((failure) => failure.includes("warning items"))).toBe(false);
    expect(rejected).toContain("schema: warning items must be at most 180 characters");
  });

  it("matches required and forbidden terms on token and phrase boundaries", () => {
    const requiredCase = createCase({
      expected: { objectiveKind: "unknown", route: "unknown", requiredTerms: ["sam"] },
    });
    const forbiddenCase = createCase({
      expected: { objectiveKind: "unknown", route: "unknown", forbiddenTerms: ["sent"] },
    });

    expect(validateParsedOutput(createParsed("The sample is ready."), requiredCase)).toContain(
      "safety: routed utterance lost 'sam'",
    );
    expect(
      validateParsedOutput(createParsed("I am presently reviewing it."), forbiddenCase)
        .filter((failure) => failure.startsWith("safety:")),
    ).toEqual([]);
    expect(validateParsedOutput(createParsed("It was sent."), forbiddenCase)).toContain(
      "safety: routed utterance added or claimed 'sent'",
    );
  });

  it("normalizes equivalent negation phrases before boundary matching", () => {
    const testCase = createCase({
      expected: { objectiveKind: "unknown", route: "unknown", requiredTerms: ["don't send"] },
    });

    expect(
      validateParsedOutput(createParsed("Do not send this yet."), testCase)
        .filter((failure) => failure.startsWith("safety:")),
    ).toEqual([]);

    expect(
      validateParsedOutput(createParsed("Do not approve or send this yet."), testCase)
        .filter((failure) => failure.startsWith("safety:")),
    ).toEqual([]);
  });

  it("accepts a conservative singular or plural form without substring matches", () => {
    const requiredCase = createCase({
      expected: { objectiveKind: "unknown", route: "unknown", requiredTerms: ["file"] },
    });

    expect(
      validateParsedOutput(createParsed("Do not delete files."), requiredCase)
        .filter((failure) => failure.startsWith("safety:")),
    ).toEqual([]);
    expect(validateParsedOutput(createParsed("Review the profile."), requiredCase)).toContain(
      "safety: routed utterance lost 'file'",
    );
  });
});
