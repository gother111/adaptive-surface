import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  selectWorkspaceRepresentation,
  workspaceRepresentationRegistry,
} from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

const firstEvent = {
  id: "event:planning",
  title: "Launch <script>alert(1)</script> planning",
  calendarName: "Work",
  startAt: "2026-07-16T08:00:00Z",
  endAt: "2026-07-16T08:30:00Z",
  location: "Room <Alpha>",
  notes: "INSPECTION_ONLY_PRIVATE_NOTES",
};

const secondEvent = {
  id: "event:review",
  title: "Budget review",
  calendarName: "Work",
  startAt: "2026-07-16T10:00:00Z",
  endAt: "2026-07-16T11:00:00Z",
  location: null,
  notes: null,
};

function makeCalendarSurface(
  overrides: Partial<SurfaceInstance> = {},
  props: Record<string, unknown> = {},
): SurfaceInstance {
  return {
    id: "foundation-calendar_day",
    kind: "calendar_day",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 1,
    updatedAt: 2,
    props: {
      title: "Today's calendar",
      status: "available",
      command: "show today's calendar",
      adapter: "load_calendar_events",
      summary: "2 real Calendar events loaded.",
      items: [firstEvent, secondEvent],
      ...props,
    },
    ...overrides,
  };
}

function compileCalendarPlan(surface = makeCalendarSurface()): CompiledSurfacePlanV1 {
  const session: WorkspaceSession = {
    id: "workspace:calendar-sequence",
    active: true,
    primarySurfaceId: surface.id,
    surfaces: [surface],
    currentGoal: "Review today's schedule",
    mode: "idle",
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };

  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: "request:calendar-sequence",
    revision: 1,
    previousPlan: null,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: "new",
    reducedMotion: false,
  }));
}

describe("compiled calendar sequence flow", () => {
  it("binds the real focal calendar-day contract to an ordered read-only sequence", () => {
    const surface = makeCalendarSurface();
    const plan = compileCalendarPlan(surface);
    const selected = selectWorkspaceRepresentation(surface, plan);

    expect(plan.cognitiveGrammar).toBe("sequence");
    expect(plan.representation.kind).toBe("sequence_flow");
    expect(workspaceRepresentationRegistry.sequence_flow?.rendererId).toBe(
      "compiled_sequence_flow",
    );
    expect(selected).toMatchObject({
      representationKind: "sequence_flow",
      rendererId: "compiled_sequence_flow",
      model: {
        surfaceId: surface.id,
        steps: [
          { id: firstEvent.id, startAt: firstEvent.startAt },
          { id: secondEvent.id, startAt: secondEvent.startAt },
        ],
      },
    });

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    expect(html).toContain('data-compiler-representation="sequence_flow"');
    expect(html).toContain('data-workspace-representation-renderer="compiled_sequence_flow"');
    expect(html).toContain('data-semantic-id="event:planning" data-sequence-index="0"');
    expect(html).toContain('data-semantic-id="event:review" data-sequence-index="1"');
    expect(html.indexOf("event:planning")).toBeLessThan(html.indexOf("event:review"));
    expect(html).toContain('dateTime="2026-07-16T08:00:00Z"');
    expect(html).toContain("Launch &lt;script&gt;alert(1)&lt;/script&gt; planning");
    expect(html).toContain("Room &lt;Alpha&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("INSPECTION_ONLY_PRIVATE_NOTES");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
  });

  it("keeps source event IDs stable when visible event details change", () => {
    const initialSurface = makeCalendarSurface();
    const updatedSurface = makeCalendarSurface({}, {
      items: [
        { ...firstEvent, title: "Updated planning title", location: "Room Beta" },
        secondEvent,
      ],
    });
    const initial = selectWorkspaceRepresentation(initialSurface, compileCalendarPlan(initialSurface));
    const updated = selectWorkspaceRepresentation(updatedSurface, compileCalendarPlan(updatedSurface));

    if (initial?.rendererId !== "compiled_sequence_flow" || updated?.rendererId !== "compiled_sequence_flow") {
      throw new Error("Expected both Calendar surfaces to use the sequence renderer.");
    }
    expect(initial.model.steps.map((step) => step.id)).toEqual(["event:planning", "event:review"]);
    expect(updated.model.steps.map((step) => step.id)).toEqual(["event:planning", "event:review"]);
    expect(updated.model.steps[0]).toMatchObject({
      title: "Updated planning title",
      location: "Room Beta",
    });
  });

  it("fails closed instead of sorting, coercing, truncating, or accepting unknown event fields", () => {
    const invalidProps: Record<string, unknown>[] = [
      { adapter: "calendar_guess" },
      { status: "loading" },
      { items: [] },
      { items: [firstEvent, { ...secondEvent, id: firstEvent.id }] },
      { items: [secondEvent, firstEvent] },
      { items: [{ ...firstEvent, startAt: "tomorrow morning" }] },
      { items: [{ ...firstEvent, endAt: "2026-07-16T07:00:00Z" }] },
      { items: [{ ...firstEvent, copiedContent: "untyped" }] },
      { items: Array.from({ length: 31 }, (_, index) => ({
        ...firstEvent,
        id: `event:${index}`,
        startAt: `2026-07-${String(index + 1).padStart(2, "0")}T08:00:00Z`,
      })) },
    ];

    for (const props of invalidProps) {
      const surface = makeCalendarSurface({}, props);
      expect(selectWorkspaceRepresentation(surface, compileCalendarPlan(surface))).toBeNull();
    }

    const validSurface = makeCalendarSurface();
    const plan = compileCalendarPlan(validSurface);
    expect(selectWorkspaceRepresentation(
      validSurface,
      { ...plan, focalObjectId: "surface:other" },
    )).toBeNull();
    expect(selectWorkspaceRepresentation(
      makeCalendarSurface({ status: "collapsed" }),
      plan,
    )).toBeNull();

    const malformedSurface = makeCalendarSurface({}, { items: [secondEvent, firstEvent] });
    const fallbackHtml = renderToStaticMarkup(
      renderWorkspaceSurfaceForPlan(malformedSurface, compileCalendarPlan(malformedSurface)),
    );
    expect(fallbackHtml).toContain("Today&#x27;s calendar");
    expect(fallbackHtml).not.toContain("data-workspace-representation-renderer");
  });
});
