export const VISUALIZATION_KINDS = [
  "metric",
  "line_area",
  "grouped_bar",
  "donut",
  "funnel",
  "network",
  "geographic_map",
  "scatter",
  "heatmap",
  "timeline",
] as const;

export const VISUALIZATION_SIZES = ["compact", "standard", "expanded"] as const;

export const VISUALIZATION_STATUSES = [
  "ready",
  "live",
  "stale",
  "partial",
  "offline",
  "loading",
  "empty",
  "error",
] as const;

export const COLOR_ROLES = [
  "primary",
  "comparison",
  "attention",
  "selection",
  "neutral",
  "risk",
  "success",
] as const;

export const SCHEMATIC_MAP_REGIONS = [
  "north_america",
  "south_america",
  "europe",
  "africa",
  "asia",
  "oceania",
] as const;

export type VisualizationKind = (typeof VISUALIZATION_KINDS)[number];
export type VisualizationSize = (typeof VISUALIZATION_SIZES)[number];
export type VisualizationStatus = (typeof VISUALIZATION_STATUSES)[number];
export type ColorRole = (typeof COLOR_ROLES)[number];
export type SchematicMapRegionId = (typeof SCHEMATIC_MAP_REGIONS)[number];

export interface VisualizationSource {
  label: string;
  detail?: string;
  updatedAt?: string;
}

export interface VisualizationNumberFormat {
  style?: "decimal" | "percent" | "currency";
  currency?: string;
  unit?: string;
  decimals?: number;
  compact?: boolean;
}

export interface VisualizationDatum {
  id: string;
  label: string;
  value: number;
  colorRole?: ColorRole;
}

export interface VisualizationPoint extends VisualizationDatum {}

export interface VisualizationSeries {
  id: string;
  label: string;
  colorRole: ColorRole;
  values: VisualizationPoint[];
}

interface VisualizationBase {
  version: 1;
  id: string;
  title: string;
  subtitle?: string;
  takeaway?: string;
  status?: VisualizationStatus;
  source?: VisualizationSource;
  caveat?: string;
  ariaLabel?: string;
  defaultSize?: VisualizationSize;
  format?: VisualizationNumberFormat;
}

export interface MetricVisualizationSpec extends VisualizationBase {
  kind: "metric";
  data: {
    value: number;
    label: string;
    delta?: number;
    deltaLabel?: string;
    trend?: VisualizationPoint[];
    colorRole?: ColorRole;
  };
}

export interface LineAreaVisualizationSpec extends VisualizationBase {
  kind: "line_area";
  data: {
    series: VisualizationSeries[];
    reference?: {
      id: string;
      label: string;
      value: number;
      colorRole: "attention";
    };
  };
}

export interface GroupedBarVisualizationSpec extends VisualizationBase {
  kind: "grouped_bar";
  data: {
    series: Array<{
      id: string;
      label: string;
      colorRole: ColorRole;
    }>;
    categories: Array<{
      id: string;
      label: string;
      values: Array<{
        seriesId: string;
        value: number;
      }>;
    }>;
  };
}

export interface DonutVisualizationSpec extends VisualizationBase {
  kind: "donut";
  data: {
    slices: VisualizationDatum[];
    centerLabel?: string;
  };
}

export interface FunnelVisualizationSpec extends VisualizationBase {
  kind: "funnel";
  data: {
    stages: VisualizationDatum[];
  };
}

export interface NetworkVisualizationSpec extends VisualizationBase {
  kind: "network";
  data: {
    nodes: Array<{
      id: string;
      label: string;
      colorRole?: ColorRole;
      value?: number;
    }>;
    edges: Array<{
      id: string;
      sourceId: string;
      targetId: string;
      label?: string;
      value?: number;
    }>;
  };
}

export interface GeographicMapVisualizationSpec extends VisualizationBase {
  kind: "geographic_map";
  data: {
    atlas: "world_regions";
    regions: Array<{
      id: string;
      regionId: SchematicMapRegionId;
      label?: string;
      value: number;
      colorRole?: ColorRole;
    }>;
  };
}

export interface ScatterVisualizationSpec extends VisualizationBase {
  kind: "scatter";
  data: {
    xLabel: string;
    yLabel: string;
    points: Array<{
      id: string;
      label: string;
      x: number;
      y: number;
      size?: number;
      colorRole?: ColorRole;
    }>;
  };
}

export interface HeatmapVisualizationSpec extends VisualizationBase {
  kind: "heatmap";
  data: {
    rows: Array<{ id: string; label: string }>;
    columns: Array<{ id: string; label: string }>;
    cells: Array<{
      id: string;
      rowId: string;
      columnId: string;
      value: number;
    }>;
  };
}

export interface TimelineVisualizationSpec extends VisualizationBase {
  kind: "timeline";
  data: {
    events: Array<{
      id: string;
      label: string;
      date: string;
      detail?: string;
      state?: "complete" | "current" | "upcoming" | "risk";
      colorRole?: ColorRole;
    }>;
  };
}

export type VisualizationSpec =
  | MetricVisualizationSpec
  | LineAreaVisualizationSpec
  | GroupedBarVisualizationSpec
  | DonutVisualizationSpec
  | FunnelVisualizationSpec
  | NetworkVisualizationSpec
  | GeographicMapVisualizationSpec
  | ScatterVisualizationSpec
  | HeatmapVisualizationSpec
  | TimelineVisualizationSpec;

export interface VisualizationValidationResult {
  valid: boolean;
  errors: string[];
}

const TOP_LEVEL_KEYS = [
  "version",
  "id",
  "kind",
  "title",
  "subtitle",
  "takeaway",
  "status",
  "source",
  "caveat",
  "ariaLabel",
  "defaultSize",
  "format",
  "data",
] as const;

const SEMANTIC_ID = /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,127}$/;

export function validateVisualizationSpec(input: unknown): VisualizationValidationResult {
  const errors: string[] = [];

  if (!isJsonCompatible(input)) {
    return { valid: false, errors: ["spec must be a finite, acyclic JSON object"] };
  }
  if (!isRecord(input)) {
    return { valid: false, errors: ["spec must be an object"] };
  }

  rejectUnknownKeys(input, TOP_LEVEL_KEYS, "spec", errors);
  expectLiteral(input.version, 1, "spec.version", errors);
  expectId(input.id, "spec.id", errors);
  expectEnum(input.kind, VISUALIZATION_KINDS, "spec.kind", errors);
  expectText(input.title, "spec.title", errors);
  expectOptionalText(input.subtitle, "spec.subtitle", errors);
  expectOptionalText(input.takeaway, "spec.takeaway", errors);
  expectOptionalEnum(input.status, VISUALIZATION_STATUSES, "spec.status", errors);
  expectOptionalText(input.caveat, "spec.caveat", errors);
  expectOptionalText(input.ariaLabel, "spec.ariaLabel", errors);
  expectOptionalEnum(input.defaultSize, VISUALIZATION_SIZES, "spec.defaultSize", errors);
  validateSource(input.source, errors);
  validateFormat(input.format, errors);

  if (!isRecord(input.data)) {
    errors.push("spec.data must be an object");
    return { valid: false, errors };
  }

  const allowEmpty = input.status === "empty";

  switch (input.kind) {
    case "metric":
      validateMetricData(input.data, errors);
      break;
    case "line_area":
      validateLineAreaData(input.data, errors, allowEmpty);
      break;
    case "grouped_bar":
      validateGroupedBarData(input.data, errors, allowEmpty);
      break;
    case "donut":
      validateDonutData(input.data, errors, allowEmpty);
      break;
    case "funnel":
      validateFunnelData(input.data, errors, allowEmpty);
      break;
    case "network":
      validateNetworkData(input.data, errors, allowEmpty);
      break;
    case "geographic_map":
      validateMapData(input.data, errors, allowEmpty);
      break;
    case "scatter":
      validateScatterData(input.data, errors, allowEmpty);
      break;
    case "heatmap":
      validateHeatmapData(input.data, errors, allowEmpty);
      break;
    case "timeline":
      validateTimelineData(input.data, errors, allowEmpty);
      break;
    default:
      break;
  }

  return { valid: errors.length === 0, errors };
}

export function isVisualizationSpec(input: unknown): input is VisualizationSpec {
  return validateVisualizationSpec(input).valid;
}

export function assertVisualizationSpec(input: unknown): asserts input is VisualizationSpec {
  const result = validateVisualizationSpec(input);
  if (!result.valid) {
    throw new TypeError(`Invalid visualization spec: ${result.errors.join("; ")}`);
  }
}

function validateSource(value: unknown, errors: string[]) {
  if (value === undefined) return;
  if (!isRecord(value)) {
    errors.push("spec.source must be an object");
    return;
  }
  rejectUnknownKeys(value, ["label", "detail", "updatedAt"], "spec.source", errors);
  expectText(value.label, "spec.source.label", errors);
  expectOptionalText(value.detail, "spec.source.detail", errors);
  if (value.updatedAt !== undefined) {
    expectText(value.updatedAt, "spec.source.updatedAt", errors);
    if (typeof value.updatedAt === "string" && Number.isNaN(Date.parse(value.updatedAt))) {
      errors.push("spec.source.updatedAt must be an ISO-compatible date");
    }
  }
}

function validateFormat(value: unknown, errors: string[]) {
  if (value === undefined) return;
  if (!isRecord(value)) {
    errors.push("spec.format must be an object");
    return;
  }
  rejectUnknownKeys(value, ["style", "currency", "unit", "decimals", "compact"], "spec.format", errors);
  expectOptionalEnum(value.style, ["decimal", "percent", "currency"], "spec.format.style", errors);
  expectOptionalText(value.currency, "spec.format.currency", errors);
  expectOptionalText(value.unit, "spec.format.unit", errors);
  if (value.decimals !== undefined && (!Number.isInteger(value.decimals) || (value.decimals as number) < 0 || (value.decimals as number) > 6)) {
    errors.push("spec.format.decimals must be an integer from 0 to 6");
  }
  if (value.compact !== undefined && typeof value.compact !== "boolean") {
    errors.push("spec.format.compact must be a boolean");
  }
  if (value.style === "currency" && typeof value.currency !== "string") {
    errors.push("spec.format.currency is required for currency values");
  }
}

function validateMetricData(data: Record<string, unknown>, errors: string[]) {
  rejectUnknownKeys(data, ["value", "label", "delta", "deltaLabel", "trend", "colorRole"], "spec.data", errors);
  expectNumber(data.value, "spec.data.value", errors);
  expectText(data.label, "spec.data.label", errors);
  expectOptionalNumber(data.delta, "spec.data.delta", errors);
  expectOptionalText(data.deltaLabel, "spec.data.deltaLabel", errors);
  expectOptionalEnum(data.colorRole, COLOR_ROLES, "spec.data.colorRole", errors);
  if (data.trend !== undefined) {
    validateDataArray(data.trend, "spec.data.trend", errors, validateDatum, 2, 64);
    validateUniqueIds(data.trend, "spec.data.trend", errors);
  }
}

function validateLineAreaData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["series", "reference"], "spec.data", errors);
  validateDataArray(data.series, "spec.data.series", errors, validateSeries, allowEmpty ? 0 : 1, 4);
  validateUniqueIds(data.series, "spec.data.series", errors);
  if (data.reference !== undefined) {
    if (!isRecord(data.reference)) {
      errors.push("spec.data.reference must be an object");
    } else {
      rejectUnknownKeys(data.reference, ["id", "label", "value", "colorRole"], "spec.data.reference", errors);
      expectId(data.reference.id, "spec.data.reference.id", errors);
      expectText(data.reference.label, "spec.data.reference.label", errors);
      expectNumber(data.reference.value, "spec.data.reference.value", errors);
      expectLiteral(data.reference.colorRole, "attention", "spec.data.reference.colorRole", errors);
    }
  }
}

function validateGroupedBarData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["series", "categories"], "spec.data", errors);
  const seriesIds = new Set<string>();
  validateDataArray(data.series, "spec.data.series", errors, (value, path, localErrors) => {
    if (!isRecord(value)) {
      localErrors.push(`${path} must be an object`);
      return;
    }
    rejectUnknownKeys(value, ["id", "label", "colorRole"], path, localErrors);
    expectId(value.id, `${path}.id`, localErrors);
    expectText(value.label, `${path}.label`, localErrors);
    expectEnum(value.colorRole, COLOR_ROLES, `${path}.colorRole`, localErrors);
    if (typeof value.id === "string") seriesIds.add(value.id);
  }, allowEmpty ? 0 : 1, 4);

  validateDataArray(data.categories, "spec.data.categories", errors, (value, path, localErrors) => {
    if (!isRecord(value)) {
      localErrors.push(`${path} must be an object`);
      return;
    }
    rejectUnknownKeys(value, ["id", "label", "values"], path, localErrors);
    expectId(value.id, `${path}.id`, localErrors);
    expectText(value.label, `${path}.label`, localErrors);
    validateDataArray(value.values, `${path}.values`, localErrors, (entry, entryPath, entryErrors) => {
      if (!isRecord(entry)) {
        entryErrors.push(`${entryPath} must be an object`);
        return;
      }
      rejectUnknownKeys(entry, ["seriesId", "value"], entryPath, entryErrors);
      expectId(entry.seriesId, `${entryPath}.seriesId`, entryErrors);
      expectNumber(entry.value, `${entryPath}.value`, entryErrors);
      if (typeof entry.seriesId === "string" && !seriesIds.has(entry.seriesId)) {
        entryErrors.push(`${entryPath}.seriesId must reference a declared series`);
      }
    }, 1, 4);
  }, allowEmpty ? 0 : 1, 18);
  validateUniqueIds(data.series, "spec.data.series", errors);
  validateUniqueIds(data.categories, "spec.data.categories", errors);
}

function validateDonutData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["slices", "centerLabel"], "spec.data", errors);
  validateDataArray(data.slices, "spec.data.slices", errors, validateDatum, allowEmpty ? 0 : 1, 10);
  expectOptionalText(data.centerLabel, "spec.data.centerLabel", errors);
  validateUniqueIds(data.slices, "spec.data.slices", errors);
  if (Array.isArray(data.slices) && data.slices.length > 0 && data.slices.every((item) => isRecord(item) && typeof item.value === "number")) {
    const total = data.slices.reduce((sum, item) => sum + ((item as Record<string, unknown>).value as number), 0);
    if (total <= 0) errors.push("spec.data.slices must contain a positive total");
  }
}

function validateFunnelData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["stages"], "spec.data", errors);
  validateDataArray(data.stages, "spec.data.stages", errors, validateDatum, allowEmpty ? 0 : 2, 8);
  validateUniqueIds(data.stages, "spec.data.stages", errors);
}

function validateNetworkData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["nodes", "edges"], "spec.data", errors);
  const nodeIds = new Set<string>();
  validateDataArray(data.nodes, "spec.data.nodes", errors, (value, path, localErrors) => {
    if (!isRecord(value)) {
      localErrors.push(`${path} must be an object`);
      return;
    }
    // Coordinates are intentionally absent: layout is owned by trusted code.
    rejectUnknownKeys(value, ["id", "label", "colorRole", "value"], path, localErrors);
    expectId(value.id, `${path}.id`, localErrors);
    expectText(value.label, `${path}.label`, localErrors);
    expectOptionalEnum(value.colorRole, COLOR_ROLES, `${path}.colorRole`, localErrors);
    expectOptionalNumber(value.value, `${path}.value`, localErrors);
    if (typeof value.id === "string") nodeIds.add(value.id);
  }, allowEmpty ? 0 : 2, 30);
  validateUniqueIds(data.nodes, "spec.data.nodes", errors);

  validateDataArray(data.edges, "spec.data.edges", errors, (value, path, localErrors) => {
    if (!isRecord(value)) {
      localErrors.push(`${path} must be an object`);
      return;
    }
    rejectUnknownKeys(value, ["id", "sourceId", "targetId", "label", "value"], path, localErrors);
    expectId(value.id, `${path}.id`, localErrors);
    expectId(value.sourceId, `${path}.sourceId`, localErrors);
    expectId(value.targetId, `${path}.targetId`, localErrors);
    expectOptionalText(value.label, `${path}.label`, localErrors);
    expectOptionalNumber(value.value, `${path}.value`, localErrors);
    if (typeof value.sourceId === "string" && !nodeIds.has(value.sourceId)) {
      localErrors.push(`${path}.sourceId must reference a declared node`);
    }
    if (typeof value.targetId === "string" && !nodeIds.has(value.targetId)) {
      localErrors.push(`${path}.targetId must reference a declared node`);
    }
  }, allowEmpty ? 0 : 1, 80);
  validateUniqueIds(data.edges, "spec.data.edges", errors);
}

function validateMapData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["atlas", "regions"], "spec.data", errors);
  expectLiteral(data.atlas, "world_regions", "spec.data.atlas", errors);
  validateDataArray(data.regions, "spec.data.regions", errors, (value, path, localErrors) => {
    if (!isRecord(value)) {
      localErrors.push(`${path} must be an object`);
      return;
    }
    // Paths and polygon coordinates are intentionally absent and cannot cross the runtime boundary.
    rejectUnknownKeys(value, ["id", "regionId", "label", "value", "colorRole"], path, localErrors);
    expectId(value.id, `${path}.id`, localErrors);
    expectEnum(value.regionId, SCHEMATIC_MAP_REGIONS, `${path}.regionId`, localErrors);
    expectOptionalText(value.label, `${path}.label`, localErrors);
    expectNumber(value.value, `${path}.value`, localErrors);
    expectOptionalEnum(value.colorRole, COLOR_ROLES, `${path}.colorRole`, localErrors);
  }, allowEmpty ? 0 : 1, SCHEMATIC_MAP_REGIONS.length);
  validateUniqueIds(data.regions, "spec.data.regions", errors);
  if (Array.isArray(data.regions)) {
    const regionIds = data.regions
      .filter(isRecord)
      .map((item) => item.regionId)
      .filter((value): value is string => typeof value === "string");
    if (new Set(regionIds).size !== regionIds.length) errors.push("spec.data.regions must not repeat a regionId");
  }
}

function validateScatterData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["xLabel", "yLabel", "points"], "spec.data", errors);
  expectText(data.xLabel, "spec.data.xLabel", errors);
  expectText(data.yLabel, "spec.data.yLabel", errors);
  validateDataArray(data.points, "spec.data.points", errors, (value, path, localErrors) => {
    if (!isRecord(value)) {
      localErrors.push(`${path} must be an object`);
      return;
    }
    rejectUnknownKeys(value, ["id", "label", "x", "y", "size", "colorRole"], path, localErrors);
    expectId(value.id, `${path}.id`, localErrors);
    expectText(value.label, `${path}.label`, localErrors);
    expectNumber(value.x, `${path}.x`, localErrors);
    expectNumber(value.y, `${path}.y`, localErrors);
    expectOptionalNumber(value.size, `${path}.size`, localErrors);
    expectOptionalEnum(value.colorRole, COLOR_ROLES, `${path}.colorRole`, localErrors);
  }, allowEmpty ? 0 : 1, 100);
  validateUniqueIds(data.points, "spec.data.points", errors);
}

function validateHeatmapData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["rows", "columns", "cells"], "spec.data", errors);
  const rowIds = validateLabelDefinitions(data.rows, "spec.data.rows", errors, allowEmpty ? 0 : 2, 12);
  const columnIds = validateLabelDefinitions(data.columns, "spec.data.columns", errors, allowEmpty ? 0 : 2, 16);
  const pairs = new Set<string>();
  validateDataArray(data.cells, "spec.data.cells", errors, (value, path, localErrors) => {
    if (!isRecord(value)) {
      localErrors.push(`${path} must be an object`);
      return;
    }
    rejectUnknownKeys(value, ["id", "rowId", "columnId", "value"], path, localErrors);
    expectId(value.id, `${path}.id`, localErrors);
    expectId(value.rowId, `${path}.rowId`, localErrors);
    expectId(value.columnId, `${path}.columnId`, localErrors);
    expectNumber(value.value, `${path}.value`, localErrors);
    if (typeof value.rowId === "string" && !rowIds.has(value.rowId)) localErrors.push(`${path}.rowId must reference a declared row`);
    if (typeof value.columnId === "string" && !columnIds.has(value.columnId)) localErrors.push(`${path}.columnId must reference a declared column`);
    if (typeof value.rowId === "string" && typeof value.columnId === "string") {
      const pair = `${value.rowId}:${value.columnId}`;
      if (pairs.has(pair)) localErrors.push(`${path} repeats a row and column pair`);
      pairs.add(pair);
    }
  }, allowEmpty ? 0 : 1, 192);
  validateUniqueIds(data.cells, "spec.data.cells", errors);
}

function validateTimelineData(data: Record<string, unknown>, errors: string[], allowEmpty: boolean) {
  rejectUnknownKeys(data, ["events"], "spec.data", errors);
  validateDataArray(data.events, "spec.data.events", errors, (value, path, localErrors) => {
    if (!isRecord(value)) {
      localErrors.push(`${path} must be an object`);
      return;
    }
    rejectUnknownKeys(value, ["id", "label", "date", "detail", "state", "colorRole"], path, localErrors);
    expectId(value.id, `${path}.id`, localErrors);
    expectText(value.label, `${path}.label`, localErrors);
    expectText(value.date, `${path}.date`, localErrors);
    if (typeof value.date === "string" && Number.isNaN(Date.parse(value.date))) {
      localErrors.push(`${path}.date must be an ISO-compatible date`);
    }
    expectOptionalText(value.detail, `${path}.detail`, localErrors);
    expectOptionalEnum(value.state, ["complete", "current", "upcoming", "risk"], `${path}.state`, localErrors);
    expectOptionalEnum(value.colorRole, COLOR_ROLES, `${path}.colorRole`, localErrors);
  }, allowEmpty ? 0 : 1, 32);
  validateUniqueIds(data.events, "spec.data.events", errors);
}

function validateSeries(value: unknown, path: string, errors: string[]) {
  if (!isRecord(value)) {
    errors.push(`${path} must be an object`);
    return;
  }
  rejectUnknownKeys(value, ["id", "label", "colorRole", "values"], path, errors);
  expectId(value.id, `${path}.id`, errors);
  expectText(value.label, `${path}.label`, errors);
  expectEnum(value.colorRole, COLOR_ROLES, `${path}.colorRole`, errors);
  validateDataArray(value.values, `${path}.values`, errors, validateDatum, 2, 64);
  validateUniqueIds(value.values, `${path}.values`, errors);
}

function validateDatum(value: unknown, path: string, errors: string[]) {
  if (!isRecord(value)) {
    errors.push(`${path} must be an object`);
    return;
  }
  rejectUnknownKeys(value, ["id", "label", "value", "colorRole"], path, errors);
  expectId(value.id, `${path}.id`, errors);
  expectText(value.label, `${path}.label`, errors);
  expectNumber(value.value, `${path}.value`, errors);
  expectOptionalEnum(value.colorRole, COLOR_ROLES, `${path}.colorRole`, errors);
}

function validateLabelDefinitions(value: unknown, path: string, errors: string[], min: number, max: number) {
  const ids = new Set<string>();
  validateDataArray(value, path, errors, (item, itemPath, itemErrors) => {
    if (!isRecord(item)) {
      itemErrors.push(`${itemPath} must be an object`);
      return;
    }
    rejectUnknownKeys(item, ["id", "label"], itemPath, itemErrors);
    expectId(item.id, `${itemPath}.id`, itemErrors);
    expectText(item.label, `${itemPath}.label`, itemErrors);
    if (typeof item.id === "string") ids.add(item.id);
  }, min, max);
  validateUniqueIds(value, path, errors);
  return ids;
}

function validateDataArray(
  value: unknown,
  path: string,
  errors: string[],
  validator: (item: unknown, itemPath: string, errors: string[]) => void,
  min: number,
  max: number,
) {
  if (!Array.isArray(value)) {
    errors.push(`${path} must be an array`);
    return;
  }
  if (value.length < min || value.length > max) errors.push(`${path} must contain ${min} to ${max} items`);
  value.forEach((item, index) => validator(item, `${path}[${index}]`, errors));
}

function validateUniqueIds(value: unknown, path: string, errors: string[]) {
  if (!Array.isArray(value)) return;
  const ids = value.filter(isRecord).map((item) => item.id).filter((id): id is string => typeof id === "string");
  if (new Set(ids).size !== ids.length) errors.push(`${path} must use unique ids`);
}

function expectText(value: unknown, path: string, errors: string[]) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 240) {
    errors.push(`${path} must be a non-empty string no longer than 240 characters`);
  }
}

function expectOptionalText(value: unknown, path: string, errors: string[]) {
  if (value !== undefined) expectText(value, path, errors);
}

function expectId(value: unknown, path: string, errors: string[]) {
  if (typeof value !== "string" || !SEMANTIC_ID.test(value)) errors.push(`${path} must be a stable semantic id`);
}

function expectNumber(value: unknown, path: string, errors: string[]) {
  if (typeof value !== "number" || !Number.isFinite(value)) errors.push(`${path} must be a finite number`);
}

function expectOptionalNumber(value: unknown, path: string, errors: string[]) {
  if (value !== undefined) expectNumber(value, path, errors);
}

function expectLiteral(value: unknown, expected: string | number, path: string, errors: string[]) {
  if (value !== expected) errors.push(`${path} must equal ${JSON.stringify(expected)}`);
}

function expectEnum<const T extends readonly string[]>(value: unknown, allowed: T, path: string, errors: string[]) {
  if (typeof value !== "string" || !allowed.includes(value as T[number])) {
    errors.push(`${path} must be one of ${allowed.join(", ")}`);
  }
}

function expectOptionalEnum<const T extends readonly string[]>(value: unknown, allowed: T, path: string, errors: string[]) {
  if (value !== undefined) expectEnum(value, allowed, path, errors);
}

function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  errors: string[],
) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) errors.push(`${path}.${key} is not allowed`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isJsonCompatible(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (ancestors.has(value)) return false;

  ancestors.add(value);
  const valid = Array.isArray(value)
    ? value.every((item) => isJsonCompatible(item, ancestors))
    : isRecord(value) && Object.values(value).every((item) => isJsonCompatible(item, ancestors));
  ancestors.delete(value);
  return valid;
}
