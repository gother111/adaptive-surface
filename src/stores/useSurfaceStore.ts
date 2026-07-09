import { create } from "zustand";
import {
  applyRuntimeEventsToWorkspace,
  createControlPlaneProjection,
  createMockControlPlaneCompletionEvents,
  createMockControlPlaneResponse,
  isMigratedControlPlaneUtterance,
  type ControlPlaneProjection,
} from "@/control-plane/runtime-event-reducer";
import { classifyPartialTranscript } from "@/intent/intent-classifier";
import { buildSurfaceDraft } from "@/intent/surface-draft";
import type { IntentDetection } from "@/intent/types";
import {
  defaultContextSources,
  defaultPersonalFileIndexPath,
  defaultTrustedFileRoots,
} from "@/lib/context-sources";
import { loadAppleContextBundle } from "@/lib/context-api";
import {
  ensureControlPlaneRuntimeEventListener,
  getRuntimeEventsAfter,
  submitFinalUtterance,
} from "@/lib/control-plane-api";
import {
  defaultLocalModelStatus,
  loadLocalModelStatus,
  refineIntentLocal,
} from "@/lib/model-intent-api";
import { isGenerationSafeUtterance, startEmailGeneration } from "@/agents/email-draft-generator";
import { initialSurfaces } from "@/lib/surface-fixtures";
import { isTauriRuntime } from "@/lib/tauri";
import { shouldRunFoundationBeforeWorkspace } from "@/local-context/context-routing-contract";
import { matchNavigationIntent } from "@/local-context/navigation-intents";
import { isLocalContextUtterance } from "@/local-context/foundation-intent-router";
import {
  selectGenerationModelId,
  selectRoutedUtterance,
  shouldAttemptModelRouting,
} from "@/model-intent/model-intent-routing";
import { runFoundationCommand } from "@/local-context/work-command-runner";
import { routeFoundationCommand } from "@/local-context/work-command-router";
import type { FoundationCommand, FoundationCommandMemory } from "@/local-context/work-command-types";
import { getActiveObjective } from "@/objectives/objective-memory";
import { applyObjectiveRouting, attachObjectsToObjectiveFrame, createObjectiveFrame } from "@/objectives/objective-reducer";
import { routeUtteranceToObjectiveFrame } from "@/objectives/objective-router";
import type { ObjectiveFrame, ObjectiveRoutingDecision } from "@/objectives/objective-types";
import type { SearchPresentationMode } from "@/surfaces/search/search-view-model";
import { applySurfacePatch, applySurfacePatches } from "@/surface-engine/patch-reducer";
import type { SurfacePatch } from "@/surface-engine/patch-types";
import type { SurfaceSession, SurfaceSessionPatch } from "@/surface-engine/session-manager";
import type { IntegrationSettings, StreamStatus, SurfaceConfig } from "@/types/surface";
import type { LocalModelStatus, ModelIntentRefinement, ModelRoutingState } from "@/types/model-intent";
import type {
  AppleCalendarEvent,
  AppleContextBundle,
  AppleContextWarning,
  AppleMailMessage,
  AppleNotePreview,
  AppleReminder,
} from "@/types/context";
import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import { assignWorkspaceLayout, shouldCommandBecomePrimary } from "@/workspace/layout/workspace-layout-engine";
import type {
  CalendarPanelProps,
  EmailDraftSurfaceProps,
  FoundationSurfaceProps,
  MailPanelProps,
  NotesPanelProps,
  RemindersPanelProps,
  RoutedVoiceAction,
  SurfaceInstance,
  WorkspacePatch,
  WorkspaceSession,
} from "@/workspace/types";
import { connectContextToObjective } from "@/work-pipeline/connect-context-to-objective";
import { ingestAppleContextBundle } from "@/work-pipeline/ingest-local-context";
import { mergeWorkObjectIndex, type WorkObjectIndex } from "@/work-objects/work-object-index";
import type { WorkObject } from "@/work-objects/work-object-types";

const CONTROL_PLANE_PENDING_REQUEST_KEY = "adaptiveSurface.controlPlane.pendingRequest.v1";
const SETTINGS_STORAGE_KEY = "adaptiveSurface.settings.v1";
const pendingControlPlaneCatchUps = new Set<string>();

// Explicit local persistence decision (strategy 2026-07, D8): integration
// preferences persist in localStorage under a versioned key. This includes
// configured trusted-root PATHS (never file contents). Workspace content,
// transcripts, drafts, and Apple data are NOT persisted here.
function withPersistedSettings(defaults: IntegrationSettings): IntegrationSettings {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return defaults;
    }
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed = JSON.parse(raw) as Partial<IntegrationSettings>;
    return {
      ...defaults,
      appleScriptEnabled: typeof parsed.appleScriptEnabled === "boolean" ? parsed.appleScriptEnabled : defaults.appleScriptEnabled,
      accessibilityEnabled: typeof parsed.accessibilityEnabled === "boolean" ? parsed.accessibilityEnabled : defaults.accessibilityEnabled,
      localBackendUrl: typeof parsed.localBackendUrl === "string" ? parsed.localBackendUrl : defaults.localBackendUrl,
      localModelId:
        typeof parsed.localModelId === "string" || parsed.localModelId === null
          ? parsed.localModelId
          : defaults.localModelId,
      modelIntentRoutingEnabled:
        typeof parsed.modelIntentRoutingEnabled === "boolean"
          ? parsed.modelIntentRoutingEnabled
          : defaults.modelIntentRoutingEnabled,
      voiceMode:
        parsed.voiceMode === "push-to-talk" || parsed.voiceMode === "continuous"
          ? parsed.voiceMode
          : defaults.voiceMode,
      trustedFileRoots: Array.isArray(parsed.trustedFileRoots)
        ? parsed.trustedFileRoots.filter((value): value is string => typeof value === "string")
        : defaults.trustedFileRoots,
      personalFileIndexPath:
        typeof parsed.personalFileIndexPath === "string"
          ? parsed.personalFileIndexPath
          : defaults.personalFileIndexPath,
      contextSources: Array.isArray(parsed.contextSources)
        ? (parsed.contextSources as IntegrationSettings["contextSources"])
        : defaults.contextSources,
    };
  } catch {
    return defaults;
  }
}

function persistSettings(settings: IntegrationSettings) {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage may be unavailable (tests, hardened contexts); settings stay session-only.
  }
}

interface TranscriptEntry {
  id: string;
  text: string;
  at: number;
  status: "partial" | "committed";
}

interface AppleContextState {
  calendarEvents: AppleCalendarEvent[];
  mailMessages: AppleMailMessage[];
  notes: AppleNotePreview[];
  reminders: AppleReminder[];
  warnings: AppleContextWarning[];
  lastSyncedAt: number | null;
  loading: boolean;
  error: string | null;
}

interface SurfaceState {
  activeSurfaceId: string;
  commandOpen: boolean;
  listening: boolean;
  listeningRequested: boolean;
  voiceSupported: boolean;
  voiceProvider: "web-speech" | "native-macos" | "native-macos-planned" | "unavailable";
  voiceError: string | null;
  partialTranscript: string;
  committedTranscript: string;
  activeIntent: IntentDetection | null;
  debugHudOpen: boolean;
  activeSession: SurfaceSession | null;
  emittedPatches: SurfaceSessionPatch[];
  workspaceSession: WorkspaceSession;
  workspacePatches: WorkspacePatch[];
  lastRoutedAction: RoutedVoiceAction | null;
  workObjects: WorkObjectIndex;
  activeObjectiveId: string | null;
  objectives: ObjectiveFrame[];
  objectiveHistory: string[];
  lastObjectiveRoutingDecision: ObjectiveRoutingDecision | null;
  relevantContextObjectIds: string[];
  lastCapabilityAction: string | null;
  lastApprovalRequired: boolean;
  lastGoldenEvalStatus: string | null;
  modelRouting: ModelRoutingState;
  emailGeneration: { phase: "idle" | "streaming" | "error"; error: string | null };
  searchPresentationModeOverrides: Record<string, SearchPresentationMode>;
  foundationCommandMemory: FoundationCommandMemory;
  controlPlane: ControlPlaneProjection;
  draftSurface: SurfaceConfig | null;
  firstPartialLatencyMs: number | null;
  transcript: TranscriptEntry[];
  surfaces: SurfaceConfig[];
  settings: IntegrationSettings;
  appleContext: AppleContextState;
  setActiveSurface: (surfaceId: string) => void;
  setCommandOpen: (open: boolean) => void;
  setDebugHudOpen: (open: boolean) => void;
  toggleDebugHud: () => void;
  setListening: (listening: boolean) => void;
  setListeningRequested: (listening: boolean) => void;
  toggleListeningRequested: () => void;
  setVoiceRuntime: (runtime: Partial<Pick<SurfaceState, "voiceSupported" | "voiceProvider" | "voiceError">>) => void;
  receiveVoicePartial: (text: string, firstPartialLatencyMs?: number | null) => void;
  receiveVoiceFinal: (text: string) => void;
  clearVoiceDraft: () => void;
  clearWorkspace: () => void;
  appendTranscript: (text: string) => void;
  applyBlueprintPatch: (surfaceId: string, patch: SurfacePatch) => void;
  applyBlueprintPatches: (surfaceId: string, patches: SurfacePatch[]) => void;
  applyPatchToActiveDraft: (patch: SurfacePatch) => void;
  setFocusedNode: (surfaceId: string, nodeId: string) => void;
  setSelectedNode: (surfaceId: string, nodeId: string) => void;
  updateStreamStatus: (surfaceId: string, status: StreamStatus) => void;
  updateSettings: (settings: Partial<IntegrationSettings>) => void;
  setAppleContextBundle: (bundle: AppleContextBundle) => void;
  refreshAppleContext: () => Promise<void>;
  clearAppleContextError: () => void;
  setSearchPresentationModeOverride: (key: string, mode: SearchPresentationMode) => void;
  refreshLocalModelStatus: () => Promise<void>;
  ingestWorkObjects: (objects: WorkObject[]) => void;
  createObjectiveFromVoice: (text: string) => ObjectiveFrame;
  updateObjectiveFromVoice: (text: string) => void;
  routeUtteranceToObjective: (text: string) => ObjectiveRoutingDecision;
  attachObjectsToObjective: (objectIds: string[], objectiveId: string) => void;
  completeObjective: (objectiveId: string) => void;
  pauseObjective: (objectiveId: string) => void;
  switchToObjective: (objectiveId: string) => void;
  executeFoundationCommand: (
    text: string,
    layoutPreference?: FoundationCommand["layoutPreference"],
    options?: { skipTranscriptCommit?: boolean },
  ) => Promise<void>;
}

export const useSurfaceStore = create<SurfaceState>((set, get) => ({
  activeSurfaceId: "blank",
  commandOpen: false,
  listening: false,
  listeningRequested: false,
  voiceSupported: false,
  voiceProvider: "unavailable",
  voiceError: null,
  partialTranscript: "",
  committedTranscript: "",
  activeIntent: null,
  debugHudOpen: false,
  activeSession: null,
  emittedPatches: [],
  workspaceSession: createInitialWorkspaceSession(),
  workspacePatches: [],
  lastRoutedAction: null,
  workObjects: {},
  activeObjectiveId: null,
  objectives: [],
  objectiveHistory: [],
  lastObjectiveRoutingDecision: null,
  relevantContextObjectIds: [],
  lastCapabilityAction: null,
  lastApprovalRequired: false,
  lastGoldenEvalStatus: null,
  modelRouting: {
    enabled: true,
    phase: "idle",
    requestId: null,
    localModel: null,
    lastRefinement: null,
    lastError: null,
  },
  emailGeneration: { phase: "idle", error: null },
  searchPresentationModeOverrides: {},
  foundationCommandMemory: {},
  controlPlane: createControlPlaneProjection(),
  draftSurface: null,
  firstPartialLatencyMs: null,
  transcript: [],
  surfaces: initialSurfaces,
  appleContext: {
    calendarEvents: [],
    mailMessages: [],
    notes: [],
    reminders: [],
    warnings: [],
    lastSyncedAt: null,
    loading: false,
    error: null,
  },
  settings: withPersistedSettings({
    appleScriptEnabled: false,
    accessibilityEnabled: false,
    localBackendUrl: "http://127.0.0.1:8000",
    localModelId: null,
    modelIntentRoutingEnabled: true,
    voiceMode: "continuous",
    trustedFileRoots: defaultTrustedFileRoots,
    personalFileIndexPath: defaultPersonalFileIndexPath,
    contextSources: defaultContextSources,
  }),
  setActiveSurface: (surfaceId) =>
    set((state) => ({
      activeSurfaceId: surfaceId,
      commandOpen: false,
      ...(surfaceId !== "blank" && state.workspaceSession.surfaces.length
        ? resetWorkspaceState()
        : {}),
    })),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setDebugHudOpen: (debugHudOpen) =>
    set((state) => ({
      debugHudOpen,
      workspaceSession: applyWorkspacePatches(state.workspaceSession, [
        { type: "SET_DEBUG_VISIBLE", visible: debugHudOpen },
      ]),
    })),
  toggleDebugHud: () =>
    set((state) => {
      const debugHudOpen = !state.debugHudOpen;
      return {
        debugHudOpen,
        workspaceSession: applyWorkspacePatches(state.workspaceSession, [
          { type: "SET_DEBUG_VISIBLE", visible: debugHudOpen },
        ]),
      };
    }),
  setListening: (listening) => set({ listening }),
  setListeningRequested: (listeningRequested) => set({ listeningRequested }),
  toggleListeningRequested: () =>
    set((state) => ({
      listeningRequested: !state.listeningRequested,
      commandOpen: false,
    })),
  setVoiceRuntime: (runtime) => set(runtime),
  receiveVoicePartial: (text, firstPartialLatencyMs = null) =>
    set((state) => {
      const activeIntent = classifyPartialTranscript(text);
      const draftSurface = activeIntent ? buildSurfaceDraft(activeIntent, text) : null;

      return {
        activeSurfaceId: draftSurface?.id ?? state.activeSurfaceId,
        partialTranscript: text,
        activeIntent,
        draftSurface,
        firstPartialLatencyMs: state.firstPartialLatencyMs ?? firstPartialLatencyMs,
        transcript: upsertPartialTranscript(state.transcript, text),
      };
    }),
  receiveVoiceFinal: (text) => {
    if (/\b(clear|reset)\s+(the\s+)?workspace\b/i.test(text)) {
      get().clearWorkspace();
      return;
    }

    // Navigation phrases resolve before the command pipeline (M3 WP-D2,
    // gap G2) — same precedent as the clear-workspace intercept above.
    const navigationTarget = matchNavigationIntent(text);
    if (navigationTarget) {
      get().setActiveSurface(navigationTarget === "settings" ? "settings" : "context-map");
      return;
    }

    // Surface first, intelligence second: the deterministic route always
    // renders immediately. Local-model refinement runs in the background and
    // only re-routes when the deterministic pass had nothing to show (D6).
    const intentTitleBeforeRouting = get().activeIntent?.title ?? null;
    const intentKindBeforeRouting = get().activeIntent?.intent ?? null;
    const routeOutcome = routeFinalVoiceThroughControlPlane(set, get, text, text, null);

    if (shouldAttemptModelRouting(get().settings, isTauriRuntime())) {
      void refineFinalVoiceInBackground(
        set,
        get,
        text,
        intentTitleBeforeRouting,
        intentKindBeforeRouting,
        routeOutcome,
      );
    }
  },
  clearVoiceDraft: () =>
    set((state) => ({
      activeSurfaceId: "blank",
      partialTranscript: "",
      committedTranscript: "",
      activeIntent: null,
      activeSession: null,
      emittedPatches: [],
      draftSurface: null,
      firstPartialLatencyMs: null,
      workspaceSession: createInitialWorkspaceSession(),
      workspacePatches: [],
      lastRoutedAction: null,
      activeObjectiveId: null,
      objectives: [],
      objectiveHistory: [],
      lastObjectiveRoutingDecision: null,
      relevantContextObjectIds: [],
      lastCapabilityAction: null,
      lastApprovalRequired: false,
      foundationCommandMemory: {},
      controlPlane: createControlPlaneProjection(),
      modelRouting: { ...state.modelRouting, phase: "idle", requestId: null },
      emailGeneration: { phase: "idle", error: null },
      searchPresentationModeOverrides: {},
      debugHudOpen: false,
    })),
  clearWorkspace: () =>
    set((state) => ({
      activeSurfaceId: "blank",
      partialTranscript: "",
      committedTranscript: "",
      activeIntent: null,
      activeSession: null,
      emittedPatches: [],
      draftSurface: null,
      firstPartialLatencyMs: null,
      workspaceSession: createInitialWorkspaceSession(),
      workspacePatches: [],
      lastRoutedAction: null,
      activeObjectiveId: null,
      objectives: [],
      objectiveHistory: [],
      lastObjectiveRoutingDecision: null,
      relevantContextObjectIds: [],
      lastCapabilityAction: null,
      lastApprovalRequired: false,
      foundationCommandMemory: {},
      controlPlane: createControlPlaneProjection(),
      modelRouting: { ...state.modelRouting, phase: "idle", requestId: null },
      emailGeneration: { phase: "idle", error: null },
      searchPresentationModeOverrides: {},
      transcript: commitTranscript(state.transcript, "clear workspace"),
    })),
  appendTranscript: (text) =>
    set((state) => ({
      transcript: [{ id: crypto.randomUUID(), text, at: Date.now(), status: "committed" as const }, ...state.transcript].slice(0, 12),
    })),
  applyBlueprintPatch: (surfaceId, patch) =>
    set((state) => patchSurfaceState(state, surfaceId, patch)),
  applyBlueprintPatches: (surfaceId, patches) =>
    set((state) => patchSurfaceStateWithPatches(state, surfaceId, patches)),
  applyPatchToActiveDraft: (patch) =>
    set((state) => {
      const surfaceId = state.draftSurface?.id ?? state.activeSurfaceId;
      return patchSurfaceState(state, surfaceId, patch);
    }),
  setFocusedNode: (surfaceId, nodeId) =>
    set((state) => patchSurfaceState(state, surfaceId, { op: "focus_node", targetNodeId: nodeId })),
  setSelectedNode: (surfaceId, nodeId) =>
    set((state) => patchSurfaceState(state, surfaceId, { op: "select_node", targetNodeId: nodeId })),
  updateStreamStatus: (surfaceId, status) =>
    set((state) => ({
      surfaces: state.surfaces.map((surface) =>
        surface.id === surfaceId ? { ...surface, streamStatus: status } : surface,
      ),
    })),
  updateSettings: (settings) =>
    set((state) => {
      const next = { ...state.settings, ...settings };
      persistSettings(next);
      return { settings: next };
    }),
  setAppleContextBundle: (bundle) =>
    set((state) => applyAppleContextBundle(state, bundle)),
  refreshAppleContext: async () => {
    set((state) => ({
      appleContext: { ...state.appleContext, loading: true, error: null },
      workspaceSession: updateAppleWorkspaceSurfaces(state.workspaceSession, state.appleContext, true),
    }));

    try {
      const bundle = await loadAppleContextBundle();
      get().setAppleContextBundle(bundle);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load Apple app context.";
      set((state) => ({
        appleContext: { ...state.appleContext, loading: false, error: message },
      }));
    }
  },
  clearAppleContextError: () =>
    set((state) => ({
      appleContext: { ...state.appleContext, error: null },
    })),
  setSearchPresentationModeOverride: (key, mode) =>
    set((state) => ({
      searchPresentationModeOverrides: {
        ...state.searchPresentationModeOverrides,
        [key]: mode,
      },
    })),
  refreshLocalModelStatus: async () => {
    try {
      const localModel = await loadLocalModelStatus();
      set((state) => {
        const localModelId = selectGenerationModelId(state.settings.localModelId, localModel);
        const settings =
          localModelId === state.settings.localModelId
            ? state.settings
            : { ...state.settings, localModelId };
        if (settings !== state.settings) {
          persistSettings(settings);
        }
        return {
          settings,
          modelRouting: { ...state.modelRouting, localModel },
        };
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to inspect the local model server.";
      set((state) => ({
        modelRouting: {
          ...state.modelRouting,
          localModel: { ...defaultLocalModelStatus, message },
        },
      }));
    }
  },
  ingestWorkObjects: (objects) =>
    set((state) => {
      const workObjects = mergeWorkObjectIndex(state.workObjects, objects);
      const objectives = attachRelevantObjectsToActiveObjective(
        state.objectives,
        state.activeObjectiveId,
        workObjects,
      );

      return {
        workObjects,
        objectives,
        relevantContextObjectIds: scoreRelevantContextIds(objectives, state.activeObjectiveId, workObjects),
      };
    }),
  createObjectiveFromVoice: (text) => {
    const decision = routeUtteranceToObjectiveFrame(text, null, get().objectives);
    const objective = createObjectiveFrame(text, { ...decision, route: "create_new_objective" });
    set((state) => ({
      objectives: [...state.objectives, objective],
      activeObjectiveId: objective.id,
      objectiveHistory: [objective.id, ...state.objectiveHistory].slice(0, 12),
      lastObjectiveRoutingDecision: decision,
    }));
    return objective;
  },
  updateObjectiveFromVoice: (text) => {
    const decision = get().routeUtteranceToObjective(text);
    set((state) => {
      const update = applyObjectiveRouting(state.objectives, state.activeObjectiveId, decision, text);
      return {
        objectives: update.objectives,
        activeObjectiveId: update.activeObjectiveId,
        objectiveHistory: update.objectiveHistory,
        lastObjectiveRoutingDecision: decision,
      };
    });
  },
  routeUtteranceToObjective: (text) => {
    const state = get();
    const decision = routeUtteranceToObjectiveFrame(
      text,
      getActiveObjective(state.objectives, state.activeObjectiveId),
      state.objectives,
    );
    set({ lastObjectiveRoutingDecision: decision });
    return decision;
  },
  attachObjectsToObjective: (objectIds, objectiveId) =>
    set((state) => ({
      objectives: state.objectives.map((objective) =>
        objective.id === objectiveId ? attachObjectsToObjectiveFrame(objective, objectIds) : objective,
      ),
      relevantContextObjectIds: Array.from(new Set([...state.relevantContextObjectIds, ...objectIds])),
    })),
  completeObjective: (objectiveId) =>
    set((state) => ({
      objectives: state.objectives.map((objective) =>
        objective.id === objectiveId ? { ...objective, status: "completed", updatedAt: Date.now() } : objective,
      ),
      activeObjectiveId: state.activeObjectiveId === objectiveId ? null : state.activeObjectiveId,
    })),
  pauseObjective: (objectiveId) =>
    set((state) => ({
      objectives: state.objectives.map((objective) =>
        objective.id === objectiveId ? { ...objective, status: "paused", updatedAt: Date.now() } : objective,
      ),
      activeObjectiveId: state.activeObjectiveId === objectiveId ? null : state.activeObjectiveId,
    })),
  switchToObjective: (objectiveId) =>
    set((state) => ({
      objectives: state.objectives.map((objective) =>
        objective.id === objectiveId
          ? { ...objective, status: "active", updatedAt: Date.now() }
          : objective.id === state.activeObjectiveId
            ? { ...objective, status: "paused", updatedAt: Date.now() }
            : objective,
      ),
      activeObjectiveId: objectiveId,
      objectiveHistory: [objectiveId, ...state.objectiveHistory.filter((id) => id !== objectiveId)].slice(0, 12),
    })),
  executeFoundationCommand: async (text, layoutPreference, options) => {
    const command = routeFoundationCommand(text);
    if (!command) {
      return;
    }
    command.layoutPreference = layoutPreference;

    set((state) => {
      const allLoadingPatches = createFoundationLoadingPatches(state.workspaceSession, command.surfaceKind, text, command.adapter, command.layoutPreference);
      // A refinement re-route must not duplicate the already-committed
      // transcript or the already-appended utterance (see RouteOptions).
      const loadingPatches = options?.skipTranscriptCommit
        ? allLoadingPatches.filter((patch) => patch.type !== "APPEND_UTTERANCE")
        : allLoadingPatches;
      return {
        partialTranscript: "",
        committedTranscript: options?.skipTranscriptCommit
          ? state.committedTranscript
          : `${state.committedTranscript} ${text}`.trim(),
        transcript: options?.skipTranscriptCommit
          ? state.transcript
          : commitTranscript(state.transcript, text),
        activeIntent: null,
        workspaceSession: applyWorkspacePatches(state.workspaceSession, loadingPatches),
        workspacePatches: [...loadingPatches, ...state.workspacePatches].slice(0, 36),
        lastCapabilityAction: command.adapter,
        lastApprovalRequired: command.requiresApproval,
      };
    });

    const current = get();
    const result = await runFoundationCommand(command, current.workspaceSession, current.foundationCommandMemory);
    set((state) => ({
      foundationCommandMemory: result.memory,
      workspaceSession: applyWorkspacePatches(state.workspaceSession, result.patches),
      workspacePatches: [...result.patches, ...state.workspacePatches].slice(0, 36),
    }));
  },
}));

type SurfaceStoreSet = (
  next:
    | SurfaceState
    | Partial<SurfaceState>
    | ((state: SurfaceState) => SurfaceState | Partial<SurfaceState>),
) => void;
type SurfaceStoreGet = () => SurfaceState;

/** How the deterministic pass handled a final utterance. */
type RouteOutcome = "control_plane" | "foundation" | "workspace" | "unknown";

interface RouteOptions {
  /**
   * Set on the refinement re-route: the transcript was already committed and
   * the utterance already appended by the first deterministic pass.
   */
  skipTranscriptCommit?: boolean;
}

/**
 * Background local-model refinement (Ollama). Never blocks the deterministic
 * route; only re-routes when the deterministic pass produced nothing
 * actionable and the model offers a concrete alternative (strategy D6).
 */
async function refineFinalVoiceInBackground(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  text: string,
  intentTitle: string | null,
  intentKind: string | null,
  routeOutcome: Promise<RouteOutcome>,
) {
  // Only ask the model to rescue an unknown deterministic route. Starting a
  // second large-model request for an already-actionable command competes with
  // drafting and cannot change the rendered result.
  const outcome = await routeOutcome;
  if (outcome !== "unknown") {
    return;
  }

  const requestId = crypto.randomUUID();
  set((state) => ({
    modelRouting: { ...state.modelRouting, phase: "routing", requestId, lastError: null },
  }));

  const isCurrent = () => get().modelRouting.requestId === requestId;

  try {
    let localModel: LocalModelStatus | null = get().modelRouting.localModel;
    if (!localModel) {
      localModel = await loadLocalModelStatus();
      set((state) => ({ modelRouting: { ...state.modelRouting, localModel } }));
    }

    if (!localModel.reachable) {
      if (isCurrent()) {
        set((state) => ({
          modelRouting: {
            ...state.modelRouting,
            phase: "fallback",
            requestId: null,
            lastError: localModel.message,
          },
        }));
      }
      return;
    }

    const snapshot = get();
    const activeObjective = getActiveObjective(snapshot.objectives, snapshot.activeObjectiveId);
    const activeSurface = snapshot.workspaceSession.surfaces.find(
      (surface) => surface.id === snapshot.workspaceSession.primarySurfaceId,
    );

    const refinement = await refineIntentLocal({
      transcript: text,
      localIntentTitle: intentTitle,
      localIntentKind: intentKind,
      activeObjectiveKind: activeObjective?.kind ?? null,
      activeSurfaceKind: activeSurface?.kind ?? null,
      model: snapshot.settings.localModelId ?? localModel.preferredModel,
    });

    if (!isCurrent()) {
      return;
    }

    set((state) => ({
      modelRouting: {
        ...state.modelRouting,
        phase: refinement.status === "used" ? "used" : "fallback",
        requestId: null,
        lastRefinement: refinement,
        lastError: refinement.status === "used" ? null : refinement.reason,
      },
    }));

    const routedText = selectRoutedUtterance(text, refinement);
    if (
      outcome === "unknown" &&
      refinement.status === "used" &&
      normalizeUtteranceText(routedText) !== normalizeUtteranceText(text)
    ) {
      await routeFinalVoiceThroughControlPlane(set, get, text, routedText, refinement, {
        skipTranscriptCommit: true,
      });
    }
  } catch (error) {
    if (!isCurrent()) {
      return;
    }
    const message = error instanceof Error ? error.message : "Local model routing failed.";
    set((state) => ({
      modelRouting: {
        ...state.modelRouting,
        phase: "error",
        requestId: null,
        lastError: message,
      },
    }));
  }
}

function normalizeUtteranceText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

async function routeFinalVoiceThroughControlPlane(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  originalText: string,
  routingText: string,
  refinement: ModelIntentRefinement | null,
  options: RouteOptions = {},
): Promise<RouteOutcome> {
  const shouldUseControlPlane = isMigratedControlPlaneUtterance(routingText);

  if (!shouldUseControlPlane) {
    return routeFinalVoiceUtterance(set, get, originalText, routingText, refinement, options);
  }

  set((state) => ({
    controlPlane: {
      ...state.controlPlane,
      phase: "routing",
      lastError: null,
    },
  }));

  try {
    const isDesktopRuntime = isTauriRuntime();
    if (isDesktopRuntime) {
      await ensureControlPlaneRuntimeEventListener((event) => {
        applyControlPlaneRuntimeEvents(set, get, [event]);
      });
    }

    const response = isDesktopRuntime
      ? await submitFinalUtterance({
          utterance: originalText,
          sessionId: get().controlPlane.sessionId,
          clientRequestId: stableControlPlaneClientRequestId(originalText),
          modelIntentHint: refinement ? `${refinement.status}:${routingText}` : null,
        })
      : createMockControlPlaneResponse(routingText);

    if (response.route === "legacy_fallback") {
      const message = "The Rust control plane did not accept this migrated command, so no legacy action was run.";
      const patches = controlPlaneFailurePatches(originalText, message);
      set((state) => ({
        partialTranscript: "",
        committedTranscript: options.skipTranscriptCommit
          ? state.committedTranscript
          : `${state.committedTranscript} ${originalText}`.trim(),
        transcript: options.skipTranscriptCommit
          ? state.transcript
          : commitTranscript(state.transcript, originalText),
        activeIntent: null,
        workspaceSession: applyWorkspacePatches(state.workspaceSession, patches),
        workspacePatches: [...patches, ...state.workspacePatches].slice(0, 36),
        controlPlane: {
          ...state.controlPlane,
          phase: "failed",
          sessionId: response.sessionId,
          objectiveId: response.objectiveId,
          graphId: response.graphId ?? state.controlPlane.graphId,
          planRevision: response.planRevision,
          lastError: message,
        },
      }));
      return "control_plane";
    }

    set((state) => {
      return {
        partialTranscript: "",
        committedTranscript: options.skipTranscriptCommit
          ? state.committedTranscript
          : `${state.committedTranscript} ${originalText}`.trim(),
        transcript: options.skipTranscriptCommit
          ? state.transcript
          : commitTranscript(state.transcript, originalText),
        activeIntent: null,
        workspaceSession: state.workspaceSession,
        workspacePatches: state.workspacePatches,
        controlPlane: {
          ...state.controlPlane,
          phase: "running",
          sessionId: response.sessionId,
          objectiveId: response.objectiveId,
          runId: response.runId,
          graphId: response.graphId ?? state.controlPlane.graphId,
          planRevision: response.planRevision,
          pendingApprovalCount: response.pendingApprovals.length,
        },
        modelRouting: refinement
          ? { ...state.modelRouting, lastRefinement: refinement }
          : state.modelRouting,
      };
    });
    applyControlPlaneRuntimeEvents(set, get, response.events);
    if (isDesktopRuntime) {
      const cursor = get().controlPlane.lastSequence;
      const catchUp = await getRuntimeEventsAfter({
        sessionId: response.sessionId,
        afterSequence: cursor,
        limit: 200,
      });
      applyControlPlaneRuntimeEvents(set, get, catchUp.events);
    } else {
      applyControlPlaneRuntimeEvents(
        set,
        get,
        createMockControlPlaneCompletionEvents(response, routingText),
      );
    }
    return "control_plane";
  } catch (error) {
    const message = error instanceof Error ? error.message : "Control-plane route failed.";
    const patches = controlPlaneFailurePatches(originalText, message);
    set((state) => ({
      partialTranscript: "",
      committedTranscript: options.skipTranscriptCommit
        ? state.committedTranscript
        : `${state.committedTranscript} ${originalText}`.trim(),
      transcript: options.skipTranscriptCommit
        ? state.transcript
        : commitTranscript(state.transcript, originalText),
      activeIntent: null,
      workspaceSession: applyWorkspacePatches(state.workspaceSession, patches),
      workspacePatches: [...patches, ...state.workspacePatches].slice(0, 36),
      controlPlane: {
        ...state.controlPlane,
        phase: "failed",
        lastError: message,
      },
    }));
    // Fail-closed: control-plane failures must not be retried via re-routing.
    return "control_plane";
  }
}

function applyControlPlaneRuntimeEvents(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  events: Parameters<typeof applyRuntimeEventsToWorkspace>[2],
) {
  if (!events.length) {
    return;
  }
  set((state) => {
    const reduced = applyRuntimeEventsToWorkspace(
      state.workspaceSession,
      state.controlPlane,
      events,
    );
    return {
      workspaceSession: reduced.workspaceSession,
      workspacePatches: [...reduced.patches, ...state.workspacePatches].slice(0, 36),
      controlPlane: reduced.projection,
    };
  });

  const projection = get().controlPlane;
  if (projection.needsCatchUpFrom !== null && projection.sessionId && isTauriRuntime()) {
    const catchUpKey = `${projection.sessionId}:${projection.needsCatchUpFrom}`;
    if (!pendingControlPlaneCatchUps.has(catchUpKey)) {
      pendingControlPlaneCatchUps.add(catchUpKey);
      void getRuntimeEventsAfter({
        sessionId: projection.sessionId,
        afterSequence: projection.needsCatchUpFrom,
        limit: 200,
      })
        .then((catchUp) => {
          applyControlPlaneRuntimeEvents(set, get, catchUp.events);
        })
        .finally(() => {
          pendingControlPlaneCatchUps.delete(catchUpKey);
        });
    }
  }

  if (["succeeded", "failed", "cancelled", "timed_out", "fallback"].includes(projection.phase)) {
    clearStableControlPlaneClientRequestId();
  }
}

function stableControlPlaneClientRequestId(utterance: string) {
  const fingerprint = fingerprintUtterance(utterance);
  try {
    const existing = window.localStorage.getItem(CONTROL_PLANE_PENDING_REQUEST_KEY);
    if (existing) {
      const parsed = JSON.parse(existing) as { fingerprint?: string; clientRequestId?: string };
      if (parsed.fingerprint === fingerprint && parsed.clientRequestId) {
        return parsed.clientRequestId;
      }
    }
    const clientRequestId = crypto.randomUUID();
    window.localStorage.setItem(
      CONTROL_PLANE_PENDING_REQUEST_KEY,
      JSON.stringify({ fingerprint, clientRequestId, createdAt: Date.now() }),
    );
    return clientRequestId;
  } catch {
    return crypto.randomUUID();
  }
}

function clearStableControlPlaneClientRequestId() {
  try {
    window.localStorage.removeItem(CONTROL_PLANE_PENDING_REQUEST_KEY);
  } catch {
    // Storage may be unavailable in tests or hardened browser contexts.
  }
}

function fingerprintUtterance(utterance: string) {
  const normalized = utterance.toLowerCase().replace(/\s+/g, " ").trim();
  let hash = 0xcbf29ce4;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function controlPlaneFailurePatches(command: string, message: string): WorkspacePatch[] {
  const now = Date.now();
  return [
    {
      type: "UPSERT_SURFACE",
      surface: {
        id: "control-plane-command-error",
        kind: "command_error",
        role: "supporting",
        zone: "rightRail",
        status: "active",
        createdAt: now,
        updatedAt: now,
        props: {
          title: "Control plane failed",
          status: "adapter_error",
          command,
          adapter: "control-plane",
          provider: "Rust ControlPlaneService",
          errorKind: "adapter",
          error: message,
          summary: "The migrated control-plane command stopped before any legacy action could run.",
          suggestedNextAction: "Try again after checking the local app state.",
          detail: {
            route: "inbox_triage",
            failClosed: "true",
          },
        } satisfies FoundationSurfaceProps,
      },
    },
  ];
}

function routeFinalVoiceUtterance(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  originalText: string,
  routingText: string,
  refinement: ModelIntentRefinement | null,
  options: RouteOptions = {},
): RouteOutcome {
  const stateBeforeRouting = get();
  const activeObjectiveBeforeRouting = getActiveObjective(stateBeforeRouting.objectives, stateBeforeRouting.activeObjectiveId);
  const foundationCommand = routeFoundationCommand(routingText);
  if (foundationCommand && shouldRunFoundationBeforeWorkspace(routingText, foundationCommand, stateBeforeRouting.workspaceSession, activeObjectiveBeforeRouting)) {
    void get().executeFoundationCommand(routingText, undefined, options);
    return "foundation";
  }

  // Requires a resolvable foundation command: a bare local-context phrase with
  // no command would otherwise dead-end here (and block model re-routing).
  if (!activeObjectiveBeforeRouting && foundationCommand && isLocalContextUtterance(routingText) && !isExplicitEmailDraftUtterance(routingText)) {
    void get().executeFoundationCommand(routingText, undefined, options);
    return "foundation";
  }

  let shouldRefreshAppleContext = false;
  let routedActionResult: RoutedVoiceAction | null = null;
  set((state) => {
    const activeObjective = getActiveObjective(state.objectives, state.activeObjectiveId);
    const objectiveDecision = routeUtteranceToObjectiveFrame(routingText, activeObjective, state.objectives);
    const objectiveUpdate = applyObjectiveRouting(
      state.objectives,
      state.activeObjectiveId,
      objectiveDecision,
      originalText,
    );
    const routedAction = routeVoiceAction(state.workspaceSession, routingText);
    routedActionResult = routedAction;
    shouldRefreshAppleContext = routeRequestsAppleContext(routedAction) || objectiveRequestsAppleContext(objectiveDecision);
    const allPatches = routedActionToPatches(state.workspaceSession, routedAction, originalText);
    // A refinement re-route must not duplicate the already-appended utterance.
    const workspacePatches = options.skipTranscriptCommit
      ? allPatches.filter((patch) => patch.type !== "APPEND_UTTERANCE")
      : allPatches;
    const workspaceSession = applyWorkspacePatches(state.workspaceSession, workspacePatches);
    const nextObjectives = syncObjectiveSurfaceIds(objectiveUpdate.objectives, objectiveUpdate.activeObjectiveId, workspaceSession);
    const relevantContextObjectIds = scoreRelevantContextIds(
      nextObjectives,
      objectiveUpdate.activeObjectiveId,
      state.workObjects,
    );
    const foundationCommandMemory = pendingSendApprovalMemory(
      state.foundationCommandMemory,
      routedAction,
      workspaceSession,
      originalText,
    );
    const nextState: SurfaceState = {
      ...state,
      partialTranscript: "",
      committedTranscript: options.skipTranscriptCommit
        ? state.committedTranscript
        : `${state.committedTranscript} ${originalText}`.trim(),
      transcript: options.skipTranscriptCommit
        ? state.transcript
        : commitTranscript(state.transcript, originalText),
      activeIntent: null,
      workspaceSession,
      workspacePatches: [...workspacePatches, ...state.workspacePatches].slice(0, 36),
      lastRoutedAction: routedAction,
      objectives: nextObjectives,
      activeObjectiveId: objectiveUpdate.activeObjectiveId,
      objectiveHistory: objectiveUpdate.objectiveHistory,
      lastObjectiveRoutingDecision: objectiveDecision,
      relevantContextObjectIds,
      lastApprovalRequired: objectiveDecision.route === "request_approval",
      lastCapabilityAction: plannedCapabilityLabel(nextObjectives, objectiveUpdate.activeObjectiveId),
      debugHudOpen: workspaceSession.debugVisible,
      foundationCommandMemory,
      modelRouting: refinement
        ? { ...state.modelRouting, lastRefinement: refinement }
        : state.modelRouting,
    };

    return nextState;
  });

  if (shouldRefreshAppleContext) {
    void get().refreshAppleContext();
  }

  if (routedActionResult) {
    maybeStartEmailGenerationForAction(set, get, routedActionResult, routingText);
  }

  const outcomeKind = (routedActionResult as RoutedVoiceAction | null)?.kind;
  return outcomeKind && outcomeKind !== "unknown" ? "workspace" : "unknown";
}

/**
 * "Send the email" arms an approval-gated hand-back: on "approve", the draft
 * opens in Apple Mail for the user to review and send themselves (D7).
 * Nothing is ever sent by Adaptive Surface.
 */
function pendingSendApprovalMemory(
  memory: FoundationCommandMemory,
  action: RoutedVoiceAction,
  session: WorkspaceSession,
  utterance: string,
): FoundationCommandMemory {
  if (action.kind !== "complete_task" || action.action !== "send") {
    return memory;
  }

  const surface = session.surfaces.find((item) => item.id === action.targetSurfaceId);
  if (!surface || surface.kind !== "email_draft") {
    return memory;
  }

  const props = surface.props as Partial<EmailDraftSurfaceProps>;
  return {
    ...memory,
    pendingApproval: {
      kind: "open_mail_compose",
      request: {
        to: typeof props.to === "string" && props.to.trim() ? props.to.trim() : null,
        subject: typeof props.subject === "string" ? props.subject : "",
        body: typeof props.body === "string" ? props.body : "",
      },
      utterance,
    },
  };
}

/**
 * Streams a locally generated body into the email surface after the template
 * skeleton rendered. Best-effort: requires the Tauri runtime and a reachable
 * local model; failures leave the deterministic template in place.
 */
function maybeStartEmailGenerationForAction(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  action: RoutedVoiceAction,
  utterance: string,
) {
  if (!isTauriRuntime()) {
    return;
  }
  if (!isGenerationSafeUtterance(utterance)) {
    return;
  }

  const state = get();
  const localModel = state.modelRouting.localModel;
  if (!localModel?.reachable) {
    return;
  }

  let surfaceId: string | null = null;
  let kind: "email_body" | "email_transform" = "email_body";
  let instruction = utterance;

  if (action.kind === "create_new_primary_surface" && action.surfaceKind === "email_draft") {
    surfaceId = state.workspaceSession.surfaces.find((surface) => surface.kind === "email_draft")?.id ?? null;
    kind = "email_body";
    instruction = action.instruction;
  } else if (action.kind === "continue_current_surface" || action.kind === "update_existing_surface") {
    surfaceId = action.targetSurfaceId;
    kind = "email_transform";
    instruction = action.instruction;
  } else if (action.kind === "transform_existing_content") {
    surfaceId = action.targetSurfaceId;
    kind = "email_transform";
    instruction = action.transformation;
  } else {
    return;
  }

  if (!surfaceId || instruction === "collapse") {
    return;
  }
  const surface = state.workspaceSession.surfaces.find((item) => item.id === surfaceId);
  if (!surface || surface.kind !== "email_draft") {
    return;
  }

  const props = surface.props as Partial<EmailDraftSurfaceProps>;
  set({ emailGeneration: { phase: "streaming", error: null } });

  void startEmailGeneration(
    {
      surfaceId,
      kind,
      instruction,
      model: state.settings.localModelId ?? localModel.preferredModel,
      currentBody: typeof props.body === "string" ? props.body : null,
      context: buildEmailGenerationContext(state, utterance),
    },
    {
      applyBody: (targetSurfaceId, body, streaming) =>
        set((current) => ({
          workspaceSession: applyWorkspacePatches(current.workspaceSession, [
            {
              type: "UPDATE_SURFACE",
              surfaceId: targetSurfaceId,
              props: streaming
                ? { body, statusLabel: "Drafting locally…", statusDetail: undefined }
                : { body, statusLabel: undefined, statusDetail: undefined },
            },
          ]),
        })),
      setPhase: (phase, error) =>
        set({
          emailGeneration: {
            phase: phase === "streaming" ? "streaming" : phase === "error" ? "error" : "idle",
            error: error ?? null,
          },
        }),
    },
  );
}

/** Small, bounded context block from already-loaded Apple data (data-fenced upstream). */
function buildEmailGenerationContext(state: SurfaceState, utterance: string): string | null {
  const sections: string[] = [];
  const text = utterance.toLowerCase();

  if (/\b(calendar|availability|schedule|meeting|friday|monday|tuesday|wednesday|thursday|weekend|time)\b/.test(text)) {
    const events = state.appleContext.calendarEvents.slice(0, 3);
    if (events.length) {
      sections.push(
        `Upcoming calendar events:\n${events
          .map((event) => `- ${event.title} (${event.startAt}${event.endAt ? ` to ${event.endAt}` : ""})`)
          .join("\n")}`,
      );
    }
  }

  if (/\bnotes?\b/.test(text)) {
    const notes = state.appleContext.notes.slice(0, 2);
    if (notes.length) {
      sections.push(`Recent notes:\n${notes.map((note) => `- ${note.title}`).join("\n")}`);
    }
  }

  return sections.length ? sections.join("\n\n") : null;
}

function patchSurfaceState(state: SurfaceState, surfaceId: string, patch: SurfacePatch): SurfaceState {
  const draftSurface =
    state.draftSurface?.id === surfaceId && state.draftSurface.blueprint
      ? {
          ...state.draftSurface,
          blueprint: applySurfacePatch(state.draftSurface.blueprint, patch),
        }
      : state.draftSurface;

  const surfaces = state.surfaces.map((surface) =>
    surface.id === surfaceId && surface.blueprint
      ? {
          ...surface,
          blueprint: applySurfacePatch(surface.blueprint, patch),
        }
      : surface,
  );

  return { ...state, draftSurface, surfaces };
}

function patchSurfaceStateWithPatches(state: SurfaceState, surfaceId: string, patches: SurfacePatch[]): SurfaceState {
  const draftSurface =
    state.draftSurface?.id === surfaceId && state.draftSurface.blueprint
      ? {
          ...state.draftSurface,
          blueprint: applySurfacePatches(state.draftSurface.blueprint, patches),
        }
      : state.draftSurface;

  const surfaces = state.surfaces.map((surface) =>
    surface.id === surfaceId && surface.blueprint
      ? {
          ...surface,
          blueprint: applySurfacePatches(surface.blueprint, patches),
        }
      : surface,
  );

  return { ...state, draftSurface, surfaces };
}

function upsertPartialTranscript(transcript: TranscriptEntry[], text: string) {
  const withoutPartial = transcript.filter((entry) => entry.status !== "partial");
  return [{ id: "partial-transcript", text, at: Date.now(), status: "partial" as const }, ...withoutPartial].slice(0, 16);
}

function commitTranscript(transcript: TranscriptEntry[], text: string) {
  const withoutPartial = transcript.filter((entry) => entry.status !== "partial");
  return [{ id: crypto.randomUUID(), text, at: Date.now(), status: "committed" as const }, ...withoutPartial].slice(0, 16);
}

function resetWorkspaceState() {
  return {
    workspaceSession: createInitialWorkspaceSession(),
    workspacePatches: [],
    lastRoutedAction: null,
    activeObjectiveId: null,
    objectives: [],
    objectiveHistory: [],
    lastObjectiveRoutingDecision: null,
    relevantContextObjectIds: [],
    lastCapabilityAction: null,
    lastApprovalRequired: false,
    foundationCommandMemory: {},
    controlPlane: createControlPlaneProjection(),
    emailGeneration: { phase: "idle" as const, error: null },
    debugHudOpen: false,
  };
}

function isExplicitEmailDraftUtterance(text: string) {
  return /\b(draft|write|compose|start).*\b(email|mail|message)\b/i.test(text);
}

function createFoundationLoadingPatches(
  session: WorkspaceSession,
  surfaceKind: string,
  utteranceText: string,
  adapter: string,
  layoutPreference?: "primary" | "supporting" | "temporary",
): WorkspacePatch[] {
  const now = Date.now();
  const layout =
    layoutPreference === "temporary"
      ? { role: "temporary" as const, zone: "bottomDock" as const }
      : assignWorkspaceLayout(
          { kind: surfaceKind as SurfaceInstance["kind"] },
          { makePrimary: layoutPreference === "primary" || (layoutPreference !== "supporting" && shouldCommandBecomePrimary(surfaceKind as SurfaceInstance["kind"])) },
        );
  const surface: SurfaceInstance = {
    id: `foundation-${surfaceKind}`,
    kind: surfaceKind as SurfaceInstance["kind"],
    role: layout.role,
    zone: layout.zone,
    status: "active",
    createdAt: now,
    updatedAt: now,
    props: {
      title: "Loading local context",
      status: "loading",
      command: utteranceText,
      adapter,
      summary: "Calling the local adapter now.",
    },
  };

  return [
    { type: "APPEND_UTTERANCE", utterance: { id: crypto.randomUUID(), text: utteranceText, createdAt: now } },
    { type: "UPSERT_SURFACE", surface },
    ...(surface.role === "primary" ? [{ type: "SET_PRIMARY_SURFACE" as const, surfaceId: surface.id }] : []),
  ];
}

function routeRequestsAppleContext(action: RoutedVoiceAction) {
  if (action.kind === "add_supporting_surface") {
    return action.surfaceKind === "calendar" || action.surfaceKind === "mail" || action.surfaceKind === "notes" || action.surfaceKind === "reminders";
  }

  if (action.kind === "add_multiple_supporting_surfaces") {
    return action.surfaceKinds.some((kind) => kind === "calendar" || kind === "mail" || kind === "notes" || kind === "reminders");
  }

  return false;
}

function objectiveRequestsAppleContext(decision: ObjectiveRoutingDecision) {
  return decision.requestedContext.some((context) => context.source === "calendar" || context.source === "mail" || context.source === "notes");
}

function applyAppleContextBundle(state: SurfaceState, bundle: AppleContextBundle): SurfaceState {
  const appleContext: AppleContextState = {
    calendarEvents: bundle.calendarEvents,
    mailMessages: bundle.mailMessages,
    notes: bundle.notes,
    reminders: bundle.reminders,
    warnings: bundle.warnings,
    lastSyncedAt: bundle.loadedAt,
    loading: false,
    error: null,
  };

  const objects = ingestAppleContextBundle(bundle);
  const workObjects = mergeWorkObjectIndex(state.workObjects, objects);
  const objectives = attachRelevantObjectsToActiveObjective(state.objectives, state.activeObjectiveId, workObjects);

  return {
    ...state,
    appleContext,
    workObjects,
    objectives,
    relevantContextObjectIds: scoreRelevantContextIds(objectives, state.activeObjectiveId, workObjects),
    workspaceSession: updateAppleWorkspaceSurfaces(state.workspaceSession, appleContext, false),
  };
}

function syncObjectiveSurfaceIds(
  objectives: ObjectiveFrame[],
  activeObjectiveId: string | null,
  session: WorkspaceSession,
) {
  if (!activeObjectiveId) {
    return objectives;
  }

  return objectives.map((objective) =>
    objective.id === activeObjectiveId && session.primarySurfaceId
      ? { ...objective, primarySurfaceId: session.primarySurfaceId }
      : objective,
  );
}

function attachRelevantObjectsToActiveObjective(
  objectives: ObjectiveFrame[],
  activeObjectiveId: string | null,
  workObjects: WorkObjectIndex,
) {
  const activeObjective = getActiveObjective(objectives, activeObjectiveId);
  if (!activeObjective) {
    return objectives;
  }

  const result = connectContextToObjective(activeObjective, Object.values(workObjects));
  return objectives.map((objective) => (objective.id === activeObjective.id ? result.objective : objective));
}

function scoreRelevantContextIds(
  objectives: ObjectiveFrame[],
  activeObjectiveId: string | null,
  workObjects: WorkObjectIndex,
) {
  const activeObjective = getActiveObjective(objectives, activeObjectiveId);
  if (!activeObjective) {
    return [];
  }

  return connectContextToObjective(activeObjective, Object.values(workObjects)).relevantObjects
    .map((item) => item.object.id)
    .slice(0, 12);
}

function plannedCapabilityLabel(objectives: ObjectiveFrame[], activeObjectiveId: string | null) {
  const activeObjective = getActiveObjective(objectives, activeObjectiveId);
  return activeObjective?.plannedActions[0]?.capabilityId ?? null;
}

function updateAppleWorkspaceSurfaces(
  session: WorkspaceSession,
  context: AppleContextState,
  loading: boolean,
) {
  const patches: WorkspacePatch[] = [];

  if (session.surfaces.some((surface) => surface.kind === "calendar")) {
    patches.push({
      type: "UPDATE_SURFACE",
      surfaceId: "workspace-calendar",
      props: calendarPropsFromContext(context, loading) as unknown as Record<string, unknown>,
    });
  }

  if (session.surfaces.some((surface) => surface.kind === "mail")) {
    patches.push({
      type: "UPDATE_SURFACE",
      surfaceId: "workspace-mail",
      props: mailPropsFromContext(context, loading) as unknown as Record<string, unknown>,
    });
  }

  if (session.surfaces.some((surface) => surface.kind === "notes")) {
    patches.push({
      type: "UPDATE_SURFACE",
      surfaceId: "workspace-notes",
      props: notesPropsFromContext(context, loading) as unknown as Record<string, unknown>,
    });
  }

  if (session.surfaces.some((surface) => surface.kind === "reminders")) {
    patches.push({
      type: "UPDATE_SURFACE",
      surfaceId: "workspace-reminders",
      props: remindersPropsFromContext(context, loading) as unknown as Record<string, unknown>,
    });
  }

  return patches.length ? applyWorkspacePatches(session, patches) : session;
}

function calendarPropsFromContext(context: AppleContextState, loading: boolean): CalendarPanelProps {
  const warnings = context.warnings
    .filter((warning) => warning.source === "calendar")
    .map((warning) => warning.message);

  return {
    title: "Calendar",
    status: statusFor(context.calendarEvents.length, warnings.length, loading),
    warnings,
    items: context.calendarEvents.map((event) => ({
      id: event.id,
      label: event.title,
      detail: [event.startAt, event.endAt ? `ends ${event.endAt}` : null]
        .filter(Boolean)
        .join(" | "),
      calendarName: event.calendarName,
      location: event.location,
    })),
  };
}

function mailPropsFromContext(context: AppleContextState, loading: boolean): MailPanelProps {
  const warnings = context.warnings
    .filter((warning) => warning.source === "mail")
    .map((warning) => warning.message);

  return {
    title: "Inbox",
    status: statusFor(context.mailMessages.length, warnings.length, loading),
    warnings,
    messages: context.mailMessages.map((message) => ({ ...message })),
  };
}

function notesPropsFromContext(context: AppleContextState, loading: boolean): NotesPanelProps {
  const warnings = context.warnings
    .filter((warning) => warning.source === "notes")
    .map((warning) => warning.message);

  return {
    title: "Recent notes",
    status: statusFor(context.notes.length, warnings.length, loading),
    warnings,
    notes: context.notes.map((note) => ({
      id: note.id,
      title: note.title,
      folder: note.folder,
      modifiedAt: note.modifiedAt ?? note.createdAt,
      excerpt: note.preview ?? "",
    })),
  };
}

function remindersPropsFromContext(context: AppleContextState, loading: boolean): RemindersPanelProps {
  const warnings = context.warnings
    .filter((warning) => warning.source === "reminders")
    .map((warning) => warning.message);

  return {
    title: "Reminders",
    status: statusFor(context.reminders.length, warnings.length, loading),
    warnings,
    reminders: context.reminders.map((reminder) => ({
      id: reminder.id,
      title: reminder.title,
      detail: reminder.listName,
      dueAt: reminder.dueAt,
    })),
  };
}

function statusFor(itemCount: number, warningCount: number, loading: boolean) {
  if (loading) return "loading";
  if (warningCount > 0) return "warning";
  return itemCount > 0 ? "available" : "empty";
}
