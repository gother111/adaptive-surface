import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
  readProjectCatchUpJudgeFlow,
} from "@/project-catchup/judge-actions";
import { FICTIONAL_DEMO_REQUEST } from "@/project-catchup/fixtures/fictional-demo-project";
import { PROJECT_CATCHUP_DEMO_TIMING_MS } from "@/project-catchup/judge-workspace";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

describe("Project Catch-up judge store route", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSurfaceStore.getState().clearWorkspace();
  });

  afterEach(() => {
    useSurfaceStore.getState().clearWorkspace();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("starts the deterministic demo without provider or model state changes", () => {
    const before = useSurfaceStore.getState();
    const appleContext = before.appleContext;
    const controlPlane = before.controlPlane;

    expect(before.startProjectCatchUpDemo()).toBe(true);

    const after = useSurfaceStore.getState();
    expect(after.workspaceSession.primarySurfaceId).toBe(
      FICTIONAL_DEMO_REQUEST.surfaceIds.brief,
    );
    expect(after.workspaceSession.surfaces.map((surface) => surface.id)).toEqual([
      FICTIONAL_DEMO_REQUEST.surfaceIds.sources,
      FICTIONAL_DEMO_REQUEST.surfaceIds.brief,
    ]);
    expect(after.appleContext).toEqual(appleContext);
    expect(after.controlPlane).toEqual(controlPlane);
    expect(after.modelRouting.requestId).toBeNull();
    expect(after.lastCapabilityAction).toBe("in-memory-fixture:skeleton");
    expect(after.lastApprovalRequired).toBe(false);
  });

  it("progresses from immediate skeleton to a complete brief on deterministic timers", () => {
    expect(useSurfaceStore.getState().startProjectCatchUpDemo()).toBe(true);
    expect(useSurfaceStore.getState().workspaceSession.recentContext).toMatchObject({
      projectCatchUpDemoPhase: "skeleton",
    });

    vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.retrieving);
    expect(useSurfaceStore.getState().workspaceSession.recentContext).toMatchObject({
      projectCatchUpDemoPhase: "retrieving",
      projectCatchUpRetrievedEvidenceIds: expect.any(Array),
    });

    vi.advanceTimersByTime(
      PROJECT_CATCHUP_DEMO_TIMING_MS.synthesizing -
      PROJECT_CATCHUP_DEMO_TIMING_MS.retrieving,
    );
    expect(useSurfaceStore.getState().workspaceSession.recentContext).toMatchObject({
      projectCatchUpDemoPhase: "synthesizing",
    });

    vi.advanceTimersByTime(
      PROJECT_CATCHUP_DEMO_TIMING_MS.brief -
      PROJECT_CATCHUP_DEMO_TIMING_MS.synthesizing,
    );
    const final = useSurfaceStore.getState();
    expect(final.workspaceSession.recentContext).toMatchObject({
      projectCatchUpDemoPhase: "brief",
      projectCatchUpBrief: expect.any(Object),
    });
    expect(final.lastCapabilityAction).toBe("in-memory-fixture:brief");
  });

  it("rejects requests that do not exactly match the bounded fixture", () => {
    expect(
      useSurfaceStore.getState().startProjectCatchUpDemo("Catch me up on Demo Project last week."),
    ).toBe(false);
    expect(useSurfaceStore.getState().workspaceSession.surfaces).toEqual([]);
  });

  it("restarts without duplicating surfaces", () => {
    const store = useSurfaceStore.getState();
    expect(store.startProjectCatchUpDemo()).toBe(true);
    vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.retrieving);
    expect(useSurfaceStore.getState().workspaceSession.recentContext).toMatchObject({
      projectCatchUpDemoPhase: "retrieving",
    });

    expect(useSurfaceStore.getState().startProjectCatchUpDemo()).toBe(true);
    expect(useSurfaceStore.getState().workspaceSession.recentContext).toMatchObject({
      projectCatchUpDemoPhase: "skeleton",
    });

    vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.brief);
    const final = useSurfaceStore.getState().workspaceSession;
    expect(final.recentContext).toMatchObject({ projectCatchUpDemoPhase: "brief" });
    expect(new Set(final.surfaces.map((surface) => surface.id)).size).toBe(2);
  });

  it("cancels delayed frames when the workspace is cleared", () => {
    expect(useSurfaceStore.getState().startProjectCatchUpDemo()).toBe(true);
    useSurfaceStore.getState().clearWorkspace();

    vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.brief);
    expect(useSurfaceStore.getState().workspaceSession.surfaces).toEqual([]);
    expect(useSurfaceStore.getState().lastCapabilityAction).toBeNull();
  });

  it("does not let a pending demo frame overwrite a normal command route", () => {
    expect(useSurfaceStore.getState().startProjectCatchUpDemo()).toBe(true);
    useSurfaceStore.getState().receiveVoiceFinal("open settings");

    expect(useSurfaceStore.getState().activeSurfaceId).toBe("settings");
    vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.brief);
    expect(useSurfaceStore.getState().workspaceSession.surfaces).toEqual([]);
  });

  it("fails closed when the follow-up arrives before the final brief", () => {
    setJudgeMode();
    expect(useSurfaceStore.getState().startProjectCatchUpDemo()).toBe(true);

    expect(
      useSurfaceStore.getState().runProjectCatchUpJudgeCommand(
        PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
      ),
    ).toBe(false);
    expect(readProjectCatchUpJudgeFlow(useSurfaceStore.getState().workspaceSession)).toBeNull();
    expect(useSurfaceStore.getState().lastApprovalRequired).toBe(false);
  });

  it("creates an editable reply, preserves edits, and resolves exact approval without changing providers", () => {
    setJudgeMode();
    expect(useSurfaceStore.getState().startProjectCatchUpDemo()).toBe(true);
    vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.brief);
    const before = useSurfaceStore.getState();
    const appleContext = before.appleContext;
    const controlPlane = before.controlPlane;
    const modelRouting = before.modelRouting;

    expect(before.runProjectCatchUpJudgeCommand(PROJECT_CATCHUP_JUDGE_FOLLOW_UP)).toBe(true);
    expect(useSurfaceStore.getState().lastApprovalRequired).toBe(true);
    expect(useSurfaceStore.getState().lastCapabilityAction).toBe("in-memory-fixture:action-preview");
    expect(useSurfaceStore.getState().updateProjectCatchUpReply(
      "body",
      "User-edited reply body.",
    )).toBe(true);

    const actionState = useSurfaceStore.getState();
    const flow = readProjectCatchUpJudgeFlow(actionState.workspaceSession);
    expect(flow).not.toBeNull();
    if (!flow) return;
    const resolution = {
      approvalId: flow.approval.id,
      actionProposalId: flow.approval.actionProposalId,
      previewId: flow.approval.previewId,
      previewRevision: flow.approval.previewRevision,
      decision: "approve" as const,
    };

    expect(actionState.resolveProjectCatchUpReminderApproval({
      ...resolution,
      previewRevision: "stale-preview",
    })).toBe(false);
    expect(actionState.resolveProjectCatchUpReminderApproval(resolution)).toBe(true);
    expect(useSurfaceStore.getState().resolveProjectCatchUpReminderApproval({
      ...resolution,
      decision: "deny",
    })).toBe(false);

    const resolved = useSurfaceStore.getState();
    const resolvedFlow = readProjectCatchUpJudgeFlow(resolved.workspaceSession);
    const reply = resolved.workspaceSession.surfaces.find(
      (surface) => surface.id === FICTIONAL_DEMO_REQUEST.surfaceIds.reply,
    );
    expect(reply?.props.body).toBe("User-edited reply body.");
    expect(resolvedFlow?.receipt).toMatchObject({
      decision: "approve",
      executed: false,
      externalEffects: {
        mail: false,
        calendar: false,
        reminders: false,
        files: false,
        network: false,
      },
    });
    expect(resolved.lastApprovalRequired).toBe(false);
    expect(resolved.lastCapabilityAction).toBe("in-memory-fixture:approval-simulated");
    expect(resolved.appleContext).toEqual(appleContext);
    expect(resolved.controlPlane).toEqual(controlPlane);
    expect(resolved.modelRouting).toEqual(modelRouting);
  });

  it("records denial without creating any external effect", () => {
    setJudgeMode();
    expect(useSurfaceStore.getState().startProjectCatchUpDemo()).toBe(true);
    vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.brief);
    expect(useSurfaceStore.getState().runProjectCatchUpJudgeCommand(
      PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
    )).toBe(true);
    const flow = readProjectCatchUpJudgeFlow(useSurfaceStore.getState().workspaceSession);
    expect(flow).not.toBeNull();
    if (!flow) return;

    expect(useSurfaceStore.getState().resolveProjectCatchUpReminderApproval({
      approvalId: flow.approval.id,
      actionProposalId: flow.approval.actionProposalId,
      previewId: flow.approval.previewId,
      previewRevision: flow.approval.previewRevision,
      decision: "deny",
    })).toBe(true);
    expect(readProjectCatchUpJudgeFlow(useSurfaceStore.getState().workspaceSession)?.receipt).toMatchObject({
      decision: "deny",
      status: "denied",
      executed: false,
    });
    expect(useSurfaceStore.getState().lastCapabilityAction).toBe("in-memory-fixture:approval-denied");
  });

  it("does not expose judge actions outside the explicit judge query", () => {
    expect(useSurfaceStore.getState().startProjectCatchUpDemo()).toBe(true);
    vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.brief);
    expect(useSurfaceStore.getState().runProjectCatchUpJudgeCommand(
      PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
    )).toBe(false);
    expect(useSurfaceStore.getState().updateProjectCatchUpReply("body", "blocked")).toBe(false);
  });
});

function setJudgeMode() {
  vi.stubGlobal("window", {
    location: { search: "?judge=project-catchup" },
  });
}
