import { resolveSpokenDateWindow } from "@/lib/spoken-datetime";
import type { ContextQuery } from "@/context-fabric/types";

export type RetrieveTargetKind =
  | "file"
  | "photo"
  | "document"
  | "presentation"
  | "spreadsheet"
  | "pdf"
  | "screenshot"
  | "any";

export interface RetrieveContextIntent {
  action: "retrieve";
  targetKinds: RetrieveTargetKind[];
  qualifiers: string[];
  timeConstraint: {
    kind: "range" | "relative" | "none";
    start?: number;
    end?: number;
    label?: string;
  };
  surfaceHint: "asset_browser" | "search_workspace" | "none";
  presentation: "catchup" | "results";
  confidence: number;
  rawUtterance: string;
}

const RETRIEVE_TRIGGER_RE =
  /\b(show(?: me)?|find|where (?:is|are)|search(?: for)?|look for|pull up|bring up|open(?: my| the)?|locate)\b/;
const CATCHUP_TRIGGER_RE =
  /\b(what changed|what did i work on|catch me up|recent changes)\b/;
const CONNECTOR_RE = /\b(gmail|google mail|google calendar|google drive|drive files|google docs)\b/;
const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "heic", "heif", "gif", "tiff", "tif", "webp"];

const TARGET_VOCABULARY: Array<{ kind: RetrieveTargetKind; pattern: RegExp }> = [
  { kind: "screenshot", pattern: /\bscreenshots?\b/ },
  { kind: "photo", pattern: /\b(pictures?|photos?|images?|pics?)\b/ },
  { kind: "presentation", pattern: /\b(decks?|slides?|presentations?|keynotes?)\b/ },
  { kind: "spreadsheet", pattern: /\b(spreadsheets?|sheets?|excel|xlsx|numbers)\b/ },
  { kind: "pdf", pattern: /\bpdfs?\b/ },
  { kind: "document", pattern: /\b(documents?|docs?|word documents?|pages)\b/ },
  { kind: "any", pattern: /\bfiles?\b/ },
];

const TARGET_WORD_RE =
  /\b(screenshots?|pictures?|photos?|images?|pics?|decks?|slides?|presentations?|keynotes?|spreadsheets?|sheets?|excel|xlsx|numbers|pdfs?|documents?|docs?|word|pages|files?)\b/g;
const TRIGGER_WORD_RE =
  /\b(show me|show|find|where is|where are|search for|search|look for|pull up|bring up|open my|open the|open|locate)\b/g;
const TIME_WORD_RE =
  /\b(last week|this week|yesterday|today|this morning|this afternoon|this evening|this night|january|february|march|april|may|june|july|august|september|october|november|december)\b/g;
const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "any",
  "are",
  "desktop",
  "downloads",
  "for",
  "from",
  "folder",
  "folders",
  "in",
  "is",
  "latest",
  "me",
  "my",
  "of",
  "on",
  "please",
  "project",
  "recent",
  "that",
  "the",
  "these",
  "this",
  "to",
  "up",
  "where",
  "with",
  "about",
]);

export function parseRetrieveIntent(utterance: string, now: Date): RetrieveContextIntent | null {
  const normalized = normalize(utterance);
  if (!normalized || CONNECTOR_RE.test(normalized)) {
    return null;
  }

  const isCatchup = CATCHUP_TRIGGER_RE.test(normalized);
  const targetKinds = extractTargetKinds(normalized);
  const timeWindow = isCatchup
    ? resolveCatchupTimeConstraint(normalized, now)
    : resolveSpokenDateWindow(normalized, now);
  const timeConstraint: RetrieveContextIntent["timeConstraint"] = timeWindow
    ? {
        kind: timeWindow.kind,
        start: timeWindow.start,
        end: timeWindow.end,
        label: timeWindow.label,
      }
    : { kind: "none" };
  const qualifiers = isCatchup ? [] : extractQualifiers(normalized, timeWindow?.matched);
  const hasTrigger = RETRIEVE_TRIGGER_RE.test(normalized);

  if (isCatchup) {
    return {
      action: "retrieve",
      targetKinds: targetKinds.length ? targetKinds : ["any"],
      qualifiers,
      timeConstraint,
      surfaceHint: inferSurfaceHint(targetKinds),
      presentation: "catchup",
      confidence: confidenceFor({ hasTrigger: true, hasKind: true, hasTime: timeConstraint.kind !== "none", hasQualifier: false }),
      rawUtterance: utterance,
    };
  }

  if (isTrustedRootFileCommand(normalized) && timeConstraint.kind === "none") {
    return null;
  }

  if (!targetKinds.length || (!qualifiers.length && timeConstraint.kind === "none")) {
    return null;
  }

  if (!hasTrigger && !qualifiers.length && timeConstraint.kind === "none") {
    return null;
  }

  return {
    action: "retrieve",
    targetKinds,
    qualifiers,
    timeConstraint,
    surfaceHint: inferSurfaceHint(targetKinds),
    presentation: "results",
    confidence: confidenceFor({ hasTrigger, hasKind: targetKinds.length > 0, hasTime: timeConstraint.kind !== "none", hasQualifier: qualifiers.length > 0 }),
    rawUtterance: utterance,
  };
}

export function intentToContextQuery(intent: RetrieveContextIntent): ContextQuery {
  if (intent.presentation === "catchup") {
    const query: ContextQuery = {
      text: null,
      limit: 50,
    };
    if (intent.timeConstraint.kind !== "none") {
      query.modifiedAfter = intent.timeConstraint.start ?? null;
      query.modifiedBefore = intent.timeConstraint.end ?? null;
    }
    return query;
  }

  const kinds = new Set<string>();
  const extensions = new Set<string>();
  const textTerms = [...intent.qualifiers];

  for (const kind of intent.targetKinds) {
    switch (kind) {
      case "photo":
        kinds.add("photo");
        kinds.add("file");
        IMAGE_EXTENSIONS.forEach((extension) => extensions.add(extension));
        break;
      case "screenshot":
        kinds.add("photo");
        kinds.add("file");
        IMAGE_EXTENSIONS.forEach((extension) => extensions.add(extension));
        textTerms.push("screenshot");
        break;
      case "presentation":
        kinds.add("file");
        ["ppt", "pptx", "key", "odp"].forEach((extension) => extensions.add(extension));
        break;
      case "spreadsheet":
        kinds.add("file");
        ["xls", "xlsx", "csv", "numbers"].forEach((extension) => extensions.add(extension));
        break;
      case "pdf":
        kinds.add("file");
        extensions.add("pdf");
        break;
      case "document":
        kinds.add("file");
        ["doc", "docx", "pages", "txt", "md", "rtf"].forEach((extension) => extensions.add(extension));
        break;
      case "file":
      case "any":
        kinds.add("file");
        break;
    }
  }

  const query: ContextQuery = {
    text: textTerms.length ? Array.from(new Set(textTerms)).join(" ") : null,
    limit: 50,
  };

  if (kinds.size) {
    query.kinds = Array.from(kinds);
  }
  if (extensions.size) {
    query.extensions = Array.from(extensions);
  }
  if (intent.timeConstraint.kind !== "none") {
    query.modifiedAfter = intent.timeConstraint.start ?? null;
    query.modifiedBefore = intent.timeConstraint.end ?? null;
  }

  return query;
}

function normalize(utterance: string) {
  return utterance
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/\bwhere's\b/g, "where is")
    .replace(/[?.!,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTargetKinds(text: string) {
  const kinds: RetrieveTargetKind[] = [];
  for (const entry of TARGET_VOCABULARY) {
    if (entry.pattern.test(text) && !kinds.includes(entry.kind)) {
      kinds.push(entry.kind);
    }
  }
  return kinds;
}

function extractQualifiers(text: string, matchedTime?: string) {
  let working = text
    .replace(TRIGGER_WORD_RE, " ")
    .replace(TARGET_WORD_RE, " ")
    .replace(TIME_WORD_RE, " ");

  if (matchedTime) {
    working = working.replace(new RegExp(escapeRegExp(matchedTime), "g"), " ");
  }

  return Array.from(new Set(
    working
      .replace(/\b\d{4}\b/g, " ")
      .split(/\s+/)
      .map((token) => token.replace(/^[^a-z0-9]+|[^a-z0-9-]+$/g, ""))
      .filter((token) => token.length > 1 && !STOPWORDS.has(token)),
  ));
}

function inferSurfaceHint(targetKinds: RetrieveTargetKind[]): RetrieveContextIntent["surfaceHint"] {
  if (targetKinds.includes("photo") || targetKinds.includes("screenshot") || targetKinds.length > 1) {
    return "asset_browser";
  }
  return "search_workspace";
}

function resolveCatchupTimeConstraint(text: string, now: Date) {
  const timeWindow = resolveSpokenDateWindow(text, now);
  if (!timeWindow || /\bsince\s+yesterday\b/.test(text)) {
    return sinceYesterdayWindow(now);
  }

  if (timeWindow.label === "today") {
    return { ...timeWindow, end: now.getTime() };
  }

  return timeWindow;
}

function sinceYesterdayWindow(now: Date) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
  return {
    kind: "relative" as const,
    start: start.getTime(),
    end: now.getTime(),
    label: "yesterday",
    matched: "since yesterday",
  };
}

function isTrustedRootFileCommand(text: string) {
  return (
    /\b(search|find)\s+(my\s+)?(desktop|documents|downloads)\s+for\b/.test(text) ||
    /\b(show|open|pull up)\s+((my\s+)?files?\s+from\s+|my\s+)?(desktop|documents|downloads)\b/.test(text) ||
    /\b(desktop|downloads)\s+files?\b/.test(text) ||
    /\bdocuments\s+(pdfs?|markdown|md|files?)\b/.test(text)
  );
}

function confidenceFor(input: { hasTrigger: boolean; hasKind: boolean; hasTime: boolean; hasQualifier: boolean }) {
  // Additive deterministic heuristic: trigger +0.35, target kind +0.30,
  // time window +0.20, content qualifier +0.15, capped to 1.0.
  const score =
    (input.hasTrigger ? 0.35 : 0) +
    (input.hasKind ? 0.3 : 0) +
    (input.hasTime ? 0.2 : 0) +
    (input.hasQualifier ? 0.15 : 0);
  return Math.min(1, Number(score.toFixed(2)));
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
