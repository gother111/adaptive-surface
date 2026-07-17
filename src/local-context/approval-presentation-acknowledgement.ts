import {
  isPendingApprovalBoundToCurrentSurface,
  readExactVisibleApprovalBinding,
} from "@/local-context/approval-binding";
import type { PendingApproval } from "@/local-context/work-command-types";
import type { WorkspaceSession } from "@/workspace/types";

export interface ApprovalPresentationIdentity {
  actionId: PendingApproval["kind"];
  referentId: string;
  controlSurfaceId: string;
  previewRevision: string;
}

/**
 * Ephemeral proof that the presentation runtime mounted one exact approval in
 * the accepted immediate Action Dock. It is deliberately excluded from
 * Context Capsules and other persisted workflow memory.
 */
export interface ApprovalPresentationAcknowledgementV1 extends ApprovalPresentationIdentity {
  schemaVersion: 1;
  workspaceGeneration: number;
  workspaceSessionId: string;
}

export interface ApprovalPresentationExecutionContext {
  workspaceGeneration: number;
  acknowledgement: ApprovalPresentationAcknowledgementV1 | null;
}

export function createApprovalPresentationAcknowledgement(
  identity: ApprovalPresentationIdentity,
  pending: PendingApproval | undefined,
  session: WorkspaceSession,
  workspaceGeneration: number,
): ApprovalPresentationAcknowledgementV1 | null {
  if (!pending || !isApprovalPresentationIdentityCurrent(identity, pending, session)) {
    return null;
  }
  return {
    schemaVersion: 1,
    workspaceGeneration,
    workspaceSessionId: session.id,
    ...identity,
  };
}

export function isCurrentApprovalPresentationAcknowledgement(
  context: ApprovalPresentationExecutionContext | null | undefined,
  pending: PendingApproval,
  session: WorkspaceSession,
): boolean {
  const acknowledgement = context?.acknowledgement;
  if (
    !acknowledgement
    || acknowledgement.schemaVersion !== 1
    || !Number.isSafeInteger(context.workspaceGeneration)
    || context.workspaceGeneration < 0
    || acknowledgement.workspaceGeneration !== context.workspaceGeneration
    || acknowledgement.workspaceSessionId !== session.id
  ) {
    return false;
  }
  return isApprovalPresentationIdentityCurrent(acknowledgement, pending, session);
}

function isApprovalPresentationIdentityCurrent(
  identity: ApprovalPresentationIdentity,
  pending: PendingApproval,
  session: WorkspaceSession,
): boolean {
  if (
    identity.actionId !== pending.kind
    || identity.referentId !== pending.referentId
    || identity.previewRevision !== pending.previewRevision
    || !isPendingApprovalBoundToCurrentSurface(pending, session)
  ) {
    return false;
  }

  const visible = readExactVisibleApprovalBinding(session);
  return visible !== null
    && visible.actionId === identity.actionId
    && visible.referentId === identity.referentId
    && visible.controlSurfaceId === identity.controlSurfaceId
    && visible.previewRevision === identity.previewRevision;
}
