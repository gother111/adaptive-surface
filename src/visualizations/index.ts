export {
  COLOR_ROLES,
  SCHEMATIC_MAP_REGIONS,
  VISUALIZATION_KINDS,
  VISUALIZATION_SIZES,
  VISUALIZATION_STATUSES,
  assertVisualizationSpec,
  isVisualizationSpec,
  validateVisualizationSpec,
} from "./contracts";

export type {
  ColorRole,
  DonutVisualizationSpec,
  FunnelVisualizationSpec,
  GeographicMapVisualizationSpec,
  GroupedBarVisualizationSpec,
  HeatmapVisualizationSpec,
  LineAreaVisualizationSpec,
  MetricVisualizationSpec,
  NetworkVisualizationSpec,
  ScatterVisualizationSpec,
  SchematicMapRegionId,
  TimelineVisualizationSpec,
  VisualizationDatum,
  VisualizationKind,
  VisualizationNumberFormat,
  VisualizationPoint,
  VisualizationSeries,
  VisualizationSize,
  VisualizationSource,
  VisualizationSpec,
  VisualizationStatus,
  VisualizationValidationResult,
} from "./contracts";

export {
  SCHEMATIC_REGION_GEOMETRY,
  VIEWBOX_BY_SIZE,
  buildAreaPath,
  buildDonutArc,
  buildLinePath,
  clamp,
  layoutNetwork,
  numericExtent,
  polygonCentroid,
  scaleLinear,
} from "./geometry";

export type { NetworkLayoutNode, Point2D, VisualizationViewBox } from "./geometry";

export {
  getSyntheticVisualizationFixture,
  syntheticVisualizationFixtures,
} from "./fixtures";

export {
  VisualizationRenderer,
  formatVisualizationValue,
  getVisualizationMarkIds,
  resolveNextVisualizationMarkId,
} from "./VisualizationRenderer";
export type { VisualizationRendererProps } from "./VisualizationRenderer";

export { VisualizationCard } from "./VisualizationCard";
export type { VisualizationCardProps } from "./VisualizationCard";
