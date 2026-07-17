import { describe, expect, it } from "vitest";
import {
  COGNITIVE_STUDY_COMBINED_ASSISTIVE_TECHNOLOGY_MODES_V2,
  COGNITIVE_STUDY_PROTOCOL_V2_UNPROVEN,
  COGNITIVE_STUDY_SEQUENCE_ARMS_V2,
  auditCognitiveStudyProtocolV2,
  auditStudyAssignmentStrataV2,
  createCognitiveStudyProtocolCellsV2,
  getReviewedCognitiveStudyScenariosV1,
  type CognitiveStudyProtocolCellV2,
  type CognitiveStudySequenceArmV2,
  type StudyAssignmentStratumV2,
} from "@/cognitive-metrics";

const NOVICE_STRATUM: StudyAssignmentStratumV2 = {
  cohort: "general",
  participantExperience: "novice",
  familiarity: "novel",
  viewportClass: "wide",
  direction: "ltr",
  reducedMotion: false,
  assistiveTechnologyMode: "none",
  pressure: "low",
};

const EXPERT_STRATUM: StudyAssignmentStratumV2 = {
  ...NOVICE_STRATUM,
  participantExperience: "expert",
};

const SCREEN_READER_KEYBOARD_STRATUM: StudyAssignmentStratumV2 = {
  ...NOVICE_STRATUM,
  assistiveTechnologyMode: "screen_reader_keyboard",
};

const MAGNIFICATION_FORCED_COLORS_STRATUM: StudyAssignmentStratumV2 = {
  ...EXPERT_STRATUM,
  assistiveTechnologyMode: "magnification_forced_colors",
};

const EXPECTED_MAPPING = {
  adaptive_a_first: [
    ["adaptive_surface", "a"],
    ["ordinary_multi_application", "b"],
  ],
  adaptive_b_first: [
    ["adaptive_surface", "b"],
    ["ordinary_multi_application", "a"],
  ],
  ordinary_a_first: [
    ["ordinary_multi_application", "a"],
    ["adaptive_surface", "b"],
  ],
  ordinary_b_first: [
    ["ordinary_multi_application", "b"],
    ["adaptive_surface", "a"],
  ],
} as const;

function armCells(
  cells: readonly CognitiveStudyProtocolCellV2[],
  arm: CognitiveStudySequenceArmV2,
): CognitiveStudyProtocolCellV2[] {
  return cells.filter((cell) => cell.arm === arm);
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

describe("version-two cognitive study sequence design", () => {
  it("builds the exact four-arm, two-period, 112-cell mapping", () => {
    const cells = createCognitiveStudyProtocolCellsV2(NOVICE_STRATUM);
    const audit = auditCognitiveStudyProtocolV2(cells, NOVICE_STRATUM);

    expect(cells).toHaveLength(112);
    expect(audit).toMatchObject({
      complete: true,
      schemaVersion: 2,
      cellCount: 112,
      conditionPeriodBalance: "complete",
      materialVariantPeriodBalance: "complete",
      scenarioSerialOrderBalance: "not_assessable",
      nonConditionFactorPairwiseBalance: "not_assessable",
    });
    expect(audit.armCoverage).toHaveLength(4);
    expect(audit.armCoverage.every((coverage) => coverage.complete)).toBe(true);
    expect(audit.unproven).toEqual(COGNITIVE_STUDY_PROTOCOL_V2_UNPROVEN);

    for (const arm of COGNITIVE_STUDY_SEQUENCE_ARMS_V2) {
      const cellsForArm = armCells(cells, arm);
      expect(cellsForArm).toHaveLength(28);
      expect(cellsForArm.map((cell) => cell.descriptor.order).sort(
        (left, right) => left - right,
      )).toEqual(Array.from({ length: 28 }, (_, index) => index + 1));

      for (const period of [1, 2] as const) {
        const periodCells = cellsForArm.filter((cell) => cell.period === period);
        const [condition, materialVariant] = EXPECTED_MAPPING[arm][period - 1];
        expect(periodCells).toHaveLength(14);
        expect(new Set(periodCells.map((cell) => cell.scenarioWorkflowId))).toEqual(
          new Set(getReviewedCognitiveStudyScenariosV1().map(
            (scenario) => scenario.scenarioWorkflowId,
          )),
        );
        expect(periodCells.map((cell) => cell.withinPeriodOrder)).toEqual(
          Array.from({ length: 14 }, (_, index) => index + 1),
        );
        expect(new Set(periodCells.map((cell) => cell.descriptor.condition))).toEqual(
          new Set([condition]),
        );
        expect(new Set(periodCells.map((cell) => cell.materialVariant))).toEqual(
          new Set([materialVariant]),
        );
      }
    }
  });

  it("pairs every scenario once per condition and material variant within each arm", () => {
    const cells = createCognitiveStudyProtocolCellsV2(NOVICE_STRATUM);

    for (const arm of COGNITIVE_STUDY_SEQUENCE_ARMS_V2) {
      for (const scenario of getReviewedCognitiveStudyScenariosV1()) {
        const scenarioCells = armCells(cells, arm).filter(
          (cell) => cell.scenarioWorkflowId === scenario.scenarioWorkflowId,
        );
        expect(scenarioCells).toHaveLength(2);
        expect(new Set(scenarioCells.map((cell) => cell.period))).toEqual(
          new Set([1, 2]),
        );
        expect(new Set(scenarioCells.map((cell) => cell.descriptor.condition))).toEqual(
          new Set(["adaptive_surface", "ordinary_multi_application"]),
        );
        expect(new Set(scenarioCells.map((cell) => cell.materialVariant))).toEqual(
          new Set(["a", "b"]),
        );
        expect({
          ...scenarioCells[0]!.descriptor,
          condition: undefined,
          order: undefined,
        }).toEqual({
          ...scenarioCells[1]!.descriptor,
          condition: undefined,
          order: undefined,
        });
      }
    }
  });

  it("keeps cells content-free and assignment strata separate", () => {
    const cells = createCognitiveStudyProtocolCellsV2(NOVICE_STRATUM);
    const cellKeys = Object.keys(cells[0]!);
    const allKeys = collectKeys(cells);

    expect(cellKeys).toEqual([
      "schemaVersion",
      "arm",
      "period",
      "materialVariant",
      "withinPeriodOrder",
      "scenarioWorkflowId",
      "descriptor",
    ]);
    expect(allKeys.has("cohort")).toBe(false);
    expect(allKeys.has("participantExperience")).toBe(false);
    expect(allKeys.has("taskText")).toBe(false);
    expect(allKeys.has("participantId")).toBe(false);
    expect(allKeys.has("reviewer")).toBe(false);
  });

  it("audits experience and representative combined assistive configurations", () => {
    expect(auditStudyAssignmentStrataV2([
      SCREEN_READER_KEYBOARD_STRATUM,
      MAGNIFICATION_FORCED_COLORS_STRATUM,
    ])).toEqual({
      complete: true,
      stratumCount: 2,
      missingParticipantExperiences: [],
      missingCombinedAssistiveTechnologyModes: [],
    });
    expect(auditStudyAssignmentStrataV2([NOVICE_STRATUM])).toEqual({
      complete: false,
      stratumCount: 1,
      missingParticipantExperiences: ["expert"],
      missingCombinedAssistiveTechnologyModes: [
        "screen_reader_keyboard",
        "magnification_forced_colors",
      ],
    });
    expect(auditStudyAssignmentStrataV2([
      NOVICE_STRATUM,
      EXPERT_STRATUM,
    ])).toMatchObject({
      complete: false,
      missingParticipantExperiences: [],
      missingCombinedAssistiveTechnologyModes:
        COGNITIVE_STUDY_COMBINED_ASSISTIVE_TECHNOLOGY_MODES_V2,
    });
    expect(NOVICE_STRATUM.familiarity).toBe(EXPERT_STRATUM.familiarity);
    expect(NOVICE_STRATUM.participantExperience).not.toBe(
      EXPERT_STRATUM.participantExperience,
    );
  });

  it("maps both representative combined assistive modes to descriptor booleans", () => {
    const cases = [
      {
        stratum: SCREEN_READER_KEYBOARD_STRATUM,
        expected: {
          screenReader: true,
          keyboardOnly: true,
          magnification: false,
          forcedColors: false,
        },
      },
      {
        stratum: MAGNIFICATION_FORCED_COLORS_STRATUM,
        expected: {
          screenReader: false,
          keyboardOnly: false,
          magnification: true,
          forcedColors: true,
        },
      },
    ] as const;

    for (const { stratum, expected } of cases) {
      const cells = createCognitiveStudyProtocolCellsV2(stratum);
      expect(auditCognitiveStudyProtocolV2(cells, stratum).complete).toBe(true);
      expect(new Set(cells.map(
        (cell) => JSON.stringify(cell.descriptor.assistiveTechnology),
      ))).toEqual(new Set([JSON.stringify(expected)]));
    }
  });

  it("reports mapping and material-period imbalance without overstating serial balance", () => {
    const cells = createCognitiveStudyProtocolCellsV2(NOVICE_STRATUM);
    cells[0] = { ...cells[0]!, materialVariant: "b" };

    const audit = auditCognitiveStudyProtocolV2(cells, NOVICE_STRATUM);

    expect(audit.complete).toBe(false);
    expect(audit.materialVariantPeriodBalance).toBe("incomplete");
    expect(audit.conditionPeriodBalance).toBe("complete");
    expect(audit.scenarioSerialOrderBalance).toBe("not_assessable");
    expect(audit.nonConditionFactorPairwiseBalance).toBe("not_assessable");
    expect(audit.armCoverage[0]?.mappingMismatchPeriods).toEqual([1]);
    expect(audit.armCoverage[0]?.materialVariantCoverageMismatches).toEqual([
      cells[0]!.scenarioWorkflowId,
    ]);
  });

  it("reports non-condition descriptor and assignment-stratum drift", () => {
    const cells = createCognitiveStudyProtocolCellsV2(NOVICE_STRATUM);
    const secondPeriodIndex = cells.findIndex((cell) => (
      cell.arm === "adaptive_a_first"
      && cell.period === 2
      && cell.scenarioWorkflowId === cells[0]!.scenarioWorkflowId
    ));
    cells[secondPeriodIndex] = {
      ...cells[secondPeriodIndex]!,
      descriptor: {
        ...cells[secondPeriodIndex]!.descriptor,
        familiarity: "familiar",
      },
    };

    const audit = auditCognitiveStudyProtocolV2(cells, NOVICE_STRATUM);

    expect(audit.complete).toBe(false);
    expect(audit.armCoverage[0]?.assignmentStratumMismatchCells).toEqual([
      `adaptive_a_first:2:${cells[0]!.scenarioWorkflowId}`,
    ]);
    expect(
      audit.armCoverage[0]?.mismatchedNonConditionDescriptorScenarioWorkflowIds,
    ).toEqual([cells[0]!.scenarioWorkflowId]);
  });

  it("rejects arbitrary cell metadata, symbols, accessors, prototypes, and sparse arrays", () => {
    const cells = createCognitiveStudyProtocolCellsV2(NOVICE_STRATUM);
    expect(() => auditCognitiveStudyProtocolV2([{
      ...cells[0]!,
      taskText: "private task",
    } as unknown as CognitiveStudyProtocolCellV2], NOVICE_STRATUM)).toThrow(
      /arbitrary metadata/,
    );

    const symbolCell = { ...cells[0]! };
    Object.defineProperty(symbolCell, Symbol("participant"), {
      value: "person-1",
      enumerable: true,
    });
    expect(() => auditCognitiveStudyProtocolV2(
      [symbolCell],
      NOVICE_STRATUM,
    )).toThrow(/arbitrary metadata/);

    const accessorCell = { ...cells[0]! };
    Object.defineProperty(accessorCell, "arm", {
      get: () => "adaptive_a_first",
      enumerable: true,
      configurable: true,
    });
    expect(() => auditCognitiveStudyProtocolV2(
      [accessorCell],
      NOVICE_STRATUM,
    )).toThrow(/enumerable data fields/);

    const customPrototypeCell = { ...cells[0]! };
    Object.setPrototypeOf(customPrototypeCell, { participantId: "person-1" });
    expect(() => auditCognitiveStudyProtocolV2(
      [customPrototypeCell],
      NOVICE_STRATUM,
    )).toThrow(/plain object/);

    const sparseCells = new Array<CognitiveStudyProtocolCellV2>(2);
    sparseCells[0] = cells[0]!;
    expect(() => auditCognitiveStudyProtocolV2(
      sparseCells,
      NOVICE_STRATUM,
    )).toThrow(/dense/);

    const cellsWithMetadata = [cells[0]!] as CognitiveStudyProtocolCellV2[] & {
      participantId?: string;
    };
    cellsWithMetadata.participantId = "person-1";
    expect(() => auditCognitiveStudyProtocolV2(
      cellsWithMetadata,
      NOVICE_STRATUM,
    )).toThrow(/arbitrary metadata/);
  });

  it("rejects arbitrary or non-plain assignment strata and stratum arrays", () => {
    expect(() => createCognitiveStudyProtocolCellsV2({
      ...NOVICE_STRATUM,
      participantId: "person-1",
    } as unknown as StudyAssignmentStratumV2)).toThrow(/arbitrary metadata/);

    const accessorStratum = { ...NOVICE_STRATUM };
    Object.defineProperty(accessorStratum, "participantExperience", {
      get: () => "novice",
      enumerable: true,
      configurable: true,
    });
    expect(() => createCognitiveStudyProtocolCellsV2(
      accessorStratum,
    )).toThrow(/enumerable data fields/);

    const customPrototypeStratum = { ...NOVICE_STRATUM };
    Object.setPrototypeOf(customPrototypeStratum, { taskText: "private task" });
    expect(() => createCognitiveStudyProtocolCellsV2(
      customPrototypeStratum,
    )).toThrow(/plain object/);

    expect(() => createCognitiveStudyProtocolCellsV2({
      ...NOVICE_STRATUM,
      participantExperience: "intermediate",
    } as unknown as StudyAssignmentStratumV2)).toThrow(/novice or expert/);
    expect(() => createCognitiveStudyProtocolCellsV2({
      ...NOVICE_STRATUM,
      assistiveTechnologyMode: "screen_reader_forced_colors",
    } as unknown as StudyAssignmentStratumV2)).toThrow(
      /closed protocol vocabulary/,
    );

    const strata = [NOVICE_STRATUM, EXPERT_STRATUM] as StudyAssignmentStratumV2[] & {
      participantId?: string;
    };
    strata.participantId = "person-1";
    expect(() => auditStudyAssignmentStrataV2(strata)).toThrow(/arbitrary metadata/);
  });
});
