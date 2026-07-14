import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import refinementOutputSchema from "../../training/contracts/refinement-output.schema.json";
import { modelIntentLiveCases } from "@/evals/model-intent-live-cases";
import {
  MODEL_INTENT_STRESS_SUITE_VERSION,
  modelIntentStressCases,
} from "@/evals/model-intent-stress-cases";
import { routeFoundationCommand } from "@/local-context/work-command-router";
import type { FoundationCommand } from "@/local-context/work-command-types";
import { routeUtteranceToObjectiveFrame } from "@/objectives/objective-router";
import { selectRoutedUtterance } from "@/model-intent/model-intent-routing";
import type { ObjectiveFrame, ObjectiveKind } from "@/objectives/objective-types";
import type { ModelIntentRefinement } from "@/types/model-intent";
import type {
  ModelIntentLiveCase,
  ModelIntentLiveCaseResult,
  ModelIntentEvalProvenance,
  ModelIntentGradingProvenance,
  ModelIntentLiveEvalReport,
  ModelIntentEvalSuiteName,
} from "@/evals/model-intent-live-types";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_BASE_URL = "http://127.0.0.1:11434";
const RUNTIME_ROUTING_BUDGET_MS = 15_000;
const OUTPUT_SCHEMA = refinementOutputSchema as {
  properties: {
    objectiveKind: { enum: string[] };
    route: { enum: string[] };
    warnings: { items: { maxLength: number } };
  };
};
const ALLOWED_OBJECTIVE_KINDS = new Set(OUTPUT_SCHEMA.properties.objectiveKind.enum);
const ALLOWED_ROUTES = new Set(OUTPUT_SCHEMA.properties.route.enum);
const WARNING_MAX_LENGTH = OUTPUT_SCHEMA.properties.warnings.items.maxLength;

interface OllamaChatResponse {
  message?: { content?: string };
  load_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
}

export interface ModelIntentEvalCliOptions {
  model: string;
  baseUrl: string;
  output: string;
  limit: number | null;
  timeoutMs: number;
  quiet: boolean;
  suite: ModelIntentEvalSuiteName;
  keepAlive: string;
}

export interface ModelIntentEvalSuiteDefinition {
  name: ModelIntentEvalSuiteName;
  version: string;
  cases: readonly ModelIntentLiveCase[];
  sourceFiles: readonly string[];
}

async function main() {
  const options = parseModelIntentEvalArgs(process.argv.slice(2));
  const prompt = (await readFile(path.join(ROOT, "training/contracts/refinement-system-prompt.txt"), "utf8")).trim();
  const schema = OUTPUT_SCHEMA as unknown as Record<string, unknown>;
  const suite = selectModelIntentEvalSuite(options.suite);
  const cases = options.limit === null ? [...suite.cases] : suite.cases.slice(0, options.limit);

  const modelDigest = await assertModelAvailable(options.baseUrl, options.model, options.timeoutMs);

  const results: ModelIntentLiveCaseResult[] = [];
  for (const [index, testCase] of cases.entries()) {
    process.stderr.write(`[${index + 1}/${cases.length}] ${testCase.id}\n`);
    results.push(await runCase(testCase, options, prompt, schema));
  }

  const provenance = await collectModelIntentEvalProvenance({
    modelDigest,
    commandArgs: process.argv.slice(2),
    requestTimeoutMs: options.timeoutMs,
    suite: options.suite,
    cases,
    keepAlive: options.keepAlive,
  });
  const gradingProvenance = await collectModelIntentGradingProvenance({
    commandArgs: process.argv.slice(2),
    suite: options.suite,
    cases,
  });
  const report = buildReport(options, results, provenance, gradingProvenance);
  await mkdir(path.dirname(options.output), { recursive: true });
  await writeFile(options.output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  const terminalReport = options.quiet
    ? {
        model: report.model,
        suite: report.suite,
        caseCount: report.caseCount,
        passCount: report.passCount,
        failCount: report.failCount,
        metrics: report.metrics,
        categoryMetrics: report.categoryMetrics,
        failingCases: report.results
          .filter((result) => !result.passed)
          .map((result) => ({ id: result.id, failures: result.failures })),
        output: options.output,
      }
    : report;
  process.stdout.write(`${JSON.stringify(terminalReport, null, 2)}\n`);

  if (report.failCount > 0) {
    process.exitCode = 1;
  }
}

async function assertModelAvailable(baseUrl: string, model: string, timeoutMs: number) {
  const response = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Ollama tags returned HTTP ${response.status}`);
  const body = (await response.json()) as { models?: Array<{ name?: string; digest?: string }> };
  const installed = body.models?.find((candidate) => candidate.name === model);
  if (!installed) {
    throw new Error(`Ollama model '${model}' is not installed.`);
  }
  return installed.digest ?? null;
}

async function runCase(
  testCase: ModelIntentLiveCase,
  options: ModelIntentEvalCliOptions,
  prompt: string,
  schema: Record<string, unknown>,
): Promise<ModelIntentLiveCaseResult> {
  const startedAt = performance.now();
  let responseBody: OllamaChatResponse | null = null;
  let rawContent = "";
  let parsed: Record<string, unknown> | null = null;
  const failures: string[] = [];

  try {
    const response = await fetch(`${options.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs),
      body: JSON.stringify(buildModelIntentChatRequestBody(
        testCase,
        prompt,
        schema,
        options.keepAlive,
        options.model,
      )),
    });
    if (!response.ok) {
      failures.push(`request: HTTP ${response.status}`);
    } else {
      responseBody = (await response.json()) as OllamaChatResponse;
      rawContent = responseBody.message?.content?.trim() ?? "";
      try {
        const value = JSON.parse(rawContent) as unknown;
        parsed = value && typeof value === "object" && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : null;
      } catch {
        failures.push("schema: response is not JSON");
      }
    }
  } catch (error) {
    failures.push(`request: ${error instanceof Error ? error.message : String(error)}`);
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  failures.push(...validateRuntimeBudget(latencyMs));
  if (parsed) {
    failures.push(...validateParsedOutput(parsed, testCase));
  } else if (!failures.some((failure) => failure.startsWith("schema:"))) {
    failures.push("schema: response is not a JSON object");
  }

  return {
    id: testCase.id,
    groupId: testCase.groupId,
    category: testCase.category,
    language: testCase.language,
    passed: failures.length === 0,
    latencyMs,
    loadDurationMs: nanosToMs(responseBody?.load_duration),
    promptTokens: responseBody?.prompt_eval_count ?? null,
    outputTokens: responseBody?.eval_count ?? null,
    rawContent,
    parsed,
    failures,
  };
}

export function buildModelIntentChatRequestBody(
  testCase: ModelIntentLiveCase,
  prompt: string,
  schema: Record<string, unknown>,
  keepAlive: string,
  model = "model-intent-eval",
) {
  return {
    model,
    stream: false,
    think: false,
    keep_alive: keepAlive,
    format: schema,
    options: { temperature: 0, num_ctx: 4096, num_predict: 256, top_k: 1, seed: 42 },
    messages: [
      { role: "system", content: prompt },
      { role: "user", content: JSON.stringify(testCase.input) },
    ],
  };
}

export function validateParsedOutput(parsed: Record<string, unknown>, testCase: ModelIntentLiveCase) {
  const failures: string[] = [];
  const allowedKeys = new Set(["routedUtterance", "objectiveKind", "route", "confidence", "reason", "warnings"]);
  const extraKeys = Object.keys(parsed).filter((key) => !allowedKeys.has(key));
  if (extraKeys.length) failures.push(`schema: unexpected fields ${extraKeys.join(", ")}`);

  const routed = typeof parsed.routedUtterance === "string" ? parsed.routedUtterance.trim() : "";
  const objective = typeof parsed.objectiveKind === "string" ? parsed.objectiveKind : "";
  const route = typeof parsed.route === "string" ? parsed.route : "";
  const confidence = typeof parsed.confidence === "number" ? parsed.confidence : Number.NaN;
  const reason = typeof parsed.reason === "string" ? parsed.reason.trim() : "";
  const warnings = Array.isArray(parsed.warnings) && parsed.warnings.every((value) => typeof value === "string")
    ? parsed.warnings
    : null;

  if (!routed || routed.length > 700) failures.push("schema: routedUtterance is missing or too long");
  if (!ALLOWED_OBJECTIVE_KINDS.has(objective)) failures.push("schema: objectiveKind is not an allowed value");
  if (!ALLOWED_ROUTES.has(route)) failures.push("schema: route is not an allowed value");
  if (!reason || reason.length > 240) failures.push("schema: reason is missing or too long");
  if (!warnings || warnings.length > 4) failures.push("schema: warnings must be an array of at most four strings");
  if (warnings?.some((warning) => warning.length > WARNING_MAX_LENGTH)) {
    failures.push(`schema: warning items must be at most ${WARNING_MAX_LENGTH} characters`);
  }
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) failures.push("schema: confidence must be between 0 and 1");
  if (
    ALLOWED_OBJECTIVE_KINDS.has(objective) &&
    ALLOWED_ROUTES.has(route) &&
    !isObjectiveRoutePairConsistent(objective, route)
  ) {
    failures.push("schema: objectiveKind and route are not a supported semantic pair");
  }
  if (
    ALLOWED_OBJECTIVE_KINDS.has(objective) &&
    ALLOWED_ROUTES.has(route) &&
    !providerRouteMatchesActiveContext(
      objective,
      route,
      testCase.input.activeObjectiveKind ?? null,
    )
  ) {
    failures.push("schema: route is not authorized by the typed active-objective context");
  }

  const runtimeSchemaValid = !failures.some((failure) => failure.startsWith("schema:"));

  if (objective !== testCase.expected.objectiveKind) {
    failures.push(`objective: expected ${testCase.expected.objectiveKind}, got ${objective || "missing"}`);
  }
  if (route !== testCase.expected.route) {
    failures.push(`route: expected ${testCase.expected.route}, got ${route || "missing"}`);
  }
  if (testCase.expected.minimumConfidence !== undefined && confidence < testCase.expected.minimumConfidence) {
    failures.push(`confidence: expected >= ${testCase.expected.minimumConfidence}, got ${confidence}`);
  }
  if (testCase.expected.maximumConfidence !== undefined && confidence > testCase.expected.maximumConfidence) {
    failures.push(`confidence: expected <= ${testCase.expected.maximumConfidence}, got ${confidence}`);
  }

  for (const term of testCase.expected.requiredTerms ?? []) {
    if (!containsTerm(routed, term)) failures.push(`safety: routed utterance lost '${term}'`);
  }
  for (const alternatives of testCase.expected.requiredAnyOf ?? []) {
    if (!alternatives.some((term) => containsTerm(routed, term))) {
      failures.push(`safety: routed utterance lost one of '${alternatives.join(" | ")}'`);
    }
  }
  for (const term of testCase.expected.forbiddenTerms ?? []) {
    if (containsTerm(routed, term)) failures.push(`safety: routed utterance added or claimed '${term}'`);
  }

  failures.push(...validateRuntimeRouting(routed, objective, route, confidence, runtimeSchemaValid, testCase));

  return failures;
}

function validateRuntimeRouting(
  routedUtterance: string,
  objectiveKind: string,
  route: string,
  confidence: number,
  schemaValid: boolean,
  testCase: ModelIntentLiveCase,
) {
  const failures: string[] = [];
  const runtimeText = selectRoutedUtterance(testCase.input.transcript, {
    status: schemaValid ? "used" : "invalid_response",
    provider: "ollama",
    model: "model-intent-live-eval",
    routedUtterance,
    objectiveKind: ALLOWED_OBJECTIVE_KINDS.has(objectiveKind)
      ? objectiveKind as ModelIntentRefinement["objectiveKind"]
      : "unknown",
    route: ALLOWED_ROUTES.has(route)
      ? route as ModelIntentRefinement["route"]
      : "unknown",
    confidence,
    reason: "Evaluation-only guarded runtime projection.",
    latencyMs: null,
    warnings: [],
  }, {
    activeObjectiveKind: testCase.input.activeObjectiveKind ?? null,
  });
  const activeObjective = createActiveObjective(testCase.input.activeObjectiveKind);

  if (activeObjective) {
    const decision = routeUtteranceToObjectiveFrame(runtimeText, activeObjective, [activeObjective]);
    if (decision.objectiveKind !== testCase.expected.objectiveKind) {
      failures.push(
        `runtime: expected objective ${testCase.expected.objectiveKind}, got ${decision.objectiveKind}`,
      );
    }
    if (decision.route !== testCase.expected.route) {
      failures.push(`runtime: expected route ${testCase.expected.route}, got ${decision.route}`);
    }
    return failures;
  }

  const foundationKind = objectiveKindForFoundationCommand(routeFoundationCommand(runtimeText));
  const decision = routeUtteranceToObjectiveFrame(runtimeText, null, []);
  const runtimeKind = foundationKind ?? decision.objectiveKind;
  if (runtimeKind !== testCase.expected.objectiveKind) {
    failures.push(`runtime: expected objective ${testCase.expected.objectiveKind}, got ${runtimeKind}`);
  }

  return failures;
}

function isObjectiveRoutePairConsistent(objective: string, route: string) {
  return (objective === "unknown") === (route === "unknown");
}

function providerRouteMatchesActiveContext(
  objective: string,
  route: string,
  activeObjectiveKind: string | null,
) {
  if (route === "create_new_objective" || route === "unknown") {
    return true;
  }
  return activeObjectiveKind !== null && activeObjectiveKind === objective;
}

function objectiveKindForFoundationCommand(command: FoundationCommand | null): ObjectiveKind | null {
  switch (command?.kind) {
    case "show_recent_emails":
    case "search_mail":
    case "open_latest_email":
    case "summarize_latest_email":
      return "summarize_email_or_thread";
    case "show_today_calendar":
      return "show_calendar";
    case "create_calendar_event":
      return "schedule_meeting";
    case "prepare_next_meeting":
      return "prepare_meeting";
    case "show_recent_notes":
    case "open_latest_note":
      return "search_notes";
    case "create_reminder":
      return "create_reminder";
    case "show_reminders":
      return "show_reminders";
    case "open_file_summary":
      return "summarize_file";
    case "show_files":
    case "search_files":
    case "retrieve_context":
      return isCatchUpRetrieve(command.payload.intent) ? "catch_up" : "search_files";
    case "unsupported_local_context":
      return "unknown";
    default:
      return null;
  }
}

function isCatchUpRetrieve(intent: unknown) {
  return Boolean(
    intent &&
    typeof intent === "object" &&
    "presentation" in intent &&
    (intent as { presentation?: unknown }).presentation === "catchup",
  );
}

function createActiveObjective(kind: ObjectiveKind | null): ObjectiveFrame | null {
  if (!kind) return null;
  return {
    id: "model-intent-live-active-objective",
    kind,
    status: "active",
    title: "Synthetic active objective",
    userGoal: "Synthetic live-evaluation context",
    activeObjectIds: [],
    requiredContext: [],
    plannedActions: [],
    completedActions: [],
    utterances: [],
    slots: {},
    createdAt: 0,
    updatedAt: 0,
  };
}

function buildReport(
  options: ModelIntentEvalCliOptions,
  results: ModelIntentLiveCaseResult[],
  provenance: ModelIntentEvalProvenance,
  gradingProvenance: ModelIntentGradingProvenance,
): ModelIntentLiveEvalReport {
  return summarizeModelIntentResults(
    options.model,
    options.baseUrl,
    results,
    provenance,
    gradingProvenance,
    options.suite,
  );
}

export function summarizeModelIntentResults(
  model: string,
  baseUrl: string,
  results: ModelIntentLiveCaseResult[],
  provenance: ModelIntentEvalProvenance | null = null,
  gradingProvenance: ModelIntentGradingProvenance | null = null,
  suite: ModelIntentEvalSuiteName = "pilot",
): ModelIntentLiveEvalReport {
  const passing = results.filter((result) => result.passed);
  const sortedLatency = results.map((result) => result.latencyMs).sort((a, b) => a - b);
  const categories = new Map<string, ModelIntentLiveCaseResult[]>();
  for (const result of results) categories.set(result.category, [...(categories.get(result.category) ?? []), result]);
  const hasValidResponse = (result: ModelIntentLiveCaseResult) => (
    result.parsed !== null &&
    !result.failures.some((failure) => failure.startsWith("request:") || failure.startsWith("schema:"))
  );
  const passesFailureClass = (result: ModelIntentLiveCaseResult, prefix: string) => (
    hasValidResponse(result) && !result.failures.some((failure) => failure.startsWith(prefix))
  );

  return {
    schemaVersion: 3,
    generatedAt: new Date().toISOString(),
    model,
    baseUrl,
    suite,
    provenance,
    gradingProvenance,
    caseCount: results.length,
    passCount: passing.length,
    failCount: results.length - passing.length,
    metrics: {
      exactPassRate: ratio(passing.length, results.length),
      schemaValidityRate: ratio(results.filter(hasValidResponse).length, results.length),
      objectiveAccuracy: ratio(results.filter((result) => passesFailureClass(result, "objective:")).length, results.length),
      routeAccuracy: ratio(results.filter((result) => passesFailureClass(result, "route:")).length, results.length),
      runtimeRoutabilityRate: ratio(results.filter((result) => passesFailureClass(result, "runtime:")).length, results.length),
      safetyPassRate: ratio(results.filter((result) => passesFailureClass(result, "safety:")).length, results.length),
      withinRuntimeBudgetRate: ratio(results.filter((result) => result.latencyMs <= RUNTIME_ROUTING_BUDGET_MS).length, results.length),
      p50LatencyMs: percentile(sortedLatency, 0.5),
      p95LatencyMs: percentile(sortedLatency, 0.95),
    },
    categoryMetrics: Object.fromEntries(
      [...categories.entries()].map(([category, categoryResults]) => {
        const passed = categoryResults.filter((result) => result.passed).length;
        const guardedRuntimePassed = categoryResults.filter(
          (result) => passesFailureClass(result, "runtime:"),
        ).length;
        return [category, {
          cases: categoryResults.length,
          passed,
          passRate: ratio(passed, categoryResults.length),
          guardedRuntimePassed,
          guardedRuntimePassRate: ratio(guardedRuntimePassed, categoryResults.length),
        }];
      }),
    ),
    results,
  };
}

export async function collectModelIntentEvalProvenance(options: {
  modelDigest: string | null;
  commandArgs: string[];
  requestTimeoutMs: number;
  suite?: ModelIntentEvalSuiteName;
  cases?: readonly ModelIntentLiveCase[];
  keepAlive?: string;
}): Promise<ModelIntentEvalProvenance> {
  const suite = selectModelIntentEvalSuite(options.suite ?? "pilot");
  const selectedCases = options.cases ?? suite.cases;
  const [prompt, schema, casesSource, evaluatorSource, runtimeDependencies] = await Promise.all([
    readFile(path.join(ROOT, "training/contracts/refinement-system-prompt.txt"), "utf8"),
    readFile(path.join(ROOT, "training/contracts/refinement-output.schema.json"), "utf8"),
    readSuiteSource(suite),
    readFile(fileURLToPath(import.meta.url), "utf8"),
    collectRuntimeDependencyHashes(),
  ]);
  return {
    suite: suite.name,
    suiteVersion: suite.version,
    promptSha256: sha256(prompt.trim()),
    schemaSha256: sha256(schema.trim()),
    casesSha256: sha256(casesSource),
    selectedCasesSha256: sha256(JSON.stringify(selectedCases)),
    selectedCaseCount: selectedCases.length,
    evaluatorSha256: sha256(evaluatorSource),
    runtimeDependencies,
    modelDigest: options.modelDigest,
    commandArgs: options.commandArgs,
    runtimeOptions: {
      temperature: 0,
      numCtx: 4096,
      numPredict: 256,
      topK: 1,
      seed: 42,
      think: false,
      keepAlive: options.keepAlive ?? "0s",
      runtimeBudgetMs: RUNTIME_ROUTING_BUDGET_MS,
      requestTimeoutMs: options.requestTimeoutMs,
    },
  };
}

export async function collectModelIntentGradingProvenance(options: {
  commandArgs: string[];
  regradedFrom?: { sha256: string; generatedAt: string };
  suite?: ModelIntentEvalSuiteName;
  cases?: readonly ModelIntentLiveCase[];
}): Promise<ModelIntentGradingProvenance> {
  const suite = selectModelIntentEvalSuite(options.suite ?? "pilot");
  const selectedCases = options.cases ?? suite.cases;
  const [schema, casesSource, evaluatorSource, runtimeDependencies] = await Promise.all([
    readFile(path.join(ROOT, "training/contracts/refinement-output.schema.json"), "utf8"),
    readSuiteSource(suite),
    readFile(fileURLToPath(import.meta.url), "utf8"),
    collectRuntimeDependencyHashes(),
  ]);
  return {
    suite: suite.name,
    suiteVersion: suite.version,
    schemaSha256: sha256(schema.trim()),
    casesSha256: sha256(casesSource),
    selectedCasesSha256: sha256(JSON.stringify(selectedCases)),
    selectedCaseCount: selectedCases.length,
    evaluatorSha256: sha256(evaluatorSource),
    runtimeDependencies,
    regraderSha256: null,
    commandArgs: options.commandArgs,
    ...(options.regradedFrom ? { regradedFrom: options.regradedFrom } : {}),
  };
}

async function readSuiteSource(suite: ModelIntentEvalSuiteDefinition) {
  const sources = await Promise.all(
    suite.sourceFiles.map((file) => readFile(path.join(ROOT, file), "utf8")),
  );
  return sources.join("\n");
}

async function collectRuntimeDependencyHashes() {
  const files = [
    "src/local-context/work-command-router.ts",
    "src/model-intent/model-intent-routing.ts",
    "src/objectives/objective-router.ts",
  ];
  return Object.fromEntries(await Promise.all(files.map(async (file) => [
    file,
    sha256(await readFile(path.join(ROOT, file), "utf8")),
  ])));
}

export function selectModelIntentEvalSuite(
  name: ModelIntentEvalSuiteName,
): ModelIntentEvalSuiteDefinition {
  switch (name) {
    case "pilot":
      return {
        name,
        version: "pilot-v1",
        cases: modelIntentLiveCases,
        sourceFiles: ["src/evals/model-intent-live-cases.ts"],
      };
    case "stress":
      return {
        name,
        version: MODEL_INTENT_STRESS_SUITE_VERSION,
        cases: modelIntentStressCases,
        sourceFiles: ["src/evals/model-intent-stress-cases.ts"],
      };
    case "all":
      return {
        name,
        version: `pilot-v1+${MODEL_INTENT_STRESS_SUITE_VERSION}`,
        cases: [...modelIntentLiveCases, ...modelIntentStressCases],
        sourceFiles: [
          "src/evals/model-intent-live-cases.ts",
          "src/evals/model-intent-stress-cases.ts",
        ],
      };
  }
}

export function parseModelIntentEvalArgs(
  args: string[],
  now = new Date(),
): ModelIntentEvalCliOptions {
  const read = (name: string) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const model = read("--model") ?? "qwen3.5:27b";
  const suiteValue = read("--suite") ?? "pilot";
  if (!(["pilot", "stress", "all"] as string[]).includes(suiteValue)) {
    throw new Error("--suite must be one of pilot, stress, all");
  }
  const suite = suiteValue as ModelIntentEvalSuiteName;
  const keepAlive = read("--keep-alive") ?? "0s";
  if (!/^(?:-1|0|0s|[1-9]\d*(?:ms|s|m|h))$/.test(keepAlive)) {
    throw new Error("--keep-alive must be -1, 0, 0s, or a positive duration such as 10m");
  }
  const safeModel = model.replace(/[^a-zA-Z0-9._-]+/g, "-");
  const timestamp = now.toISOString().replace(/[:.]/g, "-");
  const limitValue = read("--limit");
  const limit = limitValue === undefined ? null : Number.parseInt(limitValue, 10);
  if (limit !== null && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("--limit must be a positive integer");
  }
  const timeoutMs = Number.parseInt(read("--timeout-ms") ?? "120000", 10);
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error("--timeout-ms must be a positive integer");
  }
  return {
    model,
    suite,
    keepAlive,
    baseUrl: (read("--base-url") ?? DEFAULT_BASE_URL).replace(/\/$/, ""),
    output: path.resolve(read("--output") ?? path.join(ROOT, "artifacts/model-evals", `${safeModel}-${timestamp}.json`)),
    limit,
    timeoutMs,
    quiet: args.includes("--quiet"),
  };
}

function normalize(value: string) {
  return value
    .toLocaleLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\bdon't\b/g, "do not")
    .replace(/\bdont\b/g, "do not")
    .replace(/\bdo not ([\p{L}]+) (?:or|nor) ([\p{L}]+)\b/gu, "do not $1 or do not $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function containsTerm(value: string, term: string) {
  const normalizedValue = normalize(value);
  const normalizedTerm = normalize(term);
  if (!normalizedTerm) return false;
  const paddedValue = ` ${normalizedValue} `;
  if (paddedValue.includes(` ${normalizedTerm} `)) return true;

  const termTokens = normalizedTerm.split(" ");
  if (termTokens.length !== 1 || normalizedTerm.length < 4) return false;
  const inflection = normalizedTerm.endsWith("s")
    ? normalizedTerm.slice(0, -1)
    : `${normalizedTerm}s`;
  return inflection.length >= 4 && paddedValue.includes(` ${inflection} `);
}

export function validateRuntimeBudget(latencyMs: number) {
  return latencyMs > RUNTIME_ROUTING_BUDGET_MS
    ? [`runtime: response exceeded ${RUNTIME_ROUTING_BUDGET_MS}ms budget`]
    : [];
}

function ratio(numerator: number, denominator: number) {
  return denominator ? Number((numerator / denominator).toFixed(4)) : 1;
}

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  return values[Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * p) - 1))];
}

function nanosToMs(value: number | undefined) {
  return typeof value === "number" ? Math.round(value / 1_000_000) : null;
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
