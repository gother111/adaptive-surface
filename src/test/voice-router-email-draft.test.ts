import { describe, expect, it } from "vitest";
import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";

describe("workspace voice router email drafts", () => {
  it("opens a bare email draft without inventing body content", () => {
    const session = createInitialWorkspaceSession();
    const action = routeVoiceAction(session, "write an email to Jacob");
    const next = applyWorkspacePatches(session, routedActionToPatches(session, action, "write an email to Jacob"));
    const draft = next.surfaces.find((surface) => surface.kind === "email_draft");

    expect(draft?.props.to).toBe("Jacob");
    expect(String(draft?.props.body)).toContain("Tell me what this email should say.");
    expect(String(draft?.props.body)).not.toContain("An Jacob.");
  });

  it.each([
    ["a weekday", "write an email to Jacob saying Friday still works"],
    ["a calendar mention", "write an email to Jacob saying I checked my calendar"],
    ["a notes mention", "write an email to Jacob saying I checked my notes"],
  ])("does not invent provenance from %s", (_label, utterance) => {
    const session = createInitialWorkspaceSession();
    const action = routeVoiceAction(session, utterance);
    const next = applyWorkspacePatches(session, routedActionToPatches(session, action, utterance));
    const draft = next.surfaces.find((surface) => surface.kind === "email_draft");

    expect(draft).toBeDefined();
    expect(draft?.props).not.toHaveProperty("sourceChips");
  });

  it("binds bare continue to the current primary surface without creating or executing an action", () => {
    const initial = createInitialWorkspaceSession();
    const created = routeVoiceAction(initial, "write an email to Jacob");
    const session = applyWorkspacePatches(
      initial,
      routedActionToPatches(initial, created, "write an email to Jacob"),
    );
    const action = routeVoiceAction(session, "continue");
    const next = applyWorkspacePatches(session, routedActionToPatches(session, action, "continue"));

    expect(action).toEqual({
      kind: "focus_existing_surface",
      targetSurfaceId: session.primarySurfaceId,
      instruction: "continue",
    });
    expect(next.primarySurfaceId).toBe(session.primarySurfaceId);
    expect(next.surfaces.map((surface) => surface.id)).toEqual(session.surfaces.map((surface) => surface.id));
    expect(next.surfaces[0]?.props).toEqual(session.surfaces[0]?.props);
    expect(next.transcriptHistory[0]?.text).toBe("continue");
  });
});
