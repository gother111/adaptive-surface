import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextCapsuleResumeCard } from "@/components/workspace/ContextCapsuleResumeCard";
import {
  ContinuityBar,
  type WorkspaceContinuityModel,
} from "@/components/workspace/WorkspaceGrid";
import { WorkspaceSemanticEcho } from "@/components/workspace/WorkspaceSemanticEcho";
import type { ContextCapsuleV1 } from "@/context-capsules";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import type { WorkspaceSession } from "@/workspace/types";

const continuity: WorkspaceContinuityModel = {
  goal: "Choose a launch plan",
  operation: "Comparing alternatives",
  workflowStep: "Compare",
  progressLabel: "Three options",
  latestChange: null,
  morphReason: null,
  unresolvedCount: 1,
  primaryActionLabel: "Approve Plan B",
  changedSurfaceIds: [],
};

function makeCapsule(id: string, capturedAt: number, goal: string): ContextCapsuleV1 {
  return {
    version: 1,
    id,
    capturedAt,
    workspace: {
      sessionId: `workspace:${id}`,
      active: true,
      primarySurfaceId: `surface:${id}`,
      currentGoal: goal,
      mode: "reviewing",
      surfaces: [{
        id: `surface:${id}`,
        kind: "table",
        role: "primary",
        zone: "main",
        status: "active",
        createdAt: capturedAt - 2,
        updatedAt: capturedAt - 1,
      }],
    },
    semantic: {
      operation: "compare",
      planId: `plan:${id}`,
      presentationId: `surface:${id}`,
      focusedSemanticId: null,
      selectedSemanticIds: [],
    },
    continuity: {
      scopeLabels: [],
      filterLabels: [],
      assumptionLabels: [],
      unresolvedLabels: [],
      lastCompletedAction: null,
      nextIntendedAction: null,
      sourceReferences: [],
      pendingApprovalIds: [],
      reversibleHistory: [],
    },
  };
}

function makePlan(): CompiledSurfacePlanV1 {
  return {
    activeOperationLabel: "Comparing alternatives",
    goal: { id: "goal:launch", label: "Choose a launch plan" },
    actions: [{
      id: "action:approve-plan-b",
      label: "Approve Plan B",
      role: "primary",
      consequenceSummary: "Approve the selected plan.",
      capabilityRef: "plan.approve",
      referentId: "plan:b",
      controlSurfaceId: "surface:approve-plan-b",
      requiresApproval: true,
      authority: "presentation_only",
    }],
    sourceBindings: [
      { label: "Budget record", status: "available" },
      { label: "Sarah's email", status: "stale" },
      { label: "Blocked private source", status: "blocked" },
    ],
    stableAnchors: [
      { objectId: "plan:a", label: "Plan A" },
      { objectId: "plan:b", label: "Plan B" },
    ],
    selectedObjectIds: [],
  } as unknown as CompiledSurfacePlanV1;
}

function makeSession(recentContext: Record<string, unknown>): WorkspaceSession {
  return {
    id: "workspace:semantic-echo",
    active: true,
    primarySurfaceId: "surface:comparison",
    surfaces: [{
      id: "surface:comparison",
      kind: "table",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 1,
      updatedAt: 2,
      props: { privateBody: "ARBITRARY PRIVATE SURFACE PROP" },
    }],
    currentGoal: "Choose a launch plan",
    mode: "reviewing",
    transcriptHistory: [{
      id: "utterance:private",
      text: "RAW PRIVATE TRANSCRIPT",
      createdAt: 3,
    }],
    recentContext: {
      ...recentContext,
      privatePayload: "ARBITRARY PRIVATE RECENT CONTEXT",
    },
    debugVisible: false,
  };
}

describe("workspace continuity rendering", () => {
  it("renders every retained capsule newest first with one primary resume choice", () => {
    const newest = makeCapsule("newest", 30, "Choose Plan C");
    const middle = makeCapsule("middle", 20, "Review Plan B");
    const oldest = makeCapsule("oldest", 10, "Research Plan A");
    const html = renderToStaticMarkup(createElement(ContextCapsuleResumeCard, {
      capsules: [middle, oldest, newest],
      onResume: vi.fn(),
      onDiscard: vi.fn(),
      onDiscardAll: vi.fn(),
    }));

    expect(html.match(/data-resume-priority="primary"/g)).toHaveLength(1);
    expect(html.match(/data-resume-priority="secondary"/g)).toHaveLength(2);
    expect(html).toContain("Resume most recent context");
    expect(html).toContain("2 older preserved contexts");
    expect(html).toContain('aria-label="Older Context Capsules, newest first"');
    expect(html).toContain('data-context-capsule-id="newest"');
    expect(html).toContain('data-context-capsule-id="middle"');
    expect(html).toContain('data-context-capsule-id="oldest"');
    expect(html.indexOf("Choose Plan C")).toBeLessThan(html.indexOf("Review Plan B"));
    expect(html.indexOf("Review Plan B")).toBeLessThan(html.indexOf("Research Plan A"));
    expect(html).toContain('You were: comparing information for &quot;Choose Plan C&quot;.');
    expect(html).toContain('You were: comparing information for &quot;Review Plan B&quot;.');
    expect(html).toContain('You were: comparing information for &quot;Research Plan A&quot;.');
    expect(html.match(/Since then: No new changes were recorded\./g)).toHaveLength(3);
    expect(html.match(/Next: Continue from the restored surface\./g)).toHaveLength(3);
    expect(html.match(/data-discard-context-capsule-id=/g)).toHaveLength(3);
    expect(html).toContain('data-discard-all-context-capsules="true"');
  });

  it("keeps preserved contexts reachable from an active Continuity Bar and exposes automatic density", () => {
    const capsule = makeCapsule("active-history", 40, "Review the revised launch budget");
    const html = renderToStaticMarkup(createElement(ContinuityBar, {
      continuity,
      deltaSummary: null,
      density: "focus",
      automaticDensity: true,
      history: [{ id: "checkpoint-1", text: "Compared three plans", createdAt: 30 }],
      contextCapsules: [capsule],
      judgeMode: false,
      contextAvailable: false,
      inspectorAvailable: false,
      contextOpen: false,
      inspectorOpen: false,
      onDensityChange: vi.fn(),
      onDensityAuto: vi.fn(),
      onResumeContextCapsule: vi.fn(),
      onDiscardContextCapsule: vi.fn(),
      onDiscardAllContextCapsules: vi.fn(),
      onToggleContext: vi.fn(),
      onToggleInspector: vi.fn(),
    }));

    expect(html).toContain('aria-label="Automatic workspace density" aria-pressed="true"');
    expect(html).toContain('aria-label="Focus workspace density" aria-pressed="false"');
    expect(html).toContain("1 checkpoint and 1 preserved context");
    expect(html).toContain("Review the revised launch budget");
    expect(html).toContain('data-history-resume-context-capsule-id="active-history"');
    expect(html).toContain('data-history-discard-context-capsule-id="active-history"');
    expect(html).toContain("Compared three plans");
  });

  it("renders a bounded semantic echo with stable action and referent IDs", () => {
    const plan = makePlan();
    const session = makeSession({
      assumptionLabels: ["Budget is capped at $180,000", "SECOND ASSUMPTION MUST STAY HIDDEN"],
    });
    const html = renderToStaticMarkup(createElement(ContinuityBar, {
      continuity,
      deltaSummary: null,
      density: "standard",
      history: [],
      judgeMode: false,
      contextAvailable: false,
      inspectorAvailable: false,
      contextOpen: false,
      inspectorOpen: false,
      onDensityChange: vi.fn(),
      onToggleContext: vi.fn(),
      onToggleInspector: vi.fn(),
      semanticEcho: createElement(WorkspaceSemanticEcho, { plan, session }),
    }));

    expect(html).toContain('aria-label="Semantic command echo"');
    expect(html).not.toContain('aria-label="Semantic command echo" aria-live=');
    expect(html).not.toContain('role="status" aria-label="Semantic command echo"');
    expect(html).not.toContain("truncate");
    expect(html).toContain("whitespace-normal break-words");
    expect(html).toContain('data-primary-action-id="action:approve-plan-b"');
    expect(html).toContain('data-primary-referent-id="plan:b"');
    expect(html).toContain("Understood");
    expect(html).toContain("Choose a launch plan");
    expect(html).not.toContain("Comparing alternatives: Choose a launch plan");
    expect(html).toContain("Using");
    expect(html).toContain("Budget record · Sarah&#x27;s email · Plan A");
    expect(html).toContain("Assumption");
    expect(html).toContain("Budget is capped at $180,000");
    expect(html).not.toContain("Plan B</dd>");
    expect(html).not.toContain("Blocked private source");
    expect(html).not.toContain("SECOND ASSUMPTION MUST STAY HIDDEN");
    expect(html).not.toContain("RAW PRIVATE TRANSCRIPT");
    expect(html).not.toContain("ARBITRARY PRIVATE SURFACE PROP");
    expect(html).not.toContain("ARBITRARY PRIVATE RECENT CONTEXT");
  });

  it("reports when no allowlisted assumption is available", () => {
    const html = renderToStaticMarkup(createElement(WorkspaceSemanticEcho, {
      plan: makePlan(),
      session: makeSession({ assumptions: "UNSAFE FREEFORM ASSUMPTION" }),
    }));

    expect(html).toContain("none reported");
    expect(html).not.toContain("UNSAFE FREEFORM ASSUMPTION");
  });

  it("echoes one unambiguous selected semantic referent without changing action authority", () => {
    const basePlan = makePlan();
    const plan: CompiledSurfacePlanV1 = {
      ...basePlan,
      focalObjectId: "surface:comparison",
      stableAnchors: [
        {
          id: "anchor:surface:comparison",
          objectId: "surface:comparison",
          label: "Comparison workspace",
          zone: "stage",
          sourceBindingIds: [],
          preserve: ["identity", "selection", "relative_position", "source_binding"],
        },
        ...basePlan.stableAnchors,
      ],
      selectedObjectIds: ["surface:comparison", "plan:b"],
    };
    const html = renderToStaticMarkup(createElement(WorkspaceSemanticEcho, {
      plan,
      session: makeSession({}),
    }));

    expect(html).toContain('data-selected-referent-id="plan:b"');
    expect(html).toContain('data-primary-referent-id="plan:b"');
    expect(html).toContain("Plan B · Budget record · Sarah&#x27;s email");

    const ambiguous = renderToStaticMarkup(createElement(WorkspaceSemanticEcho, {
      plan: { ...plan, selectedObjectIds: ["surface:comparison", "plan:a", "plan:b"] },
      session: makeSession({}),
    }));
    expect(ambiguous).not.toContain("data-selected-referent-id=");

    const focalOnly = renderToStaticMarkup(createElement(WorkspaceSemanticEcho, {
      plan: { ...plan, selectedObjectIds: ["surface:comparison"] },
      session: makeSession({}),
    }));
    expect(focalOnly).not.toContain("data-selected-referent-id=");
  });
});
