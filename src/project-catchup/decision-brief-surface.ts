import {
  DECISION_BRIEF_SURFACE_PROP,
  DECISION_BRIEF_VERSION,
  readDecisionBriefSurfaceProps,
  type ClaimSourceMatrixV1,
  type DecisionBriefSectionV1,
  type DecisionBriefSurfaceV1,
} from "@/surface-compiler";
import {
  findDecisionBriefGroundingIssues,
  type DecisionBriefV1,
  type EvidencePackageV1,
  type ProjectCatchUpRequestV1,
} from "./contracts";

const SECTION_LABELS = {
  changes: "What changed",
  conflicts: "Conflict",
  decisions: "Decision required",
  missing_evidence: "Missing evidence",
  next_action: "Recommended next action",
} as const;

/**
 * Converts the deterministic Project Catch-up brief into a presentation-only
 * Decision Brief contract. The action proposals intentionally do not cross
 * this boundary; executable controls remain owned by compiler action policy.
 */
export function createProjectCatchUpDecisionBriefSurface(
  request: ProjectCatchUpRequestV1,
  brief: DecisionBriefV1,
  evidence: EvidencePackageV1,
  matrix: ClaimSourceMatrixV1,
): DecisionBriefSurfaceV1 {
  const groundingIssues = findDecisionBriefGroundingIssues(brief, evidence);
  if (groundingIssues.length > 0) {
    throw new Error(`Cannot create Decision Brief surface: ${groundingIssues.join("; ")}`);
  }
  if (
    request.requestId !== brief.requestId
    || request.requestId !== evidence.requestId
    || request.topic.key !== brief.topic.key
    || request.topic.key !== evidence.topic.key
    || request.mode !== evidence.mode
    || request.synthetic !== evidence.synthetic
  ) {
    throw new Error("Cannot create Decision Brief surface: producer identities do not match");
  }

  const sections: DecisionBriefSectionV1[] = [
    section("changes", brief.changes.map((claim) => claim.id)),
    section("conflicts", brief.conflicts.map((claim) => claim.id)),
    section("decisions", brief.decisions.map((claim) => claim.id)),
    section("missing_evidence", brief.missingEvidence.map((claim) => claim.id)),
    section("next_action", brief.nextAction ? [brief.nextAction.id] : []),
  ];
  const candidate: DecisionBriefSurfaceV1 = {
    version: DECISION_BRIEF_VERSION,
    producer: "project_catchup",
    requestId: request.requestId,
    surfaceId: request.surfaceIds.brief,
    mode: request.mode,
    synthetic: request.synthetic,
    topic: { ...request.topic },
    generatedAtMs: brief.generatedAtMs,
    conclusionClaimId: brief.nextAction?.id ?? null,
    sections,
    claims: matrix.claims.map((claim) => ({
      ...claim,
      sourceIds: [...claim.sourceIds],
    })),
    sources: matrix.sources.map((source) => ({ ...source })),
  };
  const validated = readDecisionBriefSurfaceProps({
    [DECISION_BRIEF_SURFACE_PROP]: candidate,
  });
  if (validated === null) {
    throw new Error("Cannot create Decision Brief surface: presentation contract is invalid");
  }
  return validated;
}

function section(
  id: DecisionBriefSectionV1["id"],
  claimIds: string[],
): DecisionBriefSectionV1 {
  return { id, label: SECTION_LABELS[id], claimIds };
}
