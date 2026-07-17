import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useSurfaceAnnouncementsEnabled } from "@/surface-engine/surface-announcement-context";
import type {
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
  TimelineVisualizationSpec,
  VisualizationNumberFormat,
  VisualizationSize,
  VisualizationSpec,
} from "./contracts";
import {
  buildAreaPath,
  buildDonutArc,
  buildLinePath,
  clamp,
  layoutNetwork,
  numericExtent,
  polygonCentroid,
  scaleLinear,
  SCHEMATIC_REGION_GEOMETRY,
  VIEWBOX_BY_SIZE,
  type Point2D,
} from "./geometry";

export interface VisualizationRendererProps {
  spec: VisualizationSpec;
  size?: VisualizationSize;
  selectedId?: string | null;
  onSelectionChange?: (selectedId: string | null) => void;
  className?: string;
}

interface RendererContext {
  size: VisualizationSize;
  selectedId: string | null;
  select: (id: string) => void;
}

interface VisualizationInteractionRuntime {
  enabled: boolean;
  activeMarkId: string | null;
  registerMark: (id: string, element: SVGGElement | null) => void;
  setActiveMarkId: (id: string) => void;
  moveFocus: (currentId: string, key: string) => boolean;
}

const staticInteractionRuntime: VisualizationInteractionRuntime = {
  enabled: false,
  activeMarkId: null,
  registerMark: () => undefined,
  setActiveMarkId: () => undefined,
  moveFocus: () => false,
};

const VisualizationInteractionContext = createContext<VisualizationInteractionRuntime>(staticInteractionRuntime);

export function VisualizationRenderer({
  spec,
  size = spec.defaultSize ?? "standard",
  selectedId: controlledSelectedId,
  onSelectionChange,
  className,
}: VisualizationRendererProps) {
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const interactive = typeof onSelectionChange === "function";
  const selectedId = controlledSelectedId === undefined ? localSelectedId : controlledSelectedId;
  const markIds = useMemo(() => getVisualizationMarkIds(spec), [spec]);
  const [activeMarkId, setActiveMarkId] = useState<string | null>(() => (
    controlledSelectedId && markIds.includes(controlledSelectedId)
      ? controlledSelectedId
      : markIds[0] ?? null
  ));
  const markElements = useRef(new Map<string, SVGGElement>());
  const instanceId = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const dataEquivalentId = `viz-data-${instanceId}`;

  useEffect(() => {
    setActiveMarkId((current) => {
      if (controlledSelectedId && markIds.includes(controlledSelectedId)) return controlledSelectedId;
      if (current && markIds.includes(current)) return current;
      return markIds[0] ?? null;
    });
  }, [controlledSelectedId, markIds]);

  const registerMark = useCallback((id: string, element: SVGGElement | null) => {
    if (element) markElements.current.set(id, element);
    else markElements.current.delete(id);
  }, []);

  const moveFocus = useCallback((currentId: string, key: string) => {
    const nextId = resolveNextVisualizationMarkId(markIds, currentId, key);
    if (!nextId) return false;
    setActiveMarkId(nextId);
    markElements.current.get(nextId)?.focus();
    return true;
  }, [markIds]);

  const select = useCallback((id: string) => {
    if (!onSelectionChange) return;
    const next = selectedId === id ? null : id;
    if (controlledSelectedId === undefined) setLocalSelectedId(next);
    onSelectionChange(next);
  }, [controlledSelectedId, onSelectionChange, selectedId]);

  const viewBox = VIEWBOX_BY_SIZE[size];
  const context: RendererContext = { size, selectedId, select };
  const description = [
    spec.takeaway,
    spec.caveat,
    interactive && markIds.length > 0
      ? "Use the arrow keys to move between chart marks, then press Enter or Space to select."
      : undefined,
  ].filter(Boolean).join(" ");
  const interactionRuntime = useMemo<VisualizationInteractionRuntime>(() => ({
    enabled: interactive && markIds.length > 0,
    activeMarkId,
    registerMark,
    setActiveMarkId,
    moveFocus,
  }), [activeMarkId, interactive, markIds, moveFocus, registerMark]);
  const hasDataEquivalent = hasDetailedDataEquivalent(spec);

  return (
    <VisualizationInteractionContext.Provider value={interactionRuntime}>
      <svg
        className={["viz-renderer", className].filter(Boolean).join(" ")}
        viewBox={`0 0 ${viewBox.width} ${viewBox.height}`}
        role={interactionRuntime.enabled ? "group" : "img"}
        aria-label={spec.ariaLabel ?? `${spec.title} ${kindLabel(spec.kind)}`}
        aria-details={hasDataEquivalent ? dataEquivalentId : undefined}
        data-interactive={interactionRuntime.enabled ? "true" : "false"}
        data-kind={spec.kind}
        data-size={size}
        preserveAspectRatio="xMidYMid meet"
      >
        <title>{spec.title}</title>
        {description ? <desc>{description}</desc> : null}
        {spec.status === "empty" ? (
          <EmptyVisualizationState size={size} title={spec.title} />
        ) : (
          <RendererBody spec={spec} context={context} />
        )}
      </svg>
      {spec.status === "empty" ? null : <MobileVisualizationSummary spec={spec} />}
      {hasDataEquivalent ? <AccessibleDataEquivalent id={dataEquivalentId} spec={spec} /> : null}
    </VisualizationInteractionContext.Provider>
  );
}

function RendererBody({ spec, context }: { spec: VisualizationSpec; context: RendererContext }) {
  switch (spec.kind) {
    case "metric": return <MetricRenderer spec={spec} context={context} />;
    case "line_area": return <LineAreaRenderer spec={spec} context={context} />;
    case "grouped_bar": return <GroupedBarRenderer spec={spec} context={context} />;
    case "donut": return <DonutRenderer spec={spec} context={context} />;
    case "funnel": return <FunnelRenderer spec={spec} context={context} />;
    case "network": return <NetworkRenderer spec={spec} context={context} />;
    case "geographic_map": return <MapRenderer spec={spec} context={context} />;
    case "scatter": return <ScatterRenderer spec={spec} context={context} />;
    case "heatmap": return <HeatmapRenderer spec={spec} context={context} />;
    case "timeline": return <TimelineRenderer spec={spec} context={context} />;
  }
}

function MetricRenderer({ spec, context }: { spec: MetricVisualizationSpec; context: RendererContext }) {
  const { width, height } = VIEWBOX_BY_SIZE[context.size];
  const trend = spec.data.trend ?? [];
  const plotTop = height * 0.55;
  const plotBottom = height - 18;
  const plotLeft = 18;
  const plotRight = width - 18;
  const extent = numericExtent(trend.map((point) => point.value));
  const points = trend.map((point, index) => ({
    x: scaleLinear(index, [0, Math.max(1, trend.length - 1)], [plotLeft, plotRight]),
    y: scaleLinear(point.value, extent, [plotBottom, plotTop]),
  }));
  const primaryRole = spec.data.colorRole ?? "primary";

  return (
    <g>
      <text className="viz-metric-value" x={18} y={height * 0.29}>{formatVisualizationValue(spec.data.value, spec.format)}</text>
      <text className="viz-metric-label" x={18} y={height * 0.42}>{spec.data.label}</text>
      {spec.data.delta !== undefined ? (
        <g className="viz-delta" data-color-role={spec.data.delta >= 0 ? "comparison" : "risk"}>
          <text x={width - 18} y={height * 0.29} textAnchor="end">
            {spec.data.delta >= 0 ? "+" : ""}{formatVisualizationValue(spec.data.delta, { ...spec.format, unit: undefined })}
          </text>
          <text className="viz-label-secondary" x={width - 18} y={height * 0.42} textAnchor="end">
            {spec.data.deltaLabel ?? "change"}
          </text>
        </g>
      ) : null}
      {points.length > 1 ? (
        <g className="viz-series" data-color-role={primaryRole}>
          <path className="viz-area" d={buildAreaPath(points, plotBottom)} />
          <path className="viz-line" d={buildLinePath(points)} />
          {trend.map((point, index) => (
            <SelectableMark
              key={point.id}
              id={point.id}
              label={`${point.label}: ${formatVisualizationValue(point.value, spec.format)}`}
              colorRole={primaryRole}
              selected={context.selectedId === point.id}
              onSelect={context.select}
            >
              <circle className="viz-hit-area" cx={points[index]!.x} cy={points[index]!.y} r={12} />
              <circle className="viz-point" cx={points[index]!.x} cy={points[index]!.y} r={index === points.length - 1 ? 4 : 2.5} />
            </SelectableMark>
          ))}
          {trend.length ? (
            <>
              <text className="viz-axis-label" x={plotLeft} y={height - 3}>{trend[0]!.label}</text>
              <text className="viz-axis-label" x={plotRight} y={height - 3} textAnchor="end">{trend[trend.length - 1]!.label}</text>
            </>
          ) : null}
        </g>
      ) : null}
    </g>
  );
}

function LineAreaRenderer({ spec, context }: { spec: LineAreaVisualizationSpec; context: RendererContext }) {
  const frame = chartFrame(context.size);
  const allValues = [
    ...spec.data.series.flatMap((series) => series.values.map((value) => value.value)),
    ...(spec.data.reference ? [spec.data.reference.value] : []),
  ];
  const extent = numericExtent(allValues, true);
  const maxPoints = Math.max(...spec.data.series.map((series) => series.values.length));
  const gridValues = gridTicks(extent, 4);

  return (
    <g>
      <PlotGrid frame={frame} ticks={gridValues.map((value) => scaleLinear(value, extent, [frame.bottom, frame.top]))} />
      {spec.data.reference ? (
        <SelectableMark
          id={spec.data.reference.id}
          label={`${spec.data.reference.label}: ${formatVisualizationValue(spec.data.reference.value, spec.format)}`}
          colorRole="attention"
          selected={context.selectedId === spec.data.reference.id}
          onSelect={context.select}
        >
          <line
            className="viz-reference-line"
            x1={frame.left}
            y1={scaleLinear(spec.data.reference.value, extent, [frame.bottom, frame.top])}
            x2={frame.right}
            y2={scaleLinear(spec.data.reference.value, extent, [frame.bottom, frame.top])}
          />
          <text
            className="viz-reference-label"
            x={frame.left + 4}
            y={scaleLinear(spec.data.reference.value, extent, [frame.bottom, frame.top]) - 6}
          >
            {spec.data.reference.label}
          </text>
        </SelectableMark>
      ) : null}
      {spec.data.series.map((series, seriesIndex) => {
        const points = series.values.map((value, index) => ({
          x: scaleLinear(index, [0, Math.max(1, maxPoints - 1)], [frame.left, frame.right]),
          y: scaleLinear(value.value, extent, [frame.bottom, frame.top]),
        }));
        const last = points[points.length - 1];
        const lastValue = series.values[series.values.length - 1];
        return (
          <SelectableMark
            key={series.id}
            id={series.id}
            label={`${series.label}: ${lastValue ? formatVisualizationValue(lastValue.value, spec.format) : "No value"}`}
            colorRole={series.colorRole}
            selected={context.selectedId === series.id}
            onSelect={context.select}
          >
            {seriesIndex === 0 ? <path className="viz-area" d={buildAreaPath(points, frame.bottom)} /> : null}
            <path className="viz-line" d={buildLinePath(points)} />
            <path className="viz-hit-line" d={buildLinePath(points)} />
            {points.map((point, index) => <circle key={series.values[index]!.id} className="viz-point" cx={point.x} cy={point.y} r={3} />)}
            {last && lastValue ? (
              <g transform={`translate(${last.x - 6},${last.y})`}>
                <text className="viz-direct-label" x={0} y={-8} textAnchor="end">{series.label}</text>
                <text className="viz-direct-value" x={0} y={8} textAnchor="end">{formatVisualizationValue(lastValue.value, spec.format)}</text>
              </g>
            ) : null}
          </SelectableMark>
        );
      })}
      <CategoricalAxis labels={spec.data.series[0]?.values.map((value) => value.label) ?? []} frame={frame} size={context.size} />
    </g>
  );
}

function GroupedBarRenderer({ spec, context }: { spec: GroupedBarVisualizationSpec; context: RendererContext }) {
  const frame = chartFrame(context.size);
  const values = spec.data.categories.flatMap((category) => category.values.map((entry) => entry.value));
  const extent: [number, number] = [0, Math.max(1, ...values)];
  const categoryWidth = (frame.right - frame.left) / Math.max(1, spec.data.categories.length);
  const groupWidth = categoryWidth * 0.68;
  const barWidth = groupWidth / Math.max(1, spec.data.series.length);

  return (
    <g>
      <PlotGrid frame={frame} ticks={gridTicks(extent, 4).map((value) => scaleLinear(value, extent, [frame.bottom, frame.top]))} />
      {spec.data.categories.map((category, categoryIndex) => {
        const categoryStart = frame.left + categoryIndex * categoryWidth + (categoryWidth - groupWidth) / 2;
        return (
          <g key={category.id}>
            {category.values.map((entry, entryIndex) => {
              const series = spec.data.series.find((candidate) => candidate.id === entry.seriesId);
              if (!series) return null;
              const x = categoryStart + entryIndex * barWidth;
              const y = scaleLinear(entry.value, extent, [frame.bottom, frame.top]);
              return (
                <SelectableMark
                  key={`${category.id}:${entry.seriesId}`}
                  id={`${category.id}:${entry.seriesId}`}
                  label={`${category.label}, ${series.label}: ${formatVisualizationValue(entry.value, spec.format)}`}
                  colorRole={series.colorRole}
                  selected={context.selectedId === `${category.id}:${entry.seriesId}`}
                  onSelect={context.select}
                >
                  <rect className="viz-bar" x={x + 1} y={y} width={Math.max(4, barWidth - 3)} height={frame.bottom - y} rx={Math.min(5, barWidth / 3)} />
                  {context.size !== "compact" ? <text className="viz-bar-value" x={x + barWidth / 2} y={y - 6} textAnchor="middle">{formatVisualizationValue(entry.value, spec.format)}</text> : null}
                </SelectableMark>
              );
            })}
            <text className="viz-axis-label" x={frame.left + categoryIndex * categoryWidth + categoryWidth / 2} y={frame.bottom + 18} textAnchor="middle">
              {truncateLabel(category.label, context.size === "compact" ? 8 : 12)}
            </text>
          </g>
        );
      })}
      <SeriesKey series={spec.data.series} x={frame.left} y={12} />
    </g>
  );
}

function DonutRenderer({ spec, context }: { spec: DonutVisualizationSpec; context: RendererContext }) {
  const { width, height } = VIEWBOX_BY_SIZE[context.size];
  const total = spec.data.slices.reduce((sum, slice) => sum + Math.max(0, slice.value), 0);
  const radius = Math.min(height * 0.31, width * 0.2);
  const centerX = context.size === "compact" ? width * 0.34 : width * 0.31;
  const centerY = height * 0.51;
  let cursor = -Math.PI / 2;

  return (
    <g>
      <circle className="viz-donut-track" cx={centerX} cy={centerY} r={radius} />
      {spec.data.slices.map((slice) => {
        const angle = total > 0 ? (Math.max(0, slice.value) / total) * Math.PI * 2 : 0;
        const start = cursor;
        const end = cursor + Math.max(0, angle - 0.025);
        cursor += angle;
        return (
          <SelectableMark
            key={slice.id}
            id={slice.id}
            label={`${slice.label}: ${formatVisualizationValue(slice.value, spec.format)}`}
            colorRole={slice.colorRole ?? "neutral"}
            selected={context.selectedId === slice.id}
            onSelect={context.select}
          >
            <path className="viz-donut-arc" d={buildDonutArc(centerX, centerY, radius, start, end)} />
          </SelectableMark>
        );
      })}
      <text className="viz-donut-center" x={centerX} y={centerY - 2} textAnchor="middle">{spec.data.centerLabel ?? "Total"}</text>
      <text className="viz-donut-total" x={centerX} y={centerY + 17} textAnchor="middle">{formatVisualizationValue(total, spec.format)}</text>
      <g transform={`translate(${width * 0.57},${Math.max(18, height * 0.18)})`}>
        {spec.data.slices.map((slice, index) => (
          <g key={slice.id} transform={`translate(0,${index * Math.min(38, height * 0.16)})`} data-color-role={slice.colorRole ?? "neutral"}>
            <circle className="viz-key-dot" cx={0} cy={0} r={4} />
            <text className="viz-direct-label" x={12} y={-2}>{truncateLabel(slice.label, context.size === "compact" ? 10 : 18)}</text>
            <text className="viz-direct-value" x={12} y={13}>{formatVisualizationValue(slice.value, spec.format)}</text>
          </g>
        ))}
      </g>
    </g>
  );
}

function FunnelRenderer({ spec, context }: { spec: FunnelVisualizationSpec; context: RendererContext }) {
  const { width, height } = VIEWBOX_BY_SIZE[context.size];
  const maximum = Math.max(1, ...spec.data.stages.map((stage) => stage.value));
  const top = 14;
  const gap = context.size === "compact" ? 6 : 9;
  const rowHeight = (height - top * 2 - gap * (spec.data.stages.length - 1)) / spec.data.stages.length;

  return (
    <g>
      {spec.data.stages.map((stage, index) => {
        const widthRatio = 0.38 + 0.62 * (stage.value / maximum);
        const stageWidth = (width - 64) * widthRatio;
        const x = (width - stageWidth) / 2;
        const y = top + index * (rowHeight + gap);
        return (
          <SelectableMark
            key={stage.id}
            id={stage.id}
            label={`${stage.label}: ${formatVisualizationValue(stage.value, spec.format)}`}
            colorRole={stage.colorRole ?? "neutral"}
            selected={context.selectedId === stage.id}
            onSelect={context.select}
          >
            <rect className="viz-funnel-stage" x={x} y={y} width={stageWidth} height={rowHeight} rx={Math.min(10, rowHeight / 3)} />
            <text className="viz-funnel-label" x={x + 12} y={y + rowHeight / 2 + 4}>{truncateLabel(stage.label, 18)}</text>
            <text className="viz-funnel-value" x={x + stageWidth - 12} y={y + rowHeight / 2 + 4} textAnchor="end">{formatVisualizationValue(stage.value, spec.format)}</text>
          </SelectableMark>
        );
      })}
    </g>
  );
}

function NetworkRenderer({ spec, context }: { spec: NetworkVisualizationSpec; context: RendererContext }) {
  const { width, height } = VIEWBOX_BY_SIZE[context.size];
  const layout = layoutNetwork(spec.data.nodes, spec.data.edges, width, height);
  const positions = new Map(layout.map((node) => [node.id, node]));

  return (
    <g>
      <g className="viz-network-edges">
        {spec.data.edges.map((edge) => {
          const source = positions.get(edge.sourceId);
          const target = positions.get(edge.targetId);
          if (!source || !target) return null;
          return <line key={edge.id} x1={source.x} y1={source.y} x2={target.x} y2={target.y} strokeWidth={clamp(edge.value ?? 1, 1, 5)} />;
        })}
      </g>
      {spec.data.nodes.map((node) => {
        const point = positions.get(node.id);
        if (!point) return null;
        return (
          <SelectableMark
            key={node.id}
            id={node.id}
            label={`${node.label}${node.value !== undefined ? `: ${formatVisualizationValue(node.value, spec.format)}` : ""}`}
            colorRole={node.colorRole ?? "neutral"}
            selected={context.selectedId === node.id}
            onSelect={context.select}
          >
            <circle className="viz-network-halo" cx={point.x} cy={point.y} r={point.radius + 7} />
            <circle className="viz-network-node" cx={point.x} cy={point.y} r={point.radius} />
            <text className="viz-network-label" x={point.x} y={point.y + point.radius + 15} textAnchor="middle">{truncateLabel(node.label, context.size === "compact" ? 9 : 16)}</text>
          </SelectableMark>
        );
      })}
    </g>
  );
}

function MapRenderer({ spec, context }: { spec: GeographicMapVisualizationSpec; context: RendererContext }) {
  const { width, height } = VIEWBOX_BY_SIZE[context.size];
  const values = spec.data.regions.map((region) => region.value);
  const [minimum, maximum] = numericExtent(values);
  const left = 10;
  const right = width - 10;
  const top = 10;
  const bottom = height - 10;

  return (
    <g>
      <path className="viz-map-graticule" d={`M${left},${height / 2} H${right} M${width / 2},${top} V${bottom}`} />
      {spec.data.regions.map((region) => {
        const trustedRegion = SCHEMATIC_REGION_GEOMETRY[region.regionId];
        const points = trustedRegion.polygon.map((point) => ({
          x: scaleLinear(point.x, [0, 780], [left, right]),
          y: scaleLinear(point.y, [0, 360], [top, bottom]),
        }));
        const centroid = polygonCentroid(points);
        const intensity = scaleLinear(region.value, [minimum, maximum], [0.38, 1]);
        const label = region.label ?? trustedRegion.label;
        return (
          <SelectableMark
            key={region.id}
            id={region.id}
            label={`${label}: ${formatVisualizationValue(region.value, spec.format)}`}
            colorRole={region.colorRole ?? "primary"}
            selected={context.selectedId === region.id}
            onSelect={context.select}
          >
            <polygon className="viz-map-region" points={toPointsAttribute(points)} style={{ opacity: intensity }} />
            <text className="viz-map-label" x={centroid.x} y={centroid.y - 2} textAnchor="middle">{context.size === "compact" ? formatVisualizationValue(region.value, spec.format) : truncateLabel(label, 14)}</text>
            {context.size !== "compact" ? <text className="viz-map-value" x={centroid.x} y={centroid.y + 12} textAnchor="middle">{formatVisualizationValue(region.value, spec.format)}</text> : null}
          </SelectableMark>
        );
      })}
    </g>
  );
}

function ScatterRenderer({ spec, context }: { spec: ScatterVisualizationSpec; context: RendererContext }) {
  const frame = chartFrame(context.size);
  const xExtent = numericExtent(spec.data.points.map((point) => point.x), true);
  const yExtent = numericExtent(spec.data.points.map((point) => point.y), true);

  return (
    <g>
      <PlotGrid frame={frame} ticks={gridTicks(yExtent, 4).map((value) => scaleLinear(value, yExtent, [frame.bottom, frame.top]))} vertical />
      {spec.data.points.map((point) => {
        const x = scaleLinear(point.x, xExtent, [frame.left, frame.right]);
        const y = scaleLinear(point.y, yExtent, [frame.bottom, frame.top]);
        const radius = clamp(point.size ?? 8, 6, context.size === "compact" ? 12 : 18);
        return (
          <SelectableMark
            key={point.id}
            id={point.id}
            label={`${point.label}. ${spec.data.xLabel}: ${formatVisualizationValue(point.x, spec.format)}. ${spec.data.yLabel}: ${formatVisualizationValue(point.y, spec.format)}.`}
            colorRole={point.colorRole ?? "primary"}
            selected={context.selectedId === point.id}
            onSelect={context.select}
          >
            <circle className="viz-scatter-halo" cx={x} cy={y} r={radius + 5} />
            <circle className="viz-scatter-point" cx={x} cy={y} r={radius} />
            <text className="viz-scatter-label" x={x} y={y - radius - 7} textAnchor="middle">{truncateLabel(point.label, context.size === "compact" ? 8 : 14)}</text>
          </SelectableMark>
        );
      })}
      <text className="viz-axis-title" x={(frame.left + frame.right) / 2} y={frame.bottom + 25} textAnchor="middle">{spec.data.xLabel}</text>
      <text className="viz-axis-title" transform={`translate(12 ${(frame.top + frame.bottom) / 2}) rotate(-90)`} textAnchor="middle">{spec.data.yLabel}</text>
    </g>
  );
}

function HeatmapRenderer({ spec, context }: { spec: HeatmapVisualizationSpec; context: RendererContext }) {
  const { width, height } = VIEWBOX_BY_SIZE[context.size];
  const left = context.size === "compact" ? 58 : 86;
  const top = context.size === "compact" ? 24 : 30;
  const right = 10;
  const bottom = 18;
  const cellWidth = (width - left - right) / spec.data.columns.length;
  const cellHeight = (height - top - bottom) / spec.data.rows.length;
  const extent = numericExtent(spec.data.cells.map((cell) => cell.value));
  const cellMap = new Map(spec.data.cells.map((cell) => [`${cell.rowId}:${cell.columnId}`, cell]));

  return (
    <g>
      {spec.data.columns.map((column, index) => (
        <text key={column.id} className="viz-axis-label" x={left + index * cellWidth + cellWidth / 2} y={14} textAnchor="middle">
          {truncateLabel(column.label, context.size === "compact" ? 3 : 8)}
        </text>
      ))}
      {spec.data.rows.map((row, rowIndex) => (
        <g key={row.id}>
          <text className="viz-axis-label" x={left - 8} y={top + rowIndex * cellHeight + cellHeight / 2 + 4} textAnchor="end">{truncateLabel(row.label, context.size === "compact" ? 8 : 14)}</text>
          {spec.data.columns.map((column, columnIndex) => {
            const cell = cellMap.get(`${row.id}:${column.id}`);
            if (!cell) return null;
            const opacity = scaleLinear(cell.value, extent, [0.16, 0.95]);
            const x = left + columnIndex * cellWidth;
            const y = top + rowIndex * cellHeight;
            return (
              <SelectableMark
                key={cell.id}
                id={cell.id}
                label={`${row.label}, ${column.label}: ${formatVisualizationValue(cell.value, spec.format)}`}
                colorRole="primary"
                selected={context.selectedId === cell.id}
                onSelect={context.select}
              >
                <rect className="viz-heat-cell" x={x + 2} y={y + 2} width={Math.max(4, cellWidth - 4)} height={Math.max(4, cellHeight - 4)} rx={Math.min(7, cellHeight / 5)} style={{ opacity }} />
                {context.size !== "compact" ? <text className="viz-heat-value" x={x + cellWidth / 2} y={y + cellHeight / 2 + 4} textAnchor="middle">{formatVisualizationValue(cell.value, spec.format)}</text> : null}
              </SelectableMark>
            );
          })}
        </g>
      ))}
    </g>
  );
}

function TimelineRenderer({ spec, context }: { spec: TimelineVisualizationSpec; context: RendererContext }) {
  const { width, height } = VIEWBOX_BY_SIZE[context.size];
  const dates = spec.data.events.map((event) => Date.parse(event.date));
  const extent = numericExtent(dates);
  const left = context.size === "compact" ? 24 : 42;
  const right = width - left;
  const lineY = height * 0.5;

  return (
    <g>
      <line className="viz-timeline-line" x1={left} y1={lineY} x2={right} y2={lineY} />
      {spec.data.events.map((event, index) => {
        const x = scaleLinear(Date.parse(event.date), extent, [left, right]);
        const above = index % 2 === 0;
        const labelY = above ? lineY - 30 : lineY + 39;
        const role = event.colorRole ?? timelineRole(event.state);
        return (
          <SelectableMark
            key={event.id}
            id={event.id}
            label={`${event.label}, ${formatDate(event.date)}${event.detail ? `, ${event.detail}` : ""}`}
            colorRole={role}
            selected={context.selectedId === event.id}
            onSelect={context.select}
          >
            <line className="viz-timeline-stem" x1={x} y1={lineY} x2={x} y2={above ? lineY - 20 : lineY + 20} />
            <circle className="viz-timeline-node" cx={x} cy={lineY} r={event.state === "current" ? 8 : 6} />
            <text className="viz-timeline-label" x={x} y={labelY} textAnchor="middle">{truncateLabel(event.label, context.size === "compact" ? 8 : 13)}</text>
            <text className="viz-timeline-date" x={x} y={labelY + (above ? -13 : 14)} textAnchor="middle">{formatDate(event.date, context.size === "compact")}</text>
          </SelectableMark>
        );
      })}
    </g>
  );
}

function EmptyVisualizationState({ size, title }: { size: VisualizationSize; title: string }) {
  const announcementsEnabled = useSurfaceAnnouncementsEnabled();
  const { width, height } = VIEWBOX_BY_SIZE[size];
  return (
    <g
      className="viz-empty-state"
      role={announcementsEnabled ? "status" : undefined}
      aria-label={`${title} has no data available`}
    >
      <rect x={width * 0.34} y={height * 0.29} width={width * 0.32} height={height * 0.34} rx={14} />
      <line x1={width * 0.41} y1={height * 0.5} x2={width * 0.46} y2={height * 0.43} />
      <line x1={width * 0.46} y1={height * 0.43} x2={width * 0.51} y2={height * 0.47} />
      <line x1={width * 0.51} y1={height * 0.47} x2={width * 0.58} y2={height * 0.38} />
      <text x={width / 2} y={height * 0.76} textAnchor="middle">No data available</text>
    </g>
  );
}

function SelectableMark({
  id,
  label,
  colorRole,
  selected,
  onSelect,
  children,
}: {
  id: string;
  label: string;
  colorRole: ColorRole;
  selected: boolean;
  onSelect: (id: string) => void;
  children: ReactNode;
}) {
  const interaction = useContext(VisualizationInteractionContext);
  const interactive = interaction.enabled;
  const isTabStop = interaction.activeMarkId === id;
  const setMarkRef = useCallback((element: SVGGElement | null) => {
    interaction.registerMark(id, element);
  }, [id, interaction.registerMark]);

  const onKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(id);
      return;
    }
    if (interaction.moveFocus(id, event.key)) {
      event.preventDefault();
    }
  };

  return (
    <g
      ref={interactive ? setMarkRef : undefined}
      className={interactive ? "viz-mark viz-selectable" : "viz-mark"}
      data-color-role={colorRole}
      data-interactive={interactive ? "true" : "false"}
      data-selected={selected ? "true" : "false"}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? (isTabStop ? 0 : -1) : undefined}
      aria-label={interactive ? label : undefined}
      aria-pressed={interactive ? selected : undefined}
      onClick={interactive ? () => {
        interaction.setActiveMarkId(id);
        onSelect(id);
      } : undefined}
      onFocus={interactive ? () => interaction.setActiveMarkId(id) : undefined}
      onKeyDown={interactive ? onKeyDown : undefined}
    >
      {children}
    </g>
  );
}

interface VisualizationSummaryItem {
  id: string;
  label: string;
  value: string;
}

interface VisualizationSummary {
  items: VisualizationSummaryItem[];
  totalItems: number;
}

const MOBILE_SUMMARY_LIMIT = 6;

function MobileVisualizationSummary({ spec }: { spec: VisualizationSpec }) {
  const summary = getMobileVisualizationSummary(spec);
  if (summary.items.length === 0) return null;

  return (
    <section
      className="viz-mobile-summary"
      aria-label={`${spec.title} key values`}
      data-total-items={summary.totalItems}
    >
      <h4>Key values</h4>
      <dl>
        {summary.items.map((item) => (
          <div key={item.id}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>
      {summary.totalItems > summary.items.length ? (
        <p>Showing {summary.items.length} of {summary.totalItems} values.</p>
      ) : null}
    </section>
  );
}

function AccessibleDataEquivalent({ id, spec }: { id: string; spec: VisualizationSpec }) {
  if (spec.kind === "metric") {
    const trend = spec.data.trend ?? [];
    return (
      <div id={id} className="viz-data-equivalent" data-row-count={trend.length}>
        <table>
          <caption>{spec.title} trend values</caption>
          <thead>
            <tr><th scope="col">Period</th><th scope="col">Value</th></tr>
          </thead>
          <tbody>
            {trend.map((point) => (
              <tr key={point.id}>
                <th scope="row">{point.label}</th>
                <td>{formatVisualizationValue(point.value, spec.format)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (spec.kind === "line_area") {
    const rows = spec.data.series.flatMap((series) => (
      series.values.map((point) => ({ series, point }))
    ));
    return (
      <div id={id} className="viz-data-equivalent" data-row-count={rows.length}>
        <table>
          <caption>{spec.title} time-series values</caption>
          <thead>
            <tr><th scope="col">Series</th><th scope="col">Period</th><th scope="col">Value</th></tr>
          </thead>
          <tbody>
            {rows.map(({ series, point }) => (
              <tr key={`${series.id}:${point.id}`}>
                <th scope="row">{series.label}</th>
                <td>{point.label}</td>
                <td>{formatVisualizationValue(point.value, spec.format)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {spec.data.reference ? (
          <p>{spec.data.reference.label}: {formatVisualizationValue(spec.data.reference.value, spec.format)}</p>
        ) : null}
      </div>
    );
  }

  if (spec.kind === "network") {
    const nodes = new Map(spec.data.nodes.map((node) => [node.id, node.label]));
    return (
      <div id={id} className="viz-data-equivalent" data-row-count={spec.data.edges.length}>
        <table>
          <caption>{spec.title} network relationships</caption>
          <thead>
            <tr>
              <th scope="col">Relationship</th>
              <th scope="col">Source</th>
              <th scope="col">Target</th>
              <th scope="col">Weight</th>
            </tr>
          </thead>
          <tbody>
            {spec.data.edges.map((edge) => (
              <tr key={edge.id}>
                <th scope="row">{edge.label ?? "Connects to"}</th>
                <td>{nodes.get(edge.sourceId) ?? edge.sourceId}</td>
                <td>{nodes.get(edge.targetId) ?? edge.targetId}</td>
                <td>{edge.value === undefined ? "Not specified" : formatVisualizationValue(edge.value, spec.format)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return null;
}

function hasDetailedDataEquivalent(spec: VisualizationSpec) {
  if (spec.kind === "metric") return (spec.data.trend?.length ?? 0) > 0;
  if (spec.kind === "line_area") return spec.data.series.some((series) => series.values.length > 0);
  if (spec.kind === "network") return spec.data.edges.length > 0;
  return false;
}

function getMobileVisualizationSummary(spec: VisualizationSpec): VisualizationSummary {
  let items: VisualizationSummaryItem[];

  switch (spec.kind) {
    case "metric": {
      const trend = spec.data.trend ?? [];
      const last = trend[trend.length - 1];
      items = [
        { id: `${spec.id}:value`, label: spec.data.label, value: formatVisualizationValue(spec.data.value, spec.format) },
        ...(spec.data.delta === undefined ? [] : [{
          id: `${spec.id}:delta`,
          label: spec.data.deltaLabel ?? "Change",
          value: `${spec.data.delta >= 0 ? "+" : ""}${formatVisualizationValue(spec.data.delta, { ...spec.format, unit: undefined })}`,
        }]),
        ...(last ? [{ id: last.id, label: `Latest, ${last.label}`, value: formatVisualizationValue(last.value, spec.format) }] : []),
      ];
      break;
    }
    case "line_area":
      items = [
        ...(spec.data.reference ? [{
          id: spec.data.reference.id,
          label: spec.data.reference.label,
          value: formatVisualizationValue(spec.data.reference.value, spec.format),
        }] : []),
        ...spec.data.series.flatMap((series) => {
          const last = series.values[series.values.length - 1];
          return last ? [{
            id: series.id,
            label: `${series.label}, ${last.label}`,
            value: formatVisualizationValue(last.value, spec.format),
          }] : [];
        }),
      ];
      break;
    case "grouped_bar":
      items = spec.data.categories.flatMap((category) => category.values.flatMap((entry) => {
        const series = spec.data.series.find((candidate) => candidate.id === entry.seriesId);
        return series ? [{
          id: `${category.id}:${entry.seriesId}`,
          label: `${category.label}, ${series.label}`,
          value: formatVisualizationValue(entry.value, spec.format),
        }] : [];
      }));
      break;
    case "donut":
      items = spec.data.slices.map((slice) => ({
        id: slice.id,
        label: slice.label,
        value: formatVisualizationValue(slice.value, spec.format),
      }));
      break;
    case "funnel":
      items = spec.data.stages.map((stage) => ({
        id: stage.id,
        label: stage.label,
        value: formatVisualizationValue(stage.value, spec.format),
      }));
      break;
    case "network": {
      const degree = new Map(spec.data.nodes.map((node) => [node.id, 0]));
      for (const edge of spec.data.edges) {
        degree.set(edge.sourceId, (degree.get(edge.sourceId) ?? 0) + 1);
        degree.set(edge.targetId, (degree.get(edge.targetId) ?? 0) + 1);
      }
      items = spec.data.nodes.map((node) => ({
        id: node.id,
        label: node.label,
        value: [
          node.value === undefined ? null : formatVisualizationValue(node.value, spec.format),
          `${degree.get(node.id) ?? 0} relationships`,
        ].filter(Boolean).join(" · "),
      }));
      break;
    }
    case "geographic_map":
      items = spec.data.regions.map((region) => ({
        id: region.id,
        label: region.label ?? SCHEMATIC_REGION_GEOMETRY[region.regionId].label,
        value: formatVisualizationValue(region.value, spec.format),
      }));
      break;
    case "scatter":
      items = spec.data.points.map((point) => ({
        id: point.id,
        label: point.label,
        value: `${spec.data.xLabel} ${formatVisualizationValue(point.x, spec.format)} · ${spec.data.yLabel} ${formatVisualizationValue(point.y, spec.format)}`,
      }));
      break;
    case "heatmap": {
      const rows = new Map(spec.data.rows.map((row) => [row.id, row.label]));
      const columns = new Map(spec.data.columns.map((column) => [column.id, column.label]));
      items = [...spec.data.cells]
        .sort((left, right) => right.value - left.value)
        .map((cell) => ({
          id: cell.id,
          label: `${rows.get(cell.rowId) ?? cell.rowId}, ${columns.get(cell.columnId) ?? cell.columnId}`,
          value: formatVisualizationValue(cell.value, spec.format),
        }));
      break;
    }
    case "timeline":
      items = [...spec.data.events]
        .sort((left, right) => Date.parse(left.date) - Date.parse(right.date))
        .map((event) => ({
          id: event.id,
          label: event.label,
          value: `${formatDate(event.date)}${event.detail ? ` · ${event.detail}` : ""}`,
        }));
      break;
  }

  return {
    totalItems: items.length,
    items: items.slice(0, MOBILE_SUMMARY_LIMIT),
  };
}

export function getVisualizationMarkIds(spec: VisualizationSpec): string[] {
  let ids: string[];
  switch (spec.kind) {
    case "metric": ids = (spec.data.trend ?? []).map((point) => point.id); break;
    case "line_area": ids = [
      ...(spec.data.reference ? [spec.data.reference.id] : []),
      ...spec.data.series.map((series) => series.id),
    ]; break;
    case "grouped_bar": ids = spec.data.categories.flatMap((category) => (
      category.values.map((entry) => `${category.id}:${entry.seriesId}`)
    )); break;
    case "donut": ids = spec.data.slices.map((slice) => slice.id); break;
    case "funnel": ids = spec.data.stages.map((stage) => stage.id); break;
    case "network": ids = spec.data.nodes.map((node) => node.id); break;
    case "geographic_map": ids = spec.data.regions.map((region) => region.id); break;
    case "scatter": ids = spec.data.points.map((point) => point.id); break;
    case "heatmap": ids = spec.data.cells.map((cell) => cell.id); break;
    case "timeline": ids = spec.data.events.map((event) => event.id); break;
  }
  return [...new Set(ids)];
}

export function resolveNextVisualizationMarkId(
  markIds: readonly string[],
  currentId: string,
  key: string,
): string | null {
  if (markIds.length === 0) return null;
  if (key === "Home") return markIds[0] ?? null;
  if (key === "End") return markIds[markIds.length - 1] ?? null;

  const delta = key === "ArrowRight" || key === "ArrowDown"
    ? 1
    : key === "ArrowLeft" || key === "ArrowUp"
      ? -1
      : 0;
  if (delta === 0) return null;

  const currentIndex = Math.max(0, markIds.indexOf(currentId));
  return markIds[(currentIndex + delta + markIds.length) % markIds.length] ?? null;
}

interface Frame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function chartFrame(size: VisualizationSize): Frame {
  const { width, height } = VIEWBOX_BY_SIZE[size];
  return {
    left: size === "compact" ? 24 : 34,
    right: width - (size === "expanded" ? 34 : 20),
    top: size === "compact" ? 22 : 30,
    bottom: height - (size === "compact" ? 30 : 34),
  };
}

function PlotGrid({ frame, ticks, vertical = false }: { frame: Frame; ticks: number[]; vertical?: boolean }) {
  return (
    <g className="viz-grid" aria-hidden="true">
      {ticks.map((tick, index) => <line key={`horizontal:${index}`} x1={frame.left} y1={tick} x2={frame.right} y2={tick} />)}
      {vertical ? [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
        const x = frame.left + ratio * (frame.right - frame.left);
        return <line key={`vertical:${ratio}`} x1={x} y1={frame.top} x2={x} y2={frame.bottom} />;
      }) : null}
    </g>
  );
}

function CategoricalAxis({ labels, frame, size }: { labels: string[]; frame: Frame; size: VisualizationSize }) {
  if (labels.length === 0) return null;
  const visible = size === "compact" ? new Set([0, labels.length - 1]) : new Set(labels.map((_, index) => index));
  return (
    <g>
      {labels.map((label, index) => visible.has(index) ? (
        <text
          key={`${label}:${index}`}
          className="viz-axis-label"
          x={scaleLinear(index, [0, Math.max(1, labels.length - 1)], [frame.left, frame.right])}
          y={frame.bottom + 19}
          textAnchor={index === 0 ? "start" : index === labels.length - 1 ? "end" : "middle"}
        >{truncateLabel(label, 8)}</text>
      ) : null)}
    </g>
  );
}

function SeriesKey({ series, x, y }: { series: Array<{ id: string; label: string; colorRole: ColorRole }>; x: number; y: number }) {
  let offset = 0;
  return (
    <g transform={`translate(${x},${y})`}>
      {series.map((item) => {
        const currentOffset = offset;
        offset += 22 + item.label.length * 6.5;
        return (
          <g key={item.id} transform={`translate(${currentOffset},0)`} data-color-role={item.colorRole}>
            <rect className="viz-key-swatch" x={0} y={-6} width={12} height={4} rx={2} />
            <text className="viz-axis-label" x={18} y={0}>{item.label}</text>
          </g>
        );
      })}
    </g>
  );
}

function gridTicks(extent: readonly [number, number], count: number) {
  return Array.from({ length: count }, (_, index) => scaleLinear(index, [0, Math.max(1, count - 1)], extent));
}

function toPointsAttribute(points: readonly Point2D[]) {
  return points.map((point) => `${Math.round(point.x * 10) / 10},${Math.round(point.y * 10) / 10}`).join(" ");
}

function timelineRole(state: TimelineVisualizationSpec["data"]["events"][number]["state"]): ColorRole {
  if (state === "complete") return "comparison";
  if (state === "current") return "selection";
  if (state === "risk") return "risk";
  return "neutral";
}

function formatDate(value: string, short = false) {
  try {
    return new Intl.DateTimeFormat(undefined, short ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
  } catch {
    return value;
  }
}

export function formatVisualizationValue(value: number, format?: VisualizationNumberFormat) {
  const decimals = format?.decimals ?? (Number.isInteger(value) ? 0 : 1);
  try {
    const formatted = new Intl.NumberFormat(undefined, {
      style: format?.style ?? "decimal",
      currency: format?.style === "currency" ? format.currency : undefined,
      notation: format?.compact ? "compact" : "standard",
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
    return format?.unit ? `${formatted}${format.unit}` : formatted;
  } catch {
    const fallback = value.toFixed(decimals);
    return format?.unit ? `${fallback}${format.unit}` : fallback;
  }
}

function truncateLabel(label: string, maximum: number) {
  return label.length <= maximum ? label : `${label.slice(0, Math.max(1, maximum - 1))}…`;
}

function kindLabel(kind: VisualizationSpec["kind"]) {
  return kind.replaceAll("_", " ");
}
