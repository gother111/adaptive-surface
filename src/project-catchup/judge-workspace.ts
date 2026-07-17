import {
  findDecisionBriefGroundingIssues,
  PROJECT_CATCHUP_SCHEMA_VERSION,
  type DecisionBriefV1,
  type EvidenceItemV1,
  type EvidencePackageV1,
  type GroundedClaimV1,
  type ProjectCatchUpRequestV1,
} from "@/project-catchup/contracts";
import { createProjectCatchUpClaimSourceMatrix } from "@/project-catchup/claim-source-matrix";
import { createProjectCatchUpDecisionBriefSurface } from "@/project-catchup/decision-brief-surface";
import {
  CLAIM_SOURCE_MATRIX_SURFACE_PROP,
  DECISION_BRIEF_SURFACE_PROP,
  type ClaimSourceMatrixV1,
  type DecisionBriefSurfaceV1,
} from "@/surface-compiler";
import {
  FICTIONAL_DEMO_EVIDENCE,
  FICTIONAL_DEMO_NOW_MS,
  FICTIONAL_DEMO_REQUEST,
  FICTIONAL_DEMO_TOPIC_KEY,
} from "@/project-catchup/fixtures/fictional-demo-project";
import { parseProjectCatchUpIntent } from "@/project-catchup/route";
import type { FoundationSurfaceProps, SurfaceInstance, WorkspaceSession } from "@/workspace/types";

export const PROJECT_CATCHUP_JUDGE_QUERY = "project-catchup";
export const PROJECT_CATCHUP_JUDGE_DIRECTION_QUERY = "direction";

export type ProjectCatchUpJudgeDirection = "ltr" | "rtl";

export type ProjectCatchUpDemoPhase =
  | "skeleton"
  | "retrieving"
  | "synthesizing"
  | "brief";

export interface ProjectCatchUpDemoFrame {
  phase: ProjectCatchUpDemoPhase;
  delayMs: number;
  session: WorkspaceSession;
}

export const PROJECT_CATCHUP_DEMO_TIMING_MS = {
  retrieving: 320,
  synthesizing: 760,
  brief: 1_200,
} as const;

const PROJECT_CATCHUP_DEMO_FRAME_SPECS: ReadonlyArray<{
  phase: ProjectCatchUpDemoPhase;
  delayMs: number;
  visibleEvidenceCount: number;
}> = [
  { phase: "skeleton", delayMs: 0, visibleEvidenceCount: 0 },
  {
    phase: "retrieving",
    delayMs: PROJECT_CATCHUP_DEMO_TIMING_MS.retrieving,
    visibleEvidenceCount: 3,
  },
  {
    phase: "synthesizing",
    delayMs: PROJECT_CATCHUP_DEMO_TIMING_MS.synthesizing,
    visibleEvidenceCount: FICTIONAL_DEMO_EVIDENCE.items.length,
  },
  {
    phase: "brief",
    delayMs: PROJECT_CATCHUP_DEMO_TIMING_MS.brief,
    visibleEvidenceCount: FICTIONAL_DEMO_EVIDENCE.items.length,
  },
];

export function isProjectCatchUpJudgeMode(search?: string): boolean {
  const currentSearch = search ?? (typeof window === "undefined" ? "" : window.location.search);
  return new URLSearchParams(currentSearch).get("judge") === PROJECT_CATCHUP_JUDGE_QUERY;
}

export function resolveProjectCatchUpJudgeDirection(search?: string): ProjectCatchUpJudgeDirection {
  const currentSearch = search ?? (typeof window === "undefined" ? "" : window.location.search);
  if (!isProjectCatchUpJudgeMode(currentSearch)) {
    return "ltr";
  }

  return new URLSearchParams(currentSearch).get(PROJECT_CATCHUP_JUDGE_DIRECTION_QUERY) === "rtl"
    ? "rtl"
    : "ltr";
}

export function buildProjectCatchUpDecisionBrief(
  request: ProjectCatchUpRequestV1,
  evidence: EvidencePackageV1,
): DecisionBriefV1 {
  const changedItems = evidence.items.filter((item) => item.signals.includes("changed"));
  const decisionItems = evidence.items.filter((item) => item.signals.includes("decision_requested"));
  const unresolvedItems = evidence.items.filter((item) => item.signals.includes("unresolved"));
  const conflicts = buildFactConflicts(evidence.items);

  const brief: DecisionBriefV1 = {
    schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
    requestId: request.requestId,
    topic: request.topic,
    generatedAtMs: evidence.collectedAtMs,
    changes: changedItems.map((item) => ({
      id: `claim:change:${item.id}`,
      summary: item.excerpt,
      grounding: "supported",
      evidenceIds: [item.id],
    })),
    conflicts,
    decisions: decisionItems.map((item) => ({
      id: `claim:decision:${item.id}`,
      summary: item.excerpt,
      grounding: "supported",
      evidenceIds: [item.id],
    })),
    missingEvidence: unresolvedItems.map((item) => ({
      id: `claim:missing:${item.id}`,
      summary: item.excerpt,
      grounding: "missing_evidence",
      evidenceIds: [item.id],
    })),
    nextAction: decisionItems.length
      ? {
          id: "claim:next-action:resolve-open-decision",
          summary: `Resolve the open decision for ${request.topic.label}, then prepare the proposed response.`,
          grounding: "inference",
          evidenceIds: decisionItems.map((item) => item.id),
        }
      : null,
    actionProposals: request.actionProposals,
  };

  const issues = findDecisionBriefGroundingIssues(brief, evidence);
  if (issues.length) {
    throw new Error(`Invalid Project Catch-up brief: ${issues.join("; ")}`);
  }

  return brief;
}

export function createFictionalDemoWorkspaceSession(
  utterance = FICTIONAL_DEMO_REQUEST.rawUtterance,
): WorkspaceSession | null {
  const frames = createFictionalDemoWorkspaceFrames(utterance);
  return frames?.[frames.length - 1]?.session ?? null;
}

export function createFictionalDemoInitialWorkspaceSession(
  utterance = FICTIONAL_DEMO_REQUEST.rawUtterance,
): WorkspaceSession | null {
  return createFictionalDemoWorkspaceFrames(utterance)?.[0]?.session ?? null;
}

export function createFictionalDemoWorkspaceFrames(
  utterance = FICTIONAL_DEMO_REQUEST.rawUtterance,
): ProjectCatchUpDemoFrame[] | null {
  if (!isCanonicalDemoUtterance(utterance)) {
    return null;
  }

  const parsed = parseProjectCatchUpIntent(
    utterance,
    new Date(FICTIONAL_DEMO_NOW_MS),
    "demo",
  );
  if (parsed?.topic.key !== FICTIONAL_DEMO_TOPIC_KEY) {
    return null;
  }

  const brief = buildProjectCatchUpDecisionBrief(
    FICTIONAL_DEMO_REQUEST,
    FICTIONAL_DEMO_EVIDENCE,
  );

  return PROJECT_CATCHUP_DEMO_FRAME_SPECS.map((spec) => ({
    phase: spec.phase,
    delayMs: spec.delayMs,
    session: buildJudgeSession(
      utterance,
      FICTIONAL_DEMO_REQUEST,
      FICTIONAL_DEMO_EVIDENCE,
      brief,
      spec.phase,
      spec.visibleEvidenceCount,
    ),
  }));
}

function buildJudgeSession(
  utterance: string,
  request: ProjectCatchUpRequestV1,
  evidence: EvidencePackageV1,
  brief: DecisionBriefV1,
  phase: ProjectCatchUpDemoPhase,
  visibleEvidenceCount: number,
): WorkspaceSession {
  const surfaces = buildJudgeSurfaces(
    utterance,
    request,
    evidence,
    brief,
    phase,
    visibleEvidenceCount,
  );
  const recentContext: Record<string, unknown> = {
    projectCatchUpDemoPhase: phase,
    projectCatchUpRequest: request,
    projectCatchUpRetrievedEvidenceIds: evidence.items
      .slice(0, visibleEvidenceCount)
      .map((item) => item.id),
  };

  if (phase === "brief") {
    recentContext.projectCatchUpEvidence = evidence;
    recentContext.projectCatchUpBrief = brief;
  }

  return {
    id: "workspace-session-project-catchup-demo",
    active: true,
    primarySurfaceId: request.surfaceIds.brief,
    surfaces,
    currentGoal: `Catch up on ${request.topic.label}`,
    mode: phase === "brief" ? "reviewing" : "researching",
    transcriptHistory: [
      {
        id: "utterance:project-catchup-demo",
        text: utterance,
        createdAt: FICTIONAL_DEMO_NOW_MS,
      },
    ],
    recentContext,
    debugVisible: false,
  };
}

function buildFactConflicts(items: EvidenceItemV1[]): GroundedClaimV1[] {
  const byKey = new Map<string, Array<{ item: EvidenceItemV1; value: string; normalized: string }>>();

  for (const item of items) {
    for (const fact of item.facts) {
      const entries = byKey.get(fact.key) ?? [];
      entries.push({ item, value: fact.value, normalized: fact.normalizedValue });
      byKey.set(fact.key, entries);
    }
  }

  return Array.from(byKey.entries()).flatMap(([key, entries]) => {
    const distinctValues = new Map(entries.map((entry) => [entry.normalized, entry.value]));
    if (distinctValues.size < 2) {
      return [];
    }

    return [{
      id: `claim:conflict:${key}`,
      summary: `${humanizeKey(key)} conflicts across sources: ${Array.from(distinctValues.values()).join(" versus ")}.`,
      grounding: "supported" as const,
      evidenceIds: Array.from(new Set(entries.map((entry) => entry.item.id))),
    }];
  });
}

function buildJudgeSurfaces(
  utterance: string,
  request: ProjectCatchUpRequestV1,
  evidence: EvidencePackageV1,
  brief: DecisionBriefV1,
  phase: ProjectCatchUpDemoPhase,
  visibleEvidenceCount: number,
): SurfaceInstance[] {
  const visibleEvidence = evidence.items.slice(0, visibleEvidenceCount);
  const sourcesLoading = phase === "skeleton" || phase === "retrieving";
  const briefLoading = phase !== "brief";
  const sourcesProps: FoundationSurfaceProps = {
    title: "Synthetic project evidence",
    status: sourcesLoading ? "loading" : "available",
    command: utterance,
    adapter: "in-memory-fixture",
    provider: "Deterministic judge mode",
    didOpenExternalApp: false,
    summary: sourceSummaryForPhase(
      phase,
      visibleEvidence.length,
      evidence.items.length,
      evidence.scenarioLabel,
    ),
    items: visibleEvidence.map((item) => ({
      id: item.id,
      title: `${item.kind.toUpperCase()}: ${item.title}`,
      sender: [item.actor, formatEvidenceTimestamp(item.timestampMs)].filter(Boolean).join(" · "),
      preview: item.excerpt,
      provenance: [
        `Evidence: ${item.id}`,
        item.uri ? `Origin: ${item.uri}` : null,
      ].filter(Boolean).join(" · "),
      synthetic: true,
    })),
    detail: {
      phase,
      retrievalProgress: `${visibleEvidence.length} of ${evidence.items.length} records`,
      coverage: phase === "skeleton"
        ? "Waiting for bounded fixture sources"
        : evidence.coverage
          .map((entry) => {
            const visibleKindCount = visibleEvidence.filter((item) => item.kind === entry.kind).length;
            return `${entry.kind}: ${visibleKindCount}/${entry.itemCount}`;
          })
          .join(" · "),
      externalEffects: "none",
      sourcePolicy: "fixture URIs and reserved example.test identities only",
    },
  };
  const claimSourceMatrix = phase === "brief"
    ? createProjectCatchUpClaimSourceMatrix(brief, evidence)
    : null;
  const decisionBriefSurface = claimSourceMatrix === null
    ? null
    : createProjectCatchUpDecisionBriefSurface(
        request,
        brief,
        evidence,
        claimSourceMatrix,
      );
  const briefProps: FoundationSurfaceProps & {
    [CLAIM_SOURCE_MATRIX_SURFACE_PROP]?: ClaimSourceMatrixV1;
    [DECISION_BRIEF_SURFACE_PROP]?: DecisionBriefSurfaceV1;
  } = {
    title: `Decision Brief: ${request.topic.label}`,
    status: briefLoading ? "loading" : "available",
    command: utterance,
    adapter: "deterministic-brief-builder",
    provider: "In-memory judge mode",
    didOpenExternalApp: false,
    summary: briefSummaryForPhase(phase),
    items: briefItemsForPhase(phase, brief, evidence.items),
    detail: {
      phase,
      mode: "synthetic demo",
      externalEffects: "none",
      modelCalls: "none",
      ...(phase === "brief"
        ? { generatedAt: new Date(brief.generatedAtMs).toISOString() }
        : { groundingPolicy: "Every factual claim must cite fixture evidence" }),
    },
    ...(claimSourceMatrix === null || decisionBriefSurface === null
      ? {}
      : {
          [CLAIM_SOURCE_MATRIX_SURFACE_PROP]: claimSourceMatrix,
          [DECISION_BRIEF_SURFACE_PROP]: decisionBriefSurface,
        }),
  };
  const createdAt = evidence.collectedAtMs;

  return [
    {
      id: request.surfaceIds.sources,
      kind: "document",
      role: "supporting",
      zone: "leftRail",
      status: "active",
      createdAt,
      updatedAt: createdAt,
      props: { ...sourcesProps },
    },
    {
      id: request.surfaceIds.brief,
      kind: "document",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt,
      updatedAt: createdAt,
      props: { ...briefProps },
    },
  ];
}

function sourceSummaryForPhase(
  phase: ProjectCatchUpDemoPhase,
  visibleCount: number,
  totalCount: number,
  scenarioLabel: string | null,
): string {
  if (phase === "skeleton") {
    return "Workspace ready. Preparing bounded fictional context without reading user data.";
  }
  if (phase === "retrieving") {
    return `${visibleCount} of ${totalCount} fictional records retrieved. Additional sources are arriving.`;
  }
  if (phase === "synthesizing") {
    return `${totalCount} of ${totalCount} fictional records retrieved. Checking facts and contradictions.`;
  }
  return scenarioLabel ?? "Fictional demonstration data.";
}

function briefSummaryForPhase(phase: ProjectCatchUpDemoPhase): string {
  if (phase === "skeleton") {
    return "The Decision Brief surface is ready before synthesis begins.";
  }
  if (phase === "retrieving") {
    return "Waiting for the complete evidence package before making claims.";
  }
  if (phase === "synthesizing") {
    return "Comparing typed facts, grounding claims, and locating missing evidence.";
  }
  return "Grounded synthesis over five fictional records. Every factual claim carries evidence IDs.";
}

function briefItemsForPhase(
  phase: ProjectCatchUpDemoPhase,
  brief: DecisionBriefV1,
  evidence: EvidenceItemV1[],
): Array<Record<string, unknown>> {
  if (phase === "synthesizing") {
    return [
      {
        id: "progress:checking-contradictions",
        title: "Checking contradictions",
        sender: "5 fictional records · typed fact comparison",
        preview: "Comparing launch dates and decision requirements across the retrieved sources.",
      },
      {
        id: "progress:grounding-claims",
        title: "Grounding claims",
        sender: "Citations required · zero model calls",
        preview: "Separating supported facts, missing evidence, and inferred next actions.",
      },
    ];
  }

  if (phase !== "brief") {
    return [];
  }

  return [
    ...claimRows("What changed", brief.changes, evidence),
    ...claimRows("Conflict", brief.conflicts, evidence),
    ...claimRows("Decision required", brief.decisions, evidence),
    ...claimRows("Missing evidence", brief.missingEvidence, evidence),
    ...(brief.nextAction ? claimRows("Recommended next action", [brief.nextAction], evidence) : []),
  ];
}

function claimRows(
  section: string,
  claims: GroundedClaimV1[],
  evidence: EvidenceItemV1[],
) {
  const evidenceById = new Map(evidence.map((item) => [item.id, item]));

  return claims.map((claim) => ({
    id: claim.id,
    title: section,
    sender: [
      `Grounding: ${claim.grounding}`,
      claim.evidenceIds.length
        ? `Sources: ${claim.evidenceIds.map((id) => evidenceLabel(evidenceById.get(id), id)).join("; ")}`
        : null,
    ].filter(Boolean).join(" · "),
    preview: claim.summary,
    provenance: claim.evidenceIds.length
      ? `Evidence: ${claim.evidenceIds.join(", ")}`
      : undefined,
  }));
}

function evidenceLabel(item: EvidenceItemV1 | undefined, fallbackId: string): string {
  return item ? `${item.title} (${item.kind})` : fallbackId;
}

function formatEvidenceTimestamp(timestampMs: number): string {
  return `${new Date(timestampMs).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function isCanonicalDemoUtterance(utterance: string): boolean {
  return normalizeUtterance(utterance) === normalizeUtterance(FICTIONAL_DEMO_REQUEST.rawUtterance);
}

function normalizeUtterance(value: string): string {
  return value
    .toLowerCase()
    .replace(/[?.!]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function humanizeKey(value: string): string {
  return value
    .split("_")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
}
