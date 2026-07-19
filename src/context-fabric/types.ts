import type { RetrieveContextIntent } from "@/context-fabric/retrieve-intent";

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export enum PermissionLevel {
  Detected = 0,
  Metadata = 1,
  Preview = 2,
  Content = 3,
  LiveContext = 4,
  Action = 5,
}

export interface ContextObject {
  id: string;
  kind: string;
  source: ContextObjectSource;
  title: string;
  textPreview: string | null;
  summary: string | null;
  time: ContextObjectTime;
  entities: JsonValue;
  media: JsonValue;
  retrieval: ContextObjectRetrieval;
  privacy: ContextObjectPrivacy;
  provenance: ContextObjectProvenance;
  freshness: ContextObjectFreshness;
}

export interface ContextQuery {
  text?: string | null;
  kinds?: string[];
  extensions?: string[];
  sourceIds?: string[];
  modifiedAfter?: number | null;
  modifiedBefore?: number | null;
  usedAfter?: number | null;
  limit?: number;
}

export interface RankedResult {
  object: ContextObject;
  score: number;
  evidence: ContextEvidence[];
}

export interface EventGroup {
  event: RankedResult;
  memberObjectIds: string[];
  memberCountsByKind: Record<string, number>;
  anchorConfidence: number;
}

export type RetrievalIntent = RetrieveContextIntent;

export interface RetrievalPlan {
  intent: RetrievalIntent;
  steps: PlanStep[];
  compiledAt: number;
}

export interface PlanStep {
  index: number;
  channel: string;
  rationale: string;
  query: ContextQuery;
}

export interface CompiledRetrieval {
  plan: RetrievalPlan;
  results: RankedResult[];
  eventGroups: EventGroup[];
  perStepCounts: number[];
}

export interface ContextObjectSource {
  adapter: string;
  externalId: string;
  uri: string | null;
  permissionScope: JsonValue;
}

export interface ContextObjectTime {
  createdAt: number | null;
  modifiedAt: number | null;
  lastUsedAt: number | null;
  eventStart: number | null;
  eventEnd: number | null;
  capturedAt?: number | null;
}

export interface ContextObjectRetrieval {
  lexicalTokens: string[];
  embeddingIds: string[];
  rankHints: JsonValue;
  confidence: number;
}

export interface ContextObjectPrivacy {
  sensitivity: string;
  localOnly: boolean;
  redactionPolicy: string;
}

export interface ContextObjectProvenance {
  indexedAt: number;
  extractorVersion: string;
  evidence: ContextEvidence[];
}

export interface ContextEvidence {
  kind: string;
  label: string;
  uri: string | null;
  snippet: string | null;
}

export interface ContextObjectFreshness {
  sourceUpdatedAt: number | null;
  indexedAt: number;
  extractionVersion: string;
  embeddingVersion: string | null;
  staleAfter: number | null;
  lastVerifiedAt: number | null;
}

export interface ContextSource {
  id: string;
  adapter: string;
  label: string;
  kind: string;
  rootUri: string | null;
  detectedAt: number;
  health: string;
  config: JsonValue;
}

export interface ContextSourceWithGrantLevel {
  source: ContextSource;
  effectiveLevel: PermissionLevel;
}

export interface BrowserBridgeStatus {
  paired: boolean;
  tokenExists: boolean;
  source: ContextSource;
  effectiveLevel: PermissionLevel;
}

export type CalendarSyncRunStatus = "queued" | "running" | "completed" | "failed";

export interface CalendarSyncSummary {
  fetched: number;
  indexed: number;
  updated: number;
  removed: number;
  durationMs: number;
}

export interface CalendarSyncRunState {
  runId: string;
  sourceId: string;
  status: CalendarSyncRunStatus;
  startedAt: number;
  completedAt: number | null;
  lastSummary: CalendarSyncSummary | null;
  error: string | null;
}

export interface PhotosAuthorizationSnapshot {
  statusRaw: number;
  status: string;
  authorized: boolean;
  accessLevel: string;
}

export type PhotosSyncRunStatus = "queued" | "running" | "completed" | "failed";

export interface PhotosSyncSummary {
  fetched: number;
  indexed: number;
  updated: number;
  removed: number;
  durationMs: number;
}

export interface PhotosSyncRunState {
  runId: string;
  sourceId: string;
  status: PhotosSyncRunStatus;
  startedAt: number;
  completedAt: number | null;
  lastSummary: PhotosSyncSummary | null;
  error: string | null;
}

export type GraphBuildRunStatus = "queued" | "running" | "completed" | "failed";

export interface GraphBuildSummary {
  eventCount: number;
  linkableObjectCount: number;
  eventEntityEdgeCount: number;
  temporalEdgeCount: number;
  lexicalEdgeCount: number;
  totalNodeCount: number;
  totalEdgeCount: number;
  durationMs: number;
}

export interface GraphBuildRunState {
  runId: string;
  status: GraphBuildRunStatus;
  startedAt: number;
  completedAt: number | null;
  lastSummary: GraphBuildSummary | null;
  error: string | null;
}

export interface SourceReadiness {
  source: ContextSource;
  effectiveLevel: PermissionLevel;
  status: string;
  recommendedNextStep: string;
}

export interface ReadinessMap {
  detectedSourceCount: number;
  grantedSourceCount: number;
  graphCounts: GraphCounts;
  sources: SourceReadiness[];
  recommendedNextSteps: string[];
}

export interface GraphCounts {
  nodeCount: number;
  edgeCount: number;
}

export interface PermissionGrantRequest {
  sourceId: string;
  level: PermissionLevel;
  scope: JsonValue;
  grantedVia?: string | null;
}

export interface PermissionGrantRecord {
  id: string;
  sourceId: string;
  level: PermissionLevel;
  scope: JsonValue;
  grantedAt: number;
  revokedAt: number | null;
  grantedVia: string | null;
}

export interface FolderSourceRegistration {
  source: ContextSource;
  grant: PermissionGrantRecord;
}

export type IndexRunStatus = "queued" | "running" | "completed" | "failed";

export interface IndexRunSummary {
  filesSeen: number;
  indexed: number;
  updated: number;
  removed: number;
  skipped: number;
  truncated: boolean;
  durationMs: number;
}

export interface IndexRunState {
  runId: string;
  sourceId: string;
  status: IndexRunStatus;
  startedAt: number;
  completedAt: number | null;
  lastSummary: IndexRunSummary | null;
  error: string | null;
}

export type EnrichRunStatus = "queued" | "running" | "completed" | "failed";

export interface EnrichRunSummary {
  selected: number;
  enriched: number;
  skipped: number;
  failed: number;
  durationMs: number;
}

export interface EnrichRunState {
  runId: string;
  sourceId: string;
  status: EnrichRunStatus;
  startedAt: number;
  completedAt: number | null;
  lastSummary: EnrichRunSummary | null;
  error: string | null;
}

export type ExtractRunStatus = "queued" | "running" | "completed" | "failed";

export interface ExtractRunSummary {
  enqueued: number;
  processed: number;
  succeeded: number;
  failed: number;
  skippedTooLarge: number;
  remaining: number;
  durationMs: number;
}

export interface ExtractRunState {
  runId: string;
  sourceId: string;
  status: ExtractRunStatus;
  startedAt: number;
  completedAt: number | null;
  lastSummary: ExtractRunSummary | null;
  error: string | null;
}

export type OcrProviderSelection = "disabled" | "apple-vision" | "unlimited-ocr";

export interface OcrLayerStatus {
  configuredProvider: OcrProviderSelection;
  activeProvider: string | null;
  state: "ready" | "fallback" | "disabled" | "unavailable";
  protocolVersion: "ocr.v1";
  endpoint: string;
  modelId: string | null;
  modelRevision: string | null;
  workerModelLoaded: boolean;
  fallbackProvider: string | null;
  oneShotMultiPageEnabled: boolean;
  message: string;
}

export type OcrRunStatus = "queued" | "running" | "completed" | "failed";

export interface OcrRunSummary {
  selected: number;
  processed: number;
  succeeded: number;
  failed: number;
  fallbacks: number;
  skippedExistingText: number;
  skippedTooLarge: number;
  skippedUntrusted: number;
  remaining: number;
  durationMs: number;
}

export interface OcrRunState {
  runId: string;
  sourceId: string;
  status: OcrRunStatus;
  startedAt: number;
  completedAt: number | null;
  lastSummary: OcrRunSummary | null;
  error: string | null;
}

export type EmbedRunStatus = "queued" | "running" | "completed" | "failed";

export interface EmbedRunSummary {
  selected: number;
  embedded: number;
  skippedNoText: number;
  skippedWrongDims: number;
  failed: number;
  cleanedOldVersions: number;
  remaining: number;
  durationMs: number;
}

export interface EmbedRunState {
  runId: string;
  sourceId: string;
  status: EmbedRunStatus;
  startedAt: number;
  completedAt: number | null;
  lastSummary: EmbedRunSummary | null;
  error: string | null;
}

export interface SemanticLayerStatus {
  provider: string;
  available: boolean;
  modelId: string;
  dimensions: number;
  embeddedObjectCount: number;
}

export type WatchLifecycleState = "idle" | "watching" | "failed";

export interface WatchApplySummary {
  upserted: number;
  removed: number;
  dropped: number;
  invalidated: number;
  enqueued: number;
  durationMs: number;
  appliedAt: number;
}

export interface WatchStatus {
  sourceId: string;
  state: WatchLifecycleState;
  applying: boolean;
  startedAt: number | null;
  lastApplySummary: WatchApplySummary | null;
  error: string | null;
}
