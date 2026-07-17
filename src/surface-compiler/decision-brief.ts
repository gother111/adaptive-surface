import {
  CLAIM_SOURCE_MATRIX_VERSION,
  CLAIM_SOURCE_MATRIX_SURFACE_PROP,
  readClaimSourceMatrixSurfaceProps,
  type ClaimSourceMatrixClaimV1,
  type ClaimSourceMatrixSourceV1,
} from "./claim-source-matrix";

export const DECISION_BRIEF_VERSION = 1 as const;
export const DECISION_BRIEF_SURFACE_PROP = "decisionBrief" as const;

export const DECISION_BRIEF_SECTION_IDS = [
  "changes",
  "conflicts",
  "decisions",
  "missing_evidence",
  "next_action",
] as const;

export type DecisionBriefSectionIdV1 = (typeof DECISION_BRIEF_SECTION_IDS)[number];

export interface DecisionBriefSectionV1 {
  id: DecisionBriefSectionIdV1;
  label: string;
  claimIds: string[];
}

export interface DecisionBriefSurfaceV1 {
  version: typeof DECISION_BRIEF_VERSION;
  producer: "project_catchup";
  requestId: string;
  surfaceId: string;
  mode: "demo" | "live";
  synthetic: boolean;
  topic: {
    key: string;
    label: string;
  };
  generatedAtMs: number;
  conclusionClaimId: string | null;
  sections: DecisionBriefSectionV1[];
  claims: ClaimSourceMatrixClaimV1[];
  sources: ClaimSourceMatrixSourceV1[];
}

const SECTION_LABELS: Record<DecisionBriefSectionIdV1, string> = {
  changes: "What changed",
  conflicts: "Conflict",
  decisions: "Decision required",
  missing_evidence: "Missing evidence",
  next_action: "Recommended next action",
};

const BRIEF_KEYS = new Set([
  "version",
  "producer",
  "requestId",
  "surfaceId",
  "mode",
  "synthetic",
  "topic",
  "generatedAtMs",
  "conclusionClaimId",
  "sections",
  "claims",
  "sources",
]);
const TOPIC_KEYS = new Set(["key", "label"]);
const SECTION_KEYS = new Set(["id", "label", "claimIds"]);
const sectionIds = new Set<string>(DECISION_BRIEF_SECTION_IDS);

/**
 * Reads the sole contract allowed to drive the compiled Decision Brief.
 * Generic document titles, summaries, item arrays, and model-authored section
 * labels remain opaque. Any malformed identity or provenance binding rejects
 * the complete contract and leaves the existing document renderer in place.
 */
export function readDecisionBriefSurfaceProps(
  props: Readonly<Record<string, unknown>>,
): DecisionBriefSurfaceV1 | null {
  const value = props[DECISION_BRIEF_SURFACE_PROP];
  if (!isPlainRecord(value) || !hasExactKeys(value, BRIEF_KEYS)) return null;
  if (value.version !== DECISION_BRIEF_VERSION || value.producer !== "project_catchup") {
    return null;
  }
  const requestId = readId(value.requestId);
  const surfaceId = readId(value.surfaceId);
  if (requestId === null || surfaceId === null) return null;
  if (value.mode !== "demo" && value.mode !== "live") return null;
  if (typeof value.synthetic !== "boolean" || value.synthetic !== (value.mode === "demo")) {
    return null;
  }
  if (!isPlainRecord(value.topic) || !hasExactKeys(value.topic, TOPIC_KEYS)) return null;
  const topicKey = readId(value.topic.key);
  if (topicKey === null || !isBoundedText(value.topic.label, 240)) return null;
  if (
    typeof value.generatedAtMs !== "number"
    || !Number.isSafeInteger(value.generatedAtMs)
    || value.generatedAtMs < 0
  ) {
    return null;
  }
  const conclusionClaimId = value.conclusionClaimId === null
    ? null
    : readId(value.conclusionClaimId);
  if (value.conclusionClaimId !== null && conclusionClaimId === null) return null;
  if (
    !Array.isArray(value.sections)
    || value.sections.length !== DECISION_BRIEF_SECTION_IDS.length
  ) {
    return null;
  }

  const sections: DecisionBriefSectionV1[] = [];
  const seenSectionIds = new Set<string>();
  const sectionByClaimId = new Map<string, DecisionBriefSectionIdV1>();
  for (const candidate of value.sections) {
    if (!isPlainRecord(candidate) || !hasExactKeys(candidate, SECTION_KEYS)) return null;
    if (typeof candidate.id !== "string" || !sectionIds.has(candidate.id)) return null;
    const id = candidate.id as DecisionBriefSectionIdV1;
    if (seenSectionIds.has(id) || candidate.label !== SECTION_LABELS[id]) return null;
    if (!Array.isArray(candidate.claimIds) || candidate.claimIds.length > 24) return null;
    const claimIds: string[] = [];
    for (const claimIdValue of candidate.claimIds) {
      const claimId = readId(claimIdValue);
      if (claimId === null || sectionByClaimId.has(claimId)) return null;
      sectionByClaimId.set(claimId, id);
      claimIds.push(claimId);
    }
    seenSectionIds.add(id);
    sections.push({ id, label: candidate.label, claimIds });
  }
  if (DECISION_BRIEF_SECTION_IDS.some((id) => !seenSectionIds.has(id))) return null;

  const matrix = readClaimSourceMatrixSurfaceProps({
    [CLAIM_SOURCE_MATRIX_SURFACE_PROP]: {
      version: CLAIM_SOURCE_MATRIX_VERSION,
      title: `Claim-source evidence: ${value.topic.label}`,
      claims: value.claims,
      sources: value.sources,
    },
  });
  if (matrix === null) return null;
  const claimIds = new Set(matrix.claims.map((claim) => claim.id));
  if (
    claimIds.size !== sectionByClaimId.size
    || [...claimIds].some((claimId) => !sectionByClaimId.has(claimId))
  ) {
    return null;
  }
  for (const claim of matrix.claims) {
    const sectionId = sectionByClaimId.get(claim.id);
    if (sectionId === undefined || claim.groupLabel !== SECTION_LABELS[sectionId]) return null;
  }

  const nextAction = sections.find((section) => section.id === "next_action");
  if (conclusionClaimId === null) {
    if ((nextAction?.claimIds.length ?? 0) !== 0) return null;
  } else if (
    nextAction?.claimIds.length !== 1
    || nextAction.claimIds[0] !== conclusionClaimId
    || !claimIds.has(conclusionClaimId)
  ) {
    return null;
  }

  return {
    version: DECISION_BRIEF_VERSION,
    producer: "project_catchup",
    requestId,
    surfaceId,
    mode: value.mode,
    synthetic: value.synthetic,
    topic: { key: topicKey, label: value.topic.label.trim() },
    generatedAtMs: value.generatedAtMs,
    conclusionClaimId,
    sections,
    claims: matrix.claims,
    sources: matrix.sources,
  };
}

function readId(value: unknown) {
  return isBoundedText(value, 160) && !/\s/.test(value)
    ? value.trim()
    : null;
}

function isBoundedText(value: unknown, maximumLength: number): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value.length <= maximumLength
    && !/[\u0000-\u001F\u007F]/.test(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>) {
  const keys = Object.keys(value);
  return keys.length === allowed.size && keys.every((key) => allowed.has(key));
}
