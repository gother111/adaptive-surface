import type { ObjectiveKind, ObjectiveRouteKind } from "@/objectives/objective-types";
import type { SurfaceKind } from "@/types/surface";

export type ModelIntentRefinementStatus =
  | "used"
  | "not_configured"
  | "unavailable"
  | "invalid_response";

export interface ModelIntentRefinement {
  status: ModelIntentRefinementStatus;
  provider: "ollama";
  model: string;
  routedUtterance: string | null;
  objectiveKind: ObjectiveKind | "unknown";
  route: ObjectiveRouteKind | "unknown";
  confidence: number;
  reason: string;
  latencyMs: number | null;
  warnings: string[];
}

export interface LocalModelInfo {
  name: string;
  parameterSize?: string | null;
  family?: string | null;
  capabilities: string[];
  canGenerate: boolean;
  canEmbed: boolean;
}

/** Status of the local Ollama server (the primary intelligence provider). */
export interface LocalModelStatus {
  provider: "ollama";
  reachable: boolean;
  baseUrl: string;
  models: LocalModelInfo[];
  preferredModel: string | null;
  generationReady: boolean;
  embeddingReady: boolean;
  message: string;
}

export interface LocalIntentRefineRequest {
  transcript: string;
  localIntentTitle?: string | null;
  localIntentKind?: string | null;
  activeObjectiveKind?: ObjectiveKind | null;
  activeSurfaceKind?: SurfaceKind | string | null;
  model?: string | null;
}

export type GenerateSurfaceTextKind = "email_body" | "email_transform" | "summary";

export interface GenerateSurfaceTextRequest {
  requestId: string;
  kind: GenerateSurfaceTextKind;
  instruction: string;
  model?: string | null;
  currentText?: string | null;
  context?: string | null;
}

export interface GenerateChunkPayload {
  requestId: string;
  delta: string;
  done: boolean;
  truncated: boolean;
  error?: string;
}

export interface ModelRoutingState {
  enabled: boolean;
  phase: "idle" | "checking" | "routing" | "used" | "fallback" | "error";
  requestId: string | null;
  localModel: LocalModelStatus | null;
  lastRefinement: ModelIntentRefinement | null;
  lastError: string | null;
}
