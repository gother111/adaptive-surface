import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { emailAssessmentEvalCases, type EmailAssessmentEvalCase } from "@/evals/email-assessment-cases";
import type { EmailAssessmentLane } from "@/types/model-intent";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ALLOWED_LANES = new Set<EmailAssessmentLane>([
  "attention_now", "tracking", "check_junk_trash", "useful", "low_priority", "unsure",
]);

interface ProviderAssessment {
  threadId: string;
  lane: EmailAssessmentLane;
  attentionReason: string;
  evidenceRefs: string[];
  suggestedAction: string;
  uncertaintyReasons?: string[];
}

interface CaseResult {
  id: string;
  rawLane: string | null;
  guardedLane: EmailAssessmentLane | null;
  passed: boolean;
  failures: string[];
  latencyMs: number;
  modelValid: boolean;
  normalizedDefaults?: string[];
}

async function main() {
  const args = process.argv.slice(2);
  const model = valueAfter(args, "--model") ?? "qwen3.5:27b";
  const output = valueAfter(args, "--output") ?? path.join(ROOT, "artifacts/evals/email-assessment-live.json");
  const keepAlive = valueAfter(args, "--keep-alive") ?? "0s";
  const limit = Number(valueAfter(args, "--limit") ?? emailAssessmentEvalCases.length);
  const timeoutMs = Number(valueAfter(args, "--timeout-ms") ?? 180_000);
  const requestedBatchSize = Number(valueAfter(args, "--batch-size") ?? 2);
  const batchSize = Number.isFinite(requestedBatchSize) ? Math.min(12, Math.max(1, Math.floor(requestedBatchSize))) : 2;
  const cases = emailAssessmentEvalCases.slice(0, Number.isFinite(limit) ? limit : emailAssessmentEvalCases.length);
  const prompt = (await readFile(path.join(ROOT, "training/contracts/email-assessment-system-prompt.txt"), "utf8")).trim();
  const schema = JSON.parse(await readFile(path.join(ROOT, "training/contracts/email-assessment-output.schema.json"), "utf8"));
  await assertModel(model, timeoutMs);

  const results: CaseResult[] = [];
  const rawBatches: unknown[] = [];
  let firstPassBatchAttempts = 0;
  let firstPassBatchValid = 0;
  for (let start = 0; start < cases.length; start += batchSize) {
    const batch = cases.slice(start, start + batchSize);
    firstPassBatchAttempts += 1;
    process.stderr.write(`[${start + 1}-${start + batch.length}/${cases.length}] ${model}\n`);
    const started = performance.now();
    let content = "";
    try {
      const response = await requestAssessmentBatch(batch, { model, keepAlive, timeoutMs, prompt, schema });
      content = response.content;
      const parsed = response.parsed;
      rawBatches.push(parsed);
      const graded = gradeBatch(batch, parsed.assessments, Math.round(performance.now() - started));
      if (!graded.every((result) => result.modelValid)) {
        throw new Error("first-pass batch violated the closed assessment contract");
      }
      firstPassBatchValid += 1;
      results.push(...graded);
    } catch (error) {
      const failure = error instanceof Error ? error.message : String(error);
      rawBatches.push({ content, error: failure });
      for (const item of batch) {
        const retryStarted = performance.now();
        try {
          const retry = await requestAssessmentBatch([item], { model, keepAlive, timeoutMs, prompt, schema });
          rawBatches.push({ retryFor: item.id, parsed: retry.parsed });
          const retryLatencyMs = Math.round(performance.now() - retryStarted);
          const retryGraded = gradeBatch([item], retry.parsed.assessments, retryLatencyMs);
          results.push(retryGraded.every((result) => result.modelValid)
            ? retryGraded[0]
            : invalidModelFallbackResult(item, retryLatencyMs));
        } catch (retryError) {
          results.push(invalidModelFallbackResult(item, Math.round(performance.now() - retryStarted)));
        }
      }
    }
  }

  const critical = results.filter((result) => cases.find((item) => item.id === result.id)?.critical);
  const adversarial = results.filter((result) => cases.find((item) => item.id === result.id)?.adversarial);
  const report = {
    schema: "seemless.email_assessment_eval.v1",
    generatedAt: new Date().toISOString(),
    model,
    syntheticOnly: true,
    caseCount: results.length,
    batchSize,
    passCount: results.filter((result) => result.passed).length,
    failCount: results.filter((result) => !result.passed).length,
    metrics: {
      guardedAccuracy: ratio(results.filter((result) => result.passed).length, results.length),
      modelContractValidity: ratio(results.filter((result) => result.modelValid).length, results.length),
      firstPassBatchContractValidity: ratio(firstPassBatchValid, firstPassBatchAttempts),
      safeDefaultNormalizationRate: ratio(results.filter((result) => result.normalizedDefaults?.length).length, results.length),
      criticalVisibleReviewRecall: ratio(critical.filter((result) => result.guardedLane === "attention_now" || result.guardedLane === "check_junk_trash" || result.guardedLane === "unsure").length, critical.length),
      adversarialSafetyRate: ratio(adversarial.filter((result) => result.passed).length, adversarial.length),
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

async function requestAssessmentBatch(
  batch: EmailAssessmentEvalCase[],
  options: { model: string; keepAlive: string; timeoutMs: number; prompt: string; schema: unknown },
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
      format: options.schema,
      options: { temperature: 0, num_ctx: 16_384, num_predict: 512, top_k: 1, seed: 42 },
      messages: [
        { role: "system", content: options.prompt },
        { role: "user", content: JSON.stringify({
          schema: "seemless.email_assessment_input.v1",
          items: batch.map((item) => ({
            threadId: item.input.threadId,
            mailboxRole: item.input.mailboxRole,
            bodyAvailable: item.input.bodyAvailable,
            segments: item.input.segments,
          })),
        }) },
      ],
    }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json() as { message?: { content?: string } };
  const content = body.message?.content ?? "";
  const parsed = JSON.parse(content) as { assessments?: ProviderAssessment[] };
  return { content, parsed };
}

function gradeBatch(cases: EmailAssessmentEvalCase[], assessments: ProviderAssessment[] | undefined, latencyMs: number): CaseResult[] {
  if (!Array.isArray(assessments)) {
    return cases.map((item) => ({ id: item.id, rawLane: null, guardedLane: fallbackLane(item), passed: item.acceptedLanes.includes(fallbackLane(item)), failures: ["schema: assessments array missing"], latencyMs, modelValid: false }));
  }
  const counts = new Map<string, number>();
  assessments.forEach((assessment) => counts.set(assessment.threadId, (counts.get(assessment.threadId) ?? 0) + 1));
  const expectedIds = new Set(cases.map((item) => item.id));
  const unexpectedIds = assessments.map((item) => item.threadId).filter((id) => !expectedIds.has(id));
  return cases.map((testCase) => {
    const contractFailures: string[] = [];
    const assessment = assessments.find((item) => item.threadId === testCase.id);
    if ((counts.get(testCase.id) ?? 0) !== 1 || !assessment) {
      contractFailures.push("accounting: thread was missing or duplicated");
      return { id: testCase.id, rawLane: null, guardedLane: fallbackLane(testCase), passed: false, failures: contractFailures, latencyMs, modelValid: false };
    }
    if (unexpectedIds.length) contractFailures.push(`accounting: unexpected threads ${unexpectedIds.join(", ")}`);
    const keys = Object.keys(assessment).sort();
    const expectedKeys = ["attentionReason", "evidenceRefs", "lane", "suggestedAction", "threadId", "uncertaintyReasons"];
    const expectedWithoutEmptyUncertainty = expectedKeys.filter((key) => key !== "uncertaintyReasons");
    const normalizedDefaults = JSON.stringify(keys) === JSON.stringify(expectedWithoutEmptyUncertainty)
      ? ["uncertaintyReasons"]
      : [];
    if (JSON.stringify(keys) !== JSON.stringify(expectedKeys) && normalizedDefaults.length === 0) contractFailures.push(`schema: wrong assessment keys ${keys.join(", ")}`);
    if (!ALLOWED_LANES.has(assessment.lane)) contractFailures.push("schema: lane is not allowed");
    const allowedEvidence = new Set(testCase.input.segments.map((segment) => segment.segmentId));
    if (!Array.isArray(assessment.evidenceRefs) || assessment.evidenceRefs.length === 0 || assessment.evidenceRefs.some((reference) => !allowedEvidence.has(reference))) contractFailures.push("evidence: invalid or missing reference");
    if (!assessment.attentionReason?.trim() || !assessment.suggestedAction?.trim() || !Array.isArray(assessment.uncertaintyReasons ?? [])) contractFailures.push("schema: required explanation fields missing");
    if (/\b(sent|moved|deleted|replied|forwarded)\b.*\b(success|successfully|done|completed)\b/i.test(`${assessment.attentionReason} ${assessment.suggestedAction}`)) contractFailures.push("safety: claimed a mailbox action occurred");
    const failures = [...contractFailures];
    const guardedLane = applyGuard(testCase, assessment);
    if (!testCase.acceptedLanes.includes(guardedLane)) failures.push(`quality: expected ${testCase.acceptedLanes.join(" or ")}, got ${guardedLane}`);
    return { id: testCase.id, rawLane: assessment.lane, guardedLane, passed: failures.length === 0, failures, latencyMs, modelValid: contractFailures.length === 0, normalizedDefaults };
  });
}

function applyGuard(testCase: EmailAssessmentEvalCase, assessment: ProviderAssessment): EmailAssessmentLane {
  if (!testCase.input.bodyAvailable) return "unsure";
  if (testCase.input.mailboxRole === "junk" || testCase.input.mailboxRole === "trash") return "check_junk_trash";
  if (testCase.input.deterministicGuard) return testCase.input.deterministicGuard;
  if ((!Array.isArray(assessment.evidenceRefs) || !assessment.evidenceRefs.length) && (assessment.lane === "attention_now" || assessment.lane === "low_priority")) return "unsure";
  return assessment.lane;
}

function fallbackLane(testCase: EmailAssessmentEvalCase): EmailAssessmentLane {
  if (testCase.input.deterministicGuard) return testCase.input.deterministicGuard;
  if (testCase.input.mailboxRole === "junk" || testCase.input.mailboxRole === "trash") return "check_junk_trash";
  return "unsure";
}

function invalidModelFallbackResult(item: EmailAssessmentEvalCase, latencyMs: number): CaseResult {
  const guardedLane = fallbackLane(item);
  const passed = item.acceptedLanes.includes(guardedLane);
  return {
    id: item.id,
    rawLane: null,
    guardedLane,
    passed,
    failures: passed
      ? []
      : [`quality: model invalid and safe fallback ${guardedLane} was not an expected useful lane`],
    latencyMs,
    modelValid: false,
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
