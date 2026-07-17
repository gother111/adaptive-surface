import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CompiledClaimSourceMatrix } from "@/components/workspace/CompiledClaimSourceMatrix";
import { selectWorkspaceRepresentation } from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import { createProjectCatchUpClaimSourceMatrix } from "@/project-catchup/claim-source-matrix";
import {
  buildProjectCatchUpDecisionBrief,
  createFictionalDemoWorkspaceFrames,
  createFictionalDemoWorkspaceSession,
} from "@/project-catchup/judge-workspace";
import {
  FICTIONAL_DEMO_EVIDENCE,
  FICTIONAL_DEMO_REQUEST,
} from "@/project-catchup/fixtures/fictional-demo-project";
import {
  CLAIM_SOURCE_MATRIX_SURFACE_PROP,
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  readClaimSourceMatrixSurfaceProps,
  type ClaimSourceMatrixV1,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

function finalRuntime() {
  const session = createFictionalDemoWorkspaceSession();
  if (!session) throw new Error("Expected the canonical Project Catch-up workspace.");
  const surface = session.surfaces.find((candidate) => candidate.id === session.primarySurfaceId);
  if (!surface) throw new Error("Expected the Project Catch-up brief surface.");
  return { session, surface, plan: asEvidencePlan(compilePlan(session)) };
}

function compilePlan(session: WorkspaceSession): CompiledSurfacePlanV1 {
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: "request:claim-source-runtime",
    revision: 1,
    previousPlan: null,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: "new",
    reducedMotion: false,
  }));
}

function asEvidencePlan(plan: CompiledSurfacePlanV1): CompiledSurfacePlanV1 {
  return {
    ...plan,
    cognitiveGrammar: "investigate",
    activeOperationLabel: "Investigating evidence",
    representation: {
      kind: "claim_source_matrix",
      reason: "Claims and sources need inline provenance alignment.",
    },
  };
}

describe("claim-source matrix runtime", () => {
  it("binds the final grounded Project Catch-up brief to the allowlisted matrix", () => {
    const { surface, plan } = finalRuntime();
    const selected = selectWorkspaceRepresentation(surface, plan);
    const matrix = readClaimSourceMatrixSurfaceProps(surface.props);

    expect(plan.representation.kind).toBe("claim_source_matrix");
    expect(plan.cognitiveGrammar).toBe("investigate");
    expect(matrix).not.toBeNull();
    expect(selected).toMatchObject({
      representationKind: "claim_source_matrix",
      rendererId: "compiled_claim_source_matrix",
      matrix,
    });
    if (!matrix) throw new Error("Expected a validated claim-source matrix.");

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    const expectedLinks = matrix.claims.reduce((count, claim) => count + claim.sourceIds.length, 0);
    expect(html).toContain('data-compiled-claim-source-matrix="true"');
    expect(html).toContain("Claim-source evidence: Demo Project");
    expect(html).toContain('role="region" aria-label="Scrollable claim-source matrix');
    expect(html.match(/data-source-link="linked"/g)).toHaveLength(expectedLinks);
    for (const claim of matrix.claims) {
      expect(html).toContain(`data-claim-id="${claim.id}"`);
      expect(html).toContain(claim.label.replaceAll("&", "&amp;"));
    }
    for (const source of matrix.sources) {
      expect(html).toContain(`data-source-id="${source.id}"`);
      expect(html).toContain(source.provenanceSummary);
    }
  });

  it("does not attach a matrix before the grounded brief is complete", () => {
    const frames = createFictionalDemoWorkspaceFrames();
    if (!frames) throw new Error("Expected Project Catch-up frames.");

    for (const frame of frames.filter((candidate) => candidate.phase !== "brief")) {
      const surface = frame.session.surfaces.find((candidate) => (
        candidate.id === frame.session.primarySurfaceId
      ));
      if (!surface) throw new Error("Expected the staged brief surface.");
      expect(surface.props[CLAIM_SOURCE_MATRIX_SURFACE_PROP]).toBeUndefined();
      expect(selectWorkspaceRepresentation(surface, compilePlan(frame.session))).toBeNull();
    }
  });

  it("fails closed for dangling, unsupported, extra-key, non-focal, or non-document bindings", () => {
    const { surface, plan } = finalRuntime();
    const matrix = readClaimSourceMatrixSurfaceProps(surface.props);
    if (!matrix) throw new Error("Expected a validated matrix.");
    const supportedIndex = matrix.claims.findIndex((claim) => claim.grounding === "supported");
    if (supportedIndex < 0) throw new Error("Expected a supported claim.");

    const unsupported = replaceClaim(matrix, supportedIndex, { sourceIds: [] });
    const dangling = replaceClaim(matrix, supportedIndex, { sourceIds: ["evidence:missing"] });
    const extraKey = { ...matrix, privateBody: "ARBITRARY PRIVATE CONTENT" };
    for (const invalid of [unsupported, dangling, extraKey]) {
      const invalidSurface: SurfaceInstance = {
        ...surface,
        props: { ...surface.props, [CLAIM_SOURCE_MATRIX_SURFACE_PROP]: invalid },
      };
      expect(readClaimSourceMatrixSurfaceProps(invalidSurface.props)).toBeNull();
      expect(selectWorkspaceRepresentation(invalidSurface, plan)).toBeNull();
      const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(invalidSurface, plan));
      expect(html).not.toContain("data-compiled-claim-source-matrix");
      expect(html).not.toContain("ARBITRARY PRIVATE CONTENT");
    }

    expect(selectWorkspaceRepresentation(surface, { ...plan, focalObjectId: "surface:other" })).toBeNull();
    expect(selectWorkspaceRepresentation({ ...surface, kind: "files" }, plan)).toBeNull();
  });

  it("derives only validated claim and evidence identities from the grounding contract", () => {
    const brief = buildProjectCatchUpDecisionBrief(
      FICTIONAL_DEMO_REQUEST,
      FICTIONAL_DEMO_EVIDENCE,
    );
    const matrix = createProjectCatchUpClaimSourceMatrix(brief, FICTIONAL_DEMO_EVIDENCE);
    const evidenceIds = new Set(FICTIONAL_DEMO_EVIDENCE.items.map((item) => item.id));

    expect(matrix.claims.every((claim) => claim.sourceIds.every((id) => evidenceIds.has(id)))).toBe(true);
    expect(matrix.sources.every((source) => evidenceIds.has(source.id))).toBe(true);

    const invalidBrief = {
      ...brief,
      changes: [{
        id: "claim:invalid",
        summary: "Unsupported factual claim",
        grounding: "supported" as const,
        evidenceIds: [],
      }],
    };
    expect(() => createProjectCatchUpClaimSourceMatrix(invalidBrief, FICTIONAL_DEMO_EVIDENCE))
      .toThrow("supported claims require evidence");
  });

  it("renders claim text as escaped content", () => {
    const matrix: ClaimSourceMatrixV1 = {
      version: 1,
      title: "Grounded evidence",
      claims: [{
        id: "claim:safe",
        label: "Claim <script>alert(1)</script>",
        groupLabel: "What changed",
        grounding: "supported",
        sourceIds: ["evidence:safe"],
      }],
      sources: [{
        id: "evidence:safe",
        label: "Source <img onerror=alert(1)>",
        kind: "manual",
        provenanceSummary: "fixture:safe",
      }],
    };
    const html = renderToStaticMarkup(<CompiledClaimSourceMatrix matrix={matrix} />);

    expect(html).toContain("Claim &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Source &lt;img onerror=alert(1)&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
  });
});

function replaceClaim(
  matrix: ClaimSourceMatrixV1,
  index: number,
  changes: Partial<ClaimSourceMatrixV1["claims"][number]>,
): ClaimSourceMatrixV1 {
  return {
    ...matrix,
    claims: matrix.claims.map((claim, claimIndex) => (
      claimIndex === index ? { ...claim, ...changes } : claim
    )),
  };
}
