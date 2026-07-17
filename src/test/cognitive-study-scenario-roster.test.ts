import { describe, expect, it } from "vitest";
import {
  COGNITIVE_STUDY_ATLAS_SOURCE_SHA256_V1,
  COGNITIVE_STUDY_SCENARIO_ROSTER_V1,
  auditCognitiveStudyProtocolV1,
  auditCognitiveStudyScenarioRosterV1,
  createReviewedCognitiveStudyProtocolCellsV1,
  getReviewedCognitiveStudyScenarioV1,
  getReviewedCognitiveStudyScenariosV1,
  type CognitiveStudyProtocolCellV1,
  type CognitiveStudyScenarioRosterEntryV1,
  type CognitiveStudyScenarioRosterV1,
} from "@/cognitive-metrics";
import {
  COGNITIVE_GRAMMARS,
  WORKFLOW_ATLAS_CATALOG,
  WORKFLOW_ATLAS_OBJECT_TYPES,
  WORKFLOW_OBJECT_TYPES,
  getAtlasSurfaceDefinition,
} from "@/surface-compiler";

interface MutableScenarioRosterV1 extends Omit<CognitiveStudyScenarioRosterV1, "scenarios"> {
  scenarios: CognitiveStudyScenarioRosterEntryV1[];
}

function cloneRoster(): MutableScenarioRosterV1 {
  return {
    schemaVersion: 1,
    atlasSourceSha256: COGNITIVE_STUDY_SCENARIO_ROSTER_V1.atlasSourceSha256,
    scenarios: COGNITIVE_STUDY_SCENARIO_ROSTER_V1.scenarios.map(
      (scenario) => ({ ...scenario }),
    ),
  };
}

function rosterWithScenarios(
  scenarios: readonly CognitiveStudyScenarioRosterEntryV1[],
): CognitiveStudyScenarioRosterV1 {
  return {
    schemaVersion: 1,
    atlasSourceSha256: COGNITIVE_STUDY_ATLAS_SOURCE_SHA256_V1,
    scenarios: [...scenarios],
  };
}

function collectKeys(value: unknown, result = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((entry) => collectKeys(entry, result));
    return result;
  }
  if (!value || typeof value !== "object") return result;
  for (const [key, child] of Object.entries(value)) {
    result.add(key);
    collectKeys(child, result);
  }
  return result;
}

function renumberCondition(
  cells: CognitiveStudyProtocolCellV1[],
): CognitiveStudyProtocolCellV1[] {
  return cells.map((cell, index) => ({
    ...cell,
    descriptor: { ...cell.descriptor, order: index + 1 },
  }));
}

describe("reviewed cognitive study scenario roster", () => {
  it("is pinned to the current compact Atlas and covers every required routing stratum", () => {
    const audit = auditCognitiveStudyScenarioRosterV1(
      COGNITIVE_STUDY_SCENARIO_ROSTER_V1,
    );
    const scenarios = getReviewedCognitiveStudyScenariosV1();

    expect(COGNITIVE_STUDY_ATLAS_SOURCE_SHA256_V1).toBe(
      WORKFLOW_ATLAS_CATALOG.source.sha256,
    );
    expect(audit).toEqual({
      complete: true,
      scenarioCount: 14,
      missingAtlasObjectTypes: [],
      duplicateAtlasObjectTypes: [],
      duplicateScenarioWorkflowIds: [],
      duplicateAtlasSurfaceNames: [],
      missingWorkflowObjectTypes: [],
      missingCognitiveGrammars: [],
    });
    expect(new Set(scenarios.map((scenario) => scenario.atlasObjectType))).toEqual(
      new Set(WORKFLOW_ATLAS_OBJECT_TYPES),
    );
    expect(new Set(scenarios.map((scenario) => scenario.workflowObjectType))).toEqual(
      new Set(WORKFLOW_OBJECT_TYPES),
    );
    expect(new Set(scenarios.map((scenario) => scenario.cognitiveGrammar))).toEqual(
      new Set(COGNITIVE_GRAMMARS),
    );
    for (const scenario of scenarios) {
      const surface = getAtlasSurfaceDefinition(scenario.atlasSurfaceName);
      expect(surface?.representativeWorkflow.workflowId).toBe(scenario.scenarioWorkflowId);
      expect(surface?.representativeWorkflow.objectType).toBe(scenario.atlasObjectType);
      expect(surface?.grammar).toBe(scenario.cognitiveGrammar);
      expect(getReviewedCognitiveStudyScenarioV1(scenario.scenarioWorkflowId)).toBe(scenario);
    }

    expect(collectKeys(COGNITIVE_STUDY_SCENARIO_ROSTER_V1)).toEqual(new Set([
      "schemaVersion",
      "atlasSourceSha256",
      "scenarios",
      "scenarioWorkflowId",
      "atlasSurfaceName",
      "atlasObjectType",
      "workflowObjectType",
    ]));
  });

  it("rejects a stale source pin and closed-object metadata", () => {
    expect(() => auditCognitiveStudyScenarioRosterV1({
      ...cloneRoster(),
      atlasSourceSha256: "0".repeat(64),
    })).toThrow(/checksum requires review/);

    expect(() => auditCognitiveStudyScenarioRosterV1({
      ...cloneRoster(),
      reviewer: "person-1",
    } as unknown as CognitiveStudyScenarioRosterV1)).toThrow(/arbitrary metadata/);

    const withEntryMetadata = cloneRoster();
    (withEntryMetadata.scenarios[0] as CognitiveStudyScenarioRosterEntryV1 & {
      taskText: string;
    }).taskText = "private task";
    expect(() => auditCognitiveStudyScenarioRosterV1(withEntryMetadata)).toThrow(
      /arbitrary metadata/,
    );

    const withSymbol = cloneRoster();
    Object.defineProperty(withSymbol.scenarios[0]!, Symbol("metadata"), {
      value: true,
      enumerable: true,
    });
    expect(() => auditCognitiveStudyScenarioRosterV1(withSymbol)).toThrow(
      /arbitrary metadata/,
    );
  });

  it("rejects accessors, custom prototypes, sparse arrays, and array metadata", () => {
    const accessorRoster = cloneRoster();
    Object.defineProperty(accessorRoster.scenarios[0]!, "atlasObjectType", {
      get: () => "case",
      enumerable: true,
      configurable: true,
    });
    expect(() => auditCognitiveStudyScenarioRosterV1(accessorRoster)).toThrow(
      /enumerable data fields/,
    );

    const customEntryRoster = cloneRoster();
    Object.setPrototypeOf(customEntryRoster.scenarios[0]!, { inherited: true });
    expect(() => auditCognitiveStudyScenarioRosterV1(customEntryRoster)).toThrow(
      /plain object/,
    );

    const customRoster = cloneRoster();
    Object.setPrototypeOf(customRoster, { inherited: true });
    expect(() => auditCognitiveStudyScenarioRosterV1(customRoster)).toThrow(/plain object/);

    const sparseScenarios = new Array<CognitiveStudyScenarioRosterEntryV1>(14);
    sparseScenarios[0] = { ...COGNITIVE_STUDY_SCENARIO_ROSTER_V1.scenarios[0]! };
    expect(() => auditCognitiveStudyScenarioRosterV1({
      schemaVersion: 1,
      atlasSourceSha256: COGNITIVE_STUDY_ATLAS_SOURCE_SHA256_V1,
      scenarios: sparseScenarios,
    })).toThrow(/dense/);

    const arrayMetadataRoster = cloneRoster();
    Object.defineProperty(arrayMetadataRoster.scenarios, "participantId", {
      value: "person-1",
      enumerable: true,
    });
    expect(() => auditCognitiveStudyScenarioRosterV1(arrayMetadataRoster)).toThrow(
      /arbitrary metadata/,
    );
  });

  it("reports missing and duplicate Atlas types, workflows, compiler types, and grammars", () => {
    const withoutCase = rosterWithScenarios(
      cloneRoster().scenarios.filter((scenario) => scenario.atlasObjectType !== "case"),
    );
    expect(auditCognitiveStudyScenarioRosterV1(withoutCase)).toMatchObject({
      complete: false,
      scenarioCount: 13,
      missingAtlasObjectTypes: ["case"],
      missingWorkflowObjectTypes: ["case"],
    });

    const duplicatedCase = rosterWithScenarios([
      ...cloneRoster().scenarios.slice(0, -1),
      { ...cloneRoster().scenarios[0]! },
    ]);
    expect(auditCognitiveStudyScenarioRosterV1(duplicatedCase)).toMatchObject({
      complete: false,
      duplicateAtlasObjectTypes: ["case"],
      duplicateScenarioWorkflowIds: ["WF-000067"],
      duplicateAtlasSurfaceNames: ["Case Room"],
      missingAtlasObjectTypes: ["transaction"],
      missingWorkflowObjectTypes: ["transaction"],
      missingCognitiveGrammars: ["commit"],
    });

    const withoutMonitor = rosterWithScenarios(
      cloneRoster().scenarios.filter(
        (scenario) => scenario.atlasObjectType !== "communication",
      ),
    );
    expect(auditCognitiveStudyScenarioRosterV1(withoutMonitor)).toMatchObject({
      complete: false,
      missingWorkflowObjectTypes: ["message"],
      missingCognitiveGrammars: ["monitor"],
    });
  });

  it("rejects unknown or mismatched surfaces, workflow IDs, object types, and compiler types", () => {
    const unknownSurface = cloneRoster();
    unknownSurface.scenarios[0] = {
      ...unknownSurface.scenarios[0]!,
      atlasSurfaceName: "Unknown Surface",
    };
    expect(() => auditCognitiveStudyScenarioRosterV1(unknownSurface)).toThrow(
      /unknown Atlas surface/,
    );

    const mismatchedWorkflow = cloneRoster();
    mismatchedWorkflow.scenarios[0] = {
      ...mismatchedWorkflow.scenarios[0]!,
      scenarioWorkflowId: "WF-000790",
    };
    expect(() => auditCognitiveStudyScenarioRosterV1(mismatchedWorkflow)).toThrow(
      /surface representative workflow/,
    );

    const unknownWorkflow = cloneRoster();
    unknownWorkflow.scenarios[0] = {
      ...unknownWorkflow.scenarios[0]!,
      scenarioWorkflowId: "WF-999999",
    };
    expect(() => auditCognitiveStudyScenarioRosterV1(unknownWorkflow)).toThrow(
      /surface representative workflow/,
    );

    const mismatchedObjectType = cloneRoster();
    mismatchedObjectType.scenarios[0] = {
      ...mismatchedObjectType.scenarios[0]!,
      atlasObjectType: "communication",
    };
    expect(() => auditCognitiveStudyScenarioRosterV1(mismatchedObjectType)).toThrow(
      /proven Atlas object type/,
    );

    const unknownObjectType = cloneRoster();
    unknownObjectType.scenarios[0] = {
      ...unknownObjectType.scenarios[0]!,
      atlasObjectType: "private-type" as "case",
    };
    expect(() => auditCognitiveStudyScenarioRosterV1(unknownObjectType)).toThrow(
      /reviewed Atlas object type/,
    );

    const invalidCompilerType = cloneRoster();
    invalidCompilerType.scenarios[0] = {
      ...invalidCompilerType.scenarios[0]!,
      workflowObjectType: "private-type" as "case",
    };
    expect(() => auditCognitiveStudyScenarioRosterV1(invalidCompilerType)).toThrow(
      /compiler workflow object type/,
    );
  });
});

describe("reviewed cognitive study protocol builder", () => {
  it("builds one matched, content-free cell per scenario and condition", () => {
    const cells = createReviewedCognitiveStudyProtocolCellsV1();
    const audit = auditCognitiveStudyProtocolV1(cells);

    expect(cells).toHaveLength(28);
    expect(audit).toMatchObject({
      complete: true,
      counterbalancing: "not_assessable",
      mismatchedScenarioWorkflowIds: [],
    });
    for (const scenario of getReviewedCognitiveStudyScenariosV1()) {
      const scenarioCells = cells.filter(
        (cell) => cell.scenarioWorkflowId === scenario.scenarioWorkflowId,
      );
      expect(scenarioCells.map((cell) => cell.descriptor.condition).sort()).toEqual([
        "adaptive_surface",
        "ordinary_multi_application",
      ]);
      const [adaptive] = scenarioCells.filter(
        (cell) => cell.descriptor.condition === "adaptive_surface",
      );
      const [ordinary] = scenarioCells.filter(
        (cell) => cell.descriptor.condition === "ordinary_multi_application",
      );
      expect(adaptive).toBeDefined();
      expect(ordinary).toBeDefined();
      expect({ ...adaptive!.descriptor, condition: undefined, order: undefined }).toEqual({
        ...ordinary!.descriptor,
        condition: undefined,
        order: undefined,
      });
      expect(adaptive!.participantCoverageCohort).toBe(
        ordinary!.participantCoverageCohort,
      );
      expect(adaptive!.descriptor.order + ordinary!.descriptor.order).toBe(15);
    }

    const keys = collectKeys(cells);
    expect(keys.has("taskText")).toBe(false);
    expect(keys.has("participantId")).toBe(false);
    expect(keys.has("workflowTitle")).toBe(false);
    expect(keys.has("reviewer")).toBe(false);
  });

  it("rejects route drift and reports matched-descriptor drift", () => {
    const routeDrift = createReviewedCognitiveStudyProtocolCellsV1();
    routeDrift[0] = {
      ...routeDrift[0]!,
      descriptor: { ...routeDrift[0]!.descriptor, cognitiveGrammar: "orient" },
    };
    expect(() => auditCognitiveStudyProtocolV1(routeDrift)).toThrow(
      /routing must match/,
    );

    const experimentalDrift = createReviewedCognitiveStudyProtocolCellsV1();
    const ordinaryIndex = experimentalDrift.findIndex(
      (cell) => cell.scenarioWorkflowId === "WF-000067"
        && cell.descriptor.condition === "ordinary_multi_application",
    );
    experimentalDrift[ordinaryIndex] = {
      ...experimentalDrift[ordinaryIndex]!,
      descriptor: {
        ...experimentalDrift[ordinaryIndex]!.descriptor,
        familiarity: "familiar",
      },
    };
    expect(auditCognitiveStudyProtocolV1(experimentalDrift)).toMatchObject({
      complete: false,
      mismatchedScenarioWorkflowIds: ["WF-000067"],
    });
  });

  it("reports a missing or duplicated scenario independently for each condition", () => {
    const cells = createReviewedCognitiveStudyProtocolCellsV1();
    const adaptive = cells.filter(
      (cell) => cell.descriptor.condition === "adaptive_surface",
    );
    const ordinary = cells.filter(
      (cell) => cell.descriptor.condition === "ordinary_multi_application",
    );
    const removedId = ordinary[13]!.scenarioWorkflowId;
    const incomplete = auditCognitiveStudyProtocolV1([
      ...adaptive,
      ...renumberCondition(ordinary.slice(0, -1)),
    ]);
    expect(incomplete.complete).toBe(false);
    expect(incomplete.conditionCoverage[1]?.missingScenarioWorkflowIds).toEqual([
      removedId,
    ]);

    const duplicated = [...ordinary];
    duplicated[13] = {
      ...duplicated[0]!,
      descriptor: {
        ...duplicated[0]!.descriptor,
        order: duplicated[13]!.descriptor.order,
      },
    };
    const duplicateAudit = auditCognitiveStudyProtocolV1([...adaptive, ...duplicated]);
    expect(duplicateAudit.complete).toBe(false);
    expect(duplicateAudit.conditionCoverage[1]?.duplicateScenarioWorkflowIds).toEqual([
      duplicated[0]!.scenarioWorkflowId,
    ]);
    expect(duplicateAudit.conditionCoverage[1]?.missingScenarioWorkflowIds).toEqual([
      removedId,
    ]);
  });

  it("rejects protocol accessors, custom prototypes, and array metadata", () => {
    const accessorCells = createReviewedCognitiveStudyProtocolCellsV1();
    Object.defineProperty(accessorCells[0]!, "scenarioWorkflowId", {
      get: () => "WF-000067",
      enumerable: true,
      configurable: true,
    });
    expect(() => auditCognitiveStudyProtocolV1(accessorCells)).toThrow(
      /enumerable data fields/,
    );

    const customPrototypeCells = createReviewedCognitiveStudyProtocolCellsV1();
    Object.setPrototypeOf(customPrototypeCells[0]!, { participantId: "person-1" });
    expect(() => auditCognitiveStudyProtocolV1(customPrototypeCells)).toThrow(
      /plain object/,
    );

    const arrayMetadataCells = createReviewedCognitiveStudyProtocolCellsV1();
    Object.defineProperty(arrayMetadataCells, "taskText", {
      value: "private task",
      enumerable: true,
    });
    expect(() => auditCognitiveStudyProtocolV1(arrayMetadataCells)).toThrow(
      /arbitrary metadata/,
    );
  });
});
