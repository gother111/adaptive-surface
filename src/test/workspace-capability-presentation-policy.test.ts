import { describe, expect, it } from "vitest";
import { listCapabilityDefinitions } from "@/capabilities/capability-registry";
import type { CapabilityId, CapabilityRiskLevel } from "@/capabilities/capability-types";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import {
  combineCapabilityPresentationRisk,
  readCapabilityPresentationImpact,
} from "@/surface-compiler/capability-presentation-policy";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type WorkspaceCompilerAdapterOptionsV1,
} from "@/surface-compiler";
import type { WorkspaceSession } from "@/workspace/types";

const options: WorkspaceCompilerAdapterOptionsV1 = {
  requestId: "request:capability-presentation",
  revision: 1,
  previousPlan: null,
  requestedGrammar: null,
  representationNeed: null,
  precisionRequirement: null,
  densityPreference: null,
  familiarity: "occasional",
  interruption: "new",
  reducedMotion: true,
};

const session: WorkspaceSession = {
  id: "workspace:capability-presentation",
  active: true,
  primarySurfaceId: "surface:artifact",
  surfaces: [{
    id: "surface:artifact",
    kind: "document",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 1,
    updatedAt: 2,
    props: { title: "Draft artifact" },
  }],
  currentGoal: "Review the artifact action",
  mode: "reviewing",
  transcriptHistory: [],
  recentContext: {},
  debugVisible: false,
};

function objective(
  capabilities: Array<{
    id: string;
    capabilityId: CapabilityId;
    requiresApproval?: boolean;
  }>,
): ObjectiveFrame {
  return {
    id: "objective:capability-presentation",
    kind: "create_status_report",
    status: "active",
    title: "Status report",
    userGoal: "Review the artifact action",
    primarySurfaceId: session.primarySurfaceId ?? undefined,
    activeObjectIds: ["surface:artifact"],
    requiredContext: [],
    plannedActions: capabilities.map((capability) => ({
      id: capability.id,
      capabilityId: capability.capabilityId,
      label: `Action ${capability.id}`,
      requiresApproval: capability.requiresApproval ?? false,
    })),
    completedActions: [],
    utterances: [],
    slots: {},
    createdAt: 1,
    updatedAt: 2,
  };
}

describe("workspace capability presentation policy", () => {
  it("exhaustively derives risk classes from the typed registry with app-owned copy", () => {
    const riskLevels = {
      safe_read: "low",
      local_write: "medium",
      external_write: "high",
      destructive: "critical",
    } satisfies Record<CapabilityRiskLevel, "low" | "medium" | "high" | "critical">;
    const definitions = listCapabilityDefinitions();
    const impacts = definitions.map((definition) => ({
      definition,
      impact: readCapabilityPresentationImpact(definition.id),
    }));

    expect(impacts.every(({ impact }) => impact !== null)).toBe(true);
    for (const { definition, impact } of impacts) {
      expect(impact).toMatchObject({
        capabilityId: definition.id,
        level: riskLevels[definition.riskLevel],
      });
      expect(impact?.consequenceSummary).not.toContain("Use declared capability");
      expect(impact?.consequenceSummary).not.toContain(definition.id);
    }
    expect(readCapabilityPresentationImpact("mail.send")).toMatchObject({
      consequenceSummary: "Send the message to its recipients; delivery cannot be reliably undone.",
      level: "high",
      reversibility: "irreversible",
      affectsOtherPeople: true,
      affectsPublishing: false,
    });
    expect(readCapabilityPresentationImpact("calendar.create_event")).toMatchObject({
      level: "high",
      reversibility: "partially_reversible",
      affectsOtherPeople: true,
    });
    expect(readCapabilityPresentationImpact("artifact.export")).toMatchObject({
      level: "medium",
      reversibility: "partially_reversible",
      affectsPublishing: false,
    });
  });

  it("uses capability policy for consequences and risk without creating approval authority", () => {
    const input = adaptWorkspaceToCompilerInput(
      session,
      objective([{
        id: "action:send",
        capabilityId: "mail.send",
        requiresApproval: false,
      }]),
      options,
    );
    const plan = compileCognitiveSurface(input);

    expect(input.actionCandidates).toEqual([
      expect.objectContaining({
        id: "action:send",
        consequenceSummary: "Send the message to its recipients; delivery cannot be reliably undone.",
        capabilityRef: "mail.send",
        requiresApproval: false,
      }),
    ]);
    expect(input.risk).toEqual({
      level: "high",
      reversibility: "irreversible",
      affectsOtherPeople: true,
      affectsMoney: false,
      affectsAccess: false,
      affectsPublishing: false,
      affectsDeletion: false,
    });
    expect(plan.actions[0]).toMatchObject({
      id: "action:send",
      requiresApproval: false,
      authority: "presentation_only",
    });
    expect(plan.approval.required).toBe(false);
  });

  it("aggregates the most consequential registered action without name heuristics", () => {
    const input = adaptWorkspaceToCompilerInput(
      session,
      objective([
        { id: "action:read", capabilityId: "files.read" },
        { id: "action:export", capabilityId: "artifact.export" },
      ]),
      options,
    );

    expect(input.actionCandidates.map((action) => action.consequenceSummary)).toEqual([
      "Read a trusted file without changing it.",
      "Export a local copy of the artifact; exported copies require separate cleanup.",
    ]);
    expect(input.risk).toEqual({
      level: "medium",
      reversibility: "partially_reversible",
      affectsOtherPeople: false,
      affectsMoney: false,
      affectsAccess: false,
      affectsPublishing: false,
      affectsDeletion: false,
    });
  });

  it("fails closed for an unknown runtime capability identity", () => {
    const input = adaptWorkspaceToCompilerInput(
      session,
      objective([{
        id: "action:unknown",
        capabilityId: "mail.permission.publish.delete" as CapabilityId,
        requiresApproval: true,
      }]),
      options,
    );

    expect(input.actionCandidates).toEqual([]);
    expect(input.risk).toEqual({
      level: "critical",
      reversibility: "unknown",
      affectsOtherPeople: false,
      affectsMoney: false,
      affectsAccess: false,
      affectsPublishing: false,
      affectsDeletion: false,
    });
    expect(combineCapabilityPresentationRisk([], { unknownCapability: true }))
      .toEqual(input.risk);
  });
});
