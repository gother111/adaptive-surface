import { describe, expect, it } from "vitest";
import { findDecisionBriefGroundingIssues } from "@/project-catchup/contracts";
import {
  FICTIONAL_DEMO_EVIDENCE,
  FICTIONAL_DEMO_REQUEST,
} from "@/project-catchup/fixtures/fictional-demo-project";
import {
  PROJECT_CATCHUP_DEMO_TIMING_MS,
  buildProjectCatchUpDecisionBrief,
  createFictionalDemoInitialWorkspaceSession,
  createFictionalDemoWorkspaceFrames,
  createFictionalDemoWorkspaceSession,
  isProjectCatchUpJudgeMode,
  resolveProjectCatchUpJudgeDirection,
} from "@/project-catchup/judge-workspace";

describe("Project Catch-up judge workspace", () => {
  it("builds a grounded deterministic brief", () => {
    const first = buildProjectCatchUpDecisionBrief(
      FICTIONAL_DEMO_REQUEST,
      FICTIONAL_DEMO_EVIDENCE,
    );
    const second = buildProjectCatchUpDecisionBrief(
      FICTIONAL_DEMO_REQUEST,
      FICTIONAL_DEMO_EVIDENCE,
    );

    expect(first).toEqual(second);
    expect(findDecisionBriefGroundingIssues(first, FICTIONAL_DEMO_EVIDENCE)).toEqual([]);
    expect(first.conflicts[0]?.summary).toContain("Friday, July 17, 2026");
    expect(first.conflicts[0]?.summary).toContain("Monday, July 20, 2026");
    expect(first.decisions.length).toBeGreaterThan(0);
    expect(first.missingEvidence[0]?.summary).toContain("no response has arrived");
    expect(first.nextAction?.grounding).toBe("inference");
  });

  it("creates two allowlisted surfaces with stable roles and full synthetic evidence", () => {
    const session = createFictionalDemoWorkspaceSession();
    expect(session).not.toBeNull();
    if (!session) return;

    expect(session).toEqual(createFictionalDemoWorkspaceSession());
    expect(JSON.parse(JSON.stringify(session))).toEqual(session);
    expect(session.primarySurfaceId).toBe(FICTIONAL_DEMO_REQUEST.surfaceIds.brief);
    expect(session.surfaces).toHaveLength(2);
    expect(session.surfaces).toEqual([
      expect.objectContaining({
        id: FICTIONAL_DEMO_REQUEST.surfaceIds.sources,
        kind: "document",
        role: "supporting",
        zone: "leftRail",
      }),
      expect.objectContaining({
        id: FICTIONAL_DEMO_REQUEST.surfaceIds.brief,
        kind: "document",
        role: "primary",
        zone: "main",
      }),
    ]);

    const sourceItems = session.surfaces[0]?.props.items;
    expect(Array.isArray(sourceItems) ? sourceItems : []).toHaveLength(
      FICTIONAL_DEMO_EVIDENCE.items.length,
    );
    expect(session.surfaces.every((surface) => surface.props.didOpenExternalApp === false)).toBe(true);

    const serialized = JSON.stringify(session);
    expect(serialized).toContain("Fictional demonstration data");
    expect(serialized).toContain("Evidence:");
    expect(serialized).toContain("Origin: fixture://demo-project/mail/launch-date");
    expect(serialized).toContain("2026-07-14 07:20 UTC");
    expect(serialized).toContain("Sources: Launch date confirmation requested (mail)");
    expect(serialized).toContain("Grounding: inference");
    expect(serialized).not.toMatch(/\/Users\//);
    expect(serialized).not.toMatch(/Project Aurora/i);
  });

  it("builds deterministic progressive frames without changing semantic surface identity", () => {
    const frames = createFictionalDemoWorkspaceFrames();
    expect(frames).not.toBeNull();
    if (!frames) return;

    expect(frames.map((frame) => [frame.phase, frame.delayMs])).toEqual([
      ["skeleton", 0],
      ["retrieving", PROJECT_CATCHUP_DEMO_TIMING_MS.retrieving],
      ["synthesizing", PROJECT_CATCHUP_DEMO_TIMING_MS.synthesizing],
      ["brief", PROJECT_CATCHUP_DEMO_TIMING_MS.brief],
    ]);
    expect(createFictionalDemoInitialWorkspaceSession()).toEqual(frames[0]?.session);

    const surfaceIds = frames.map((frame) => frame.session.surfaces.map((surface) => surface.id));
    expect(surfaceIds.every((ids) => JSON.stringify(ids) === JSON.stringify(surfaceIds[0]))).toBe(true);
    expect(new Set(frames.map((frame) => frame.session.id))).toEqual(
      new Set(["workspace-session-project-catchup-demo"]),
    );

    const sourceCounts = frames.map((frame) => {
      const items = frame.session.surfaces[0]?.props.items;
      return Array.isArray(items) ? items.length : 0;
    });
    expect(sourceCounts).toEqual([0, 3, 5, 5]);
    for (const frame of frames.slice(1)) {
      const items = frame.session.surfaces.flatMap((surface) =>
        Array.isArray(surface.props.items) ? surface.props.items : [],
      );
      expect(items.every((item) => typeof item.id === "string")).toBe(true);
    }
    expect(frames[1]?.session.surfaces[0]?.props.detail).toMatchObject({
      coverage: "mail: 2/2 · calendar: 1/1 · file: 0/1 · browser: 0/1",
    });
    expect(frames[2]?.session.surfaces[0]?.props.status).toBe("available");
    expect(frames[2]?.session.surfaces[1]?.props.status).toBe("loading");
    expect(frames[3]?.session.surfaces[1]?.props.status).toBe("available");
    expect(frames[0]?.session.recentContext).not.toHaveProperty("projectCatchUpBrief");
    expect(frames[3]?.session.recentContext).toHaveProperty("projectCatchUpBrief");
  });

  it("never substitutes Demo Project evidence for another named project", () => {
    expect(createFictionalDemoWorkspaceSession("Catch me up on Sample Project today.")).toBeNull();
  });

  it("never substitutes today's fixture for another time window or requested action", () => {
    expect(createFictionalDemoWorkspaceSession("Catch me up on Demo Project last week.")).toBeNull();
    expect(createFictionalDemoWorkspaceSession("Catch me up on Demo Project this week.")).toBeNull();
    expect(
      createFictionalDemoWorkspaceSession(
        "Catch me up on Demo Project today, and remind me tomorrow.",
      ),
    ).toBeNull();
  });

  it("recognizes only the explicit browser judge query", () => {
    expect(isProjectCatchUpJudgeMode("?judge=project-catchup")).toBe(true);
    expect(isProjectCatchUpJudgeMode("?judge=1")).toBe(false);
    expect(isProjectCatchUpJudgeMode("")).toBe(false);
  });

  it("resolves RTL only inside the explicit judge route", () => {
    expect(resolveProjectCatchUpJudgeDirection("?judge=project-catchup&direction=rtl")).toBe("rtl");
    expect(resolveProjectCatchUpJudgeDirection("?judge=project-catchup&direction=ltr")).toBe("ltr");
    expect(resolveProjectCatchUpJudgeDirection("?direction=rtl")).toBe("ltr");
  });
});
