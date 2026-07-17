import { describe, expect, it } from "vitest";
import { applyObjectiveRouting } from "@/objectives/objective-reducer";
import { getActiveObjective } from "@/objectives/objective-memory";
import { routeUtteranceToObjectiveFrame } from "@/objectives/objective-router";
import type { ObjectiveFrame } from "@/objectives/objective-types";

function routeSequence(utterances: string[]) {
  let objectives: ObjectiveFrame[] = [];
  let activeObjectiveId: string | null = null;
  const decisions = [];

  for (const utterance of utterances) {
    const decision = routeUtteranceToObjectiveFrame(utterance, getActiveObjective(objectives, activeObjectiveId), objectives);
    const update = applyObjectiveRouting(objectives, activeObjectiveId, decision, utterance);
    objectives = update.objectives;
    activeObjectiveId = update.activeObjectiveId;
    decisions.push(decision);
  }

  return { objectives, activeObjective: getActiveObjective(objectives, activeObjectiveId), decisions };
}

describe("objective router", () => {
  it("creates an unknown fallback objective when no objective is active", () => {
    const { activeObjective, objectives, decisions } = routeSequence(["Maybe later."]);
    expect(objectives).toHaveLength(1);
    expect(activeObjective?.kind).toBe("unknown");
    expect(decisions[0].route).toBe("unknown");
  });

  it("does not create an unknown approval objective when nothing is active", () => {
    const { activeObjective, objectives, decisions } = routeSequence(["Send it."]);
    expect(objectives).toHaveLength(0);
    expect(activeObjective).toBeNull();
    expect(decisions[0].route).toBe("request_approval");
  });

  it("creates a concrete approval objective when nothing is active", () => {
    const { activeObjective, objectives, decisions } = routeSequence(["Create event tomorrow."]);
    expect(objectives).toHaveLength(1);
    expect(activeObjective?.kind).toBe("schedule_meeting");
    expect(activeObjective?.status).toBe("needs_approval");
    expect(decisions[0].route).toBe("request_approval");
  });

  it("creates an email draft objective", () => {
    const { activeObjective } = routeSequence(["Write an email to Jacob."]);
    expect(activeObjective?.kind).toBe("draft_email");
  });

  it("classifies the deterministic sample-table request as exact-value analysis", () => {
    const { activeObjective, decisions } = routeSequence(["Show a table."]);

    expect(decisions[0]).toMatchObject({
      route: "create_new_objective",
      objectiveKind: "analyze_file_or_table",
      confidence: 0.85,
    });
    expect(activeObjective?.kind).toBe("analyze_file_or_table");
    expect(activeObjective?.requiredContext).toEqual([expect.objectContaining({
      source: "files",
      status: "missing",
    })]);
  });

  it("returns to an evidence-bound table objective and keeps repeated inspection idempotent", () => {
    const routed = routeSequence([
      "Show a table.",
      "Write an email to Jacob.",
    ]);
    const tableObjective = routed.objectives.find((objective) => (
      objective.kind === "analyze_file_or_table"
    ));
    if (!tableObjective || !routed.activeObjective) {
      throw new Error("Expected table and email objectives.");
    }
    const switchDecision = routeUtteranceToObjectiveFrame(
      "Inspect the table.",
      routed.activeObjective,
      routed.objectives,
      { referencedObjectiveId: tableObjective.id },
    );
    const switched = applyObjectiveRouting(
      routed.objectives,
      routed.activeObjective.id,
      switchDecision,
      "Inspect the table.",
    );
    const activeTableObjective = getActiveObjective(switched.objectives, switched.activeObjectiveId);
    const repeatDecision = routeUtteranceToObjectiveFrame(
      "Inspect the table.",
      activeTableObjective,
      switched.objectives,
      { referencedObjectiveId: tableObjective.id },
    );
    const repeated = applyObjectiveRouting(
      switched.objectives,
      switched.activeObjectiveId,
      repeatDecision,
      "Inspect the table.",
    );

    expect(switchDecision).toMatchObject({
      route: "switch_to_previous_objective",
      objectiveKind: "analyze_file_or_table",
      confidence: 0.92,
      targetObjectiveId: tableObjective.id,
    });
    expect(repeatDecision).toMatchObject({
      route: "continue_current_objective",
      objectiveKind: "analyze_file_or_table",
      targetObjectiveId: tableObjective.id,
    });
    expect(repeatDecision.requestedContext).toEqual([]);
    expect(repeated.objectives).toHaveLength(2);
    expect(repeated.activeObjectiveId).toBe(tableObjective.id);
  });

  it("does not invent rendered-table evidence from wording alone", () => {
    const standalone = routeUtteranceToObjectiveFrame("Inspect the table.", null, []);
    const routed = routeSequence([
      "Analyze report.csv.",
      "Write an email to Jacob.",
    ]);
    const afterCsv = routeUtteranceToObjectiveFrame(
      "Inspect the table.",
      routed.activeObjective,
      routed.objectives,
    );

    expect(standalone).toMatchObject({
      route: "create_new_objective",
      objectiveKind: "analyze_file_or_table",
      requestedContext: [expect.objectContaining({ source: "files", status: "missing" })],
    });
    expect(afterCsv).toMatchObject({
      route: "create_new_objective",
      objectiveKind: "analyze_file_or_table",
    });
    expect(afterCsv.targetObjectiveId).toBeUndefined();
  });

  it("creates a read-only Mail comparison objective without a surface-create action", () => {
    const { activeObjective, decisions } = routeSequence([
      "Compare today's Mail action groups.",
    ]);

    expect(decisions[0]).toMatchObject({
      route: "create_new_objective",
      objectiveKind: "compare_mail_action_groups",
    });
    expect(activeObjective).toMatchObject({
      kind: "compare_mail_action_groups",
      title: "Compare Mail action groups",
      plannedActions: [],
      requiredContext: [{ source: "mail" }],
    });
  });

  it("keeps a Mail-supported launch decision in the generic comparison objective", () => {
    const { activeObjective, decisions } = routeSequence([
      "Compare our three launch plans using cost, deadline, risk, and Sarah's latest email.",
    ]);

    expect(decisions[0]).toMatchObject({
      route: "create_new_objective",
      objectiveKind: "compare_options",
    });
    expect(activeObjective?.kind).toBe("compare_options");
  });

  it("lets explicit reply and quick-note wrappers dominate their embedded payload words", () => {
    expect(routeSequence([
      "Write back on the latest message with this: the new layout is approved.",
    ]).activeObjective?.kind).toBe("reply_to_email");
    expect(routeSequence([
      "Keep a written record that the draft is ready for comments.",
    ]).activeObjective?.kind).toBe("quick_note");
  });

  it("continues the same email objective", () => {
    const { objectives, activeObjective, decisions } = routeSequence([
      "Write an email to Jacob.",
      "Also mention that I watched his talk.",
    ]);
    expect(objectives).toHaveLength(1);
    expect(activeObjective?.kind).toBe("draft_email");
    expect(decisions[1].route).toBe("continue_current_objective");
  });

  it("refines the current email objective", () => {
    const { objectives, decisions } = routeSequence(["Write an email to Jacob.", "Make it shorter."]);
    expect(objectives).toHaveLength(1);
    expect(decisions[1].route).toBe("refine_current_objective");
  });

  it("adds calendar as supporting context for an active email", () => {
    const { activeObjective, decisions } = routeSequence([
      "Write an email to Jacob.",
      "Show my calendar.",
    ]);
    expect(activeObjective?.kind).toBe("draft_email");
    expect(decisions[1].route).toBe("add_supporting_context");
  });

  it("treats source mentions as supporting context instead of new objectives", () => {
    const { activeObjective, decisions } = routeSequence([
      "Write an email to Jacob.",
      "Include that from the notes.",
      "Use my calendar but keep the draft open.",
    ]);
    expect(activeObjective?.kind).toBe("draft_email");
    expect(decisions[1].route).toBe("add_supporting_context");
    expect(decisions[2].route).toBe("add_supporting_context");
  });

  it("does not treat negative approval wording as approval", () => {
    const { decisions } = routeSequence(["Write an email to Jacob.", "Approve nothing."]);
    expect(decisions[1].route).not.toBe("request_approval");
  });

  it("switches back to a previous email objective", () => {
    const { activeObjective, decisions } = routeSequence([
      "Write an email to Jacob.",
      "Open calendar instead.",
      "Go back to the email.",
    ]);
    expect(activeObjective?.kind).toBe("draft_email");
    expect(decisions[2].route).toBe("switch_to_previous_objective");
  });

  it("switches back to a completed objective without duplicating it", () => {
    const { activeObjective, objectives, decisions } = routeSequence([
      "Write an email to Jacob.",
      "Close this.",
      "Go back to the email.",
    ]);
    expect(objectives).toHaveLength(1);
    expect(activeObjective?.kind).toBe("draft_email");
    expect(activeObjective?.status).toBe("active");
    expect(decisions[2].route).toBe("switch_to_previous_objective");
  });

  it("closes the active objective", () => {
    const { activeObjective, decisions } = routeSequence(["Write an email to Jacob.", "Close this."]);
    expect(activeObjective).toBeNull();
    expect(decisions[1].route).toBe("complete_objective");
  });
});
