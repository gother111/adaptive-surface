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
