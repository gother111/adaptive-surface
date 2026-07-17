import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  WorkspaceCognitiveContinuity,
  WorkspaceCognitiveInspector,
} from "@/components/workspace/WorkspaceCognitiveInspector";
import {
  resolveWorkspaceDisclosureRuntime,
  resolveWorkspaceSupportGroupDisclosure,
} from "@/components/workspace/workspace-disclosure-runtime";
import {
  resolveCompiledSurfaceZone,
  shouldOpenCompiledRailByDefault,
} from "@/components/workspace/WorkspaceGrid";
import type {
  CompiledSurfacePlanV1,
  ComplexityAdaptation,
  DisclosureTier,
  SurfaceDeltaItemV1,
  SourceBindingV1,
  SupportGroupV1,
} from "@/surface-compiler";
import type { SurfaceInstance } from "@/workspace/types";

describe("workspace disclosure runtime", () => {
  it("promotes blocked and error sources to essential and stale sources to supporting", () => {
    const plan = createPlan({
      sources: [
        createSource("blocked", "Finance workbook", "inspection", "Finance access was denied."),
        createSource("error", "Mail thread", "ambient", "Mail indexing failed."),
        createSource("stale", "Launch calendar", "inspection", "Calendar was last synchronized yesterday."),
      ],
    });
    const model = resolveWorkspaceDisclosureRuntime(plan);

    expect(model.blockingSources.map((source) => source.id)).toEqual([
      "source:blocked",
      "source:error",
    ]);
    expect(model.contextSources.map((source) => [source.id, source.effectiveDisclosure])).toEqual([
      ["source:blocked", "essential"],
      ["source:error", "essential"],
      ["source:stale", "supporting"],
    ]);
    expect(model.ambientSources).toEqual([]);

    const continuityHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveContinuity,
      { model },
    ));
    const contextHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model, region: "context" },
    ));
    const inspectorHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model, region: "inspector" },
    ));

    expect(continuityHtml).toContain("2 sources need attention");
    expect(continuityHtml).toContain("1 stale source");
    expect(contextHtml).toContain('data-source-status="blocked"');
    expect(contextHtml).toContain('data-source-status="error"');
    expect(contextHtml).toContain('data-source-status="stale"');
    expect(contextHtml).not.toContain("Finance access was denied.");
    expect(inspectorHtml).toContain("Finance access was denied.");
    expect(inspectorHtml).toContain("Mail indexing failed.");
    expect(inspectorHtml).toContain("Calendar was last synchronized yesterday.");
  });

  it("keeps ambient state quiet and moves its typed provenance only when requested", () => {
    const ambientSource = createSource(
      "available",
      "Background sync",
      "ambient",
      "Local provider heartbeat is current.",
    );
    const quietModel = resolveWorkspaceDisclosureRuntime(createPlan({ sources: [ambientSource] }));

    expect(quietModel.contextSources).toEqual([]);
    expect(quietModel.inspectionSources).toEqual([]);
    const quietContinuity = renderToStaticMarkup(createElement(
      WorkspaceCognitiveContinuity,
      { model: quietModel },
    ));
    expect(quietContinuity).toContain('data-source-attention="ambient"');
    expect(quietContinuity).toContain("Background: 1 source");
    expect(quietContinuity).not.toContain("Local provider heartbeat is current.");

    const inspectionModel = resolveWorkspaceDisclosureRuntime(createPlan({
      sources: [ambientSource],
      adaptations: ["move_provenance_to_inspection"],
    }));
    const inspectorHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model: inspectionModel, region: "inspector" },
    ));
    expect(inspectorHtml).toContain("Local provider heartbeat is current.");
  });

  it("keeps source identity adjacent while reserving provenance detail for Inspection", () => {
    const supportingSource = createSource(
      "available",
      "Approved budget workbook",
      "supporting",
      "Finance approved the revised budget in workbook version 12.",
    );
    const model = resolveWorkspaceDisclosureRuntime(createPlan({
      sources: [supportingSource],
    }));

    expect(model.contextSources.map((source) => source.id)).toEqual([
      "source:available",
    ]);
    expect(model.inspectionSources.map((source) => source.id)).toEqual([
      "source:available",
    ]);

    const contextHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model, region: "context" },
    ));
    const inspectorHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model, region: "inspector" },
    ));

    expect(contextHtml).toContain("Approved budget workbook");
    expect(contextHtml).toContain('data-source-status="available"');
    expect(contextHtml).not.toContain("Finance approved the revised budget in workbook version 12.");
    expect(inspectorHtml).toContain("Approved budget workbook");
    expect(inspectorHtml).toContain("Finance approved the revised budget in workbook version 12.");
  });

  it("stages lower-priority support and externalizes ambiguous routing without inventing choices", () => {
    const leading = createGroup("leading", "Recommendation", "supporting", 10, ["surface:leading"]);
    const staged = createGroup("staged", "Risks", "supporting", 2, ["surface:staged"]);
    const plan = createPlan({
      groups: [staged, leading],
      adaptations: [
        "stage_workflow",
        "cluster_related_objects",
        "focus_one_relationship",
        "ask_branch_choice",
      ],
    });

    expect(resolveWorkspaceSupportGroupDisclosure(plan, leading)).toBe("supporting");
    expect(resolveWorkspaceSupportGroupDisclosure(plan, staged)).toBe("inspection");
    expect(resolveCompiledSurfaceZone(createSurface("surface:leading"), plan)).toBe("leftRail");
    expect(resolveCompiledSurfaceZone(createSurface("surface:staged"), plan)).toBe("rightRail");
    expect(shouldOpenCompiledRailByDefault(plan, "inspector")).toBe(false);
    const model = resolveWorkspaceDisclosureRuntime(plan);
    expect(model.stagedGroups.map((group) => group.id)).toEqual([
      "support:staged",
    ]);
    expect(model.adaptations.askBranchChoice).toBe(true);
    expect(model.hasContinuityContent).toBe(true);
    const continuityHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveContinuity,
      { model },
    ));
    expect(continuityHtml).toContain('data-adaptation-attention="branch-choice"');
    expect(continuityHtml).toContain("Interpretation uncertain");
    expect(continuityHtml).toContain("layout preserved");

    const unsupportedOnly = createPlan({
      groups: [staged, leading],
      adaptations: [
        "cluster_related_objects",
        "focus_one_relationship",
        "ask_branch_choice",
      ],
    });
    expect(resolveWorkspaceSupportGroupDisclosure(unsupportedOnly, staged)).toBe("supporting");
    expect(resolveWorkspaceDisclosureRuntime(unsupportedOnly).stagedGroups).toEqual([]);
  });

  it("externalizes one unambiguous relationship and keeps the declared set in Inspection", () => {
    const focusedPlan = createRelationshipPlan("relation:0");
    const focusedModel = resolveWorkspaceDisclosureRuntime(focusedPlan);

    expect(focusedModel.adaptations.focusOneRelationship).toBe(true);
    expect(focusedModel.focusedRelation).toMatchObject({
      id: "relation:0",
      sourceLabel: "Object 0",
      targetLabel: "Object 1",
      focused: true,
    });
    expect(focusedModel.relationshipFocusUnresolved).toBe(false);
    expect(focusedModel.inspectionRelations).toHaveLength(10);

    const contextHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model: focusedModel, region: "context" },
    ));
    const inspectorHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model: focusedModel, region: "inspector" },
    ));
    expect(contextHtml).toContain("Current relationship");
    expect(contextHtml).toContain('data-focused-relation-id="relation:0"');
    expect(contextHtml).toContain("Object 0");
    expect(contextHtml).toContain("Depends on");
    expect(contextHtml).toContain("Object 1");
    expect(inspectorHtml).toContain('data-relationship-inventory="true"');
    expect(inspectorHtml.match(/data-relation-id=/g)).toHaveLength(10);
    expect(inspectorHtml).toContain("Missing pairs are not treated as confirmed absence");

    const unresolvedModel = resolveWorkspaceDisclosureRuntime(createRelationshipPlan(null));
    expect(unresolvedModel.focusedRelation).toBeNull();
    expect(unresolvedModel.relationshipFocusUnresolved).toBe(true);
    const continuityHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveContinuity,
      { model: unresolvedModel },
    ));
    const unresolvedContextHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model: unresolvedModel, region: "context" },
    ));
    expect(continuityHtml).toContain("Relationship focus unresolved");
    expect(unresolvedContextHtml).toContain("Nothing was chosen automatically");
    expect(unresolvedContextHtml).toContain("10 declared relationships");
  });

  it("preserves completed work only from exact goal-bound typed evidence", () => {
    const plan = createPlan({ adaptations: ["preserve_completed_summary"] });
    const evidence = {
      objectiveId: "objective:launch",
      actions: [
        { id: "action:older", label: "Collected evidence", completedAt: 100 },
        { id: "action:newer", label: "Checked budget", completedAt: 300 },
        { id: "action:middle", label: "Compared plans", completedAt: 200 },
        { id: "action:oldest", label: "Framed goal", completedAt: 50 },
        { id: "action:invalid", label: "", completedAt: 400 },
      ],
    };
    const model = resolveWorkspaceDisclosureRuntime(plan, evidence);

    expect(model.completedActions.map((action) => action.id)).toEqual([
      "action:newer",
      "action:middle",
      "action:older",
    ]);
    const continuityHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveContinuity,
      { model },
    ));
    const inspectorHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model, region: "inspector" },
    ));
    expect(continuityHtml).toContain("Last completed: Checked budget");
    expect(inspectorHtml).toContain("Completed work");
    expect(inspectorHtml).not.toContain("Framed goal");

    expect(resolveWorkspaceDisclosureRuntime(plan, {
      ...evidence,
      objectiveId: "objective:other",
    }).completedActions).toEqual([]);
    expect(resolveWorkspaceDisclosureRuntime(
      createPlan(),
      evidence,
    ).completedActions).toEqual([]);
  });

  it("keeps exact semantic changes inspectable without exposing raw delta values", () => {
    const rawPreviousValue = "PRIVATE RAW PREVIOUS VALUE";
    const rawCurrentValue = "PRIVATE RAW CURRENT VALUE";
    const plan = createPlan({
      deltaSummary: "Three semantic changes.",
      deltaItems: [
        createDelta("low", "changed", "surface:primary", "The supporting detail changed.", "low", rawPreviousValue, rawCurrentValue),
        createDelta("recommendation", "recommendation_changed", "recommendation", "Updated evidence changed the leading option.", "high", "plan:a", "plan:b"),
        {
          ...createDelta("source", "removed", "source:private-finance-key", "A source binding left the surface.", "medium", "Finance", null),
          objectLabel: "Finance workbook",
        },
      ],
    });
    plan.stableAnchors = [{
      id: "anchor:surface:primary",
      objectId: "surface:primary",
      label: "Launch comparison",
      zone: "stage",
      sourceBindingIds: [],
      preserve: ["identity", "selection", "relative_position", "source_binding"],
    }];
    const model = resolveWorkspaceDisclosureRuntime(plan);
    expect(model.deltaItems.map((item) => item.id)).toEqual([
      "delta:recommendation",
      "delta:source",
      "delta:low",
    ]);
    expect(model.deltaItems.map((item) => item.objectLabel)).toEqual([
      "Recommendation",
      "Finance workbook",
      "Launch comparison",
    ]);
    expect(model.hasInspectorContent).toBe(true);
    expect(shouldOpenCompiledRailByDefault(plan, "inspector")).toBe(false);

    const html = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model, region: "inspector" },
    ));
    expect(html).toContain('data-workspace-change-summary="true"');
    expect(html).toContain("What changed");
    expect(html).toContain("Updated evidence changed the leading option.");
    expect(html).toContain("A source binding left the surface.");
    expect(html).toContain("The supporting detail changed.");
    expect(html).not.toContain(rawPreviousValue);
    expect(html).not.toContain(rawCurrentValue);
    expect(html).not.toContain("source:private-finance-key");
    expect(html).not.toContain("comparison.recommendation.objectId");
    expect(html).not.toContain('aria-live="polite"');
    expect(html).not.toContain('role="status"');
  });

  it("stages bounded Inspector changes behind native disclosure and keeps unchanged plans quiet", () => {
    const items = Array.from({ length: 35 }, (_, index) => createDelta(
      `item:${index}`,
      "changed",
      `object:${index}`,
      `Change ${index + 1} was validated.`,
      "medium",
      index,
      index + 1,
    ));
    const model = resolveWorkspaceDisclosureRuntime(createPlan({
      deltaSummary: "Thirty-five semantic changes.",
      deltaItems: items,
    }));
    expect(model.deltaItems).toHaveLength(8);
    expect(model.overflowDeltaItems).toHaveLength(24);
    expect(model.totalDeltaCount).toBe(35);
    expect(model.omittedDeltaCount).toBe(3);

    const html = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model, region: "inspector" },
    ));
    expect(html).toContain('data-change-count="35"');
    expect(html).toContain('data-change-omitted-count="3"');
    expect(html).toContain("24 more changes");
    expect(html).toContain("3 additional changes are not shown in this summary.");
    expect(html).toContain("<details");
    expect(html).toContain('<ol start="9"');

    const unchanged = resolveWorkspaceDisclosureRuntime(createPlan());
    expect(unchanged.deltaSummary).toBeNull();
    expect(unchanged.deltaItems).toEqual([]);
    expect(unchanged.overflowDeltaItems).toEqual([]);
    expect(unchanged.totalDeltaCount).toBe(0);
    expect(unchanged.omittedDeltaCount).toBe(0);
  });

  it("does not invent context when the compiler provides no typed evidence", () => {
    const model = resolveWorkspaceDisclosureRuntime(createPlan());

    expect(model.contextSources).toEqual([]);
    expect(model.inspectionSources).toEqual([]);
    expect(model.ambientSources).toEqual([]);
    expect(model.stagedGroups).toEqual([]);
    expect(model.completedActions).toEqual([]);
    expect(model.hasContextContent).toBe(false);
    expect(model.hasInspectorContent).toBe(false);
    expect(model.hasContinuityContent).toBe(false);
  });
});

function createPlan({
  sources = [],
  groups = [],
  adaptations = [],
  deltaItems = [],
  deltaSummary = deltaItems.length === 0 ? "Initial surface compiled." : `${deltaItems.length} semantic changes.`,
}: {
  sources?: SourceBindingV1[];
  groups?: SupportGroupV1[];
  adaptations?: ComplexityAdaptation[];
  deltaItems?: SurfaceDeltaItemV1[];
  deltaSummary?: string;
} = {}) {
  return {
    goal: { id: "objective:launch", label: "Choose a launch plan" },
    focalObjectId: "surface:primary",
    stableAnchors: [],
    actions: [],
    relations: [],
    comparison: null,
    sourceBindings: sources,
    supportGroups: groups,
    complexity: { adaptations },
    delta: {
      version: 1,
      changed: deltaItems.length > 0,
      summary: deltaSummary,
      items: deltaItems,
      changedObjectIds: [...new Set(deltaItems.map((item) => item.objectId))].sort(),
      recommendationChanged: deltaItems.some((item) => item.kind === "recommendation_changed"),
    },
  } as unknown as CompiledSurfacePlanV1;
}

function createDelta(
  suffix: string,
  kind: SurfaceDeltaItemV1["kind"],
  objectId: string,
  reason: string,
  significance: SurfaceDeltaItemV1["significance"],
  previousValue: SurfaceDeltaItemV1["previousValue"],
  currentValue: SurfaceDeltaItemV1["currentValue"],
): SurfaceDeltaItemV1 {
  return {
    id: `delta:${suffix}`,
    kind,
    objectId,
    field: kind === "recommendation_changed"
      ? "comparison.recommendation.objectId"
      : "entities.values.detail",
    previousValue,
    currentValue,
    significance,
    reason,
  };
}

function createRelationshipPlan(focusedRelationId: string | null) {
  const stableAnchors: CompiledSurfacePlanV1["stableAnchors"] = Array.from({ length: 11 }, (_, index) => ({
    id: `anchor:object:${index}`,
    objectId: `object:${index}`,
    label: `Object ${index}`,
    zone: "stage" as const,
    sourceBindingIds: [],
    preserve: ["identity", "selection", "relative_position", "source_binding"],
  }));
  const relations = Array.from({ length: 10 }, (_, index) => ({
    id: `relation:${index}`,
    sourceId: `object:${index}`,
    targetId: `object:${index + 1}`,
    kind: "depends_on",
    label: "Depends on",
    hidden: index === 4,
  }));
  return {
    ...createPlan({ adaptations: ["focus_one_relationship"] }),
    stableAnchors,
    relations,
    focusedRelation: focusedRelationId === null
      ? null
      : relations.find((relation) => relation.id === focusedRelationId) ?? null,
  } as CompiledSurfacePlanV1;
}

function createSource(
  status: SourceBindingV1["status"],
  label: string,
  disclosure: DisclosureTier,
  provenanceSummary: string,
): SourceBindingV1 {
  return {
    id: `source:${status}`,
    kind: "manual",
    label,
    objectIds: ["surface:primary"],
    status,
    provenanceSummary,
    disclosure,
    updatedAt: null,
  };
}

function createGroup(
  id: string,
  label: string,
  disclosure: DisclosureTier,
  priority: number,
  itemIds: string[],
): SupportGroupV1 {
  return {
    id: `support:${id}`,
    label,
    disclosure,
    priority,
    itemIds,
    zone: disclosure === "inspection" ? "inspector" : "context",
    collapsedByDefault: disclosure === "inspection" || disclosure === "ambient",
  };
}

function createSurface(id: string): SurfaceInstance {
  return {
    id,
    kind: "document",
    role: "supporting",
    zone: "leftRail",
    status: "active",
    createdAt: 1,
    updatedAt: 1,
    props: {},
  };
}
