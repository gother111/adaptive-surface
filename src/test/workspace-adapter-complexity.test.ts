import { describe, expect, it } from "vitest";
import type { ObjectiveFrame, ObjectiveKind } from "@/objectives/objective-types";
import {
  WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type WorkspaceCompilerAdapterOptionsV1,
} from "@/surface-compiler";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

function makeSurface(
  id: string,
  zone: SurfaceInstance["zone"],
  role: SurfaceInstance["role"],
  props: Record<string, unknown> = {},
): SurfaceInstance {
  return {
    id,
    kind: "document",
    role,
    zone,
    status: "active",
    createdAt: 1,
    updatedAt: 2,
    props: { title: id, ...props },
  };
}

function makeSession(
  surfaces: SurfaceInstance[],
  primarySurfaceId: string | null = surfaces[0]?.id ?? null,
): WorkspaceSession {
  return {
    id: "workspace-complexity",
    active: surfaces.length > 0,
    primarySurfaceId,
    surfaces,
    currentGoal: "Understand the current workspace",
    mode: "idle",
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
}

function makeObjective(
  kind: ObjectiveKind,
  primarySurfaceId: string | null,
  overrides: Partial<ObjectiveFrame> = {},
): ObjectiveFrame {
  return {
    id: "objective-complexity",
    kind,
    status: "active",
    title: "Understand the current workspace",
    userGoal: "Understand the current workspace",
    primarySurfaceId: primarySurfaceId ?? undefined,
    activeObjectIds: primarySurfaceId === null ? [] : [primarySurfaceId],
    requiredContext: [],
    plannedActions: [],
    completedActions: [],
    utterances: [],
    slots: {},
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function makeOptions(
  overrides: Partial<WorkspaceCompilerAdapterOptionsV1> = {},
): WorkspaceCompilerAdapterOptionsV1 {
  return {
    requestId: "request-complexity",
    revision: 1,
    previousPlan: null,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: "continuation",
    reducedMotion: false,
    ...overrides,
  };
}

function comparisonMetadata() {
  return {
    version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
    comparison: {
      criteria: [
        {
          id: "criterion:cost",
          label: "Cost",
          valueType: "number",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: "criterion:risk",
          label: "Risk",
          valueType: "risk",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: null,
        },
      ],
      alternatives: [
        { id: "option:a", label: "Option A", values: { "criterion:cost": 10, "criterion:risk": "low" } },
        { id: "option:b", label: "Option B", values: { "criterion:cost": 12, "criterion:risk": "medium" } },
        { id: "option:c", label: "Option C", values: { "criterion:cost": 14, "criterion:risk": "high" } },
      ],
    },
    relations: [
      {
        id: "relation:stage-context",
        sourceId: "surface:stage",
        targetId: "surface:context",
        kind: "uses_context",
        label: "Uses context",
        hidden: true,
      },
      {
        id: "relation:context-inspector",
        sourceId: "surface:context",
        targetId: "surface:inspector",
        kind: "explains",
        label: "Explains",
        hidden: false,
      },
    ],
    sourceObjectBindings: [{
      requirementId: "source:decision-record",
      objectIds: ["surface:stage", "surface:inspector"],
    }],
  };
}

describe("workspace adapter complexity signals", () => {
  it("uses typed comparisons, hidden relations, and cross-zone endpoint joins", () => {
    const session = makeSession([
      makeSurface("surface:stage", "main", "primary", {
        [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: comparisonMetadata(),
      }),
      makeSurface("surface:context", "leftRail", "supporting"),
      makeSurface("surface:inspector", "rightRail", "supporting"),
    ], "surface:stage");
    const objective = makeObjective("compare_options", "surface:stage", {
      requiredContext: [{
        id: "source:decision-record",
        source: "manual",
        reason: "User-supplied decision record",
        status: "available",
      }],
    });

    const input = adaptWorkspaceToCompilerInput(
      session,
      objective,
      makeOptions({ densityPreference: "dense" }),
    );
    const plan = compileCognitiveSurface(input);

    expect(input.complexitySignals).toEqual({
      simultaneousComparisonCount: 4,
      crossPanelTravel: 1,
      hiddenDependencyCount: 1,
      ambiguity: 0,
      layoutChangeMagnitude: 0,
    });
    expect(plan.complexity.factors.ungroupedEntities).toBe(0);
    expect(plan.density).toBe("dense");
  });

  it("does not infer panel travel from support count or a one-ended source binding", () => {
    const session = makeSession([
      makeSurface("surface:stage", "main", "primary"),
      makeSurface("surface:left", "leftRail", "supporting"),
      makeSurface("surface:right", "rightRail", "supporting"),
      makeSurface("surface:bottom", "bottom", "supporting"),
    ], "surface:stage");
    const objective = makeObjective("create_decision_brief", "surface:stage", {
      requiredContext: [{
        id: "source:single-endpoint",
        source: "manual",
        reason: "One explicitly bound source",
        status: "available",
      }],
    });

    const input = adaptWorkspaceToCompilerInput(session, objective, makeOptions());

    expect(input.supportCandidates).toHaveLength(2);
    expect(input.sourceBindings[0]?.objectIds).toEqual(["surface:stage"]);
    expect(input.complexitySignals.crossPanelTravel).toBe(0);
    expect(input.entities.every((entity) => entity.groupId !== null)).toBe(true);
    expect(input.entities.map((entity) => entity.zone)).toEqual([
      "stage",
      "context",
      "inspector",
      "interaction",
    ]);
  });

  it("keeps semantic grouping independent from spatial zones", () => {
    const stage = makeSurface("surface:stage", "main", "primary");
    const mail = { ...makeSurface("surface:mail", "leftRail", "supporting"), kind: "mail" as const };
    const calendar = {
      ...makeSurface("surface:calendar", "rightRail", "supporting"),
      kind: "calendar" as const,
    };

    const input = adaptWorkspaceToCompilerInput(
      makeSession([stage, mail, calendar], stage.id),
      makeObjective("create_decision_brief", stage.id),
      makeOptions(),
    );
    const plan = compileCognitiveSurface(input);

    expect(input.entities).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: stage.id, groupId: "semantic-group:focal", zone: "stage" }),
      expect.objectContaining({ id: mail.id, groupId: null, zone: "context" }),
      expect.objectContaining({ id: calendar.id, groupId: null, zone: "inspector" }),
    ]));
    expect(plan.complexity.factors.ungroupedEntities).toBe(0.25);
    expect(plan.complexity.adaptations).not.toContain("cluster_related_objects");
  });

  it("clusters only explicit repeated semantic families and preserves their stable item ids", () => {
    const stage = makeSurface("surface:stage", "main", "primary");
    const firstMail = {
      ...makeSurface("surface:mail-one", "leftRail", "supporting"),
      kind: "mail" as const,
    };
    const secondMail = {
      ...makeSurface("surface:mail-two", "leftRail", "supporting"),
      kind: "email_detail" as const,
    };
    const calendar = {
      ...makeSurface("surface:calendar", "rightRail", "supporting"),
      kind: "calendar" as const,
    };

    const input = adaptWorkspaceToCompilerInput(
      makeSession([stage, firstMail, secondMail, calendar], stage.id),
      makeObjective("create_decision_brief", stage.id),
      makeOptions(),
    );
    const plan = compileCognitiveSurface(input);

    expect(input.supportCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "support:semantic-group:mail:supporting",
        label: "Mail context",
        itemIds: [firstMail.id, secondMail.id],
      }),
      expect.objectContaining({
        id: `support:${calendar.id}`,
        itemIds: [calendar.id],
      }),
    ]));
    expect(plan.complexity.adaptations).toContain("cluster_related_objects");
    expect(plan.supportGroups.find((group) => group.id === "support:semantic-group:mail:supporting")?.itemIds)
      .toEqual([firstMail.id, secondMail.id]);
  });

  it("derives ambiguity from typed routing confidence, unknown intent, and unresolved context", () => {
    const session = makeSession([makeSurface("surface:stage", "main", "primary")]);
    const partlyUnresolved = makeObjective("create_decision_brief", "surface:stage", {
      requiredContext: [
        { id: "context:available", source: "manual", reason: "Available", status: "available" },
        { id: "context:loading", source: "manual", reason: "Loading", status: "loading" },
        { id: "context:missing", source: "manual", reason: "Missing", status: "missing" },
        { id: "context:unavailable", source: "manual", reason: "Unavailable", status: "unavailable" },
      ],
    });

    const knownInput = adaptWorkspaceToCompilerInput(session, partlyUnresolved, makeOptions());
    const resolvedInput = adaptWorkspaceToCompilerInput(
      session,
      makeObjective("create_decision_brief", "surface:stage"),
      makeOptions(),
    );
    const unknownInput = adaptWorkspaceToCompilerInput(
      session,
      makeObjective("unknown", "surface:stage"),
      makeOptions(),
    );
    const lowConfidenceInput = adaptWorkspaceToCompilerInput(
      session,
      makeObjective("create_decision_brief", "surface:stage"),
      makeOptions({ routingConfidence: 0.2 }),
    );
    const invalidConfidenceInput = adaptWorkspaceToCompilerInput(
      session,
      makeObjective("create_decision_brief", "surface:stage"),
      makeOptions({ routingConfidence: 2 }),
    );

    expect(knownInput.complexitySignals.ambiguity).toBe(0.5);
    expect(resolvedInput.complexitySignals.ambiguity).toBe(0);
    expect(unknownInput.complexitySignals.ambiguity).toBe(1);
    expect(lowConfidenceInput.complexitySignals.ambiguity).toBeCloseTo(0.8);
    expect(lowConfidenceInput.complexitySignals.ambiguity).toBeGreaterThanOrEqual(0.65);
    expect(invalidConfidenceInput.complexitySignals.ambiguity).toBe(0);
  });

  it("derives layout change from focus, entity membership, and preserved entity zones", () => {
    const initialSession = makeSession([
      makeSurface("surface:a", "main", "primary"),
      makeSurface("surface:shared", "leftRail", "supporting"),
    ], "surface:a");
    const initialObjective = makeObjective("create_decision_brief", "surface:a");
    const initialInput = adaptWorkspaceToCompilerInput(
      initialSession,
      initialObjective,
      makeOptions(),
    );
    const initialPlan = compileCognitiveSurface(initialInput);

    const unchangedInput = adaptWorkspaceToCompilerInput(
      initialSession,
      initialObjective,
      makeOptions({ revision: 2, previousPlan: initialPlan }),
    );
    expect(unchangedInput.complexitySignals.layoutChangeMagnitude).toBe(0);

    const revisedSession = makeSession([
      makeSurface("surface:b", "main", "primary"),
      makeSurface("surface:shared", "rightRail", "supporting"),
    ], "surface:b");
    const revisedObjective = makeObjective("create_decision_brief", "surface:b");
    const revisedInput = adaptWorkspaceToCompilerInput(
      revisedSession,
      revisedObjective,
      makeOptions({ revision: 2, previousPlan: initialPlan }),
    );

    // Focal change = 1; entity-set Jaccard distance = 2/3; the one
    // preserved entity changed semantic zone = 1. The adapter uses their mean.
    expect(revisedInput.complexitySignals.layoutChangeMagnitude).toBeCloseTo(8 / 9, 8);
    expect(compileCognitiveSurface(revisedInput).complexity.factors.layoutChangeMagnitude)
      .toBeCloseTo(8 / 9, 8);
  });
});
