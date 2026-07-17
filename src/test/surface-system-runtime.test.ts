import { describe, expect, it } from "vitest";
import { createMotionPlan } from "@/surface-system/motion";
import { validateSurfaceRecipe, type SurfaceNode, type SurfacePatch } from "@/surface-system/contracts";
import { adaptiveSurfaceSequenceFixtures, collectArtifactJourney } from "@/surface-system/fixtures";
import {
  createInitialPresentationState,
  readPresentationScroll,
  reconcileSurfacePatch,
  recordPresentationScroll,
  shouldFreezeStructuralAdaptation,
} from "@/surface-system/reconciliation";

function testNode(id: string): SurfaceNode {
  return {
    id,
    kind: "evidence",
    semanticRole: "supporting evidence",
    artifactIds: [id],
    zoneHint: "context",
    priority: 10,
    disclosureLevel: 2,
    persistence: "session",
    placement: {
      minWidth: 200,
      minHeight: 120,
      canCollapse: true,
      canRelocate: true,
    },
    accessibility: {
      label: id,
      live: "off",
    },
  };
}

describe("surface system runtime", () => {
  it("validates deterministic recipes and rejects duplicate nodes", () => {
    for (const fixture of adaptiveSurfaceSequenceFixtures) {
      expect(validateSurfaceRecipe(fixture)).toEqual({ valid: true, errors: [] });
    }

    const invalid = {
      ...adaptiveSurfaceSequenceFixtures[0]!,
      nodes: [testNode("duplicate"), testNode("duplicate")],
    };
    expect(validateSurfaceRecipe(invalid).valid).toBe(false);
  });

  it("preserves source object identity across the representative sequence", () => {
    const journey = collectArtifactJourney("source:mail-thread");
    expect(journey.map((step) => step.archetype)).toEqual([
      "explorer",
      "matrix",
      "brief",
      "editor",
      "review",
    ]);
    expect(journey.every((step) => step.nodeIds.length > 0)).toBe(true);
  });

  it("defers relocation while protected interaction is active", () => {
    const recipe = {
      ...adaptiveSurfaceSequenceFixtures[0]!,
      revision: 7,
      nodes: [testNode("source:mail-thread")],
    };
    const patch: SurfacePatch = {
      sessionId: recipe.sessionId,
      baseRevision: 7,
      revision: 8,
      reason: "background result arrived",
      operations: [{ type: "moveNode", nodeId: "source:mail-thread", zoneHint: "inspector" }],
    };
    const presentation = createInitialPresentationState({
      focusedNodeId: "source:mail-thread",
      interactionState: "typing",
    });
    const result = reconcileSurfacePatch(recipe, patch, presentation);

    expect(shouldFreezeStructuralAdaptation(presentation)).toBe(true);
    expect(result.applied).toHaveLength(0);
    expect(result.deferred).toHaveLength(1);
    expect(result.recipe.nodes[0]?.zoneHint).toBe("context");
  });

  it("protects focused, selected, pinned, and manually sized nodes from structural removal", () => {
    const nodeIds = ["focused", "selected", "pinned", "manually-sized"];
    const recipe = {
      ...adaptiveSurfaceSequenceFixtures[0]!,
      revision: 11,
      nodes: nodeIds.map(testNode),
    };
    const patch: SurfacePatch = {
      sessionId: recipe.sessionId,
      baseRevision: 11,
      revision: 12,
      reason: "new structure proposed",
      operations: [
        { type: "moveNode", nodeId: "focused", zoneHint: "inspector" },
        { type: "collapseNode", nodeId: "selected", reason: "compress support" },
        { type: "removeNode", nodeId: "pinned", reason: "left scope" },
        { type: "collapseNode", nodeId: "manually-sized", reason: "compress support" },
      ],
    };
    const presentation = createInitialPresentationState({
      focusedNodeId: "focused",
      selectedNodeIds: ["selected"],
      pinnedNodeIds: ["pinned"],
      manuallySizedNodeIds: ["manually-sized"],
    });
    const result = reconcileSurfacePatch(recipe, patch, presentation);

    expect(result.applied).toEqual([]);
    expect(result.deferred).toEqual(patch.operations);
    expect(result.recipe.nodes).toEqual(recipe.nodes);
  });

  it("keeps presentation scroll local and keyed to stable semantic identity", () => {
    const initial = createInitialPresentationState();
    const stageKey = "workspace:one:surface:plan-a:stage";
    const contextKey = "workspace:one:scope:goal-a:rail:context";
    const inspectorKey = "workspace:one:scope:goal-a:rail:inspector";
    const withStage = recordPresentationScroll(initial, stageKey, { top: 184, left: 28 });
    const withContext = recordPresentationScroll(withStage, contextKey, { top: 72, left: 0 });
    const recorded = recordPresentationScroll(withContext, inspectorKey, { top: 216, left: 0 });

    expect(readPresentationScroll(initial, stageKey)).toEqual({ top: 0, left: 0 });
    expect(readPresentationScroll(recorded, stageKey)).toEqual({ top: 184, left: 28 });
    expect(readPresentationScroll(recorded, contextKey)).toEqual({ top: 72, left: 0 });
    expect(readPresentationScroll(recorded, inspectorKey)).toEqual({ top: 216, left: 0 });
    expect(recordPresentationScroll(recorded, "", { top: 300, left: 0 })).toBe(recorded);
    expect(recordPresentationScroll(recorded, contextKey, { top: -1, left: 0 })).toBe(recorded);
    expect(recordPresentationScroll(recorded, inspectorKey, { top: Number.NaN, left: 0 })).toBe(recorded);
  });

  it("uses opacity and emphasis instead of travel for reduced motion plans", () => {
    const plan = createMotionPlan("stage-morph", { reducedMotion: true, distancePx: 900 });
    expect(plan.reduced).toBe(true);
    expect(plan.properties).not.toContain("transform");
    expect(plan.durationMs).toBeLessThanOrEqual(120);
  });
});
