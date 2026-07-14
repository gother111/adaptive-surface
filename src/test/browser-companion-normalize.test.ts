import { describe, expect, it } from "vitest";
import type { ContextObject } from "@/context-fabric/types";
import {
  canonicalizeWebUrl,
  normalizeCapture,
  TEXT_PREVIEW_MAX_CHARS,
} from "../../adaptive-surface-browser/src/normalize";
import type { RawPageCapture } from "../../adaptive-surface-browser/src/capture";

const CAPTURED_AT = Date.UTC(2026, 6, 5, 12, 30, 0);

describe("browser companion capture normalization", () => {
  it("normalizes a full active-tab capture into a ContextObject-shaped payload", () => {
    const payload = normalizeCapture(fullCapture(), CAPTURED_AT);
    expect(payload).not.toBeNull();

    const object: ContextObject = payload!;
    expect(object).toEqual({
      id: "chrome:web_page:https://example.com/docs/capture?ref=planner",
      kind: "web_page",
      source: {
        adapter: "chrome",
        externalId: "https://example.com/docs/capture?ref=planner",
        uri: "https://example.com/docs/capture?ref=planner",
        permissionScope: {
          browser: "chrome",
          permission: "activeTab",
          invocation: "explicit",
        },
      },
      title: "Adaptive Surface capture plan",
      textPreview: "Selected launch notes\n\nPage summary for planners\n\nVisible body copy from the page",
      summary: null,
      time: {
        createdAt: null,
        modifiedAt: null,
        lastUsedAt: CAPTURED_AT,
        eventStart: null,
        eventEnd: null,
      },
      entities: {},
      media: {},
      retrieval: {
        lexicalTokens: [
          "adaptive",
          "surface",
          "capture",
          "plan",
          "example",
          "com",
          "docs",
          "selected",
          "launch",
          "notes",
        ],
        embeddingIds: [],
        rankHints: {
          host: "example.com",
          path: "/docs/capture",
          hasSelection: true,
        },
        confidence: 1,
      },
      privacy: {
        sensitivity: "medium",
        localOnly: true,
        redactionPolicy: "local-only-active-tab-capture",
      },
      provenance: {
        indexedAt: CAPTURED_AT,
        extractorVersion: "adaptive-surface-browser@0.1.0",
        evidence: [
          {
            kind: "browser_active_tab",
            label: "captured active tab on explicit invocation",
            uri: "https://example.com/docs/capture?ref=planner",
            snippet: "2026-07-05T12:30:00.000Z",
          },
        ],
      },
      freshness: {
        sourceUpdatedAt: null,
        indexedAt: CAPTURED_AT,
        extractionVersion: "adaptive-surface-browser@0.1.0",
        embeddingVersion: null,
        staleAfter: null,
        lastVerifiedAt: CAPTURED_AT,
      },
    });
  });

  it("strips URL fragments and utm parameters from external IDs", () => {
    expect(canonicalizeWebUrl("https://example.com/a/b?utm_source=x&ref=y&utm_campaign=z#section")).toBe(
      "https://example.com/a/b?ref=y",
    );
  });

  it("rejects browser-internal, file, and extension pages", () => {
    for (const url of ["chrome://extensions", "about:blank", "file:///fixture-home/notes.txt", "chrome-extension://id/page.html"]) {
      expect(normalizeCapture({ ...fullCapture(), url }, CAPTURED_AT)).toBeNull();
    }
  });

  it("caps textPreview at 2k characters", () => {
    const payload = normalizeCapture({
      ...fullCapture(),
      selectedText: null,
      metaDescription: null,
      textSnapshot: "x".repeat(TEXT_PREVIEW_MAX_CHARS + 50),
    }, CAPTURED_AT);

    expect(payload?.textPreview).toHaveLength(TEXT_PREVIEW_MAX_CHARS);
  });

  it("extracts lexical tokens from title, URL host/path, and selection", () => {
    const payload = normalizeCapture({
      ...fullCapture(),
      title: "Quarterly Pricing Review",
      url: "https://www.example.com/reports/Q3-pricing-review#details",
      selectedText: "Selected margin analysis",
    }, CAPTURED_AT);

    expect(payload?.retrieval.lexicalTokens).toEqual([
      "quarterly",
      "pricing",
      "review",
      "example",
      "com",
      "reports",
      "q3",
      "selected",
      "margin",
      "analysis",
    ]);
  });
});

function fullCapture(): RawPageCapture {
  return {
    title: "Adaptive Surface capture plan",
    url: "https://example.com/docs/capture?utm_source=newsletter&ref=planner#selection",
    selectedText: "Selected launch notes",
    metaDescription: "Page summary for planners",
    textSnapshot: "Visible body copy from the page",
  };
}
