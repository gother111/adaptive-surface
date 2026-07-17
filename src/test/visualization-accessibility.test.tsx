import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  getVisualizationMarkIds,
  resolveNextVisualizationMarkId,
  syntheticVisualizationFixtures,
  validateVisualizationSpec,
  VisualizationCard,
  VISUALIZATION_KINDS,
} from "@/visualizations";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const visualizationStylesPath = resolve(repoRoot, "src/visualizations/visualizations.css");

describe("visualization accessibility contract", () => {
  it("fails closed to static chart semantics when selection is not explicitly bound", () => {
    for (const kind of VISUALIZATION_KINDS) {
      const spec = syntheticVisualizationFixtures[kind];
      const markup = renderToStaticMarkup(createElement(VisualizationCard, {
        spec,
        selectedId: getVisualizationMarkIds(spec)[0] ?? null,
      }));

      expect(markup, kind).toContain('data-interactive="false"');
      expect(markup, kind).not.toContain('role="button"');
      expect(markup, kind).not.toContain("tabindex=");
    }
  });

  it("uses one roving Tab stop when a chart has an explicit selection binding", () => {
    const spec = syntheticVisualizationFixtures.line_area;
    const markIds = getVisualizationMarkIds(spec);
    const markup = renderToStaticMarkup(createElement(VisualizationCard, {
      spec,
      onSelectionChange: () => undefined,
    }));

    expect(markup).toContain('data-interactive="true"');
    expect(markup.match(/role="button"/g)).toHaveLength(markIds.length);
    expect(markup.match(/tabindex="0"/g)).toHaveLength(1);
    expect(markup.match(/tabindex="-1"/g)).toHaveLength(markIds.length - 1);
    expect(markup).toContain("Use the arrow keys to move between chart marks");
  });

  it("moves through the stable mark order with Arrow, Home, and End keys", () => {
    const ids = getVisualizationMarkIds(syntheticVisualizationFixtures.line_area);
    expect(ids).toEqual(["line:target", "line:delivered", "line:reviewed"]);
    expect(resolveNextVisualizationMarkId(ids, ids[0]!, "ArrowRight")).toBe(ids[1]);
    expect(resolveNextVisualizationMarkId(ids, ids[0]!, "ArrowLeft")).toBe(ids[2]);
    expect(resolveNextVisualizationMarkId(ids, ids[1]!, "ArrowDown")).toBe(ids[2]);
    expect(resolveNextVisualizationMarkId(ids, ids[1]!, "ArrowUp")).toBe(ids[0]);
    expect(resolveNextVisualizationMarkId(ids, ids[1]!, "Home")).toBe(ids[0]);
    expect(resolveNextVisualizationMarkId(ids, ids[1]!, "End")).toBe(ids[2]);
    expect(resolveNextVisualizationMarkId(ids, ids[1]!, "Tab")).toBeNull();
  });

  it("renders every retained time-series point in a bounded, non-focusable HTML table", () => {
    const lineSpec = syntheticVisualizationFixtures.line_area;
    const lineRowCount = lineSpec.data.series.reduce((sum, series) => sum + series.values.length, 0);
    const lineMarkup = renderToStaticMarkup(createElement(VisualizationCard, { spec: lineSpec }));
    expect(lineMarkup).toContain(`${lineSpec.title} time-series values`);
    expect(lineMarkup).toContain(`data-row-count="${lineRowCount}"`);
    expect(lineMarkup.match(/<tbody><tr/g)).toHaveLength(1);
    expect(lineMarkup.match(/<tr>/g)).toHaveLength(lineRowCount + 1);
    expect(lineMarkup).toContain("Delivered");
    expect(lineMarkup).toContain("Reviewed");
    expect(lineMarkup).not.toContain("tabindex=");

    const metricSpec = syntheticVisualizationFixtures.metric;
    const metricRowCount = metricSpec.data.trend?.length ?? 0;
    const metricMarkup = renderToStaticMarkup(createElement(VisualizationCard, { spec: metricSpec }));
    expect(metricMarkup).toContain(`${metricSpec.title} trend values`);
    expect(metricMarkup).toContain(`data-row-count="${metricRowCount}"`);
    expect(metricMarkup.match(/<tr>/g)).toHaveLength(metricRowCount + 1);
    expect(metricMarkup).not.toContain("tabindex=");
  });

  it("keeps accessible time-series and relationship detail bounded at the typed input boundary", () => {
    const metric = syntheticVisualizationFixtures.metric;
    const oversizedMetric = {
      ...metric,
      data: {
        ...metric.data,
        trend: Array.from({ length: 65 }, (_, index) => ({
          id: `metric:oversized:${index}`,
          label: `P${index + 1}`,
          value: index,
        })),
      },
    };
    expect(validateVisualizationSpec(oversizedMetric).errors)
      .toContain("spec.data.trend must contain 2 to 64 items");

    const network = syntheticVisualizationFixtures.network;
    const oversizedNetwork = {
      ...network,
      data: {
        ...network.data,
        edges: Array.from({ length: 81 }, (_, index) => ({
          id: `edge:oversized:${index}`,
          sourceId: network.data.nodes[0]!.id,
          targetId: network.data.nodes[1]!.id,
        })),
      },
    };
    expect(validateVisualizationSpec(oversizedNetwork).errors)
      .toContain("spec.data.edges must contain 1 to 80 items");
  });

  it("renders every retained network edge as a named, non-focusable relationship row", () => {
    const spec = syntheticVisualizationFixtures.network;
    const markup = renderToStaticMarkup(createElement(VisualizationCard, { spec }));

    expect(markup).toContain(`${spec.title} network relationships`);
    expect(markup).toContain(`data-row-count="${spec.data.edges.length}"`);
    expect(markup.match(/<tr>/g)).toHaveLength(spec.data.edges.length + 1);
    expect(markup).toContain("Project brief");
    expect(markup).toContain("Notes");
    expect(markup).toContain("Connects to");
    expect(markup).not.toContain("tabindex=");
  });

  it("renders a capped, reflowing HTML key-value summary for narrow cards", () => {
    const spec = syntheticVisualizationFixtures.heatmap;
    const markup = renderToStaticMarkup(createElement(VisualizationCard, { spec }));

    expect(markup).toContain('class="viz-mobile-summary"');
    expect(markup).toContain(`data-total-items="${spec.data.cells.length}"`);
    expect(markup).toContain(`Showing 6 of ${spec.data.cells.length} values.`);
    expect(markup).toContain("Key values");
  });

  it("keeps provenance in reflowing HTML outside the SVG chart", () => {
    const spec = syntheticVisualizationFixtures.line_area;
    const markup = renderToStaticMarkup(createElement(VisualizationCard, { spec }));
    const svgEnd = markup.indexOf("</svg>");
    const sourceStart = markup.indexOf('class="viz-source"');

    expect(sourceStart).toBeGreaterThan(svgEnd);
    expect(markup).toContain("Synthetic workspace sample");
    expect(markup).toContain('dateTime="2026-07-15T10:00:00.000Z"');
    expect(markup).toContain("Illustrative values for interface preview only");
  });

  it("preserves strong chart text roles and adds visible reference/forced-colors states", () => {
    const styles = readFileSync(visualizationStylesPath, "utf8");

    expect(styles).toContain("--viz-accent-text: var(--accent);");
    expect(styles).toContain("--viz-chart-label-strong: var(--text-primary);");
    expect(styles).toMatch(/\.viz-reference-label\s*{\s*fill: var\(--viz-chart-label-strong\);/);
    expect(styles).toContain('.viz-selectable:focus-visible .viz-reference-line');
    expect(styles).toContain('.viz-mark[data-selected="true"] .viz-reference-line');
    expect(styles).toContain("@media (forced-colors: active)");
    expect(styles).toContain("stroke: Highlight;");
    expect(styles).toContain(".viz-data-equivalent");
    expect(styles).toMatch(/@container \(max-width: 440px\)[\s\S]*?\.viz-mobile-summary\s*{[\s\S]*?display: block;/);
  });
});
