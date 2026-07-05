import { describe, expect, it } from "vitest";
import type { CompiledRetrieval, ContextObject, EventGroup, JsonValue, RankedResult } from "@/context-fabric/types";
import {
  createSearchWorkspaceViewModel,
  emptyStatePlanMessages,
  formatEventDateRange,
  groupEvidenceByKind,
  groupForExtension,
  planStepSurfacedResult,
} from "@/surfaces/search/search-view-model";

const OCTOBER_2025 = new Date("2025-10-15T12:00:00Z").getTime();

describe("search workspace view model", () => {
  it("maps file extensions into stable search result groups", () => {
    expect(groupForExtension("docx")).toBe("documents");
    expect(groupForExtension(".key")).toBe("presentations");
    expect(groupForExtension("xlsx")).toBe("spreadsheets");
    expect(groupForExtension("pdf")).toBe("pdfs");
    expect(groupForExtension("HEIC")).toBe("images");
    expect(groupForExtension("zip")).toBe("other");
    expect(groupForExtension(null)).toBe("other");
  });

  it("groups evidence by kind in human retrieval order", () => {
    const groups = groupEvidenceByKind([
      { kind: "modified-recency", label: "modified Oct 15, 2025", uri: null, snippet: null },
      { kind: "provenance", label: "indexed by Finder source", uri: "file:///fixture/report.pdf", snippet: null },
      { kind: "lexical-match", label: "matched 'conference' in indexed text", uri: null, snippet: "Annual [conference] plan" },
      { kind: "plan-step", label: "matches qualifiers 'conference' within requested kinds", uri: null, snippet: null },
      { kind: "content-extraction", label: "PDF text extracted", uri: null, snippet: "Page 2" },
    ]);

    expect(groups.map((group) => group.kind)).toEqual([
      "lexical-match",
      "content-extraction",
      "plan-step",
      "modified-recency",
      "provenance",
    ]);
    expect(groups[0]?.entries[0]?.snippet).toBe("Annual [conference] plan");
  });

  it("builds empty-state plan messages from the retrieval plan", () => {
    const viewModel = createSearchWorkspaceViewModel(compiledRetrieval([]));

    expect(viewModel.interpretedIntent).toBe("documents + pictures · October 2025 · 'conference'");
    expect(viewModel.emptyState.searchedLabel).toBe("documents + pictures · October 2025 · 'conference'");
    expect(viewModel.emptyState.planMessages).toEqual([
      "time-window: files of requested kinds modified October 2025 (0 results)",
      "lexical: matches qualifiers 'conference' within requested kinds (0 results)",
    ]);
    expect(emptyStatePlanMessages([])).toEqual(["No retrieval plan steps were available."]);
  });

  it("adapts compiled retrieval payloads without exposing raw ranking scores", () => {
    const result = rankedResult({
      id: "ctx-pricing",
      title: "Pricing overview.pdf",
      extension: "pdf",
      modifiedAt: null,
      evidence: [
        { kind: "plan-step", label: "matches qualifiers 'conference' within requested kinds", uri: null, snippet: null },
        { kind: "source", label: "", uri: "file:///fixture/Pricing%20overview.pdf", snippet: "Finder metadata" },
        null,
        "loose evidence string",
      ],
    });
    const payload = {
      retrieval: {
        ...compiledRetrieval([result]),
        perStepCounts: undefined,
      },
      durationMs: 242,
    };

    const viewModel = createSearchWorkspaceViewModel(payload);

    expect(viewModel.durationLabel).toBe("242 ms");
    expect(viewModel.groups).toHaveLength(1);
    expect(viewModel.groups[0]?.id).toBe("pdfs");
    expect(viewModel.results[0]).toMatchObject({
      id: "ctx-pricing",
      title: "Pricing overview.pdf",
      extension: "pdf",
      groupId: "pdfs",
      modifiedLabel: "Modified date unknown",
    });
    expect(Object.keys(viewModel.results[0] ?? {})).not.toContain("score");
    expect(JSON.stringify(viewModel)).not.toContain("0.82");
    expect(viewModel.results[0]?.evidence.map((entry) => entry.kind)).toEqual(["plan-step", "source"]);
    expect(planStepSurfacedResult(viewModel.planSteps[1]!, viewModel.results[0])).toBe(true);
  });

  it("builds a single event card and keeps ungrouped results under flat groups", () => {
    const event = rankedResult({
      id: "event-nordic",
      kind: "event",
      title: "Nordic AI Conference",
      extension: "",
      modifiedAt: null,
      eventStart: new Date("2025-10-14T09:00:00Z").getTime(),
      eventEnd: new Date("2025-10-16T17:00:00Z").getTime(),
      entities: { places: ["Stockholm Waterfront"] },
      evidence: [],
    });
    const notes = rankedResult({
      id: "file-notes",
      title: "Workshop Notes.md",
      extension: "md",
      modifiedAt: new Date("2025-10-14T12:00:00Z").getTime(),
      evidence: [
        { kind: "graph-edge", label: "modified during/near event Nordic AI Conference", uri: null, snippet: null },
      ],
    });
    const deck = rankedResult({
      id: "file-deck",
      title: "Nordic AI Conference deck.key",
      extension: "key",
      modifiedAt: new Date("2025-10-15T12:00:00Z").getTime(),
      evidence: [],
    });
    const other = rankedResult({
      id: "file-other",
      title: "Unrelated Budget.pdf",
      extension: "pdf",
      modifiedAt: new Date("2025-10-20T12:00:00Z").getTime(),
      evidence: [],
    });

    const viewModel = createSearchWorkspaceViewModel(
      compiledRetrieval(
        [event, notes, deck, other],
        [eventGroup(event, ["file-notes", "file-deck"], { file: 2 })],
      ),
    );

    expect(viewModel.eventGroupsLabel).toBe("Found likely event");
    expect(viewModel.eventGroups).toHaveLength(1);
    expect(viewModel.eventGroups[0]).toMatchObject({
      id: "event-nordic",
      title: "Nordic AI Conference",
      dateRangeLabel: "Oct 14\u201316",
      location: "Stockholm Waterfront",
      memberCountSummary: "2 files",
      memberObjectIds: ["file-notes", "file-deck"],
    });
    expect(viewModel.eventGroups[0]?.memberGroups[0]?.label).toBe("Files");
    expect(viewModel.eventGroups[0]?.memberGroups[0]?.results.map((result) => result.id)).toEqual([
      "file-notes",
      "file-deck",
    ]);
    expect(viewModel.eventGroups[0]?.memberGroups[0]?.results[0]?.evidence.some((entry) => entry.kind === "graph-edge")).toBe(true);
    expect(viewModel.groups.map((group) => group.id)).toEqual(["pdfs"]);
    expect(viewModel.groups[0]?.results.map((result) => result.id)).toEqual(["file-other"]);
  });

  it("preserves split event groups and allows one member in both groups", () => {
    const nordic = rankedResult({
      id: "event-nordic",
      kind: "event",
      title: "October Nordic AI Conference",
      extension: "",
      modifiedAt: null,
      eventStart: new Date("2025-10-14T09:00:00Z").getTime(),
      eventEnd: new Date("2025-10-16T17:00:00Z").getTime(),
      evidence: [],
    });
    const saas = rankedResult({
      id: "event-saas",
      kind: "event",
      title: "October SaaS Summit",
      extension: "",
      modifiedAt: null,
      eventStart: new Date("2025-10-20T09:00:00Z").getTime(),
      eventEnd: new Date("2025-10-21T17:00:00Z").getTime(),
      evidence: [],
    });
    const shared = rankedResult({
      id: "file-shared",
      title: "October Conference Summit shared.md",
      extension: "md",
      modifiedAt: new Date("2025-10-22T12:00:00Z").getTime(),
      evidence: [
        { kind: "graph-edge", label: "shares tokens with both event titles", uri: null, snippet: null },
      ],
    });
    const nordicOnly = rankedResult({
      id: "file-nordic",
      title: "Nordic notes.md",
      extension: "md",
      modifiedAt: new Date("2025-10-14T12:00:00Z").getTime(),
      evidence: [],
    });
    const saasOnly = rankedResult({
      id: "file-saas",
      title: "SaaS notes.md",
      extension: "md",
      modifiedAt: new Date("2025-10-20T12:00:00Z").getTime(),
      evidence: [],
    });

    const viewModel = createSearchWorkspaceViewModel(
      compiledRetrieval(
        [nordic, saas, shared, nordicOnly, saasOnly],
        [
          eventGroup(nordic, ["file-shared", "file-nordic"], { file: 2 }),
          eventGroup(saas, ["file-shared", "file-saas"], { file: 2 }),
        ],
      ),
    );

    expect(viewModel.eventGroupsLabel).toBe("Found 2 likely events");
    expect(viewModel.eventGroups.map((group) => group.label)).toEqual([
      "Found 2 likely events",
      "Found 2 likely events",
    ]);
    expect(viewModel.eventGroups[0]?.memberObjectIds).toContain("file-shared");
    expect(viewModel.eventGroups[1]?.memberObjectIds).toContain("file-shared");
    expect(viewModel.eventGroups.flatMap((group) => group.memberObjectIds).filter((id) => id === "file-shared")).toHaveLength(2);
    expect(viewModel.groups).toEqual([]);
  });

  it("keeps normal flat groups when no event groups are present", () => {
    const result = rankedResult({
      id: "ctx-pricing",
      title: "Pricing overview.pdf",
      extension: "pdf",
      modifiedAt: null,
      evidence: [],
    });

    const viewModel = createSearchWorkspaceViewModel(compiledRetrieval([result]));

    expect(viewModel.eventGroupsLabel).toBeNull();
    expect(viewModel.eventGroups).toEqual([]);
    expect(viewModel.groups.map((group) => group.id)).toEqual(["pdfs"]);
    expect(viewModel.groups[0]?.results.map((groupResult) => groupResult.id)).toEqual(["ctx-pricing"]);
  });

  it("formats event date ranges for same day, same month, and cross month", () => {
    expect(formatEventDateRange(
      new Date("2025-10-14T09:00:00Z").getTime(),
      new Date("2025-10-14T17:00:00Z").getTime(),
    )).toBe("Oct 14");
    expect(formatEventDateRange(
      new Date("2025-10-14T09:00:00Z").getTime(),
      new Date("2025-10-16T17:00:00Z").getTime(),
    )).toBe("Oct 14\u201316");
    expect(formatEventDateRange(
      new Date("2025-10-31T09:00:00Z").getTime(),
      new Date("2025-11-02T17:00:00Z").getTime(),
    )).toBe("Oct 31\u2013Nov 2");
  });
});

function compiledRetrieval(results: RankedResult[], eventGroups: EventGroup[] = []): CompiledRetrieval {
  return {
    plan: {
      intent: {
        action: "retrieve",
        targetKinds: ["document", "photo"],
        qualifiers: ["conference"],
        timeConstraint: {
          kind: "range",
          start: new Date("2025-10-01T00:00:00Z").getTime(),
          end: new Date("2025-10-31T23:59:59Z").getTime(),
          label: "October 2025",
        },
        surfaceHint: "search_workspace",
        confidence: 0.88,
        rawUtterance: "find documents and pictures from October 2025 about conference",
      },
      steps: [
        {
          index: 0,
          channel: "time-window",
          rationale: "files of requested kinds modified October 2025",
          query: {
            kinds: ["file", "photo"],
            modifiedAfter: new Date("2025-10-01T00:00:00Z").getTime(),
            modifiedBefore: new Date("2025-10-31T23:59:59Z").getTime(),
            limit: 50,
          },
        },
        {
          index: 1,
          channel: "lexical",
          rationale: "matches qualifiers 'conference' within requested kinds",
          query: {
            text: "conference",
            kinds: ["file", "photo"],
            limit: 50,
          },
        },
      ],
      compiledAt: OCTOBER_2025,
    },
    results,
    eventGroups,
    perStepCounts: results.length ? [0, results.length] : [0, 0],
  };
}

function rankedResult(input: {
  id: string;
  kind?: string;
  title: string;
  extension: string;
  modifiedAt: number | null;
  eventStart?: number | null;
  eventEnd?: number | null;
  entities?: JsonValue;
  evidence: unknown[];
}): RankedResult {
  return {
    object: contextObject(input),
    score: 0.82,
    evidence: input.evidence as RankedResult["evidence"],
  };
}

function contextObject(input: {
  id: string;
  kind?: string;
  title: string;
  extension: string;
  modifiedAt: number | null;
  eventStart?: number | null;
  eventEnd?: number | null;
  entities?: JsonValue;
}): ContextObject {
  return {
    id: input.id,
    kind: input.kind ?? "file",
    source: {
      adapter: "finder",
      externalId: `/fixture/${input.title}`,
      uri: `file:///fixture/${input.title}`,
      permissionScope: {},
    },
    title: input.title,
    textPreview: null,
    summary: null,
    time: {
      createdAt: null,
      modifiedAt: input.modifiedAt,
      lastUsedAt: null,
      eventStart: input.eventStart ?? null,
      eventEnd: input.eventEnd ?? null,
    },
    entities: input.entities ?? {},
    media: {},
    retrieval: {
      lexicalTokens: ["pricing", input.extension],
      embeddingIds: [],
      rankHints: { extension: input.extension },
      confidence: 1,
    },
    privacy: {
      sensitivity: "low",
      localOnly: true,
      redactionPolicy: "metadata-only",
    },
    provenance: {
      indexedAt: OCTOBER_2025,
      extractorVersion: "test",
      evidence: [],
    },
    freshness: {
      sourceUpdatedAt: input.modifiedAt,
      indexedAt: OCTOBER_2025,
      extractionVersion: "test",
      embeddingVersion: null,
      staleAfter: null,
      lastVerifiedAt: OCTOBER_2025,
    },
  };
}

function eventGroup(
  event: RankedResult,
  memberObjectIds: string[],
  memberCountsByKind: Record<string, number>,
): EventGroup {
  return {
    event,
    memberObjectIds,
    memberCountsByKind,
    anchorConfidence: event.score,
  };
}
