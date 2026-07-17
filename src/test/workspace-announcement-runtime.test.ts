import { describe, expect, it } from "vitest";
import {
  composeWorkspaceAnnouncement,
  deriveFoundationAnnouncementCandidates,
  resolveWorkspacePoliteAnnouncement,
  resolveWorkspaceCognitiveAnnouncement,
  resolveWorkspaceCognitiveAnnouncementState,
  resolveWorkspaceCognitiveTransitionKey,
  type WorkspaceAnnouncementCandidate,
} from "@/components/workspace/workspace-announcement-runtime";
import { resolveWorkspaceDisclosureRuntime } from "@/components/workspace/workspace-disclosure-runtime";
import type { SurfaceInstance } from "@/workspace/types";
import {
  createWorkspaceSurfaceDeltaKey,
  deriveWorkspaceDelta,
  resolveCompilerAnnouncementEvent,
  resolveWorkspacePoliteAnnouncementTransition,
  workspaceDeltaScopeMatches,
} from "@/components/workspace/WorkspaceGrid";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";

describe("workspace announcement runtime", () => {
  it("orders, deduplicates, and bounds one atomic workspace announcement", () => {
    const longClause = `Foundation ${"detail ".repeat(40)}`;
    const candidates: WorkspaceAnnouncementCandidate[] = [
      { id: "low:2", message: longClause, priority: "low", order: 3 },
      { id: "medium", message: "Workspace changed", priority: "medium", order: 1 },
      { id: "high", message: "Clarification required", priority: "high", order: 0 },
      { id: "duplicate", message: "workspace changed.", priority: "low", order: 2 },
      { id: "fourth", message: "Fourth clause is not announced", priority: "low", order: 4 },
    ];

    const announcement = composeWorkspaceAnnouncement(candidates);
    expect(announcement).not.toBeNull();
    expect(announcement?.startsWith("Clarification required. Workspace changed.")).toBe(true);
    expect(announcement?.match(/Workspace changed\./gi)).toHaveLength(1);
    expect(announcement).not.toContain("Fourth clause");
    expect(announcement!.length).toBeLessThanOrEqual(420);
  });

  it("announces only app-authored zone and status labels from Foundation surfaces", () => {
    const previous = foundationSurface("source", {
      title: "PRIVATE MAIL SUBJECT",
      status: "loading",
      summary: "PRIVATE DOMAIN SUMMARY",
      body: "PRIVATE BODY",
      error: "PRIVATE ERROR",
      detail: { secret: "PRIVATE DETAIL" },
      items: [{ secret: "PRIVATE ITEM" }],
      arbitrary: "PRIVATE ARBITRARY VALUE",
    });
    const semanticallyUnchanged = {
      ...previous,
      updatedAt: 2,
      props: {
        ...previous.props,
        body: "CHANGED PRIVATE BODY",
        arbitrary: "CHANGED PRIVATE ARBITRARY VALUE",
      },
    };
    expect(deriveFoundationAnnouncementCandidates([previous], [semanticallyUnchanged])).toEqual([]);
    expect(deriveWorkspaceDelta([previous], [semanticallyUnchanged])).toMatchObject({
      summary: "Workspace updated: 1 changed.",
      announcementSummary: null,
      foundationAnnouncements: [],
    });

    const changed = {
      ...semanticallyUnchanged,
      updatedAt: 3,
      props: {
        ...semanticallyUnchanged.props,
        status: "available",
        summary: "Five verified sources are ready.",
      },
    };
    const candidates = deriveFoundationAnnouncementCandidates([previous], [changed]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.message).toBe("Context surface: Available.");
    const serialized = JSON.stringify(candidates);
    expect(serialized).not.toContain("PRIVATE");
    expect(serialized).not.toContain("MAIL SUBJECT");
    expect(serialized).not.toContain("DOMAIN SUMMARY");
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("arbitrary");
    expect(deriveWorkspaceDelta([previous], [changed]).announcementSummary)
      .toBe("Workspace updated: 1 changed.");
  });

  it("announces reappearance while treating hidden or collapsed same-ID surfaces as present", () => {
    const active = foundationSurface("brief", {
      status: "available",
      summary: "The brief is ready.",
    });
    const hidden = { ...active, status: "hidden" as const, updatedAt: 2 };
    expect(deriveFoundationAnnouncementCandidates([active], [hidden])).toEqual([]);
    expect(deriveFoundationAnnouncementCandidates([hidden], [active])[0]?.message)
      .toBe("Focus surface: Available.");

    const collapsed = { ...active, status: "collapsed" as const, updatedAt: 3 };
    expect(deriveFoundationAnnouncementCandidates([], [collapsed])).toEqual([]);
    expect(deriveFoundationAnnouncementCandidates([active], [collapsed])).toEqual([]);

    expect(deriveFoundationAnnouncementCandidates([active], [])[0]?.message)
      .toBe("Focus surface left the workspace.");

    const untyped = {
      ...active,
      id: "not-foundation",
      props: { title: "Untyped", status: "available", summary: "No adapter contract." },
    };
    expect(deriveFoundationAnnouncementCandidates([], [untyped])).toEqual([]);
  });

  it("keeps blocking Foundation failures ahead of lower-priority workspace updates", () => {
    const previous = [
      foundationSurface("source", { status: "loading" }),
      foundationSurface("brief", { status: "loading" }),
    ];
    const next = [
      foundationSurface("source", { status: "permission_error" }, 2),
      foundationSurface("brief", { status: "available" }, 2),
    ];
    const candidates = deriveFoundationAnnouncementCandidates(previous, next);

    expect(candidates.find((candidate) => candidate.message.includes("Permission error"))?.priority)
      .toBe("high");
    expect(composeWorkspaceAnnouncement([
      { id: "cognitive", message: "Clarification required", priority: "high", order: 0 },
      { id: "delta", message: "Workspace changed", priority: "medium", order: 1 },
      ...candidates,
    ])).toBe(
      "Clarification required. Context surface: Permission error. Workspace changed.",
    );
  });

  it("combines compiler state and two simultaneous Foundation updates in one bounded message", () => {
    const emptyDisclosure = resolveWorkspaceDisclosureRuntime(null);
    const previous = [
      foundationSurface("source", { status: "loading", summary: "Retrieving sources." }),
      foundationSurface("brief", { status: "loading", summary: "Waiting for sources." }),
    ];
    const next = [
      foundationSurface("source", { status: "available", summary: "Sources ready." }, 2),
      foundationSurface("brief", { status: "available", summary: "Brief ready." }, 2),
    ];
    const announcement = resolveWorkspacePoliteAnnouncement({
      deltaSummary: "Workspace updated: 2 changed.",
      disclosure: emptyDisclosure,
      foundationCandidates: deriveFoundationAnnouncementCandidates(previous, next),
    });

    expect(announcement).toBe(
      "Workspace updated: 2 changed. Context surface: Available. Focus surface: Available.",
    );
  });

  it("prioritizes cognitive categories before lower-priority delta and Foundation copy", () => {
    const disclosure = {
      ...resolveWorkspaceDisclosureRuntime(null),
      relationshipFocusUnresolved: true,
      blockingSources: [
        { id: "private-source-one" },
        { id: "private-source-two" },
      ],
      adaptations: {
        ...resolveWorkspaceDisclosureRuntime(null).adaptations,
        askBranchChoice: true,
      },
    } as ReturnType<typeof resolveWorkspaceDisclosureRuntime>;
    const announcement = resolveWorkspacePoliteAnnouncement({
      deltaSummary: "One semantic change.",
      disclosure,
      foundationCandidates: [{
        id: "foundation:one",
        message: "Brief: Available.",
        priority: "low",
        order: 2,
      }],
    });

    expect(announcement?.startsWith("Interpretation uncertain.")).toBe(true);
    expect(announcement).toContain("Relationship focus unresolved.");
    expect(announcement).toContain("2 sources need attention.");
    expect(announcement).not.toContain("One semantic change.");
    expect(announcement).not.toContain("Brief: Available.");
    expect(announcement).not.toContain("private-source");
  });

  it("announces stale and completed transitions without speaking their domain labels", () => {
    const empty = resolveWorkspaceDisclosureRuntime(null);
    const message = resolveWorkspaceCognitiveAnnouncement({
      ...empty,
      staleSources: [{ id: "PRIVATE SOURCE ID", label: "PRIVATE SOURCE LABEL" }],
      completedActions: [{ id: "PRIVATE ACTION ID", label: "PRIVATE ACTION LABEL" }],
    } as ReturnType<typeof resolveWorkspaceDisclosureRuntime>);

    expect(message).toContain("1 stale source needs review.");
    expect(message).toContain("A completed action was recorded.");
    expect(message).not.toContain("PRIVATE");
  });

  it("gives repeated generic stale and completed copy distinct internal transition keys", () => {
    const empty = resolveWorkspaceDisclosureRuntime(null);
    const first = {
      ...empty,
      staleSources: [staleSource("source-one", "2026-07-17T00:00:01.000Z")],
      completedActions: [{ id: "action-one", label: "PRIVATE ACTION ONE", completedAt: 1 }],
    } satisfies ReturnType<typeof resolveWorkspaceDisclosureRuntime>;
    const second = {
      ...empty,
      staleSources: [staleSource("source-two", "2026-07-17T00:00:02.000Z")],
      completedActions: [{ id: "action-two", label: "PRIVATE ACTION TWO", completedAt: 2 }],
    } satisfies ReturnType<typeof resolveWorkspaceDisclosureRuntime>;

    expect(resolveWorkspaceCognitiveAnnouncement(first))
      .toBe(resolveWorkspaceCognitiveAnnouncement(second));
    expect(resolveWorkspaceCognitiveTransitionKey(first))
      .not.toBe(resolveWorkspaceCognitiveTransitionKey(second));
  });

  it("coalesces one simultaneous compiler and Foundation update into one transition", () => {
    const disclosure = resolveWorkspaceDisclosureRuntime(null);
    const previousSurfaces = [
      foundationSurface("source", { status: "loading" }),
      foundationSurface("brief", { status: "loading" }),
    ];
    const nextSurfaces = [
      foundationSurface("source", { status: "available" }, 2),
      foundationSurface("brief", { status: "available" }, 2),
    ];
    const baseline = {
      sessionId: "session-one",
      acceptedSessionId: "session-one",
      surfaces: previousSurfaces,
      surfaceKey: createWorkspaceSurfaceDeltaKey(previousSurfaces),
      compilerEventKey: "plan-one",
      ...cognitiveBaseline(disclosure),
    };
    const transition = resolveWorkspacePoliteAnnouncementTransition({
      previous: baseline,
      sessionId: "session-one",
      acceptedSessionId: "session-one",
      surfaces: nextSurfaces,
      presentSurfaceIds: nextSurfaces.map((surface) => surface.id),
      compilerEventKey: "plan-two",
      compilerSummary: "Recommendation changed.",
      disclosureRuntime: disclosure,
    });

    expect(transition.hasTransition).toBe(true);
    expect(transition.message).toBe(
      "Recommendation changed. Context surface: Available. Focus surface: Available.",
    );

    const settled = resolveWorkspacePoliteAnnouncementTransition({
      previous: {
        ...baseline,
        surfaces: nextSurfaces,
        surfaceKey: transition.surfaceKey,
        compilerEventKey: "plan-two",
        cognitiveTransitionKey: transition.cognitiveTransitionKey,
        cognitiveCategoryKeys: transition.cognitiveCategoryKeys,
      },
      sessionId: "session-one",
      acceptedSessionId: "session-one",
      surfaces: nextSurfaces,
      presentSurfaceIds: nextSurfaces.map((surface) => surface.id),
      compilerEventKey: "plan-two",
      compilerSummary: "Recommendation changed.",
      disclosureRuntime: disclosure,
    });
    expect(settled).toMatchObject({
      hasTransition: false,
      message: null,
      transitionKey: null,
    });
  });

  it("suppresses the prior session synchronously", () => {
    const disclosure = resolveWorkspaceDisclosureRuntime(null);
    const surfaces = [foundationSurface("brief", { status: "available" })];
    const transition = resolveWorkspacePoliteAnnouncementTransition({
      previous: {
        sessionId: "old-session",
        acceptedSessionId: "old-session",
        surfaces,
        surfaceKey: createWorkspaceSurfaceDeltaKey(surfaces),
        compilerEventKey: "old-plan",
        ...cognitiveBaseline(disclosure),
      },
      sessionId: "new-session",
      acceptedSessionId: "old-session",
      surfaces,
      presentSurfaceIds: surfaces.map((surface) => surface.id),
      compilerEventKey: "new-plan",
      compilerSummary: "PRIVATE OLD SESSION SUMMARY",
      disclosureRuntime: disclosure,
    });

    expect(transition).toMatchObject({
      scopedToSession: false,
      hasTransition: false,
      message: null,
      transitionKey: null,
    });
  });

  it("does not compare frozen accepted surfaces across an authoritative session handoff", () => {
    const disclosure = resolveWorkspaceDisclosureRuntime(null);
    const oldSurfaces = [foundationSurface("brief", { status: "available" })];
    const newSurfaces = [foundationSurface("source", { status: "available" })];
    const baseline = {
      sessionId: "old-session",
      acceptedSessionId: "old-session",
      surfaces: oldSurfaces,
      surfaceKey: createWorkspaceSurfaceDeltaKey(oldSurfaces),
      compilerEventKey: null,
      ...cognitiveBaseline(disclosure),
    };
    const frozen = resolveWorkspacePoliteAnnouncementTransition({
      previous: baseline,
      sessionId: "new-session",
      acceptedSessionId: "old-session",
      surfaces: oldSurfaces,
      presentSurfaceIds: newSurfaces.map((surface) => surface.id),
      compilerEventKey: null,
      compilerSummary: null,
      disclosureRuntime: disclosure,
    });
    expect(frozen).toMatchObject({ scopedToSession: false, hasTransition: false, message: null });

    const caughtUp = resolveWorkspacePoliteAnnouncementTransition({
      previous: {
        ...baseline,
        sessionId: "new-session",
        acceptedSessionId: "old-session",
      },
      sessionId: "new-session",
      acceptedSessionId: "new-session",
      surfaces: newSurfaces,
      presentSurfaceIds: newSurfaces.map((surface) => surface.id),
      compilerEventKey: null,
      compilerSummary: null,
      disclosureRuntime: disclosure,
    });
    expect(caughtUp).toMatchObject({ scopedToSession: false, hasTransition: false, message: null });
    expect(workspaceDeltaScopeMatches({
      baselineSessionId: "new-session",
      baselineAcceptedSessionId: "old-session",
      sessionId: "new-session",
      acceptedSessionId: "new-session",
    })).toBe(false);
    expect(workspaceDeltaScopeMatches({
      baselineSessionId: "new-session",
      baselineAcceptedSessionId: "new-session",
      sessionId: "new-session",
      acceptedSessionId: "new-session",
    })).toBe(true);
  });

  it("does not replay persistent domain copy for a presentation-only compiler revision", () => {
    const presentationOnly = {
      planId: "plan-density",
      delta: {
        changed: true,
        summary: "One semantic change.",
        recommendationChanged: false,
        items: [{ field: "density" }],
      },
    } as unknown as CompiledSurfacePlanV1;
    const semantic = {
      planId: "plan-goal",
      delta: {
        changed: true,
        summary: "One semantic change.",
        recommendationChanged: false,
        items: [{ field: "goal.label" }],
      },
    } as unknown as CompiledSurfacePlanV1;

    expect(resolveCompilerAnnouncementEvent(presentationOnly)).toBeNull();
    expect(resolveCompilerAnnouncementEvent(semantic)).toEqual({
      key: "plan-goal:semantic-delta",
      summary: "1 semantic change.",
    });
  });

  it("consumes a resolved cognitive warning as a null-message clearing transition", () => {
    const clear = resolveWorkspaceDisclosureRuntime(null);
    const warning = {
      ...clear,
      relationshipFocusUnresolved: true,
    } satisfies ReturnType<typeof resolveWorkspaceDisclosureRuntime>;
    const surfaces: SurfaceInstance[] = [];
    const transition = resolveWorkspacePoliteAnnouncementTransition({
      previous: {
        sessionId: "session-one",
        acceptedSessionId: "session-one",
        surfaces,
        surfaceKey: createWorkspaceSurfaceDeltaKey(surfaces),
        compilerEventKey: null,
        ...cognitiveBaseline(warning),
      },
      sessionId: "session-one",
      acceptedSessionId: "session-one",
      surfaces,
      presentSurfaceIds: [],
      compilerEventKey: null,
      compilerSummary: null,
      disclosureRuntime: clear,
    });

    expect(transition).toMatchObject({
      scopedToSession: true,
      hasTransition: true,
      message: null,
    });
  });

  it("announces a newly completed event instead of repeating unchanged earlier warnings", () => {
    const empty = resolveWorkspaceDisclosureRuntime(null);
    const existingWarnings = {
      ...empty,
      relationshipFocusUnresolved: true,
      blockingSources: [staleSource("blocking-source", "2026-07-17T00:00:01.000Z")],
      adaptations: {
        ...empty.adaptations,
        askBranchChoice: true,
      },
    } satisfies ReturnType<typeof resolveWorkspaceDisclosureRuntime>;
    const withCompletion = {
      ...existingWarnings,
      completedActions: [{ id: "new-action", label: "PRIVATE ACTION", completedAt: 2 }],
    } satisfies ReturnType<typeof resolveWorkspaceDisclosureRuntime>;
    const surfaces: SurfaceInstance[] = [];
    const transition = resolveWorkspacePoliteAnnouncementTransition({
      previous: {
        sessionId: "session-one",
        acceptedSessionId: "session-one",
        surfaces,
        surfaceKey: createWorkspaceSurfaceDeltaKey(surfaces),
        compilerEventKey: null,
        ...cognitiveBaseline(existingWarnings),
      },
      sessionId: "session-one",
      acceptedSessionId: "session-one",
      surfaces,
      presentSurfaceIds: [],
      compilerEventKey: null,
      compilerSummary: null,
      disclosureRuntime: withCompletion,
    });

    expect(transition.message).toBe("A completed action was recorded.");
    expect(transition.message).not.toContain("PRIVATE");
    expect(transition.message).not.toContain("Interpretation uncertain");
    expect(transition.message).not.toContain("source needs attention");
  });

  it("does not describe a hidden same-ID Foundation surface as leaving", () => {
    const active = foundationSurface("brief", { status: "available" });
    const delta = deriveWorkspaceDelta([active], [], [active.id]);

    expect(delta.foundationAnnouncements).toEqual([]);
    expect(JSON.stringify(delta)).not.toContain("left the workspace");
  });

  it("keys fresh protected-snapshot arrays by stable semantic state", () => {
    const surface = foundationSurface("source", {
      title: "PRIVATE SUBJECT",
      status: "loading",
      summary: "PRIVATE SUMMARY",
    });
    const clonedWithChangedPrivateContent = {
      ...surface,
      props: {
        ...surface.props,
        title: "DIFFERENT PRIVATE SUBJECT",
        summary: "DIFFERENT PRIVATE SUMMARY",
      },
    };
    expect(createWorkspaceSurfaceDeltaKey([surface]))
      .toBe(createWorkspaceSurfaceDeltaKey([clonedWithChangedPrivateContent]));

    const safeStatusChanged = {
      ...clonedWithChangedPrivateContent,
      props: { ...clonedWithChangedPrivateContent.props, status: "available" },
    };
    expect(createWorkspaceSurfaceDeltaKey([surface]))
      .not.toBe(createWorkspaceSurfaceDeltaKey([safeStatusChanged]));
  });
});

function foundationSurface(
  id: string,
  props: Record<string, unknown>,
  updatedAt = 1,
): SurfaceInstance {
  return {
    id: `foundation:${id}`,
    kind: "document",
    role: id === "brief" ? "primary" : "supporting",
    zone: id === "brief" ? "main" : "leftRail",
    status: "active",
    createdAt: 1,
    updatedAt,
    props: {
      title: id === "brief" ? "Brief" : "Source set",
      command: "read_only_fixture",
      adapter: "fixture",
      ...props,
    },
  };
}

function staleSource(id: string, updatedAt: string) {
  return {
    id,
    kind: "local_file" as const,
    label: "PRIVATE SOURCE LABEL",
    objectIds: ["PRIVATE OBJECT ID"],
    status: "stale" as const,
    provenanceSummary: "PRIVATE PROVENANCE",
    declaredDisclosure: "inspection" as const,
    effectiveDisclosure: "supporting" as const,
    promotionReason: "stale" as const,
    updatedAt,
  };
}

function cognitiveBaseline(
  model: ReturnType<typeof resolveWorkspaceDisclosureRuntime>,
) {
  const state = resolveWorkspaceCognitiveAnnouncementState(model);
  return {
    cognitiveTransitionKey: state.transitionKey,
    cognitiveCategoryKeys: state.keys,
  };
}
