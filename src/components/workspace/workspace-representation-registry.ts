import { selectCompiledComparisonPlan } from "@/components/workspace/CompiledComparisonMatrix";
import {
  selectCompiledAlignedTable,
  type CompiledAlignedTableModel,
} from "@/components/workspace/CompiledAlignedTable";
import {
  selectCompiledConsequencePreview,
  type CompiledConsequencePreviewModel,
} from "@/components/workspace/CompiledConsequencePreview";
import {
  selectCompiledDocumentEditor,
  type CompiledDocumentEditorModel,
} from "@/components/workspace/CompiledDocumentEditor";
import {
  selectCompiledDecisionBrief,
  type CompiledDecisionBriefModel,
} from "@/components/workspace/CompiledDecisionBrief";
import {
  selectCompiledDependencyMap,
  type CompiledDependencyMapModel,
} from "@/components/workspace/CompiledDependencyMap";
import {
  selectCompiledCalendarSequenceFlow,
  type CompiledSequenceFlowModel,
} from "@/components/workspace/CompiledSequenceFlow";
import {
  selectCompiledResumeSummary,
  type CompiledResumeSummaryModel,
} from "@/components/workspace/CompiledResumeSummary";
import type { ContextCapsuleV1, ContextResumeBriefV1 } from "@/context-capsules";
import type { WorkflowDependencyMapV1 } from "@/control-plane/workflow-dependency-map";
import {
  readCapabilityExceptionDashboardSurfaceProps,
  type CapabilityExceptionDashboardV1,
} from "@/local-context/capability-exception-dashboard";
import type { SurfaceNode } from "@/surface-engine/blueprint";
import {
  REPRESENTATION_KINDS,
  readClaimSourceMatrixSurfaceProps,
  readOrderedTemporalChartProps,
  type ClaimSourceMatrixV1,
  type CompiledSurfacePlanV1,
  type OrderedTemporalChartProps,
  type RepresentationKind,
} from "@/surface-compiler";
import {
  isVisualizationSpec,
  type GroupedBarVisualizationSpec,
  type LineAreaVisualizationSpec,
  type VisualizationSize,
} from "@/visualizations";
import type { SurfaceInstance } from "@/workspace/types";

export const WORKSPACE_REPRESENTATION_RENDERER_IDS = [
  "compiled_aligned_table",
  "compiled_claim_source_matrix",
  "compiled_comparison_matrix",
  "compiled_consequence_preview",
  "compiled_decision_brief",
  "compiled_dependency_map",
  "compiled_document_editor",
  "compiled_exception_dashboard",
  "compiled_resume_summary",
  "compiled_sequence_flow",
  "data_visualization",
] as const;

export type WorkspaceRepresentationRendererId =
  (typeof WORKSPACE_REPRESENTATION_RENDERER_IDS)[number];

export type WorkspaceRepresentationSelection =
  | {
      representationKind: "aligned_table";
      rendererId: "compiled_aligned_table";
      model: CompiledAlignedTableModel;
    }
  | {
      representationKind: "resume_summary";
      rendererId: "compiled_resume_summary";
      model: CompiledResumeSummaryModel;
    }
  | {
      representationKind: "decision_brief";
      rendererId: "compiled_decision_brief";
      model: CompiledDecisionBriefModel;
    }
  | {
      representationKind: "dependency_map";
      rendererId: "compiled_dependency_map";
      model: CompiledDependencyMapModel;
    }
  | {
      representationKind: "claim_source_matrix";
      rendererId: "compiled_claim_source_matrix";
      matrix: ClaimSourceMatrixV1;
    }
  | {
      representationKind: "comparison_matrix";
      rendererId: "compiled_comparison_matrix";
      plan: CompiledSurfacePlanV1;
    }
  | {
      representationKind: "consequence_preview";
      rendererId: "compiled_consequence_preview";
      model: CompiledConsequencePreviewModel;
    }
  | {
      representationKind: "document_editor";
      rendererId: "compiled_document_editor";
      model: CompiledDocumentEditorModel;
    }
  | {
      representationKind: "exception_dashboard";
      rendererId: "compiled_exception_dashboard";
      dashboard: CapabilityExceptionDashboardV1;
    }
  | {
      representationKind: "common_scale_chart" | "time_series";
      rendererId: "data_visualization";
      componentType: "data_visualization";
      node: SurfaceNode<"data_visualization">;
    }
  | {
      representationKind: "sequence_flow";
      rendererId: "compiled_sequence_flow";
      model: CompiledSequenceFlowModel;
    };

export interface WorkspaceRepresentationContext {
  resumedContextCapsule: ContextCapsuleV1 | null;
  resumedContextBrief: ContextResumeBriefV1 | null;
  workflowDependencyMap?: WorkflowDependencyMapV1 | null;
  onCloseDependencyInspection?: () => void;
}

export type WorkspaceRepresentationFallbackReason =
  | "renderer_unavailable"
  | "producer_contract_unavailable";

export interface WorkspaceRepresentationResolution {
  requestedKind: RepresentationKind;
  renderedKind: RepresentationKind | `surface_kind:${SurfaceInstance["kind"]}`;
  rendererId: WorkspaceRepresentationRendererId | null;
  fallbackReason: WorkspaceRepresentationFallbackReason | null;
  selection: WorkspaceRepresentationSelection | null;
}

interface WorkspaceRepresentationRegistration {
  rendererId: WorkspaceRepresentationRendererId;
  select: (
    surface: SurfaceInstance,
    plan: CompiledSurfacePlanV1,
    context: WorkspaceRepresentationContext,
  ) => WorkspaceRepresentationSelection | null;
}

const EMPTY_WORKSPACE_REPRESENTATION_CONTEXT: WorkspaceRepresentationContext = {
  resumedContextCapsule: null,
  resumedContextBrief: null,
  workflowDependencyMap: null,
};

/**
 * Explicit compiler-to-renderer allowlist. A representation kind with no live,
 * typed renderer remains null and continues through the existing surface-kind
 * renderer. Model output cannot add entries or provide executable markup.
 */
export const workspaceRepresentationRegistry = {
  resume_summary: {
    rendererId: "compiled_resume_summary",
    select: selectResumeSummary,
  },
  decision_brief: {
    rendererId: "compiled_decision_brief",
    select: selectDecisionBrief,
  },
  aligned_table: {
    rendererId: "compiled_aligned_table",
    select: selectAlignedTable,
  },
  structured_form: null,
  common_scale_chart: {
    rendererId: "data_visualization",
    select: selectCommonScaleChart,
  },
  comparison_matrix: {
    rendererId: "compiled_comparison_matrix",
    select: selectComparisonMatrix,
  },
  time_series: {
    rendererId: "data_visualization",
    select: selectTimeSeries,
  },
  small_multiples: null,
  sequence_flow: {
    rendererId: "compiled_sequence_flow",
    select: selectSequenceFlow,
  },
  dependency_map: {
    rendererId: "compiled_dependency_map",
    select: selectDependencyMap,
  },
  relationship_matrix: null,
  claim_source_matrix: {
    rendererId: "compiled_claim_source_matrix",
    select: selectClaimSourceMatrix,
  },
  consequence_preview: {
    rendererId: "compiled_consequence_preview",
    select: selectConsequencePreview,
  },
  exception_dashboard: {
    rendererId: "compiled_exception_dashboard",
    select: selectExceptionDashboard,
  },
  document_editor: {
    rendererId: "compiled_document_editor",
    select: selectDocumentEditor,
  },
  spatial_canvas: null,
} satisfies Record<RepresentationKind, WorkspaceRepresentationRegistration | null>;

export function selectWorkspaceRepresentation(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1 | null,
  context: WorkspaceRepresentationContext = EMPTY_WORKSPACE_REPRESENTATION_CONTEXT,
): WorkspaceRepresentationSelection | null {
  if (plan === null || surface.id !== plan.focalObjectId) return null;
  const registration = workspaceRepresentationRegistry[plan.representation.kind];
  return registration?.select(surface, plan, context) ?? null;
}

export function resolveWorkspaceRepresentation(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1 | null,
  context: WorkspaceRepresentationContext = EMPTY_WORKSPACE_REPRESENTATION_CONTEXT,
): WorkspaceRepresentationResolution | null {
  // A compiled representation describes the focal work object. Supporting
  // surfaces keep their own validated renderers and are not representation
  // failures merely because they are intentionally outside that focal binding.
  if (plan === null || surface.id !== plan.focalObjectId) return null;
  const requestedKind = plan.representation.kind;
  const registration = workspaceRepresentationRegistry[requestedKind];
  const selection = registration?.select(surface, plan, context) ?? null;

  if (selection !== null) {
    return {
      requestedKind,
      renderedKind: selection.representationKind,
      rendererId: selection.rendererId,
      fallbackReason: null,
      selection,
    };
  }

  return {
    requestedKind,
    renderedKind: `surface_kind:${surface.kind}`,
    rendererId: null,
    fallbackReason: registration === null
      ? "renderer_unavailable"
      : "producer_contract_unavailable",
    selection: null,
  };
}

export function hasExhaustiveWorkspaceRepresentationRegistry() {
  return REPRESENTATION_KINDS.every((kind) => kind in workspaceRepresentationRegistry);
}

export function hasFullyBoundWorkspaceRepresentationRegistry() {
  return REPRESENTATION_KINDS.every((kind) => workspaceRepresentationRegistry[kind] !== null);
}

function selectComparisonMatrix(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  const comparisonPlan = selectCompiledComparisonPlan(surface, plan);
  return comparisonPlan
    ? {
        representationKind: "comparison_matrix",
        rendererId: "compiled_comparison_matrix",
        plan: comparisonPlan,
      }
    : null;
}

function selectAlignedTable(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  const model = selectCompiledAlignedTable(surface, plan);
  return model
    ? {
        representationKind: "aligned_table",
        rendererId: "compiled_aligned_table",
        model,
      }
    : null;
}

function selectDecisionBrief(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  const model = selectCompiledDecisionBrief(surface, plan);
  return model
    ? {
        representationKind: "decision_brief",
        rendererId: "compiled_decision_brief",
        model,
      }
    : null;
}

function selectDependencyMap(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
  context: WorkspaceRepresentationContext,
): WorkspaceRepresentationSelection | null {
  const model = selectCompiledDependencyMap(
    surface,
    plan,
    context.workflowDependencyMap,
  );
  return model
    ? {
        representationKind: "dependency_map",
        rendererId: "compiled_dependency_map",
        model,
      }
    : null;
}

function selectResumeSummary(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
  context: WorkspaceRepresentationContext,
): WorkspaceRepresentationSelection | null {
  const model = selectCompiledResumeSummary(
    surface,
    plan,
    context.resumedContextCapsule,
    context.resumedContextBrief,
  );
  return model
    ? {
        representationKind: "resume_summary",
        rendererId: "compiled_resume_summary",
        model,
      }
    : null;
}

function selectConsequencePreview(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  const model = selectCompiledConsequencePreview(surface, plan);
  return model
    ? {
        representationKind: "consequence_preview",
        rendererId: "compiled_consequence_preview",
        model,
      }
    : null;
}

function selectDocumentEditor(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  const model = selectCompiledDocumentEditor(surface, plan);
  return model
    ? {
        representationKind: "document_editor",
        rendererId: "compiled_document_editor",
        model,
      }
    : null;
}

function selectClaimSourceMatrix(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  if (
    surface.status !== "active"
    || surface.kind !== "document"
    || plan.focalObjectId !== surface.id
    || plan.cognitiveGrammar !== "investigate"
    || plan.representation.kind !== "claim_source_matrix"
  ) {
    return null;
  }

  const matrix = readClaimSourceMatrixSurfaceProps(surface.props);
  return matrix === null
    ? null
    : {
        representationKind: "claim_source_matrix",
        rendererId: "compiled_claim_source_matrix",
        matrix,
      };
}

function selectExceptionDashboard(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  if (
    surface.id !== "foundation-capability_status"
    || surface.kind !== "capability_status"
    || surface.role !== "supporting"
    || surface.zone !== "rightRail"
    || surface.status !== "active"
    || plan.focalObjectId !== surface.id
    || plan.cognitiveGrammar !== "monitor"
    || plan.representation.kind !== "exception_dashboard"
    || surface.props.status !== "available"
    || surface.props.adapter !== "load_capability_diagnostics"
    || surface.props.didOpenExternalApp !== false
  ) {
    return null;
  }

  const dashboard = readCapabilityExceptionDashboardSurfaceProps(surface.props);
  return dashboard === null
    ? null
    : {
        representationKind: "exception_dashboard",
        rendererId: "compiled_exception_dashboard",
        dashboard,
      };
}

function selectSequenceFlow(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  const model = selectCompiledCalendarSequenceFlow(surface, plan);
  return model
    ? {
        representationKind: "sequence_flow",
        rendererId: "compiled_sequence_flow",
        model,
      }
    : null;
}

function selectCommonScaleChart(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  if (
    surface.status === "collapsed"
    || surface.kind !== "chart"
    || plan.focalObjectId !== surface.id
    || plan.representation.kind !== "common_scale_chart"
  ) {
    return null;
  }

  const chart = readCommonScaleChartProps(surface.props);
  if (chart === null) return null;
  const spec = createCommonScaleVisualizationSpec(surface.id, chart, plan);
  if (!isVisualizationSpec(spec)) return null;

  return {
    representationKind: "common_scale_chart",
    rendererId: "data_visualization",
    componentType: "data_visualization",
    node: {
      id: `${spec.id}:node`,
      type: "data_visualization",
      role: "primary_work_object",
      semanticText: spec.ariaLabel,
      props: {
        spec,
        size: visualizationSizeForDensity(plan.density),
      },
      status: "ready",
      priority: "high",
    },
  };
}

function selectTimeSeries(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): WorkspaceRepresentationSelection | null {
  if (
    surface.status === "collapsed"
    || surface.kind !== "chart"
    || plan.focalObjectId !== surface.id
    || plan.representation.kind !== "time_series"
  ) {
    return null;
  }

  const chart = readOrderedTemporalChartProps(surface.props);
  if (chart === null) return null;
  const spec = createTimeSeriesVisualizationSpec(surface.id, chart, plan);
  if (!isVisualizationSpec(spec)) return null;

  return {
    representationKind: "time_series",
    rendererId: "data_visualization",
    componentType: "data_visualization",
    node: {
      id: `${spec.id}:node`,
      type: "data_visualization",
      role: "primary_work_object",
      semanticText: spec.ariaLabel,
      props: {
        spec,
        size: visualizationSizeForDensity(plan.density),
      },
      status: "ready",
      priority: "high",
    },
  };
}

interface CommonScaleChartProps {
  title: string;
  series: Array<{ id: string; label: string; value: number }>;
}

const SEMANTIC_ID = /^[a-z0-9][a-z0-9:._-]{0,127}$/;

function readCommonScaleChartProps(
  props: Readonly<Record<string, unknown>>,
): CommonScaleChartProps | null {
  if (!isBoundedText(props.title) || !Array.isArray(props.series)) return null;
  if (props.series.length === 0 || props.series.length > 18) return null;

  const series: CommonScaleChartProps["series"] = [];
  const ids = new Set<string>();
  for (const entry of props.series) {
    if (
      !isRecord(entry)
      || !isSemanticId(entry.id)
      || ids.has(entry.id)
      || !isBoundedText(entry.label)
    ) return null;
    if (typeof entry.value !== "number" || !Number.isFinite(entry.value) || entry.value < 0) {
      return null;
    }
    ids.add(entry.id);
    series.push({ id: entry.id, label: entry.label.trim(), value: entry.value });
  }
  return { title: props.title.trim(), series };
}

function createCommonScaleVisualizationSpec(
  surfaceId: string,
  chart: CommonScaleChartProps,
  plan: CompiledSurfacePlanV1,
): GroupedBarVisualizationSpec {
  return {
    version: 1,
    id: `workspace-chart:${stableIdPart(surfaceId, 64)}:${stableTextHash(surfaceId)}`,
    kind: "grouped_bar",
    title: chart.title,
    subtitle: boundedText(plan.representation.reason),
    status: "ready",
    ariaLabel: boundedText(`${chart.title}. Magnitudes aligned on a common baseline.`),
    defaultSize: visualizationSizeForDensity(plan.density),
    data: {
      series: [{ id: "value-series", label: "Value", colorRole: "primary" }],
      categories: chart.series.map((entry) => ({
        id: `category:${entry.id}`,
        label: entry.label,
        values: [{ seriesId: "value-series", value: entry.value }],
      })),
    },
  };
}

function createTimeSeriesVisualizationSpec(
  surfaceId: string,
  chart: OrderedTemporalChartProps,
  plan: CompiledSurfacePlanV1,
): LineAreaVisualizationSpec {
  return {
    version: 1,
    id: `workspace-time-series:${stableIdPart(surfaceId, 64)}:${stableTextHash(surfaceId)}`,
    kind: "line_area",
    title: chart.title,
    subtitle: boundedText(plan.representation.reason),
    status: "ready",
    ariaLabel: boundedText(`${chart.title}. Values shown in temporal order.`),
    defaultSize: visualizationSizeForDensity(plan.density),
    data: {
      series: [{
        id: "value-series",
        label: "Value",
        colorRole: "primary",
        values: chart.series.map((entry) => ({
          id: `point:${entry.id}`,
          label: entry.label,
          value: entry.value,
        })),
      }],
    },
  };
}

function visualizationSizeForDensity(density: CompiledSurfacePlanV1["density"]): VisualizationSize {
  if (density === "focus") return "expanded";
  if (density === "dense") return "compact";
  return "standard";
}

function stableIdPart(value: string, maximumLength: number) {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maximumLength);
  return normalized || "surface";
}

function stableTextHash(value: string) {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16_777_619);
  }
  return (hash >>> 0).toString(36);
}

function boundedText(value: string) {
  const trimmed = value.trim();
  return trimmed.length <= 240 ? trimmed : `${trimmed.slice(0, 239)}…`;
}

function isBoundedText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 240;
}

function isSemanticId(value: unknown): value is string {
  return typeof value === "string" && SEMANTIC_ID.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
