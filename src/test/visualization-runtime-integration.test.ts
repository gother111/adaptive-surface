import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SurfaceStage } from "@/components/app/SurfaceStage";
import { initialSurfaces, surfaceMetas } from "@/lib/surface-fixtures";
import type { SurfaceBlueprint } from "@/surface-engine/blueprint";
import { isKnownComponentType, isSurfaceBlueprint } from "@/surface-engine/validation";
import {
  syntheticVisualizationFixtures,
  VisualizationCard,
  VISUALIZATION_KINDS,
} from "@/visualizations";
import { VisualizationToolboxSurface } from "@/surfaces/visualization-toolbox/VisualizationToolboxSurface";

describe("visualization surface integration", () => {
  it("allowlists typed visualization nodes in the production blueprint runtime", () => {
    const spec = syntheticVisualizationFixtures.metric;
    expect(spec).toBeDefined();

    const blueprint: SurfaceBlueprint = {
      id: "fixture:visualization-runtime",
      kind: "visualization",
      title: "Visualization fixture",
      subtitle: "Synthetic test data",
      mode: "stable",
      layout: { type: "single_column" },
      components: [
        {
          id: "visualization:primary",
          type: "data_visualization",
          role: "primary_work_object",
          props: {
            spec,
            size: "standard",
          },
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    expect(isKnownComponentType("data_visualization")).toBe(true);
    expect(isSurfaceBlueprint(blueprint)).toBe(true);
  });

  it("exposes the deterministic toolbox through the normal surface registry", () => {
    expect(surfaceMetas.find((surface) => surface.id === "visualization-toolbox")).toMatchObject({
      kind: "visualization_toolbox",
      title: "Visualization Toolbox",
    });
    expect(initialSurfaces.find((surface) => surface.id === "visualization-toolbox")).toMatchObject({
      kind: "visualization_toolbox",
      streamStatus: "complete",
    });
  });

  it("keeps nested toolbox content labelled without creating a second main landmark", () => {
    const markup = renderToStaticMarkup(createElement(VisualizationToolboxSurface));

    expect(markup).not.toContain("<main");
    expect(markup).toContain('aria-labelledby="visualization-toolbox-title"');
    expect(markup).toContain('id="visualization-toolbox-title"');
  });

  it("gives standalone surfaces exactly one labelled main landmark", () => {
    const toolbox = initialSurfaces.find((surface) => surface.id === "visualization-toolbox");
    if (!toolbox) throw new Error("Missing visualization toolbox fixture.");

    const markup = renderToStaticMarkup(createElement(SurfaceStage, { surface: toolbox }));

    expect(markup.match(/<main\b/g)).toHaveLength(1);
    expect(markup).toContain('aria-label="Adaptive Surface content"');
    expect(markup).toContain('aria-labelledby="visualization-toolbox-title"');
  });

  it("server-renders every allowlisted visualization without arbitrary runtime markup", () => {
    for (const kind of VISUALIZATION_KINDS) {
      const spec = syntheticVisualizationFixtures[kind];
      const markup = renderToStaticMarkup(createElement(VisualizationCard, { spec }));

      expect(markup, kind).toContain(`data-visualization-kind="${kind}"`);
      expect(markup, kind).toContain("<svg");
      expect(markup, kind).not.toContain("<script");
      expect(markup, kind).not.toContain("foreignObject");
    }
  });
});
