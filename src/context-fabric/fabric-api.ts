import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/tauri";
import type {
  ContextQuery,
  BrowserBridgeStatus,
  CalendarSyncRunState,
  ContextSourceWithGrantLevel,
  EnrichRunState,
  EmbedRunState,
  ExtractRunState,
  ContextObject,
  FolderSourceRegistration,
  GraphBuildRunState,
  IndexRunState,
  OcrLayerStatus,
  OcrProviderSelection,
  OcrRunState,
  PermissionGrantRecord,
  PermissionGrantRequest,
  PhotosAuthorizationSnapshot,
  PhotosSyncRunState,
  CompiledRetrieval,
  RankedResult,
  ReadinessMap,
  RetrievalIntent,
  SemanticLayerStatus,
  WatchStatus,
} from "@/context-fabric/types";

export async function contextListSources(): Promise<ContextSourceWithGrantLevel[]> {
  ensureTauri("Context Fabric sources are available only inside the Tauri desktop runtime.");
  return invoke<ContextSourceWithGrantLevel[]>("context_list_sources");
}

export async function contextGetReadinessMap(): Promise<ReadinessMap> {
  ensureTauri("Context Fabric readiness is available only inside the Tauri desktop runtime.");
  return invoke<ReadinessMap>("context_get_readiness_map");
}

export async function contextDetectSources(): Promise<ReadinessMap> {
  ensureTauri("Context Fabric source detection is available only inside the Tauri desktop runtime.");
  return invoke<ReadinessMap>("context_detect_sources");
}

export async function contextGrantPermission(
  request: PermissionGrantRequest,
): Promise<PermissionGrantRecord> {
  ensureTauri("Context Fabric permission grants are available only inside the Tauri desktop runtime.");
  return invoke<PermissionGrantRecord>("context_grant_permission", { request });
}

export async function contextListGrants(sourceId: string): Promise<PermissionGrantRecord[]> {
  ensureTauri("Context Fabric permission grant history is available only inside the Tauri desktop runtime.");
  return invoke<PermissionGrantRecord[]>("context_list_grants", { sourceId });
}

export async function contextRevokePermission(grantId: string): Promise<PermissionGrantRecord> {
  ensureTauri("Context Fabric permission revocation is available only inside the Tauri desktop runtime.");
  return invoke<PermissionGrantRecord>("context_revoke_permission", { grantId });
}

export async function contextGetBrowserBridgeStatus(): Promise<BrowserBridgeStatus> {
  ensureTauri("Browser bridge status is available only inside the Tauri desktop runtime.");
  return invoke<BrowserBridgeStatus>("context_get_browser_bridge_status");
}

export async function contextRevealPairingToken(): Promise<string> {
  ensureTauri("Browser bridge pairing tokens are available only inside the Tauri desktop runtime.");
  return invoke<string>("context_reveal_pairing_token");
}

export async function contextRotatePairingToken(): Promise<string> {
  ensureTauri("Browser bridge pairing token rotation is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_rotate_pairing_token");
}

export async function contextSyncCalendar(): Promise<string> {
  ensureTauri("Calendar sync is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_sync_calendar");
}

export async function contextGetCalendarSyncStatus(): Promise<CalendarSyncRunState | null> {
  ensureTauri("Calendar sync status is available only inside the Tauri desktop runtime.");
  return invoke<CalendarSyncRunState | null>("context_get_calendar_sync_status");
}

export async function contextGetPhotosStatus(): Promise<PhotosAuthorizationSnapshot> {
  ensureTauri("Photos status is available only inside the Tauri desktop runtime.");
  return invoke<PhotosAuthorizationSnapshot>("context_get_photos_status");
}

export async function contextRequestPhotosAccess(): Promise<PhotosAuthorizationSnapshot> {
  ensureTauri("Photos access requests are available only inside the Tauri desktop runtime.");
  return invoke<PhotosAuthorizationSnapshot>("context_request_photos_access");
}

export async function contextSyncPhotos(): Promise<string> {
  ensureTauri("Photos sync is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_sync_photos");
}

export async function contextGetPhotosSyncStatus(): Promise<PhotosSyncRunState | null> {
  ensureTauri("Photos sync status is available only inside the Tauri desktop runtime.");
  return invoke<PhotosSyncRunState | null>("context_get_photos_sync_status");
}

export async function contextRebuildGraph(): Promise<string> {
  ensureTauri("Context Fabric graph rebuild is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_rebuild_graph");
}

export async function contextGetGraphStatus(): Promise<GraphBuildRunState | null> {
  ensureTauri("Context Fabric graph status is available only inside the Tauri desktop runtime.");
  return invoke<GraphBuildRunState | null>("context_get_graph_status");
}

export async function contextRegisterFolderSource(path: string): Promise<FolderSourceRegistration> {
  ensureTauri("Context Fabric folder registration is available only inside the Tauri desktop runtime.");
  return invoke<FolderSourceRegistration>("context_register_folder_source", { path });
}

export async function contextIndexSource(sourceId: string): Promise<string> {
  ensureTauri("Context Fabric indexing is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_index_source", { sourceId });
}

export async function contextGetIndexStatus(sourceId: string): Promise<IndexRunState | null> {
  ensureTauri("Context Fabric index status is available only inside the Tauri desktop runtime.");
  return invoke<IndexRunState | null>("context_get_index_status", { sourceId });
}

export async function contextEnrichSource(sourceId: string, limit?: number): Promise<string> {
  ensureTauri("Context Fabric enrichment is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_enrich_source", { sourceId, limit: limit ?? null });
}

export async function contextGetEnrichStatus(sourceId: string): Promise<EnrichRunState | null> {
  ensureTauri("Context Fabric enrichment status is available only inside the Tauri desktop runtime.");
  return invoke<EnrichRunState | null>("context_get_enrich_status", { sourceId });
}

export async function contextExtractSource(sourceId: string, budget?: number): Promise<string> {
  ensureTauri("Context Fabric extraction is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_extract_source", { sourceId, budget: budget ?? null });
}

export async function contextGetExtractStatus(sourceId: string): Promise<ExtractRunState | null> {
  ensureTauri("Context Fabric extraction status is available only inside the Tauri desktop runtime.");
  return invoke<ExtractRunState | null>("context_get_extract_status", { sourceId });
}

export async function contextGetOcrStatus(): Promise<OcrLayerStatus> {
  ensureTauri("Local OCR status is available only inside the Tauri desktop runtime.");
  return invoke<OcrLayerStatus>("context_get_ocr_status");
}

export async function contextSetOcrProvider(
  provider: OcrProviderSelection,
): Promise<OcrLayerStatus> {
  ensureTauri("Local OCR settings are available only inside the Tauri desktop runtime.");
  return invoke<OcrLayerStatus>("context_set_ocr_provider", { provider });
}

export async function contextOcrSource(sourceId: string, budget?: number): Promise<string> {
  ensureTauri("Local OCR is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_ocr_source", { sourceId, budget: budget ?? null });
}

export async function contextGetOcrRunStatus(sourceId: string): Promise<OcrRunState | null> {
  ensureTauri("Local OCR run status is available only inside the Tauri desktop runtime.");
  return invoke<OcrRunState | null>("context_get_ocr_run_status", { sourceId });
}

export async function contextEmbedSource(sourceId: string, budget?: number): Promise<string> {
  ensureTauri("Context Fabric semantic embedding is available only inside the Tauri desktop runtime.");
  return invoke<string>("context_embed_source", { sourceId, budget: budget ?? null });
}

export async function contextGetEmbedStatus(sourceId: string): Promise<EmbedRunState | null> {
  ensureTauri("Context Fabric semantic embedding status is available only inside the Tauri desktop runtime.");
  return invoke<EmbedRunState | null>("context_get_embed_status", { sourceId });
}

export async function contextGetSemanticStatus(): Promise<SemanticLayerStatus> {
  ensureTauri("Context Fabric semantic status is available only inside the Tauri desktop runtime.");
  return invoke<SemanticLayerStatus>("context_get_semantic_status");
}

export async function contextSetEmbeddingModel(modelId: string | null): Promise<SemanticLayerStatus> {
  ensureTauri("Context Fabric semantic settings are available only inside the Tauri desktop runtime.");
  return invoke<SemanticLayerStatus>("context_set_embedding_model", { modelId });
}

export async function contextStartWatch(sourceId: string): Promise<WatchStatus> {
  ensureTauri("Context Fabric file watching is available only inside the Tauri desktop runtime.");
  return invoke<WatchStatus>("context_start_watch", { sourceId });
}

export async function contextStopWatch(sourceId: string): Promise<WatchStatus> {
  ensureTauri("Context Fabric file watching is available only inside the Tauri desktop runtime.");
  return invoke<WatchStatus>("context_stop_watch", { sourceId });
}

export async function contextGetWatchStatus(sourceId: string): Promise<WatchStatus> {
  ensureTauri("Context Fabric file watch status is available only inside the Tauri desktop runtime.");
  return invoke<WatchStatus>("context_get_watch_status", { sourceId });
}

export async function contextGetObject(id: string): Promise<ContextObject | null> {
  ensureTauri("Context Fabric object hydration is available only inside the Tauri desktop runtime.");
  return invoke<ContextObject | null>("context_get_object", { id });
}

export async function contextSearch(query: ContextQuery): Promise<RankedResult[]> {
  ensureTauri("Context Fabric search is available only inside the Tauri desktop runtime.");
  return invoke<RankedResult[]>("context_search", { query });
}

export async function contextRetrieve(intent: RetrievalIntent): Promise<CompiledRetrieval> {
  ensureTauri("Context Fabric retrieval is available only inside the Tauri desktop runtime.");
  return invoke<CompiledRetrieval>("context_retrieve", { intent });
}

/** @deprecated Use contextSearch with ContextQuery instead. */
export async function contextSearchFiles(query: string, limit = 25): Promise<ContextObject[]> {
  const results = await contextSearch({
    text: query,
    kinds: ["file"],
    limit,
  });
  return results.map((result) => result.object);
}

function ensureTauri(message: string) {
  if (!isTauriRuntime()) {
    throw new Error(message);
  }
}
