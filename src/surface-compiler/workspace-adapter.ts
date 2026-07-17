import type { ObjectiveFrame, ObjectiveKind } from "@/objectives/objective-types";
import { MAIL_ACTION_GROUP_COMPARISON_INSPECT_ACTION_ID } from "@/email-intelligence/mail-action-group-comparison";
import {
  readWorkflowDependencyMapV1,
  workflowDependencyEntityId,
  workflowDependencyRelationId,
  workflowDependencyRelationLabel,
  type WorkflowDependencyMapV1,
} from "@/control-plane/workflow-dependency-map";
import {
  readExactVisibleApprovalBinding,
  type ExactVisibleApprovalBinding,
} from "@/local-context/approval-binding";
import { readProjectCatchUpJudgeApprovalPreview } from "@/project-catchup/judge-actions";
import { validateEmailDashboardSurfaceProps } from "@/surfaces/email-dashboard/email-dashboard-contract";
import type { FoundationSurfaceProps, SurfaceInstance, WorkspaceSession } from "@/workspace/types";
import {
  SURFACE_COMPILER_VERSION,
  type CognitiveGrammar,
  type CompilerComparisonV1,
  type CompilerEntityV1,
  type CompilerRelationV1,
  type CompilerRiskV1,
  type CompilerWorkflowV1,
  type CompiledSurfacePlanV1,
  type DensityMode,
  type LifecycleOperation,
  type PrecisionRequirement,
  type RepresentationNeed,
  type SourceBindingV1,
  type SourceBindingKind,
  type SurfaceCompilerInputV1,
  type SurfaceZone,
  type WorkflowObjectType,
} from "./contracts";
import { readDecisionBriefSurfaceProps } from "./decision-brief";
import type { WorkspaceAlignedTableCellV1 } from "./aligned-table";
import {
  combineCapabilityPresentationRisk,
  readCapabilityPresentationImpact,
} from "./capability-presentation-policy";
import { deriveWorkspaceCompilerReasoningState } from "./reasoning-state";
import { readWorkspaceSurfaceSemanticMetadata } from "./workspace-semantic-metadata";
import { readOrderedTemporalChartProps } from "./temporal-chart";

export interface WorkspaceCompilerAdapterOptionsV1 {
  requestId: string;
  revision: number;
  previousPlan: CompiledSurfacePlanV1 | null;
  requestedGrammar: CognitiveGrammar | null;
  representationNeed: RepresentationNeed | null;
  precisionRequirement: PrecisionRequirement | null;
  densityPreference: DensityMode | null;
  familiarity: "novel" | "occasional" | "familiar";
  interruption: "new" | "continuation" | "resumption" | null;
  reducedMotion: boolean;
  /** Sanitized plan-created graph, supplied only during explicit inspection. */
  workflowDependencyMap?: WorkflowDependencyMapV1 | null;
  /** Confidence from the latest typed objective-routing decision, when known. */
  routingConfidence?: number | null;
}

const objectTypeByObjective: Record<ObjectiveKind, WorkflowObjectType> = {
  draft_email: "message",
  reply_to_email: "message",
  summarize_email_or_thread: "research_set",
  show_calendar: "schedule",
  schedule_meeting: "schedule",
  prepare_meeting: "plan",
  search_notes: "research_set",
  summarize_notes: "research_set",
  create_reminder: "record",
  show_reminders: "record",
  search_files: "research_set",
  summarize_file: "research_set",
  analyze_file_or_table: "dataset",
  create_chart: "dataset",
  catch_up: "record",
  create_decision_brief: "decision",
  create_status_report: "record",
  compare_options: "decision",
  compare_mail_action_groups: "decision",
  quick_note: "artifact",
  unknown: "artifact",
};

function lifecycleForObjective(
  objective: Pick<ObjectiveFrame, "kind" | "status">,
): LifecycleOperation {
  if (objective.status === "needs_approval") return "approve";
  if (objective.status === "completed") return "archive";
  if (objective.kind === "compare_options" || objective.kind === "compare_mail_action_groups") return "compare";
  if (objective.kind === "draft_email" || objective.kind === "reply_to_email" || objective.kind === "quick_note") {
    return "revise";
  }
  if (
    objective.kind === "search_notes" ||
    objective.kind === "search_files" ||
    objective.kind === "summarize_email_or_thread"
  ) {
    return "collect";
  }
  if (objective.kind === "analyze_file_or_table" || objective.kind === "create_chart") {
    return "analyze";
  }
  return "frame";
}

export function deriveWorkspaceCompilerWorkflow(
  session: WorkspaceSession,
  objective: ObjectiveFrame | null,
): CompilerWorkflowV1 {
  if (objective) {
    return {
      objectType: objectTypeByObjective[objective.kind],
      lifecycleOperation: lifecycleForObjective(objective),
    };
  }

  const primarySurface = workspaceFallbackPrimarySurface(session);
  if (primarySurface?.kind === "capability_status") {
    return { objectType: "system", lifecycleOperation: "monitor" };
  }
  const fallbackObjective = {
    kind: fallbackObjectiveKind(session),
    status: readExactVisibleApprovalBinding(session) || readTypedNonExecutableApprovalAction(session)
      ? ("needs_approval" as const)
      : ("active" as const),
  };
  return {
    objectType: objectTypeByObjective[fallbackObjective.kind],
    lifecycleOperation: lifecycleForObjective(fallbackObjective),
  };
}

function representationForObjective(objective: ObjectiveFrame): RepresentationNeed | null {
  if (objective.kind === "compare_options" || objective.kind === "compare_mail_action_groups") {
    return "compare_against_criteria";
  }
  if (objective.kind === "create_chart") return "compare_magnitudes";
  if (objective.kind === "analyze_file_or_table") return "retrieve_edit_exact";
  if (objective.kind === "draft_email" || objective.kind === "reply_to_email" || objective.kind === "quick_note") {
    return "compose_artifact";
  }
  if (objective.kind === "catch_up") return "resume_work";
  if (objective.status === "needs_approval") return "approve_action";
  if (objective.kind === "create_decision_brief") return "read_conclusion";
  return null;
}

function precisionForObjective(objective: ObjectiveFrame): PrecisionRequirement {
  if (
    objective.kind === "compare_options"
    || objective.kind === "compare_mail_action_groups"
    || objective.kind === "create_chart"
  ) {
    return "magnitude_comparison";
  }
  if (objective.kind === "analyze_file_or_table" || objective.kind === "schedule_meeting") {
    return "exact_values";
  }
  if (objective.status === "needs_approval") return "binary_decision";
  return "explanation";
}

function compilerZone(surface: SurfaceInstance): SurfaceZone {
  if (surface.zone === "main") return "stage";
  if (surface.zone === "bottomDock" || surface.zone === "bottom") return "interaction";
  if (surface.zone === "rightRail" || surface.zone === "right" || surface.zone === "overlay") {
    return "inspector";
  }
  return "context";
}

function surfaceLabel(surface: SurfaceInstance): string {
  const title = surface.props.title;
  return typeof title === "string" && title.trim().length > 0
    ? title
    : surface.kind.replaceAll("_", " ");
}

function typedNonExecutableApprovalAction(surface: SurfaceInstance) {
  if (
    surface.kind !== "approval"
    || surface.role !== "temporary"
    || surface.zone !== "bottomDock"
    || surface.status !== "active"
  ) {
    return null;
  }
  const props = surface.props as unknown as FoundationSurfaceProps;
  const preview = readProjectCatchUpJudgeApprovalPreview(
    surface.id,
    props,
  );
  const approval = props.approval;
  if (
    preview === null
    || approval === undefined
    || typeof approval.actionId !== "string"
    || !approval.actionId.trim()
  ) {
    return null;
  }
  return {
    actionId: approval.actionId,
    label: "Review reminder approval",
    consequenceSummary: "Review the deterministic in-app reminder preview before simulating approval.",
  };
}

function readTypedNonExecutableApprovalAction(session: WorkspaceSession) {
  const candidates = session.surfaces.flatMap((surface) => {
    const action = typedNonExecutableApprovalAction(surface);
    return action === null ? [] : [{ ...action, controlSurfaceId: surface.id }];
  });
  return candidates.length === 1 ? candidates[0]! : null;
}

function visibleApprovalRiskImpact(
  actionId: ExactVisibleApprovalBinding["actionId"],
): CompilerRiskV1 {
  switch (actionId) {
    case "open_mail_compose":
      return registeredCapabilityRiskImpact("mail.draft");
    case "create_calendar_event":
      return registeredCapabilityRiskImpact("calendar.create_event");
    case "create_reminder":
      return registeredCapabilityRiskImpact("reminders.create");
    case "create_note":
      // Notes creation has a strict visible approval path but no corresponding
      // executable capability in the core registry. Preserve that exact
      // authority while representing the unregistered rollback semantics as
      // unknown instead of inventing a capability binding.
      return {
        level: "medium",
        reversibility: "unknown",
        affectsOtherPeople: false,
        affectsMoney: false,
        affectsAccess: false,
        affectsPublishing: false,
        affectsDeletion: false,
      };
  }
}

function registeredCapabilityRiskImpact(capabilityId: unknown): CompilerRiskV1 {
  return readCapabilityPresentationImpact(capabilityId)
    ?? combineCapabilityPresentationRisk([], { unknownCapability: true });
}

function sourceKind(source: ObjectiveFrame["requiredContext"][number]["source"]): SourceBindingKind {
  if (source === "files") return "local_file";
  if (source === "surface") return "manual";
  return source;
}

function workspaceFallbackPrimarySurface(session: WorkspaceSession) {
  return session.surfaces.find((surface) => (
    surface.id === session.primarySurfaceId &&
    surface.status !== "hidden" &&
    surface.role !== "debug"
  ))
    ?? session.surfaces.find((surface) => surface.status !== "hidden" && surface.role !== "debug")
    ?? null;
}

function fallbackObjectiveKind(session: WorkspaceSession): ObjectiveKind {
  const primarySurface = workspaceFallbackPrimarySurface(session);

  if (
    primarySurface?.kind === "document"
    && readDecisionBriefSurfaceProps(primarySurface.props) !== null
  ) {
    return "create_decision_brief";
  }

  if (primarySurface?.kind === "email_dashboard") {
    const semanticMetadata = readValidatedSurfaceSemanticMetadata(
      primarySurface,
      new Set([primarySurface.id]),
    );
    if (semanticMetadata.status === "valid" && semanticMetadata.metadata.comparison !== null) {
      return "compare_mail_action_groups";
    }
  }

  if (primarySurface?.kind === "email_draft") return "draft_email";
  if (primarySurface?.kind === "calendar" || primarySurface?.kind === "calendar_day") return "show_calendar";
  if (primarySurface?.kind === "reminders" || primarySurface?.kind === "reminder_list") return "show_reminders";
  if (primarySurface?.kind === "notes" || primarySurface?.kind === "notes_list" || primarySurface?.kind === "note_detail") {
    return "summarize_notes";
  }
  if (
    primarySurface?.kind === "mail" ||
    primarySurface?.kind === "email_list" ||
    primarySurface?.kind === "email_detail" ||
    primarySurface?.kind === "email_dashboard"
  ) {
    return "summarize_email_or_thread";
  }
  if (primarySurface?.kind === "table") {
    return session.mode === "reviewing" ? "compare_options" : "analyze_file_or_table";
  }
  if (primarySurface?.kind === "chart") return "create_chart";
  if (primarySurface?.kind === "files" || primarySurface?.kind === "file_detail" || primarySurface?.kind === "document") {
    return "summarize_file";
  }
  if (primarySurface?.kind === "search_results") return "search_files";
  if (session.mode === "drafting" || session.mode === "composing") return "quick_note";
  if (session.mode === "researching") return "search_files";
  if (session.mode === "reviewing") return "create_decision_brief";
  return "unknown";
}

function readValidatedSurfaceSemanticMetadata(
  surface: SurfaceInstance,
  knownObjectIds: ReadonlySet<string>,
): ReturnType<typeof readWorkspaceSurfaceSemanticMetadata> {
  if (surface.kind === "email_dashboard") {
    const dashboardValidation = validateEmailDashboardSurfaceProps(surface.props);
    if (!dashboardValidation.ok) {
      return {
        status: "invalid",
        metadata: null,
        errors: dashboardValidation.errors,
      };
    }
  }
  return readWorkspaceSurfaceSemanticMetadata(surface.props, knownObjectIds);
}

function collectSemanticRelations(
  metadata: Array<ReturnType<typeof readWorkspaceSurfaceSemanticMetadata>>,
  allowedObjectIds: ReadonlySet<string>,
) {
  const relations: CompilerRelationV1[] = [];
  const relationIds = new Set<string>();
  for (const result of metadata) {
    if (result.status !== "valid") continue;
    const sourceRelations = result.metadata.relations;
    const sourceRelationIds = new Set<string>();
    const sourceIsValid = sourceRelations.every((relation) => {
      if (
        sourceRelationIds.has(relation.id)
        || relationIds.has(relation.id)
        || !allowedObjectIds.has(relation.sourceId)
        || !allowedObjectIds.has(relation.targetId)
      ) {
        return false;
      }
      sourceRelationIds.add(relation.id);
      return true;
    });
    if (!sourceIsValid) continue;
    for (const relation of sourceRelations) {
      relationIds.add(relation.id);
      relations.push(relation);
    }
  }
  return relations;
}

const semanticSurfaceZones = new Set<SurfaceZone>([
  "continuity",
  "context",
  "stage",
  "inspector",
  "interaction",
]);

function readSemanticEntityZone(entity: Pick<CompilerEntityV1, "zone">): SurfaceZone | null {
  return semanticSurfaceZones.has(entity.zone)
    ? entity.zone
    : null;
}

function semanticSurfaceFamily(surface: SurfaceInstance): string {
  switch (surface.kind) {
    case "mail":
    case "email_list":
    case "email_detail":
    case "email_dashboard":
      return "mail";
    case "calendar":
    case "calendar_day":
      return "calendar";
    case "notes":
    case "notes_list":
    case "note_detail":
      return "notes";
    case "files":
    case "file_detail":
    case "document":
    case "search_results":
      return "documents";
    case "reminders":
    case "reminder_list":
      return "reminders";
    case "table":
    case "chart":
      return "analysis";
    case "approval":
      return "approval";
    case "capability_status":
      return "capabilities";
    case "command_error":
    case "unsupported_context":
      return "exceptions";
    default:
      return surface.kind;
  }
}

function alignedTableRowLabel(
  cells: WorkspaceAlignedTableCellV1[],
  rowHeaderColumnId: string,
) {
  const value = cells.find((cell) => cell.columnId === rowHeaderColumnId)?.value;
  if (typeof value === "string") return value.trim() || "Untitled row";
  if (value === null || value === undefined) return "Empty row";
  return String(value);
}

function semanticGroupBySurfaceId(
  surfaces: SurfaceInstance[],
  primarySurfaceId: string | null,
) {
  const familyById = new Map(surfaces.map((surface) => [surface.id, semanticSurfaceFamily(surface)]));
  const familyCounts = new Map<string, number>();
  for (const family of familyById.values()) {
    familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1);
  }

  return new Map(surfaces.map((surface) => {
    if (surface.id === primarySurfaceId) {
      return [surface.id, "semantic-group:focal"] as const;
    }
    const family = familyById.get(surface.id)!;
    return [
      surface.id,
      (familyCounts.get(family) ?? 0) > 1
        ? `semantic-group:${family}`
        : null,
    ] as const;
  }));
}

function compileSemanticSupportCandidates(
  surfaces: SurfaceInstance[],
  primarySurfaceId: string | null,
  semanticGroups: ReadonlyMap<string, string | null>,
) {
  const grouped = new Map<string, {
    groupId: string | null;
    disclosure: "supporting" | "inspection";
    surfaces: SurfaceInstance[];
    priority: number;
  }>();

  for (const [index, surface] of surfaces.entries()) {
    if (surface.id === primarySurfaceId || compilerZone(surface) === "interaction") continue;
    const disclosure = compilerZone(surface) === "inspector" ? "inspection" : "supporting";
    const groupId = semanticGroups.get(surface.id) ?? null;
    const key = groupId === null
      ? `surface:${surface.id}`
      : `group:${groupId}:${disclosure}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.surfaces.push(surface);
      existing.priority = Math.max(existing.priority, surfaces.length - index);
    } else {
      grouped.set(key, {
        groupId,
        disclosure,
        surfaces: [surface],
        priority: surfaces.length - index,
      });
    }
  }

  return [...grouped.values()].map((group) => {
    const itemIds = group.surfaces.map((surface) => surface.id).sort();
    const family = semanticSurfaceFamily(group.surfaces[0]!);
    return {
      id: group.groupId === null
        ? `support:${itemIds[0]}`
        : `support:${group.groupId}:${group.disclosure}`,
      label: group.surfaces.length === 1
        ? surfaceLabel(group.surfaces[0]!)
        : `${family.charAt(0).toUpperCase()}${family.slice(1)} context`,
      disclosure: group.disclosure,
      itemIds,
      priority: group.priority,
    };
  });
}

function semanticZoneByObjectId(
  entities: CompilerEntityV1[],
  comparison: CompilerComparisonV1 | null,
) {
  const zones = new Map<string, SurfaceZone>();
  for (const entity of entities) {
    const zone = readSemanticEntityZone(entity);
    if (zone !== null) zones.set(entity.id, zone);
  }
  for (const criterion of comparison?.criteria ?? []) zones.set(criterion.id, "stage");
  for (const alternative of comparison?.alternatives ?? []) zones.set(alternative.id, "stage");
  return zones;
}

/**
 * Counts only joins whose two semantic endpoints have known zones. A source
 * binding with one bound object is not treated as cross-panel travel because
 * the contract does not declare a second endpoint.
 */
function deriveCrossPanelTravel(
  relations: CompilerRelationV1[],
  sourceBindings: SourceBindingV1[],
  zoneByObjectId: ReadonlyMap<string, SurfaceZone>,
) {
  let measurableJoins = 0;
  let crossZoneJoins = 0;
  const measure = (sourceId: string, targetId: string) => {
    const sourceZone = zoneByObjectId.get(sourceId);
    const targetZone = zoneByObjectId.get(targetId);
    if (sourceZone === undefined || targetZone === undefined) return;
    measurableJoins += 1;
    if (sourceZone !== targetZone) crossZoneJoins += 1;
  };

  for (const relation of relations) {
    measure(relation.sourceId, relation.targetId);
  }
  for (const binding of sourceBindings) {
    const objectIds = [...new Set(binding.objectIds)];
    for (let sourceIndex = 0; sourceIndex < objectIds.length; sourceIndex += 1) {
      for (let targetIndex = sourceIndex + 1; targetIndex < objectIds.length; targetIndex += 1) {
        measure(objectIds[sourceIndex]!, objectIds[targetIndex]!);
      }
    }
  }

  return measurableJoins === 0 ? 0 : crossZoneJoins / measurableJoins;
}

function deriveAmbiguity(
  objective: ObjectiveFrame,
  routingConfidence: number | null | undefined,
) {
  const unresolvedContext = objective.requiredContext.filter((requirement) => (
    requirement.status === "missing" || requirement.status === "unavailable"
  )).length;
  const unresolvedContextRatio = objective.requiredContext.length === 0
    ? 0
    : unresolvedContext / objective.requiredContext.length;
  const routingAmbiguity = typeof routingConfidence === "number"
    && Number.isFinite(routingConfidence)
    && routingConfidence >= 0
    && routingConfidence <= 1
    ? 1 - routingConfidence
    : 0;
  return Math.max(
    objective.kind === "unknown" ? 1 : 0,
    unresolvedContextRatio,
    routingAmbiguity,
  );
}

function deriveLayoutChangeMagnitude(
  previousPlan: CompiledSurfacePlanV1 | null,
  focalObjectId: string | null,
  entities: CompilerEntityV1[],
  comparison: CompilerComparisonV1 | null,
) {
  if (previousPlan === null) return 0;

  const focalChange = previousPlan.focalObjectId === focalObjectId ? 0 : 1;
  const previousIds = new Set([
    ...previousPlan.entities.map((entity) => entity.id),
    ...(previousPlan.comparison?.criteria.map((criterion) => criterion.id) ?? []),
    ...(previousPlan.comparison?.alternatives.map((alternative) => alternative.id) ?? []),
  ]);
  const currentIds = new Set([
    ...entities.map((entity) => entity.id),
    ...(comparison?.criteria.map((criterion) => criterion.id) ?? []),
    ...(comparison?.alternatives.map((alternative) => alternative.id) ?? []),
  ]);
  const unionIds = new Set([...previousIds, ...currentIds]);
  const sharedIds = [...previousIds].filter((id) => currentIds.has(id));
  const membershipChange = unionIds.size === 0
    ? 0
    : 1 - sharedIds.length / unionIds.size;

  const previousZones = new Map(previousPlan.entities.flatMap((entity) => {
    const zone = readSemanticEntityZone(entity);
    return zone === null ? [] : [[entity.id, zone] as const];
  }));
  const currentZones = new Map(entities.flatMap((entity) => {
    const zone = readSemanticEntityZone(entity);
    return zone === null ? [] : [[entity.id, zone] as const];
  }));
  for (const criterion of previousPlan.comparison?.criteria ?? []) previousZones.set(criterion.id, "stage");
  for (const alternative of previousPlan.comparison?.alternatives ?? []) previousZones.set(alternative.id, "stage");
  for (const criterion of comparison?.criteria ?? []) currentZones.set(criterion.id, "stage");
  for (const alternative of comparison?.alternatives ?? []) currentZones.set(alternative.id, "stage");
  const zoneComparableIds = sharedIds.filter((id) => (
    previousZones.has(id) && currentZones.has(id)
  ));
  const zoneChange = zoneComparableIds.length === 0
    ? 0
    : zoneComparableIds.filter((id) => previousZones.get(id) !== currentZones.get(id)).length
      / zoneComparableIds.length;

  return (focalChange + membershipChange + zoneChange) / 3;
}

function deriveSimultaneousComparisonCount(comparison: CompilerComparisonV1 | null) {
  return comparison === null
    ? 0
    : comparison.criteria.length * Math.max(0, comparison.alternatives.length - 1);
}

export function adaptWorkspaceToCompilerInput(
  session: WorkspaceSession,
  objective: ObjectiveFrame | null,
  options: WorkspaceCompilerAdapterOptionsV1,
): SurfaceCompilerInputV1 {
  const compilerSurfaces = session.surfaces.filter(
    (surface) => surface.status !== "hidden" && surface.role !== "debug",
  );
  const exactVisibleApproval = readExactVisibleApprovalBinding(session);
  const typedNonExecutableApproval = readTypedNonExecutableApprovalAction(session);
  const latestSurfaceTimestamp = compilerSurfaces.reduce(
    (latest, surface) => Math.max(latest, surface.updatedAt),
    0,
  );
  const fallbackKind = fallbackObjectiveKind(session);
  const fallbackNeedsApproval = exactVisibleApproval !== null || typedNonExecutableApproval !== null;
  const activeObjective: ObjectiveFrame = objective ?? {
    id: `objective:${session.id}:workspace-fallback`,
    kind: fallbackKind,
    status: fallbackNeedsApproval ? "needs_approval" : "active",
    title: session.currentGoal?.trim() || "Continue current workspace",
    userGoal: session.currentGoal?.trim() || "Continue current workspace",
    primarySurfaceId: session.primarySurfaceId ?? undefined,
    activeObjectIds: session.primarySurfaceId === null ? [] : [session.primarySurfaceId],
    requiredContext: [],
    plannedActions: [],
    completedActions: [],
    utterances: [],
    slots: {},
    createdAt: latestSurfaceTimestamp,
    updatedAt: latestSurfaceTimestamp,
  };
  const requestedPrimarySurfaceId = activeObjective.primarySurfaceId ?? session.primarySurfaceId;
  const primarySurfaceId = requestedPrimarySurfaceId
    && compilerSurfaces.some((surface) => surface.id === requestedPrimarySurfaceId)
    ? requestedPrimarySurfaceId
    : compilerSurfaces[0]?.id
      ?? null;
  const semanticGroups = semanticGroupBySurfaceId(compilerSurfaces, primarySurfaceId);
  const workflowDependencyMap = options.requestedGrammar === "spatialize"
    && options.representationNeed === "understand_dependencies"
    ? readWorkflowDependencyMapV1(options.workflowDependencyMap)
    : null;
  const surfaceEntities: CompilerEntityV1[] = compilerSurfaces.map((surface) => ({
    id: surface.id,
    label: surfaceLabel(surface),
    kind: surface.kind,
    groupId: semanticGroups.get(surface.id) ?? null,
    zone: compilerZone(surface),
    values: {
      role: surface.role,
      zone: surface.zone,
      status: surface.status,
      updatedAt: surface.updatedAt,
    },
  }));
  const supportCandidates = compileSemanticSupportCandidates(
    compilerSurfaces,
    primarySurfaceId,
    semanticGroups,
  );
  const knownSurfaceIds = new Set(surfaceEntities.map((entity) => entity.id));
  const semanticMetadataBySurface = new Map(
    compilerSurfaces
      .map((surface) => [
        surface.id,
        readValidatedSurfaceSemanticMetadata(surface, knownSurfaceIds),
      ] as const),
  );
  const primarySemanticMetadata = primarySurfaceId === null
    ? null
    : semanticMetadataBySurface.get(primarySurfaceId) ?? null;
  const primaryAlignedTable = primarySemanticMetadata?.status === "valid"
    ? primarySemanticMetadata.metadata.alignedTable ?? null
    : null;
  const alignedTableGroupId = primarySurfaceId === null
    ? null
    : `semantic-group:aligned-table:${primarySurfaceId}`;
  const rowHeaderColumnId = primaryAlignedTable?.columns.find(
    (column) => column.role === "row_header",
  )?.id ?? null;
  const alignedTableEntities: CompilerEntityV1[] = primaryAlignedTable === null
    || primarySurfaceId === null
    || alignedTableGroupId === null
    || rowHeaderColumnId === null
    ? []
    : [
        ...primaryAlignedTable.columns.map((column) => ({
          id: column.id,
          label: column.label,
          kind: "aligned_table_column",
          groupId: alignedTableGroupId,
          zone: "stage" as const,
          values: {
            role: column.role,
            surfaceId: primarySurfaceId,
          },
        })),
        ...primaryAlignedTable.rows.map((row) => ({
          id: row.id,
          label: alignedTableRowLabel(row.cells, rowHeaderColumnId),
          kind: "aligned_table_row",
          groupId: alignedTableGroupId,
          zone: "stage" as const,
          values: {
            surfaceId: primarySurfaceId,
          },
        })),
      ];
  const dependencyGroupId = workflowDependencyMap === null
    ? null
    : `semantic-group:workflow-dependencies:${workflowDependencyMap.graphId}`;
  const dependencyEntities: CompilerEntityV1[] = workflowDependencyMap === null
    || dependencyGroupId === null
    ? []
    : workflowDependencyMap.units.map((unit) => ({
        id: workflowDependencyEntityId(workflowDependencyMap, unit.id),
        label: unit.label,
        kind: `workflow_${unit.kind}`,
        groupId: dependencyGroupId,
        zone: "stage" as const,
        values: {
          state: unit.state,
          joinPolicy: unit.joinPolicy,
          graphPlanRevision: workflowDependencyMap.planRevision,
        },
      }));
  const entities = [
    ...surfaceEntities,
    ...alignedTableEntities,
    ...dependencyEntities,
  ];
  const candidateComparison = primarySemanticMetadata?.status === "valid"
    ? primarySemanticMetadata.metadata.comparison
    : null;
  const requiresExactSemanticSources = activeObjective.kind === "compare_mail_action_groups";
  const semanticRequirementIds = new Set(
    primarySemanticMetadata?.status === "valid"
      ? primarySemanticMetadata.metadata.sourceObjectBindings.map((binding) => binding.requirementId)
      : [],
  );
  const objectiveRequirementIds = new Set(
    activeObjective.requiredContext.map((requirement) => requirement.id),
  );
  const exactSemanticSourceBijection = !requiresExactSemanticSources || (
    semanticRequirementIds.size === objectiveRequirementIds.size
    && [...semanticRequirementIds].every((id) => objectiveRequirementIds.has(id))
  );
  const comparison = workflowDependencyMap === null && exactSemanticSourceBijection
    ? candidateComparison
    : null;
  const relationObjectIds = new Set(entities.map((entity) => entity.id));
  for (const criterion of comparison?.criteria ?? []) {
    relationObjectIds.add(criterion.id);
  }
  for (const alternative of comparison?.alternatives ?? []) {
    relationObjectIds.add(alternative.id);
  }
  const relations: CompilerRelationV1[] = workflowDependencyMap === null
    ? collectSemanticRelations(
        [...semanticMetadataBySurface.values()],
        relationObjectIds,
      )
    : workflowDependencyMap.units.flatMap((unit) => (
        unit.dependencies.map((dependency) => ({
          id: workflowDependencyRelationId(
            workflowDependencyMap,
            dependency.upstreamUnitId,
            unit.id,
            dependency.kind,
          ),
          sourceId: workflowDependencyEntityId(
            workflowDependencyMap,
            dependency.upstreamUnitId,
          ),
          targetId: workflowDependencyEntityId(workflowDependencyMap, unit.id),
          kind: dependency.kind,
          label: workflowDependencyRelationLabel(dependency.kind),
          hidden: false,
        }))
      ));
  const semanticObjectIds = new Set([
    ...entities.map((entity) => entity.id),
    ...(comparison?.criteria.map((criterion) => criterion.id) ?? []),
    ...(comparison?.alternatives.map((alternative) => alternative.id) ?? []),
  ]);
  const sourceObjectIds = activeObjective.activeObjectIds.filter((id) => semanticObjectIds.has(id));
  if (
    sourceObjectIds.length === 0 &&
    primarySurfaceId &&
    entities.some((entity) => entity.id === primarySurfaceId)
  ) {
    sourceObjectIds.push(primarySurfaceId);
  }
  const semanticSourceObjectIds = new Map(
    primarySemanticMetadata?.status === "valid"
      ? primarySemanticMetadata.metadata.sourceObjectBindings.map((binding) => [
          binding.requirementId,
          binding.objectIds,
        ] as const)
      : [],
  );
  const sourceBindings = activeObjective.requiredContext.map((requirement) => ({
    id: `source:${requirement.id}`,
    kind: sourceKind(requirement.source),
    label: requirement.reason,
    objectIds: [...(
      semanticSourceObjectIds.get(requirement.id)
      ?? (requiresExactSemanticSources ? [] : sourceObjectIds)
    )],
    status:
      requirement.status === "missing"
        ? ("planned" as const)
        : requirement.status === "unavailable"
          ? ("blocked" as const)
          : requirement.status,
    provenanceSummary: requirement.reason,
    // Keep source identity and availability next to the focused work while
    // leaving provenance detail in the Inspection rail. The disclosure runtime
    // deliberately includes supporting sources in both regions.
    disclosure: "supporting" as const,
    updatedAt: null,
  }));
  const declaredActionPresentations = activeObjective.plannedActions.map((action, index) => ({
    action,
    index,
    impact: readCapabilityPresentationImpact(action.capabilityId),
  }));
  const hasUnknownDeclaredCapability = declaredActionPresentations.some(({ impact }) => impact === null);
  const declaredActionCandidates = declaredActionPresentations.flatMap(({ action, index, impact }) => (
    impact === null
      ? []
      : [{
          id: action.id,
          label: action.label,
          consequenceSummary: impact.consequenceSummary,
          capabilityRef: impact.capabilityId,
          referentId: primarySurfaceId,
          controlSurfaceId: exactVisibleApproval?.actionId === action.id
            ? exactVisibleApproval.controlSurfaceId
            : null,
          requiresApproval: action.requiresApproval,
          preferredPrimary: exactVisibleApproval === null && index === 0,
          priority: activeObjective.plannedActions.length - index,
        }]
  ));
  const approvalActionCandidate = exactVisibleApproval === null
    ? null
    : {
        id: exactVisibleApproval.actionId,
        label: exactVisibleApproval.actionLabel,
        consequenceSummary: exactVisibleApproval.consequenceSummary,
        capabilityRef: exactVisibleApproval.actionId === "open_mail_compose"
          ? "mail.draft"
          : null,
        referentId: exactVisibleApproval.referentId,
        controlSurfaceId: exactVisibleApproval.controlSurfaceId,
        requiresApproval: true,
        preferredPrimary: true,
        priority: Number.MAX_SAFE_INTEGER,
      };
  const surfaceActionCandidates = compilerSurfaces
    .filter((surface) => {
      if (compilerZone(surface) !== "interaction") return false;
      if (surface.kind !== "approval") return true;
      return surface.id === exactVisibleApproval?.controlSurfaceId
        || surface.id === typedNonExecutableApproval?.controlSurfaceId;
    })
    .map((surface, index, surfaces) => {
      const nonExecutableApproval = surface.id === typedNonExecutableApproval?.controlSurfaceId
        ? typedNonExecutableApproval
        : null;
      return {
        id: nonExecutableApproval?.actionId ?? surface.id,
        label: nonExecutableApproval?.label ?? surfaceLabel(surface),
        consequenceSummary: nonExecutableApproval?.consequenceSummary
          ?? "Continue through the existing typed workspace interaction.",
        capabilityRef: null,
        referentId: surface.id,
        controlSurfaceId: surface.id,
        requiresApproval: surface.kind === "approval",
        preferredPrimary: nonExecutableApproval !== null || index === surfaces.length - 1,
        priority: nonExecutableApproval !== null ? Number.MAX_SAFE_INTEGER - 1 : index + 1,
      };
    });
  const semanticInteractionActionCandidates = requiresExactSemanticSources
    && comparison !== null
    && primarySurfaceId !== null
    ? [{
        id: MAIL_ACTION_GROUP_COMPARISON_INSPECT_ACTION_ID,
        label: "Inspect review candidates",
        consequenceSummary: "Open the full read-only Mail evidence view for detailed inspection.",
        capabilityRef: null,
        referentId: primarySurfaceId,
        controlSurfaceId: primarySurfaceId,
        requiresApproval: false,
        preferredPrimary: true,
        priority: 1,
      }]
    : [];
  const actionCandidates = approvalActionCandidate
    ? [
        approvalActionCandidate,
        ...declaredActionCandidates.filter((candidate) => candidate.id !== approvalActionCandidate.id),
      ]
    : declaredActionCandidates.length > 0
      ? declaredActionCandidates
    : semanticInteractionActionCandidates.length > 0
      ? semanticInteractionActionCandidates
      : surfaceActionCandidates;
  const actionRisk = combineCapabilityPresentationRisk(
    [
      ...declaredActionPresentations.flatMap(({ impact }) => impact === null ? [] : [impact]),
      ...(exactVisibleApproval === null
        ? []
        : [visibleApprovalRiskImpact(exactVisibleApproval.actionId)]),
    ],
    { unknownCapability: hasUnknownDeclaredCapability },
  );
  const workflow = deriveWorkspaceCompilerWorkflow(session, objective);
  const monitorFallback = workflow.objectType === "system"
    && workflow.lifecycleOperation === "monitor";
  const primarySurface = primarySurfaceId === null
    ? null
    : compilerSurfaces.find((surface) => surface.id === primarySurfaceId) ?? null;
  const temporalChart = activeObjective.kind === "create_chart"
    && primarySurface?.kind === "chart"
    ? readOrderedTemporalChartProps(primarySurface.props)
    : null;
  const inferredRepresentationNeed = monitorFallback
    ? "monitor_exceptions"
    : temporalChart !== null
      ? "change_over_time"
      : representationForObjective(activeObjective);
  const inferredPrecisionRequirement = monitorFallback
    ? "exception"
    : temporalChart !== null
      ? "temporal_change"
      : precisionForObjective(activeObjective);
  const reasoningState = deriveWorkspaceCompilerReasoningState(session, activeObjective);

  return {
    version: SURFACE_COMPILER_VERSION,
    requestId: options.requestId,
    sessionId: session.id,
    revision: options.revision,
    goal: {
      id: activeObjective.id,
      label:
        activeObjective.userGoal.trim() ||
        session.currentGoal?.trim() ||
        activeObjective.title,
    },
    workflow,
    requestedGrammar: options.requestedGrammar,
    representationNeed:
      options.representationNeed ?? inferredRepresentationNeed,
    precisionRequirement:
      options.precisionRequirement ?? inferredPrecisionRequirement,
    entities,
    relations,
    comparison,
    focalObjectId: primarySurfaceId,
    selectedObjectIds: activeObjective.activeObjectIds.filter((id) => semanticObjectIds.has(id)),
    supportCandidates,
    supportGrouping: "compiler_default",
    reasoningState,
    actionCandidates,
    sourceBindings,
    risk: actionRisk,
    familiarity: options.familiarity,
    interruption:
      options.interruption ?? (session.transcriptHistory.length === 0 ? "new" : "continuation"),
    densityPreference: options.densityPreference,
    reducedMotion: options.reducedMotion,
    complexitySignals: {
      simultaneousComparisonCount: deriveSimultaneousComparisonCount(comparison),
      crossPanelTravel: deriveCrossPanelTravel(
        relations,
        sourceBindings,
        semanticZoneByObjectId(entities, comparison),
      ),
      hiddenDependencyCount: relations.filter((relation) => relation.hidden).length,
      ambiguity: deriveAmbiguity(activeObjective, options.routingConfidence),
      layoutChangeMagnitude: deriveLayoutChangeMagnitude(
        options.previousPlan,
        primarySurfaceId,
        entities,
        comparison,
      ),
    },
    previousPlan: options.previousPlan,
  };
}
