import { describe, expect, it } from "vitest";
import { intentToContextQuery, parseRetrieveIntent } from "@/context-fabric/retrieve-intent";
import type { RetrieveContextIntent, RetrieveTargetKind } from "@/context-fabric/retrieve-intent";

const NOW = new Date(2026, 6, 5, 12, 0, 0, 0);

function parse(utterance: string) {
  const intent = parseRetrieveIntent(utterance, NOW);
  expect(intent).not.toBeNull();
  return intent as RetrieveContextIntent;
}

function expectKinds(utterance: string, kinds: RetrieveTargetKind[]) {
  expect(parse(utterance).targetKinds).toEqual(kinds);
}

describe("retrieve context intent parser", () => {
  it("parses golden retrieval utterances into kinds, qualifiers, and time constraints", () => {
    const cases: Array<{
      utterance: string;
      kinds: RetrieveTargetKind[];
      qualifiers: string[];
      timeKind: RetrieveContextIntent["timeConstraint"]["kind"];
      label?: string;
      surfaceHint?: RetrieveContextIntent["surfaceHint"];
    }> = [
      { utterance: "the deck from last week", kinds: ["presentation"], qualifiers: [], timeKind: "relative", label: "last week" },
      { utterance: "my October conference documents", kinds: ["document"], qualifiers: ["conference"], timeKind: "range", label: "october 2025" },
      { utterance: "the PDF about pricing", kinds: ["pdf"], qualifiers: ["pricing"], timeKind: "none" },
      { utterance: "screenshots from yesterday", kinds: ["screenshot"], qualifiers: [], timeKind: "relative", label: "yesterday", surfaceHint: "asset_browser" },
      {
        utterance: "show me my October conference pictures and documents",
        kinds: ["photo", "document"],
        qualifiers: ["conference"],
        timeKind: "range",
        label: "october 2025",
        surfaceHint: "asset_browser",
      },
      { utterance: "open my deck from last week", kinds: ["presentation"], qualifiers: [], timeKind: "relative", label: "last week" },
      { utterance: "search for spreadsheets about runway in June 2026", kinds: ["spreadsheet"], qualifiers: ["runway"], timeKind: "range", label: "june 2026" },
      { utterance: "look for photos from this morning", kinds: ["photo"], qualifiers: [], timeKind: "relative", label: "this morning", surfaceHint: "asset_browser" },
      { utterance: "pull up files about tax", kinds: ["any"], qualifiers: ["tax"], timeKind: "none" },
      { utterance: "where is the pricing deck", kinds: ["presentation"], qualifiers: ["pricing"], timeKind: "none" },
      { utterance: "find the slides about onboarding", kinds: ["presentation"], qualifiers: ["onboarding"], timeKind: "none" },
      { utterance: "show me the screenshot of settings from yesterday", kinds: ["screenshot"], qualifiers: ["settings"], timeKind: "relative", label: "yesterday" },
    ];

    for (const testCase of cases) {
      const intent = parse(testCase.utterance);
      expect(intent.targetKinds).toEqual(testCase.kinds);
      expect(intent.qualifiers).toEqual(testCase.qualifiers);
      expect(intent.timeConstraint.kind).toBe(testCase.timeKind);
      expect(intent.presentation).toBe("results");
      if (testCase.label) {
        expect(intent.timeConstraint.label).toBe(testCase.label);
        expect(intent.timeConstraint.start).toEqual(expect.any(Number));
        expect(intent.timeConstraint.end).toEqual(expect.any(Number));
      }
      if (testCase.surfaceHint) {
        expect(intent.surfaceHint).toBe(testCase.surfaceHint);
      }
    }
  });

  it("resolves bare October to the most recent past or partially past October", () => {
    const intent = parse("show me October conference documents");
    expect(intent.timeConstraint).toMatchObject({
      kind: "range",
      start: new Date(2025, 9, 1, 0, 0, 0, 0).getTime(),
      end: new Date(2025, 10, 1, 0, 0, 0, 0).getTime(),
      label: "october 2025",
    });
  });

  it("does not parse legacy or non-retrieval commands", () => {
    expect(parseRetrieveIntent("draft an email to Sam", NOW)).toBeNull();
    expect(parseRetrieveIntent("Show recent emails", NOW)).toBeNull();
    expect(parseRetrieveIntent("Search my Documents for PDF files", NOW)).toBeNull();
    expect(parseRetrieveIntent("Search my Documents for markdown files", NOW)).toBeNull();
    expect(parseRetrieveIntent("Search my project folder for the latest PDF", NOW)).toBeNull();
    expect(parseRetrieveIntent("Show Google Drive files", NOW)).toBeNull();
    expect(parseRetrieveIntent("What's on my calendar today?", NOW)).toBeNull();
  });

  it("parses catch-up phrases with default and explicit time windows", () => {
    const sinceYesterday = parse("what changed since yesterday?");
    expect(sinceYesterday).toMatchObject({
      targetKinds: ["any"],
      qualifiers: [],
      surfaceHint: "search_workspace",
      presentation: "catchup",
      timeConstraint: {
        kind: "relative",
        start: new Date(2026, 6, 4, 0, 0, 0, 0).getTime(),
        end: NOW.getTime(),
        label: "yesterday",
      },
    });

    const defaultRecentChanges = parse("recent changes");
    expect(defaultRecentChanges.presentation).toBe("catchup");
    expect(defaultRecentChanges.timeConstraint).toMatchObject({
      kind: "relative",
      start: new Date(2026, 6, 4, 0, 0, 0, 0).getTime(),
      end: NOW.getTime(),
      label: "yesterday",
    });

    const lastWeek = parse("what did I work on last week");
    expect(lastWeek.presentation).toBe("catchup");
    expect(lastWeek.timeConstraint).toMatchObject({
      kind: "relative",
      start: new Date(2026, 5, 22, 0, 0, 0, 0).getTime(),
      end: new Date(2026, 5, 29, 0, 0, 0, 0).getTime(),
      label: "last week",
    });

    expect(parse("catch me up").presentation).toBe("catchup");
  });
});

describe("intent to ContextQuery mapping", () => {
  it("maps target kinds to file kinds and extension filters", () => {
    expectKinds("the PDF about pricing", ["pdf"]);
    expect(intentToContextQuery(parse("the PDF about pricing"))).toMatchObject({
      text: "pricing",
      kinds: ["file"],
      extensions: ["pdf"],
      limit: 50,
    });

    expect(intentToContextQuery(parse("find the slides about onboarding")).extensions).toEqual(["ppt", "pptx", "key", "odp"]);
    expect(intentToContextQuery(parse("search for spreadsheets about runway in June 2026")).extensions).toEqual(["xls", "xlsx", "csv", "numbers"]);
    expect(intentToContextQuery(parse("my October conference documents")).extensions).toEqual(["doc", "docx", "pages", "txt", "md", "rtf"]);

    const photoQuery = intentToContextQuery(parse("look for photos from this morning"));
    expect(photoQuery.kinds).toEqual(["photo", "file"]);
    expect(photoQuery.extensions).toEqual(["jpg", "jpeg", "png", "heic", "heif", "gif", "tiff", "tif", "webp"]);

    const screenshotQuery = intentToContextQuery(parse("screenshots from yesterday"));
    expect(screenshotQuery.text).toBe("screenshot");
    expect(screenshotQuery.extensions).toEqual(photoQuery.extensions);

    expect(intentToContextQuery(parse("pull up files about tax"))).toMatchObject({
      text: "tax",
      kinds: ["file"],
      limit: 50,
    });
  });

  it("maps time constraints to modified date filters", () => {
    const query = intentToContextQuery(parse("the deck from last week"));
    expect(query.modifiedAfter).toBe(new Date(2026, 5, 22, 0, 0, 0, 0).getTime());
    expect(query.modifiedBefore).toBe(new Date(2026, 5, 29, 0, 0, 0, 0).getTime());
  });

  it("maps catch-up intents to a time-only query with no text", () => {
    expect(intentToContextQuery(parse("what changed since yesterday?"))).toEqual({
      text: null,
      limit: 50,
      modifiedAfter: new Date(2026, 6, 4, 0, 0, 0, 0).getTime(),
      modifiedBefore: NOW.getTime(),
    });
  });
});
