import { describe, expect, it } from "vitest";
import { buildSurfaceDraft } from "@/intent/surface-draft";
import type { IntentDetection } from "@/intent/types";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import {
  createVoiceDraftWorkspaceSession,
  VOICE_DRAFT_WORKSPACE_SURFACE_ID,
} from "@/workspace/voice-draft-workspace";
import type { SurfaceInstance } from "@/workspace/types";

function intent(overrides: Partial<IntentDetection> = {}): IntentDetection {
  return {
    intent: "research_mode",
    confidence: 0.82,
    title: "Research launch evidence",
    surfaceKind: "research",
    topic: "launch evidence",
    slots: { entities: [], actionWords: ["research"], correction: false },
    rationale: "Research language requests an evidence workspace.",
    ...overrides,
  };
}

describe("voice draft workspace projection", () => {
  it("routes a new partial through one stable cognitive workspace without mutating the source session", () => {
    const source = createInitialWorkspaceSession();
    const activeIntent = intent();
    const first = createVoiceDraftWorkspaceSession(
      source,
      buildSurfaceDraft(activeIntent, "research launch"),
      activeIntent,
      "research launch",
    );
    const second = createVoiceDraftWorkspaceSession(
      source,
      buildSurfaceDraft(activeIntent, "research launch evidence"),
      activeIntent,
      "research launch evidence",
    );

    expect(source).toEqual(createInitialWorkspaceSession());
    expect(first).toMatchObject({
      id: source.id,
      active: true,
      primarySurfaceId: VOICE_DRAFT_WORKSPACE_SURFACE_ID,
      currentGoal: "Research launch evidence",
      mode: "researching",
    });
    expect(first.surfaces).toHaveLength(1);
    expect(first.surfaces[0]).toMatchObject({
      id: VOICE_DRAFT_WORKSPACE_SURFACE_ID,
      kind: "document",
      role: "primary",
      zone: "main",
      props: {
        status: "loading",
        command: "Live voice interpretation",
        adapter: "voice_workspace_projection_v1",
        body: "research launch",
      },
    });
    expect(second.surfaces[0]?.id).toBe(first.surfaces[0]?.id);
    expect(second.surfaces[0]?.createdAt).toBe(first.surfaces[0]?.createdAt);
    expect(second.surfaces[0]?.updatedAt).toBeGreaterThan(first.surfaces[0]?.updatedAt ?? 0);
  });

  it("keeps existing work primary and presents the partial as adjacent support", () => {
    const primary: SurfaceInstance = {
      id: "surface:comparison",
      kind: "table",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 1,
      updatedAt: 2,
      props: { title: "Launch comparison", columns: ["Plan"], rows: [] },
    };
    const source = {
      ...createInitialWorkspaceSession(),
      active: true,
      primarySurfaceId: primary.id,
      surfaces: [primary],
      currentGoal: "Choose a launch plan",
      mode: "reviewing" as const,
    };
    const activeIntent = intent({
      intent: "comparison_table",
      title: "Refine launch comparison",
      surfaceKind: "comparison",
    });

    const projected = createVoiceDraftWorkspaceSession(
      source,
      buildSurfaceDraft(activeIntent, "compare with risk"),
      activeIntent,
      "compare with risk",
    );

    expect(projected.primarySurfaceId).toBe(primary.id);
    expect(projected.currentGoal).toBe(source.currentGoal);
    expect(projected.mode).toBe(source.mode);
    expect(projected.surfaces.find((surface) => surface.id === VOICE_DRAFT_WORKSPACE_SURFACE_ID)).toMatchObject({
      role: "supporting",
      zone: "rightRail",
    });
    expect(projected.surfaces.find((surface) => surface.id === primary.id)).toBe(primary);
  });

  it("bounds visible partial text and promises no action from interim speech", () => {
    const activeIntent = intent();
    const longPartial = "x".repeat(600);
    const projected = createVoiceDraftWorkspaceSession(
      createInitialWorkspaceSession(),
      buildSurfaceDraft(activeIntent, longPartial),
      activeIntent,
      longPartial,
    );
    const skeleton = projected.surfaces[0]!;
    const body = skeleton.props.body;

    expect(typeof body).toBe("string");
    expect((body as string).length).toBe(480);
    expect(body).toMatch(/…$/);
    expect(skeleton.props.suggestedNextAction).toContain("No action will run");
    expect(projected.transcriptHistory).toEqual([]);
  });
});
