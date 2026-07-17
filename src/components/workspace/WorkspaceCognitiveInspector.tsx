import { cn } from "@/lib/utils";
import type {
  WorkspaceDisclosureRuntimeModel,
  WorkspaceDisclosureRelation,
  WorkspaceDisclosureSource,
  WorkspacePrimaryActionConsequence as WorkspacePrimaryActionConsequenceModel,
} from "@/components/workspace/workspace-disclosure-runtime";

const SOURCE_PREVIEW_LIMIT = 8;

export function WorkspaceCognitiveContinuity({
  model,
}: {
  model: WorkspaceDisclosureRuntimeModel;
}) {
  if (!model.hasContinuityContent) return null;

  const latestCompletedAction = model.lastCompletedAction ?? model.completedActions[0] ?? null;

  return (
    <div
      data-workspace-cognitive-continuity="true"
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs"
    >
      {model.adaptations.askBranchChoice ? (
        <span
          data-adaptation-attention="branch-choice"
          className="font-medium text-warning"
        >
          Interpretation uncertain. Clarify direction; layout preserved.
        </span>
      ) : null}
      {model.relationshipFocusUnresolved ? (
        <span
          data-adaptation-attention="relationship-focus"
          className="font-medium text-warning"
        >
          Relationship focus unresolved. Select one object or one connected pair.
        </span>
      ) : null}
      {model.blockingSources.length > 0 ? (
        <span
          data-source-attention="blocking"
          className="font-medium text-destructive"
        >
          {model.blockingSources.length} {model.blockingSources.length === 1 ? "source needs" : "sources need"} attention: {summarizeLabels(model.blockingSources)}
        </span>
      ) : null}
      {model.staleSources.length > 0 ? (
        <span data-source-attention="stale" className="font-medium text-warning">
          {model.staleSources.length} stale {model.staleSources.length === 1 ? "source" : "sources"}: {summarizeLabels(model.staleSources)}
        </span>
      ) : null}
      {model.ambientSources.length > 0 ? (
        <span data-source-attention="ambient" className="surface-muted-text">
          Background: {model.ambientSources.length} {model.ambientSources.length === 1 ? "source" : "sources"} ({summarizeLabels(model.ambientSources)})
        </span>
      ) : null}
      {latestCompletedAction ? (
        <span data-completed-summary="true" className="surface-muted-text">
          Last completed: {latestCompletedAction.label}
        </span>
      ) : null}
    </div>
  );
}

export function WorkspacePrimaryActionConsequence({
  consequence,
}: {
  consequence: WorkspacePrimaryActionConsequenceModel | null;
}) {
  if (!consequence) return null;

  return (
    <div
      data-primary-action-consequence="true"
      data-primary-action-consequence-id={consequence.actionId}
      className="surface-subpanel min-w-0 px-3 py-2 text-xs leading-5 xl:col-span-full"
    >
      <span className="font-semibold text-foreground">Consequence</span>
      <span className="ms-2 surface-muted-text">{consequence.summary}</span>
    </div>
  );
}

export function WorkspaceCognitiveInspector({
  model,
  region,
}: {
  model: WorkspaceDisclosureRuntimeModel;
  region: "context" | "inspector";
}) {
  if (region === "context") {
    if (
      model.contextSources.length === 0
      && model.focusedRelation === null
      && !model.relationshipFocusUnresolved
    ) return null;

    return (
      <div
        data-workspace-cognitive-inspector="context"
        className="space-y-2"
      >
        {model.focusedRelation !== null || model.relationshipFocusUnresolved ? (
          <section
            aria-labelledby="workspace-relationship-focus-heading"
            className="surface-subpanel p-3"
          >
            <h3 id="workspace-relationship-focus-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
              Current relationship
            </h3>
            {model.focusedRelation ? (
              <RelationshipSummary relation={model.focusedRelation} />
            ) : (
              <p
                data-relationship-focus="unresolved"
                className="mt-2 text-xs leading-5 text-warning"
              >
                Select one object or one connected pair to focus {model.inspectionRelations.length} declared relationships. Nothing was chosen automatically.
              </p>
            )}
          </section>
        ) : null}

        {model.contextSources.length > 0 ? (
          <section
            aria-labelledby="workspace-context-source-state-heading"
            className="surface-subpanel p-3"
          >
            <h3 id="workspace-context-source-state-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
              Source state
            </h3>
            <ul className="mt-2 space-y-2">
              {model.contextSources.slice(0, SOURCE_PREVIEW_LIMIT).map((source) => (
                <li
                  key={source.id}
                  data-source-binding-id={source.id}
                  data-source-status={source.status}
                  data-source-disclosure={source.effectiveDisclosure}
                  className={cn(
                    "surface-row border px-3 py-2",
                    source.status === "blocked" || source.status === "error"
                      ? "border-destructive/40 bg-destructive/10"
                      : source.status === "stale"
                        ? "border-warning/40 bg-warning/10"
                        : "border-border-subtle",
                  )}
                >
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <span className="min-w-0 text-xs font-medium text-foreground">{source.label}</span>
                    <span className={cn(
                      "shrink-0 text-[11px] font-semibold uppercase tracking-[0.06em]",
                      source.status === "blocked" || source.status === "error"
                        ? "text-destructive"
                        : source.status === "stale"
                          ? "text-warning"
                          : "surface-meta-text",
                    )}>
                      {sourceStatusLabel(source.status)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            {model.contextSources.length > SOURCE_PREVIEW_LIMIT ? (
              <p className="mt-2 text-xs surface-muted-text">
                {model.contextSources.length - SOURCE_PREVIEW_LIMIT} more sources are available in Inspection.
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
    );
  }

  if (!model.hasInspectorContent) return null;

  return (
    <div data-workspace-cognitive-inspector="inspector" className="space-y-2">
      {model.deltaItems.length > 0 ? (
        <section
          data-workspace-change-summary="true"
          data-change-count={model.totalDeltaCount}
          data-change-omitted-count={model.omittedDeltaCount}
          aria-labelledby="workspace-change-summary-heading"
          className="surface-subpanel p-3"
        >
          <h3 id="workspace-change-summary-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
            What changed
          </h3>
          {model.deltaSummary ? (
            <p className="mt-2 text-xs leading-5 surface-muted-text">{model.deltaSummary}</p>
          ) : null}
          <ol className="mt-2 space-y-2">
            {model.deltaItems.map((item) => (
              <DeltaItemRow key={item.id} item={item} />
            ))}
          </ol>
          {model.overflowDeltaItems.length > 0 ? (
            <details className="mt-2 rounded-md border border-border-subtle px-3 py-2">
              <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-foreground">
                {model.overflowDeltaItems.length} more {model.overflowDeltaItems.length === 1 ? "change" : "changes"}
              </summary>
              <ol start={model.deltaItems.length + 1} className="space-y-2 pb-1">
                {model.overflowDeltaItems.map((item) => (
                  <DeltaItemRow key={item.id} item={item} />
                ))}
              </ol>
            </details>
          ) : null}
          {model.omittedDeltaCount > 0 ? (
            <p className="mt-2 text-xs surface-muted-text">
              {model.omittedDeltaCount} additional {model.omittedDeltaCount === 1 ? "change is" : "changes are"} not shown in this summary.
            </p>
          ) : null}
        </section>
      ) : null}

      {model.assumptions.length > 0 || model.unresolvedQuestions.length > 0 ? (
        <section
          data-workspace-reasoning-state="true"
          aria-labelledby="workspace-reasoning-state-heading"
          className="surface-subpanel p-3"
        >
          <h3 id="workspace-reasoning-state-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
            Reasoning state
          </h3>
          {model.assumptions.length > 0 ? (
            <div className="mt-2">
              <h4 className="text-xs font-medium text-foreground">Assumptions</h4>
              <ul className="mt-1 space-y-1 text-xs leading-5 surface-muted-text">
                {model.assumptions.map((assumption) => (
                  <li
                    key={assumption.id}
                    data-reasoning-assumption-id={assumption.id}
                  >
                    {assumption.label}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {model.unresolvedQuestions.length > 0 ? (
            <div className="mt-2">
              <h4 className="text-xs font-medium text-foreground">Open questions</h4>
              <ol className="mt-1 list-decimal space-y-1 ps-5 text-xs leading-5 surface-muted-text">
                {model.unresolvedQuestions.map((question) => (
                  <li
                    key={question.id}
                    data-reasoning-question-id={question.id}
                  >
                    {question.label}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </section>
      ) : null}

      {model.inspectionSources.length > 0 ? (
        <section
          aria-labelledby="workspace-source-provenance-heading"
          className="surface-subpanel p-3"
        >
          <h3 id="workspace-source-provenance-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
            Source provenance
          </h3>
          <ul className="mt-2 space-y-2">
            {model.inspectionSources.slice(0, SOURCE_PREVIEW_LIMIT).map((source) => (
              <li
                key={source.id}
                data-source-provenance-id={source.id}
                data-source-status={source.status}
                className="surface-row px-3 py-2"
              >
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <span className="min-w-0 text-xs font-medium text-foreground">{source.label}</span>
                  <span className="shrink-0 text-[11px] uppercase tracking-[0.06em] surface-meta-text">
                    {sourceKindLabel(source.kind)} · {sourceStatusLabel(source.status)}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 surface-muted-text">
                  {source.provenanceSummary}
                </p>
                {source.updatedAt ? (
                  <p className="mt-1 text-[11px] surface-meta-text">
                    Updated: <time dateTime={source.updatedAt}>{source.updatedAt}</time>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          {model.inspectionSources.length > SOURCE_PREVIEW_LIMIT ? (
            <p className="mt-2 text-xs surface-muted-text">
              {model.inspectionSources.length - SOURCE_PREVIEW_LIMIT} more provenance records are available.
            </p>
          ) : null}
        </section>
      ) : null}

      {model.stagedGroups.length > 0 ? (
        <section
          data-staged-support-summary="true"
          aria-labelledby="workspace-staged-support-heading"
          className="surface-subpanel p-3"
        >
          <h3 id="workspace-staged-support-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
            Staged support
          </h3>
          <ul className="mt-2 space-y-1 text-xs leading-5 surface-muted-text">
            {model.stagedGroups.map((group) => (
              <li key={group.id}>{group.label}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {model.inspectionRelations.length > 0 ? (
        <section
          data-relationship-inventory="true"
          aria-labelledby="workspace-relationship-inventory-heading"
          className="surface-subpanel p-3"
        >
          <h3 id="workspace-relationship-inventory-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
            Relationship set
          </h3>
          <p className="mt-1 text-xs leading-5 surface-muted-text">
            Declared relationships only. Missing pairs are not treated as confirmed absence.
          </p>
          <ol className="mt-2 max-h-72 space-y-2 overflow-y-auto">
            {model.inspectionRelations.map((relation) => (
              <li
                key={relation.id}
                data-relation-id={relation.id}
                data-relation-focused={relation.focused ? "true" : "false"}
                data-relation-hidden={relation.hidden ? "true" : "false"}
                className={cn(
                  "surface-row border px-3 py-2",
                  relation.focused ? "border-primary/40 bg-primary/10" : "border-border-subtle",
                )}
              >
                <RelationshipSummary relation={relation} compact />
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {model.completedActions.length > 0 ? (
        <section
          data-preserved-completed-summary="true"
          aria-labelledby="workspace-completed-work-heading"
          className="surface-subpanel p-3"
        >
          <h3 id="workspace-completed-work-heading" className="text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
            Completed work
          </h3>
          <ol className="mt-2 space-y-2">
            {model.completedActions.map((action) => (
              <li key={action.id} className="surface-row px-3 py-2">
                <p className="text-xs font-medium text-foreground">{action.label}</p>
                <p className="mt-1 text-[11px] surface-meta-text">
                  <time dateTime={new Date(action.completedAt).toISOString()}>
                    {formatCompletedAt(action.completedAt)}
                  </time>
                </p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

function RelationshipSummary({
  relation,
  compact = false,
}: {
  relation: WorkspaceDisclosureRelation;
  compact?: boolean;
}) {
  return (
    <div
      data-focused-relation-id={relation.focused ? relation.id : undefined}
      aria-label={`${relation.sourceLabel}. ${relation.label}. ${relation.targetLabel}.`}
      className={compact ? "text-xs leading-5" : "mt-2 text-sm leading-6"}
    >
      <span className="font-medium text-foreground">{relation.sourceLabel}</span>
      <span className="px-1.5 surface-muted-text">{relation.label}</span>
      <span className="font-medium text-foreground">{relation.targetLabel}</span>
      {relation.hidden ? (
        <span className="ms-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-warning">
          Inspection
        </span>
      ) : null}
    </div>
  );
}

function deltaKindLabel(kind: WorkspaceDisclosureRuntimeModel["deltaItems"][number]["kind"]) {
  return kind === "recommendation_changed"
    ? "Recommendation"
    : kind.charAt(0).toUpperCase() + kind.slice(1);
}

function deltaKindFallbackLabel(kind: WorkspaceDisclosureRuntimeModel["deltaItems"][number]["kind"]) {
  return kind === "recommendation_changed" ? "Recommendation" : "Workspace item";
}

function DeltaItemRow({
  item,
}: {
  item: WorkspaceDisclosureRuntimeModel["deltaItems"][number];
}) {
  return (
    <li
      data-delta-kind={item.kind}
      data-delta-significance={item.significance}
      className="surface-row border border-border-subtle px-3 py-2"
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <span className="min-w-0 text-xs font-medium text-foreground">
          {item.objectLabel ?? deltaKindFallbackLabel(item.kind)}
        </span>
        <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.06em] surface-meta-text">
          {deltaKindLabel(item.kind)}
        </span>
      </div>
      <p className="mt-1 text-xs leading-5 surface-muted-text">{item.reason}</p>
    </li>
  );
}

function summarizeLabels(sources: readonly WorkspaceDisclosureSource[]) {
  const labels = sources.slice(0, 2).map((source) => source.label);
  const remaining = sources.length - labels.length;
  return remaining > 0 ? `${labels.join(", ")} +${remaining}` : labels.join(", ");
}

function sourceStatusLabel(status: WorkspaceDisclosureSource["status"]) {
  return status === "available"
    ? "Available"
    : status === "planned"
      ? "Planned"
      : status.charAt(0).toUpperCase() + status.slice(1);
}

function sourceKindLabel(kind: WorkspaceDisclosureSource["kind"]) {
  return kind
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatCompletedAt(completedAt: number) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(completedAt));
}
