import { describe, expect, it } from "vitest";
import {
  WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
  readWorkspaceSurfaceSemanticMetadata,
} from "@/surface-compiler/workspace-semantic-metadata";

interface MutableCriterion {
  id: string;
  label: string;
  valueType: unknown;
  direction: unknown;
  weight: unknown;
  hardMinimum: unknown;
  hardMaximum: unknown;
}

interface MutableAlternative {
  id: string;
  label: string;
  values: Record<string, unknown>;
}

interface MutableMetadata {
  version: number;
  comparison: {
    criteria: MutableCriterion[];
    alternatives: MutableAlternative[];
  };
  relations: unknown[];
}

function validMetadata(): MutableMetadata {
  return {
    version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
    comparison: {
      criteria: [
        {
          id: "cost",
          label: "Cost",
          valueType: "number",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: 200_000,
        },
        {
          id: "deadline",
          label: "Deadline",
          valueType: "date",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: "risk",
          label: "Risk",
          valueType: "risk",
          direction: "minimize",
          weight: 1,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: "notes",
          label: "Notes",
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
            notes: "Concerned",
          },
        },
        {
          id: "plan-b",
          label: "Plan B",
          values: {
            cost: 168_000,
            deadline: "2026-09-05T09:30:00Z",
            risk: "low",
            notes: "Supports",
          },
        },
      ],
    },
    relations: [],
  };
}

function read(metadata: MutableMetadata) {
  return readWorkspaceSurfaceSemanticMetadata({
    [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: metadata,
  });
}

function expectInvalidMutation(mutate: (metadata: MutableMetadata) => void) {
  const metadata = validMetadata();
  mutate(metadata);
  const result = read(metadata);
  expect(result.status).toBe("invalid");
  expect(result.metadata).toBeNull();
  expect(result.errors.length).toBeGreaterThan(0);
}

describe("workspace semantic metadata hardening", () => {
  it("accepts values that atomically match number, date, risk, and text criteria", () => {
    expect(read(validMetadata()).status).toBe("valid");
  });

  it.each([
    ["number as text", "cost", "142000"],
    ["non-finite number", "cost", Number.POSITIVE_INFINITY],
    ["number as null", "cost", null],
    ["number as boolean", "cost", false],
    ["date as numeric epoch", "deadline", 1_788_862_200_000],
    ["unparseable date", "deadline", "not-a-date"],
    ["date as null", "deadline", null],
    ["date as boolean", "deadline", true],
    ["unknown risk", "risk", "urgent"],
    ["case-shifted risk", "risk", "Medium"],
    ["risk as null", "risk", null],
    ["risk as boolean", "risk", false],
    ["text as number", "notes", 1],
    ["text as null", "notes", null],
    ["text as boolean", "notes", true],
    ["text with control characters", "notes", "unsafe\ntext"],
    ["oversized text", "notes", "x".repeat(257)],
  ] as const)("rejects %s", (_label, criterionId, value) => {
    expectInvalidMutation((metadata) => {
      metadata.comparison.alternatives[0].values[criterionId] = value;
    });
  });

  it("rejects an otherwise parseable date string beyond the bounded value length", () => {
    expectInvalidMutation((metadata) => {
      metadata.comparison.alternatives[0].values.deadline =
        `2026-09-12${" ".repeat(257)}`;
    });
  });

  it("rejects weighted informational criteria", () => {
    expectInvalidMutation((metadata) => {
      metadata.comparison.criteria[0].direction = "informational";
    });
  });

  it("rejects weighted text criteria", () => {
    expectInvalidMutation((metadata) => {
      const text = metadata.comparison.criteria.find((criterion) => criterion.id === "notes");
      if (text === undefined) throw new Error("Expected text criterion.");
      text.direction = "maximize";
      text.weight = 1;
    });
  });

  it.each(["hardMinimum", "hardMaximum"] as const)(
    "rejects a non-null text %s",
    (constraint) => {
      expectInvalidMutation((metadata) => {
        const text = metadata.comparison.criteria.find((criterion) => criterion.id === "notes");
        if (text === undefined) throw new Error("Expected text criterion.");
        text[constraint] = 1;
      });
    },
  );

  it("rejects comparisons without a positive-weight scorable criterion", () => {
    expectInvalidMutation((metadata) => {
      for (const criterion of metadata.comparison.criteria) {
        criterion.direction = "informational";
        criterion.weight = 0;
      }
    });
  });
});
