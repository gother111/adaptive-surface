import { describe, expect, it } from "vitest";
import {
  loadSourceHealth,
  shouldPollIndexingProgress,
  sourceHealthSummaryLines,
  type SourceHealthApi,
} from "@/components/context/source-health";
import {
  PermissionLevel,
  type BrowserBridgeStatus,
  type CalendarSyncRunState,
  type ContextSource,
  type ContextSourceWithGrantLevel,
  type PhotosAuthorizationSnapshot,
  type PhotosSyncRunState,
  type ReadinessMap,
  type SemanticLayerStatus,
  type WatchStatus,
} from "@/context-fabric/types";

const NOW = new Date("2026-07-06T12:00:00Z").getTime();
const TWO_HOURS_AGO = NOW - 2 * 60 * 60 * 1000;

describe("source health assembly", () => {
  it("builds section 12 style lines for a fully configured fixture", async () => {
    const sources = [
      source("finder:/Users/pasha/Desktop", "Desktop"),
      source("finder:/Users/pasha/Documents", "Documents"),
      source("finder:/Users/pasha/Projects", "Projects"),
      source("finder:/Users/pasha/Downloads", "Downloads"),
      source("app:com.apple.iCal", "Calendar", {
        adapter: "app",
        kind: "app",
        level: PermissionLevel.Preview,
      }),
      source("app:com.apple.Photos", "Photos", {
        adapter: "app",
        kind: "app",
        level: PermissionLevel.Preview,
      }),
    ];
    const api = mockApi({
      listSources: async () => sources,
      getReadinessMap: async () => readinessMap(1200, 3400),
      getBrowserBridgeStatus: async () => browserStatus({
        paired: true,
        tokenExists: true,
        effectiveLevel: PermissionLevel.Action,
      }),
      getCalendarSyncStatus: async () => calendarStatus({
        completedAt: TWO_HOURS_AGO,
        indexed: 214,
      }),
      getPhotosStatus: async () => photosAuth(true),
      getPhotosSyncStatus: async () => photosStatus({
        completedAt: TWO_HOURS_AGO,
        indexed: 1200,
      }),
      getSemanticStatus: async () => semanticStatus(true, 1200),
    });

    const snapshot = await loadSourceHealth({ api, now: NOW });

    expect(sourceHealthSummaryLines(snapshot)).toEqual([
      "Files: Desktop, Documents, +2 folders",
      "Browser: history + bookmarks enabled",
      "Calendar: synced 2h ago, 214 events",
      "Photos: synced 2h ago, 1.2k assets",
      "Graph: 1.2k nodes · 3.4k edges",
      "Semantic: nomic-embed-text · 1.2k embedded",
    ]);
  });

  it("builds disabled lines for a fresh install fixture", async () => {
    const api = mockApi({
      getReadinessMap: async () => readinessMap(0, 0),
      getBrowserBridgeStatus: async () => browserStatus({
        paired: false,
        tokenExists: false,
        effectiveLevel: PermissionLevel.Detected,
      }),
      getPhotosStatus: async () => photosAuth(false),
    });

    const snapshot = await loadSourceHealth({ api, now: NOW });

    expect(sourceHealthSummaryLines(snapshot)).toEqual([
      "Files: Disabled",
      "Browser: Disabled",
      "Calendar: Disabled",
      "Photos: Disabled",
      "Graph: 0 nodes · 0 edges",
      "Semantic: Ollama not running",
    ]);
  });

  it("degrades one failed status section without blanking the panel", async () => {
    const api = mockApi({
      listSources: async () => [source("finder:/Users/pasha/Desktop", "Desktop")],
      getReadinessMap: async () => readinessMap(12, 34),
      getPhotosStatus: async () => {
        throw new Error("PhotoKit unavailable");
      },
    });

    const snapshot = await loadSourceHealth({ api, now: NOW });

    expect(sourceHealthSummaryLines(snapshot)).toEqual([
      "Files: Desktop",
      "Browser: Disabled",
      "Calendar: Disabled",
      "Photos: unavailable",
      "Graph: 12 nodes · 34 edges",
      "Semantic: Ollama not running",
    ]);
    expect(snapshot.unavailableSections).toEqual(["photos"]);
  });

  it("surfaces active indexing rows and watching folder counts", async () => {
    const api = mockApi({
      listSources: async () => [source("finder:/Users/pasha/Desktop", "Desktop")],
      getIndexStatus: async () => ({
        runId: "index-run",
        sourceId: "finder:/Users/pasha/Desktop",
        status: "running",
        startedAt: NOW - 1000,
        completedAt: null,
        lastSummary: {
          filesSeen: 32,
          indexed: 24,
          updated: 6,
          removed: 0,
          skipped: 2,
          truncated: false,
          durationMs: 900,
        },
        error: null,
      }),
      getWatchStatus: async (sourceId) => watchStatus(sourceId, "watching"),
    });

    const snapshot = await loadSourceHealth({ api, now: NOW });

    expect(snapshot.hasActiveRuns).toBe(true);
    expect(snapshot.watchingFolderCount).toBe(1);
    expect(snapshot.activities).toEqual([
      expect.objectContaining({
        kind: "index",
        label: "Index",
        source: "Desktop",
        state: "running",
        summary: "32 seen · 24 indexed · 6 updated",
      }),
    ]);
  });

  it("surfaces an active watch apply row", async () => {
    const api = mockApi({
      listSources: async () => [source("finder:/Users/pasha/Desktop", "Desktop")],
      getWatchStatus: async (sourceId) => watchStatus(sourceId, "watching", true),
    });

    const snapshot = await loadSourceHealth({ api, now: NOW });

    expect(snapshot.hasActiveRuns).toBe(true);
    expect(snapshot.activities).toEqual([
      expect.objectContaining({
        kind: "watch",
        label: "Watch apply",
        source: "Desktop",
        state: "running",
        summary: "4 upserted · 2 invalidated · 1 enqueued",
      }),
    ]);
    expect(snapshot.missingStatusApis).toEqual(["browser connector mode status"]);
  });

  it("polls only when the progress panel is visible and a run is active", () => {
    expect(shouldPollIndexingProgress(true, true)).toBe(true);
    expect(shouldPollIndexingProgress(true, false)).toBe(false);
    expect(shouldPollIndexingProgress(false, true)).toBe(false);
    expect(shouldPollIndexingProgress(false, false)).toBe(false);
  });
});

function mockApi(overrides: Partial<SourceHealthApi> = {}): SourceHealthApi {
  return {
    listSources: async () => [],
    getReadinessMap: async () => readinessMap(0, 0),
    getBrowserBridgeStatus: async () => browserStatus({
      paired: false,
      tokenExists: false,
      effectiveLevel: PermissionLevel.Detected,
    }),
    getCalendarSyncStatus: async () => null,
    getPhotosStatus: async () => photosAuth(false),
    getPhotosSyncStatus: async () => null,
    getGraphStatus: async () => null,
    getIndexStatus: async () => null,
    getEnrichStatus: async () => null,
    getExtractStatus: async () => null,
    getEmbedStatus: async () => null,
    getSemanticStatus: async () => semanticStatus(false, 0),
    getWatchStatus: async (sourceId) => watchStatus(sourceId, "idle"),
    ...overrides,
  };
}

function source(
  id: string,
  label: string,
  options: {
    adapter?: string;
    kind?: string;
    level?: PermissionLevel;
  } = {},
): ContextSourceWithGrantLevel {
  const contextSource: ContextSource = {
    id,
    adapter: options.adapter ?? "finder",
    label,
    kind: options.kind ?? "local",
    rootUri: id.includes(":") ? id.slice(id.indexOf(":") + 1) : id,
    detectedAt: NOW - 5000,
    health: "available",
    config: {},
  };

  return {
    source: contextSource,
    effectiveLevel: options.level ?? PermissionLevel.Metadata,
  };
}

function readinessMap(nodeCount: number, edgeCount: number): ReadinessMap {
  return {
    detectedSourceCount: 0,
    grantedSourceCount: 0,
    graphCounts: { nodeCount, edgeCount },
    sources: [],
    recommendedNextSteps: [],
  };
}

function browserStatus(input: {
  paired: boolean;
  tokenExists: boolean;
  effectiveLevel: PermissionLevel;
}): BrowserBridgeStatus {
  return {
    paired: input.paired,
    tokenExists: input.tokenExists,
    source: source("browser:chrome", "Google Chrome", {
      adapter: "browser",
      kind: "browser",
      level: input.effectiveLevel,
    }).source,
    effectiveLevel: input.effectiveLevel,
  };
}

function calendarStatus(input: {
  completedAt: number;
  indexed: number;
}): CalendarSyncRunState {
  return {
    runId: "calendar-run",
    sourceId: "app:com.apple.iCal",
    status: "completed",
    startedAt: input.completedAt - 1000,
    completedAt: input.completedAt,
    lastSummary: {
      fetched: input.indexed,
      indexed: input.indexed,
      updated: 0,
      removed: 0,
      durationMs: 1000,
    },
    error: null,
  };
}

function photosAuth(authorized: boolean): PhotosAuthorizationSnapshot {
  return {
    statusRaw: authorized ? 3 : 0,
    status: authorized ? "authorized" : "not_determined",
    authorized,
    accessLevel: authorized ? "readWrite" : "none",
  };
}

function photosStatus(input: {
  completedAt: number;
  indexed: number;
}): PhotosSyncRunState {
  return {
    runId: "photos-run",
    sourceId: "app:com.apple.Photos",
    status: "completed",
    startedAt: input.completedAt - 1000,
    completedAt: input.completedAt,
    lastSummary: {
      fetched: input.indexed,
      indexed: input.indexed,
      updated: 0,
      removed: 0,
      durationMs: 1000,
    },
    error: null,
  };
}

function semanticStatus(available: boolean, embeddedObjectCount: number): SemanticLayerStatus {
  return {
    provider: "ollama",
    available,
    modelId: "nomic-embed-text",
    dimensions: 768,
    embeddedObjectCount,
  };
}

function watchStatus(sourceId: string, state: WatchStatus["state"], applying = false): WatchStatus {
  return {
    sourceId,
    state,
    applying,
    startedAt: state === "watching" ? NOW - 10_000 : null,
    lastApplySummary: applying
      ? {
          upserted: 4,
          removed: 0,
          dropped: 0,
          invalidated: 2,
          enqueued: 1,
          durationMs: 42,
          appliedAt: NOW - 500,
        }
      : null,
    error: null,
  };
}

describe("minimal home summary line", () => {
  it("names active sources and counts the rest", async () => {
    const { summarizeSourceHealthLine } = await import("@/components/context/SourceHealthPanel");
    expect(
      summarizeSourceHealthLine([
        { label: "Files", summary: "pavlosamoshko", status: "ok" },
        { label: "Browser", summary: "Disabled", status: "off" },
        { label: "Calendar", summary: "Disabled", status: "off" },
        { label: "Photos", summary: "Disabled", status: "off" },
      ]),
    ).toBe("Files: pavlosamoshko · 3 more available");
  });

  it("invites setup when nothing is active", async () => {
    const { summarizeSourceHealthLine } = await import("@/components/context/SourceHealthPanel");
    expect(summarizeSourceHealthLine([{ label: "Browser", summary: "Disabled", status: "off" }])).toBe(
      "No sources connected yet",
    );
  });
});
