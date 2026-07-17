import {
  CLAIM_SOURCE_MATRIX_VERSION,
  readClaimSourceMatrixSurfaceProps,
  type ClaimSourceMatrixV1,
  type SourceBindingKind,
} from "@/surface-compiler";
import {
  findDecisionBriefGroundingIssues,
  type DecisionBriefV1,
  type EvidencePackageV1,
  type GroundedClaimV1,
  type ProjectCatchUpSourceKind,
} from "@/project-catchup/contracts";

const claimGroups: ReadonlyArray<{
  label: string;
  read: (brief: DecisionBriefV1) => GroundedClaimV1[];
}> = [
  { label: "What changed", read: (brief) => brief.changes },
  { label: "Conflict", read: (brief) => brief.conflicts },
  { label: "Decision required", read: (brief) => brief.decisions },
  { label: "Missing evidence", read: (brief) => brief.missingEvidence },
  { label: "Recommended next action", read: (brief) => brief.nextAction ? [brief.nextAction] : [] },
];

export function createProjectCatchUpClaimSourceMatrix(
  brief: DecisionBriefV1,
  evidence: EvidencePackageV1,
): ClaimSourceMatrixV1 {
  const groundingIssues = findDecisionBriefGroundingIssues(brief, evidence);
  if (groundingIssues.length > 0) {
    throw new Error(`Cannot create claim-source matrix: ${groundingIssues.join("; ")}`);
  }

  const claims = claimGroups.flatMap(({ label, read }) => read(brief).map((claim) => ({
    id: claim.id,
    label: claim.summary,
    groupLabel: label,
    grounding: claim.grounding,
    sourceIds: [...claim.evidenceIds],
  })));
  const referencedSourceIds = new Set(claims.flatMap((claim) => claim.sourceIds));
  const sources = evidence.items
    .filter((item) => referencedSourceIds.has(item.id))
    .map((item) => ({
      id: item.id,
      label: item.title,
      kind: compilerSourceKind(item.kind),
      provenanceSummary: item.sourceId,
    }));
  const candidate: ClaimSourceMatrixV1 = {
    version: CLAIM_SOURCE_MATRIX_VERSION,
    title: `Claim-source evidence: ${brief.topic.label}`,
    claims,
    sources,
  };
  const validated = readClaimSourceMatrixSurfaceProps({ claimSourceMatrix: candidate });
  if (validated === null) {
    throw new Error("Cannot create claim-source matrix: the derived presentation contract is invalid");
  }
  return validated;
}

function compilerSourceKind(kind: ProjectCatchUpSourceKind): SourceBindingKind {
  return kind === "file" ? "local_file" : kind;
}
