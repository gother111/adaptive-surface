import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectModelIntentGradingProvenance,
  selectModelIntentEvalSuite,
  summarizeModelIntentResults,
  validateParsedOutput,
  validateRuntimeBudget,
} from "@/evals/run-model-intent-live";
import type {
  ModelIntentLiveCaseResult,
  ModelIntentLiveEvalReport,
  ModelIntentEvalSuiteName,
} from "@/evals/model-intent-live-types";

async function main() {
  const inputArg = readArg("--input");
  const outputArg = readArg("--output");
  if (!inputArg || !outputArg) {
    throw new Error("Usage: --input <report.json> --output <regraded.json>");
  }

  const input = path.resolve(inputArg);
  const output = path.resolve(outputArg);
  const sourceText = await readFile(input, "utf8");
  const report = JSON.parse(sourceText) as ModelIntentLiveEvalReport;
  const suite = readSuiteArg() ?? report.suite ?? report.provenance?.suite ?? inferSuite(report.results);
  const selectedCases = selectCasesForResults(report.results, suite);
  const results = regradeModelIntentResults(report.results, suite);
  const gradingProvenance = await collectModelIntentGradingProvenance({
    commandArgs: process.argv.slice(2),
    suite,
    cases: selectedCases,
    regradedFrom: {
      sha256: createHash("sha256").update(sourceText).digest("hex"),
      generatedAt: report.generatedAt,
    },
  });
  gradingProvenance.regraderSha256 = createHash("sha256")
    .update(await readFile(fileURLToPath(import.meta.url), "utf8"))
    .digest("hex");
  const regraded = summarizeModelIntentResults(
    report.model,
    report.baseUrl,
    results,
    report.provenance ?? null,
    gradingProvenance,
    suite,
  );
  await writeFile(output, `${JSON.stringify(regraded, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify({
    model: regraded.model,
    caseCount: regraded.caseCount,
    passCount: regraded.passCount,
    failCount: regraded.failCount,
    metrics: regraded.metrics,
    output,
  }, null, 2)}\n`);
}

export function regradeModelIntentResults(
  results: ModelIntentLiveCaseResult[],
  suite: ModelIntentEvalSuiteName = "pilot",
) {
  const casesById = new Map(
    selectModelIntentEvalSuite(suite).cases.map((testCase) => [testCase.id, testCase]),
  );
  return results.map((result) => {
    const testCase = casesById.get(result.id);
    if (!testCase) throw new Error(`No current held-out case matches ${result.id}`);
    const transportFailures = result.failures.filter((failure) => failure.startsWith("request:"));
    const failures = result.parsed
      ? [
          ...transportFailures,
          ...validateRuntimeBudget(result.latencyMs),
          ...validateParsedOutput(result.parsed, testCase),
        ]
      : result.failures;
    return { ...result, passed: failures.length === 0, failures };
  });
}

function selectCasesForResults(
  results: ModelIntentLiveCaseResult[],
  suite: ModelIntentEvalSuiteName,
) {
  const casesById = new Map(
    selectModelIntentEvalSuite(suite).cases.map((testCase) => [testCase.id, testCase]),
  );
  return results.map((result) => {
    const testCase = casesById.get(result.id);
    if (!testCase) throw new Error(`No current held-out case matches ${result.id}`);
    return testCase;
  });
}

function inferSuite(results: ModelIntentLiveCaseResult[]): ModelIntentEvalSuiteName {
  const hasStress = results.some((result) => result.id.startsWith("stress-"));
  const hasPilot = results.some((result) => !result.id.startsWith("stress-"));
  return hasStress && hasPilot ? "all" : hasStress ? "stress" : "pilot";
}

function readSuiteArg(): ModelIntentEvalSuiteName | null {
  const value = readArg("--suite");
  if (!value) return null;
  if (value !== "pilot" && value !== "stress" && value !== "all") {
    throw new Error("--suite must be one of pilot, stress, all");
  }
  return value;
}

function readArg(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
