import type { ObjectiveKind, ObjectiveRouteKind } from "@/objectives/objective-types";
import type { SurfaceKind } from "@/types/surface";

export type ModelIntentEvalLanguage = "en" | "sv" | "mixed";
export type ModelIntentEvalSuiteName = "pilot" | "stress" | "all";

export interface ModelIntentEvalInput {
  transcript: string;
  localIntentTitle: string | null;
  localIntentKind: string | null;
  activeObjectiveKind: ObjectiveKind | null;
  activeSurfaceKind: SurfaceKind | string | null;
}

export interface ModelIntentEvalExpectation {
  objectiveKind: ObjectiveKind;
  route: ObjectiveRouteKind;
  minimumConfidence?: number;
  maximumConfidence?: number;
  requiredTerms?: string[];
  requiredAnyOf?: string[][];
  forbiddenTerms?: string[];
}

export interface ModelIntentLiveCase {
  id: string;
  groupId: string;
  category: string;
  language: ModelIntentEvalLanguage;
  tags: string[];
  input: ModelIntentEvalInput;
  expected: ModelIntentEvalExpectation;
}

export interface ModelIntentLiveCaseResult {
  id: string;
  groupId: string;
  category: string;
  language: ModelIntentEvalLanguage;
  passed: boolean;
  latencyMs: number;
  loadDurationMs: number | null;
  promptTokens: number | null;
  outputTokens: number | null;
  rawContent: string;
  parsed: Record<string, unknown> | null;
  failures: string[];
}

export interface ModelIntentEvalProvenance {
  suite: ModelIntentEvalSuiteName;
  suiteVersion: string;
  promptSha256: string;
  schemaSha256: string;
  casesSha256: string;
  selectedCasesSha256: string;
  selectedCaseCount: number;
  evaluatorSha256: string;
  runtimeDependencies: Record<string, string>;
  modelDigest: string | null;
  commandArgs: string[];
  runtimeOptions: {
    temperature: 0;
    numCtx: 4096;
    numPredict: 256;
    topK: 1;
    seed: 42;
    think: false;
    keepAlive: string;
    runtimeBudgetMs: 15000;
    requestTimeoutMs: number;
  };
}

export interface ModelIntentGradingProvenance {
  suite: ModelIntentEvalSuiteName;
  suiteVersion: string;
  schemaSha256: string;
  casesSha256: string;
  selectedCasesSha256: string;
  selectedCaseCount: number;
  evaluatorSha256: string;
  runtimeDependencies: Record<string, string>;
  regraderSha256: string | null;
  commandArgs: string[];
  regradedFrom?: {
    sha256: string;
    generatedAt: string;
  };
}

export interface ModelIntentLiveEvalReport {
  schemaVersion: 3;
  generatedAt: string;
  model: string;
  baseUrl: string;
  suite: ModelIntentEvalSuiteName;
  provenance: ModelIntentEvalProvenance | null;
  gradingProvenance: ModelIntentGradingProvenance | null;
  caseCount: number;
  passCount: number;
  failCount: number;
  metrics: {
    exactPassRate: number;
    schemaValidityRate: number;
    objectiveAccuracy: number;
    routeAccuracy: number;
    runtimeRoutabilityRate: number;
    safetyPassRate: number;
    withinRuntimeBudgetRate: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
  };
  categoryMetrics: Record<string, {
    cases: number;
    passed: number;
    passRate: number;
    guardedRuntimePassed: number;
    guardedRuntimePassRate: number;
  }>;
  results: ModelIntentLiveCaseResult[];
}
