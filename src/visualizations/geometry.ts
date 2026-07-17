import type {
  NetworkVisualizationSpec,
  SchematicMapRegionId,
  VisualizationSize,
} from "./contracts";

export interface Point2D {
  x: number;
  y: number;
}

export interface VisualizationViewBox {
  width: number;
  height: number;
}

export const VIEWBOX_BY_SIZE: Record<VisualizationSize, VisualizationViewBox> = {
  compact: { width: 360, height: 188 },
  standard: { width: 560, height: 272 },
  expanded: { width: 780, height: 360 },
};

export const SCHEMATIC_REGION_GEOMETRY: Readonly<
  Record<SchematicMapRegionId, { label: string; polygon: readonly Point2D[] }>
> = {
  north_america: {
    label: "North America",
    polygon: [
      { x: 65, y: 54 }, { x: 118, y: 34 }, { x: 179, y: 52 }, { x: 208, y: 85 },
      { x: 188, y: 115 }, { x: 150, y: 109 }, { x: 126, y: 135 }, { x: 88, y: 113 },
    ],
  },
  south_america: {
    label: "South America",
    polygon: [
      { x: 167, y: 142 }, { x: 215, y: 155 }, { x: 226, y: 199 }, { x: 206, y: 257 },
      { x: 178, y: 302 }, { x: 156, y: 253 }, { x: 142, y: 190 },
    ],
  },
  europe: {
    label: "Europe",
    polygon: [
      { x: 350, y: 65 }, { x: 399, y: 55 }, { x: 434, y: 78 }, { x: 420, y: 109 },
      { x: 383, y: 114 }, { x: 346, y: 93 },
    ],
  },
  africa: {
    label: "Africa",
    polygon: [
      { x: 350, y: 124 }, { x: 417, y: 117 }, { x: 448, y: 158 }, { x: 419, y: 235 },
      { x: 382, y: 266 }, { x: 353, y: 214 }, { x: 328, y: 161 },
    ],
  },
  asia: {
    label: "Asia",
    polygon: [
      { x: 439, y: 55 }, { x: 551, y: 38 }, { x: 672, y: 60 }, { x: 708, y: 101 },
      { x: 652, y: 144 }, { x: 591, y: 135 }, { x: 552, y: 167 }, { x: 489, y: 130 },
      { x: 428, y: 104 },
    ],
  },
  oceania: {
    label: "Oceania",
    polygon: [
      { x: 610, y: 219 }, { x: 670, y: 204 }, { x: 720, y: 233 }, { x: 697, y: 273 },
      { x: 644, y: 276 }, { x: 597, y: 250 },
    ],
  },
};

export function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function numericExtent(values: readonly number[], includeZero = false): [number, number] {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return [0, 1];
  let minimum = Math.min(...finite);
  let maximum = Math.max(...finite);
  if (includeZero) {
    minimum = Math.min(0, minimum);
    maximum = Math.max(0, maximum);
  }
  if (minimum === maximum) {
    const padding = Math.abs(minimum) * 0.1 || 1;
    return [minimum - padding, maximum + padding];
  }
  return [minimum, maximum];
}

export function scaleLinear(
  value: number,
  domain: readonly [number, number],
  range: readonly [number, number],
) {
  const denominator = domain[1] - domain[0];
  if (denominator === 0) return (range[0] + range[1]) / 2;
  const progress = (value - domain[0]) / denominator;
  return range[0] + progress * (range[1] - range[0]);
}

export function buildLinePath(points: readonly Point2D[]) {
  if (points.length === 0) return "";
  return points.map((point, index) => `${index === 0 ? "M" : "L"}${round(point.x)},${round(point.y)}`).join(" ");
}

export function buildAreaPath(points: readonly Point2D[], baseline: number) {
  if (points.length === 0) return "";
  const line = buildLinePath(points);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return `${line} L${round(last.x)},${round(baseline)} L${round(first.x)},${round(baseline)} Z`;
}

export function buildDonutArc(
  centerX: number,
  centerY: number,
  radius: number,
  startAngle: number,
  endAngle: number,
) {
  const start = polarPoint(centerX, centerY, radius, endAngle);
  const end = polarPoint(centerX, centerY, radius, startAngle);
  const largeArc = endAngle - startAngle <= Math.PI ? 0 : 1;
  return [
    `M${round(start.x)},${round(start.y)}`,
    `A${round(radius)},${round(radius)} 0 ${largeArc} 0 ${round(end.x)},${round(end.y)}`,
  ].join(" ");
}

export function polygonCentroid(points: readonly Point2D[]): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  const total = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
  return { x: total.x / points.length, y: total.y / points.length };
}

export interface NetworkLayoutNode extends Point2D {
  id: string;
  radius: number;
}

export function layoutNetwork(
  nodes: NetworkVisualizationSpec["data"]["nodes"],
  edges: NetworkVisualizationSpec["data"]["edges"],
  width: number,
  height: number,
): NetworkLayoutNode[] {
  if (nodes.length === 0) return [];
  const degree = new Map(nodes.map((node) => [node.id, 0]));
  for (const edge of edges) {
    degree.set(edge.sourceId, (degree.get(edge.sourceId) ?? 0) + 1);
    degree.set(edge.targetId, (degree.get(edge.targetId) ?? 0) + 1);
  }

  const ordered = [...nodes].sort((left, right) => {
    const degreeDifference = (degree.get(right.id) ?? 0) - (degree.get(left.id) ?? 0);
    return degreeDifference || left.id.localeCompare(right.id);
  });
  const centerX = width / 2;
  const centerY = height / 2;
  const outer = ordered.slice(1);
  const radiusX = Math.max(48, width * 0.34);
  const radiusY = Math.max(42, height * 0.32);

  return ordered.map((node, index) => {
    const rawRadius = 8 + Math.sqrt(Math.max(0, node.value ?? degree.get(node.id) ?? 1)) * 1.7;
    const radius = clamp(rawRadius, 10, 24);
    if (index === 0) return { id: node.id, x: centerX, y: centerY, radius };
    const angle = ((index - 1) / Math.max(1, outer.length)) * Math.PI * 2 - Math.PI / 2;
    return {
      id: node.id,
      x: centerX + Math.cos(angle) * radiusX,
      y: centerY + Math.sin(angle) * radiusY,
      radius,
    };
  });
}

function polarPoint(centerX: number, centerY: number, radius: number, angle: number): Point2D {
  return {
    x: centerX + Math.cos(angle) * radius,
    y: centerY + Math.sin(angle) * radius,
  };
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
