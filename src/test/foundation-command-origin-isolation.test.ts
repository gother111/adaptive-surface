import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationCommandMemory } from "@/local-context/work-command-types";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { WorkspacePatch } from "@/workspace/types";

const foundationMocks = vi.hoisted(() => ({
  runFoundationCommand: vi.fn(),
  isAppleAppReadCommand: vi.fn(() => false),
}));

vi.mock("@/local-context/work-command-runner", () => ({
  runFoundationCommand: foundationMocks.runFoundationCommand,
  isAppleAppReadCommand: foundationMocks.isAppleAppReadCommand,
}));

interface FoundationResult {
  memory: FoundationCommandMemory;
  patches: WorkspacePatch[];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function result(marker: string): FoundationResult {
  return {
    memory: { latestNoteId: marker },
    patches: [{
      type: "UPSERT_SURFACE",
      surface: {
        id: "foundation-notes_list",
        kind: "notes_list",
        role: "supporting",
        zone: "leftRail",
        status: "active",
        createdAt: 1,
        updatedAt: 2,
        props: { title: "Recent notes", status: "available", summary: marker },
      },
    }],
  };
}

function objective(id: string, status: ObjectiveFrame["status"] = "active"): ObjectiveFrame {
  return {
    id,
    kind: "draft_email",
    status,
    title: id,
    userGoal: id,
    activeObjectIds: [],
    requiredContext: [],
    plannedActions: [],
    completedActions: [],
    utterances: [],
    slots: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

function resetStore() {
  useSurfaceStore.setState({
    workspaceSession: createInitialWorkspaceSession(),
    workspacePatches: [],
    workspaceGeneration: 0,
    activeObjectiveId: null,
    objectives: [],
    objectiveHistory: [],
    foundationCommandMemory: {},
    foundationCommandRequestId: null,
    contextCapsules: [],
    contextCapsuleSnapshots: {},
    lastResumedContextCapsuleId: null,
    lastApprovalRequired: false,
  });
}

describe("foundation command async origin isolation", () => {
  beforeEach(() => {
    foundationMocks.runFoundationCommand.mockReset();
    foundationMocks.isAppleAppReadCommand.mockReset();
    foundationMocks.isAppleAppReadCommand.mockReturnValue(false);
    resetStore();
  });

  it("drops a late result after the workspace is cleared", async () => {
    const request = deferred<FoundationResult>();
    foundationMocks.runFoundationCommand.mockReturnValueOnce(request.promise);

    const pending = useSurfaceStore.getState().executeFoundationCommand("show recent notes");
    useSurfaceStore.getState().clearWorkspace();
    request.resolve(result("stale-after-clear"));
    await pending;

    const state = useSurfaceStore.getState();
    expect(state.foundationCommandMemory.latestNoteId).toBeUndefined();
    expect(state.workspaceSession.surfaces).toEqual([]);
    expect(state.foundationCommandRequestId).toBeNull();
  });

  it("drops a late result after switching objectives", async () => {
    const first = objective("objective:first");
    const second = objective("objective:second", "paused");
    useSurfaceStore.setState({
      objectives: [first, second],
      activeObjectiveId: first.id,
      objectiveHistory: [first.id, second.id],
    });
    const request = deferred<FoundationResult>();
    foundationMocks.runFoundationCommand.mockReturnValueOnce(request.promise);

    const pending = useSurfaceStore.getState().executeFoundationCommand("show recent notes");
    useSurfaceStore.getState().switchToObjective(second.id);
    request.resolve(result("stale-after-switch"));
    await pending;

    const state = useSurfaceStore.getState();
    expect(state.activeObjectiveId).toBe(second.id);
    expect(state.foundationCommandMemory.latestNoteId).toBeUndefined();
    expect(state.workspaceSession.surfaces[0]?.props.summary).not.toBe("stale-after-switch");
  });

  it("drops a late result after clearing and resuming the captured workspace", async () => {
    const request = deferred<FoundationResult>();
    foundationMocks.runFoundationCommand.mockReturnValueOnce(request.promise);

    const pending = useSurfaceStore.getState().executeFoundationCommand("show recent notes");
    useSurfaceStore.getState().clearWorkspace();
    const capsuleId = useSurfaceStore.getState().contextCapsules[0]?.id;
    if (!capsuleId) throw new Error("Expected the loading workspace to be captured.");
    expect(useSurfaceStore.getState().resumeContextCapsule(capsuleId)).toBe(true);
    request.resolve(result("stale-after-resume"));
    await pending;

    const state = useSurfaceStore.getState();
    expect(state.lastResumedContextCapsuleId).toBe(capsuleId);
    expect(state.foundationCommandMemory.latestNoteId).toBeUndefined();
    expect(state.workspaceSession.surfaces[0]?.props.summary).not.toBe("stale-after-resume");
  });

  it("lets only the latest request update the same workspace origin", async () => {
    const older = deferred<FoundationResult>();
    const newer = deferred<FoundationResult>();
    foundationMocks.runFoundationCommand
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);

    const olderPending = useSurfaceStore.getState().executeFoundationCommand("show recent notes");
    const newerPending = useSurfaceStore.getState().executeFoundationCommand("show recent notes");
    newer.resolve(result("fresh-latest-request"));
    await newerPending;
    older.resolve(result("stale-older-request"));
    await olderPending;

    const state = useSurfaceStore.getState();
    expect(state.foundationCommandMemory.latestNoteId).toBe("fresh-latest-request");
    expect(state.workspaceSession.surfaces[0]?.props.summary).toBe("fresh-latest-request");
    expect(state.foundationCommandRequestId).toBeNull();
  });
});
