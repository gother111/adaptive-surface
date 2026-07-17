import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import type { WorkspaceSession } from "@/workspace/types";

const MAX_USING_LABELS = 3;
const MAX_LABEL_LENGTH = 96;
const MAX_UNDERSTOOD_LENGTH = 160;

export interface WorkspaceSemanticEchoModel {
  understood: string;
  usingLabels: string[];
  assumption: string;
  selectedReferentId: string | null;
  primaryActionId: string | null;
  primaryReferentId: string | null;
  primaryControlSurfaceId: string | null;
}

interface WorkspaceSemanticEchoProps {
  plan: CompiledSurfacePlanV1;
  identityPlan?: CompiledSurfacePlanV1;
  session: WorkspaceSession;
}

export function WorkspaceSemanticEcho({
  plan,
  identityPlan,
  session,
}: WorkspaceSemanticEchoProps) {
  const echo = deriveWorkspaceSemanticEcho(plan, session, identityPlan);

  return (
    <div
      role="group"
      aria-label="Semantic command echo"
      data-semantic-echo="true"
      data-selected-referent-id={echo.selectedReferentId ?? undefined}
      data-primary-action-id={echo.primaryActionId ?? undefined}
      data-primary-referent-id={echo.primaryReferentId ?? undefined}
      data-primary-control-surface-id={echo.primaryControlSurfaceId ?? undefined}
      className="border-t border-border-subtle pt-2"
    >
      <dl className="grid min-w-0 gap-x-4 gap-y-1 text-xs sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <SemanticEchoField label="Understood" value={echo.understood} />
        <SemanticEchoField
          label="Using"
          value={echo.usingLabels.length > 0 ? echo.usingLabels.join(" · ") : "current workspace"}
        />
        <SemanticEchoField label="Assumption" value={echo.assumption} />
      </dl>
    </div>
  );
}

export function deriveWorkspaceSemanticEcho(
  plan: CompiledSurfacePlanV1,
  session: WorkspaceSession,
  identityPlan: CompiledSurfacePlanV1 = plan,
): WorkspaceSemanticEchoModel {
  const primaryAction = identityPlan.actions.find((action) => action.role === "primary")
    ?? identityPlan.actions[0]
    ?? null;
  const sourceLabels = plan.sourceBindings
    .filter((source) => source.status === "available" || source.status === "stale")
    .map((source) => source.label);
  const anchorLabels = plan.stableAnchors.map((anchor) => anchor.label);
  const selectedIds = new Set(plan.selectedObjectIds ?? []);
  const selectedReferentAnchors = plan.stableAnchors.filter((anchor) => (
    selectedIds.has(anchor.objectId)
    && anchor.objectId !== plan.focalObjectId
  ));
  const selectedAnchor = selectedReferentAnchors.length === 1
    ? selectedReferentAnchors[0]
    : null;
  const compilerAssumption = plan.reasoningState?.assumptions[0]?.label ?? null;
  const legacyAssumption = plan.reasoningState === undefined
    ? readAllowlistedLabels(
        session.recentContext.assumptionLabels ?? session.recentContext.assumptions,
      )[0] ?? null
    : null;

  return {
    understood: boundedLabel(
      plan.goal.label,
      MAX_UNDERSTOOD_LENGTH,
    ),
    usingLabels: uniqueBoundedLabels(
      [selectedAnchor?.label ?? "", ...sourceLabels, ...anchorLabels],
      MAX_USING_LABELS,
    ),
    assumption: compilerAssumption ?? legacyAssumption ?? "none reported",
    selectedReferentId: selectedAnchor?.objectId ?? null,
    primaryActionId: primaryAction?.id ?? null,
    primaryReferentId: primaryAction?.referentId ?? null,
    primaryControlSurfaceId: primaryAction?.controlSurfaceId ?? null,
  };
}

function SemanticEchoField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 gap-2 sm:block">
      <dt className="shrink-0 font-semibold text-foreground">{label}</dt>
      <dd className="min-w-0 whitespace-normal break-words surface-muted-text">{value}</dd>
    </div>
  );
}

function readAllowlistedLabels(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return uniqueBoundedLabels(
    value.filter((item): item is string => typeof item === "string"),
    1,
  );
}

function uniqueBoundedLabels(values: readonly string[], limit: number): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();

  for (const value of values) {
    const label = boundedLabel(value, MAX_LABEL_LENGTH);
    const key = label.toLocaleLowerCase();
    if (!label || seen.has(key)) {
      continue;
    }
    seen.add(key);
    labels.push(label);
    if (labels.length === limit) {
      break;
    }
  }

  return labels;
}

function boundedLabel(value: string, limit: number): string {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (normalized.length <= limit) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}
