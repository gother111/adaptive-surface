import {
  contextGetBrowserBridgeStatus,
  contextGetCalendarSyncStatus,
  contextGetEmbedStatus,
  contextGetEnrichStatus,
  contextGetExtractStatus,
  contextGetGraphStatus,
  contextGetIndexStatus,
  contextGetPhotosStatus,
  contextGetPhotosSyncStatus,
  contextGetReadinessMap,
  contextGetSemanticStatus,
  contextGetWatchStatus,
  contextListSources,
} from "@/context-fabric/fabric-api";
import {
  PermissionLevel,
  type BrowserBridgeStatus,
  type CalendarSyncRunState,
  type ContextSource,
  type ContextSourceWithGrantLevel,
  type EmbedRunState,
  type EnrichRunState,
  type ExtractRunState,
  type GraphBuildRunState,
  type IndexRunState,
  type PhotosAuthorizationSnapshot,
  type PhotosSyncRunState,
  type ReadinessMap,
  type SemanticLayerStatus,
  type WatchStatus,
} from "@/context-fabric/types";

export type SourceHealthStatus = "ok" | "attention" | "off";
export type SourceHealthLineKind = "files" | "browser" | "calendar" | "photos" | "graph" | "semantic";
export type SourceHealthSettingsTargetId =
  | "context-source-files"
  | "context-source-browser"
  | "context-source-calendar"
  | "context-source-photos"
  | "context-source-graph"
  | "context-source-semantic";

export interface SourceHealthLine {
  kind: SourceHealthLineKind;
  label: string;
  summary: string;
  status: SourceHealthStatus;
  targetId: SourceHealthSettingsTargetId;
  unavailable?: boolean;
}

export type IndexingActivityKind = "index" | "enrich" | "extract" | "embed" | "watch" | "calendar" | "photos";

export interface IndexingActivity {
  id: string;
  kind: IndexingActivityKind;
  label: string;
  source: string;
  state: "queued" | "running";
  summary: string;
  startedAt: number;
}

export interface SourceHealthSnapshot {
  loadedAt: number;
  lines: SourceHealthLine[];
  activities: IndexingActivity[];
  hasActiveRuns: boolean;
  watchingFolderCount: number;
  unavailableSections: SourceHealthLineKind[];
  missingStatusApis: string[];
}

export interface SourceHealthApi {
  listSources: () => Promise<ContextSourceWithGrantLevel[]>;
  getReadinessMap: () => Promise<ReadinessMap>;
  getBrowserBridgeStatus: () => Promise<BrowserBridgeStatus>;
  getCalendarSyncStatus: () => Promise<CalendarSyncRunState | null>;
  getPhotosStatus: () => Promise<PhotosAuthorizationSnapshot>;
  getPhotosSyncStatus: () => Promise<PhotosSyncRunState | null>;
  getGraphStatus: () => Promise<GraphBuildRunState | null>;
  getIndexStatus: (sourceId: string) => Promise<IndexRunState | null>;
  getEnrichStatus: (sourceId: string) => Promise<EnrichRunState | null>;
  getExtractStatus: (sourceId: string) => Promise<ExtractRunState | null>;
  getEmbedStatus: (sourceId: string) => Promise<EmbedRunState | null>;
  getSemanticStatus: () => Promise<SemanticLayerStatus>;
  getWatchStatus: (sourceId: string) => Promise<WatchStatus>;
}

export interface LoadSourceHealthOptions {
  api?: SourceHealthApi;
  now?: number;
}

interface SourceRunStatuses {
  source: ContextSource;
  index: PromiseSettledResult<IndexRunState | null>;
  enrich: PromiseSettledResult<EnrichRunState | null>;
  extract: PromiseSettledResult<ExtractRunState | null>;
  embed: PromiseSettledResult<EmbedRunState | null>;
  watch: PromiseSettledResult<WatchStatus>;
}

const defaultSourceHealthApi: SourceHealthApi = {
  listSources: contextListSources,
  getReadinessMap: contextGetReadinessMap,
  getBrowserBridgeStatus: contextGetBrowserBridgeStatus,
  getCalendarSyncStatus: contextGetCalendarSyncStatus,
  getPhotosStatus: contextGetPhotosStatus,
  getPhotosSyncStatus: contextGetPhotosSyncStatus,
  getGraphStatus: contextGetGraphStatus,
  getIndexStatus: contextGetIndexStatus,
  getEnrichStatus: contextGetEnrichStatus,
  getExtractStatus: contextGetExtractStatus,
  getEmbedStatus: contextGetEmbedStatus,
  getSemanticStatus: contextGetSemanticStatus,
  getWatchStatus: contextGetWatchStatus,
};

export async function loadSourceHealth(options: LoadSourceHealthOptions = {}): Promise<SourceHealthSnapshot> {
  const api = options.api ?? defaultSourceHealthApi;
  const now = options.now ?? Date.now();

  const [
    sourcesResult,
    readinessResult,
    browserResult,
    calendarResult,
    photosAuthResult,
    photosSyncResult,
    graphResult,
    semanticResult,
  ] = await Promise.allSettled([
    api.listSources(),
    api.getReadinessMap(),
    api.getBrowserBridgeStatus(),
    api.getCalendarSyncStatus(),
    api.getPhotosStatus(),
    api.getPhotosSyncStatus(),
    api.getGraphStatus(),
    api.getSemanticStatus(),
  ] as const);

  const sources = valueOr(sourcesResult, []);
  const sourceRunStatuses = await loadPerSourceRunStatuses(api, sources);

  return assembleSourceHealth({
    now,
    sourcesResult,
    readinessResult,
    browserResult,
    calendarResult,
    photosAuthResult,
    photosSyncResult,
    graphResult,
    semanticResult,
    sourceRunStatuses,
  });
}

export function sourceHealthSummaryLines(snapshot: SourceHealthSnapshot): string[] {
  return snapshot.lines.map((line) => `${line.label}: ${line.summary}`);
}

export function shouldPollIndexingProgress(panelVisible: boolean, hasActiveRuns: boolean): boolean {
  return panelVisible && hasActiveRuns;
}

async function loadPerSourceRunStatuses(
  api: SourceHealthApi,
  sources: ContextSourceWithGrantLevel[],
): Promise<SourceRunStatuses[]> {
  const sourceResults = await Promise.allSettled(
    sources.map(async (item) => {
      const [index, enrich, extract, embed, watch] = await Promise.allSettled([
        api.getIndexStatus(item.source.id),
        api.getEnrichStatus(item.source.id),
        api.getExtractStatus(item.source.id),
        api.getEmbedStatus(item.source.id),
        api.getWatchStatus(item.source.id),
      ] as const);

      return {
        source: item.source,
        index,
        enrich,
        extract,
        embed,
        watch,
      };
    }),
  );

  return sourceResults.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
}

function assembleSourceHealth({
  now,
  sourcesResult,
  readinessResult,
  browserResult,
  calendarResult,
  photosAuthResult,
  photosSyncResult,
  graphResult,
  semanticResult,
  sourceRunStatuses,
}: {
  now: number;
  sourcesResult: PromiseSettledResult<ContextSourceWithGrantLevel[]>;
  readinessResult: PromiseSettledResult<ReadinessMap>;
  browserResult: PromiseSettledResult<BrowserBridgeStatus>;
  calendarResult: PromiseSettledResult<CalendarSyncRunState | null>;
  photosAuthResult: PromiseSettledResult<PhotosAuthorizationSnapshot>;
  photosSyncResult: PromiseSettledResult<PhotosSyncRunState | null>;
  graphResult: PromiseSettledResult<GraphBuildRunState | null>;
  semanticResult: PromiseSettledResult<SemanticLayerStatus>;
  sourceRunStatuses: SourceRunStatuses[];
}): SourceHealthSnapshot {
  const sources = valueOr(sourcesResult, []);
  const readiness = valueOr(readinessResult, null);
  const browser = valueOr(browserResult, null);
  const calendar = valueOr(calendarResult, null);
  const photosAuth = valueOr(photosAuthResult, null);
  const photosSync = valueOr(photosSyncResult, null);
  const graph = valueOr(graphResult, null);
  const semantic = valueOr(semanticResult, null);

  const unavailableSections: SourceHealthLineKind[] = [];
  const lines: SourceHealthLine[] = [
    filesLine(sourcesResult, sources, unavailableSections),
    browserLine(browserResult, browser, unavailableSections),
    calendarLine(calendarResult, sources, calendar, now, unavailableSections),
    photosLine(photosAuthResult, photosSyncResult, sources, photosAuth, photosSync, now, unavailableSections),
    graphLine(readinessResult, readiness, graphResult, graph, unavailableSections),
    semanticLine(semanticResult, semantic, unavailableSections),
  ];
  const activities = activityRows(sources, sourceRunStatuses, calendar, photosSync);
  const watchingFolderCount = sourceRunStatuses.filter(
    (item) => isFileSource(item.source) && valueOr(item.watch, null)?.state === "watching",
  ).length;

  return {
    loadedAt: now,
    lines,
    activities,
    hasActiveRuns: activities.length > 0,
    watchingFolderCount,
    unavailableSections,
    missingStatusApis: ["browser connector mode status"],
  };
}

function filesLine(
  result: PromiseSettledResult<ContextSourceWithGrantLevel[]>,
  sources: ContextSourceWithGrantLevel[],
  unavailableSections: SourceHealthLineKind[],
): SourceHealthLine {
  if (result.status === "rejected") {
    unavailableSections.push("files");
    return unavailableLine("files", "Files", "context-source-files");
  }

  const granted = sources.filter(
    (item) => isFileSource(item.source) && item.effectiveLevel >= PermissionLevel.Metadata,
  );

  if (!granted.length) {
    return {
      kind: "files",
      label: "Files",
      summary: "Disabled",
      status: "off",
      targetId: "context-source-files",
    };
  }

  return {
    kind: "files",
    label: "Files",
    summary: formatSourceList(granted.map((item) => sourceDisplayName(item.source)), "folder"),
    status: "ok",
    targetId: "context-source-files",
  };
}

function browserLine(
  result: PromiseSettledResult<BrowserBridgeStatus>,
  status: BrowserBridgeStatus | null,
  unavailableSections: SourceHealthLineKind[],
): SourceHealthLine {
  if (result.status === "rejected") {
    unavailableSections.push("browser");
    return unavailableLine("browser", "Browser", "context-source-browser");
  }

  if (!status?.paired) {
    return {
      kind: "browser",
      label: "Browser",
      summary: status?.tokenExists ? "token ready, grant live context" : "Disabled",
      status: status?.tokenExists ? "attention" : "off",
      targetId: "context-source-browser",
    };
  }

  return {
    kind: "browser",
    label: "Browser",
    summary: status.effectiveLevel >= PermissionLevel.Action ? "history + bookmarks enabled" : "paired, active tab only",
    status: "ok",
    targetId: "context-source-browser",
  };
}

function calendarLine(
  result: PromiseSettledResult<CalendarSyncRunState | null>,
  sources: ContextSourceWithGrantLevel[],
  status: CalendarSyncRunState | null,
  now: number,
  unavailableSections: SourceHealthLineKind[],
): SourceHealthLine {
  if (result.status === "rejected") {
    unavailableSections.push("calendar");
    return unavailableLine("calendar", "Calendar", "context-source-calendar");
  }

  const source = sources.find((item) => item.source.id === "app:com.apple.iCal");
  const enabled = (source?.effectiveLevel ?? PermissionLevel.Detected) >= PermissionLevel.Preview;

  if (!enabled && !status) {
    return {
      kind: "calendar",
      label: "Calendar",
      summary: "Disabled",
      status: "off",
      targetId: "context-source-calendar",
    };
  }

  if (status?.status === "failed") {
    return {
      kind: "calendar",
      label: "Calendar",
      summary: "sync failed",
      status: "attention",
      targetId: "context-source-calendar",
    };
  }

  if (isRunActive(status?.status)) {
    return {
      kind: "calendar",
      label: "Calendar",
      summary: `sync ${status.status}${formatIndexedCount(status.lastSummary?.indexed, "event")}`,
      status: "attention",
      targetId: "context-source-calendar",
    };
  }

  if (status?.completedAt && status.lastSummary) {
    return {
      kind: "calendar",
      label: "Calendar",
      summary: `synced ${formatRelativeTime(status.completedAt, now)}, ${formatCount(status.lastSummary.indexed, "event")}`,
      status: "ok",
      targetId: "context-source-calendar",
    };
  }

  return {
    kind: "calendar",
    label: "Calendar",
    summary: enabled ? "Enabled, no sync yet" : "Disabled",
    status: enabled ? "attention" : "off",
    targetId: "context-source-calendar",
  };
}

function photosLine(
  authResult: PromiseSettledResult<PhotosAuthorizationSnapshot>,
  syncResult: PromiseSettledResult<PhotosSyncRunState | null>,
  sources: ContextSourceWithGrantLevel[],
  auth: PhotosAuthorizationSnapshot | null,
  sync: PhotosSyncRunState | null,
  now: number,
  unavailableSections: SourceHealthLineKind[],
): SourceHealthLine {
  if (authResult.status === "rejected" || syncResult.status === "rejected") {
    unavailableSections.push("photos");
    return unavailableLine("photos", "Photos", "context-source-photos");
  }

  const source = sources.find((item) => item.source.id === "app:com.apple.Photos");
  const enabled = auth?.authorized === true && (source?.effectiveLevel ?? PermissionLevel.Detected) >= PermissionLevel.Preview;

  if (!enabled) {
    return {
      kind: "photos",
      label: "Photos",
      summary: "Disabled",
      status: "off",
      targetId: "context-source-photos",
    };
  }

  if (sync?.status === "failed") {
    return {
      kind: "photos",
      label: "Photos",
      summary: "sync failed",
      status: "attention",
      targetId: "context-source-photos",
    };
  }

  if (isRunActive(sync?.status)) {
    return {
      kind: "photos",
      label: "Photos",
      summary: `sync ${sync.status}${formatIndexedCount(sync.lastSummary?.indexed, "asset")}`,
      status: "attention",
      targetId: "context-source-photos",
    };
  }

  if (sync?.completedAt && sync.lastSummary) {
    return {
      kind: "photos",
      label: "Photos",
      summary: `synced ${formatRelativeTime(sync.completedAt, now)}, ${formatCount(sync.lastSummary.indexed, "asset")}`,
      status: "ok",
      targetId: "context-source-photos",
    };
  }

  return {
    kind: "photos",
    label: "Photos",
    summary: "Enabled, no sync yet",
    status: "attention",
    targetId: "context-source-photos",
  };
}

function graphLine(
  result: PromiseSettledResult<ReadinessMap>,
  readiness: ReadinessMap | null,
  graphResult: PromiseSettledResult<GraphBuildRunState | null>,
  graph: GraphBuildRunState | null,
  unavailableSections: SourceHealthLineKind[],
): SourceHealthLine {
  if (result.status === "rejected" && graphResult.status === "rejected") {
    unavailableSections.push("graph");
    return unavailableLine("graph", "Graph", "context-source-graph");
  }

  const nodeCount = readiness?.graphCounts.nodeCount ?? graph?.lastSummary?.totalNodeCount ?? 0;
  const edgeCount = readiness?.graphCounts.edgeCount ?? graph?.lastSummary?.totalEdgeCount ?? 0;

  return {
    kind: "graph",
    label: "Graph",
    summary: `${formatCompactNumber(nodeCount)} ${pluralize(nodeCount, "node")} · ${formatCompactNumber(edgeCount)} ${pluralize(edgeCount, "edge")}`,
    status: nodeCount > 0 || edgeCount > 0 ? "ok" : "off",
    targetId: "context-source-graph",
  };
}

function semanticLine(
  result: PromiseSettledResult<SemanticLayerStatus>,
  semantic: SemanticLayerStatus | null,
  unavailableSections: SourceHealthLineKind[],
): SourceHealthLine {
  if (result.status === "rejected") {
    unavailableSections.push("semantic");
    return unavailableLine("semantic", "Semantic", "context-source-semantic");
  }

  if (!semantic?.available) {
    return {
      kind: "semantic",
      label: "Semantic",
      summary: "Ollama not running",
      status: "off",
      targetId: "context-source-semantic",
    };
  }

  return {
    kind: "semantic",
    label: "Semantic",
    summary: `${semantic.modelId} · ${formatEmbeddedCount(semantic.embeddedObjectCount)}`,
    status: semantic.embeddedObjectCount > 0 ? "ok" : "attention",
    targetId: "context-source-semantic",
  };
}

function activityRows(
  sources: ContextSourceWithGrantLevel[],
  sourceRunStatuses: SourceRunStatuses[],
  calendar: CalendarSyncRunState | null,
  photos: PhotosSyncRunState | null,
): IndexingActivity[] {
  const sourceNames = new Map(sources.map((item) => [item.source.id, sourceDisplayName(item.source)]));
  const rows: IndexingActivity[] = [];

  for (const item of sourceRunStatuses) {
    const source = sourceDisplayName(item.source);
    const index = valueOr(item.index, null);
    if (index && isRunActive(index.status)) {
      rows.push({
        id: `${index.runId}:index`,
        kind: "index",
        label: "Index",
        source,
        state: index.status,
        summary: indexSummary(index.lastSummary),
        startedAt: index.startedAt,
      });
    }

    const enrich = valueOr(item.enrich, null);
    if (enrich && isRunActive(enrich.status)) {
      rows.push({
        id: `${enrich.runId}:enrich`,
        kind: "enrich",
        label: "Enrich",
        source,
        state: enrich.status,
        summary: enrichSummary(enrich.lastSummary),
        startedAt: enrich.startedAt,
      });
    }

    const extract = valueOr(item.extract, null);
    if (extract && isRunActive(extract.status)) {
      rows.push({
        id: `${extract.runId}:extract`,
        kind: "extract",
        label: "Extract",
        source,
        state: extract.status,
        summary: extractSummary(extract.lastSummary),
        startedAt: extract.startedAt,
      });
    }

    const embed = valueOr(item.embed, null);
    if (embed && isRunActive(embed.status)) {
      rows.push({
        id: `${embed.runId}:embed`,
        kind: "embed",
        label: "Embed",
        source,
        state: embed.status,
        summary: embedSummary(embed.lastSummary),
        startedAt: embed.startedAt,
      });
    }

    const watch = valueOr(item.watch, null);
    if (watch?.state === "watching" && watch.applying) {
      rows.push({
        id: `${watch.sourceId}:watch-apply`,
        kind: "watch",
        label: "Watch apply",
        source,
        state: "running",
        summary: watchSummary(watch.lastApplySummary),
        startedAt: watch.startedAt ?? watch.lastApplySummary?.appliedAt ?? 0,
      });
    }
  }

  if (calendar && isRunActive(calendar.status)) {
    rows.push({
      id: `${calendar.runId}:calendar`,
      kind: "calendar",
      label: "Calendar sync",
      source: sourceNames.get(calendar.sourceId) ?? "Calendar",
      state: calendar.status,
      summary: calendarSummary(calendar.lastSummary),
      startedAt: calendar.startedAt,
    });
  }

  if (photos && isRunActive(photos.status)) {
    rows.push({
      id: `${photos.runId}:photos`,
      kind: "photos",
      label: "Photos sync",
      source: sourceNames.get(photos.sourceId) ?? "Photos",
      state: photos.status,
      summary: photosSummary(photos.lastSummary),
      startedAt: photos.startedAt,
    });
  }

  return rows.sort((left, right) => left.startedAt - right.startedAt);
}

function unavailableLine(
  kind: SourceHealthLineKind,
  label: string,
  targetId: SourceHealthSettingsTargetId,
): SourceHealthLine {
  return {
    kind,
    label,
    summary: "unavailable",
    status: "attention",
    targetId,
    unavailable: true,
  };
}

function isFileSource(source: ContextSource) {
  return source.adapter === "finder" || source.adapter === "local_files" || source.kind === "local";
}

function sourceDisplayName(source: ContextSource) {
  const raw = source.label || source.rootUri || source.id;
  const trimmed = raw.trim();
  if (!trimmed) {
    return source.id;
  }
  const withoutTrailingSlash = trimmed.replace(/\/+$/, "");
  return withoutTrailingSlash.split("/").pop() || withoutTrailingSlash;
}

function formatSourceList(labels: string[], noun: string) {
  const unique = Array.from(new Set(labels.filter(Boolean)));
  if (!unique.length) {
    return "Disabled";
  }
  if (unique.length <= 2) {
    return unique.join(", ");
  }
  return `${unique.slice(0, 2).join(", ")}, +${unique.length - 2} ${pluralize(unique.length - 2, noun)}`;
}

function formatIndexedCount(count: number | undefined, noun: string) {
  if (typeof count !== "number") {
    return "";
  }
  return `, ${formatCount(count, noun)}`;
}

function indexSummary(summary: IndexRunState["lastSummary"]) {
  if (!summary) {
    return "No summary yet";
  }
  const truncated = summary.truncated ? " · truncated" : "";
  return `${summary.filesSeen.toLocaleString()} seen · ${summary.indexed.toLocaleString()} indexed · ${summary.updated.toLocaleString()} updated${truncated}`;
}

function enrichSummary(summary: EnrichRunState["lastSummary"]) {
  if (!summary) {
    return "No summary yet";
  }
  return `${summary.selected.toLocaleString()} selected · ${summary.enriched.toLocaleString()} enriched · ${summary.failed.toLocaleString()} failed`;
}

function extractSummary(summary: ExtractRunState["lastSummary"]) {
  if (!summary) {
    return "No summary yet";
  }
  return `${summary.processed.toLocaleString()} processed · ${summary.succeeded.toLocaleString()} succeeded · ${summary.remaining.toLocaleString()} remaining`;
}

function embedSummary(summary: EmbedRunState["lastSummary"]) {
  if (!summary) {
    return "No summary yet";
  }
  return `${summary.embedded.toLocaleString()} embedded · ${summary.remaining.toLocaleString()} remaining · ${summary.failed.toLocaleString()} failed`;
}

function watchSummary(summary: WatchStatus["lastApplySummary"]) {
  if (!summary) {
    return "Applying filesystem changes";
  }
  return `${summary.upserted.toLocaleString()} upserted · ${summary.invalidated.toLocaleString()} invalidated · ${summary.enqueued.toLocaleString()} enqueued`;
}

function calendarSummary(summary: CalendarSyncRunState["lastSummary"]) {
  if (!summary) {
    return "No summary yet";
  }
  return `${summary.fetched.toLocaleString()} fetched · ${summary.indexed.toLocaleString()} indexed · ${summary.updated.toLocaleString()} updated`;
}

function photosSummary(summary: PhotosSyncRunState["lastSummary"]) {
  if (!summary) {
    return "No summary yet";
  }
  return `${summary.fetched.toLocaleString()} fetched · ${summary.indexed.toLocaleString()} indexed · ${summary.updated.toLocaleString()} updated`;
}

function formatCount(count: number, noun: string) {
  return `${formatCompactNumber(count)} ${pluralize(count, noun)}`;
}

function formatEmbeddedCount(count: number) {
  return `${formatCompactNumber(count)} embedded`;
}

function formatCompactNumber(value: number) {
  const absolute = Math.abs(value);
  if (absolute < 1000) {
    return value.toLocaleString();
  }
  const compact = value / 1000;
  return `${Number.isInteger(compact) ? compact.toFixed(0) : compact.toFixed(1)}k`;
}

function formatRelativeTime(timestamp: number, now: number) {
  const elapsedMs = Math.max(0, now - timestamp);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (elapsedMs < minute) {
    return "just now";
  }
  if (elapsedMs < hour) {
    const minutes = Math.max(1, Math.round(elapsedMs / minute));
    return `${minutes}m ago`;
  }
  if (elapsedMs < day) {
    const hours = Math.max(1, Math.round(elapsedMs / hour));
    return `${hours}h ago`;
  }

  const days = Math.max(1, Math.round(elapsedMs / day));
  return `${days}d ago`;
}

function pluralize(count: number, noun: string) {
  return count === 1 ? noun : `${noun}s`;
}

function isRunActive(status: string | null | undefined): status is "queued" | "running" {
  return status === "queued" || status === "running";
}

function valueOr<T>(result: PromiseSettledResult<T> | undefined, fallback: T): T {
  return result?.status === "fulfilled" ? result.value : fallback;
}
