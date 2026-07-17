import {
  SOURCE_BINDING_KINDS,
  type SourceBindingKind,
} from "./contracts";

export const CLAIM_SOURCE_MATRIX_VERSION = 1 as const;
export const CLAIM_SOURCE_MATRIX_SURFACE_PROP = "claimSourceMatrix" as const;

const CLAIM_GROUNDING_KINDS = [
  "supported",
  "inference",
  "missing_evidence",
] as const;

export type ClaimSourceGroundingV1 = (typeof CLAIM_GROUNDING_KINDS)[number];

export interface ClaimSourceMatrixClaimV1 {
  id: string;
  label: string;
  groupLabel: string;
  grounding: ClaimSourceGroundingV1;
  sourceIds: string[];
}

export interface ClaimSourceMatrixSourceV1 {
  id: string;
  label: string;
  kind: SourceBindingKind;
  provenanceSummary: string;
}

export interface ClaimSourceMatrixV1 {
  version: typeof CLAIM_SOURCE_MATRIX_VERSION;
  title: string;
  claims: ClaimSourceMatrixClaimV1[];
  sources: ClaimSourceMatrixSourceV1[];
}

const matrixKeys = new Set(["version", "title", "claims", "sources"]);
const claimKeys = new Set(["id", "label", "groupLabel", "grounding", "sourceIds"]);
const sourceKeys = new Set(["id", "label", "kind", "provenanceSummary"]);
const sourceKinds = new Set<string>(SOURCE_BINDING_KINDS);
const groundingKinds = new Set<string>(CLAIM_GROUNDING_KINDS);

/**
 * Reads the only data shape allowed to drive the claim-source renderer.
 * Unknown keys, dangling bindings, duplicate identities, and unsupported
 * factual claims fail closed to the surface's existing renderer.
 */
export function readClaimSourceMatrixSurfaceProps(
  props: Readonly<Record<string, unknown>>,
): ClaimSourceMatrixV1 | null {
  const value = props[CLAIM_SOURCE_MATRIX_SURFACE_PROP];
  if (!isPlainRecord(value) || !hasExactKeys(value, matrixKeys)) return null;
  if (value.version !== CLAIM_SOURCE_MATRIX_VERSION) return null;
  if (!isBoundedText(value.title, 240)) return null;
  if (!Array.isArray(value.claims) || value.claims.length === 0 || value.claims.length > 24) {
    return null;
  }
  if (!Array.isArray(value.sources) || value.sources.length === 0 || value.sources.length > 12) {
    return null;
  }

  const sources: ClaimSourceMatrixSourceV1[] = [];
  const sourceIds = new Set<string>();
  for (const candidate of value.sources) {
    if (!isPlainRecord(candidate) || !hasExactKeys(candidate, sourceKeys)) return null;
    const id = readId(candidate.id);
    if (
      id === null
      || sourceIds.has(id)
      || !isBoundedText(candidate.label, 240)
      || typeof candidate.kind !== "string"
      || !sourceKinds.has(candidate.kind)
      || !isBoundedText(candidate.provenanceSummary, 500)
    ) {
      return null;
    }
    sourceIds.add(id);
    sources.push({
      id,
      label: candidate.label.trim(),
      kind: candidate.kind as SourceBindingKind,
      provenanceSummary: candidate.provenanceSummary.trim(),
    });
  }

  const claims: ClaimSourceMatrixClaimV1[] = [];
  const claimIds = new Set<string>();
  const referencedSourceIds = new Set<string>();
  for (const candidate of value.claims) {
    if (!isPlainRecord(candidate) || !hasExactKeys(candidate, claimKeys)) return null;
    const id = readId(candidate.id);
    if (
      id === null
      || claimIds.has(id)
      || !isBoundedText(candidate.label, 800)
      || !isBoundedText(candidate.groupLabel, 120)
      || typeof candidate.grounding !== "string"
      || !groundingKinds.has(candidate.grounding)
      || !Array.isArray(candidate.sourceIds)
      || candidate.sourceIds.length > sources.length
    ) {
      return null;
    }
    const boundSourceIds: string[] = [];
    const localSourceIds = new Set<string>();
    for (const sourceIdValue of candidate.sourceIds) {
      const sourceId = readId(sourceIdValue);
      if (sourceId === null || !sourceIds.has(sourceId) || localSourceIds.has(sourceId)) {
        return null;
      }
      localSourceIds.add(sourceId);
      referencedSourceIds.add(sourceId);
      boundSourceIds.push(sourceId);
    }
    if (candidate.grounding === "supported" && boundSourceIds.length === 0) {
      return null;
    }
    claimIds.add(id);
    claims.push({
      id,
      label: candidate.label.trim(),
      groupLabel: candidate.groupLabel.trim(),
      grounding: candidate.grounding as ClaimSourceGroundingV1,
      sourceIds: boundSourceIds,
    });
  }

  if (sources.some((source) => !referencedSourceIds.has(source.id))) {
    return null;
  }

  return {
    version: CLAIM_SOURCE_MATRIX_VERSION,
    title: value.title.trim(),
    claims,
    sources,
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
