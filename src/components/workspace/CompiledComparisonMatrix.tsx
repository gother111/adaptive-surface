import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useWorkspacePresentationScroll } from "@/components/workspace/workspace-presentation-scroll";
import type { Ref } from "react";
import type {
  CompiledSurfacePlanV1,
  JsonPrimitive,
  SourceBindingV1,
} from "@/surface-compiler";
import type { SurfaceInstance } from "@/workspace/types";

interface CompiledComparisonMatrixProps {
  plan: CompiledSurfacePlanV1;
  onSelectAlternative?: (alternativeId: string) => void;
  onInspect?: () => void;
  inspectionOpen?: boolean;
  inspectionRegionId?: string;
  inspectButtonRef?: Ref<HTMLButtonElement>;
}

export function selectCompiledComparisonPlan(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1 | null,
): CompiledSurfacePlanV1 | null {
  if (
    surface.status === "collapsed" ||
    plan === null ||
    plan.focalObjectId !== surface.id ||
    plan.representation.kind !== "comparison_matrix" ||
    plan.comparison === null
  ) {
    return null;
  }

  return plan;
}

export function CompiledComparisonMatrix({
  plan,
  onSelectAlternative,
  onInspect,
  inspectionOpen = false,
  inspectionRegionId,
  inspectButtonRef,
}: CompiledComparisonMatrixProps) {
  const presentationScroll = useWorkspacePresentationScroll(
    "comparison-matrix:viewport",
    "x",
  );
  const comparison = plan.comparison;
  if (comparison === null) {
    return null;
  }

  const recommendation = comparison.recommendation;
  const actions = plan.actions ?? [];
  const primaryAction = actions.find((action) => action.role === "primary") ?? actions[0] ?? null;
  const selectedIds = new Set(plan.selectedObjectIds);
  const constraintChangeSummary = describeConstraintChanges(plan);
  const recommendationSources = plan.sourceBindings.filter((binding) => (
    binding.objectIds.length === 0 ||
    binding.objectIds.includes(plan.focalObjectId ?? "") ||
    binding.objectIds.includes(recommendation?.objectId ?? "")
  ));

  return (
    <section
      aria-label="Compiled comparison matrix"
      data-representation="comparison_matrix"
      className="surface-panel overflow-hidden"
    >
      <div
        data-recommendation-delta={plan.delta.recommendationChanged ? "changed" : "stable"}
        className={plan.delta.recommendationChanged
          ? "border-b border-primary/30 bg-primary/10 px-5 py-4"
          : "border-b border-border-subtle px-5 py-4"}
      >
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
          Recommendation
        </p>
        {recommendation ? (
          <>
            <p className="mt-1 text-base font-semibold text-foreground">{recommendation.summary}</p>
            {!recommendation.feasible ? (
              <p className="mt-1 text-xs text-warning">No option satisfies every hard constraint.</p>
            ) : null}
            {constraintChangeSummary ? (
              <p
                data-constraint-change-summary="true"
                className="mt-2 text-xs leading-5 text-foreground"
              >
                {constraintChangeSummary}
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">No recommendation is available yet.</p>
        )}
        <SourceBadges bindings={recommendationSources} />
      </div>

      <div
        ref={presentationScroll.ref}
        role="region"
        aria-label={`Scrollable comparison table for ${plan.goal.label}`}
        data-presentation-scroll-id={presentationScroll.scrollKey ?? undefined}
        tabIndex={0}
        onKeyDown={presentationScroll.onKeyDown}
        onScroll={presentationScroll.onScroll}
        className="compiled-comparison-matrix-scroll overflow-x-auto rounded-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <table className="compiled-comparison-matrix w-full min-w-[560px] border-collapse text-start text-sm">
          <caption className="sr-only">
            {plan.goal.label}: options aligned by decision criterion
          </caption>
          <thead className="bg-surface-2">
            <tr>
              <th scope="col" className="compiled-comparison-column-header compiled-comparison-corner-header compiled-comparison-cell-edge min-w-40 border-b border-border-subtle px-4 py-3 font-medium">
                Criterion
              </th>
              {comparison.alternatives.map((alternative) => {
                const selected = selectedIds.has(alternative.id);
                const changed = plan.delta.changedObjectIds.includes(alternative.id);
                const sources = plan.sourceBindings.filter((binding) => binding.objectIds.includes(alternative.id));
                return (
                  <th
                    key={alternative.id}
                    scope="col"
                    data-semantic-id={alternative.id}
                    data-selection-state={selected ? "selected" : "unselected"}
                    data-delta-highlight={changed ? "changed" : "stable"}
                    className={[
                      "compiled-comparison-column-header compiled-comparison-cell-edge min-w-36 border-b border-border-subtle px-4 py-3 align-top font-medium",
                      selected ? "bg-surface-selected text-foreground" : "text-foreground",
                      changed ? "ring-1 ring-inset ring-primary/40" : "",
                    ].filter(Boolean).join(" ")}
                  >
                    {onSelectAlternative ? (
                      <label className="block min-h-11 w-full cursor-pointer text-start">
                        <input
                          type="radio"
                          name={`comparison-selection:${plan.goal.id}`}
                          value={alternative.id}
                          checked={selected}
                          data-comparison-selection-control={alternative.id}
                          className="peer sr-only"
                          aria-label={`Select ${alternative.label}`}
                          onChange={() => onSelectAlternative(alternative.id)}
                        />
                        <span className="block min-h-11 rounded-sm peer-focus-visible:outline-none peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50">
                          {alternative.label}
                        </span>
                      </label>
                    ) : (
                      <>
                        <span>{alternative.label}</span>
                        {selected ? <span className="sr-only">, selected</span> : null}
                      </>
                    )}
                    {changed ? <span className="sr-only">, changed</span> : null}
                    {recommendation?.objectId === alternative.id ? (
                      <span className="mt-1 block text-[11px] font-medium text-primary">Recommended</span>
                    ) : null}
                    <SourceBadges bindings={sources} compact />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {comparison.criteria.map((criterion) => {
              const criterionChanged = plan.delta.changedObjectIds.includes(criterion.id);
              const constraintChanged = plan.delta.items.some((item) => (
                item.objectId === criterion.id &&
                (item.field === "hardMinimum" || item.field === "hardMaximum")
              ));
              const criterionSelected = selectedIds.has(criterion.id);
              const criterionSources = plan.sourceBindings.filter((binding) => binding.objectIds.includes(criterion.id));
              return (
                <tr
                  key={criterion.id}
                  data-semantic-id={criterion.id}
                  data-selection-state={criterionSelected ? "selected" : "unselected"}
                  data-delta-highlight={criterionChanged ? "changed" : "stable"}
                  className="border-b border-border-subtle last:border-b-0"
                >
                  <th
                    scope="row"
                    className={[
                      "compiled-comparison-row-header compiled-comparison-cell-edge border-border-subtle px-4 py-3 align-top font-medium text-foreground",
                      criterionSelected ? "bg-surface-selected" : "bg-surface-1",
                      criterionChanged ? "ring-1 ring-inset ring-primary/40" : "",
                    ].filter(Boolean).join(" ")}
                  >
                    <span>{criterion.label}</span>
                    {formatConstraint(criterion) ? (
                      <span
                        data-constraint-state={constraintChanged ? "changed" : "stable"}
                        className={constraintChanged
                          ? "mt-1 block text-[11px] font-medium text-primary"
                          : "mt-1 block text-[11px] font-normal text-muted-foreground"}
                      >
                        {formatConstraint(criterion)}
                      </span>
                    ) : null}
                    {criterionSelected ? <span className="sr-only">, selected</span> : null}
                    {criterionChanged ? <span className="sr-only">, changed</span> : null}
                    <SourceBadges bindings={criterionSources} compact />
                  </th>
                  {comparison.alternatives.map((alternative) => {
                    const directValueChanged = plan.delta.items.some((item) => (
                      item.objectId === alternative.id && item.field === `values.${criterion.id}`
                    ));
                    const evaluation = comparison.evaluations.find((item) => item.objectId === alternative.id);
                    const violatesConstraint = evaluation?.violatedCriterionIds.includes(criterion.id) ?? false;
                    const cellChanged = directValueChanged || (constraintChanged && violatesConstraint);
                    const constraintViolation = violatesConstraint
                      ? describeConstraintViolation(alternative.values[criterion.id] ?? null, criterion)
                      : null;
                    return (
                      <td
                        key={alternative.id}
                        data-semantic-id={`${alternative.id}:${criterion.id}`}
                        data-delta-highlight={cellChanged ? "changed" : "stable"}
                        data-constraint-state={violatesConstraint ? "violates" : "satisfies"}
                        className={[
                          "compiled-comparison-cell-edge border-border-subtle px-4 py-3 text-muted-foreground",
                          selectedIds.has(alternative.id) ? "bg-surface-selected/50" : "",
                          cellChanged ? "bg-primary/10 font-medium text-foreground ring-1 ring-inset ring-primary/40" : "",
                        ].filter(Boolean).join(" ")}
                      >
                        <span>{formatComparisonValue(alternative.values[criterion.id] ?? null, criterion.valueType)}</span>
                        {cellChanged ? <span className="sr-only">, changed</span> : null}
                        {constraintViolation ? (
                          <span className="mt-1 block text-[11px] font-medium text-warning">
                            {constraintViolation}
                          </span>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {onInspect && primaryAction ? (
        <div
          data-comparison-action-dock="true"
          className="flex justify-end border-t border-border-subtle bg-surface-1 px-5 py-4"
        >
          <Button
            ref={inspectButtonRef}
            type="button"
            data-compiler-action-id={primaryAction.id}
            aria-controls={inspectionRegionId}
            aria-expanded={inspectionOpen}
            onClick={onInspect}
          >
            {primaryAction.label}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function describeConstraintChanges(plan: CompiledSurfacePlanV1) {
  const comparison = plan.comparison;
  if (!comparison) return null;
  const descriptions = comparison.criteria.flatMap((criterion) => {
    const changed = plan.delta.items.some((item) => (
      item.objectId === criterion.id &&
      (item.field === "hardMinimum" || item.field === "hardMaximum")
    ));
    if (!changed) return [];
    const constraint = formatConstraint(criterion);
    if (!constraint) return [];
    const affected = comparison.alternatives.flatMap((alternative) => {
      const evaluation = comparison.evaluations.find((item) => item.objectId === alternative.id);
      if (!evaluation?.violatedCriterionIds.includes(criterion.id)) return [];
      const detail = describeConstraintViolation(alternative.values[criterion.id] ?? null, criterion);
      return detail ? [`${alternative.label} is ${detail.toLowerCase()}`] : [`${alternative.label} does not satisfy it`];
    });
    return [`${criterion.label} ${constraint.toLowerCase()}${affected.length ? `. ${affected.join("; ")}` : ""}.`];
  });
  return descriptions.slice(0, 2).join(" ") || null;
}

function formatConstraint(criterion: NonNullable<CompiledSurfacePlanV1["comparison"]>["criteria"][number]) {
  const parts: string[] = [];
  if (criterion.hardMinimum !== null) {
    parts.push(`Minimum ${formatConstraintBoundary(criterion.hardMinimum, criterion.valueType)}`);
  }
  if (criterion.hardMaximum !== null) {
    parts.push(`Maximum ${formatConstraintBoundary(criterion.hardMaximum, criterion.valueType)}`);
  }
  return parts.join(" · ");
}

function describeConstraintViolation(
  value: JsonPrimitive,
  criterion: NonNullable<CompiledSurfacePlanV1["comparison"]>["criteria"][number],
) {
  const numeric = numericComparisonValue(value, criterion.valueType);
  if (numeric === null) return "Required value missing";
  if (criterion.hardMinimum !== null && numeric < criterion.hardMinimum) {
    return criterion.valueType === "number"
      ? `${formatNumber(criterion.hardMinimum - numeric)} below minimum`
      : "Before required minimum";
  }
  if (criterion.hardMaximum !== null && numeric > criterion.hardMaximum) {
    return criterion.valueType === "number"
      ? `${formatNumber(numeric - criterion.hardMaximum)} over maximum`
      : "After allowed maximum";
  }
  return null;
}

function numericComparisonValue(
  value: JsonPrimitive,
  valueType: "number" | "date" | "risk" | "text",
) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (valueType === "date" && typeof value === "string") {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  if (valueType === "risk" && typeof value === "string") {
    return { low: 1, medium: 2, high: 3, critical: 4 }[value.toLowerCase()] ?? null;
  }
  return null;
}

function formatConstraintBoundary(
  value: number,
  valueType: "number" | "date" | "risk" | "text",
) {
  if (valueType === "date") return new Date(value).toLocaleDateString();
  if (valueType === "risk") return ["", "Low", "Medium", "High", "Critical"][value] ?? formatNumber(value);
  return formatNumber(value);
}

function formatNumber(value: number) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
}

function SourceBadges({
  bindings,
  compact = false,
}: {
  bindings: SourceBindingV1[];
  compact?: boolean;
}) {
  if (bindings.length === 0) {
    return null;
  }

  return (
    <div className={compact ? "mt-2 flex flex-wrap gap-1" : "mt-3 flex flex-wrap gap-1.5"} aria-label="Sources">
      {bindings.map((binding) => (
        <Badge
          key={binding.id}
          variant="outline"
          data-source-binding-id={binding.id}
          data-source-status={binding.status}
          className="max-w-full border-border-subtle bg-surface-2 text-[10px] font-normal text-muted-foreground"
        >
          <span className="truncate">{binding.label}</span>
          <span className="sr-only">, {binding.status}</span>
        </Badge>
      ))}
    </div>
  );
}

function formatComparisonValue(
  value: JsonPrimitive,
  valueType: "number" | "date" | "risk" | "text",
) {
  if (value === null) {
    return "Not provided";
  }
  if (valueType === "number" && typeof value === "number") {
    return formatNumber(value);
  }
  if (valueType === "date" && typeof value === "string") {
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp)) {
      return new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: /T\d{2}:\d{2}/.test(value) ? "short" : undefined,
      }).format(new Date(timestamp));
    }
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  return String(value);
}
