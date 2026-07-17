import { ArrowRight, GitBranch } from "lucide-react";
import { useWorkspacePresentationScroll } from "@/components/workspace/workspace-presentation-scroll";
import { cn } from "@/lib/utils";
import {
  CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
  createWorkflowDependencyLayers,
  readWorkflowDependencyMapV1,
  workflowDependencyEntityId,
  workflowDependencyRelationId,
  workflowDependencyRelationLabel,
  type WorkflowDependencyMapV1,
  type WorkflowDependencyUnitV1,
} from "@/control-plane/workflow-dependency-map";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import type { OperationState } from "@/types/control-plane";
import type { SurfaceInstance } from "@/workspace/types";

export interface CompiledDependencyMapModel {
  surfaceId: string;
  map: WorkflowDependencyMapV1;
}

export function selectCompiledDependencyMap(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
  candidate: WorkflowDependencyMapV1 | null | undefined,
): CompiledDependencyMapModel | null {
  const map = readWorkflowDependencyMapV1(candidate);
  if (
    map === null
    || surface.id !== CONTROL_PLANE_DEPENDENCY_SURFACE_ID
    || surface.status !== "active"
    || plan.focalObjectId !== surface.id
    || plan.cognitiveGrammar !== "spatialize"
    || plan.representation.kind !== "dependency_map"
  ) {
    return null;
  }

  const expectedEntityIds = new Set(
    map.units.map((unit) => workflowDependencyEntityId(map, unit.id)),
  );
  if (
    expectedEntityIds.size !== map.units.length
    || [...expectedEntityIds].some((id) => !plan.entities.some((entity) => entity.id === id))
  ) {
    return null;
  }

  const expectedRelations = map.units.flatMap((unit) => (
    unit.dependencies.map((dependency) => ({
      id: workflowDependencyRelationId(
        map,
        dependency.upstreamUnitId,
        unit.id,
        dependency.kind,
      ),
      sourceId: workflowDependencyEntityId(map, dependency.upstreamUnitId),
      targetId: workflowDependencyEntityId(map, unit.id),
      kind: dependency.kind,
      label: workflowDependencyRelationLabel(dependency.kind),
      hidden: false,
    }))
  ));
  const dependencyRelations = plan.relations.filter((relation) => (
    expectedEntityIds.has(relation.sourceId) || expectedEntityIds.has(relation.targetId)
  ));
  if (
    dependencyRelations.length !== expectedRelations.length
    || expectedRelations.some((expected) => !dependencyRelations.some((relation) => (
      relation.id === expected.id
      && relation.sourceId === expected.sourceId
      && relation.targetId === expected.targetId
      && relation.kind === expected.kind
      && relation.label === expected.label
      && relation.hidden === expected.hidden
    )))
  ) {
    return null;
  }

  return {
    surfaceId: surface.id,
    map,
  };
}

export function CompiledDependencyMap({
  model,
  onClose,
}: {
  model: CompiledDependencyMapModel;
  onClose?: () => void;
}) {
  const layers = createWorkflowDependencyLayers(model.map);
  const unitById = new Map(model.map.units.map((unit) => [unit.id, unit]));
  const presentationScroll = useWorkspacePresentationScroll(
    "dependency-map:layers",
    "x",
  );
  if (layers.length === 0) return null;

  return (
    <section
      aria-labelledby={`${model.surfaceId}-dependency-map-title`}
      className="surface-panel overflow-hidden"
      data-compiler-representation="dependency_map"
      data-workspace-representation-renderer="compiled_dependency_map"
    >
      <header className="border-b border-border-subtle px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <GitBranch aria-hidden="true" className="size-4 shrink-0 text-primary" />
              <h2
                id={`${model.surfaceId}-dependency-map-title`}
                className="text-base font-semibold text-foreground"
              >
                Workflow dependencies
              </h2>
            </div>
            <p className="mt-2 max-w-3xl text-xs leading-5 surface-muted-text">
              Declared prerequisite relationships are shown in execution order. {model.map.units.length} work units and {model.map.dependencyCount} declared {model.map.dependencyCount === 1 ? "dependency" : "dependencies"} are shown.
            </p>
          </div>
          {onClose ? (
            <button
              type="button"
              className="surface-row min-h-11 shrink-0 px-3 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              onClick={onClose}
            >
              Back to workflow summary
            </button>
          ) : null}
        </div>
      </header>

      <div
        ref={presentationScroll.ref}
        role="region"
        aria-label="Workflow dependency order"
        data-presentation-scroll-id={presentationScroll.scrollKey ?? undefined}
        tabIndex={0}
        onKeyDown={presentationScroll.onKeyDown}
        onScroll={presentationScroll.onScroll}
        className="overflow-x-auto p-5 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <div className="grid min-w-[42rem] gap-4" style={{ gridTemplateColumns: `repeat(${layers.length}, minmax(12rem, 1fr))` }}>
          {layers.map((layer) => (
            <section
              key={layer.index}
              aria-labelledby={`${model.surfaceId}-dependency-layer-${layer.index}`}
              className="min-w-0"
              data-dependency-layer={layer.index}
            >
              <h3
                id={`${model.surfaceId}-dependency-layer-${layer.index}`}
                className="text-[11px] font-semibold uppercase tracking-[0.08em] surface-meta-text"
              >
                {layer.index === 0 ? "Starts here" : `Then · stage ${layer.index + 1}`}
              </h3>
              <ol className="mt-2 space-y-3">
                {layer.units.map((unit) => (
                  <li key={unit.id}>
                    <DependencyUnitCard unit={unit} unitById={unitById} />
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      </div>

      <details className="border-t border-border-subtle px-5 py-3">
        <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-foreground">
          Read the complete dependency list
        </summary>
        <ol className="space-y-2 pb-2 text-xs leading-5 surface-muted-text">
          {model.map.units.flatMap((unit) => (
            unit.dependencies.map((dependency) => {
              const upstream = unitById.get(dependency.upstreamUnitId);
              if (!upstream) return [];
              return (
                <li
                  key={workflowDependencyRelationId(
                    model.map,
                    dependency.upstreamUnitId,
                    unit.id,
                    dependency.kind,
                  )}
                  className="surface-row px-3 py-2"
                >
                  <span className="font-medium text-foreground">{upstream.label}</span>
                  <span> {workflowDependencyRelationLabel(dependency.kind).toLowerCase()} before </span>
                  <span className="font-medium text-foreground">{unit.label}</span>.
                </li>
              );
            })
          ))}
        </ol>
      </details>
    </section>
  );
}

function DependencyUnitCard({
  unit,
  unitById,
}: {
  unit: WorkflowDependencyUnitV1;
  unitById: ReadonlyMap<string, WorkflowDependencyUnitV1>;
}) {
  return (
    <article
      aria-label={`${unit.label}. ${operationStateLabel(unit.state)}.`}
      className="surface-subpanel min-h-32 p-3"
      data-dependency-unit-state={unit.state}
    >
      <div className="flex items-start justify-between gap-3">
        <h4 className="text-sm font-semibold text-foreground">{unit.label}</h4>
        <span
          className={cn(
            "shrink-0 rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.06em]",
            stateClassName(unit.state),
          )}
        >
          {operationStateLabel(unit.state)}
        </span>
      </div>
      {unit.dependencies.length === 0 ? (
        <p className="mt-3 text-xs leading-5 surface-muted-text">No prerequisite.</p>
      ) : (
        <ul className="mt-3 space-y-1.5 text-xs leading-5 surface-muted-text">
          {unit.dependencies.map((dependency) => {
            const upstream = unitById.get(dependency.upstreamUnitId);
            return upstream ? (
              <li key={dependency.upstreamUnitId} className="flex items-start gap-2">
                <ArrowRight aria-hidden="true" className="mt-1 size-3 shrink-0 text-primary" />
                <span>
                  After <span className="font-medium text-foreground">{upstream.label}</span>
                  {dependency.kind === "requires_terminal" ? " reaches any terminal result" : " succeeds"}
                </span>
              </li>
            ) : null;
          })}
        </ul>
      )}
    </article>
  );
}

function operationStateLabel(state: OperationState) {
  return state.replaceAll("_", " ");
}

function stateClassName(state: OperationState) {
  if (state === "failed" || state === "cancelled" || state === "expired") {
    return "border-destructive/40 bg-destructive/10 text-destructive";
  }
  if (state === "succeeded") {
    return "border-success/40 bg-success/10 text-success";
  }
  if (state === "running" || state === "ready" || state === "dispatched" || state === "acknowledged") {
    return "border-primary/40 bg-primary/10 text-primary";
  }
  return "border-border-subtle bg-surface-2 surface-meta-text";
}
