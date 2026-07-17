import { describe, expect, it } from "vitest";
import {
  expireUnboundApprovalSurfacePatches,
  isPendingApprovalBoundToCurrentSurface,
  staleApprovalPreviewPatches,
} from "@/local-context/approval-binding";
import type { PendingApproval } from "@/local-context/work-command-types";
import {
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  WORKSPACE_EMAIL_SEND_ACTION_ID,
  WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
  readWorkspaceEmailDraftSurfacePropsV1,
} from "@/workspace/email-draft-contract";
import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

function genericApprovalFixture() {
  const pending: PendingApproval = {
    kind: "create_reminder",
    referentId: "foundation-approval",
    previewRevision: "approval-preview:create_reminder:visible",
    request: { title: "Review launch", dueAt: "tomorrow at 10:00 AM" },
    utterance: "Create a reminder to review launch tomorrow",
  };
  const surface: SurfaceInstance = {
    id: pending.referentId,
    kind: "approval",
    role: "temporary",
    zone: "bottomDock",
    status: "active",
    createdAt: 1,
    updatedAt: 1,
    props: {
      title: "Approval required",
      status: "needs_approval",
      adapter: pending.kind,
      approval: {
        actionId: pending.kind,
        label: "create reminder",
        preview: pending.request,
        previewRevision: pending.previewRevision,
      },
    },
  };
  return {
    pending,
    session: {
      ...createInitialWorkspaceSession(),
      active: true,
      surfaces: [surface],
    },
  };
}

function emailApprovalFixture() {
  const initial = createInitialWorkspaceSession();
  const createText = "write an email to Lina saying the review is Friday";
  const draftSession = applyWorkspacePatches(
    initial,
    routedActionToPatches(initial, routeVoiceAction(initial, createText), createText),
  );
  const sendText = "send it";
  const session = applyWorkspacePatches(
    draftSession,
    routedActionToPatches(draftSession, routeVoiceAction(draftSession, sendText), sendText),
  );
  const draft = session.surfaces.find((surface) => surface.id === WORKSPACE_EMAIL_DRAFT_SURFACE_ID);
  const props = readWorkspaceEmailDraftSurfacePropsV1(draft?.props);
  if (!draft || !props?.approval) throw new Error("Expected a versioned pending email preview.");
  const pending: PendingApproval = {
    kind: WORKSPACE_EMAIL_SEND_ACTION_ID,
    referentId: draft.id,
    previewRevision: props.approval.previewRevision,
    request: {
      to: props.to.trim() || null,
      subject: props.subject,
      body: props.body,
    },
    utterance: sendText,
  };
  return { pending, session };
}

function replaceSurface(
  session: WorkspaceSession,
  surfaceId: string,
  update: (surface: SurfaceInstance) => SurfaceInstance,
): WorkspaceSession {
  return {
    ...session,
    surfaces: session.surfaces.map((surface) => surface.id === surfaceId ? update(surface) : surface),
  };
}

describe("pending approval visible binding", () => {
  it("accepts only the established render-visible generic approval layout", () => {
    const { pending, session } = genericApprovalFixture();
    expect(isPendingApprovalBoundToCurrentSurface(pending, session)).toBe(true);

    for (const invalid of [
      replaceSurface(session, pending.referentId, (surface) => ({ ...surface, status: "hidden" })),
      replaceSurface(session, pending.referentId, (surface) => ({ ...surface, role: "debug" })),
      replaceSurface(session, pending.referentId, (surface) => ({ ...surface, role: "primary" })),
      replaceSurface(session, pending.referentId, (surface) => ({ ...surface, zone: "main" })),
      replaceSurface(session, pending.referentId, (surface) => ({
        ...surface,
        props: { ...surface.props, status: "available" },
      })),
    ]) {
      expect(isPendingApprovalBoundToCurrentSurface(pending, invalid)).toBe(false);
    }
  });

  it("accepts a real voice email preview only when both draft and dock companion are exact and visible", () => {
    const { pending, session } = emailApprovalFixture();
    expect(isPendingApprovalBoundToCurrentSurface(pending, session)).toBe(true);
    expect(expireUnboundApprovalSurfacePatches(session, pending)).toEqual([]);

    const hiddenCompanion = replaceSurface(
      session,
      WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
      (surface) => ({ ...surface, status: "hidden" }),
    );
    const debugCompanion = replaceSurface(
      session,
      WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
      (surface) => ({ ...surface, role: "debug" }),
    );
    const displacedDraft = replaceSurface(
      session,
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      (surface) => ({ ...surface, zone: "rightRail" }),
    );
    const wrongPrimary = { ...session, primarySurfaceId: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID };
    const mismatchedPreview = replaceSurface(
      session,
      WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID,
      (surface) => ({
        ...surface,
        props: {
          ...surface.props,
          approval: {
            ...(surface.props.approval as Record<string, unknown>),
            preview: { ...pending.request, subject: "Changed subject" },
          },
        },
      }),
    );

    for (const invalid of [hiddenCompanion, debugCompanion, displacedDraft, wrongPrimary, mismatchedPreview]) {
      expect(isPendingApprovalBoundToCurrentSurface(pending, invalid)).toBe(false);
    }
  });

  it("expires both the authoritative email marker and its dock companion together", () => {
    const { pending, session } = emailApprovalFixture();
    expect(staleApprovalPreviewPatches(pending, session)).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "UPDATE_SURFACE", surfaceId: WORKSPACE_EMAIL_DRAFT_SURFACE_ID }),
      { type: "REMOVE_SURFACE", surfaceId: WORKSPACE_EMAIL_SEND_APPROVAL_SURFACE_ID },
    ]));
  });
});
