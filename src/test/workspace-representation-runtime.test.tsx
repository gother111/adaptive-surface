import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CompiledComparisonMatrix,
  selectCompiledComparisonPlan,
} from "@/components/workspace/CompiledComparisonMatrix";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import {
  WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

function makeSurface(overrides: Partial<SurfaceInstance> = {}): SurfaceInstance {
  return {
    id: "surface:launch-plans",
    kind: "table",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 1,
    updatedAt: 2,
    props: {
      title: "Legacy launch table",
      columns: ["Option", "Cost"],
      rows: [{ Option: "Plan A", Cost: "$142k" }],
      sourceChips: ["UNTRUSTED SURFACE SOURCE"],
    },
    ...overrides,
  };
}

function makePlan(overrides: Partial<CompiledSurfacePlanV1> = {}): CompiledSurfacePlanV1 {
  return {
    goal: { id: "goal:launch", label: "Choose a launch plan" },
    focalObjectId: "surface:launch-plans",
    selectedObjectIds: ["plan-b"],
    representation: {
      kind: "comparison_matrix",
      reason: "Keep corresponding values aligned.",
    },
    comparison: {
      criteria: [
        {
          id: "criterion:cost",
          label: "Cost",
          valueType: "number",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: 153_000,
        },
        {
          id: "criterion:risk",
          label: "Delivery risk",
          valueType: "risk",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: null,
        },
      ],
      alternatives: [
        {
          id: "plan-a",
          label: "Plan A",
          values: { "criterion:cost": 142_000, "criterion:risk": "medium" },
        },
        {
          id: "plan-b",
          label: "Plan B",
          values: { "criterion:cost": 168_000, "criterion:risk": "low" },
        },
      ],
      evaluations: [
        {
          objectId: "plan-a",
          score: 0.5,
          feasible: true,
          violatedCriterionIds: [],
        },
        {
          objectId: "plan-b",
          score: 1,
          feasible: false,
          violatedCriterionIds: ["criterion:cost"],
        },
      ],
      recommendation: {
        objectId: "plan-a",
        label: "Plan A",
        score: 1,
        feasible: true,
        summary: "Plan A is the leading feasible option.",
        violatedCriterionIds: [],
      },
    },
    sourceBindings: [
      {
        id: "source:budget",
        kind: "local_file",
        label: "Budget record",
        objectIds: ["criterion:cost"],
        status: "available",
        provenanceSummary: "Approved budget record",
        disclosure: "inspection",
        updatedAt: null,
      },
      {
        id: "source:sarah",
        kind: "mail",
        label: "Sarah's email",
        objectIds: ["plan-b"],
        status: "stale",
        provenanceSummary: "Latest available email",
        disclosure: "inspection",
        updatedAt: null,
      },
      {
        id: "source:scope",
        kind: "manual",
        label: "Decision scope",
        objectIds: ["surface:launch-plans"],
        status: "available",
        provenanceSummary: "Current comparison scope",
        disclosure: "supporting",
        updatedAt: null,
      },
    ],
    delta: {
      version: 1,
      changed: true,
      summary: "Recommendation changed from Plan B to Plan A.",
      items: [
        {
          id: "delta:cost-limit",
          kind: "changed",
          objectId: "criterion:cost",
          field: "hardMaximum",
          previousValue: 180_000,
          currentValue: 153_000,
          significance: "high",
          reason: "The budget cap changed.",
        },
      ],
      changedObjectIds: ["criterion:cost"],
      recommendationChanged: true,
    },
    ...overrides,
  } as CompiledSurfacePlanV1;
}

function liveComparisonMetadata(hardMaximum: number) {
  return {
    version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
    comparison: {
      criteria: [
        {
          id: "cost",
          label: "Cost",
          valueType: "number",
          direction: "minimize",
          weight: 0.2,
          hardMinimum: null,
          hardMaximum,
        },
        {
          id: "risk",
          label: "Delivery risk",
          valueType: "risk",
          direction: "minimize",
          weight: 0.8,
          hardMinimum: null,
          hardMaximum: null,
        },
      ],
      alternatives: [
        { id: "plan-a", label: "Plan A", values: { cost: 142_000, risk: "medium" } },
        { id: "plan-b", label: "Plan B", values: { cost: 168_000, risk: "low" } },
      ],
    },
    relations: [],
  };
}

function compileLiveComparison(
  hardMaximum: number,
  revision: number,
  previousPlan: CompiledSurfacePlanV1 | null,
) {
  const surface = makeSurface({
    props: {
      title: "Launch plans",
      [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: liveComparisonMetadata(hardMaximum),
    },
  });
  const session: WorkspaceSession = {
    id: "workspace:launch-plan",
    active: true,
    primarySurfaceId: surface.id,
    surfaces: [surface],
    currentGoal: "Choose a launch plan",
    mode: "reviewing",
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: `request:${revision}`,
    revision,
    previousPlan,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: revision === 1 ? "new" : "continuation",
    reducedMotion: false,
  }));
}

describe("workspace representation runtime", () => {
  it("selects the compiled matrix only for the focal comparison surface and preserves selection", () => {
    const surface = makeSurface();
    const plan = makePlan();
    expect(selectCompiledComparisonPlan(surface, plan)).toBe(plan);

    const html = renderToStaticMarkup(createElement(CompiledComparisonMatrix, { plan }));
    expect(html.indexOf("Recommendation")).toBeLessThan(html.indexOf("<table"));
    expect(html).toContain("Plan A is the leading feasible option.");
    expect(html).toContain('role="region" aria-label="Scrollable comparison table for Choose a launch plan" tabindex="0"');
    expect(html).toContain("compiled-comparison-matrix");
    expect(html).toContain("compiled-comparison-column-header compiled-comparison-corner-header");
    expect(html).toContain("compiled-comparison-row-header");
    expect(html).toContain('data-semantic-id="plan-b" data-selection-state="selected"');
    expect(html).toContain('<span class="sr-only">, selected</span>');
  });

  it("renders stable semantic IDs, compiler deltas, and only compiler source bindings", () => {
    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(makeSurface(), makePlan()));

    expect(html).toContain('data-semantic-id="criterion:cost"');
    expect(html).toContain('data-semantic-id="plan-a"');
    expect(html).toContain('data-semantic-id="plan-b:criterion:cost" data-delta-highlight="changed"');
    expect(html).toContain('data-constraint-state="violates"');
    expect(html).toContain("15,000 over maximum");
    expect(html).toContain("Cost maximum 153,000. Plan B is 15,000 over maximum.");
    expect(html).toContain('data-recommendation-delta="changed"');
    expect(html).toContain('<span class="sr-only">, changed</span>');
    expect(html).toContain('data-source-binding-id="source:budget"');
    expect(html).toContain('data-source-binding-id="source:sarah"');
    expect(html).toContain('data-source-binding-id="source:scope"');
    expect(html).not.toContain("UNTRUSTED SURFACE SOURCE");
  });

  it("highlights newly infeasible cells from a real adapter and compiler budget update", () => {
    const initialPlan = compileLiveComparison(180_000, 1, null);
    const revisedPlan = compileLiveComparison(153_000, 2, initialPlan);
    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(makeSurface(), revisedPlan));

    expect(initialPlan.comparison?.recommendation?.objectId).toBe("plan-b");
    expect(revisedPlan.comparison?.recommendation?.objectId).toBe("plan-a");
    expect(revisedPlan.delta.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ objectId: "cost", field: "hardMaximum", currentValue: 153_000 }),
    ]));
    expect(revisedPlan.delta.items).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ objectId: "plan-b", field: "values.cost" }),
    ]));
    expect(html).toContain('data-semantic-id="plan-b:cost" data-delta-highlight="changed"');
    expect(html).toContain('data-constraint-state="violates"');
    expect(html).toContain("15,000 over maximum");
  });

  it("keeps the existing renderer for non-focal, collapsed, incomplete, or non-matrix plans", () => {
    const surface = makeSurface();
    const fallbackPlans = [
      makePlan({ focalObjectId: "surface:other" }),
      makePlan({ comparison: null }),
      makePlan({ representation: { kind: "aligned_table", reason: "Exact values" } }),
    ];

    for (const plan of fallbackPlans) {
      expect(selectCompiledComparisonPlan(surface, plan)).toBeNull();
      const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
      expect(html).toContain("Legacy launch table");
      expect(html).toContain("Plan A");
      expect(html).not.toContain('data-representation="comparison_matrix"');
    }

    expect(selectCompiledComparisonPlan(makeSurface({ status: "collapsed" }), makePlan())).toBeNull();
  });
});
