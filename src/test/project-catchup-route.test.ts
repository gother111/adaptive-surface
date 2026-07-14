import { describe, expect, it } from "vitest";
import { parseProjectCatchUpIntent } from "@/project-catchup/route";
import { normalizeProjectTopicKey } from "@/project-catchup/surface-ids";

const NOW = new Date(2026, 6, 14, 12, 0, 0, 0);

describe("Project Catch-up bounded route", () => {
  it("retains an explicit fictional topic and today's bounded window", () => {
    const request = parseProjectCatchUpIntent(
      "Catch me up on Demo Project from today, identify what changed and what needs my decision.",
      NOW,
    );

    expect(request).toMatchObject({
      schemaVersion: 1,
      mode: "demo",
      synthetic: true,
      topic: {
        label: "Demo Project",
        key: normalizeProjectTopicKey("Demo Project"),
      },
      timeWindow: {
        kind: "relative",
        startMs: new Date(2026, 6, 14, 0, 0, 0, 0).getTime(),
        endMs: NOW.getTime(),
        label: "today",
      },
    });
  });

  it("reuses the existing since-yesterday catch-up window", () => {
    const request = parseProjectCatchUpIntent(
      "Catch me up on Sample Project since yesterday.",
      NOW,
    );

    expect(request?.timeWindow).toEqual({
      kind: "relative",
      startMs: new Date(2026, 6, 13, 0, 0, 0, 0).getTime(),
      endMs: NOW.getTime(),
      label: "yesterday",
    });
  });

  it("turns compound follow-ons into inert typed proposals in source order", () => {
    const request = parseProjectCatchUpIntent(
      "Catch me up on Demo Project from today, then draft the response and remind me to follow up Friday.",
      NOW,
    );

    expect(request?.actionProposals).toEqual([
      expect.objectContaining({
        kind: "draft_reply",
        requiresApproval: false,
        status: "proposed",
      }),
      expect.objectContaining({
        kind: "create_reminder",
        requiresApproval: true,
        status: "proposed",
        payload: expect.objectContaining({
          title: "Follow up on Demo Project",
          dueAt: "2026-07-17 10:00",
          timingText: "friday",
        }),
      }),
    ]);
  });

  it("leaves actions without a date unresolved rather than inventing one", () => {
    const request = parseProjectCatchUpIntent(
      "Catch me up on Demo Project and remind me to follow up.",
      NOW,
    );

    expect(request?.topic.label).toBe("Demo Project");
    expect(request?.actionProposals[0]).toMatchObject({
      kind: "create_reminder",
      payload: {
        dueAt: null,
        timingText: null,
      },
    });
  });

  it("supports a second fictional topic with the same contract shape", () => {
    const first = parseProjectCatchUpIntent("What changed on Demo Project this week?", NOW);
    const second = parseProjectCatchUpIntent("What changed on Sample Project this week?", NOW);

    expect(first?.topic.key).toBe(normalizeProjectTopicKey("Demo Project"));
    expect(second?.topic.key).toBe(normalizeProjectTopicKey("Sample Project"));
    expect(first?.requestedSections).toEqual(second?.requestedSections);
    expect(Object.keys(first?.surfaceIds ?? {})).toEqual(Object.keys(second?.surfaceIds ?? {}));
  });

  it("removes every supported time phrase from the explicit project topic", () => {
    const morning = parseProjectCatchUpIntent(
      "Catch me up on Demo Project this morning.",
      NOW,
    );
    const month = parseProjectCatchUpIntent(
      "Catch me up on Demo Project during July 2026.",
      NOW,
    );

    expect(morning?.topic.label).toBe("Demo Project");
    expect(morning?.timeWindow.label).toBe("this morning");
    expect(month?.topic.label).toBe("Demo Project");
    expect(month?.timeWindow).toMatchObject({ kind: "range", label: "july 2026" });
  });

  it("accepts explicit project names that contain connector words", () => {
    const request = parseProjectCatchUpIntent(
      "Could you please catch me up on Google Drive Migration this week?",
      NOW,
    );

    expect(request?.topic).toEqual({
      label: "Google Drive Migration",
      key: normalizeProjectTopicKey("Google Drive Migration"),
    });
  });

  it("preserves generic catch-up, reminder, and app-specific routes", () => {
    expect(parseProjectCatchUpIntent("Catch me up", NOW)).toBeNull();
    expect(parseProjectCatchUpIntent("Recent changes", NOW)).toBeNull();
    expect(parseProjectCatchUpIntent("Catch me up on my email", NOW)).toBeNull();
    expect(parseProjectCatchUpIntent("Create a reminder to follow up Friday", NOW)).toBeNull();
    expect(parseProjectCatchUpIntent("Show today's calendar", NOW)).toBeNull();
    expect(parseProjectCatchUpIntent("Show Google Drive files", NOW)).toBeNull();
  });

  it("is deterministic and can be explicitly selected for live mode", () => {
    const utterance = "Catch me up on Demo Project from today, then draft the reply.";
    expect(parseProjectCatchUpIntent(utterance, NOW)).toEqual(
      parseProjectCatchUpIntent(utterance, NOW),
    );
    expect(parseProjectCatchUpIntent(utterance, NOW, "live")).toMatchObject({
      mode: "live",
      synthetic: false,
    });
  });
});
