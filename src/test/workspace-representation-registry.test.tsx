import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  hasExhaustiveWorkspaceRepresentationRegistry,
  hasFullyBoundWorkspaceRepresentationRegistry,
  resolveWorkspaceRepresentation,
  selectWorkspaceRepresentation,
  workspaceRepresentationRegistry,
} from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import {
  REPRESENTATION_KINDS,
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";
import { isVisualizationSpec } from "@/visualizations";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

function makeChartSurface(
  props: Record<string, unknown> = {
    title: "Launch budget",
    series: [
      { id: "plan:a", label: "Plan A", value: 142_000 },
      { id: "plan:b", label: "Plan B", value: 168_000 },
    ],
  },
): SurfaceInstance {
  return {
    id: "surface:launch-budget",
    kind: "chart",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 1,
    updatedAt: 2,
    props,
  };
}

function compileChartPlan(
  surface = makeChartSurface(),
  representationNeed: "compare_magnitudes" | null = null,
) {
  const session: WorkspaceSession = {
    id: "workspace:chart",
    active: true,
    primarySurfaceId: surface.id,
    surfaces: [surface],
    currentGoal: "Compare launch budgets",
    mode: "idle",
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: "request:chart",
    revision: 1,
    previousPlan: null,
    requestedGrammar: null,
    representationNeed,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: "new",
    reducedMotion: false,
  }));
}

describe("workspace representation registry", () => {
  it("exhaustively allowlists every compiler representation kind", () => {
    expect(hasExhaustiveWorkspaceRepresentationRegistry()).toBe(true);
    expect(hasFullyBoundWorkspaceRepresentationRegistry()).toBe(false);
    expect(Object.keys(workspaceRepresentationRegistry).sort()).toEqual(
      [...REPRESENTATION_KINDS].sort(),
    );
    expect(workspaceRepresentationRegistry.comparison_matrix?.rendererId).toBe(
      "compiled_comparison_matrix",
    );
    expect(workspaceRepresentationRegistry.aligned_table?.rendererId).toBe(
      "compiled_aligned_table",
    );
    expect(workspaceRepresentationRegistry.common_scale_chart?.rendererId).toBe(
      "data_visualization",
    );
    expect(workspaceRepresentationRegistry.time_series?.rendererId).toBe(
      "data_visualization",
    );
    expect(workspaceRepresentationRegistry.claim_source_matrix?.rendererId).toBe(
      "compiled_claim_source_matrix",
    );
    expect(workspaceRepresentationRegistry.decision_brief?.rendererId).toBe(
      "compiled_decision_brief",
    );
    expect(workspaceRepresentationRegistry.consequence_preview?.rendererId).toBe(
      "compiled_consequence_preview",
    );
    expect(workspaceRepresentationRegistry.exception_dashboard?.rendererId).toBe(
      "compiled_exception_dashboard",
    );
    expect(workspaceRepresentationRegistry.document_editor?.rendererId).toBe(
      "compiled_document_editor",
    );
    expect(workspaceRepresentationRegistry.dependency_map?.rendererId).toBe(
      "compiled_dependency_map",
    );
    expect(workspaceRepresentationRegistry.spatial_canvas).toBeNull();
    expect(Object.entries(workspaceRepresentationRegistry)
      .filter((entry): entry is [string, NonNullable<(typeof entry)[1]>] => entry[1] !== null)
      .map(([kind, registration]) => [kind, registration.rendererId])
      .sort(([left], [right]) => left.localeCompare(right))).toEqual([
      ["aligned_table", "compiled_aligned_table"],
      ["claim_source_matrix", "compiled_claim_source_matrix"],
      ["common_scale_chart", "data_visualization"],
      ["comparison_matrix", "compiled_comparison_matrix"],
      ["consequence_preview", "compiled_consequence_preview"],
      ["decision_brief", "compiled_decision_brief"],
      ["dependency_map", "compiled_dependency_map"],
      ["document_editor", "compiled_document_editor"],
      ["exception_dashboard", "compiled_exception_dashboard"],
      ["resume_summary", "compiled_resume_summary"],
      ["sequence_flow", "compiled_sequence_flow"],
      ["time_series", "data_visualization"],
    ]);
  });

  it("routes a live compiler common-scale chart through the typed visualization renderer", () => {
    const surface = makeChartSurface({
      title: "Launch budget",
      series: [
        { id: "plan:a", label: "Plan A", value: 142_000 },
        { id: "plan:b", label: "Plan <script>alert(1)</script>", value: 168_000 },
      ],
    });
    const plan = compileChartPlan(surface);
    const selected = selectWorkspaceRepresentation(surface, plan);

    expect(plan.representation.kind).toBe("common_scale_chart");
    expect(selected?.rendererId).toBe("data_visualization");
    if (selected?.rendererId !== "data_visualization") {
      throw new Error("Expected the typed visualization renderer.");
    }
    expect(selected.componentType).toBe("data_visualization");
    expect(isVisualizationSpec(selected.node.props.spec)).toBe(true);
    expect(selected.node.props.spec).toMatchObject({
      kind: "grouped_bar",
      title: "Launch budget",
      data: {
        categories: [
          { id: "category:plan:a", label: "Plan A" },
          {
            id: "category:plan:b",
            label: "Plan <script>alert(1)</script>",
          },
        ],
      },
    });

    const reorderedSurface = makeChartSurface({
      title: "Launch budget",
      series: [
        { id: "plan:b", label: "Plan <script>alert(1)</script>", value: 168_000 },
        { id: "plan:a", label: "Plan A (renamed)", value: 142_000 },
      ],
    });
    const reordered = selectWorkspaceRepresentation(
      reorderedSurface,
      compileChartPlan(reorderedSurface),
    );
    if (reordered?.rendererId !== "data_visualization") {
      throw new Error("Expected the reordered chart to retain the typed renderer.");
    }
    const initialIds = selected.node.props.spec.kind === "grouped_bar"
      ? selected.node.props.spec.data.categories.map((category) => category.id).sort()
      : [];
    const reorderedIds = reordered.node.props.spec.kind === "grouped_bar"
      ? reordered.node.props.spec.data.categories.map((category) => category.id).sort()
      : [];
    expect(reorderedIds).toEqual(initialIds);
    expect(reorderedIds).toEqual(["category:plan:a", "category:plan:b"]);

    const initialLabels = Object.fromEntries(
      selected.node.props.spec.kind === "grouped_bar"
        ? selected.node.props.spec.data.categories.map((category) => [category.id, category.label])
        : [],
    );
    const reorderedLabels = Object.fromEntries(
      reordered.node.props.spec.kind === "grouped_bar"
        ? reordered.node.props.spec.data.categories.map((category) => [category.id, category.label])
        : [],
    );
    expect(initialLabels["category:plan:a"]).toBe("Plan A");
    expect(reorderedLabels["category:plan:a"]).toBe("Plan A (renamed)");

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    expect(html).toContain('data-compiler-representation="common_scale_chart"');
    expect(html).toContain('data-workspace-representation-renderer="data_visualization"');
    expect(html).toContain('data-visualization-kind="grouped_bar"');
    expect(html).toContain("Magnitudes aligned on a common baseline");
    expect(html).toContain("Plan &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("foreignObject");
  });

  it("routes an ordered temporal chart through the typed line renderer", () => {
    const surface = makeChartSurface({
      title: "Weekly balance",
      series: [
        { id: "weekday:mon", label: "Mon", value: -4 },
        { id: "weekday:tue", label: "Tue", value: 2 },
        { id: "weekday:wed", label: "Wed", value: 7 },
        { id: "weekday:thu", label: "Thu", value: 5 },
        { id: "weekday:fri", label: "Fri", value: 11 },
      ],
    });
    const plan = compileChartPlan(surface);
    const selected = selectWorkspaceRepresentation(surface, plan);

    expect(plan.representation.kind).toBe("time_series");
    expect(selected?.rendererId).toBe("data_visualization");
    if (selected?.rendererId !== "data_visualization") {
      throw new Error("Expected the typed visualization renderer.");
    }
    expect(selected.representationKind).toBe("time_series");
    expect(selected.node.props.spec).toMatchObject({
      kind: "line_area",
      title: "Weekly balance",
      data: {
        series: [{
          id: "value-series",
          values: [
            { id: "point:weekday:mon", label: "Mon", value: -4 },
            { id: "point:weekday:tue", label: "Tue", value: 2 },
            { id: "point:weekday:wed", label: "Wed", value: 7 },
            { id: "point:weekday:thu", label: "Thu", value: 5 },
            { id: "point:weekday:fri", label: "Fri", value: 11 },
          ],
        }],
      },
    });
    expect(isVisualizationSpec(selected.node.props.spec)).toBe(true);

    const updatedSurface = makeChartSurface({
      title: "Weekly balance",
      series: [
        { id: "weekday:mon", label: "Monday", value: -8 },
        { id: "weekday:tue", label: "Tuesday", value: 4 },
        { id: "weekday:wed", label: "Wednesday", value: 9 },
        { id: "weekday:thu", label: "Thursday", value: 6 },
        { id: "weekday:fri", label: "Friday", value: 13 },
      ],
    });
    const updated = selectWorkspaceRepresentation(
      updatedSurface,
      compileChartPlan(updatedSurface),
    );
    if (updated?.rendererId !== "data_visualization") {
      throw new Error("Expected the updated temporal chart to retain the typed renderer.");
    }
    const initialPointIds = selected.node.props.spec.kind === "line_area"
      ? selected.node.props.spec.data.series[0]?.values.map((point) => point.id)
      : [];
    const updatedPointIds = updated.node.props.spec.kind === "line_area"
      ? updated.node.props.spec.data.series[0]?.values.map((point) => point.id)
      : [];
    expect(updatedPointIds).toEqual(initialPointIds);

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    expect(html).toContain('data-compiler-representation="time_series"');
    expect(html).toContain('data-workspace-representation-renderer="data_visualization"');
    expect(html).toContain('data-visualization-kind="line_area"');
    expect(html).toContain("Values shown in temporal order");
    expect(html).not.toContain("foreignObject");
  });

  it("does not infer time from unordered, repeated, or mixed chart labels", () => {
    const cases = [
      [
        { id: "weekday:tue", label: "Tue", value: 2 },
        { id: "weekday:mon", label: "Mon", value: 1 },
      ],
      [
        { id: "period:one", label: "Mon", value: 1 },
        { id: "period:two", label: "Mon", value: 2 },
      ],
      [
        { id: "period:one", label: "Mon", value: 1 },
        { id: "plan:b", label: "Plan B", value: 2 },
      ],
    ];

    for (const series of cases) {
      const surface = makeChartSurface({ title: "Ambiguous labels", series });
      const plan = compileChartPlan(surface);
      expect(plan.representation.kind).toBe("common_scale_chart");
      expect(selectWorkspaceRepresentation(surface, plan)?.representationKind).toBe(
        "common_scale_chart",
      );
    }
  });

  it("keeps an explicit magnitude request authoritative for temporal labels", () => {
    const surface = makeChartSurface({
      title: "Weekday totals",
      series: [
        { id: "weekday:mon", label: "Mon", value: 12 },
        { id: "weekday:tue", label: "Tue", value: 18 },
        { id: "weekday:wed", label: "Wed", value: 15 },
      ],
    });
    const plan = compileChartPlan(surface, "compare_magnitudes");
    const selected = selectWorkspaceRepresentation(surface, plan);

    expect(plan.representation.kind).toBe("common_scale_chart");
    expect(selected?.representationKind).toBe("common_scale_chart");
    if (selected?.rendererId !== "data_visualization") {
      throw new Error("Expected the explicit magnitude chart to use the typed renderer.");
    }
    expect(selected.node.props.spec.kind).toBe("grouped_bar");
  });

  it("keeps comparison matrix selection inside the same registry", () => {
    const surface = makeChartSurface();
    const plan = compileChartPlan(surface);
    const comparisonPlan: CompiledSurfacePlanV1 = {
      ...plan,
      representation: {
        kind: "comparison_matrix",
        reason: "Keep criteria aligned.",
      },
      comparison: {
        criteria: [{
          id: "criterion:cost",
          label: "Cost",
          valueType: "number",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: null,
        }],
        alternatives: [{
          id: "plan-a",
          label: "Plan A",
          values: { "criterion:cost": 142_000 },
        }],
        evaluations: [{
          objectId: "plan-a",
          score: 1,
          feasible: true,
          violatedCriterionIds: [],
        }],
        recommendation: {
          objectId: "plan-a",
          label: "Plan A",
          score: 1,
          feasible: true,
          summary: "Plan A is the leading option.",
          violatedCriterionIds: [],
        },
      },
    };

    expect(selectWorkspaceRepresentation(surface, comparisonPlan)).toMatchObject({
      representationKind: "comparison_matrix",
      rendererId: "compiled_comparison_matrix",
      plan: comparisonPlan,
    });
  });

  it("falls back to the existing chart surface for invalid, non-focal, or unsupported bindings", () => {
    const invalidSurface = makeChartSurface({
      title: "Invalid chart data",
      series: [{ id: "plan:a", label: "Plan A", value: -1 }],
    });
    const validSurface = makeChartSurface();
    const plan = compileChartPlan(validSurface);
    const invalidPlan = { ...plan, focalObjectId: invalidSurface.id };
    const nonFocalPlan = { ...plan, focalObjectId: "surface:other" };
    const unsupportedPlan: CompiledSurfacePlanV1 = {
      ...plan,
      representation: { kind: "time_series", reason: "Show change over time." },
    };

    expect(selectWorkspaceRepresentation(invalidSurface, invalidPlan)).toBeNull();
    expect(selectWorkspaceRepresentation(validSurface, nonFocalPlan)).toBeNull();
    expect(selectWorkspaceRepresentation(validSurface, unsupportedPlan)).toBeNull();
    expect(resolveWorkspaceRepresentation(validSurface, nonFocalPlan)).toBeNull();

    const nonFocalHtml = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(
      validSurface,
      nonFocalPlan,
    ));
    expect(nonFocalHtml).not.toContain('aria-label="Representation fallback"');
    expect(nonFocalHtml).not.toContain("does not provide the validated data required");

    expect(resolveWorkspaceRepresentation(validSurface, unsupportedPlan)).toMatchObject({
      requestedKind: "time_series",
      renderedKind: "surface_kind:chart",
      rendererId: null,
      fallbackReason: "producer_contract_unavailable",
      selection: null,
    });

    const missingRendererPlan: CompiledSurfacePlanV1 = {
      ...plan,
      representation: { kind: "small_multiples", reason: "Compare several series." },
    };
    expect(resolveWorkspaceRepresentation(validSurface, missingRendererPlan)).toMatchObject({
      requestedKind: "small_multiples",
      renderedKind: "surface_kind:chart",
      rendererId: null,
      fallbackReason: "renderer_unavailable",
      selection: null,
    });

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(validSurface, unsupportedPlan));
    expect(html).toContain("Launch budget");
    expect(html).toContain("Plan A");
    expect(html).not.toContain("data-workspace-representation-renderer");
    expect(html).toContain('data-compiler-representation-requested="time_series"');
    expect(html).toContain('data-workspace-representation-rendered="surface_kind:chart"');
    expect(html).toContain('data-workspace-representation-fallback="producer_contract_unavailable"');
    expect(html).toContain('aria-label="Representation fallback"');
    expect(html).toContain("does not provide the validated data required");
  });

  it("explains an interim voice projection without claiming validated final data", () => {
    const surface: SurfaceInstance = {
      id: "voice-draft-workspace-skeleton",
      kind: "document",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 0,
      updatedAt: 1,
      props: {
        title: "Compare launch plans",
        adapter: "voice_workspace_projection_v1",
        status: "loading",
        command: "Live voice interpretation",
        summary: "Understood: Compare launch plans",
        body: "compare plans",
      },
    };
    const plan: CompiledSurfacePlanV1 = {
      ...compileChartPlan(),
      focalObjectId: surface.id,
      representation: {
        kind: "document_editor",
        reason: "Keep the partial voice interpretation visible.",
      },
    };

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    expect(html).toContain('data-workspace-representation-fallback="producer_contract_unavailable"');
    expect(html).toContain("Voice interpretation is still forming.");
    expect(html).toContain("until the final representation is ready");
    expect(html).not.toContain("does not provide the validated data required");
  });

  it("keeps typed local-result recovery UI free of compiler fallback jargon", () => {
    const surface: SurfaceInstance = {
      id: "foundation-notes_list",
      kind: "notes_list",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 1,
      updatedAt: 2,
      props: {
        title: "Notes needs attention",
        status: "adapter_error",
        command: "show recent notes",
        adapter: "load_notes",
        summary: "Notes can be read in this build only while the Notes app is already open.",
        suggestedNextAction: "Open Notes, return to Adaptive Surface, and try again.",
        error: "provider=NotesProviderChain exactError=fallback_requires_notes_running",
      },
    };
    const plan: CompiledSurfacePlanV1 = {
      ...compileChartPlan(),
      focalObjectId: surface.id,
      representation: { kind: "claim_source_matrix", reason: "Inspect evidence." },
    };

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    expect(html).toContain("Notes needs attention");
    expect(html).toContain("Open Notes, return to Adaptive Surface, and try again.");
    expect(html).toContain("Technical details");
    expect(html).not.toContain("Representation fallback");
    expect(html).not.toContain("validated data required");
  });

  it("fails closed when producer-owned chart ids are missing or duplicated", () => {
    const missingId = makeChartSurface({
      title: "Missing ids",
      series: [{ label: "Plan A", value: 1 }, { label: "Plan B", value: 2 }],
    });
    const duplicateId = makeChartSurface({
      title: "Duplicate ids",
      series: [
        { id: "plan:same", label: "Plan A", value: 1 },
        { id: "plan:same", label: "Plan B", value: 2 },
      ],
    });

    expect(selectWorkspaceRepresentation(missingId, compileChartPlan(missingId))).toBeNull();
    expect(selectWorkspaceRepresentation(duplicateId, compileChartPlan(duplicateId))).toBeNull();
  });
});
