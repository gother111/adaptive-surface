import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CompiledDecisionBrief } from "@/components/workspace/CompiledDecisionBrief";
import { selectWorkspaceRepresentation } from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import { createProjectCatchUpDecisionBriefSurface } from "@/project-catchup/decision-brief-surface";
import { createProjectCatchUpClaimSourceMatrix } from "@/project-catchup/claim-source-matrix";
import {
  buildProjectCatchUpDecisionBrief,
  createFictionalDemoWorkspaceSession,
} from "@/project-catchup/judge-workspace";
import {
  FICTIONAL_DEMO_EVIDENCE,
  FICTIONAL_DEMO_REQUEST,
} from "@/project-catchup/fixtures/fictional-demo-project";
import {
  DECISION_BRIEF_SURFACE_PROP,
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  readDecisionBriefSurfaceProps,
  type CompiledSurfacePlanV1,
  type DecisionBriefSurfaceV1,
} from "@/surface-compiler";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

function finalRuntime() {
  const session = createFictionalDemoWorkspaceSession();
  if (!session) throw new Error("Expected the canonical Project Catch-up workspace.");
  const surface = session.surfaces.find((candidate) => candidate.id === session.primarySurfaceId);
  if (!surface) throw new Error("Expected the Project Catch-up brief surface.");
  const defaultPlan = compilePlan(session);
  return {
    session,
    surface,
    defaultPlan,
    decisionPlan: defaultPlan,
    evidencePlan: asClaimSourcePlan(defaultPlan),
  };
}

function compilePlan(session: WorkspaceSession) {
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: "request:decision-brief-runtime",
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

function asClaimSourcePlan(plan: CompiledSurfacePlanV1): CompiledSurfacePlanV1 {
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

function briefFrom(surface: SurfaceInstance) {
  const brief = readDecisionBriefSurfaceProps(surface.props);
  if (!brief) throw new Error("Expected a validated Decision Brief contract.");
  return brief;
}

function withBrief(
  surface: SurfaceInstance,
  brief: unknown,
): SurfaceInstance {
  return {
    ...surface,
    props: { ...surface.props, [DECISION_BRIEF_SURFACE_PROP]: brief },
  };
}

describe("compiled Decision Brief", () => {
  it("derives a closed grounded presentation contract without action authority", () => {
    const domainBrief = buildProjectCatchUpDecisionBrief(
      FICTIONAL_DEMO_REQUEST,
      FICTIONAL_DEMO_EVIDENCE,
    );
    const matrix = createProjectCatchUpClaimSourceMatrix(
      domainBrief,
      FICTIONAL_DEMO_EVIDENCE,
    );
    const presentation = createProjectCatchUpDecisionBriefSurface(
      FICTIONAL_DEMO_REQUEST,
      domainBrief,
      FICTIONAL_DEMO_EVIDENCE,
      matrix,
    );
    const validated = readDecisionBriefSurfaceProps({
      [DECISION_BRIEF_SURFACE_PROP]: presentation,
    });

    expect(validated).toEqual(presentation);
    expect(validated?.conclusionClaimId).toBe(domainBrief.nextAction?.id);
    expect(validated?.sections.map((section) => section.id)).toEqual([
      "changes",
      "conflicts",
      "decisions",
      "missing_evidence",
      "next_action",
    ]);
    expect(validated?.claims.every((claim) => (
      claim.grounding !== "supported" || claim.sourceIds.length > 0
    ))).toBe(true);
    expect(JSON.stringify(presentation)).not.toContain("actionProposals");
    expect(JSON.stringify(presentation)).not.toContain("requiresApproval");
  });

  it("rejects unknown keys, mismatched execution mode, invalid sections, and dangling conclusions", () => {
    const { surface } = finalRuntime();
    const brief = briefFrom(surface);
    const firstSection = brief.sections[0]!;

    const invalidCases = [
      { ...brief, privateBody: "unapproved" },
      { ...brief, mode: "live", synthetic: true },
      {
        ...brief,
        topic: { ...brief.topic, privateBody: "unapproved" },
      },
      {
        ...brief,
        sections: [
          { ...firstSection, privateBody: "unapproved" },
          ...brief.sections.slice(1),
        ],
      },
      {
        ...brief,
        sections: brief.sections.map((section) => (
          section.id === "next_action" ? { ...section, claimIds: ["claim:missing"] } : section
        )),
        conclusionClaimId: "claim:missing",
      },
      {
        ...brief,
        conclusionClaimId: null,
      },
    ];

    for (const invalid of invalidCases) {
      expect(readDecisionBriefSurfaceProps({
        [DECISION_BRIEF_SURFACE_PROP]: invalid,
      })).toBeNull();
    }
  });

  it("binds the grounded conclusion-first brief by default and preserves an explicit evidence route", () => {
    const { surface, defaultPlan, decisionPlan, evidencePlan } = finalRuntime();

    expect(defaultPlan.cognitiveGrammar).toBe("orient");
    expect(defaultPlan.representation.kind).toBe("decision_brief");
    expect(selectWorkspaceRepresentation(surface, evidencePlan)).toMatchObject({
      representationKind: "claim_source_matrix",
      rendererId: "compiled_claim_source_matrix",
    });
    expect(selectWorkspaceRepresentation(surface, decisionPlan)).toMatchObject({
      representationKind: "decision_brief",
      rendererId: "compiled_decision_brief",
      model: {
        surfaceId: surface.id,
        planRevision: decisionPlan.revision,
      },
    });

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, decisionPlan));
    expect(html).toContain('data-compiled-decision-brief="true"');
    expect(html).toContain('data-compiler-representation="decision_brief"');
    expect(html).toContain('data-workspace-representation-renderer="compiled_decision_brief"');
    expect(html.indexOf('data-decision-brief-conclusion="true"'))
      .toBeLessThan(html.indexOf('data-decision-brief-support="true"'));
    expect(html).toContain("Resolve the open decision for Demo Project");
    expect(html).toContain("fixture:mail:launch-date");
    expect(html).toContain('data-source-id="evidence:demo-project:mail:launch-date"');
    expect(html).not.toContain("Draft a response for Demo Project");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<textarea");
  });

  it("fails closed outside the exact active focal final document and safe plan", () => {
    const { surface, decisionPlan } = finalRuntime();
    const brief = briefFrom(surface);
    const surfaceCases: SurfaceInstance[] = [
      { ...surface, status: "collapsed" },
      { ...surface, kind: "files" },
      { ...surface, role: "supporting" },
      { ...surface, zone: "leftRail" },
      { ...surface, props: { ...surface.props, status: "loading" } },
      { ...surface, props: { ...surface.props, adapter: "other-producer" } },
      { ...surface, props: { ...surface.props, didOpenExternalApp: true } },
      withBrief(surface, { ...brief, surfaceId: "surface:other" }),
      withBrief(surface, { ...brief, privateBody: "unapproved" }),
    ];
    for (const candidate of surfaceCases) {
      expect(selectWorkspaceRepresentation(candidate, decisionPlan)).toBeNull();
      expect(renderToStaticMarkup(renderWorkspaceSurfaceForPlan(candidate, decisionPlan)))
        .not.toContain("data-compiled-decision-brief");
    }

    const planCases: CompiledSurfacePlanV1[] = [
      { ...decisionPlan, focalObjectId: "surface:other" },
      { ...decisionPlan, cognitiveGrammar: "investigate" },
      {
        ...decisionPlan,
        representation: { kind: "claim_source_matrix", reason: "Inspect evidence." },
      },
      {
        ...decisionPlan,
        approval: {
          required: true,
          reason: "Approval is active.",
          actionId: "action:approval",
          planRevision: decisionPlan.revision,
        },
      },
    ];
    for (const plan of planCases) {
      expect(selectWorkspaceRepresentation(surface, plan)?.representationKind)
        .not.toBe("decision_brief");
    }
  });

  it("renders producer text as escaped content", () => {
    const { surface, decisionPlan } = finalRuntime();
    const brief = briefFrom(surface);
    const conclusionId = brief.conclusionClaimId;
    if (!conclusionId) throw new Error("Expected a conclusion claim.");
    const unsafe: DecisionBriefSurfaceV1 = {
      ...brief,
      claims: brief.claims.map((claim) => (
        claim.id === conclusionId
          ? { ...claim, label: "Choose <script>alert(1)</script>" }
          : claim
      )),
    };
    const unsafeSurface = withBrief(surface, unsafe);
    const selected = selectWorkspaceRepresentation(unsafeSurface, decisionPlan);
    if (selected?.rendererId !== "compiled_decision_brief") {
      throw new Error("Expected the validated Decision Brief renderer.");
    }

    const html = renderToStaticMarkup(createElement(CompiledDecisionBrief, {
      model: selected.model,
    }));
    expect(html).toContain("Choose &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });
});
