import { describe, expect, it } from "vitest";
import {
  readExactVisibleApprovalBinding,
} from "@/local-context/approval-binding";
import { runFoundationCommand } from "@/local-context/work-command-runner";
import type { FoundationCommand } from "@/local-context/work-command-types";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type WorkspaceCompilerAdapterOptionsV1,
} from "@/surface-compiler";
import {
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  WORKSPACE_EMAIL_SEND_ACTION_ID,
  WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
} from "@/workspace/email-draft-contract";
import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

const adapterOptions: WorkspaceCompilerAdapterOptionsV1 = {
  requestId: "request:approval-authority",
  revision: 1,
  previousPlan: null,
  requestedGrammar: null,
  representationNeed: null,
  precisionRequirement: null,
  densityPreference: null,
  familiarity: "occasional",
  interruption: null,
  reducedMotion: true,
};

const unrelatedObjective: ObjectiveFrame = {
  id: "objective:quarterly-chart",
  kind: "create_chart",
  status: "active",
  title: "Quarterly chart",
  userGoal: "Analyze the quarterly trend",
  primarySurfaceId: "surface:chart",
  activeObjectIds: ["surface:chart"],
  requiredContext: [],
  plannedActions: [{
    id: "create_chart_surface.create",
    capabilityId: "surface.create",
    label: "Create chart",
    requiresApproval: false,
  }],
  completedActions: [],
  utterances: [],
  slots: {},
  createdAt: 1,
  updatedAt: 2,
};

function chartWorkspace(): WorkspaceSession {
  const session = createInitialWorkspaceSession();
  const chart: SurfaceInstance = {
    id: "surface:chart",
    kind: "chart",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 1,
    updatedAt: 1,
    props: {
      title: "Quarterly trend",
      series: [
        { id: "quarter:q1", label: "Q1", value: 10 },
        { id: "quarter:q2", label: "Q2", value: 14 },
      ],
    },
  };
  return applyWorkspacePatches(session, [
    { type: "UPSERT_SURFACE", surface: chart },
    { type: "SET_PRIMARY_SURFACE", surfaceId: chart.id },
  ]);
}

function compile(session: WorkspaceSession, objective = unrelatedObjective) {
  const input = adaptWorkspaceToCompilerInput(session, objective, adapterOptions);
  return { input, plan: compileCognitiveSurface(input) };
}

const genericCommands: Array<{
  label: string;
  command: FoundationCommand;
  expectedConsequence: string;
  expectedRisk: "medium" | "high";
  expectedReversibility: "reversible" | "partially_reversible" | "unknown";
  affectsOtherPeople: boolean;
}> = [
  {
    label: "Reminder",
    expectedConsequence: "Create exactly the visible reminder after approval.",
    expectedRisk: "medium",
    expectedReversibility: "reversible",
    affectsOtherPeople: false,
    command: {
      kind: "create_reminder",
      utterance: "Create a reminder to review launch tomorrow",
      surfaceKind: "approval",
      adapter: "create_reminder",
      requiresApproval: true,
      payload: { title: "Review launch", dueAt: "tomorrow at 10:00 AM" },
    },
  },
  {
    label: "Calendar",
    expectedConsequence: "Create exactly the visible calendar event after approval.",
    expectedRisk: "high",
    expectedReversibility: "partially_reversible",
    affectsOtherPeople: true,
    command: {
      kind: "create_calendar_event",
      utterance: "Create a launch review event tomorrow",
      surfaceKind: "approval",
      adapter: "create_calendar_event",
      requiresApproval: true,
      payload: {
        title: "Launch review",
        startAt: "2026-07-17 10:00",
        endAt: "2026-07-17 11:00",
      },
    },
  },
  {
    label: "Notes",
    expectedConsequence: "Create exactly the visible note after approval.",
    expectedRisk: "medium",
    expectedReversibility: "unknown",
    affectsOtherPeople: false,
    command: {
      kind: "create_note",
      utterance: "Create a launch review note",
      surfaceKind: "approval",
      adapter: "create_note",
      requiresApproval: true,
      payload: { title: "Launch review", body: "" },
    },
  },
];

async function genericApprovalWorkspace(command = genericCommands[0]!.command) {
  const initial = chartWorkspace();
  const result = await runFoundationCommand(command, initial, {});
  return applyWorkspacePatches(initial, result.patches);
}

function emailApprovalWorkspace() {
  const initial = createInitialWorkspaceSession();
  const createText = "write an email to Lina saying Friday works";
  const draft = applyWorkspacePatches(
    initial,
    routedActionToPatches(initial, routeVoiceAction(initial, createText), createText),
  );
  const sendText = "send it";
  return applyWorkspacePatches(
    draft,
    routedActionToPatches(draft, routeVoiceAction(draft, sendText), sendText),
  );
}

describe("workspace approval compiler authority", () => {
  it.each(genericCommands)(
    "promotes an exact $label approval ahead of an unrelated objective action",
    async ({
      command,
      expectedConsequence,
      expectedRisk,
      expectedReversibility,
      affectsOtherPeople,
    }) => {
      const session = await genericApprovalWorkspace(command);
      const binding = readExactVisibleApprovalBinding(session);
      const { input, plan } = compile(session);

      expect(binding).toMatchObject({
        actionId: command.kind,
        controlSurfaceId: "foundation-approval",
      });
      expect(input.goal.label).toBe(unrelatedObjective.userGoal);
      expect(input.workflow).toEqual({ objectType: "dataset", lifecycleOperation: "analyze" });
      expect(plan.goal.label).toBe(unrelatedObjective.userGoal);
      expect(plan.actions[0]).toMatchObject({
        id: command.kind,
        referentId: "foundation-approval",
        controlSurfaceId: "foundation-approval",
        consequenceSummary: expectedConsequence,
        requiresApproval: true,
        authority: "presentation_only",
      });
      expect(plan.actions[1]).toMatchObject({
        id: "create_chart_surface.create",
        requiresApproval: false,
      });
      expect(plan.approval).toMatchObject({ required: true, actionId: command.kind });
      expect(input.risk).toMatchObject({
        level: expectedRisk,
        reversibility: expectedReversibility,
        affectsOtherPeople,
      });
    },
  );

  it("promotes the exact Mail hand-back companion without changing objective authority", () => {
    const session = emailApprovalWorkspace();
    const objective: ObjectiveFrame = {
      ...unrelatedObjective,
      primarySurfaceId: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      activeObjectIds: [WORKSPACE_EMAIL_DRAFT_SURFACE_ID],
    };
    const binding = readExactVisibleApprovalBinding(session);
    const { input, plan } = compile(session, objective);

    expect(binding).toMatchObject({
      actionId: WORKSPACE_EMAIL_SEND_ACTION_ID,
      referentId: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      controlSurfaceId: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
    });
    expect(input.goal.label).toBe(unrelatedObjective.userGoal);
    expect(input.workflow).toEqual({ objectType: "dataset", lifecycleOperation: "analyze" });
    expect(plan.actions[0]).toMatchObject({
      id: WORKSPACE_EMAIL_SEND_ACTION_ID,
      capabilityRef: "mail.draft",
      consequenceSummary: "Open exactly the visible draft in Apple Mail for review; Adaptive Surface does not send it.",
      referentId: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      controlSurfaceId: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
      requiresApproval: true,
    });
    expect(plan.approval.required).toBe(true);
    expect(input.risk).toMatchObject({
      level: "medium",
      reversibility: "reversible",
      affectsOtherPeople: false,
    });
  });

  it.each([
    ["hidden", (surface: SurfaceInstance) => ({ ...surface, status: "hidden" as const })],
    ["debug", (surface: SurfaceInstance) => ({ ...surface, role: "debug" as const })],
    ["wrong role", (surface: SurfaceInstance) => ({ ...surface, role: "primary" as const })],
    ["wrong zone", (surface: SurfaceInstance) => ({ ...surface, zone: "main" as const })],
    ["extra envelope authority", (surface: SurfaceInstance) => ({
      ...surface,
      props: {
        ...surface.props,
        approval: {
          ...(surface.props.approval as Record<string, unknown>),
          executeNow: true,
        },
      },
    })],
    ["malformed action payload", (surface: SurfaceInstance) => ({
      ...surface,
      props: {
        ...surface.props,
        approval: {
          ...(surface.props.approval as Record<string, unknown>),
          preview: { dueAt: "tomorrow at 10:00 AM" },
        },
      },
    })],
    ["stale revision", (surface: SurfaceInstance) => ({
      ...surface,
      props: {
        ...surface.props,
        approval: {
          ...(surface.props.approval as Record<string, unknown>),
          previewRevision: "stale",
        },
      },
    })],
  ] as const)("fails closed for a %s approval surface", async (_label, invalidate) => {
    const valid = await genericApprovalWorkspace();
    const session = {
      ...valid,
      surfaces: valid.surfaces.map((surface) => (
        surface.id === "foundation-approval" ? invalidate(surface) : surface
      )),
    };
    const { plan } = compile(session);

    expect(readExactVisibleApprovalBinding(session)).toBeNull();
    expect(plan.actions[0]).toMatchObject({
      id: "create_chart_surface.create",
      controlSurfaceId: null,
      requiresApproval: false,
    });
    expect(plan.approval.required).toBe(false);
  });

  it("fails closed when more than one exact approval authority is visible", async () => {
    const session = await genericApprovalWorkspace();
    const original = session.surfaces.find((surface) => surface.id === "foundation-approval");
    if (!original) throw new Error("Expected a generic approval surface.");
    const ambiguous: WorkspaceSession = {
      ...session,
      surfaces: [
        ...session.surfaces,
        { ...original, id: "foundation-approval:duplicate" },
      ],
    };
    const { plan } = compile(ambiguous);

    expect(readExactVisibleApprovalBinding(ambiguous)).toBeNull();
    expect(plan.actions[0]?.id).toBe("create_chart_surface.create");
    expect(plan.approval.required).toBe(false);
  });
});
