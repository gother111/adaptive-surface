import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
  readProjectCatchUpJudgeFlow,
} from "@/project-catchup/judge-actions";
import { PROJECT_CATCHUP_DEMO_TIMING_MS } from "@/project-catchup/judge-workspace";

let useSurfaceStore: typeof import("@/stores/useSurfaceStore")["useSurfaceStore"];

const boundarySpies = vi.hoisted(() => ({
  loadAppleContextBundle: vi.fn(async () => {
    throw new Error("Judge mode crossed the Apple-context boundary.");
  }),
  loadLocalContextPreview: vi.fn(async () => {
    throw new Error("Judge mode crossed the local-context preview boundary.");
  }),
  loadExternalAuthRequirements: vi.fn(async () => {
    throw new Error("Judge mode crossed the external-auth boundary.");
  }),
  loadCalendarEvents: vi.fn(async () => {
    throw new Error("Judge mode crossed the Calendar read boundary.");
  }),
  createCalendarEvent: vi.fn(async () => {
    throw new Error("Judge mode crossed the Calendar write boundary.");
  }),
  loadMailMessages: vi.fn(async () => {
    throw new Error("Judge mode crossed the Mail read boundary.");
  }),
  readMailMessage: vi.fn(async () => {
    throw new Error("Judge mode crossed the Mail detail boundary.");
  }),
  openMailCompose: vi.fn(async () => {
    throw new Error("Judge mode crossed the Mail compose boundary.");
  }),
  loadNotes: vi.fn(async () => {
    throw new Error("Judge mode crossed the Notes read boundary.");
  }),
  readNote: vi.fn(async () => {
    throw new Error("Judge mode crossed the Notes detail boundary.");
  }),
  createNote: vi.fn(async () => {
    throw new Error("Judge mode crossed the Notes write boundary.");
  }),
  loadReminders: vi.fn(async () => {
    throw new Error("Judge mode crossed the Reminders read boundary.");
  }),
  createReminder: vi.fn(async () => {
    throw new Error("Judge mode crossed the Reminders write boundary.");
  }),
  updateReminder: vi.fn(async () => {
    throw new Error("Judge mode crossed the Reminders update boundary.");
  }),
  searchContacts: vi.fn(async () => {
    throw new Error("Judge mode crossed the Contacts boundary.");
  }),
  loadCapabilityDiagnostics: vi.fn(async () => {
    throw new Error("Judge mode crossed the capability-diagnostics boundary.");
  }),
  searchLocalFiles: vi.fn(async () => {
    throw new Error("Judge mode crossed the local-file search boundary.");
  }),
  readLocalFile: vi.fn(async () => {
    throw new Error("Judge mode crossed the local-file read boundary.");
  }),
  loadNativePermissionDebug: vi.fn(async () => {
    throw new Error("Judge mode crossed the native-permission boundary.");
  }),
  contextRetrieve: vi.fn(async () => {
    throw new Error("Judge mode crossed the Context Fabric boundary.");
  }),
  ensureControlPlaneRuntimeEventListener: vi.fn(async () => {
    throw new Error("Judge mode crossed the control-plane listener boundary.");
  }),
  getRuntimeEventsAfter: vi.fn(async () => {
    throw new Error("Judge mode crossed the control-plane catch-up boundary.");
  }),
  submitFinalUtterance: vi.fn(async () => {
    throw new Error("Judge mode crossed the control-plane submission boundary.");
  }),
  loadLocalModelStatus: vi.fn(async () => {
    throw new Error("Judge mode crossed the local-model status boundary.");
  }),
  refineIntentLocal: vi.fn(async () => {
    throw new Error("Judge mode crossed the local-model routing boundary.");
  }),
  generateSurfaceText: vi.fn(async () => {
    throw new Error("Judge mode crossed the local-model generation boundary.");
  }),
  cancelSurfaceGeneration: vi.fn(async () => {
    throw new Error("Judge mode crossed the generation-cancellation boundary.");
  }),
  onGenerationChunk: vi.fn(async () => {
    throw new Error("Judge mode crossed the generation-listener boundary.");
  }),
  isGenerationSafeUtterance: vi.fn(() => {
    throw new Error("Judge mode entered the email-generation route.");
  }),
  startEmailGeneration: vi.fn(async () => {
    throw new Error("Judge mode crossed the email-generation boundary.");
  }),
  runFoundationCommand: vi.fn(async () => {
    throw new Error("Judge mode crossed the foundation-command boundary.");
  }),
  tauriInvoke: vi.fn(async () => {
    throw new Error("Judge mode invoked a Tauri command.");
  }),
  tauriListen: vi.fn(async () => {
    throw new Error("Judge mode registered a Tauri listener.");
  }),
  fetch: vi.fn(async () => {
    throw new Error("Judge mode made a network request.");
  }),
}));

vi.mock("@/lib/context-api", () => ({
  loadAppleContextBundle: boundarySpies.loadAppleContextBundle,
  loadLocalContextPreview: boundarySpies.loadLocalContextPreview,
  loadExternalAuthRequirements: boundarySpies.loadExternalAuthRequirements,
  loadCalendarEvents: boundarySpies.loadCalendarEvents,
  createCalendarEvent: boundarySpies.createCalendarEvent,
  loadMailMessages: boundarySpies.loadMailMessages,
  readMailMessage: boundarySpies.readMailMessage,
  openMailCompose: boundarySpies.openMailCompose,
  loadNotes: boundarySpies.loadNotes,
  readNote: boundarySpies.readNote,
  createNote: boundarySpies.createNote,
  loadReminders: boundarySpies.loadReminders,
  createReminder: boundarySpies.createReminder,
  updateReminder: boundarySpies.updateReminder,
  searchContacts: boundarySpies.searchContacts,
  loadCapabilityDiagnostics: boundarySpies.loadCapabilityDiagnostics,
  searchLocalFiles: boundarySpies.searchLocalFiles,
  readLocalFile: boundarySpies.readLocalFile,
  loadNativePermissionDebug: boundarySpies.loadNativePermissionDebug,
}));

vi.mock("@/context-fabric/fabric-api", () => ({
  contextRetrieve: boundarySpies.contextRetrieve,
}));

vi.mock("@/lib/control-plane-api", () => ({
  ensureControlPlaneRuntimeEventListener:
    boundarySpies.ensureControlPlaneRuntimeEventListener,
  getRuntimeEventsAfter: boundarySpies.getRuntimeEventsAfter,
  submitFinalUtterance: boundarySpies.submitFinalUtterance,
}));

vi.mock("@/lib/model-intent-api", () => ({
  defaultLocalModelStatus: {
    provider: "ollama",
    reachable: false,
    baseUrl: "http://127.0.0.1:11434",
    models: [],
    preferredModel: null,
    generationReady: false,
    embeddingReady: false,
    message: "Inert test status.",
  },
  loadLocalModelStatus: boundarySpies.loadLocalModelStatus,
  refineIntentLocal: boundarySpies.refineIntentLocal,
  generateSurfaceText: boundarySpies.generateSurfaceText,
  cancelSurfaceGeneration: boundarySpies.cancelSurfaceGeneration,
  onGenerationChunk: boundarySpies.onGenerationChunk,
}));

vi.mock("@/agents/email-draft-generator", () => ({
  isGenerationSafeUtterance: boundarySpies.isGenerationSafeUtterance,
  startEmailGeneration: boundarySpies.startEmailGeneration,
}));

vi.mock("@/local-context/work-command-runner", () => ({
  runFoundationCommand: boundarySpies.runFoundationCommand,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: boundarySpies.tauriInvoke,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: boundarySpies.tauriListen,
}));

describe("Project Catch-up judge-mode effect invariants", () => {
  beforeAll(async () => {
    vi.stubGlobal("window", {
      location: { search: "?judge=project-catchup" },
      __TAURI_INTERNALS__: {},
    });
    vi.stubGlobal("fetch", boundarySpies.fetch);
    ({ useSurfaceStore } = await import("@/stores/useSurfaceStore"));
  });

  beforeEach(() => {
    vi.useFakeTimers();
    clearBoundarySpies();
    useSurfaceStore.getState().clearWorkspace();
  });

  afterEach(() => {
    useSurfaceStore.getState().clearWorkspace();
    vi.useRealTimers();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("approves a clean rehearsal without crossing any external boundary", async () => {
    await runCompleteJudgeRehearsal("approve", 1);
    assertNoBoundaryCalls();
  });

  it("denies a clean rehearsal without crossing any external boundary", async () => {
    await runCompleteJudgeRehearsal("deny", 1);
    assertNoBoundaryCalls();
  });

  it("keeps ten consecutive rehearsals inside the in-memory fixture", async () => {
    const before = useSurfaceStore.getState();
    const providerState = {
      appleContext: structuredClone(before.appleContext),
      controlPlane: structuredClone(before.controlPlane),
      modelRouting: structuredClone(before.modelRouting),
    };

    for (let run = 0; run < 10; run += 1) {
      await runCompleteJudgeRehearsal(
        run % 2 === 0 ? "approve" : "deny",
        run + 1,
      );
    }

    const after = useSurfaceStore.getState();
    expect(after.appleContext).toEqual(providerState.appleContext);
    expect(after.controlPlane).toEqual(providerState.controlPlane);
    expect(after.modelRouting).toEqual(providerState.modelRouting);
    expect(after.lastApprovalRequired).toBe(false);

    assertNoBoundaryCalls();
  });
});

async function runCompleteJudgeRehearsal(
  decision: "approve" | "deny",
  run: number,
) {
  useSurfaceStore.getState().receiveVoiceFinal(
    "Catch me up on Demo Project from today, identify what changed and what needs my decision, then draft the response.",
  );
  expect(useSurfaceStore.getState().workspaceSession.recentContext).toMatchObject({
    projectCatchUpDemoPhase: "skeleton",
  });
  vi.advanceTimersByTime(PROJECT_CATCHUP_DEMO_TIMING_MS.brief);
  useSurfaceStore.getState().receiveVoiceFinal(PROJECT_CATCHUP_JUDGE_FOLLOW_UP);
  expect(
    useSurfaceStore
      .getState()
      .updateProjectCatchUpReply("subject", `Reviewed demo decision ${run}`),
  ).toBe(true);
  expect(
    useSurfaceStore
      .getState()
      .updateProjectCatchUpReply("body", `Synthetic reply rehearsal ${run}.`),
  ).toBe(true);

  const flow = readProjectCatchUpJudgeFlow(
    useSurfaceStore.getState().workspaceSession,
  );
  expect(flow?.stage).toBe("action_preview");
  if (!flow || flow.stage !== "action_preview") {
    throw new Error("Expected the bounded judge action preview.");
  }

  expect(
    useSurfaceStore.getState().resolveProjectCatchUpReminderApproval({
      approvalId: flow.approval.id,
      actionProposalId: flow.approval.actionProposalId,
      previewId: flow.approval.previewId,
      previewRevision: flow.approval.previewRevision,
      decision,
    }),
  ).toBe(true);
  vi.runOnlyPendingTimers();
  await Promise.resolve();

  const resolved = readProjectCatchUpJudgeFlow(
    useSurfaceStore.getState().workspaceSession,
  );
  expect(resolved?.reply).toMatchObject({
    subject: `Reviewed demo decision ${run}`,
    body: `Synthetic reply rehearsal ${run}.`,
  });
  expect(resolved?.receipt).toMatchObject({
    decision,
    executed: false,
    externalEffects: {
      mail: false,
      calendar: false,
      reminders: false,
      files: false,
      network: false,
    },
  });
}

function assertNoBoundaryCalls() {
  for (const spy of Object.values(boundarySpies)) {
    expect(spy).not.toHaveBeenCalled();
  }
}

function clearBoundarySpies() {
  for (const spy of Object.values(boundarySpies)) {
    spy.mockClear();
  }
}
