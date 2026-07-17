import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  SurfaceBlueprint,
  SurfaceDisclosureTier,
  SurfaceNode,
  SurfaceNodeRole,
} from "@/surface-engine/blueprint";
import {
  getSurfaceNodeDisclosureLabel,
  MAX_SURFACE_DISCLOSURE_LABEL_LENGTH,
  resolveSurfaceNodeDisclosureTier,
} from "@/surface-engine/disclosure";
import { SurfaceRuntime } from "@/surface-engine/surface-runtime";
import { isSurfaceBlueprint, sanitizeSurfacePatch } from "@/surface-engine/validation";
import { syntheticVisualizationFixtures } from "@/visualizations";

vi.mock("motion/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("motion/react")>();
  return { ...actual, useReducedMotion: () => true };
});

describe("surface-engine disclosure contract", () => {
  it("renders all four explicit tiers with inspection one action away and ambient quiet", () => {
    const nodes: SurfaceNode[] = (["essential", "supporting", "inspection", "ambient"] as const).map((tier) =>
      createInsightNode(`node:${tier}`, {
        disclosure: tier,
        name: `${tier} information`,
      }),
    );
    const html = renderSurface(nodes);

    for (const tier of ["essential", "supporting", "inspection", "ambient"] satisfies SurfaceDisclosureTier[]) {
      expect(html).toContain(`data-disclosure-tier="${tier}"`);
    }

    expect(html.match(/<details/g)).toHaveLength(1);
    expect(html).toMatch(/<details[^>]*data-disclosure-tier="inspection"[^>]*data-disclosure-behavior="one-action"/);
    expect(html).not.toMatch(/<details[^>]*\sopen(?:=|>)/);
    expect(html).toContain('aria-label="Inspect inspection information"');
    expect(html).toContain('data-disclosure-tier="essential" data-disclosure-behavior="immediate"');
    expect(html).toContain('data-disclosure-tier="supporting" data-disclosure-behavior="immediate"');
    expect(html).toMatch(/data-disclosure-tier="ambient"[^>]*aria-live="off"/);
    expect(html).not.toContain('aria-live="assertive"');
    expect(html).not.toContain("transition:");
  });

  it("suppresses descendant live semantics under ambient disclosure only", () => {
    const emptyMetric = {
      ...syntheticVisualizationFixtures.metric,
      status: "empty" as const,
    };
    const visualizationNode: SurfaceNode<"data_visualization"> = {
      id: "visualization:status",
      type: "data_visualization",
      disclosure: "supporting",
      props: { spec: emptyMetric },
    };
    const frame = (disclosure: "ambient" | "supporting"): SurfaceNode<"surface_frame"> => ({
      id: `frame:${disclosure}`,
      type: "surface_frame",
      disclosure,
      streaming: true,
      props: { statusLabel: "Refreshing evidence" },
      children: [visualizationNode],
    });

    const ambientHtml = renderSurface([frame("ambient")]);
    expect(ambientHtml).toMatch(/data-disclosure-tier="ambient"[^>]*aria-live="off"/);
    expect(ambientHtml).not.toContain('aria-live="polite"');
    expect(ambientHtml).not.toContain('role="status"');

    const supportingHtml = renderSurface([frame("supporting")]);
    expect(supportingHtml).toContain('aria-live="polite"');
    expect(supportingHtml).toContain('role="status"');
  });

  it("resolves legacy roles deterministically and leaves unclassified content supporting", () => {
    const roles: Array<[SurfaceNodeRole | undefined, SurfaceDisclosureTier]> = [
      ["primary_work_object", "essential"],
      ["supporting_context", "supporting"],
      ["source_preview", "inspection"],
      ["control", "essential"],
      ["annotation", "inspection"],
      ["approval", "essential"],
      ["ambient_status", "ambient"],
      [undefined, "supporting"],
    ];

    expect(roles.map(([role]) => resolveSurfaceNodeDisclosureTier({ role }))).toEqual(
      roles.map(([, tier]) => tier),
    );
    expect(resolveSurfaceNodeDisclosureTier({ role: "ambient_status", disclosure: "essential" })).toBe("essential");

    const html = renderSurface([
      createInsightNode("legacy:source", { role: "source_preview" }),
      createInsightNode("legacy:ambient", { role: "ambient_status" }),
      createInsightNode("legacy:unclassified"),
    ]);
    expect(html).toContain('data-disclosure-tier="inspection"');
    expect(html).toContain('aria-label="Inspect source details"');
    expect(html).toMatch(/data-disclosure-tier="ambient"[^>]*aria-live="off"/);
    expect(html).toContain('data-disclosure-tier="supporting" data-disclosure-behavior="immediate"');
  });

  it("keeps primary, control, and approval nodes visible even if marked for inspection", () => {
    const html = renderSurface(
      (["primary_work_object", "control", "approval"] as const).map((role) =>
        createInsightNode(`protected:${role}`, { role, disclosure: "inspection" }),
      ),
    );

    expect(html).not.toContain("<details");
    expect(html.match(/data-disclosure-tier="inspection"/g)).toHaveLength(3);
    expect(html.match(/data-disclosure-behavior="always-visible-safety-role"/g)).toHaveLength(3);
  });

  it("uses a bounded semantic summary label without exposing inspection body text", () => {
    const label = getSurfaceNodeDisclosureLabel({
      name: `Finance assumptions ${"detail ".repeat(30)}`,
      role: "annotation",
    });

    expect(label).toHaveLength(MAX_SURFACE_DISCLOSURE_LABEL_LENGTH);
    expect(label).toMatch(/^Inspect Finance assumptions/);
    expect(label.endsWith("…")).toBe(true);
    expect(label).not.toMatch(/\s{2,}/);

    const html = renderSurface([
      createInsightNode("inspection:private", {
        disclosure: "inspection",
        name: "Finance assumptions",
        props: {
          title: "Restricted evidence",
          body: "Private source passage stays inside the closed disclosure.",
        },
      }),
    ]);
    const summary = html.match(/<summary[^>]*>(.*?)<\/summary>/)?.[0] ?? "";
    expect(summary).toContain("Inspect Finance assumptions");
    expect(summary).not.toContain("Private source passage");
  });

  it("rejects invalid explicit values and renders a visible schema failure", () => {
    const malformedNode = {
      ...createInsightNode("invalid:tier"),
      disclosure: "concealed",
    } as unknown as SurfaceNode;
    const malformed = createBlueprint([
      createInsightNode("invalid:parent", { children: [malformedNode] }),
    ]) as unknown;

    expect(isSurfaceBlueprint(malformed)).toBe(false);
    expect(sanitizeSurfacePatch({
      op: "add_component",
      node: {
        ...createInsightNode("invalid:patch"),
        disclosure: "concealed",
      },
    })).toBeNull();

    const html = renderToStaticMarkup(createElement(SurfaceRuntime, {
      blueprint: malformed as SurfaceBlueprint,
    }));
    expect(html).toContain("Surface could not be rendered safely");
    expect(html).toContain("did not match the approved runtime schema");
    expect(html).not.toContain("Visible fixture content");
  });

  it("keeps unsupported component failures visible even when inspection was requested", () => {
    const unsupportedNode = {
      ...createInsightNode("unsupported:inspection", { disclosure: "inspection" }),
      type: "unapproved_component",
    } as unknown as SurfaceNode;
    const blueprint = createBlueprint([unsupportedNode]);

    expect(isSurfaceBlueprint(blueprint)).toBe(true);
    const html = renderToStaticMarkup(createElement(SurfaceRuntime, { blueprint }));
    expect(html).toContain("Unsupported surface component");
    expect(html).toContain("unapproved_component");
    expect(html).toContain('data-disclosure-tier="inspection"');
    expect(html).toContain('data-disclosure-behavior="invalid-visible"');
    expect(html).not.toContain("<details");
  });

  it("preserves spatial geometry and focus wrappers while reduced motion disables layout travel", () => {
    const node = createInsightNode("spatial:supporting", {
      disclosure: "supporting",
      geometry: { x: 12, y: 18, width: 320, height: 180, zIndex: 4 },
      interaction: { selectable: true, focusable: true },
    });
    const blueprint = createBlueprint([node], { type: "spatial_canvas", width: 900, height: 600 });
    blueprint.context = {
      metadata: {
        focusedNodeId: node.id,
        selectedNodeId: node.id,
      },
    };

    const html = renderToStaticMarkup(createElement(SurfaceRuntime, {
      blueprint,
      surfaceId: "surface:spatial",
    }));

    expect(html).toContain('data-motion-path="instant"');
    expect(html).toContain("left:12px");
    expect(html).toContain("top:18px");
    expect(html).toContain("width:320px");
    expect(html).toContain("height:180px");
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('class="contents" data-disclosure-tier="supporting"');
    expect(html).not.toContain("transition:");
  });
});

function createInsightNode(
  id: string,
  overrides: Partial<SurfaceNode<"insight_card">> = {},
): SurfaceNode<"insight_card"> {
  return {
    id,
    type: "insight_card",
    props: {
      title: "Disclosure fixture",
      body: "Visible fixture content",
    },
    ...overrides,
  };
}

function createBlueprint(
  nodes: SurfaceNode[],
  layout: SurfaceBlueprint["layout"] = { type: "single_column" },
): SurfaceBlueprint {
  return {
    id: "fixture:surface-disclosure",
    kind: "disclosure_fixture",
    title: "Disclosure fixture",
    mode: "stable",
    layout,
    components: nodes,
    createdAt: 1,
    updatedAt: 1,
  };
}

function renderSurface(nodes: SurfaceNode[]) {
  return renderToStaticMarkup(createElement(SurfaceRuntime, {
    blueprint: createBlueprint(nodes),
  }));
}
