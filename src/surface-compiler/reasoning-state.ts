import type { ObjectiveFrame } from "@/objectives/objective-types";
import type { WorkspaceSession } from "@/workspace/types";
import {
  REASONING_STATE_MAX_CONSEQUENCE_LENGTH,
  REASONING_STATE_MAX_ITEMS_PER_GROUP,
  REASONING_STATE_MAX_LABEL_LENGTH,
  type CompiledActionV1,
  type CompiledReasoningStateV1,
  type CompilerReasoningStateInputV1,
} from "./contracts";

type ReasoningLabelKind = "assumption" | "unresolved";

export const DEFAULT_PRIMARY_ACTION_CONSEQUENCE = "Review the current state before continuing.";

export function deriveWorkspaceCompilerReasoningState(
  session: WorkspaceSession,
  objective: ObjectiveFrame | null,
): CompilerReasoningStateInputV1 {
  const assumptions = readReasoningLabels(
    "assumption",
    session.recentContext.assumptionLabels ?? session.recentContext.assumptions,
  );
  const unresolvedQuestions = readReasoningLabels(
    "unresolved",
    session.recentContext.unresolvedLabels ?? session.recentContext.unresolvedQuestions,
  );
  const completedAction = objective?.completedActions.at(-1) ?? null;
  const completedLabel = boundedReasoningText(
    completedAction?.label,
    REASONING_STATE_MAX_LABEL_LENGTH,
  );
  const lastCompletedAction = completedAction
    && isNonEmptyString(completedAction.id)
    && completedLabel
    && Number.isFinite(completedAction.completedAt)
    && completedAction.completedAt >= 0
    ? {
        id: completedAction.id,
        label: completedLabel,
        completedAt: completedAction.completedAt,
      }
    : null;

  return {
    assumptions,
    unresolvedQuestions,
    lastCompletedAction,
  };
}

export function compileReasoningState(
  reasoningState: CompilerReasoningStateInputV1 | undefined,
  primaryAction: CompiledActionV1,
): CompiledReasoningStateV1 {
  const consequenceSummary = boundedReasoningText(
    primaryAction.consequenceSummary,
    REASONING_STATE_MAX_CONSEQUENCE_LENGTH,
  ) ?? DEFAULT_PRIMARY_ACTION_CONSEQUENCE;

  return {
    assumptions: (reasoningState?.assumptions ?? []).map((item) => ({ ...item })),
    unresolvedQuestions: (reasoningState?.unresolvedQuestions ?? []).map((item) => ({ ...item })),
    lastCompletedAction: reasoningState?.lastCompletedAction
      ? { ...reasoningState.lastCompletedAction }
      : null,
    primaryActionConsequence: {
      actionId: primaryAction.id,
      summary: consequenceSummary,
    },
  };
}

export function boundedReasoningText(
  value: unknown,
  maximumLength: number,
): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) return null;
  const characters = Array.from(normalized);
  if (characters.length <= maximumLength) return normalized;
  return `${characters.slice(0, Math.max(0, maximumLength - 1)).join("").trimEnd()}…`;
}

function readReasoningLabels(
  kind: ReasoningLabelKind,
  value: unknown,
) {
  if (!Array.isArray(value)) return [];

  const result: CompilerReasoningStateInputV1["assumptions"] = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    const label = boundedReasoningText(candidate, REASONING_STATE_MAX_LABEL_LENGTH);
    const comparisonKey = label?.toLowerCase();
    if (!label || !comparisonKey || seen.has(comparisonKey)) continue;
    seen.add(comparisonKey);
    result.push({
      id: stableReasoningLabelId(kind, comparisonKey),
      label,
    });
    if (result.length === REASONING_STATE_MAX_ITEMS_PER_GROUP) break;
  }
  return result;
}

function stableReasoningLabelId(kind: ReasoningLabelKind, normalizedLabel: string) {
  const primaryHash = hashReasoningLabel(normalizedLabel, 0x811c9dc5);
  const secondaryHash = hashReasoningLabel(normalizedLabel, 0x9e3779b1);
  return `reasoning:${kind}:${primaryHash}-${secondaryHash}`;
}

function hashReasoningLabel(value: string, seed: number) {
  let hash = seed >>> 0;
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36).padStart(7, "0");
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
