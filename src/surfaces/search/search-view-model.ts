import type {
  CompiledRetrieval,
  ContextEvidence,
  ContextObject,
  JsonValue,
  PlanStep,
  RankedResult,
  RetrievalIntent,
} from "@/context-fabric/types";

export type SearchResultGroupId = "documents" | "presentations" | "spreadsheets" | "pdfs" | "images" | "other";
export type EvidenceCategory = "match" | "freshness" | "provenance" | "other";

export interface SearchResultViewModel {
  id: string;
  title: string;
  path: string;
  pathLabel: string;
  extension: string | null;
  groupId: SearchResultGroupId;
  modifiedAt: number | null;
  modifiedLabel: string;
  evidence: EvidenceEntryViewModel[];
  planStepRationales: string[];
}

export interface SearchResultGroupViewModel {
  id: SearchResultGroupId;
  label: string;
  count: number;
  results: SearchResultViewModel[];
}

export interface SearchPlanStepViewModel {
  index: number;
  channel: string;
  rationale: string;
  resultCount: number;
}

export interface SearchEmptyStateViewModel {
  searchedLabel: string;
  planMessages: string[];
  sourceHint: string;
  contextMapSurfaceId: "context-map";
}

export interface SearchWorkspaceViewModel {
  title: string;
  status: string;
  summary: string | null;
  suggestedNextAction: string | null;
  command: string | null;
  adapter: string | null;
  interpretedIntent: string;
  resultCount: number;
  resultCountLabel: string;
  durationLabel: string | null;
  groups: SearchResultGroupViewModel[];
  results: SearchResultViewModel[];
  planSteps: SearchPlanStepViewModel[];
  emptyState: SearchEmptyStateViewModel;
}

export interface EvidenceEntryViewModel {
  id: string;
  kind: string;
  label: string;
  snippet: string | null;
  uri: string | null;
  category: EvidenceCategory;
}

export interface EvidenceKindGroupViewModel {
  kind: string;
  label: string;
  category: EvidenceCategory;
  entries: EvidenceEntryViewModel[];
}

export const SEARCH_RESULT_GROUP_ORDER: SearchResultGroupId[] = [
  "documents",
  "presentations",
  "spreadsheets",
  "pdfs",
  "images",
  "other",
];

export const SEARCH_RESULT_GROUP_LABELS: Record<SearchResultGroupId, string> = {
  documents: "Documents",
  presentations: "Presentations",
  spreadsheets: "Spreadsheets",
  pdfs: "PDFs",
  images: "Images",
  other: "Other",
};

const DOCUMENT_EXTENSIONS = new Set(["doc", "docx", "pages", "txt", "md", "rtf", "odt"]);
const PRESENTATION_EXTENSIONS = new Set(["ppt", "pptx", "key", "odp"]);
const SPREADSHEET_EXTENSIONS = new Set(["xls", "xlsx", "csv", "numbers", "ods"]);
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "heic", "heif", "gif", "tiff", "tif", "webp", "bmp", "svg"]);

const TARGET_LABELS: Record<string, string> = {
  any: "files",
  file: "files",
  document: "documents",
  photo: "pictures",
  screenshot: "screenshots",
  presentation: "presentations",
  spreadsheet: "spreadsheets",
  pdf: "PDFs",
};
const RETRIEVE_TARGET_KINDS = new Set(["file", "photo", "document", "presentation", "spreadsheet", "pdf", "screenshot", "any"]);

const EVIDENCE_CATEGORY_ORDER: EvidenceCategory[] = ["match", "freshness", "provenance", "other"];
const EVIDENCE_KIND_ORDER = [
  "lexical-match",
  "fts",
  "filename-match",
  "title-match",
  "path-match",
  "content-extraction",
  "plan-step",
  "modified-recency",
  "usage-recency",
  "staleness-penalty",
  "provenance",
  "indexed",
  "source",
  "extractor",
  "sensitivity-penalty",
];

export function createSearchWorkspaceViewModel(payload: unknown): SearchWorkspaceViewModel {
  const payloadRecord = isRecord(payload) ? payload : {};
  const retrieval = readCompiledRetrieval(payload) ?? readCompiledRetrieval(payloadRecord.retrieval) ?? readCompiledRetrieval(payloadRecord.compiledRetrieval);
  const detail = isRecord(payloadRecord.detail) ? payloadRecord.detail : {};
  const intent = retrieval?.plan.intent ?? readIntentFromDetail(detail);
  const planSteps = readPlanSteps(retrieval, detail);
  const results = readResults(retrieval, payloadRecord);
  const resultCount = results.length;
  const interpretedIntent = formatRetrievalIntent(intent);

  return {
    title: readString(payloadRecord.title) ?? "Context search",
    status: readString(payloadRecord.status) ?? (resultCount > 0 ? "available" : "empty"),
    summary: readString(payloadRecord.summary),
    suggestedNextAction: readString(payloadRecord.suggestedNextAction),
    command: readString(payloadRecord.command),
    adapter: readString(payloadRecord.adapter),
    interpretedIntent,
    resultCount,
    resultCountLabel: formatCount(resultCount, "result"),
    durationLabel: formatDuration(readDurationMs(payloadRecord, detail, retrieval)),
    groups: groupSearchResults(results),
    results,
    planSteps,
    emptyState: createSearchEmptyState(interpretedIntent, planSteps),
  };
}

export function groupForExtension(extension: string | null | undefined): SearchResultGroupId {
  const normalized = normalizeExtension(extension);

  if (!normalized) {
    return "other";
  }

  if (normalized === "pdf") {
    return "pdfs";
  }

  if (DOCUMENT_EXTENSIONS.has(normalized)) {
    return "documents";
  }

  if (PRESENTATION_EXTENSIONS.has(normalized)) {
    return "presentations";
  }

  if (SPREADSHEET_EXTENSIONS.has(normalized)) {
    return "spreadsheets";
  }

  if (IMAGE_EXTENSIONS.has(normalized)) {
    return "images";
  }

  return "other";
}

export function groupSearchResults(results: SearchResultViewModel[]): SearchResultGroupViewModel[] {
  const grouped = new Map<SearchResultGroupId, SearchResultViewModel[]>(
    SEARCH_RESULT_GROUP_ORDER.map((groupId) => [groupId, []]),
  );

  for (const result of results) {
    grouped.get(result.groupId)?.push(result);
  }

  return SEARCH_RESULT_GROUP_ORDER
    .map((groupId) => {
      const groupResults = grouped.get(groupId) ?? [];
      return {
        id: groupId,
        label: SEARCH_RESULT_GROUP_LABELS[groupId],
        count: groupResults.length,
        results: groupResults,
      };
    })
    .filter((group) => group.count > 0);
}

export function groupEvidenceByKind(evidence: unknown): EvidenceKindGroupViewModel[] {
  const entries = normalizeEvidenceEntries(evidence);
  const grouped = new Map<string, EvidenceEntryViewModel[]>();

  for (const entry of entries) {
    const existing = grouped.get(entry.kind) ?? [];
    existing.push(entry);
    grouped.set(entry.kind, existing);
  }

  return Array.from(grouped.entries())
    .map(([kind, entries]) => ({
      kind,
      label: evidenceKindLabel(kind),
      category: evidenceCategoryForKind(kind),
      entries,
    }))
    .sort((left, right) => evidenceGroupSort(left, right));
}

export function normalizeEvidenceEntries(evidence: unknown): EvidenceEntryViewModel[] {
  if (!Array.isArray(evidence)) {
    return [];
  }

  return evidence.flatMap((entry, index) => {
    if (typeof entry === "string") {
      return entry.trim()
        ? [createEvidenceEntry({ kind: "unknown", label: entry, snippet: null, uri: null }, index)]
        : [];
    }

    if (!isRecord(entry)) {
      return [];
    }

    const label =
      readString(entry.label) ??
      readString(entry.reason) ??
      readString(entry.message) ??
      readString(entry.snippet) ??
      "Evidence";
    const kind = readString(entry.kind) ?? readString(entry.channel) ?? "unknown";

    return [
      createEvidenceEntry(
        {
          kind,
          label,
          snippet: readString(entry.snippet),
          uri: readString(entry.uri),
        },
        index,
      ),
    ];
  });
}

export function emptyStatePlanMessages(planSteps: SearchPlanStepViewModel[]): string[] {
  if (planSteps.length === 0) {
    return ["No retrieval plan steps were available."];
  }

  return planSteps.map((step) => `${step.channel}: ${step.rationale} (${formatCount(step.resultCount, "result")})`);
}

export function planStepSurfacedResult(step: SearchPlanStepViewModel, result: SearchResultViewModel | null | undefined): boolean {
  if (!result) {
    return false;
  }

  return result.planStepRationales.includes(step.rationale);
}

export function truncateMiddle(value: string, maxLength = 84): string {
  if (value.length <= maxLength) {
    return value;
  }

  const available = Math.max(maxLength - 3, 8);
  const head = Math.ceil(available * 0.45);
  const tail = Math.floor(available * 0.55);
  return `${value.slice(0, head)}...${value.slice(value.length - tail)}`;
}

export function formatRetrievalIntent(intent: Partial<RetrievalIntent> | null | undefined): string {
  const targets = readStringArray(intent?.targetKinds)
    .map((kind) => TARGET_LABELS[kind] ?? kind)
    .filter(Boolean);
  const targetLabel = targets.length ? Array.from(new Set(targets)).join(" + ") : "all context";
  const timeLabel = readString(intent?.timeConstraint?.label) ?? (intent?.timeConstraint?.kind && intent.timeConstraint.kind !== "none" ? "selected time window" : null);
  const qualifiers = readStringArray(intent?.qualifiers).map((qualifier) => `'${qualifier}'`);

  return [targetLabel, timeLabel, qualifiers.length ? qualifiers.join(" + ") : null]
    .filter((item): item is string => Boolean(item))
    .join(" · ");
}

export function formatModifiedDate(epochMs: number | null): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) {
    return "Modified date unknown";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(epochMs));
}

function readResults(retrieval: CompiledRetrieval | null, payloadRecord: Record<string, unknown>): SearchResultViewModel[] {
  if (retrieval?.results.length) {
    return retrieval.results.map((result, index) => resultFromRankedResult(result, index));
  }

  const items = Array.isArray(payloadRecord.items) ? payloadRecord.items : [];
  return items.flatMap((item, index) => legacyResultFromItem(item, index));
}

function resultFromRankedResult(result: RankedResult, index: number): SearchResultViewModel {
  const object = result.object;
  const path = object.source.uri ?? object.source.externalId ?? "";
  const extension = extensionFromObject(object);
  const groupId = groupForResult(object.kind, extension);
  const evidence = normalizeEvidenceEntries(result.evidence.length ? result.evidence : object.provenance.evidence);

  return {
    id: object.id || `result-${index}`,
    title: object.title || "Untitled result",
    path,
    pathLabel: truncateMiddle(path || "No path available"),
    extension,
    groupId,
    modifiedAt: object.time.modifiedAt,
    modifiedLabel: formatModifiedDate(object.time.modifiedAt),
    evidence,
    planStepRationales: evidence
      .filter((entry) => entry.kind === "plan-step")
      .map((entry) => entry.label),
  };
}

function legacyResultFromItem(item: unknown, index: number): SearchResultViewModel[] {
  if (!isRecord(item)) {
    return [];
  }

  const title = readString(item.title) ?? readString(item.label) ?? readString(item.id) ?? `Result ${index + 1}`;
  const path = readString(item.path) ?? readString(item.subtitle) ?? readString(item.source) ?? "";
  const extension = normalizeExtension(readString(item.extension)) ?? extensionFromPath(path) ?? extensionFromPath(title);
  const kind = readString(item.kind);
  const evidence = normalizeEvidenceEntries(item.evidence);

  return [
    {
      id: readString(item.id) ?? `legacy-result-${index}`,
      title,
      path,
      pathLabel: truncateMiddle(path || "No path available"),
      extension,
      groupId: groupForResult(kind, extension),
      modifiedAt: readNumber(item.timestamp) ?? readNumber(item.modifiedAt),
      modifiedLabel: formatModifiedDate(readNumber(item.timestamp) ?? readNumber(item.modifiedAt)),
      evidence,
      planStepRationales: evidence
        .filter((entry) => entry.kind === "plan-step")
        .map((entry) => entry.label),
    },
  ];
}

function groupForResult(kind: string | null | undefined, extension: string | null): SearchResultGroupId {
  const extensionGroup = groupForExtension(extension);
  if (extensionGroup !== "other") {
    return extensionGroup;
  }

  switch ((kind ?? "").toLowerCase()) {
    case "document":
      return "documents";
    case "presentation":
      return "presentations";
    case "spreadsheet":
      return "spreadsheets";
    case "pdf":
      return "pdfs";
    case "photo":
    case "image":
    case "screenshot":
      return "images";
    default:
      return "other";
  }
}

function readPlanSteps(retrieval: CompiledRetrieval | null, detail: Record<string, unknown>): SearchPlanStepViewModel[] {
  const steps = retrieval?.plan.steps ?? readLegacyPlanSteps(detail.planSteps);
  const counts = retrieval?.perStepCounts ?? readNumberArray(detail.perStepCounts);

  return steps.map((step, index) => ({
    index: typeof step.index === "number" ? step.index : index,
    channel: step.channel || `step-${index + 1}`,
    rationale: step.rationale || "retrieval step",
    resultCount: counts[index] ?? 0,
  }));
}

function readLegacyPlanSteps(value: unknown): PlanStep[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((step, index) => {
    if (!isRecord(step)) {
      return [];
    }

    return [
      {
        index: readNumber(step.index) ?? index,
        channel: readString(step.channel) ?? `step-${index + 1}`,
        rationale: readString(step.rationale) ?? "retrieval step",
        query: {},
      },
    ];
  });
}

function readIntentFromDetail(detail: Record<string, unknown>): Partial<RetrievalIntent> | null {
  const targetKinds = readString(detail.targetKinds)
    ?.split(",")
    .map((item) => item.trim())
    .filter(isRetrieveTargetKind);
  const qualifiers = readString(detail.qualifiers)
    ?.split(",")
    .map((item) => item.trim())
    .filter((item) => item && item !== "none");
  const timeLabel = readString(detail.timeConstraint);

  if (!targetKinds?.length && !qualifiers?.length && !timeLabel) {
    return null;
  }

  return {
    targetKinds: targetKinds ?? [],
    qualifiers: qualifiers ?? [],
    timeConstraint: {
      kind: timeLabel && timeLabel !== "none" ? "relative" : "none",
      label: timeLabel && timeLabel !== "none" ? timeLabel : undefined,
    },
  };
}

function createSearchEmptyState(
  searchedLabel: string,
  planSteps: SearchPlanStepViewModel[],
): SearchEmptyStateViewModel {
  return {
    searchedLabel,
    planMessages: emptyStatePlanMessages(planSteps),
    sourceHint: "Grant more metadata sources in the Context Map, then run the search again.",
    contextMapSurfaceId: "context-map",
  };
}

function readCompiledRetrieval(value: unknown): CompiledRetrieval | null {
  if (!isRecord(value) || !isRecord(value.plan) || !Array.isArray(value.results)) {
    return null;
  }

  const plan = value.plan;
  const steps = Array.isArray(plan.steps) ? plan.steps.flatMap(readPlanStep) : [];
  const intent = isRecord(plan.intent) ? (plan.intent as unknown as RetrievalIntent) : ({
    action: "retrieve",
    targetKinds: [],
    qualifiers: [],
    timeConstraint: { kind: "none" },
    surfaceHint: "none",
    confidence: 0,
    rawUtterance: "",
  } satisfies RetrievalIntent);

  return {
    plan: {
      intent,
      steps,
      compiledAt: readNumber(plan.compiledAt) ?? 0,
    },
    results: value.results.flatMap(readRankedResult),
    perStepCounts: readNumberArray(value.perStepCounts),
  };
}

function readPlanStep(step: unknown, index: number): PlanStep[] {
  if (!isRecord(step)) {
    return [];
  }

  return [
    {
      index: readNumber(step.index) ?? index,
      channel: readString(step.channel) ?? `step-${index + 1}`,
      rationale: readString(step.rationale) ?? "retrieval step",
      query: isRecord(step.query) ? step.query : {},
    },
  ];
}

function readRankedResult(result: unknown): RankedResult[] {
  if (!isRecord(result) || !isContextObject(result.object)) {
    return [];
  }

  return [
    {
      object: result.object,
      score: readNumber(result.score) ?? 0,
      evidence: readContextEvidenceArray(result.evidence),
    },
  ];
}

function isContextObject(value: unknown): value is ContextObject {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    isRecord(value.source) &&
    isRecord(value.time) &&
    isRecord(value.retrieval) &&
    isRecord(value.provenance);
}

function readContextEvidenceArray(value: unknown): ContextEvidence[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }

    return [
      {
        kind: readString(item.kind) ?? "unknown",
        label: readString(item.label) ?? readString(item.snippet) ?? "Evidence",
        uri: readString(item.uri),
        snippet: readString(item.snippet),
      },
    ];
  });
}

function extensionFromObject(object: ContextObject): string | null {
  const rankHints = isRecord(object.retrieval.rankHints) ? object.retrieval.rankHints : {};
  return normalizeExtension(readString(rankHints.extension)) ??
    extensionFromPath(object.source.uri ?? object.source.externalId) ??
    extensionFromPath(object.title);
}

function extensionFromPath(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const withoutQuery = value.split(/[?#]/, 1)[0] ?? value;
  const fileName = withoutQuery.split("/").pop() ?? withoutQuery;
  const dotIndex = fileName.lastIndexOf(".");

  if (dotIndex <= 0 || dotIndex === fileName.length - 1) {
    return null;
  }

  return normalizeExtension(fileName.slice(dotIndex + 1));
}

function normalizeExtension(extension: string | null | undefined): string | null {
  const normalized = extension?.trim().replace(/^\./, "").toLowerCase();
  return normalized ? normalized : null;
}

function createEvidenceEntry(
  entry: { kind: string; label: string; snippet: string | null; uri: string | null },
  index: number,
): EvidenceEntryViewModel {
  const kind = normalizeEvidenceKind(entry.kind);

  return {
    id: `${kind}-${index}`,
    kind,
    label: entry.label,
    snippet: entry.snippet,
    uri: entry.uri,
    category: evidenceCategoryForKind(kind),
  };
}

function normalizeEvidenceKind(kind: string): string {
  return kind.trim().toLowerCase() || "unknown";
}

function evidenceCategoryForKind(kind: string): EvidenceCategory {
  if (
    kind === "fts" ||
    kind === "plan-step" ||
    kind.includes("match") ||
    kind.includes("lexical") ||
    kind.includes("content")
  ) {
    return "match";
  }

  if (kind.includes("recency") || kind.includes("fresh") || kind.includes("stale")) {
    return "freshness";
  }

  if (
    kind.includes("provenance") ||
    kind.includes("source") ||
    kind.includes("indexed") ||
    kind.includes("extractor") ||
    kind.includes("permission") ||
    kind.includes("privacy") ||
    kind.includes("sensitivity")
  ) {
    return "provenance";
  }

  return "other";
}

function evidenceKindLabel(kind: string): string {
  switch (kind) {
    case "fts":
    case "lexical-match":
      return "Lexical match";
    case "modified-recency":
      return "Modified recently";
    case "usage-recency":
      return "Used recently";
    case "staleness-penalty":
      return "Staleness";
    case "plan-step":
      return "Plan-step rationale";
    case "content-extraction":
      return "Content extraction";
    case "sensitivity-penalty":
      return "Sensitivity";
    default:
      return kind
        .split(/[-_.\s]+/)
        .filter(Boolean)
        .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
        .join(" ") || "Evidence";
  }
}

function evidenceGroupSort(left: EvidenceKindGroupViewModel, right: EvidenceKindGroupViewModel): number {
  const categoryDiff = EVIDENCE_CATEGORY_ORDER.indexOf(left.category) - EVIDENCE_CATEGORY_ORDER.indexOf(right.category);
  if (categoryDiff !== 0) {
    return categoryDiff;
  }

  const leftKindIndex = EVIDENCE_KIND_ORDER.indexOf(left.kind);
  const rightKindIndex = EVIDENCE_KIND_ORDER.indexOf(right.kind);
  const leftOrder = leftKindIndex === -1 ? Number.MAX_SAFE_INTEGER : leftKindIndex;
  const rightOrder = rightKindIndex === -1 ? Number.MAX_SAFE_INTEGER : rightKindIndex;

  if (leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }

  return left.label.localeCompare(right.label);
}

function readDurationMs(...records: Array<Record<string, unknown> | CompiledRetrieval | null>): number | null {
  for (const record of records) {
    if (!record) {
      continue;
    }

    const value =
      readNumber((record as Record<string, unknown>).durationMs) ??
      readNumber((record as Record<string, unknown>).searchDurationMs) ??
      readNumber((record as Record<string, unknown>).elapsedMs);

    if (value !== null) {
      return value;
    }
  }

  return null;
}

function formatDuration(durationMs: number | null): string | null {
  if (durationMs === null) {
    return null;
  }

  if (durationMs < 1000) {
    return `${Math.round(durationMs)} ms`;
  }

  return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 1 : 0)} s`;
}

function formatCount(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim())
    : [];
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readNumberArray(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter((item): item is number => typeof item === "number" && Number.isFinite(item))
    : [];
}

function isRecord(value: unknown): value is Record<string, JsonValue | unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRetrieveTargetKind(value: string): value is RetrievalIntent["targetKinds"][number] {
  return RETRIEVE_TARGET_KINDS.has(value);
}
