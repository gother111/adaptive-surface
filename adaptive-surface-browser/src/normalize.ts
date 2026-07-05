import type { RawPageCapture } from "./capture";

export const TEXT_PREVIEW_MAX_CHARS = 2_000;
export const BROWSER_CAPTURE_EXTRACTOR_VERSION = "adaptive-surface-browser@0.1.0";

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export interface BrowserContextObject {
  id: string;
  kind: "web_page";
  source: {
    adapter: "chrome";
    externalId: string;
    uri: string;
    permissionScope: Record<string, JsonValue>;
  };
  title: string;
  textPreview: string | null;
  summary: null;
  time: {
    createdAt: null;
    modifiedAt: null;
    lastUsedAt: number;
    eventStart: null;
    eventEnd: null;
  };
  entities: Record<string, never>;
  media: Record<string, never>;
  retrieval: {
    lexicalTokens: string[];
    embeddingIds: string[];
    rankHints: Record<string, JsonValue>;
    confidence: number;
  };
  privacy: {
    sensitivity: "medium";
    localOnly: true;
    redactionPolicy: string;
  };
  provenance: {
    indexedAt: number;
    extractorVersion: string;
    evidence: Array<{
      kind: string;
      label: string;
      uri: string;
      snippet: string;
    }>;
  };
  freshness: {
    sourceUpdatedAt: null;
    indexedAt: number;
    extractionVersion: string;
    embeddingVersion: null;
    staleAfter: null;
    lastVerifiedAt: number;
  };
}

export function normalizeCapture(raw: RawPageCapture, capturedAt = Date.now()): BrowserContextObject | null {
  const canonicalUrl = canonicalizeWebUrl(raw.url);
  if (!canonicalUrl) {
    return null;
  }

  const url = new URL(canonicalUrl);
  const capturedAtIso = new Date(capturedAt).toISOString();
  const title = normalizeField(raw.title) || canonicalUrl;
  const selectedText = normalizeField(raw.selectedText ?? "");
  const textPreview = buildTextPreview(raw);

  return {
    id: `chrome:web_page:${canonicalUrl}`,
    kind: "web_page",
    source: {
      adapter: "chrome",
      externalId: canonicalUrl,
      uri: canonicalUrl,
      permissionScope: {
        browser: "chrome",
        permission: "activeTab",
        invocation: "explicit",
      },
    },
    title,
    textPreview,
    summary: null,
    time: {
      createdAt: null,
      modifiedAt: null,
      lastUsedAt: capturedAt,
      eventStart: null,
      eventEnd: null,
    },
    entities: {},
    media: {},
    retrieval: {
      lexicalTokens: extractLexicalTokens(raw, canonicalUrl),
      embeddingIds: [],
      rankHints: {
        host: url.hostname,
        path: url.pathname,
        hasSelection: Boolean(selectedText),
      },
      confidence: 1,
    },
    privacy: {
      sensitivity: "medium",
      localOnly: true,
      redactionPolicy: "local-only-active-tab-capture",
    },
    provenance: {
      indexedAt: capturedAt,
      extractorVersion: BROWSER_CAPTURE_EXTRACTOR_VERSION,
      evidence: [
        {
          kind: "browser_active_tab",
          label: "captured active tab on explicit invocation",
          uri: canonicalUrl,
          snippet: capturedAtIso,
        },
      ],
    },
    freshness: {
      sourceUpdatedAt: null,
      indexedAt: capturedAt,
      extractionVersion: BROWSER_CAPTURE_EXTRACTOR_VERSION,
      embeddingVersion: null,
      staleAfter: null,
      lastVerifiedAt: capturedAt,
    },
  };
}

export function canonicalizeWebUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }

  url.hash = "";
  for (const key of Array.from(new Set(url.searchParams.keys()))) {
    if (key.toLowerCase().startsWith("utm_")) {
      url.searchParams.delete(key);
    }
  }

  return url.toString();
}

export function buildTextPreview(raw: RawPageCapture, maxChars = TEXT_PREVIEW_MAX_CHARS): string | null {
  const parts = [
    normalizeField(raw.selectedText ?? ""),
    normalizeField(raw.metaDescription ?? ""),
    normalizeField(raw.textSnapshot),
  ].filter(Boolean);

  if (parts.length === 0) {
    return null;
  }

  return parts.join("\n\n").slice(0, maxChars);
}

export function extractLexicalTokens(raw: RawPageCapture, canonicalUrl: string, maxTokens = 100): string[] {
  const url = new URL(canonicalUrl);
  const host = url.hostname.replace(/^www\./i, "").replace(/[.-]/g, " ");
  const path = decodeUrlPath(url.pathname);
  const source = [raw.title, host, path, raw.selectedText ?? ""].join(" ");
  const matches = source.toLowerCase().match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? [];
  const tokens: string[] = [];
  const seen = new Set<string>();

  for (const match of matches) {
    if (match.length < 2 || seen.has(match)) {
      continue;
    }

    seen.add(match);
    tokens.push(match);

    if (tokens.length >= maxTokens) {
      break;
    }
  }

  return tokens;
}

function normalizeField(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function decodeUrlPath(pathname: string): string {
  try {
    return decodeURIComponent(pathname).replace(/[/_.,-]+/g, " ");
  } catch {
    return pathname.replace(/[/_.,-]+/g, " ");
  }
}
