import { describe, expect, it } from "vitest";
import { getActionDockPresentation } from "@/components/workspace/WorkspaceGrid";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import {
  REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS,
  SURFACE_COMPILER_VERSION,
  TRANSITION_TIMELINE_MAX_DURATION_MS,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
  advanceSurfaceCompilerRevision,
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  computeSurfaceComplexityIndex,
  createWorkspaceCompilerFingerprint,
  deriveObjectiveFamiliarity,
  deriveCognitiveGrammar,
  selectDensity,
  selectRepresentation,
  validateCompiledSurfacePlan,
  readWorkspaceSurfaceSemanticMetadata,
  type CompilerSupportCandidateV1,
  type SurfaceCompilerInputV1,
  type WorkspaceCompilerAdapterOptionsV1,
} from "@/surface-compiler";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

function makeInput(overrides: Partial<SurfaceCompilerInputV1> = {}): SurfaceCompilerInputV1 {
  return {
    version: SURFACE_COMPILER_VERSION,
    requestId: "request-1",
    sessionId: "session-1",
    revision: 1,
    goal: { id: "goal-1", label: "Complete the current task" },
    workflow: { objectType: "decision", lifecycleOperation: "frame" },
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: "explanation",
    entities: [],
    relations: [],
    comparison: null,
    focalObjectId: null,
    selectedObjectIds: [],
    supportCandidates: [],
    supportGrouping: "compiler_default",
    actionCandidates: [],
    sourceBindings: [],
    risk: {
      level: "low",
      reversibility: "reversible",
      affectsOtherPeople: false,
      affectsMoney: false,
      affectsAccess: false,
      affectsPublishing: false,
      affectsDeletion: false,
    },
    familiarity: "occasional",
    interruption: "new",
    densityPreference: null,
    reducedMotion: false,
    complexitySignals: {
      simultaneousComparisonCount: null,
      crossPanelTravel: 0,
      hiddenDependencyCount: null,
      ambiguity: 0,
      layoutChangeMagnitude: 0,
    },
    previousPlan: null,
    ...overrides,
  };
}

function makeAdapterOptions(
  overrides: Partial<WorkspaceCompilerAdapterOptionsV1> = {},
): WorkspaceCompilerAdapterOptionsV1 {
  return {
    requestId: "request-adapter",
    revision: 1,
    previousPlan: null,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: null,
    reducedMotion: false,
    ...overrides,
  };
}

function familiarityObjective(
  id: string,
  kind: ObjectiveFrame["kind"],
  options: {
    status?: ObjectiveFrame["status"];
    createdAt?: number;
    updatedAt?: number;
  } = {},
) {
  return {
    id,
    kind,
    status: options.status ?? "completed",
    createdAt: options.createdAt ?? 1,
    updatedAt: options.updatedAt ?? 2,
  } satisfies Pick<ObjectiveFrame, "id" | "kind" | "status" | "createdAt" | "updatedAt">;
}

function makeWorkspaceSession(
  kind: SurfaceInstance["kind"],
  mode: WorkspaceSession["mode"] = "idle",
  zone: SurfaceInstance["zone"] = "main",
  props: Record<string, unknown> = {},
): WorkspaceSession {
  return {
    id: `workspace-${kind}`,
    active: true,
    primarySurfaceId: `surface-${kind}`,
    surfaces: [{
      id: `surface-${kind}`,
      kind,
      role: "primary",
      zone,
      status: "active",
      createdAt: 1,
      updatedAt: 2,
      props,
    }],
    currentGoal: `Work with ${kind.replaceAll("_", " ")}`,
    mode,
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
}

function launchSemanticMetadata(hardMaximum = 180_000) {
  return {
    version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
    comparison: {
      criteria: [
        {
          id: "cost",
          label: "Cost",
          valueType: "number",
          direction: "minimize",
          weight: 0.25,
          hardMinimum: null,
          hardMaximum,
        },
        {
          id: "deadline",
          label: "Deadline",
          valueType: "date",
          direction: "minimize",
          weight: 0.25,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: "risk",
          label: "Delivery risk",
          valueType: "risk",
          direction: "minimize",
          weight: 0.5,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: "sarah",
          label: "Sarah's position",
          valueType: "text",
          direction: "informational",
          weight: 0,
          hardMinimum: null,
          hardMaximum: null,
        },
      ],
      alternatives: [
        {
          id: "plan-a",
          label: "Plan A",
          values: {
            cost: 142_000,
            deadline: "2026-09-12",
            risk: "medium",
            sarah: "Concerned",
          },
        },
        {
          id: "plan-b",
          label: "Plan B",
          values: {
            cost: 168_000,
            deadline: "2026-09-05",
            risk: "low",
            sarah: "Supports",
          },
        },
        {
          id: "plan-c",
          label: "Plan C",
          values: {
            cost: 151_000,
            deadline: "2026-09-19",
            risk: "high",
            sarah: "Neutral",
          },
        },
      ],
    },
    relations: [{
      id: "relation:plan-b-plan-a",
      sourceId: "plan-b",
      targetId: "plan-a",
      kind: "compared_with",
      label: "Compared with",
      hidden: false,
    }],
  };
}

describe("cognitive surface compiler", () => {
  it.each([
    ["orient", makeInput()],
    ["investigate", makeInput({ workflow: { objectType: "research_set", lifecycleOperation: "collect" } })],
    ["compare", makeInput({ workflow: { objectType: "decision", lifecycleOperation: "compare" } })],
    ["compose", makeInput({ workflow: { objectType: "message", lifecycleOperation: "revise" } })],
    ["sequence", makeInput({ workflow: { objectType: "plan", lifecycleOperation: "frame" } })],
    [
      "spatialize",
      makeInput({
        workflow: { objectType: "system", lifecycleOperation: "inspect" },
        representationNeed: "understand_dependencies",
      }),
    ],
    ["monitor", makeInput({ workflow: { objectType: "system", lifecycleOperation: "monitor" } })],
    ["commit", makeInput({ workflow: { objectType: "transaction", lifecycleOperation: "approve" } })],
  ] as const)("derives the %s grammar", (expected, input) => {
    expect(deriveCognitiveGrammar(input)).toBe(expected);
    expect(compileCognitiveSurface(input).cognitiveGrammar).toBe(expected);
  });

  it("treats 1-1-4-1 as a policy default instead of a card or detail cap", () => {
    const fortyCells = Array.from({ length: 40 }, (_, index) => `cell-${index + 1}`);
    const detailedPlan = compileCognitiveSurface(
      makeInput({
        goal: { id: "goal-launch", label: "Choose a launch plan" },
        supportCandidates: [
          {
            id: "support:matrix",
            label: "Comparison matrix",
            disclosure: "essential",
            itemIds: fortyCells,
            priority: 10,
          },
        ],
      }),
    );

    expect(detailedPlan.goal.label).toBe("Choose a launch plan");
    expect(detailedPlan.actions.filter((action) => action.role === "primary")).toHaveLength(1);
    expect(detailedPlan.supportGroups).toHaveLength(1);
    expect(detailedPlan.supportGroups[0].itemIds).toEqual(fortyCells);
    expect(detailedPlan.supportGroups.every((group) => group.itemIds.length > 0)).toBe(true);
    expect(detailedPlan.policy.supportGroupDefault).toEqual({
      minimum: 2,
      maximum: 4,
      hardLimit: false,
    });

    const candidates: CompilerSupportCandidateV1[] = Array.from({ length: 6 }, (_, index) => ({
      id: `support-${index + 1}`,
      label: `Semantic group ${index + 1}`,
      disclosure: index > 2 ? "inspection" : "supporting",
      itemIds: [`detail-${index + 1}`],
      priority: 10 - index,
    }));
    const clustered = compileCognitiveSurface(makeInput({ supportCandidates: candidates }));
    expect(clustered.supportGroups).toHaveLength(4);
    expect(clustered.supportGroups.flatMap((group) => group.itemIds).sort()).toEqual(
      candidates.flatMap((group) => group.itemIds).sort(),
    );

    const preserved = compileCognitiveSurface(
      makeInput({
        supportCandidates: candidates,
        supportGrouping: "preserve_semantic_groups",
      }),
    );
    const validation = validateCompiledSurfacePlan(preserved);
    expect(preserved.supportGroups).toHaveLength(6);
    expect(validation.valid).toBe(true);
    expect(validation.warnings[0]).toContain("not a hard cap");

    const noSupport = compileCognitiveSurface(makeInput({ supportCandidates: [] }));
    const noSupportValidation = validateCompiledSurfacePlan(noSupport);
    expect(noSupport.supportGroups).toEqual([]);
    expect(noSupportValidation.valid).toBe(true);
    expect(noSupportValidation.warnings[0]).toContain("were not fabricated");
  });

  it.each([
    ["retrieve_edit_exact", "aligned_table"],
    ["compare_magnitudes", "common_scale_chart"],
    ["compare_against_criteria", "comparison_matrix"],
    ["change_over_time", "time_series"],
    ["compare_multiple_series", "small_multiples"],
    ["understand_process", "sequence_flow"],
    ["understand_dependencies", "dependency_map"],
    ["dense_pairwise_relationships", "relationship_matrix"],
    ["read_conclusion", "decision_brief"],
    ["inspect_evidence", "claim_source_matrix"],
    ["approve_action", "consequence_preview"],
    ["monitor_exceptions", "exception_dashboard"],
    ["resume_work", "resume_summary"],
  ] as const)("maps %s to %s", (need, expected) => {
    const input = makeInput({ representationNeed: need });
    expect(selectRepresentation(input).kind).toBe(expected);
  });

  it("does not infer multiple time series from an unrelated entity count", () => {
    const input = makeInput({
      representationNeed: "change_over_time",
      entities: Array.from({ length: 12 }, (_, index) => ({
        id: `entity-${index + 1}`,
        label: `Entity ${index + 1}`,
        kind: "record",
        groupId: null,
        zone: "stage" as const,
        values: {},
      })),
    });

    expect(selectRepresentation(input)).toEqual({
      kind: "time_series",
      reason: "Temporal change is clearest on a shared time axis.",
    });
  });

  it("reads only the explicit versioned semantic metadata envelope", () => {
    const metadata = launchSemanticMetadata();
    const result = readWorkspaceSurfaceSemanticMetadata({
      title: "Launch comparison",
      privateBody: "This arbitrary workspace content must remain opaque.",
      comparisonLookalike: metadata.comparison,
      [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: metadata,
    });

    expect(result.status).toBe("valid");
    if (result.status !== "valid") throw new Error("Expected valid semantic metadata.");
    expect(result.metadata).toEqual({ ...metadata, sourceObjectBindings: [] });
    expect(JSON.stringify(result)).not.toContain("arbitrary workspace content");
    expect(readWorkspaceSurfaceSemanticMetadata({
      comparison: metadata.comparison,
      relations: metadata.relations,
    })).toEqual({ status: "absent", metadata: null, errors: [] });
  });

  it.each([
    ["unsupported version", () => ({ ...launchSemanticMetadata(), version: 2 })],
    ["unapproved field", () => ({ ...launchSemanticMetadata(), rawContent: "not allowlisted" })],
    ["invalid alternative id", () => {
      const metadata = launchSemanticMetadata();
      metadata.comparison.alternatives[0].id = "plan a";
      return metadata;
    }],
    ["non-primitive comparison value", () => {
      const metadata = launchSemanticMetadata();
      (metadata.comparison.alternatives[0].values as Record<string, unknown>).cost = {
        raw: 142_000,
      };
      return metadata;
    }],
    ["unknown relation endpoint", () => {
      const metadata = launchSemanticMetadata();
      metadata.relations[0].targetId = "missing-plan";
      return metadata;
    }],
    ["missing criterion value", () => {
      const metadata = launchSemanticMetadata();
      delete (metadata.comparison.alternatives[0].values as Record<string, unknown>).deadline;
      return metadata;
    }],
  ] as const)("fails closed for %s", (_label, createMetadata) => {
    const result = readWorkspaceSurfaceSemanticMetadata({
      [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: createMetadata(),
    });
    expect(result.status).toBe("invalid");
    expect(result.metadata).toBeNull();
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("does not rank an unknown hard constraint as feasible or renormalize away missing weighted evidence", () => {
    const plan = compileCognitiveSurface(makeInput({
      comparison: {
        criteria: [
          {
            id: "budget",
            label: "Budget",
            valueType: "number",
            direction: "minimize",
            weight: 1,
            hardMinimum: null,
            hardMaximum: 100,
          },
          {
            id: "quality",
            label: "Quality",
            valueType: "number",
            direction: "maximize",
            weight: 1,
            hardMinimum: null,
            hardMaximum: null,
          },
        ],
        alternatives: [
          { id: "complete", label: "Complete", values: { budget: 90, quality: 8 } },
          { id: "unknown-budget", label: "Unknown budget", values: { budget: null, quality: 10 } },
        ],
      },
      representationNeed: "compare_against_criteria",
    }));

    const unknown = plan.comparison?.alternatives.find((item) => item.id === "unknown-budget");
    expect(unknown).toBeDefined();
    expect(plan.comparison?.recommendation).toMatchObject({
      objectId: "complete",
      feasible: true,
    });
  });

  it("uses structural complexity to adapt without claiming to measure cognitive load", () => {
    const entities = Array.from({ length: 12 }, (_, index) => ({
      id: `entity-${index}`,
      label: `Entity ${index}`,
      kind: "item",
      groupId: null,
      zone: "stage" as const,
      values: {},
    }));
    const relations = Array.from({ length: 20 }, (_, index) => ({
      id: `relation-${index}`,
      sourceId: entities[index % entities.length].id,
      targetId: entities[(index + 1) % entities.length].id,
      kind: "depends_on",
      label: "depends on",
      hidden: true,
    }));
    const highInput = makeInput({
      entities,
      relations,
      risk: {
        level: "critical",
        reversibility: "irreversible",
        affectsOtherPeople: true,
        affectsMoney: true,
        affectsAccess: true,
        affectsPublishing: true,
        affectsDeletion: true,
      },
      familiarity: "novel",
      complexitySignals: {
        simultaneousComparisonCount: 20,
        crossPanelTravel: 1,
        hiddenDependencyCount: 12,
        ambiguity: 1,
        layoutChangeMagnitude: 1,
      },
    });
    const complexity = computeSurfaceComplexityIndex(highInput);
    expect(complexity.level).toBe("very_high");
    expect(complexity.interpretation).toContain("not a measurement of cognitive load");
    expect(complexity.adaptations).toEqual(
      expect.arrayContaining(["stage_workflow", "ask_branch_choice"]),
    );
    expect(complexity.adaptations).not.toContain("cluster_related_objects");
    expect(selectDensity(highInput, complexity)).toBe("focus");
    expect(selectDensity({ ...highInput, densityPreference: "dense" }, complexity)).toBe("dense");
    expect(selectDensity(makeInput({ familiarity: "familiar" }))).toBe("dense");

    const moderateNovelInput = makeInput({
      familiarity: "novel",
      complexitySignals: {
        simultaneousComparisonCount: null,
        crossPanelTravel: 1,
        hiddenDependencyCount: null,
        ambiguity: 1,
        layoutChangeMagnitude: 0,
      },
    });
    const moderateNovelComplexity = computeSurfaceComplexityIndex(moderateNovelInput);
    expect(moderateNovelComplexity.level).toBe("moderate");
    expect(selectDensity(moderateNovelInput, moderateNovelComplexity)).toBe("focus");
    expect(selectDensity({
      ...moderateNovelInput,
      densityPreference: "standard",
    }, moderateNovelComplexity)).toBe("standard");
  });

  it("retains declared relations and focuses only an unambiguous semantic selection", () => {
    const entities = Array.from({ length: 12 }, (_, index) => ({
      id: `focus-entity-${index}`,
      label: `Focus entity ${index}`,
      kind: "item",
      groupId: null,
      zone: "stage" as const,
      values: {},
    }));
    const relations = Array.from({ length: 10 }, (_, index) => ({
      id: `focus-relation-${index}`,
      sourceId: entities[index]!.id,
      targetId: entities[index + 1]!.id,
      kind: "depends_on",
      label: `depends on ${index + 1}`,
      hidden: false,
    }));
    const pairPlan = compileCognitiveSurface(makeInput({
      entities,
      relations,
      focalObjectId: entities[0]!.id,
      selectedObjectIds: [entities[0]!.id, entities[1]!.id],
    }));

    expect(pairPlan.complexity.adaptations).toContain("focus_one_relationship");
    expect(pairPlan.relations).toEqual(relations);
    expect(pairPlan.relations).not.toBe(relations);
    expect(pairPlan.focusedRelation).toEqual(relations[0]);

    const singleAmbiguousPlan = compileCognitiveSurface(makeInput({
      entities,
      relations,
      focalObjectId: entities[1]!.id,
      selectedObjectIds: [entities[1]!.id],
    }));
    expect(singleAmbiguousPlan.focusedRelation).toBeNull();

    const tooManySelectedPlan = compileCognitiveSurface(makeInput({
      entities,
      relations,
      focalObjectId: entities[0]!.id,
      selectedObjectIds: [entities[0]!.id, entities[1]!.id, entities[2]!.id],
    }));
    expect(tooManySelectedPlan.focusedRelation).toBeNull();

    expect(() => compileCognitiveSurface(makeInput({
      entities,
      relations,
      selectedObjectIds: ["unknown-object"],
    }))).toThrow("selectedObjectIds must contain unique known semantic objects");

    const invalidFocus = {
      ...pairPlan,
      focusedRelation: relations[1]!,
    };
    expect(validateCompiledSurfacePlan(invalidFocus).errors).toContain(
      "Compiled focusedRelation must match the unambiguous semantic selection.",
    );
  });

  it("emits explicit relation deltas without changing producer identity", () => {
    const entities = Array.from({ length: 12 }, (_, index) => ({
      id: `delta-entity-${index}`,
      label: `Delta entity ${index}`,
      kind: "item",
      groupId: null,
      zone: "stage" as const,
      values: {},
    }));
    const initialRelations = Array.from({ length: 10 }, (_, index) => ({
      id: `delta-relation-${index}`,
      sourceId: entities[index]!.id,
      targetId: entities[index + 1]!.id,
      kind: "depends_on",
      label: "Depends on",
      hidden: false,
    }));
    const initial = compileCognitiveSurface(makeInput({
      entities,
      relations: initialRelations,
      focalObjectId: entities[0]!.id,
      selectedObjectIds: [entities[0]!.id, entities[1]!.id],
    }));
    const revisedRelations = initialRelations.map((relation, index) => (
      index === 0 ? { ...relation, label: "Blocks" } : relation
    ));
    const revised = compileCognitiveSurface(makeInput({
      revision: 2,
      previousPlan: initial,
      entities,
      relations: revisedRelations,
      focalObjectId: entities[0]!.id,
      selectedObjectIds: [entities[0]!.id, entities[1]!.id],
    }));

    expect(revised.focusedRelation).toMatchObject({
      id: "delta-relation-0",
      label: "Blocks",
    });
    expect(revised.delta.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        objectId: "delta-relation-0",
        field: "relations.label",
        previousValue: "Depends on",
        currentValue: "Blocks",
      }),
    ]));
    expect(revised.transition.stages.at(-1)?.semanticOperation).toBe("highlight_delta");
  });

  it("derives conservative familiarity only from prior completed same-kind objectives", () => {
    const active = familiarityObjective("objective:active", "compare_options", {
      status: "active",
      createdAt: 100,
      updatedAt: 100,
    });
    const firstPrior = familiarityObjective("objective:prior-1", "compare_options", { updatedAt: 20 });
    const secondPrior = familiarityObjective("objective:prior-2", "compare_options", { updatedAt: 30 });
    const thirdPrior = familiarityObjective("objective:prior-3", "compare_options", { updatedAt: 40 });
    const incompletePrior = familiarityObjective("objective:forming", "compare_options", {
      status: "paused",
      updatedAt: 50,
    });
    const completedAfterActiveStarted = familiarityObjective("objective:late", "compare_options", {
      updatedAt: 120,
    });
    const differentKind = familiarityObjective("objective:email", "draft_email", { updatedAt: 10 });

    expect(deriveObjectiveFamiliarity(null, [firstPrior])).toBe("novel");
    expect(deriveObjectiveFamiliarity(active, [active, differentKind])).toBe("novel");
    expect(deriveObjectiveFamiliarity(active, [active, incompletePrior])).toBe("novel");
    expect(deriveObjectiveFamiliarity(active, [active, completedAfterActiveStarted])).toBe("novel");
    expect(deriveObjectiveFamiliarity(active, [active, firstPrior])).toBe("occasional");
    expect(deriveObjectiveFamiliarity(active, [active, firstPrior, secondPrior])).toBe("occasional");
    expect(deriveObjectiveFamiliarity(
      active,
      [active, firstPrior, secondPrior, thirdPrior],
    )).toBe("familiar");
    expect(deriveObjectiveFamiliarity(active, [active, firstPrior, firstPrior])).toBe("occasional");
    expect(deriveObjectiveFamiliarity(
      familiarityObjective("objective:unknown", "unknown", {
        status: "active",
        createdAt: 100,
        updatedAt: 100,
      }),
      [
        familiarityObjective("objective:unknown-prior-1", "unknown", { updatedAt: 10 }),
        familiarityObjective("objective:unknown-prior-2", "unknown", { updatedAt: 20 }),
        familiarityObjective("objective:unknown-prior-3", "unknown", { updatedAt: 30 }),
      ],
    )).toBe("novel");
  });

  it("keeps an explicit density preference authoritative over derived familiarity", () => {
    const active = familiarityObjective("objective:active", "compare_options", {
      status: "active",
      createdAt: 100,
      updatedAt: 100,
    });
    const familiarity = deriveObjectiveFamiliarity(active, [
      active,
      familiarityObjective("objective:prior-1", "compare_options", { updatedAt: 10 }),
      familiarityObjective("objective:prior-2", "compare_options", { updatedAt: 20 }),
      familiarityObjective("objective:prior-3", "compare_options", { updatedAt: 30 }),
    ]);

    expect(familiarity).toBe("familiar");
    expect(selectDensity(makeInput({ familiarity, densityPreference: "focus" }))).toBe("focus");
  });

  it("preserves object identity and explains a budget-driven recommendation change", () => {
    const comparison = {
      criteria: [
        {
          id: "cost",
          label: "Cost",
          valueType: "number" as const,
          direction: "minimize" as const,
          weight: 0.25,
          hardMinimum: null,
          hardMaximum: 180_000,
        },
        {
          id: "deadline",
          label: "Deadline",
          valueType: "date" as const,
          direction: "minimize" as const,
          weight: 0.25,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: "risk",
          label: "Delivery risk",
          valueType: "risk" as const,
          direction: "minimize" as const,
          weight: 0.5,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: "sarah",
          label: "Sarah's position",
          valueType: "text" as const,
          direction: "informational" as const,
          weight: 0,
          hardMinimum: null,
          hardMaximum: null,
        },
      ],
      alternatives: [
        { id: "plan-a", label: "Plan A", values: { cost: 142_000, deadline: "2026-09-12", risk: "medium", sarah: "Concerned" } },
        { id: "plan-b", label: "Plan B", values: { cost: 168_000, deadline: "2026-09-05", risk: "low", sarah: "Supports" } },
        { id: "plan-c", label: "Plan C", values: { cost: 151_000, deadline: "2026-09-19", risk: "high", sarah: "Neutral" } },
      ],
    };
    const initial = compileCognitiveSurface(
      makeInput({
        goal: { id: "goal-launch", label: "Choose a launch plan for September" },
        workflow: { objectType: "decision", lifecycleOperation: "compare" },
        representationNeed: "compare_against_criteria",
        comparison,
        selectedObjectIds: ["plan-b"],
      }),
    );
    expect(initial.comparison?.recommendation?.objectId).toBe("plan-b");

    const revised = compileCognitiveSurface(
      makeInput({
        requestId: "request-2",
        revision: 2,
        goal: { id: "goal-launch", label: "Choose a launch plan for September" },
        workflow: { objectType: "decision", lifecycleOperation: "compare" },
        representationNeed: "compare_against_criteria",
        comparison: {
          ...comparison,
          criteria: comparison.criteria.map((criterion) =>
            criterion.id === "cost" ? { ...criterion, hardMaximum: 153_000 } : criterion,
          ),
        },
        selectedObjectIds: ["plan-b"],
        previousPlan: initial,
      }),
    );

    expect(revised.comparison?.recommendation?.objectId).toBe("plan-a");
    expect(revised.delta.recommendationChanged).toBe(true);
    expect(revised.delta.summary).toBe("Recommendation changed from Plan B to Plan A.");
    expect(revised.delta.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ objectId: "cost", field: "hardMaximum", currentValue: 153_000 }),
        expect.objectContaining({ kind: "recommendation_changed", previousValue: "plan-b", currentValue: "plan-a" }),
      ]),
    );
    expect(revised.stableAnchors.map((anchor) => anchor.id)).toEqual(
      initial.stableAnchors.map((anchor) => anchor.id),
    );
    expect(revised.selectedObjectIds).toEqual(["plan-b"]);
    expect(revised.representation.kind).toBe("comparison_matrix");
  });

  it("reports action, approval, support, source, and removed comparison semantics", () => {
    const sharedEntity = {
      id: "object-1",
      label: "Decision object",
      kind: "decision",
      groupId: null,
      zone: "stage" as const,
      values: {},
    };
    const initial = compileCognitiveSurface(makeInput({
      entities: [sharedEntity],
      focalObjectId: sharedEntity.id,
      supportCandidates: [{
        id: "support:evidence",
        label: "Evidence",
        disclosure: "supporting",
        itemIds: [sharedEntity.id],
        priority: 1,
      }],
      actionCandidates: [{
        id: "action:approve",
        label: "Review decision",
        consequenceSummary: "Review only.",
        capabilityRef: null,
        referentId: sharedEntity.id,
        controlSurfaceId: sharedEntity.id,
        requiresApproval: false,
        preferredPrimary: true,
        priority: 1,
      }],
      sourceBindings: [{
        id: "source:evidence",
        kind: "manual",
        label: "Evidence",
        objectIds: [sharedEntity.id],
        status: "loading",
        provenanceSummary: "Evidence is loading.",
        disclosure: "inspection",
        updatedAt: null,
      }],
      comparison: {
        criteria: [
          { id: "cost", label: "Cost", valueType: "number", direction: "minimize", weight: 1, hardMinimum: null, hardMaximum: null },
          { id: "risk", label: "Risk", valueType: "risk", direction: "minimize", weight: 1, hardMinimum: null, hardMaximum: null },
        ],
        alternatives: [
          { id: "plan-a", label: "Plan A", values: { cost: 10, risk: "low" } },
          { id: "plan-b", label: "Plan B", values: { cost: 12, risk: "medium" } },
        ],
      },
    }));
    const revised = compileCognitiveSurface(makeInput({
      requestId: "request-semantic-delta-2",
      revision: 2,
      entities: [sharedEntity],
      focalObjectId: sharedEntity.id,
      supportCandidates: [{
        id: "support:evidence",
        label: "Verified evidence",
        disclosure: "inspection",
        itemIds: [sharedEntity.id],
        priority: 1,
      }],
      actionCandidates: [{
        id: "action:approve",
        label: "Approve decision",
        consequenceSummary: "Approve the current decision.",
        capabilityRef: null,
        referentId: sharedEntity.id,
        controlSurfaceId: sharedEntity.id,
        requiresApproval: true,
        preferredPrimary: true,
        priority: 1,
      }],
      sourceBindings: [{
        id: "source:evidence",
        kind: "manual",
        label: "Evidence",
        objectIds: [sharedEntity.id],
        status: "available",
        provenanceSummary: "Evidence is available.",
        disclosure: "inspection",
        updatedAt: "2026-07-16T12:00:00.000Z",
      }],
      comparison: {
        criteria: [
          { id: "cost", label: "Cost", valueType: "number", direction: "minimize", weight: 1, hardMinimum: null, hardMaximum: null },
        ],
        alternatives: [
          { id: "plan-a", label: "Plan A", values: { cost: 10 } },
        ],
      },
      previousPlan: initial,
    }));

    expect(revised.delta.summary).not.toBe("No semantic changes.");
    expect(revised.delta.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "removed", objectId: "risk", objectLabel: "Risk", field: "comparison.criterion" }),
      expect.objectContaining({ kind: "removed", objectId: "plan-b", objectLabel: "Plan B", field: "comparison.alternative" }),
      expect.objectContaining({ objectId: "action:approve", field: "actions.requiresApproval", currentValue: true }),
      expect.objectContaining({ field: "approval.required", currentValue: true }),
      expect.objectContaining({ objectId: "support:evidence", field: "supportGroups" }),
      expect.objectContaining({ objectId: "source:evidence", field: "sourceBindings" }),
    ]));
  });

  it("reports non-comparison entity, focus, selection, workflow, density, and complete source changes", () => {
    const firstEntity = {
      id: "object-1",
      label: "Original object",
      kind: "record",
      groupId: "semantic-group:records",
      zone: "stage" as const,
      values: { status: "pending", count: 1 },
    };
    const secondEntity = {
      id: "object-2",
      label: "Second object",
      kind: "record",
      groupId: "semantic-group:records",
      zone: "stage" as const,
      values: { status: "ready", count: 2 },
    };
    const initial = compileCognitiveSurface(makeInput({
      workflow: { objectType: "decision", lifecycleOperation: "frame" },
      entities: [firstEntity, secondEntity],
      focalObjectId: firstEntity.id,
      selectedObjectIds: [firstEntity.id],
      sourceBindings: [{
        id: "source:record",
        kind: "manual",
        label: "Draft record",
        objectIds: [firstEntity.id],
        status: "loading",
        provenanceSummary: "Draft provenance.",
        disclosure: "inspection",
        updatedAt: null,
      }],
    }));
    const revised = compileCognitiveSurface(makeInput({
      requestId: "request-non-comparison-delta-2",
      revision: 2,
      workflow: { objectType: "record", lifecycleOperation: "archive" },
      entities: [
        {
          ...firstEntity,
          label: "Renamed object",
          values: { status: "complete", count: 3 },
        },
        secondEntity,
      ],
      focalObjectId: secondEntity.id,
      selectedObjectIds: [secondEntity.id],
      densityPreference: "dense",
      sourceBindings: [{
        id: "source:record",
        kind: "mail",
        label: "Verified record",
        objectIds: [secondEntity.id],
        status: "available",
        provenanceSummary: "Verified provenance.",
        disclosure: "supporting",
        updatedAt: "2026-07-16T12:00:00.000Z",
      }],
      previousPlan: initial,
    }));

    expect(initial.cognitiveGrammar).toBe("orient");
    expect(revised.cognitiveGrammar).toBe("orient");
    expect(revised.entities).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: firstEntity.id, label: "Renamed object" }),
    ]));
    expect(revised.delta.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "delta:workflow:object-type", field: "workflow.objectType", currentValue: "record" }),
      expect.objectContaining({ id: "delta:workflow:lifecycle-operation", field: "workflow.lifecycleOperation", currentValue: "archive" }),
      expect.objectContaining({ id: "delta:focal-object", field: "focalObjectId", previousValue: firstEntity.id, currentValue: secondEntity.id }),
      expect.objectContaining({ id: `delta:selection:unselected:${firstEntity.id}`, currentValue: false }),
      expect.objectContaining({ id: `delta:selection:selected:${secondEntity.id}`, currentValue: true }),
      expect.objectContaining({ id: "delta:density", field: "density", currentValue: "dense" }),
      expect.objectContaining({ id: `delta:entity:${firstEntity.id}:label`, objectLabel: "Renamed object", field: "entities.label", currentValue: "Renamed object" }),
      expect.objectContaining({ id: `delta:entity:${firstEntity.id}:value:status`, field: "entities.values.status", currentValue: "complete" }),
      expect.objectContaining({ id: `delta:entity:${firstEntity.id}:value:count`, field: "entities.values.count", currentValue: 3 }),
      expect.objectContaining({ id: "delta:source:source:record", field: "sourceBindings" }),
    ]));
    const sourceDelta = revised.delta.items.find((item) => item.id === "delta:source:source:record");
    expect(typeof sourceDelta?.currentValue).toBe("string");
    expect(JSON.parse(String(sourceDelta?.currentValue))).toEqual({
      label: "Verified record",
      kind: "mail",
      status: "available",
      provenanceSummary: "Verified provenance.",
      disclosure: "supporting",
      updatedAt: "2026-07-16T12:00:00.000Z",
      objectIds: [secondEntity.id],
    });
    expect(JSON.parse(JSON.stringify(revised))).toEqual(revised);
  });

  it("reaches the budget recommendation and delta path through a live workspace adapter", () => {
    const initialSession: WorkspaceSession = {
      ...makeWorkspaceSession("table", "reviewing", "main", {
        title: "Launch plans",
        privateBody: "Unapproved source content must not cross the compiler boundary.",
        [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: launchSemanticMetadata(),
      }),
      id: "workspace-launch-comparison",
      currentGoal: "Choose a launch plan for September",
    };
    const initialInput = adaptWorkspaceToCompilerInput(
      initialSession,
      null,
      makeAdapterOptions({ requestId: "request-launch-1" }),
    );
    const initialPlan = compileCognitiveSurface(initialInput);

    expect(initialInput.comparison?.criteria).toHaveLength(4);
    expect(initialInput.relations).toEqual([
      expect.objectContaining({ sourceId: "plan-b", targetId: "plan-a" }),
    ]);
    expect(JSON.stringify(initialInput)).not.toContain("Unapproved source content");
    expect(initialPlan.cognitiveGrammar).toBe("compare");
    expect(initialPlan.representation.kind).toBe("comparison_matrix");
    expect(initialPlan.comparison?.recommendation?.objectId).toBe("plan-b");

    const revisedSession: WorkspaceSession = {
      ...initialSession,
      surfaces: initialSession.surfaces.map((surface) => ({
        ...surface,
        updatedAt: 3,
        props: {
          ...surface.props,
          [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: launchSemanticMetadata(153_000),
        },
      })),
    };
    const revisedInput = adaptWorkspaceToCompilerInput(
      revisedSession,
      null,
      makeAdapterOptions({
        requestId: "request-launch-2",
        revision: 2,
        previousPlan: initialPlan,
      }),
    );
    const revisedPlan = compileCognitiveSurface(revisedInput);

    expect(revisedPlan.comparison?.recommendation?.objectId).toBe("plan-a");
    expect(revisedPlan.delta.recommendationChanged).toBe(true);
    expect(revisedPlan.delta.summary).toBe("Recommendation changed from Plan B to Plan A.");
    expect(revisedPlan.delta.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ objectId: "cost", field: "hardMaximum", currentValue: 153_000 }),
      expect.objectContaining({
        kind: "recommendation_changed",
        previousValue: "plan-b",
        currentValue: "plan-a",
      }),
    ]));
    expect(revisedPlan.stableAnchors.map((anchor) => anchor.id)).toEqual(
      initialPlan.stableAnchors.map((anchor) => anchor.id),
    );
  });

  it("keeps valid criterion relations when another metadata source fails closed", () => {
    const primaryMetadata = launchSemanticMetadata();
    primaryMetadata.relations = [{
      id: "relation:criterion-option",
      sourceId: "cost",
      targetId: "plan-a",
      kind: "constrains",
      label: "Cost constrains Plan A",
      hidden: false,
    }];
    const outOfScopeMetadata = {
      version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
      comparison: {
        criteria: [{
          id: "secondary-cost",
          label: "Secondary cost",
          valueType: "number",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: null,
        }],
        alternatives: [{
          id: "secondary-plan",
          label: "Secondary plan",
          values: { "secondary-cost": 10 },
        }],
      },
      relations: [{
        id: "relation:secondary-criterion-option",
        sourceId: "secondary-cost",
        targetId: "secondary-plan",
        kind: "constrains",
        label: "Secondary cost constrains secondary plan",
        hidden: false,
      }],
    };
    const session = makeWorkspaceSession("table", "reviewing", "main", {
      title: "Primary comparison",
      [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: primaryMetadata,
    });
    session.surfaces.push({
      id: "surface:out-of-scope-relation-source",
      kind: "table",
      role: "supporting",
      zone: "leftRail",
      status: "active",
      createdAt: 1,
      updatedAt: 2,
      props: {
        title: "Out-of-scope relation source",
        [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: outOfScopeMetadata,
      },
    });

    const input = adaptWorkspaceToCompilerInput(session, null, makeAdapterOptions());

    expect(input.relations).toEqual([primaryMetadata.relations[0]]);
    expect(input.relations[0]).toMatchObject({ sourceId: "cost", targetId: "plan-a" });
  });

  it("binds declared objective sources to exact typed criteria and alternatives", () => {
    const metadata = {
      ...launchSemanticMetadata(),
      sourceObjectBindings: [
        { requirementId: "budget-record", objectIds: ["cost"] },
        { requirementId: "sarah-email", objectIds: ["sarah", "plan-b"] },
      ],
    };
    const session: WorkspaceSession = {
      ...makeWorkspaceSession("table", "reviewing", "main", {
        title: "Launch plans",
        [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: metadata,
      }),
      id: "workspace-source-bindings",
      currentGoal: "Choose a launch plan",
    };
    const objective: ObjectiveFrame = {
      id: "objective-source-bindings",
      kind: "compare_options",
      status: "active",
      title: "Launch plan decision",
      userGoal: "Choose a launch plan",
      primarySurfaceId: session.primarySurfaceId ?? undefined,
      activeObjectIds: [session.primarySurfaceId ?? ""].filter(Boolean),
      requiredContext: [
        { id: "budget-record", source: "files", reason: "Approved budget", status: "available" },
        { id: "sarah-email", source: "mail", reason: "Sarah's latest email", status: "available" },
      ],
      plannedActions: [],
      completedActions: [],
      utterances: [],
      slots: {},
      createdAt: 1,
      updatedAt: 2,
    };

    const plan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      session,
      objective,
      makeAdapterOptions(),
    ));

    expect(plan.sourceBindings).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "source:budget-record",
        objectIds: ["cost"],
        disclosure: "supporting",
      }),
      expect.objectContaining({
        id: "source:sarah-email",
        objectIds: ["sarah", "plan-b"],
        disclosure: "supporting",
      }),
    ]));
    expect(plan.stableAnchors.find((anchor) => anchor.objectId === "cost")?.sourceBindingIds)
      .toEqual(["source:budget-record"]);
    expect(plan.stableAnchors.find((anchor) => anchor.objectId === "plan-b")?.sourceBindingIds)
      .toEqual(["source:sarah-email"]);
  });

  it("fails closed at the adapter boundary when semantic metadata is malformed", () => {
    const malformedMetadata = {
      ...launchSemanticMetadata(),
      copiedWorkspaceContent: "reject the entire envelope",
    };
    const input = adaptWorkspaceToCompilerInput(
      makeWorkspaceSession("table", "reviewing", "main", {
        secret: "must remain opaque",
        [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: malformedMetadata,
      }),
      null,
      makeAdapterOptions(),
    );

    expect(input.comparison).toBeNull();
    expect(input.relations).toEqual([]);
    expect(JSON.stringify(input)).not.toContain("must remain opaque");
    expect(JSON.stringify(input)).not.toContain("reject the entire envelope");
  });

  it.each([
    ["email", "mail", "idle", "main", "research_set", "collect", "investigate", "claim_source_matrix"],
    ["calendar", "calendar_day", "idle", "main", "schedule", "frame", "sequence", "sequence_flow"],
    ["research/search", "search_results", "researching", "main", "research_set", "collect", "investigate", "claim_source_matrix"],
    ["table/compare", "table", "reviewing", "main", "decision", "compare", "compare", "comparison_matrix"],
    ["chart", "chart", "idle", "main", "dataset", "analyze", "investigate", "common_scale_chart"],
    ["files", "files", "idle", "main", "research_set", "frame", "investigate", "claim_source_matrix"],
    ["document", "document", "idle", "main", "research_set", "frame", "investigate", "claim_source_matrix"],
    ["approval/commit", "approval", "idle", "bottomDock", "artifact", "approve", "commit", "consequence_preview"],
    ["compose", "email_draft", "drafting", "main", "message", "revise", "compose", "document_editor"],
    ["monitor", "capability_status", "idle", "main", "system", "monitor", "monitor", "exception_dashboard"],
  ] as const)(
    "maps the %s workspace fallback through the compiler",
    (_label, kind, mode, zone, objectType, lifecycleOperation, grammar, representation) => {
      const session = makeWorkspaceSession(kind, mode, zone);
      if (kind === "approval") {
        session.primarySurfaceId = null;
        session.surfaces = session.surfaces.map((surface) => ({
          ...surface,
          role: "temporary" as const,
          zone: "bottomDock" as const,
          props: {
            title: "Approval required",
            status: "needs_approval",
            command: "Create a reminder to review the launch tomorrow",
            adapter: "create_reminder",
            approval: {
              actionId: "create_reminder",
              label: "create reminder",
              preview: { title: "Review launch", dueAt: "tomorrow at 10:00 AM" },
              previewRevision: "approval-preview:create_reminder:fallback",
            },
          },
        }));
      }
      const input = adaptWorkspaceToCompilerInput(session, null, makeAdapterOptions());
      const plan = compileCognitiveSurface(input);

      expect(input.workflow).toEqual({ objectType, lifecycleOperation });
      expect(plan.cognitiveGrammar).toBe(grammar);
      expect(plan.representation.kind).toBe(representation);
    },
  );

  it("fingerprints sanitized semantic metadata but ignores unrelated surface props", () => {
    const baseline = makeWorkspaceSession("table", "reviewing", "main", {
      title: "Launch plans",
      privateBody: "first arbitrary value",
      [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: launchSemanticMetadata(),
    });
    const unrelatedPropChange: WorkspaceSession = {
      ...baseline,
      surfaces: baseline.surfaces.map((surface) => ({
        ...surface,
        props: { ...surface.props, privateBody: "second arbitrary value" },
      })),
    };
    const semanticChange: WorkspaceSession = {
      ...baseline,
      surfaces: baseline.surfaces.map((surface) => ({
        ...surface,
        props: {
          ...surface.props,
          [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: launchSemanticMetadata(153_000),
        },
      })),
    };
    const fingerprintOptions = {
      densityPreference: null,
      familiarity: "occasional",
      reducedMotion: false,
    } as const;

    expect(createWorkspaceCompilerFingerprint(unrelatedPropChange, null, fingerprintOptions)).toBe(
      createWorkspaceCompilerFingerprint(baseline, null, fingerprintOptions),
    );
    expect(createWorkspaceCompilerFingerprint(semanticChange, null, fingerprintOptions)).not.toBe(
      createWorkspaceCompilerFingerprint(baseline, null, fingerprintOptions),
    );
    expect(createWorkspaceCompilerFingerprint(baseline, null, {
      ...fingerprintOptions,
      familiarity: "familiar",
    })).not.toBe(createWorkspaceCompilerFingerprint(baseline, null, fingerprintOptions));
    expect(createWorkspaceCompilerFingerprint(baseline, null, {
      ...fingerprintOptions,
      routingConfidence: 0.4,
    })).not.toBe(createWorkspaceCompilerFingerprint(baseline, null, {
      ...fingerprintOptions,
      routingConfidence: 0.9,
    }));
    expect(createWorkspaceCompilerFingerprint(baseline, null, {
      ...fingerprintOptions,
      routingConfidence: Number.NaN,
    })).toBe(createWorkspaceCompilerFingerprint(baseline, null, {
      ...fingerprintOptions,
      routingConfidence: null,
    }));
  });

  it("is JSON-safe and gives reduced motion the same semantic transition", () => {
    const initial = compileCognitiveSurface(makeInput());
    const changedInput = {
      revision: 2,
      previousPlan: initial,
      goal: { id: "goal-1", label: "Review the changed task" },
    };
    const normal = compileCognitiveSurface(makeInput(changedInput));
    const reduced = compileCognitiveSurface(makeInput({ ...changedInput, reducedMotion: true }));
    expect(JSON.parse(JSON.stringify(normal))).toEqual(normal);
    expect(validateCompiledSurfacePlan(normal)).toMatchObject({ valid: true, errors: [] });
    const invalidDeltaLabel = {
      ...normal,
      delta: {
        ...normal.delta,
        items: normal.delta.items.map((item, index) => (
          index === 0 ? { ...item, objectLabel: " " } : item
        )),
      },
    };
    expect(validateCompiledSurfacePlan(invalidDeltaLabel).errors).toContain(
      "delta.objectLabel must be a non-empty semantic label when provided.",
    );
    expect(initial.transition.stages).toEqual([]);
    expect(normal.transition.stages.map((stage) => stage.semanticOperation)).toEqual([
      "highlight_delta",
    ]);
    expect(normal.transition.stages[0]?.targetObjectIds).toContain("goal-1");
    expect(normal.transition.stages.map((stage) => stage.startOffsetMs)).toEqual([0]);
    expect(normal.transition.totalDurationMs).toBeLessThanOrEqual(
      TRANSITION_TIMELINE_MAX_DURATION_MS,
    );
    expect(normal.rollback).toEqual({
      available: false,
      label: null,
      checkpointId: null,
      scope: null,
    });
    expect(reduced.transition.stages.map((stage) => stage.semanticOperation)).toEqual(
      normal.transition.stages.map((stage) => stage.semanticOperation),
    );
    expect(reduced.transition.stages.map((stage) => stage.visualTreatment)).not.toContain(
      "layout_projection",
    );
    expect(reduced.transition.stages.every((stage) => (
      stage.visualTreatment === "none" || stage.visualTreatment === "emphasis"
    ))).toBe(true);
    expect(reduced.transition.totalDurationMs).toBeLessThanOrEqual(
      REDUCED_MOTION_TRANSITION_TIMELINE_MAX_DURATION_MS,
    );
  });

  it("rejects false, incomplete, reordered, or moving transition claims", () => {
    const initial = compileCognitiveSurface(makeInput());
    const falseTransition = {
      ...initial,
      transition: {
        ...initial.transition,
        stages: [{
          id: "transition:false",
          semanticOperation: "highlight_delta" as const,
          description: "false transition",
          visualTreatment: "emphasis" as const,
          targetObjectIds: ["goal-1"],
          startOffsetMs: 0,
          durationMs: 180,
        }],
      },
    };
    expect(validateCompiledSurfacePlan(falseTransition).errors).toContain(
      "A plan without semantic changes must not expose transition stages.",
    );

    const changed = compileCognitiveSurface(makeInput({
      revision: 2,
      previousPlan: initial,
      goal: { id: "goal-1", label: "Review the changed task" },
      reducedMotion: true,
    }));
    const missingHighlight = {
      ...changed,
      transition: { ...changed.transition, stages: [] },
    };
    expect(validateCompiledSurfacePlan(missingHighlight).errors).toContain(
      "A changed plan must expose a delta-highlight stage.",
    );

    const transitionTarget = changed.delta.changedObjectIds[0]!;
    const reorderedStages = [
      changed.transition.stages[0]!,
      {
        id: "transition:1:preserve_focus",
        semanticOperation: "preserve_focus" as const,
        description: "Preserve focus.",
        visualTreatment: "none" as const,
        targetObjectIds: [transitionTarget],
        startOffsetMs: changed.transition.totalDurationMs,
        durationMs: 20,
      },
    ];
    const reordered = {
      ...changed,
      transition: { ...changed.transition, stages: reorderedStages },
    };
    expect(validateCompiledSurfacePlan(reordered).errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining("outside the canonical sequence"),
      ]),
    );

    const moving = {
      ...changed,
      transition: {
        ...changed.transition,
        stages: [
          {
            id: "transition:4:move_preserved_objects",
            semanticOperation: "move_preserved_objects" as const,
            description: "Move preserved object.",
            visualTreatment: "layout_projection" as const,
            targetObjectIds: [transitionTarget],
            startOffsetMs: 0,
            durationMs: 20,
          },
          changed.transition.stages[0]!,
        ],
      },
    };
    expect(validateCompiledSurfacePlan(moving).errors).toContain(
      "Reduced-motion transitions must not request layout projection.",
    );

    const unknownTarget = {
      ...changed,
      transition: {
        ...changed.transition,
        stages: changed.transition.stages.map((stage) => ({
          ...stage,
          targetObjectIds: ["unknown:transition-target"],
        })),
      },
    };
    expect(validateCompiledSurfacePlan(unknownTarget).errors).toContain(
      `Transition stage ${changed.transition.stages[0]?.id} targets an unknown object.`,
    );

    const mismatchedHighlight = {
      ...changed,
      focalObjectId: "surface:unchanged",
      transition: {
        ...changed.transition,
        stages: changed.transition.stages.map((stage) => ({
          ...stage,
          targetObjectIds: ["surface:unchanged"],
        })),
      },
    };
    expect(validateCompiledSurfacePlan(mismatchedHighlight).errors).toContain(
      `Transition stage ${changed.transition.stages[0]?.id} targets the wrong semantic objects.`,
    );
  });

  it("rejects approval and rollback metadata that advertise unavailable authority", () => {
    const plan = compileCognitiveSurface(makeInput());
    expect(validateCompiledSurfacePlan({
      ...plan,
      approval: {
        required: false,
        reason: "Approval is still required.",
        actionId: plan.actions[0]!.id,
        planRevision: plan.revision,
      },
    }).errors).toContain("Approval metadata must be empty when approval is not required.");
    expect(validateCompiledSurfacePlan({
      ...plan,
      rollback: {
        available: false,
        label: "Restore previous surface state",
        checkpointId: "missing:checkpoint",
        scope: "presentation",
      },
    }).errors).toContain("Unavailable rollback metadata must not advertise a checkpoint.");
    expect(validateCompiledSurfacePlan({
      ...plan,
      rollback: {
        available: true,
        label: "Restore an external system",
        checkpointId: "fabricated:checkpoint",
        scope: "external_system",
      },
    }).errors).toContain(
      "Rollback cannot be advertised until a registered executable checkpoint contract exists.",
    );

    const primaryAction = plan.actions[0]!;
    expect(validateCompiledSurfacePlan({
      ...plan,
      actions: [
        { ...primaryAction, id: "action:other", role: "primary" },
        { ...primaryAction, role: "secondary" },
      ],
      approval: {
        required: true,
        reason: "Approve the secondary action.",
        actionId: primaryAction.id,
        planRevision: plan.revision,
      },
    }).errors).toContain(
      "Required approval must bind the current primary action and visible reason.",
    );
  });

  it("emits only transition stages warranted by the semantic delta", () => {
    const entity = {
      id: "surface:launch",
      label: "Launch decision",
      kind: "document",
      groupId: "semantic-group:launch",
      zone: "stage" as const,
      values: {},
    };
    const initial = compileCognitiveSurface(makeInput({
      focalObjectId: entity.id,
      entities: [entity],
      supportCandidates: [{
        id: "support:evidence",
        label: "Evidence",
        disclosure: "supporting",
        itemIds: [entity.id],
        priority: 10,
      }],
    }));
    const structural = compileCognitiveSurface(makeInput({
      revision: 2,
      previousPlan: initial,
      focalObjectId: entity.id,
      entities: [entity],
      representationNeed: "compare_magnitudes",
      supportCandidates: [],
    }));

    expect(initial.stableAnchors[0]?.zone).toBe("stage");
    expect(structural.transition.stages.map((stage) => stage.semanticOperation)).toEqual([
      "preserve_focus",
      "compress_obsolete_support",
      "introduce_structure",
      "highlight_delta",
    ]);
    expect(structural.transition.stages.some((stage) => (
      stage.semanticOperation === "move_preserved_objects"
    ))).toBe(false);
    expect(structural.transition.stages.every((stage) => stage.targetObjectIds.length > 0)).toBe(true);

    const moved = compileCognitiveSurface(makeInput({
      revision: 2,
      previousPlan: initial,
      focalObjectId: entity.id,
      entities: [{ ...entity, zone: "inspector" }],
      supportCandidates: [{
        id: "support:evidence",
        label: "Evidence",
        disclosure: "supporting",
        itemIds: [entity.id],
        priority: 10,
      }],
    }));
    expect(moved.delta.items).toContainEqual(expect.objectContaining({
      objectId: entity.id,
      field: "stableAnchor.zone",
      previousValue: "stage",
      currentValue: "inspector",
    }));
    expect(moved.transition.stages.find((stage) => (
      stage.semanticOperation === "move_preserved_objects"
    ))?.targetObjectIds).toEqual([entity.id]);
  });

  it("rejects stale or cross-session previous plans at the contract boundary", () => {
    const previousPlan = compileCognitiveSurface(makeInput({ revision: 3 }));
    expect(() => compileCognitiveSurface(makeInput({
      revision: 3,
      previousPlan,
    }))).toThrow("previousPlan revision must precede");
    expect(() => compileCognitiveSurface(makeInput({
      sessionId: "another-session",
      revision: 4,
      previousPlan,
    }))).toThrow("previousPlan must belong");
  });

  it("adapts existing workspace and objective authority without importing raw surface props", () => {
    const session: WorkspaceSession = {
      id: "workspace-1",
      active: true,
      primarySurfaceId: "draft-1",
      surfaces: [
        {
          id: "draft-1",
          kind: "email_draft",
          role: "primary",
          zone: "main",
          status: "active",
          createdAt: 1,
          updatedAt: 2,
          props: { title: "Launch email", secretDraftValue: "not copied" },
        },
      ],
      currentGoal: "Send launch email",
      mode: "drafting",
      transcriptHistory: [],
      recentContext: {},
      debugVisible: false,
    };
    const objective: ObjectiveFrame = {
      id: "objective-1",
      kind: "draft_email",
      status: "needs_approval",
      title: "Launch email",
      userGoal: "Send the approved launch email",
      primarySurfaceId: "draft-1",
      activeObjectIds: ["draft-1"],
      requiredContext: [],
      plannedActions: [
        { id: "send-1", capabilityId: "mail.send", label: "Send email", requiresApproval: true },
      ],
      completedActions: [],
      utterances: [],
      slots: {},
      createdAt: 1,
      updatedAt: 2,
    };
    const input = adaptWorkspaceToCompilerInput(session, objective, {
      requestId: "request-adapter",
      revision: 1,
      previousPlan: null,
      requestedGrammar: null,
      representationNeed: null,
      precisionRequirement: null,
      densityPreference: null,
      familiarity: "novel",
      interruption: null,
      reducedMotion: true,
    });
    const plan = compileCognitiveSurface(input);
    expect(input.goal.label).toBe(objective.userGoal);
    expect(input.entities[0].values).not.toHaveProperty("secretDraftValue");
    expect(plan.cognitiveGrammar).toBe("commit");
    expect(plan.approval).toMatchObject({ required: true, actionId: "send-1" });
    expect(plan.actions[0]).toMatchObject({ authority: "presentation_only", capabilityRef: "mail.send" });

    const fallback = adaptWorkspaceToCompilerInput(session, null, {
      requestId: "request-fallback",
      revision: 1,
      previousPlan: null,
      requestedGrammar: null,
      representationNeed: null,
      precisionRequirement: null,
      densityPreference: null,
      familiarity: "occasional",
      interruption: null,
      reducedMotion: false,
    });
    expect(fallback.goal.label).toBe("Send launch email");
    expect(fallback.focalObjectId).toBe("draft-1");
    const fallbackPlan = compileCognitiveSurface(fallback);
    expect(fallbackPlan.cognitiveGrammar).toBe("compose");
    expect(fallbackPlan.representation.kind).toBe("document_editor");
    expect(fallbackPlan.actions[0].authority).toBe("presentation_only");
  });

  it("does not bind declared actions to malformed or unsupported approval controls", () => {
    const session: WorkspaceSession = {
      id: "workspace-action-bindings",
      active: true,
      primarySurfaceId: "draft-1",
      surfaces: [
        {
          id: "draft-1",
          kind: "email_draft",
          role: "primary",
          zone: "main",
          status: "active",
          createdAt: 1,
          updatedAt: 1,
          props: { title: "Launch email" },
        },
        {
          id: "approval:send",
          kind: "approval",
          role: "supporting",
          zone: "bottomDock",
          status: "active",
          createdAt: 2,
          updatedAt: 2,
          props: { approval: { actionId: "send-1" } },
        },
        {
          id: "approval:review",
          kind: "approval",
          role: "supporting",
          zone: "bottomDock",
          status: "active",
          createdAt: 3,
          updatedAt: 3,
          props: { approval: { actionId: "review-1" } },
        },
      ],
      currentGoal: "Send launch email",
      mode: "drafting",
      transcriptHistory: [],
      recentContext: {},
      debugVisible: false,
    };
    const objective: ObjectiveFrame = {
      id: "objective-action-bindings",
      kind: "draft_email",
      status: "needs_approval",
      title: "Launch email",
      userGoal: "Send the approved launch email",
      primarySurfaceId: "draft-1",
      activeObjectIds: ["draft-1"],
      requiredContext: [],
      plannedActions: [
        { id: "send-1", capabilityId: "mail.send", label: "Send email", requiresApproval: true },
        { id: "review-1", capabilityId: "mail.draft", label: "Review email", requiresApproval: false },
      ],
      completedActions: [],
      utterances: [],
      slots: {},
      createdAt: 1,
      updatedAt: 3,
    };

    const input = adaptWorkspaceToCompilerInput(session, objective, makeAdapterOptions());
    const plan = compileCognitiveSurface(input);
    expect(plan.actions[0]).toMatchObject({
      id: "send-1",
      referentId: "draft-1",
      controlSurfaceId: null,
    });
    expect(plan.actions[1]).toMatchObject({
      id: "review-1",
      referentId: "draft-1",
      controlSurfaceId: null,
    });
    expect(getActionDockPresentation(session.surfaces.slice(1), plan)).toMatchObject({
      bindingStatus: "unbound",
      primary: null,
      reviewAction: { id: "send-1" },
    });
  });

  it("advances the exact plan revision for objective-only approval changes and workspace resets", () => {
    const session: WorkspaceSession = {
      id: "workspace-revision",
      active: true,
      primarySurfaceId: "draft-1",
      surfaces: [{
        id: "draft-1",
        kind: "email_draft",
        role: "primary",
        zone: "main",
        status: "active",
        createdAt: 1,
        updatedAt: 2,
        props: {},
      }],
      currentGoal: "Review launch email",
      mode: "drafting",
      transcriptHistory: [],
      recentContext: {},
      debugVisible: false,
    };
    const objective: ObjectiveFrame = {
      id: "objective-revision",
      kind: "draft_email",
      status: "active",
      title: "Launch email",
      userGoal: "Review launch email",
      primarySurfaceId: "draft-1",
      activeObjectIds: ["draft-1"],
      requiredContext: [],
      plannedActions: [{
        id: "send-1",
        capabilityId: "mail.send",
        label: "Send email",
        requiresApproval: false,
      }],
      completedActions: [],
      utterances: [],
      slots: {},
      createdAt: 1,
      updatedAt: 2,
    };
    const approvalObjective: ObjectiveFrame = {
      ...objective,
      status: "needs_approval",
      plannedActions: objective.plannedActions.map((action) => ({
        ...action,
        requiresApproval: true,
      })),
    };
    const baselineFingerprint = createWorkspaceCompilerFingerprint(session, objective, {
      densityPreference: null,
      familiarity: "occasional",
      reducedMotion: false,
    });
    const approvalFingerprint = createWorkspaceCompilerFingerprint(session, approvalObjective, {
      densityPreference: null,
      familiarity: "occasional",
      reducedMotion: false,
    });

    expect(approvalFingerprint).not.toBe(baselineFingerprint);
    const initialState = {
      workspaceGeneration: -1,
      fingerprint: "",
      revision: 0,
    };
    const baselineRevision = advanceSurfaceCompilerRevision(initialState, 4, baselineFingerprint);
    const stableRevision = advanceSurfaceCompilerRevision(baselineRevision, 4, baselineFingerprint);
    const approvalRevision = advanceSurfaceCompilerRevision(stableRevision, 4, approvalFingerprint);
    const resetRevision = advanceSurfaceCompilerRevision(approvalRevision, 5, approvalFingerprint);

    expect(stableRevision.revision).toBe(1);
    expect(approvalRevision.revision).toBe(2);
    expect(resetRevision.revision).toBe(3);
  });
});
