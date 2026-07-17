import type { ControlPlaneProjection } from "@/control-plane/runtime-event-reducer";
import type { ObjectiveFrame } from "@/objectives/objective-types";

export interface WorkspaceProgressEvidence {
  objective: Pick<
    ObjectiveFrame,
    "status" | "plannedActions" | "completedActions"
  > | null;
  controlPlanePhase: ControlPlaneProjection["phase"];
  pendingApprovalCount: number;
}

/**
 * Derives a short, evidence-backed continuity label. This deliberately avoids
 * structural UI counts such as "support groups", which do not tell the user
 * whether the work is waiting, progressing, blocked, or ready for review.
 */
export function deriveWorkspaceProgressLabel({
  objective,
  controlPlanePhase,
  pendingApprovalCount,
}: WorkspaceProgressEvidence): string | null {
  const approvalCount = Number.isFinite(pendingApprovalCount)
    ? Math.max(0, Math.floor(pendingApprovalCount))
    : 0;
  if (approvalCount > 0) {
    return approvalCount === 1 ? "1 approval pending" : `${approvalCount} approvals pending`;
  }

  switch (objective?.status) {
    case "needs_approval":
      return "Approval required";
    case "blocked":
      return "Blocked";
    case "waiting_for_context":
      return "Waiting for context";
    case "completed":
      return "Completed";
    case "paused":
      return "Paused";
    case "forming":
      return "Framing task";
    default:
      break;
  }

  switch (controlPlanePhase) {
    case "routing":
      return "Routing work";
    case "running":
      return "Agent working";
    case "succeeded":
      return "Agent work complete";
    case "failed":
      return "Agent needs attention";
    case "timed_out":
      return "Agent timed out";
    case "cancelled":
      return "Agent work cancelled";
    case "fallback":
      return "Using fallback";
    default:
      break;
  }

  if (objective?.status !== "active") return null;
  const completedCount = objective.completedActions.length;
  const plannedCount = objective.plannedActions.length;
  if (completedCount > 0 && plannedCount > 0) {
    return `${completedCount} completed · ${plannedCount} planned`;
  }
  if (completedCount > 0) {
    return completedCount === 1 ? "1 action completed" : `${completedCount} actions completed`;
  }
  if (plannedCount > 0) {
    return plannedCount === 1 ? "1 action planned" : `${plannedCount} actions planned`;
  }
  return null;
}
