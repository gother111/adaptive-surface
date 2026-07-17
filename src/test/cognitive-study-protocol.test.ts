import { describe, expect, it } from "vitest";
import {
  auditCognitiveStudyProtocolV1,
  createReviewedCognitiveStudyProtocolCellsV1,
  runCognitiveStudyProtocolDryRunV1,
  type CognitiveStudyConditionV3,
  type CognitiveStudyProtocolCellV1,
} from "@/cognitive-metrics";

function completeConditionCells(
  condition: CognitiveStudyConditionV3,
): CognitiveStudyProtocolCellV1[] {
  return createReviewedCognitiveStudyProtocolCellsV1().filter(
    (cell) => cell.descriptor.condition === condition,
  );
}

describe("cognitive study protocol audit", () => {
  it("requires all Atlas, compiler, accessibility, and cohort strata in both conditions", () => {
    const cells = createReviewedCognitiveStudyProtocolCellsV1();

    expect(auditCognitiveStudyProtocolV1(cells)).toEqual({
      complete: true,
      cellCount: 28,
      counterbalancing: "not_assessable",
      mismatchedScenarioWorkflowIds: [],
      conditionCoverage: [
        expect.objectContaining({
          condition: "adaptive_surface",
          trialCount: 14,
          duplicateScenarioWorkflowIds: [],
          missingScenarioWorkflowIds: [],
          duplicateOrders: [],
          missingOrders: [],
          missingAtlasObjectTypes: [],
          missingWorkflowObjectTypes: [],
          missingCognitiveGrammars: [],
          missingFamiliarities: [],
          missingInterruptions: [],
          missingViewportClasses: [],
          missingDirections: [],
          missingReducedMotionStates: [],
          missingAssistiveTechnologyModes: [],
          missingPressureStates: [],
          missingParticipantCoverageCohorts: [],
        }),
        expect.objectContaining({
          condition: "ordinary_multi_application",
          trialCount: 14,
          duplicateScenarioWorkflowIds: [],
          missingScenarioWorkflowIds: [],
          missingAtlasObjectTypes: [],
          missingWorkflowObjectTypes: [],
          missingCognitiveGrammars: [],
        }),
      ],
    });
  });

  it("reports condition-specific gaps instead of treating pooled coverage as complete", () => {
    const adaptiveCells = completeConditionCells("adaptive_surface");
    const ordinaryCells = completeConditionCells("ordinary_multi_application")
      .filter((cell) => cell.descriptor.atlasObjectType !== "transaction")
      .map((cell, index) => ({
        ...cell,
        descriptor: { ...cell.descriptor, order: index + 1 },
      }));

    const audit = auditCognitiveStudyProtocolV1([...adaptiveCells, ...ordinaryCells]);

    expect(audit.complete).toBe(false);
    expect(audit.conditionCoverage[0]?.missingAtlasObjectTypes).toEqual([]);
    expect(audit.conditionCoverage[1]?.missingAtlasObjectTypes).toEqual(["transaction"]);
  });

  it("rejects duplicate or non-contiguous protocol order within a condition", () => {
    const adaptiveCells = completeConditionCells("adaptive_surface");
    const ordinaryCells = completeConditionCells("ordinary_multi_application");
    const duplicate = {
      ...ordinaryCells[13]!,
      descriptor: { ...ordinaryCells[13]!.descriptor, order: 13 },
    };
    ordinaryCells[13] = duplicate;

    const audit = auditCognitiveStudyProtocolV1([
      ...adaptiveCells,
      ...ordinaryCells,
    ]);
    const coverage = audit.conditionCoverage[1];

    expect(audit.complete).toBe(false);
    expect(coverage?.duplicateOrders).toEqual([13]);
    expect(coverage?.missingOrders).toEqual([1]);
  });

  it("rejects an order outside the bounded condition roster", () => {
    const adaptiveCells = completeConditionCells("adaptive_surface");
    adaptiveCells[0] = {
      ...adaptiveCells[0]!,
      descriptor: {
        ...adaptiveCells[0]!.descriptor,
        order: 1_000_000,
      },
    };

    expect(() => auditCognitiveStudyProtocolV1(adaptiveCells)).toThrow(
      /exceeds the 14 trials/,
    );
  });

  it("requires a distinct mutually exclusive configuration for each assistive mode", () => {
    const cells = [
      ...completeConditionCells("adaptive_surface"),
      ...completeConditionCells("ordinary_multi_application"),
    ].map((cell, index): CognitiveStudyProtocolCellV1 => ({
      ...cell,
      descriptor: {
        ...cell.descriptor,
        assistiveTechnology: index % 14 === 0
          ? {
              screenReader: false,
              keyboardOnly: false,
              magnification: false,
              forcedColors: false,
            }
          : {
              screenReader: true,
              keyboardOnly: true,
              magnification: true,
              forcedColors: true,
            },
      },
    }));

    const audit = auditCognitiveStudyProtocolV1(cells);

    expect(audit.complete).toBe(false);
    expect(audit.conditionCoverage[0]?.missingAssistiveTechnologyModes).toEqual([
      "screen_reader",
      "keyboard_only",
      "magnification",
      "forced_colors",
    ]);
    expect(audit.conditionCoverage[1]?.missingAssistiveTechnologyModes).toEqual([
      "screen_reader",
      "keyboard_only",
      "magnification",
      "forced_colors",
    ]);
  });

  it("rejects task content, participant identity, and unsupported cohort labels", () => {
    const [cell] = completeConditionCells("adaptive_surface");
    expect(cell).toBeDefined();

    expect(() => auditCognitiveStudyProtocolV1([{
      ...cell!,
      taskText: "private workflow content",
    } as unknown as CognitiveStudyProtocolCellV1])).toThrow(/arbitrary metadata/);
    expect(() => auditCognitiveStudyProtocolV1([{
      ...cell!,
      descriptor: {
        ...cell!.descriptor,
        participantId: "person-1",
      },
    } as unknown as CognitiveStudyProtocolCellV1])).toThrow(/arbitrary metadata/);
    expect(() => auditCognitiveStudyProtocolV1([{
      ...cell!,
      participantCoverageCohort: "private-cohort",
    } as unknown as CognitiveStudyProtocolCellV1])).toThrow(/closed protocol vocabulary/);

    const sparse = new Array<CognitiveStudyProtocolCellV1>(2);
    sparse[0] = cell!;
    expect(() => auditCognitiveStudyProtocolV1(sparse)).toThrow(/sparse or accessor-backed/);
  });

  it("rejects accessor-backed cells, custom prototypes, and array metadata", () => {
    const [cell] = completeConditionCells("adaptive_surface");
    expect(cell).toBeDefined();

    const accessorCell = { ...cell! };
    Object.defineProperty(accessorCell, "scenarioWorkflowId", {
      get: () => cell!.scenarioWorkflowId,
      enumerable: true,
      configurable: true,
    });
    expect(() => auditCognitiveStudyProtocolV1([
      accessorCell as CognitiveStudyProtocolCellV1,
    ])).toThrow(/enumerable data fields/);

    const customPrototypeCell = { ...cell! };
    Object.setPrototypeOf(customPrototypeCell, { inherited: true });
    expect(() => auditCognitiveStudyProtocolV1([
      customPrototypeCell as CognitiveStudyProtocolCellV1,
    ])).toThrow(/plain object/);

    const cells = [cell!] as CognitiveStudyProtocolCellV1[] & {
      participantId?: string;
    };
    cells.participantId = "person-1";
    expect(() => auditCognitiveStudyProtocolV1(cells)).toThrow(/arbitrary metadata/);
  });

  it("dry-runs valid, incomplete, invalid, and terminal lifecycle outcomes", () => {
    const completeCells = createReviewedCognitiveStudyProtocolCellsV1();
    expect(runCognitiveStudyProtocolDryRunV1(completeCells)).toMatchObject({
      complete: true,
      trialCount: 28,
      validTrialCount: 28,
      invalidTrialCount: 0,
      protocol: { complete: true, cellCount: 28 },
      lifecycle: {
        validCompleted: true,
        missingMarkers: true,
        openIntervals: true,
        aborted: true,
        timedOut: true,
        invalidated: true,
        invalidMarkerRejected: true,
      },
    });

    const structurallyIncomplete = runCognitiveStudyProtocolDryRunV1(
      completeConditionCells("adaptive_surface"),
    );
    expect(structurallyIncomplete).toMatchObject({
      complete: false,
      trialCount: 14,
      validTrialCount: 14,
      invalidTrialCount: 0,
      protocol: { complete: false },
    });
  });
});
