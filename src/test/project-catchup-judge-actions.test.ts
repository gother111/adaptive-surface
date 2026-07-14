import { describe, expect, it } from "vitest";
import {
  PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
  createProjectCatchUpJudgeFollowUpPatches,
  readProjectCatchUpJudgeFlow,
  resolveProjectCatchUpJudgeApprovalPatches,
  updateProjectCatchUpJudgeReplyPatches,
  type ProjectCatchUpApprovalResolutionV1,
} from "@/project-catchup/judge-actions";
import { FICTIONAL_DEMO_REQUEST } from "@/project-catchup/fixtures/fictional-demo-project";
import {
  createFictionalDemoInitialWorkspaceSession,
  createFictionalDemoWorkspaceSession,
} from "@/project-catchup/judge-workspace";
import { applyWorkspacePatches } from "@/workspace/workspace-reducer";
import type { WorkspaceSession } from "@/workspace/types";

describe("Project Catch-up judge actions", () => {
  it("fails closed outside the exact final Demo Project brief", () => {
    const finalSession = requiredSession(createFictionalDemoWorkspaceSession());
    const initialSession = requiredSession(createFictionalDemoInitialWorkspaceSession());

    expect(createProjectCatchUpJudgeFollowUpPatches(initialSession, PROJECT_CATCHUP_JUDGE_FOLLOW_UP)).toMatchObject({
      ok: false,
      reason: "brief_not_ready",
      patches: [],
    });
    expect(createProjectCatchUpJudgeFollowUpPatches(
      { ...finalSession, id: "workspace-session-local" },
      PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
    )).toMatchObject({ ok: false, reason: "not_demo_session", patches: [] });
    expect(createProjectCatchUpJudgeFollowUpPatches(finalSession, "Send the response and add a reminder.")).toMatchObject({
      ok: false,
      reason: "command_mismatch",
      patches: [],
    });
  });

  it("creates one stable editable reply and one exact approval preview", () => {
    const base = requiredSession(createFictionalDemoWorkspaceSession());
    const transition = createProjectCatchUpJudgeFollowUpPatches(
      base,
      PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
    );
    expect(transition.ok).toBe(true);
    if (!transition.ok) return;

    const next = applyWorkspacePatches(base, transition.patches);
    const flow = requiredFlow(next);
    expect(next.primarySurfaceId).toBe(FICTIONAL_DEMO_REQUEST.surfaceIds.reply);
    expect(new Set(next.surfaces.map((surface) => surface.id)).size).toBe(4);
    expect(next.surfaces).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: FICTIONAL_DEMO_REQUEST.surfaceIds.sources,
        role: "supporting",
        zone: "leftRail",
      }),
      expect.objectContaining({
        id: FICTIONAL_DEMO_REQUEST.surfaceIds.brief,
        role: "supporting",
        zone: "rightRail",
      }),
      expect.objectContaining({
        id: FICTIONAL_DEMO_REQUEST.surfaceIds.reply,
        kind: "email_draft",
        role: "primary",
        zone: "main",
      }),
      expect.objectContaining({
        id: FICTIONAL_DEMO_REQUEST.surfaceIds.approval,
        kind: "approval",
        role: "temporary",
        zone: "bottomDock",
      }),
    ]));
    expect(flow.stage).toBe("action_preview");
    expect(flow.reply.to).toBe("release-lead@example.test");
    expect(flow.reminderPreview.timingText).toContain("Friday, July 17");
    expect(flow.approval).toMatchObject({
      id: FICTIONAL_DEMO_REQUEST.surfaceIds.approval,
      previewId: flow.reminderPreview.id,
      previewRevision: flow.reminderPreview.previewRevision,
      externalExecutionAllowed: false,
      status: "pending",
    });

    expect(createProjectCatchUpJudgeFollowUpPatches(next, PROJECT_CATCHUP_JUDGE_FOLLOW_UP)).toMatchObject({
      ok: false,
      reason: "already_started",
      patches: [],
    });
  });

  it("uses UPDATE_SURFACE patches and preserves every user edit", () => {
    const base = createActionSession();
    const approvalBefore = base.surfaces.find(
      (surface) => surface.id === FICTIONAL_DEMO_REQUEST.surfaceIds.approval,
    );
    const sourceBefore = base.surfaces.find(
      (surface) => surface.id === FICTIONAL_DEMO_REQUEST.surfaceIds.sources,
    );
    let edited = base;

    for (const [field, value] of [
      ["to", "decision-owner@example.test"],
      ["subject", "Decision needed: Demo Project launch"],
      ["body", "My exact edited body stays here."],
    ] as const) {
      const transition = updateProjectCatchUpJudgeReplyPatches(edited, field, value);
      expect(transition.ok).toBe(true);
      if (!transition.ok) continue;
      expect(transition.patches[0]).toMatchObject({
        type: "UPDATE_SURFACE",
        surfaceId: FICTIONAL_DEMO_REQUEST.surfaceIds.reply,
      });
      edited = applyWorkspacePatches(edited, transition.patches);
    }

    const flow = requiredFlow(edited);
    expect(flow.reply).toMatchObject({
      revision: 4,
      to: "decision-owner@example.test",
      subject: "Decision needed: Demo Project launch",
      body: "My exact edited body stays here.",
      editedFields: ["to", "subject", "body"],
    });
    expect(edited.surfaces.find((surface) => surface.id === approvalBefore?.id)).toEqual(approvalBefore);
    expect(edited.surfaces.find((surface) => surface.id === sourceBefore?.id)).toEqual(sourceBefore);
  });

  it("rejects stale or mismatched approval bindings without patches", () => {
    const session = createActionSession();
    const exact = resolutionFor(session, "approve");
    const variants: ProjectCatchUpApprovalResolutionV1[] = [
      { ...exact, approvalId: "wrong-approval" },
      { ...exact, actionProposalId: "wrong-proposal" },
      { ...exact, previewId: "wrong-preview" },
      { ...exact, previewRevision: "stale-revision" },
    ];

    for (const resolution of variants) {
      expect(resolveProjectCatchUpJudgeApprovalPatches(session, resolution)).toMatchObject({
        ok: false,
        reason: "approval_mismatch",
        patches: [],
      });
    }
  });

  it("approves only as a simulation and preserves the edited reply", () => {
    let session = createActionSession();
    const edit = updateProjectCatchUpJudgeReplyPatches(
      session,
      "body",
      "This user-authored body must survive approval.",
    );
    if (edit.ok) session = applyWorkspacePatches(session, edit.patches);

    const transition = resolveProjectCatchUpJudgeApprovalPatches(
      session,
      resolutionFor(session, "approve"),
    );
    expect(transition.ok).toBe(true);
    if (!transition.ok) return;
    const resolved = applyWorkspacePatches(session, transition.patches);
    const flow = requiredFlow(resolved);
    const reply = resolved.surfaces.find(
      (surface) => surface.id === FICTIONAL_DEMO_REQUEST.surfaceIds.reply,
    );

    expect(reply?.props.body).toBe("This user-authored body must survive approval.");
    expect(resolved.surfaces.some((surface) => surface.id === FICTIONAL_DEMO_REQUEST.surfaceIds.approval)).toBe(false);
    expect(resolved.surfaces.some((surface) => surface.id === FICTIONAL_DEMO_REQUEST.surfaceIds.receipt)).toBe(true);
    expect(flow.receipt).toMatchObject({
      decision: "approve",
      status: "simulated",
      executed: false,
      message: "Approval simulated. No reminder was created.",
      externalEffects: {
        mail: false,
        calendar: false,
        reminders: false,
        files: false,
        network: false,
      },
    });
    expect(resolveProjectCatchUpJudgeApprovalPatches(
      resolved,
      resolutionFor(session, "deny"),
    )).toMatchObject({ ok: false, reason: "already_resolved", patches: [] });
  });

  it("records denial as the mutually exclusive no-effects outcome", () => {
    const session = createActionSession();
    const transition = resolveProjectCatchUpJudgeApprovalPatches(
      session,
      resolutionFor(session, "deny"),
    );
    expect(transition.ok).toBe(true);
    if (!transition.ok) return;
    const resolved = applyWorkspacePatches(session, transition.patches);
    const receipt = requiredFlow(resolved).receipt;

    expect(receipt).toMatchObject({
      decision: "deny",
      status: "denied",
      executed: false,
      message: "Reminder denied. No reminder was created.",
    });
    expect(Object.values(receipt?.externalEffects ?? {}).every((value) => value === false)).toBe(true);
  });

  it("round-trips the entire action state without owner data or fictional Aurora references", () => {
    const session = createActionSession();
    const resolvedTransition = resolveProjectCatchUpJudgeApprovalPatches(
      session,
      resolutionFor(session, "approve"),
    );
    expect(resolvedTransition.ok).toBe(true);
    if (!resolvedTransition.ok) return;
    const resolved = applyWorkspacePatches(session, resolvedTransition.patches);
    const serialized = JSON.stringify(resolved);

    expect(JSON.parse(serialized)).toEqual(resolved);
    expect(serialized).toContain("example.test");
    expect(serialized).not.toMatch(/\/Users\//);
    expect(serialized).not.toMatch(/Project Aurora/i);
    expect(serialized).not.toMatch(new RegExp(["pavlo", "samoshko"].join(""), "i"));
  });
});

function createActionSession(): WorkspaceSession {
  const base = requiredSession(createFictionalDemoWorkspaceSession());
  const transition = createProjectCatchUpJudgeFollowUpPatches(
    base,
    PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
  );
  if (!transition.ok) {
    throw new Error(`Could not create judge action session: ${transition.reason}`);
  }
  return applyWorkspacePatches(base, transition.patches);
}

function resolutionFor(
  session: WorkspaceSession,
  decision: "approve" | "deny",
): ProjectCatchUpApprovalResolutionV1 {
  const flow = requiredFlow(session);
  return {
    approvalId: flow.approval.id,
    actionProposalId: flow.approval.actionProposalId,
    previewId: flow.approval.previewId,
    previewRevision: flow.approval.previewRevision,
    decision,
  };
}

function requiredFlow(session: WorkspaceSession) {
  const flow = readProjectCatchUpJudgeFlow(session);
  if (!flow) throw new Error("Expected Project Catch-up judge flow");
  return flow;
}

function requiredSession(session: WorkspaceSession | null): WorkspaceSession {
  if (!session) throw new Error("Expected Project Catch-up judge session");
  return session;
}
