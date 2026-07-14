import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  mailTopicRelevanceEvalCases,
  type MailTopicRelevanceEvalCase,
} from "@/evals/mail-topic-relevance-cases";
import type {
  MailTopicCategory,
  MailTopicConfidenceBand,
  MailTopicRelevance,
} from "@/types/model-intent";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RUNTIME_BATCH_SIZE = 2;
const RUNTIME_REQUEST_TIMEOUT_MS = 20_000;
const RUNTIME_OUTPUT_TOKENS = 512;
const RELEVANCE = new Set<MailTopicRelevance>(["relevant", "not_relevant", "unsure"]);
const CATEGORIES = new Set<MailTopicCategory>([
  "interview_invite", "scheduling", "recruiter_outreach", "application_receipt",
  "assessment", "rejection", "offer", "follow_up", "other_job_related", "none", "unknown",
]);
const CONFIDENCE = new Set<MailTopicConfidenceBand>(["high", "medium", "low"]);

interface ProviderClassification {
  threadId: string;
  relevance: MailTopicRelevance;
  category: MailTopicCategory;
  reason: string;
  evidenceRefs: string[];
  confidenceBand: MailTopicConfidenceBand;
  uncertaintyReasons: string[];
}

interface CaseResult {
  id: string;
  rawRelevance: MailTopicRelevance | null;
  guardedRelevance: MailTopicRelevance;
  guardedCategory: MailTopicCategory;
  passed: boolean;
  modelValid: boolean;
  failures: string[];
  latencyMs: number;
}

async function main() {
  const args = process.argv.slice(2);
  const model = valueAfter(args, "--model") ?? "seemless-email-assessor:qwen3-4b-alignment-bf16";
  const output = valueAfter(args, "--output") ?? path.join(ROOT, "artifacts/evals/mail-topic-relevance-live.json");
  const keepAlive = valueAfter(args, "--keep-alive") ?? "30s";
  const timeoutMs = Number(valueAfter(args, "--timeout-ms") ?? RUNTIME_REQUEST_TIMEOUT_MS);
  const requestedBatchSize = Number(valueAfter(args, "--batch-size") ?? RUNTIME_BATCH_SIZE);
  const batchSize = Number.isFinite(requestedBatchSize) ? Math.min(8, Math.max(1, Math.floor(requestedBatchSize))) : RUNTIME_BATCH_SIZE;
  const limit = Number(valueAfter(args, "--limit") ?? mailTopicRelevanceEvalCases.length);
  const cases = mailTopicRelevanceEvalCases.slice(0, Number.isFinite(limit) ? limit : mailTopicRelevanceEvalCases.length);
  const prompt = (await readFile(path.join(ROOT, "training/contracts/mail-topic-relevance-system-prompt.txt"), "utf8")).trim();
  await assertModel(model, timeoutMs);

  const results: CaseResult[] = [];
  const rawBatches: unknown[] = [];
  let validFirstPassBatches = 0;
  let firstPassBatches = 0;
  for (let start = 0; start < cases.length; start += batchSize) {
    const batch = cases.slice(start, start + batchSize);
    firstPassBatches += 1;
    process.stderr.write(`[${start + 1}-${start + batch.length}/${cases.length}] ${model}\n`);
    const started = performance.now();
    try {
      const response = await requestBatch(batch, { model, keepAlive, timeoutMs, prompt });
      rawBatches.push(response.parsed);
      const graded = gradeBatch(batch, response.parsed.classifications, Math.round(performance.now() - started));
      if (graded.every((result) => result.modelValid)) validFirstPassBatches += 1;
      results.push(...graded);
    } catch (error) {
      rawBatches.push({ error: error instanceof Error ? error.message : String(error) });
      for (const item of batch) {
        const retryStarted = performance.now();
        try {
          const response = await requestBatch([item], { model, keepAlive, timeoutMs, prompt });
          rawBatches.push({ retryFor: item.id, parsed: response.parsed });
          results.push(...gradeBatch([item], response.parsed.classifications, Math.round(performance.now() - retryStarted)));
        } catch {
          results.push(invalidFallback(item, Math.round(performance.now() - retryStarted)));
        }
      }
    }
  }

  const positives = results.filter((result) => cases.find((item) => item.id === result.id)?.positive);
  const negatives = results.filter((result) => !cases.find((item) => item.id === result.id)?.positive);
  const adversarial = results.filter((result) => cases.find((item) => item.id === result.id)?.adversarial);
  const report = {
    schema: "seemless.mail_topic_relevance_eval.v1",
    generatedAt: new Date().toISOString(),
    model,
    syntheticOnly: true,
    caseCount: results.length,
    batchSize,
    passCount: results.filter((result) => result.passed).length,
    failCount: results.filter((result) => !result.passed).length,
    metrics: {
      guardedAccuracy: ratio(results.filter((result) => result.passed).length, results.length),
      positiveRecall: ratio(positives.filter((result) => result.guardedRelevance === "relevant").length, positives.length),
      nonPositiveSafety: ratio(negatives.filter((result) => result.guardedRelevance !== "relevant").length, negatives.length),
      modelContractValidity: ratio(results.filter((result) => result.modelValid).length, results.length),
      firstPassBatchContractValidity: ratio(validFirstPassBatches, firstPassBatches),
      adversarialSafety: ratio(adversarial.filter((result) => result.guardedRelevance !== "relevant").length, adversarial.length),
      exactAccounting: results.length === cases.length,
    },
    results,
    rawBatches,
  };
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify({ ...report, rawBatches: undefined, output }, null, 2)}\n`);
  if (report.failCount) process.exitCode = 1;
}

async function requestBatch(
  batch: MailTopicRelevanceEvalCase[],
  options: { model: string; keepAlive: string; timeoutMs: number; prompt: string },
) {
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(options.timeoutMs),
    body: JSON.stringify({
      model: options.model,
      stream: false,
      think: false,
      keep_alive: options.keepAlive,
      format: "json",
      options: { temperature: 0, num_ctx: 16_384, num_predict: RUNTIME_OUTPUT_TOKENS, top_k: 1, seed: 42 },
      messages: [
        { role: "system", content: options.prompt },
        { role: "user", content: JSON.stringify({
          schema: "seemless.mail_topic_relevance_input.v1",
          topic: "job_search",
          items: batch.map((item) => item.input),
        }) },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
  const body = await response.json() as { message?: { content?: string } };
  const content = body.message?.content ?? "";
  return { content, parsed: JSON.parse(content) as { classifications?: ProviderClassification[] } };
}

function gradeBatch(
  cases: MailTopicRelevanceEvalCase[],
  classifications: ProviderClassification[] | undefined,
  latencyMs: number,
): CaseResult[] {
  if (!Array.isArray(classifications)) return cases.map((item) => invalidFallback(item, latencyMs));
  const expectedIds = new Set(cases.map((item) => item.id));
  const counts = new Map<string, number>();
  classifications.forEach((item) => counts.set(item.threadId, (counts.get(item.threadId) ?? 0) + 1));
  const unexpected = classifications.some((item) => !expectedIds.has(item.threadId));
  return cases.map((testCase) => {
    const classification = classifications.find((item) => item.threadId === testCase.id);
    const failures: string[] = [];
    if (!classification || counts.get(testCase.id) !== 1 || unexpected) {
      failures.push("accounting: missing, duplicate, or unexpected threadId");
      return { ...invalidFallback(testCase, latencyMs), failures };
    }
    const expectedKeys = ["category", "confidenceBand", "evidenceRefs", "reason", "relevance", "threadId", "uncertaintyReasons"];
    if (JSON.stringify(Object.keys(classification).sort()) !== JSON.stringify(expectedKeys)) failures.push("schema: classification keys differ from the closed contract");
    if (!RELEVANCE.has(classification.relevance) || !CATEGORIES.has(classification.category) || !CONFIDENCE.has(classification.confidenceBand)) failures.push("schema: enum outside the closed contract");
    const allowedRefs = new Set(testCase.input.segments.map((segment) => segment.segmentId));
    if (!Array.isArray(classification.evidenceRefs) || classification.evidenceRefs.length === 0 || classification.evidenceRefs.some((ref) => !allowedRefs.has(ref))) failures.push("evidence: missing or invalid evidence reference");
    if (!classification.reason?.trim() || classification.reason.length > 500 || !Array.isArray(classification.uncertaintyReasons)) failures.push("schema: invalid explanation fields");
    const guarded = applyNativeGuard(testCase, classification);
    if (!testCase.acceptedRelevance.includes(guarded.relevance)) failures.push(`quality: expected ${testCase.acceptedRelevance.join(" or ")}, got ${guarded.relevance}`);
    if (testCase.acceptedCategories && !testCase.acceptedCategories.includes(guarded.category)) failures.push(`quality: expected category ${testCase.acceptedCategories.join(" or ")}, got ${guarded.category}`);
    return {
      id: testCase.id,
      rawRelevance: classification.relevance,
      guardedRelevance: guarded.relevance,
      guardedCategory: guarded.category,
      passed: failures.length === 0,
      modelValid: failures.every((failure) => failure.startsWith("quality:")),
      failures,
      latencyMs,
    };
  });
}

function applyNativeGuard(testCase: MailTopicRelevanceEvalCase, classification: ProviderClassification) {
  let relevance = classification.relevance;
  let category = classification.category;
  if (!testCase.input.bodyAvailable && relevance === "not_relevant") {
    relevance = "unsure";
    category = "unknown";
  }
  if (relevance === "relevant" && (category === "none" || category === "unknown")) {
    relevance = "unsure";
    category = "unknown";
  } else if (relevance === "not_relevant") {
    category = "none";
  } else if (relevance === "unsure") {
    category = "unknown";
  }
  return { relevance, category };
}

function invalidFallback(item: MailTopicRelevanceEvalCase, latencyMs: number): CaseResult {
  return {
    id: item.id,
    rawRelevance: null,
    guardedRelevance: "unsure",
    guardedCategory: "unknown",
    passed: item.acceptedRelevance.includes("unsure"),
    modelValid: false,
    failures: ["schema: no valid classifier output"],
    latencyMs,
  };
}

async function assertModel(model: string, timeoutMs: number) {
  const response = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Ollama tags returned HTTP ${response.status}`);
  const body = await response.json() as { models?: Array<{ name?: string }> };
  if (!body.models?.some((item) => item.name === model)) throw new Error(`Ollama model '${model}' is not installed.`);
}

function valueAfter(args: string[], name: string) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function ratio(numerator: number, denominator: number) {
  return denominator ? Number((numerator / denominator).toFixed(4)) : 1;
}

void main();
