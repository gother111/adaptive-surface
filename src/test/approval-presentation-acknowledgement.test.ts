import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createApprovalPresentationAcknowledgement,
  isCurrentApprovalPresentationAcknowledgement,
  type ApprovalPresentationAcknowledgementV1,
} from "@/local-context/approval-presentation-acknowledgement";
import {
  bindPendingApprovalCommand,
  readExactVisibleApprovalBinding,
} from "@/local-context/approval-binding";
import { runFoundationCommand } from "@/local-context/work-command-runner";
import type { FoundationCommand, PendingApproval } from "@/local-context/work-command-types";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

const contextMocks = vi.hoisted(() => ({
  createReminder: vi.fn(async () => ({ ok: true, message: "Reminder created." })),
}));

vi.mock("@/lib/context-api", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/context-api")>();
  return {
    ...original,
    createReminder: contextMocks.createReminder,
  };
});

const WORKSPACE_GENERATION = 17;

function pendingReminderFixture(): {
  pending: PendingApproval;
  session: WorkspaceSession;
} {
  const pending: PendingApproval = {
    kind: "create_reminder",
    referentId: "foundation-approval",
    previewRevision: "approval-preview:create_reminder:presentation-gate",
    request: { title: "Review launch", dueAt: "tomorrow at 10:00 AM" },
    utterance: "create a reminder to review launch tomorrow",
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
      command: pending.utterance,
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

function approveCommand(pending: PendingApproval): FoundationCommand {
  return bindPendingApprovalCommand({
    kind: "approve_pending_action",
    utterance: "approve",
    surfaceKind: "approval",
    adapter: "approval",
    requiresApproval: false,
    payload: {},
  }, pending);
}

function exactAcknowledgement(
  pending: PendingApproval,
  session: WorkspaceSession,
  workspaceGeneration = WORKSPACE_GENERATION,
) {
  const visible = readExactVisibleApprovalBinding(session);
  if (!visible) throw new Error("Expected one exact visible approval binding.");
  const acknowledgement = createApprovalPresentationAcknowledgement(
    visible,
    pending,
    session,
    workspaceGeneration,
  );
  if (!acknowledgement) throw new Error("Expected acknowledgement creation to succeed.");
  return acknowledgement;
}

function executionPolicy(
  acknowledgement: ApprovalPresentationAcknowledgementV1 | null,
  workspaceGeneration = WORKSPACE_GENERATION,
) {
  return {
    appleAppBridgeEnabled: true,
    approvalPresentation: { workspaceGeneration, acknowledgement },
  };
}

function setStoreFixture() {
  const { pending, session } = pendingReminderFixture();
  useSurfaceStore.setState({
    workspaceSession: session,
    workspacePatches: [],
    workspaceGeneration: WORKSPACE_GENERATION,
    foundationCommandMemory: { pendingApproval: pending },
    foundationCommandRequestId: null,
    approvalPresentationAcknowledgement: null,
    activeObjectiveId: null,
    objectives: [],
    objectiveHistory: [],
    contextCapsules: [],
    contextCapsuleSnapshots: {},
    lastResumedContextCapsuleId: null,
    lastApprovalRequired: true,
  });
  return { pending, session };
}

describe("approval presentation acknowledgement", () => {
  beforeEach(() => {
    contextMocks.createReminder.mockReset();
    contextMocks.createReminder.mockResolvedValue({ ok: true, message: "Reminder created." });
    useSurfaceStore.setState({ approvalPresentationAcknowledgement: null });
  });

  it("blocks a runner call with an exact visible preview but no presentation acknowledgement", async () => {
    const { pending, session } = pendingReminderFixture();
    const result = await runFoundationCommand(
      approveCommand(pending),
      session,
      { pendingApproval: pending },
      executionPolicy(null),
    );
    const next = applyWorkspacePatches(session, result.patches);

    expect(contextMocks.createReminder).not.toHaveBeenCalled();
    expect(result.memory.pendingApproval).toEqual(pending);
    expect(next.surfaces.find((surface) => surface.id === "foundation-command_error")?.props)
      .toMatchObject({
        title: "Approval review not acknowledged",
        detail: {
          actionExecuted: false,
          presentationAcknowledged: false,
          pendingApprovalRetained: true,
        },
      });
  });

  it("allows only the exact acknowledged action, referent, dock control, revision, session, and generation", async () => {
    const { pending, session } = pendingReminderFixture();
    const acknowledgement = exactAcknowledgement(pending, session);

    expect(isCurrentApprovalPresentationAcknowledgement(
      executionPolicy(acknowledgement).approvalPresentation,
      pending,
      session,
    )).toBe(true);

    const result = await runFoundationCommand(
      approveCommand(pending),
      session,
      { pendingApproval: pending },
      executionPolicy(acknowledgement),
    );

    expect(contextMocks.createReminder).toHaveBeenCalledTimes(1);
    expect(contextMocks.createReminder).toHaveBeenCalledWith(pending.request);
    expect(result.memory.pendingApproval).toBeUndefined();
  });

  it.each([
    ["wrong generation", (ack: ApprovalPresentationAcknowledgementV1) => ({
      contextGeneration: ack.workspaceGeneration + 1,
      acknowledgement: ack,
    })],
    ["wrong acknowledgement generation", (ack: ApprovalPresentationAcknowledgementV1) => ({
      contextGeneration: ack.workspaceGeneration,
      acknowledgement: { ...ack, workspaceGeneration: ack.workspaceGeneration + 1 },
    })],
    ["wrong session", (ack: ApprovalPresentationAcknowledgementV1) => ({
      contextGeneration: ack.workspaceGeneration,
      acknowledgement: { ...ack, workspaceSessionId: "workspace-session:other" },
    })],
    ["wrong action", (ack: ApprovalPresentationAcknowledgementV1) => ({
      contextGeneration: ack.workspaceGeneration,
      acknowledgement: { ...ack, actionId: "create_note" as const },
    })],
    ["wrong referent", (ack: ApprovalPresentationAcknowledgementV1) => ({
      contextGeneration: ack.workspaceGeneration,
      acknowledgement: { ...ack, referentId: "foundation-approval:other" },
    })],
    ["wrong dock control", (ack: ApprovalPresentationAcknowledgementV1) => ({
      contextGeneration: ack.workspaceGeneration,
      acknowledgement: { ...ack, controlSurfaceId: "foundation-approval:other" },
    })],
    ["wrong revision", (ack: ApprovalPresentationAcknowledgementV1) => ({
      contextGeneration: ack.workspaceGeneration,
      acknowledgement: { ...ack, previewRevision: "approval-preview:create_reminder:other" },
    })],
  ])("blocks %s without calling the adapter", async (_label, mutate) => {
    const { pending, session } = pendingReminderFixture();
    const candidate = mutate(exactAcknowledgement(pending, session));

    const result = await runFoundationCommand(
      approveCommand(pending),
      session,
      { pendingApproval: pending },
      executionPolicy(candidate.acknowledgement, candidate.contextGeneration),
    );

    expect(contextMocks.createReminder).not.toHaveBeenCalled();
    expect(result.memory.pendingApproval).toEqual(pending);
  });

  it("makes store-level direct approval fail closed until the exact dock mount is acknowledged", async () => {
    const { pending } = setStoreFixture();

    await useSurfaceStore.getState().executeFoundationCommand("approve");

    expect(contextMocks.createReminder).not.toHaveBeenCalled();
    expect(useSurfaceStore.getState().foundationCommandMemory.pendingApproval).toEqual(pending);

    setStoreFixture();
    const visible = readExactVisibleApprovalBinding(useSurfaceStore.getState().workspaceSession);
    if (!visible) throw new Error("Expected an exact Action Dock binding.");
    expect(useSurfaceStore.getState().acknowledgeApprovalPresentation(visible)).toBe(true);
    await useSurfaceStore.getState().executeFoundationCommand("approve");

    expect(contextMocks.createReminder).toHaveBeenCalledTimes(1);
    expect(useSurfaceStore.getState().foundationCommandMemory.pendingApproval).toBeUndefined();
    expect(useSurfaceStore.getState().approvalPresentationAcknowledgement).toBeNull();
  });

  it("synchronously invalidates acknowledgement after content, pending, surface, session, or generation changes", () => {
    const scenarios: Array<(pending: PendingApproval, session: WorkspaceSession) => void> = [
      (pending, session) => useSurfaceStore.setState({
        workspaceSession: {
          ...session,
          surfaces: session.surfaces.map((surface) => ({
            ...surface,
            props: {
              ...surface.props,
              approval: {
                ...(surface.props.approval as Record<string, unknown>),
                preview: { ...pending.request, title: "Changed after review" },
              },
            },
          })),
        },
      }),
      (pending) => useSurfaceStore.setState({
        foundationCommandMemory: {
          pendingApproval: {
            ...pending,
            previewRevision: "approval-preview:create_reminder:replacement",
          },
        },
      }),
      (_pending, session) => useSurfaceStore.setState({
        workspaceSession: { ...session, surfaces: [] },
      }),
      (_pending, session) => useSurfaceStore.setState({
        workspaceSession: { ...session, id: "workspace-session:replacement" },
      }),
      () => useSurfaceStore.setState({ workspaceGeneration: WORKSPACE_GENERATION + 1 }),
    ];

    for (const mutate of scenarios) {
      const { pending, session } = setStoreFixture();
      const visible = readExactVisibleApprovalBinding(session);
      if (!visible) throw new Error("Expected an exact Action Dock binding.");
      expect(useSurfaceStore.getState().acknowledgeApprovalPresentation(visible)).toBe(true);
      mutate(pending, session);
      expect(useSurfaceStore.getState().approvalPresentationAcknowledgement).toBeNull();
    }
  });

  it("invalidates acknowledgement on cancellation, clear, switch, and resume generation boundaries", async () => {
    setStoreFixture();
    let visible = readExactVisibleApprovalBinding(useSurfaceStore.getState().workspaceSession);
    if (!visible) throw new Error("Expected an exact Action Dock binding.");
    useSurfaceStore.getState().acknowledgeApprovalPresentation(visible);
    await useSurfaceStore.getState().executeFoundationCommand("cancel");
    expect(useSurfaceStore.getState().approvalPresentationAcknowledgement).toBeNull();

    setStoreFixture();
    visible = readExactVisibleApprovalBinding(useSurfaceStore.getState().workspaceSession);
    if (!visible) throw new Error("Expected an exact Action Dock binding.");
    useSurfaceStore.getState().acknowledgeApprovalPresentation(visible);
    useSurfaceStore.getState().clearWorkspace();
    expect(useSurfaceStore.getState().approvalPresentationAcknowledgement).toBeNull();

    const { session } = setStoreFixture();
    visible = readExactVisibleApprovalBinding(session);
    if (!visible) throw new Error("Expected an exact Action Dock binding.");
    useSurfaceStore.getState().acknowledgeApprovalPresentation(visible);
    useSurfaceStore.setState({ workspaceGeneration: WORKSPACE_GENERATION + 1 });
    expect(useSurfaceStore.getState().approvalPresentationAcknowledgement).toBeNull();

    setStoreFixture();
    visible = readExactVisibleApprovalBinding(useSurfaceStore.getState().workspaceSession);
    if (!visible) throw new Error("Expected an exact Action Dock binding.");
    useSurfaceStore.getState().acknowledgeApprovalPresentation(visible);
    useSurfaceStore.setState({
      workspaceGeneration: WORKSPACE_GENERATION + 1,
      workspaceSession: { ...session },
      lastResumedContextCapsuleId: "context-capsule:test",
    });
    expect(useSurfaceStore.getState().approvalPresentationAcknowledgement).toBeNull();
  });
});
