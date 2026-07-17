import { beforeEach, describe, expect, it } from "vitest";
import {
  PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
  createProjectCatchUpJudgeFollowUpPatches,
} from "@/project-catchup/judge-actions";
import { createFictionalDemoWorkspaceSession } from "@/project-catchup/judge-workspace";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import {
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  readWorkspaceEmailDraftSurfacePropsV1,
} from "@/workspace/email-draft-contract";
import {
  applyWorkspaceEmailDraftGenerationBody,
  createWorkspaceEmailDraftFieldPatch,
} from "@/workspace/email-draft-state";
import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";
import type { WorkspaceSession } from "@/workspace/types";
import {
  applyWorkspacePatches,
  createInitialWorkspaceSession,
} from "@/workspace/workspace-reducer";

function createDraftSession(): WorkspaceSession {
  const initial = createInitialWorkspaceSession();
  const utterance = "write an email to Lina saying the review is Friday";
  return applyWorkspacePatches(
    initial,
    routedActionToPatches(initial, routeVoiceAction(initial, utterance), utterance),
  );
}

function setDraftSession(session = createDraftSession()) {
  useSurfaceStore.setState({
    workspaceSession: session,
    workspacePatches: [],
    objectives: [],
    activeObjectiveId: null,
    foundationCommandMemory: {},
    lastApprovalRequired: false,
  });
  return session;
}

describe("workspace email-draft editing", () => {
  beforeEach(() => {
    setDraftSession();
  });

  it("updates the existing workspace surface and records manual field revisions", () => {
    const before = useSurfaceStore.getState();
    const appleContext = before.appleContext;
    const controlPlane = before.controlPlane;
    const foundationCommandMemory = before.foundationCommandMemory;

    expect(before.updateWorkspaceEmailDraftField(
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      "subject",
      "Updated launch review",
    )).toBe(true);
    expect(useSurfaceStore.getState().updateWorkspaceEmailDraftField(
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      "body",
      "Hi Lina,\n\nThe launch review is confirmed for Friday.\n\nBest,",
    )).toBe(true);

    const after = useSurfaceStore.getState();
    const surface = after.workspaceSession.surfaces.find(
      (candidate) => candidate.id === WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
    );
    const props = readWorkspaceEmailDraftSurfacePropsV1(surface?.props);
    expect(surface?.id).toBe(WORKSPACE_EMAIL_DRAFT_SURFACE_ID);
    expect(props).toMatchObject({
      contentRevision: 3,
      editedFields: ["subject", "body"],
      subject: "Updated launch review",
      body: "Hi Lina,\n\nThe launch review is confirmed for Friday.\n\nBest,",
    });
    expect(after.workspacePatches[0]).toMatchObject({
      type: "UPDATE_SURFACE",
      surfaceId: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      props: { contentRevision: 3, editedFields: ["subject", "body"] },
    });
    expect(after.appleContext).toBe(appleContext);
    expect(after.controlPlane).toBe(controlPlane);
    expect(after.foundationCommandMemory).toBe(foundationCommandMemory);
  });

  it("drops stale generation bodies after a manual edit", () => {
    const initial = useSurfaceStore.getState().workspaceSession;
    const initialSurface = initial.surfaces.find(
      (surface) => surface.id === WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
    );
    const initialProps = readWorkspaceEmailDraftSurfacePropsV1(initialSurface?.props);
    if (!initialProps) throw new Error("Expected a V1 draft.");

    const streamed = applyWorkspaceEmailDraftGenerationBody(
      initial,
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      initialProps.contentRevision,
      "First local-model chunk",
      true,
    );
    expect(streamed).not.toBe(initial);
    expect(streamed.surfaces[0]?.props).toMatchObject({
      body: "First local-model chunk",
      contentRevision: initialProps.contentRevision,
      statusLabel: "Drafting locally…",
    });

    setDraftSession(streamed);
    expect(useSurfaceStore.getState().updateWorkspaceEmailDraftField(
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      "body",
      "Manual body wins.",
    )).toBe(true);
    const manuallyEdited = useSurfaceStore.getState().workspaceSession;
    const staleResult = applyWorkspaceEmailDraftGenerationBody(
      manuallyEdited,
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      initialProps.contentRevision,
      "Late stale local-model chunk",
      false,
    );

    expect(staleResult).toBe(manuallyEdited);
    expect(staleResult.surfaces[0]?.props.body).toBe("Manual body wins.");
    expect(staleResult.surfaces[0]?.props.statusLabel).toBeUndefined();
  });

  it("keeps semantic identity in the pure edit patch and rejects stale generation revisions", () => {
    const session = createDraftSession();
    const surface = session.surfaces[0];
    if (!surface) throw new Error("Expected a V1 draft surface.");
    const props = readWorkspaceEmailDraftSurfacePropsV1(surface.props);
    if (!props) throw new Error("Expected V1 draft props.");
    const patch = createWorkspaceEmailDraftFieldPatch(
      surface,
      "subject",
      "A genuinely revised subject",
    );
    expect(patch).toMatchObject({
      type: "UPDATE_SURFACE",
      surfaceId: WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      props: {
        subject: "A genuinely revised subject",
        contentRevision: props.contentRevision + 1,
        editedFields: ["subject"],
      },
    });
    if (!patch) throw new Error("Expected a field update patch.");
    const edited = applyWorkspacePatches(session, [patch]);
    const editedSurface = edited.surfaces[0];
    expect(editedSurface?.id).toBe(surface.id);
    expect(applyWorkspaceEmailDraftGenerationBody(
      edited,
      surface.id,
      props.contentRevision,
      "Stale generated body",
      false,
    )).toBe(edited);
  });

  it("does not create pure edit patches for approval, legacy, or judge surfaces", () => {
    const session = createDraftSession();
    const surface = session.surfaces[0];
    if (!surface) throw new Error("Expected a V1 draft surface.");
    expect(createWorkspaceEmailDraftFieldPatch({
      ...surface,
      props: {
        ...surface.props,
        approval: {
          actionId: "open_mail_compose",
          previewRevision: "approval-preview:1",
        },
      },
    }, "body", "Blocked approval edit.")).toBeNull();
    expect(createWorkspaceEmailDraftFieldPatch({
      ...surface,
      props: { to: "Lina", subject: "Legacy", body: "Body", tone: "warm" },
    }, "body", "Blocked legacy edit.")).toBeNull();

    const briefSession = createFictionalDemoWorkspaceSession();
    if (!briefSession) throw new Error("Expected the judge workspace.");
    const transition = createProjectCatchUpJudgeFollowUpPatches(
      briefSession,
      PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
    );
    if (!transition.ok) throw new Error(`Expected judge transition: ${transition.reason}`);
    const judgeSession = applyWorkspacePatches(briefSession, transition.patches);
    const judgeReply = judgeSession.surfaces.find((candidate) => candidate.kind === "email_draft");
    if (!judgeReply) throw new Error("Expected the judge reply.");
    expect(createWorkspaceEmailDraftFieldPatch(
      judgeReply,
      "body",
      "Blocked judge edit.",
    )).toBeNull();
  });

  it("rejects no-op, malformed, non-primary, and approval-bound edits", () => {
    const current = useSurfaceStore.getState().workspaceSession;
    const surface = current.surfaces[0];
    if (!surface) throw new Error("Expected a draft surface.");
    const currentSubject = String(surface.props.subject);
    expect(useSurfaceStore.getState().updateWorkspaceEmailDraftField(
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      "subject",
      currentSubject,
    )).toBe(false);
    expect(useSurfaceStore.getState().updateWorkspaceEmailDraftField(
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      "to",
      "x".repeat(2_049),
    )).toBe(false);

    setDraftSession({
      ...current,
      primarySurfaceId: "surface:other",
    });
    expect(useSurfaceStore.getState().updateWorkspaceEmailDraftField(
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      "body",
      "Blocked because this is not focal.",
    )).toBe(false);

    setDraftSession({
      ...current,
      surfaces: [{
        ...surface,
        props: {
          ...surface.props,
          approval: {
            actionId: "open_mail_compose",
            previewRevision: "approval-preview:1",
          },
        },
      }],
    });
    expect(useSurfaceStore.getState().updateWorkspaceEmailDraftField(
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      "body",
      "Blocked during approval.",
    )).toBe(false);

    setDraftSession({
      ...current,
      surfaces: [{
        ...surface,
        props: { to: "Lina", subject: "Legacy", body: "Body", tone: "warm" },
      }],
    });
    expect(useSurfaceStore.getState().updateWorkspaceEmailDraftField(
      WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
      "body",
      "Blocked for unversioned props.",
    )).toBe(false);
  });
});
