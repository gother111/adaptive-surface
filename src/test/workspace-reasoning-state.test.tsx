import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  WorkspaceCognitiveContinuity,
  WorkspaceCognitiveInspector,
  WorkspacePrimaryActionConsequence,
} from "@/components/workspace/WorkspaceCognitiveInspector";
import { WorkspaceSemanticEcho } from "@/components/workspace/WorkspaceSemanticEcho";
import { resolveWorkspaceDisclosureRuntime } from "@/components/workspace/workspace-disclosure-runtime";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import {
  REASONING_STATE_MAX_LABEL_LENGTH,
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  createWorkspaceCompilerFingerprint,
  validateCompiledSurfacePlan,
  validateSurfaceCompilerInput,
  type CompiledSurfacePlanV1,
  type SurfaceCompilerInputV1,
} from "@/surface-compiler";
import type { WorkspaceSession } from "@/workspace/types";

const PRIVATE_RECENT_CONTEXT = "RAW PRIVATE RECENT CONTEXT MUST NOT ENTER THE PLAN";
const OMITTED_ASSUMPTION = "Fifth assumption must remain outside the bounded contract";
const OMITTED_QUESTION = "Fifth question must remain outside the bounded contract";

describe("compiler-owned workspace reasoning state", () => {
  it("derives bounded stable references from allowlisted workspace and objective state", () => {
    const session = makeSession();
    const objective = makeObjective();
    const input = adaptWorkspaceToCompilerInput(session, objective, makeAdapterOptions());
    const reordered = adaptWorkspaceToCompilerInput({
      ...session,
      recentContext: {
        ...session.recentContext,
        assumptionLabels: [
          "Deadline is September 12",
          "Budget is capped at $180,000",
          "Risk review is current",
          `Long explicit assumption ${"detail ".repeat(40)}`,
        ],
      },
    }, objective, makeAdapterOptions());

    expect(input.reasoningState?.assumptions).toHaveLength(4);
    expect(input.reasoningState?.unresolvedQuestions).toHaveLength(4);
    expect(input.reasoningState?.lastCompletedAction).toEqual({
      id: "action:checked-budget",
      label: "Checked the revised budget",
      completedAt: 20,
    });
    const boundedLongAssumption = input.reasoningState?.assumptions.find((item) => (
      item.label.startsWith("Long explicit assumption")
    ))?.label ?? "";
    expect(boundedLongAssumption.endsWith("…")).toBe(true);
    expect(Array.from(boundedLongAssumption)).toHaveLength(
      REASONING_STATE_MAX_LABEL_LENGTH,
    );
    expect(input.reasoningState?.assumptions.map((item) => item.label)).not.toContain(
      OMITTED_ASSUMPTION,
    );
    expect(input.reasoningState?.unresolvedQuestions.map((item) => item.label)).not.toContain(
      OMITTED_QUESTION,
    );
    expect(JSON.stringify(input.reasoningState)).not.toContain(PRIVATE_RECENT_CONTEXT);

    const originalIds = new Map(
      input.reasoningState?.assumptions.map((item) => [item.label, item.id]),
    );
    for (const item of reordered.reasoningState?.assumptions ?? []) {
      expect(item.id).toBe(originalIds.get(item.label));
    }

    const fingerprint = createWorkspaceCompilerFingerprint(session, objective, {
      densityPreference: null,
      familiarity: "occasional",
      reducedMotion: false,
    });
    expect(fingerprint).toContain("reasoningState");
    expect(fingerprint).not.toContain(PRIVATE_RECENT_CONTEXT);
  });

  it("validates the closed bounded contract while keeping older v1 inputs and plans readable", () => {
    const input = adaptWorkspaceToCompilerInput(
      makeSession(),
      makeObjective(),
      makeAdapterOptions(),
    );
    expect(validateSurfaceCompilerInput(input).valid).toBe(true);

    const overLimit = {
      ...input,
      reasoningState: {
        ...input.reasoningState!,
        assumptions: Array.from({ length: 5 }, (_, index) => ({
          id: `reasoning:assumption:${index}`,
          label: `Assumption ${index}`,
        })),
      },
    } satisfies SurfaceCompilerInputV1;
    expect(validateSurfaceCompilerInput(overLimit).errors).toContain(
      "reasoningState.assumptions may contain at most 4 items.",
    );

    const unsupported = structuredClone(input) as SurfaceCompilerInputV1;
    (unsupported.reasoningState as unknown as Record<string, unknown>).rawSourceBody =
      PRIVATE_RECENT_CONTEXT;
    expect(validateSurfaceCompilerInput(unsupported).errors).toContain(
      "reasoningState contains unsupported fields: rawSourceBody.",
    );

    const plan = compileCognitiveSurface(input);
    expect(plan.reasoningState?.primaryActionConsequence).toEqual({
      actionId: "action:create-draft",
      summary: "Create or update a draft for review without sending it.",
    });
    expect(validateCompiledSurfacePlan(plan).valid).toBe(true);

    const mismatchedPlan: CompiledSurfacePlanV1 = {
      ...plan,
      reasoningState: {
        ...plan.reasoningState!,
        primaryActionConsequence: {
          ...plan.reasoningState!.primaryActionConsequence,
          actionId: "action:other",
        },
      },
    };
    expect(validateCompiledSurfacePlan(mismatchedPlan).errors).toContain(
      "Compiled reasoningState.primaryActionConsequence must bind the current primary action.",
    );

    const legacyInput = { ...input };
    delete legacyInput.reasoningState;
    const compiledFromLegacyInput = compileCognitiveSurface(legacyInput);
    expect(compiledFromLegacyInput.reasoningState).toMatchObject({
      assumptions: [],
      unresolvedQuestions: [],
      lastCompletedAction: null,
    });
    const legacyPlan = { ...compiledFromLegacyInput };
    delete legacyPlan.reasoningState;
    expect(validateCompiledSurfacePlan(legacyPlan).valid).toBe(true);
  });

  it("renders accepted assumptions, labelled questions, completion, and consequence without raw context", () => {
    const session = makeSession();
    const plan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      session,
      makeObjective(),
      makeAdapterOptions(),
    ));
    const model = resolveWorkspaceDisclosureRuntime(plan);
    const inspectorHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveInspector,
      { model, region: "inspector" },
    ));
    const continuityHtml = renderToStaticMarkup(createElement(
      WorkspaceCognitiveContinuity,
      { model },
    ));
    const consequenceHtml = renderToStaticMarkup(createElement(
      WorkspacePrimaryActionConsequence,
      { consequence: model.primaryActionConsequence },
    ));
    const echoHtml = renderToStaticMarkup(createElement(
      WorkspaceSemanticEcho,
      {
        plan,
        session: {
          ...session,
          recentContext: {
            assumptionLabels: ["UNCOMPILED ASSUMPTION MUST NOT OVERRIDE THE PLAN"],
          },
        },
      },
    ));
    const rendered = `${inspectorHtml}${continuityHtml}${consequenceHtml}${echoHtml}`;

    expect(model.assumptions).toHaveLength(4);
    expect(model.unresolvedQuestions).toHaveLength(4);
    expect(inspectorHtml).toContain('data-workspace-reasoning-state="true"');
    expect(inspectorHtml).toContain("Assumptions");
    expect(inspectorHtml).toContain("Budget is capped at $180,000");
    expect(inspectorHtml).toContain("Open questions");
    expect(inspectorHtml).toContain("Confirm the revised budget");
    expect(inspectorHtml).toContain("data-reasoning-assumption-id=");
    expect(inspectorHtml).toContain("data-reasoning-question-id=");
    expect(continuityHtml).toContain("Last completed: Checked the revised budget");
    expect(consequenceHtml).toContain('data-primary-action-consequence-id="action:create-draft"');
    expect(consequenceHtml).toContain(
      "Create or update a draft for review without sending it.",
    );
    expect(echoHtml).toContain("Budget is capped at $180,000");
    expect(rendered).not.toContain(OMITTED_ASSUMPTION);
    expect(rendered).not.toContain(OMITTED_QUESTION);
    expect(rendered).not.toContain(PRIVATE_RECENT_CONTEXT);
    expect(rendered).not.toContain("UNCOMPILED ASSUMPTION MUST NOT OVERRIDE THE PLAN");
  });
});

function makeSession(): WorkspaceSession {
  return {
    id: "workspace:reasoning-state",
    active: true,
    primarySurfaceId: "surface:primary",
    surfaces: [{
      id: "surface:primary",
      kind: "document",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 1,
      updatedAt: 2,
      props: {},
    }],
    currentGoal: "Prepare the launch draft",
    mode: "drafting",
    transcriptHistory: [],
    recentContext: {
      assumptionLabels: [
        "Budget is capped at $180,000",
        "budget is capped at $180,000",
        "Deadline is September 12",
        `Long explicit assumption ${"detail ".repeat(40)}`,
        "Risk review is current",
        OMITTED_ASSUMPTION,
      ],
      unresolvedQuestions: [
        "Confirm the revised budget",
        "Confirm the final recipient",
        "Confirm the delivery date",
        "Confirm the risk owner",
        OMITTED_QUESTION,
      ],
      privatePayload: PRIVATE_RECENT_CONTEXT,
    },
    debugVisible: false,
  };
}

function makeObjective(): ObjectiveFrame {
  return {
    id: "objective:launch-draft",
    kind: "draft_email",
    status: "active",
    title: "Prepare launch draft",
    userGoal: "Prepare the launch draft",
    primarySurfaceId: "surface:primary",
    activeObjectIds: ["surface:primary"],
    requiredContext: [],
    plannedActions: [{
      id: "action:create-draft",
      capabilityId: "mail.draft",
      label: "Create draft",
      requiresApproval: false,
    }],
    completedActions: [
      {
        id: "action:reviewed-scope",
        capabilityId: "mail.read",
        label: "Reviewed the launch scope",
        completedAt: 10,
      },
      {
        id: "action:checked-budget",
        capabilityId: "mail.read",
        label: "Checked the revised budget",
        completedAt: 20,
      },
    ],
    utterances: [],
    slots: {},
    createdAt: 1,
    updatedAt: 20,
  };
}

function makeAdapterOptions() {
  return {
    requestId: "request:reasoning-state",
    revision: 1,
    previousPlan: null,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional" as const,
    interruption: null,
    reducedMotion: false,
  };
}
