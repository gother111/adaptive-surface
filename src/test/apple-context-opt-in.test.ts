import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockControlPlaneCompletionEvents,
  createMockControlPlaneResponse,
} from "@/control-plane/runtime-event-reducer";
import { loadApplePreviewForSettings } from "@/surfaces/settings/SettingsSurface";
import type { AppleContextBundle, AppleMailMessage } from "@/types/context";
import type { RuntimeEventEnvelope } from "@/types/control-plane";

const contextMocks = vi.hoisted(() => ({
  loadAppleContextBundle: vi.fn<() => Promise<AppleContextBundle>>(async () => ({
    calendarEvents: [],
    mailMessages: [],
    notes: [],
    reminders: [],
    warnings: [],
    loadedAt: Date.now(),
  })),
  loadMailMessages: vi.fn<() => Promise<AppleMailMessage[]>>(async () => [
    {
      id: "mail-1",
      mailbox: "Inbox",
      subject: "Friday",
      sender: "Jacob",
      isRead: false,
    },
  ]),
}));

vi.mock("@/lib/context-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/context-api")>()),
  loadAppleContextBundle: contextMocks.loadAppleContextBundle,
  loadMailMessages: contextMocks.loadMailMessages,
}));

import { useSurfaceStore } from "@/stores/useSurfaceStore";

const APPLE_MAIL_CONTROL_PLANE_PROVENANCE = {
  owner: "control_plane",
  kind: "inbox_triage",
  source: "apple_mail",
  sourceCapabilityId: "artifact.create",
} as const;

function appleMailControlPlaneEvents(now: number) {
  const response = createMockControlPlaneResponse("Catch me up on inbox triage.", now);
  const planEvent = response.events[1];
  if (planEvent.payload.type !== "plan_created") {
    throw new Error("Expected a plan_created fixture event.");
  }
  const plan: RuntimeEventEnvelope = {
    ...planEvent,
    payload: {
      ...planEvent.payload,
      data: {
        ...planEvent.payload.data,
        graph: {
          ...planEvent.payload.data.graph,
          workUnits: [{
            workUnitId: `mail-search-${now}`,
            kind: "mail_search",
            capabilityId: "mail.search",
            title: "Load inbox metadata",
            dependencies: [],
            joinPolicy: "all_succeeded",
            executionPolicy: {
              timeoutMs: 15_000,
              approvalRequirement: "none",
              sideEffectClass: "none",
              retryPolicy: { maxAttempts: 1, retryIdempotentOnly: true },
              supportsCancellation: true,
            },
            input: { utterance: "Catch me up on inbox triage." },
            state: "planned",
          }],
        },
      },
    },
  };
  const completion = createMockControlPlaneCompletionEvents(response, "Catch me up on inbox triage.");
  const artifactEvent = completion[0];
  if (artifactEvent.payload.type !== "artifact_added") {
    throw new Error("Expected an artifact_added fixture event.");
  }
  const artifact: RuntimeEventEnvelope = {
    ...artifactEvent,
    payload: {
      ...artifactEvent.payload,
      data: {
        artifact: {
          ...artifactEvent.payload.data.artifact,
          sourceReferences: [`mail-${now}`],
          metadata: {
            ...artifactEvent.payload.data.artifact.metadata,
            source: "Apple Mail metadata",
            mode: "catch_up",
          },
        },
      },
    },
  };
  return {
    sessionId: response.sessionId,
    events: [response.events[0], plan, artifact, completion[1]],
  };
}

describe("Apple context opt-in", () => {
  beforeEach(() => {
    contextMocks.loadAppleContextBundle.mockReset();
    contextMocks.loadAppleContextBundle.mockResolvedValue({
      calendarEvents: [],
      mailMessages: [],
      notes: [],
      reminders: [],
      warnings: [],
      loadedAt: Date.now(),
    });
    contextMocks.loadMailMessages.mockReset();
    contextMocks.loadMailMessages.mockResolvedValue([
      {
        id: "mail-1",
        mailbox: "Inbox",
        subject: "Friday",
        sender: "Jacob",
        isRead: false,
      },
    ]);
    useSurfaceStore.getState().clearWorkspace();
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });
  });

  it("does not read Apple app context for an email draft while the bridge is off", () => {
    useSurfaceStore.getState().receiveVoiceFinal("Draft an email to Jacob saying Friday works.");

    expect(contextMocks.loadAppleContextBundle).not.toHaveBeenCalled();
    expect(useSurfaceStore.getState().workspaceSession.primarySurfaceId).toBe("workspace-email-draft");
  });

  it("enforces the opt-in inside the direct refresh capability boundary", async () => {
    await useSurfaceStore.getState().refreshAppleContext();

    expect(contextMocks.loadAppleContextBundle).not.toHaveBeenCalled();
  });

  it("blocks a direct Foundation Mail read and renders an opt-in result while off", async () => {
    await useSurfaceStore.getState().executeFoundationCommand("show recent emails");

    expect(contextMocks.loadMailMessages).not.toHaveBeenCalled();
    expect(useSurfaceStore.getState().workspaceSession.surfaces[0]?.props).toMatchObject({
      title: "Apple app access is off",
      status: "needs-configuration",
      detail: {
        privacyGate: "apple_app_bridge_opt_in",
        readAttempted: false,
        adapterCalled: false,
      },
    });
  });

  it("runs the same Foundation Mail read after explicit opt-in", async () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });

    await useSurfaceStore.getState().executeFoundationCommand("show recent emails");

    expect(contextMocks.loadMailMessages).toHaveBeenCalledTimes(1);
    expect(useSurfaceStore.getState().workspaceSession.surfaces[0]?.props).toMatchObject({
      title: "Recent emails",
      status: "available",
    });
  });

  it("does not read Apple context for a new local draft even after the bridge is enabled", () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    useSurfaceStore.getState().receiveVoiceFinal("Draft an email to Jacob saying Friday works.");

    expect(contextMocks.loadAppleContextBundle).not.toHaveBeenCalled();
  });

  it("reads Apple context only when the user explicitly adds it to the draft", async () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    useSurfaceStore.getState().receiveVoiceFinal("Draft an email to Jacob saying Friday works.");
    useSurfaceStore.getState().receiveVoiceFinal("Check my calendar and mention my availability.");

    await vi.waitFor(() => expect(contextMocks.loadAppleContextBundle).toHaveBeenCalledTimes(1));
  });

  it("clears cached Apple context when the bridge is disabled", () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    const objective = useSurfaceStore.getState().createObjectiveFromVoice("Find notes about Synthetic");
    const requestToken = useSurfaceStore.getState().beginAppleContextRequest();
    expect(requestToken).not.toBeNull();
    useSurfaceStore.getState().setAppleContextBundle({
      calendarEvents: [],
      mailMessages: [],
      notes: [{ id: "synthetic", title: "Synthetic", folder: "Test", modifiedAt: "2026-07-10", preview: "Synthetic" }],
      reminders: [],
      warnings: [],
      loadedAt: Date.now(),
    }, requestToken!);
    const appleObjectId = Object.values(useSurfaceStore.getState().workObjects)
      .find((object) => object.source === "apple_notes")?.id;
    expect(appleObjectId).toBeTruthy();
    useSurfaceStore.getState().attachObjectsToObjective([appleObjectId!], objective.id);

    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });

    expect(useSurfaceStore.getState().appleContext.notes).toEqual([]);
    expect(useSurfaceStore.getState().appleContext.lastSyncedAt).toBeNull();
    expect(Object.values(useSurfaceStore.getState().workObjects).some((object) => object.source.startsWith("apple_"))).toBe(false);
    expect(useSurfaceStore.getState().objectives.find((item) => item.id === objective.id)?.activeObjectIds).not.toContain(appleObjectId);
    expect(useSurfaceStore.getState().relevantContextObjectIds).not.toContain(appleObjectId);
  });

  it("invalidates an in-flight Apple bundle refresh across an off-on toggle", async () => {
    let resolveBundle!: (bundle: Awaited<ReturnType<typeof contextMocks.loadAppleContextBundle>>) => void;
    contextMocks.loadAppleContextBundle.mockReturnValue(new Promise((resolve) => { resolveBundle = resolve; }));
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });

    const refresh = useSurfaceStore.getState().refreshAppleContext();
    await vi.waitFor(() => expect(contextMocks.loadAppleContextBundle).toHaveBeenCalledTimes(1));
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    resolveBundle({
      calendarEvents: [],
      mailMessages: [],
      notes: [{ id: "stale", title: "Stale private note", folder: "Test", preview: "must not reappear" }],
      reminders: [],
      warnings: [],
      loadedAt: Date.now(),
    });
    await refresh;

    expect(useSurfaceStore.getState().appleContext.notes).toEqual([]);
    expect(Object.values(useSurfaceStore.getState().workObjects).some((object) => object.source === "apple_notes")).toBe(false);
  });

  it("invalidates the Settings preview token and its bundle commit across an off-on toggle", async () => {
    let resolveBundle!: (bundle: AppleContextBundle) => void;
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    const requestToken = useSurfaceStore.getState().beginAppleContextRequest();
    expect(requestToken).not.toBeNull();

    const preview = loadApplePreviewForSettings(requestToken!, {
      load: () => new Promise((resolve) => { resolveBundle = resolve; }),
      isCurrent: (token) => useSurfaceStore.getState().isAppleContextRequestCurrent(token),
      commit: (bundle, token) => useSurfaceStore.getState().setAppleContextBundle(bundle, token),
    });
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    resolveBundle({
      calendarEvents: [],
      mailMessages: [],
      notes: [{ id: "stale-settings", title: "Stale preview", folder: "Private", preview: "must stay hidden" }],
      reminders: [],
      warnings: [],
      loadedAt: Date.now(),
    });

    await expect(preview).resolves.toBeNull();
    expect(useSurfaceStore.getState().appleContext.notes).toEqual([]);
    expect(Object.values(useSurfaceStore.getState().workObjects).some((object) => object.source === "apple_notes")).toBe(false);
  });

  it("discards an in-flight Foundation Apple read and clears its retained surface, context, and memory", async () => {
    let resolveMail!: (messages: Awaited<ReturnType<typeof contextMocks.loadMailMessages>>) => void;
    contextMocks.loadMailMessages.mockReturnValue(new Promise((resolve) => { resolveMail = resolve; }));
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });

    const command = useSurfaceStore.getState().executeFoundationCommand("show recent emails");
    await vi.waitFor(() => expect(contextMocks.loadMailMessages).toHaveBeenCalledTimes(1));
    expect(useSurfaceStore.getState().workspaceSession.surfaces.some((surface) => surface.props.adapter === "load_mail_messages")).toBe(true);
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    resolveMail([{ id: "stale-mail", mailbox: "Inbox", subject: "Private", sender: "Synthetic", isRead: false }]);
    await command;

    const state = useSurfaceStore.getState();
    expect(state.foundationCommandMemory.latestEmailId).toBeUndefined();
    expect(state.workspaceSession.surfaces.some((surface) => surface.props.adapter === "load_mail_messages")).toBe(false);
    expect(Object.values(state.workspaceSession.recentContext).some((value) =>
      typeof value === "object" && value !== null && (value as { adapter?: string }).adapter === "load_mail_messages"
    )).toBe(false);
    expect(state.workspacePatches.some((patch) =>
      patch.type === "UPSERT_SURFACE" && patch.surface.props.adapter === "load_mail_messages"
    )).toBe(false);
  });

  it("removes completed Apple-derived Foundation content and cached analysis identifiers on disable", async () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    await useSurfaceStore.getState().executeFoundationCommand("show recent emails");
    expect(useSurfaceStore.getState().foundationCommandMemory.latestEmailId).toBe("mail-1");
    expect(useSurfaceStore.getState().workspaceSession.surfaces.some((surface) => surface.props.adapter === "load_mail_messages")).toBe(true);

    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });

    const state = useSurfaceStore.getState();
    expect(state.foundationCommandMemory.latestEmailId).toBeUndefined();
    expect(state.foundationCommandMemory.latestEmailAnalysis).toBeUndefined();
    expect(state.foundationCommandMemory.latestNoteId).toBeUndefined();
    expect(state.workspaceSession.surfaces.some((surface) => surface.props.adapter === "load_mail_messages")).toBe(false);
    expect(Object.values(state.workspaceSession.recentContext)).toEqual([]);
  });

  it("removes typed Apple Mail control-plane state without deleting unrelated control-plane surfaces", () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    const runtime = appleMailControlPlaneEvents(40_001);
    useSurfaceStore.getState().receiveControlPlaneRuntimeEvents(runtime.events);
    const userObjective = useSurfaceStore.getState().createObjectiveFromVoice("Draft an email to Jacob");
    const derivedObjective = useSurfaceStore.getState().createObjectiveFromVoice("Synthetic derived inbox objective");
    const appleArtifactObjectId = "work-control-plane-mail-artifact";
    const now = Date.now();

    useSurfaceStore.setState((state) => ({
      workObjects: {
        ...state.workObjects,
        [appleArtifactObjectId]: {
          id: appleArtifactObjectId,
          kind: "artifact",
          source: "surface",
          title: "Inbox triage artifact",
          confidence: 1,
          createdAt: now,
          updatedAt: now,
          metadata: { provenance: APPLE_MAIL_CONTROL_PLANE_PROVENANCE },
        },
      },
      objectives: state.objectives.map((objective) => objective.id === derivedObjective.id
        ? {
            ...objective,
            activeObjectIds: [appleArtifactObjectId],
            primarySurfaceId: "control-plane-inbox-triage",
            slots: { ...objective.slots, provenance: APPLE_MAIL_CONTROL_PLANE_PROVENANCE },
          }
        : objective),
      workspaceSession: {
        ...state.workspaceSession,
        surfaces: [
          ...state.workspaceSession.surfaces,
          {
            id: "generic-control-plane-surface",
            kind: "document",
            role: "supporting",
            zone: "rightRail",
            status: "active",
            createdAt: now,
            updatedAt: now,
            props: { adapter: "control-plane", title: "Unrelated control-plane result" },
          },
        ],
        recentContext: {
          ...state.workspaceSession.recentContext,
          privateMailArtifact: { nested: { provenance: APPLE_MAIL_CONTROL_PLANE_PROVENANCE } },
          unrelated: { adapter: "control-plane", value: "keep" },
        },
      },
      workspacePatches: [
        {
          type: "STORE_CONTEXT_RESULT",
          key: "privateMailArtifact",
          value: { nested: { provenance: APPLE_MAIL_CONTROL_PLANE_PROVENANCE } },
        },
        ...state.workspacePatches,
      ],
      activeObjectiveId: derivedObjective.id,
      objectiveHistory: [derivedObjective.id, userObjective.id],
      relevantContextObjectIds: [appleArtifactObjectId],
      lastCapabilityAction: "control-plane",
    }));

    expect(useSurfaceStore.getState().workspaceSession.surfaces.find(
      (surface) => surface.id === "control-plane-inbox-triage",
    )?.props.provenance).toEqual(APPLE_MAIL_CONTROL_PLANE_PROVENANCE);

    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });

    const state = useSurfaceStore.getState();
    expect(state.workspaceSession.surfaces.some((surface) => surface.id === "control-plane-inbox-triage")).toBe(false);
    expect(state.workspaceSession.surfaces.some((surface) => surface.id === "generic-control-plane-surface")).toBe(true);
    expect(state.workspaceSession.recentContext).toEqual({
      unrelated: { adapter: "control-plane", value: "keep" },
    });
    expect(state.workspacePatches.some((patch) => (
      patch.type === "STORE_CONTEXT_RESULT" && patch.key === "privateMailArtifact"
    ))).toBe(false);
    expect(state.workObjects[appleArtifactObjectId]).toBeUndefined();
    expect(state.objectives.some((objective) => objective.id === derivedObjective.id)).toBe(false);
    expect(state.objectives.some((objective) => objective.id === userObjective.id)).toBe(true);
    expect(state.activeObjectiveId).toBeNull();
    expect(state.objectiveHistory).toEqual([userObjective.id]);
    expect(state.relevantContextObjectIds).not.toContain(appleArtifactObjectId);
    expect(state.controlPlane).toMatchObject({ phase: "idle", sessionId: null, objectiveId: null });
    expect(state.revokedAppleControlPlaneSessionIds).toContain(runtime.sessionId);
    expect(state.lastCapabilityAction).toBeNull();
  });

  it("suppresses replayed Apple Mail runtime events while off and after re-enabling", () => {
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    const runtime = appleMailControlPlaneEvents(40_002);
    useSurfaceStore.getState().receiveControlPlaneRuntimeEvents(runtime.events);
    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: false });

    useSurfaceStore.getState().receiveControlPlaneRuntimeEvents(runtime.events);
    expect(useSurfaceStore.getState().workspaceSession.surfaces.some(
      (surface) => surface.id === "control-plane-inbox-triage",
    )).toBe(false);
    expect(useSurfaceStore.getState().controlPlane.phase).toBe("idle");

    useSurfaceStore.getState().updateSettings({ appleScriptEnabled: true });
    useSurfaceStore.getState().receiveControlPlaneRuntimeEvents(runtime.events);
    expect(useSurfaceStore.getState().workspaceSession.surfaces.some(
      (surface) => surface.id === "control-plane-inbox-triage",
    )).toBe(false);
    expect(useSurfaceStore.getState().controlPlane.phase).toBe("idle");
  });
});
