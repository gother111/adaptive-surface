import type { ObjectiveFrame } from "@/objectives/objective-types";
import type { SurfaceCompilerInputV1 } from "./contracts";

type ObjectiveHistoryItem = Pick<
  ObjectiveFrame,
  "id" | "kind" | "status" | "createdAt" | "updatedAt"
>;
type ObjectiveFamiliarity = SurfaceCompilerInputV1["familiarity"];

/**
 * Conservative presentation thresholds based only on distinct, successfully
 * completed objective frames already observable in the current in-memory list:
 *
 * - 0 prior completed same-kind frames: novel
 * - 1-2 prior completed same-kind frames: occasional
 * - 3+ prior completed same-kind frames: familiar
 *
 * This tunes the current surface presentation. It is not a user profile, an
 * expertise claim, or a measurement of working-memory capacity.
 */
export const OBJECTIVE_FAMILIARITY_THRESHOLDS = {
  occasionalPriorCompletions: 1,
  familiarPriorCompletions: 3,
} as const;

export function deriveObjectiveFamiliarity(
  activeObjective: ObjectiveHistoryItem | null,
  objectiveHistory: readonly ObjectiveHistoryItem[],
): ObjectiveFamiliarity {
  if (activeObjective === null || activeObjective.kind === "unknown") {
    return "novel";
  }

  const priorCompletedSameKindIds = new Set(
    objectiveHistory
      .filter((objective) => (
        objective.id !== activeObjective.id
        && objective.kind === activeObjective.kind
        && objective.status === "completed"
        && objective.updatedAt <= activeObjective.createdAt
      ))
      .map((objective) => objective.id),
  );

  if (
    priorCompletedSameKindIds.size >= OBJECTIVE_FAMILIARITY_THRESHOLDS.familiarPriorCompletions
  ) {
    return "familiar";
  }
  if (
    priorCompletedSameKindIds.size >= OBJECTIVE_FAMILIARITY_THRESHOLDS.occasionalPriorCompletions
  ) {
    return "occasional";
  }
  return "novel";
}
