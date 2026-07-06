import { describe, expect, it, vi } from "vitest";
import { runFoundationCommand } from "@/local-context/work-command-runner";
import { routeFoundationCommand } from "@/local-context/work-command-router";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { CompiledRetrieval, ContextObject, RankedResult } from "@/context-fabric/types";

const fabricMocks = vi.hoisted(() => ({
  contextRetrieve: vi.fn(),
}));

vi.mock("@/context-fabric/fabric-api", () => ({
  contextRetrieve: fabricMocks.contextRetrieve,
}));

const NOW = new Date(2026, 6, 5, 12, 0, 0, 0);

describe("foundation retrieve context command", () => {
  it("routes retrieval intents without stealing existing specific commands", () => {
    const retrieve = routeFoundationCommand("the PDF about pricing", NOW);
    expect(retrieve?.kind).toBe("retrieve_context");
    expect(retrieve?.surfaceKind).toBe("search_results");
    expect(retrieve?.adapter).toBe("context_retrieve");

    expect(routeFoundationCommand("draft an email to Sam", NOW)).toBeNull();
    expect(routeFoundationCommand("Show recent emails", NOW)?.kind).toBe("show_recent_emails");
    expect(routeFoundationCommand("Show today's calendar", NOW)?.kind).toBe("show_today_calendar");
    expect(routeFoundationCommand("Create a reminder to follow up tomorrow", NOW)?.kind).toBe("create_reminder");
    expect(routeFoundationCommand("Search my Documents for PDF files", NOW)?.kind).toBe("search_files");
  });

  it("runs context_retrieve and renders evidence-backed result items", async () => {
    fabricMocks.contextRetrieve.mockResolvedValueOnce(compiledRetrieval([
      rankedResult({
        id: "ctx-1",
        title: "Pricing deck.pdf",
        extension: "pdf",
        modifiedAt: new Date(2026, 6, 1).getTime(),
      }),
    ]));

    const command = routeFoundationCommand("find the PDF about pricing", NOW);
    expect(command?.kind).toBe("retrieve_context");

    const result = await runFoundationCommand(command!, createInitialWorkspaceSession(), {});
    const next = applyWorkspacePatches(createInitialWorkspaceSession(), result.patches);
    const props = next.surfaces[0]?.props;

    expect(fabricMocks.contextRetrieve).toHaveBeenCalledWith(expect.objectContaining({
      action: "retrieve",
      targetKinds: ["pdf"],
      qualifiers: ["pricing"],
    }));
    expect(next.primarySurfaceId).toBe("foundation-search_results");
    expect(props.title).toBe("Context search");
    expect(props.status).toBe("available");
    expect(props.detail).toMatchObject({
      planSteps: [
        expect.objectContaining({
          channel: "lexical",
          rationale: "matches qualifiers 'pricing' within requested kinds",
        }),
      ],
      perStepCounts: [1],
      resultCount: 1,
    });
    expect(props.items).toEqual([
      expect.objectContaining({
        id: "ctx-1",
        title: "Pricing deck.pdf",
        evidence: ["filename matched pricing"],
      }),
    ]);
  });

  it("runs catch-up retrieval with a time window and no text terms", async () => {
    fabricMocks.contextRetrieve.mockResolvedValueOnce(compiledRetrieval([
      rankedResult({
        id: "ctx-catchup",
        title: "Updated notes.md",
        extension: "md",
        modifiedAt: new Date(2026, 6, 5, 10, 0, 0, 0).getTime(),
      }),
    ], {
      action: "retrieve",
      targetKinds: ["any"],
      qualifiers: [],
      timeConstraint: {
        kind: "relative",
        start: new Date(2026, 6, 4, 0, 0, 0, 0).getTime(),
        end: NOW.getTime(),
        label: "yesterday",
      },
      surfaceHint: "search_workspace",
      presentation: "catchup",
      confidence: 0.85,
      rawUtterance: "what changed since yesterday?",
    }));

    const command = routeFoundationCommand("what changed since yesterday?", NOW);
    expect(command?.kind).toBe("retrieve_context");

    const result = await runFoundationCommand(command!, createInitialWorkspaceSession(), {});
    const next = applyWorkspacePatches(createInitialWorkspaceSession(), result.patches);
    const props = next.surfaces[0]?.props;

    expect(fabricMocks.contextRetrieve).toHaveBeenCalledWith(expect.objectContaining({
      presentation: "catchup",
      qualifiers: [],
      timeConstraint: expect.objectContaining({
        start: new Date(2026, 6, 4, 0, 0, 0, 0).getTime(),
        end: NOW.getTime(),
      }),
    }));
    expect(props.title).toBe("What changed since yesterday");
    expect(props.detail).toMatchObject({
      presentation: "catchup",
      qualifiers: "none",
      timeConstraint: "yesterday",
    });
  });

  it("degrades to an informational surface outside the Tauri runtime", async () => {
    fabricMocks.contextRetrieve.mockRejectedValueOnce(new Error("Context Fabric retrieval is available only inside the Tauri desktop runtime."));
    const command = routeFoundationCommand("screenshots from yesterday", NOW);

    const result = await runFoundationCommand(command!, createInitialWorkspaceSession(), {});
    const next = applyWorkspacePatches(createInitialWorkspaceSession(), result.patches);
    const props = next.surfaces[0]?.props;

    expect(props.status).toBe("not_implemented");
    expect(props.summary).toContain("desktop runtime");
    expect(props.suggestedNextAction).toContain("desktop app");
  });
});

function compiledRetrieval(
  results: RankedResult[],
  intent: CompiledRetrieval["plan"]["intent"] = {
    action: "retrieve",
    targetKinds: ["pdf"],
    qualifiers: ["pricing"],
    timeConstraint: { kind: "none" },
    surfaceHint: "search_workspace",
    presentation: "results",
    confidence: 0.8,
    rawUtterance: "find the PDF about pricing",
  },
): CompiledRetrieval {
  return {
    plan: {
      intent,
      steps: [
        {
          index: 0,
          channel: "lexical",
          rationale: "matches qualifiers 'pricing' within requested kinds",
          query: {
            text: "pricing",
            kinds: ["file"],
            extensions: ["pdf"],
            limit: 50,
          },
        },
      ],
      compiledAt: NOW.getTime(),
    },
    results,
    eventGroups: [],
    perStepCounts: [results.length],
  };
}

function rankedResult(input: { id: string; title: string; extension: string; modifiedAt: number }): RankedResult {
  return {
    object: contextObject(input),
    score: 0.91,
    evidence: [
      {
        kind: "fts",
        label: "filename matched pricing",
        uri: null,
        snippet: null,
      },
    ],
  };
}

function contextObject(input: { id: string; title: string; extension: string; modifiedAt: number }): ContextObject {
  return {
    id: input.id,
    kind: "file",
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
      eventStart: null,
      eventEnd: null,
    },
    entities: {},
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
      indexedAt: input.modifiedAt,
      extractorVersion: "test",
      evidence: [],
    },
    freshness: {
      sourceUpdatedAt: input.modifiedAt,
      indexedAt: input.modifiedAt,
      extractionVersion: "test",
      embeddingVersion: null,
      staleAfter: null,
      lastVerifiedAt: input.modifiedAt,
    },
  };
}
