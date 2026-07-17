import { describe, expect, it } from "vitest";
import {
  COLOR_ROLES,
  SCHEMATIC_MAP_REGIONS,
  SCHEMATIC_REGION_GEOMETRY,
  VIEWBOX_BY_SIZE,
  VISUALIZATION_KINDS,
  VISUALIZATION_SIZES,
  assertVisualizationSpec,
  isVisualizationSpec,
  layoutNetwork,
  syntheticVisualizationFixtures,
  validateVisualizationSpec,
  type VisualizationSpec,
} from "@/visualizations";

describe("visualization toolbox contract", () => {
  it("ships one valid, serializable synthetic fixture for every allowlisted renderer", () => {
    expect(Object.keys(syntheticVisualizationFixtures).sort()).toEqual([...VISUALIZATION_KINDS].sort());

    for (const kind of VISUALIZATION_KINDS) {
      const fixture = syntheticVisualizationFixtures[kind];
      const roundTrip = JSON.parse(JSON.stringify(fixture)) as unknown;

      expect(validateVisualizationSpec(fixture), kind).toEqual({ valid: true, errors: [] });
      expect(isVisualizationSpec(roundTrip), kind).toBe(true);
      expect(roundTrip).toEqual(fixture);
      expect(() => assertVisualizationSpec(roundTrip), kind).not.toThrow();
    }
  });

  it("rejects unallowlisted renderers and non-JSON values at the runtime boundary", () => {
    const fixture = syntheticVisualizationFixtures.metric;
    expect(validateVisualizationSpec({ ...fixture, kind: "arbitrary_html" }).valid).toBe(false);
    expect(validateVisualizationSpec({ ...fixture, renderer: "<script>unsafe()</script>" }).errors)
      .toContain("spec.renderer is not allowed");
    expect(validateVisualizationSpec({ ...fixture, data: { ...fixture.data, value: Number.NaN } }).valid).toBe(false);
    expect(validateVisualizationSpec({ ...fixture, onClick: () => undefined }).valid).toBe(false);
  });

  it("does not accept model-provided map paths or network coordinates", () => {
    const network = JSON.parse(JSON.stringify(syntheticVisualizationFixtures.network)) as Record<string, unknown>;
    const networkData = network.data as { nodes: Array<Record<string, unknown>> };
    networkData.nodes[0]!.x = 120;
    networkData.nodes[0]!.y = 80;
    const networkResult = validateVisualizationSpec(network);
    expect(networkResult.valid).toBe(false);
    expect(networkResult.errors).toContain("spec.data.nodes[0].x is not allowed");
    expect(networkResult.errors).toContain("spec.data.nodes[0].y is not allowed");

    const map = JSON.parse(JSON.stringify(syntheticVisualizationFixtures.geographic_map)) as Record<string, unknown>;
    const mapData = map.data as { regions: Array<Record<string, unknown>> };
    mapData.regions[0]!.path = "M0 0 L100 100";
    mapData.regions[0]!.points = [[0, 0]];
    const mapResult = validateVisualizationSpec(map);
    expect(mapResult.valid).toBe(false);
    expect(mapResult.errors).toContain("spec.data.regions[0].path is not allowed");
    expect(mapResult.errors).toContain("spec.data.regions[0].points is not allowed");
  });

  it("supports an honest empty status without inventing marks", () => {
    const empty: VisualizationSpec = {
      ...syntheticVisualizationFixtures.line_area,
      id: "viz:line:empty",
      status: "empty",
      takeaway: "No values are available for the selected period.",
      data: { series: [] },
    };
    expect(validateVisualizationSpec(empty)).toEqual({ valid: true, errors: [] });
  });

  it("keeps target references semantically distinct and attention-only", () => {
    const fixture = syntheticVisualizationFixtures.line_area;
    expect(fixture.data.reference?.colorRole).toBe("attention");

    const invalid = JSON.parse(JSON.stringify(fixture)) as Record<string, unknown>;
    const data = invalid.data as { reference: Record<string, unknown> };
    data.reference.colorRole = "primary";
    expect(validateVisualizationSpec(invalid).errors)
      .toContain('spec.data.reference.colorRole must equal "attention"');
  });

  it("computes deterministic, bounded network geometry from semantic ids and edges", () => {
    const fixture = syntheticVisualizationFixtures.network;
    const first = layoutNetwork(fixture.data.nodes, fixture.data.edges, 560, 272);
    const second = layoutNetwork(fixture.data.nodes, fixture.data.edges, 560, 272);

    expect(first).toEqual(second);
    expect(first).toHaveLength(fixture.data.nodes.length);
    expect(first.every((node) => node.x >= 0 && node.x <= 560 && node.y >= 0 && node.y <= 272)).toBe(true);
    expect(first.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
    expect(new Set(first.map((node) => node.id)).size).toBe(first.length);
  });

  it("owns a complete trusted schematic atlas and responsive viewbox set", () => {
    expect(Object.keys(SCHEMATIC_REGION_GEOMETRY).sort()).toEqual([...SCHEMATIC_MAP_REGIONS].sort());
    for (const region of SCHEMATIC_MAP_REGIONS) {
      const geometry = SCHEMATIC_REGION_GEOMETRY[region];
      expect(geometry.polygon.length).toBeGreaterThanOrEqual(6);
      expect(geometry.polygon.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    }

    expect(Object.keys(VIEWBOX_BY_SIZE)).toEqual([...VISUALIZATION_SIZES]);
    expect(VIEWBOX_BY_SIZE.compact.width).toBeLessThan(VIEWBOX_BY_SIZE.standard.width);
    expect(VIEWBOX_BY_SIZE.standard.width).toBeLessThan(VIEWBOX_BY_SIZE.expanded.width);
  });

  it("exposes a finite semantic color ledger with risk kept separate", () => {
    expect(COLOR_ROLES).toEqual([
      "primary",
      "comparison",
      "attention",
      "selection",
      "neutral",
      "risk",
      "success",
    ]);
    expect(new Set(COLOR_ROLES).size).toBe(COLOR_ROLES.length);
  });
});
