import { describe, expect, it } from "vitest";
import {
  PROJECT_CATCHUP_SCHEMA_VERSION,
  findDecisionBriefGroundingIssues,
  type DecisionBriefV1,
} from "@/project-catchup/contracts";
import { FICTIONAL_DEMO_EVIDENCE } from "@/project-catchup/fixtures/fictional-demo-project";

function brief(): DecisionBriefV1 {
  return {
    schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
    requestId: FICTIONAL_DEMO_EVIDENCE.requestId,
    topic: FICTIONAL_DEMO_EVIDENCE.topic,
    generatedAtMs: FICTIONAL_DEMO_EVIDENCE.collectedAtMs,
    changes: [
      {
        id: "claim:launch-date-change",
        summary: "The launch date changed.",
        grounding: "supported",
        evidenceIds: ["evidence:demo-project:mail:launch-date"],
      },
    ],
    conflicts: [],
    decisions: [],
    missingEvidence: [
      {
        id: "claim:legal-gap",
        summary: "Legal confirmation is still missing.",
        grounding: "missing_evidence",
        evidenceIds: [],
      },
    ],
    nextAction: {
      id: "claim:next-action",
      summary: "Confirm the target launch date.",
      grounding: "inference",
      evidenceIds: [],
    },
    actionProposals: [],
  };
}

describe("Project Catch-up grounding contract", () => {
  it("accepts supported claims and explicitly labeled gaps or inferences", () => {
    expect(findDecisionBriefGroundingIssues(brief(), FICTIONAL_DEMO_EVIDENCE)).toEqual([]);
  });

  it("rejects unsupported factual claims and unknown citations", () => {
    const invalid = brief();
    invalid.changes = [
      {
        id: "claim:unsupported",
        summary: "An unsupported factual claim.",
        grounding: "supported",
        evidenceIds: [],
      },
      {
        id: "claim:unknown-source",
        summary: "A claim with an invalid citation.",
        grounding: "supported",
        evidenceIds: ["evidence:missing"],
      },
    ];

    expect(findDecisionBriefGroundingIssues(invalid, FICTIONAL_DEMO_EVIDENCE)).toEqual([
      "claim:unsupported: supported claims require evidence",
      "claim:unknown-source: unknown evidence id evidence:missing",
    ]);
  });

  it("rejects a brief for a different request or project", () => {
    const invalid = brief();
    invalid.requestId = "request:other";
    invalid.topic = { label: "Other Project", key: "other-project" };

    expect(findDecisionBriefGroundingIssues(invalid, FICTIONAL_DEMO_EVIDENCE)).toEqual([
      "brief: request id does not match evidence package",
      "brief: topic does not match evidence package",
    ]);
  });
});
