import { create } from "zustand";
import {
  buildResumeBrief,
  captureContextCapsule,
  parsePersistableContextCapsuleV1,
  preparePersistableContextCapsuleV1,
  restoreWorkspaceSession,
  type CognitiveOperation,
  type ContextCapsuleV1,
  type PersistableContextCapsuleProjectionHints,
  type ReversibleHistoryEntryV1,
} from "@/context-capsules";
import {
  applyRuntimeEventsToWorkspace,
  createControlPlaneProjection,
  createMockControlPlaneCompletionEvents,
  createMockControlPlaneResponse,
  isAppleMailControlPlaneEvent,
  isAppleMailControlPlaneProjection,
  isMigratedControlPlaneUtterance,
  type ControlPlaneProjection,
} from "@/control-plane/runtime-event-reducer";
import {
  CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
  createWorkflowDependencyInspectionAuthority,
  readWorkflowDependencyMapV1,
  workflowDependencyAuthorityMatches,
} from "@/control-plane/workflow-dependency-map";
import { classifyPartialTranscript } from "@/intent/intent-classifier";
import { buildSurfaceDraft } from "@/intent/surface-draft";
import type { IntentDetection } from "@/intent/types";
import {
  defaultContextSources,
  defaultPersonalFileIndexPath,
  defaultTrustedFileRoots,
} from "@/lib/context-sources";
import {
  assertAppleAppBridgeReadAcknowledged,
  loadAppleContextBundle,
} from "@/lib/context-api";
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
import {
  createInboxNavigatorStatusProps,
  runLocalInboxNavigator,
  selectEmailAssessmentModelId,
} from "@/email-intelligence/run-local-inbox-navigator";
import {
  extractDailyMailTriageIntent,
  type DailyMailTriageIntentV1,
} from "@/email-intelligence/daily-mail-intent";
import {
  MAIL_ACTION_GROUP_COMPARISON_POLICY_REQUIREMENT_ID,
  MAIL_ACTION_GROUP_COMPARISON_REASON,
  MAIL_ACTION_GROUP_COMPARISON_SCAN_REQUIREMENT_ID,
  readValidMailActionGroupComparisonMetadata,
} from "@/email-intelligence/mail-action-group-comparison";
import { initialSurfaces } from "@/lib/surface-fixtures";
import { isTauriRuntime } from "@/lib/tauri";
import {
  isSupportingContextRequest,
  shouldRunFoundationBeforeWorkspace,
} from "@/local-context/context-routing-contract";
import { matchNavigationIntent } from "@/local-context/navigation-intents";
import { isLocalContextUtterance } from "@/local-context/foundation-intent-router";
import {
  selectGenerationModelId,
  selectRoutingModelId,
  selectRoutedUtterance,
  shouldAttemptModelRouting,
} from "@/model-intent/model-intent-routing";
import { isAppleAppReadCommand, runFoundationCommand } from "@/local-context/work-command-runner";
import {
  bindPendingApprovalCommand,
  clearConsumedApprovalSurfacePatches,
  expireUnboundApprovalSurfacePatches,
  isPendingApprovalBoundToCurrentSurface,
} from "@/local-context/approval-binding";
import {
  createApprovalPresentationAcknowledgement,
  isCurrentApprovalPresentationAcknowledgement,
  type ApprovalPresentationAcknowledgementV1,
  type ApprovalPresentationIdentity,
} from "@/local-context/approval-presentation-acknowledgement";
import { routeFoundationCommand } from "@/local-context/work-command-router";
import type {
  FoundationCommand,
  FoundationCommandMemory,
  PendingApproval,
} from "@/local-context/work-command-types";
import { getActiveObjective } from "@/objectives/objective-memory";
import { createPlannedActions } from "@/objectives/objective-registry";
import { applyObjectiveRouting, attachObjectsToObjectiveFrame, createObjectiveFrame } from "@/objectives/objective-reducer";
import { routeUtteranceToObjectiveFrame } from "@/objectives/objective-router";
import type { ObjectiveFrame, ObjectiveRoutingDecision } from "@/objectives/objective-types";
import type { SearchPresentationMode } from "@/surfaces/search/search-view-model";
import {
  PROJECT_CATCHUP_JUDGE_ACTION_AT_MS,
  createProjectCatchUpJudgeFollowUpPatches,
  resolveProjectCatchUpJudgeApprovalPatches,
  updateProjectCatchUpJudgeReplyPatches,
  type ProjectCatchUpApprovalResolutionV1,
} from "@/project-catchup/judge-actions";
import type { ProjectCatchUpReplyFieldV1 } from "@/project-catchup/contracts";
import {
  createFictionalDemoInitialWorkspaceSession,
  createFictionalDemoWorkspaceFrames,
  isProjectCatchUpJudgeMode,
  type ProjectCatchUpDemoFrame,
} from "@/project-catchup/judge-workspace";
import {
  FICTIONAL_DEMO_NOW_MS,
  FICTIONAL_DEMO_REQUEST,
} from "@/project-catchup/fixtures/fictional-demo-project";
import { applySurfacePatch, applySurfacePatches } from "@/surface-engine/patch-reducer";
import {
  readWorkspaceSurfaceSemanticMetadata,
  type DensityMode,
} from "@/surface-compiler";
import { deriveCognitiveGrammarFromWorkflow } from "@/surface-compiler/policies";
import { deriveWorkspaceCompilerWorkflow } from "@/surface-compiler/workspace-adapter";
import type { EmailDashboardSurfacePropsV1 } from "@/surfaces/email-dashboard/email-dashboard-contract";
import { createLatestRequestGuard } from "@/lib/latest-request-guard";
import type { SurfacePatch } from "@/surface-engine/patch-types";
import type { SurfaceSession, SurfaceSessionPatch } from "@/surface-engine/session-manager";
import type { ContextSourceId, IntegrationSettings, StreamStatus, SurfaceConfig } from "@/types/surface";
import type { LocalModelStatus, ModelIntentRefinement, ModelRoutingState } from "@/types/model-intent";
import type { RuntimeEventEnvelope } from "@/types/control-plane";
import type {
  AppleCalendarEvent,
  AppleContextBundle,
  AppleContextWarning,
  AppleMailMessage,
  AppleNotePreview,
  AppleReminder,
} from "@/types/context";
import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";
import {
  resolveWorkspaceVoiceReferent,
  type WorkspaceVoiceReferentResolution,
} from "@/workspace/voice-referent-router";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import {
  applyWorkspaceEmailDraftGenerationBody,
  createWorkspaceEmailDraftFieldPatch,
} from "@/workspace/email-draft-state";
import {
  WORKSPACE_EMAIL_SEND_ACTION_ID,
  readWorkspaceEmailDraftSurfacePropsV1,
  type WorkspaceEmailDraftFieldV1,
} from "@/workspace/email-draft-contract";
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
import {
  loadPersistedIntegrationSettings,
  persistIntegrationSettings,
} from "@/stores/integration-settings-persistence";

const CONTROL_PLANE_PENDING_REQUEST_KEY = "adaptiveSurface.controlPlane.pendingRequest.v1";
const MAIL_COMPARISON_SURFACE_ID = "control-plane-inbox-triage";
const MAIL_COMPARISON_VOICE_CLARIFICATION_SURFACE_ID = "workspace-mail-comparison-voice-clarification";
const pendingControlPlaneCatchUps = new Set<string>();
let latestLocalModelInventoryRequestId: string | null = null;
let latestVoiceFinalGeneration = 0;
const projectCatchUpDemoRuns = createLatestRequestGuard();
const projectCatchUpDemoTimers = new Set<ReturnType<typeof setTimeout>>();

export interface AppleContextRequestToken {
  epoch: number;
  requestId: string;
}

interface AppleMailControlPlaneRequestToken extends AppleContextRequestToken {
  kind: "control_plane_inbox_triage";
}

function beginLocalModelInventoryRequest() {
  const requestId = crypto.randomUUID();
  latestLocalModelInventoryRequestId = requestId;
  return requestId;
}

function isLatestLocalModelInventoryRequest(requestId: string) {
  return latestLocalModelInventoryRequestId === requestId;
}

function createDefaultIntegrationSettings(): IntegrationSettings {
  return {
    appleScriptEnabled: false,
    accessibilityEnabled: false,
    localBackendUrl: "http://127.0.0.1:8000",
    localIntelligencePreset: "precision",
    routingModelId: null,
    generationModelId: null,
    modelIntentRoutingEnabled: true,
    voiceMode: "continuous",
    trustedFileRoots: [...defaultTrustedFileRoots],
    personalFileIndexPath: defaultPersonalFileIndexPath,
    contextSources: defaultContextSources.map((source) => ({ ...source })),
  };
}

function createInitialSettingsForRuntime(): IntegrationSettings {
  const defaults = createDefaultIntegrationSettings();
  return isProjectCatchUpJudgeMode() ? defaults : loadPersistedIntegrationSettings(defaults);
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

interface ContextCapsuleRuntimeSnapshot {
  capsule: ContextCapsuleV1;
  workspaceSession: WorkspaceSession;
  objectives: ObjectiveFrame[];
  activeObjectiveId: string | null;
  objectiveHistory: string[];
  relevantContextObjectIds: string[];
  workObjects: WorkObjectIndex;
  foundationCommandMemory: FoundationCommandMemory;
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
  workspaceGeneration: number;
  surfaceDensity: DensityMode;
  surfaceDensityPreference: DensityMode | null;
  contextCapsules: ContextCapsuleV1[];
  contextCapsuleSnapshots: Record<string, ContextCapsuleRuntimeSnapshot>;
  lastResumedContextCapsuleId: string | null;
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
  foundationCommandRequestId: string | null;
  approvalPresentationAcknowledgement: ApprovalPresentationAcknowledgementV1 | null;
  controlPlane: ControlPlaneProjection;
  draftSurface: SurfaceConfig | null;
  firstPartialLatencyMs: number | null;
  transcript: TranscriptEntry[];
  surfaces: SurfaceConfig[];
  settings: IntegrationSettings;
  appleContext: AppleContextState;
  appleReadEpoch: number;
  appleContextRequestId: string | null;
  appleControlPlaneRequestId: string | null;
  revokedAppleControlPlaneSessionIds: string[];
  setActiveSurface: (surfaceId: string) => void;
  setCommandOpen: (open: boolean) => void;
  setDebugHudOpen: (open: boolean) => void;
  toggleDebugHud: () => void;
  setListening: (listening: boolean) => void;
  setListeningRequested: (listening: boolean) => void;
  toggleListeningRequested: () => void;
  setVoiceRuntime: (runtime: Partial<Pick<SurfaceState, "voiceSupported" | "voiceProvider" | "voiceError">>) => void;
  startProjectCatchUpDemo: (utterance?: string) => boolean;
  runProjectCatchUpJudgeCommand: (text: string) => boolean;
  updateProjectCatchUpReply: (field: ProjectCatchUpReplyFieldV1, value: string) => boolean;
  updateWorkspaceEmailDraftField: (
    surfaceId: string,
    field: WorkspaceEmailDraftFieldV1,
    value: string,
  ) => boolean;
  resolveProjectCatchUpReminderApproval: (
    resolution: ProjectCatchUpApprovalResolutionV1,
  ) => boolean;
  receiveVoicePartial: (text: string, firstPartialLatencyMs?: number | null) => void;
  receiveVoiceFinal: (text: string) => void;
  clearVoiceDraft: () => void;
  clearWorkspace: () => void;
  setSurfaceDensity: (density: DensityMode) => void;
  clearSurfaceDensityPreference: () => void;
  setControlPlaneDependencyInspection: (
    surfaceId: string,
    inspecting: boolean,
  ) => boolean;
  resumeContextCapsule: (capsuleId: string) => boolean;
  createDurableContextCapsuleCheckpoint: () => ContextCapsuleV1 | null;
  readDurableContextCapsuleCaptures: () => ContextCapsuleV1[];
  reconstructDurableContextCapsule: (capsule: ContextCapsuleV1) => boolean;
  reconcileDeletedDurableContextCapsule: (capsuleId: string) => void;
  reconcileClearedDurableContextCapsules: () => void;
  discardContextCapsule: (capsuleId: string) => boolean;
  discardAllContextCapsules: () => void;
  appendTranscript: (text: string) => void;
  applyBlueprintPatch: (surfaceId: string, patch: SurfacePatch) => void;
  applyBlueprintPatches: (surfaceId: string, patches: SurfacePatch[]) => void;
  applyPatchToActiveDraft: (patch: SurfacePatch) => void;
  setFocusedNode: (surfaceId: string, nodeId: string) => void;
  setSelectedNode: (surfaceId: string, nodeId: string) => void;
  updateStreamStatus: (surfaceId: string, status: StreamStatus) => void;
  updateSettings: (settings: Partial<IntegrationSettings>) => void;
  beginAppleContextRequest: () => AppleContextRequestToken | null;
  isAppleContextRequestCurrent: (token: AppleContextRequestToken) => boolean;
  setAppleContextBundle: (bundle: AppleContextBundle, token: AppleContextRequestToken) => void;
  refreshAppleContext: () => Promise<void>;
  clearAppleContextError: () => void;
  setSearchPresentationModeOverride: (key: string, mode: SearchPresentationMode) => void;
  refreshLocalModelStatus: () => Promise<void>;
  ingestWorkObjects: (objects: WorkObject[]) => void;
  createObjectiveFromVoice: (text: string) => ObjectiveFrame;
  updateObjectiveFromVoice: (text: string) => void;
  routeUtteranceToObjective: (text: string) => ObjectiveRoutingDecision;
  attachObjectsToObjective: (objectIds: string[], objectiveId: string) => void;
  selectMailComparisonAlternative: (alternativeId: string) => boolean;
  completeObjective: (objectiveId: string) => void;
  pauseObjective: (objectiveId: string) => void;
  switchToObjective: (objectiveId: string) => void;
  acknowledgeApprovalPresentation: (identity: ApprovalPresentationIdentity) => boolean;
  executeFoundationCommand: (
    text: string,
    layoutPreference?: FoundationCommand["layoutPreference"],
    options?: { skipTranscriptCommit?: boolean },
  ) => Promise<void>;
  receiveControlPlaneRuntimeEvents: (events: RuntimeEventEnvelope[]) => void;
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
  workspaceSession: createInitialWorkspaceSessionForRuntime(),
  workspacePatches: [],
  workspaceGeneration: 0,
  surfaceDensity: "standard",
  surfaceDensityPreference: null,
  contextCapsules: [],
  contextCapsuleSnapshots: {},
  lastResumedContextCapsuleId: null,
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
    statusChecking: false,
    statusRequestId: null,
    localModel: null,
    lastRefinement: null,
    lastError: null,
  },
  emailGeneration: { phase: "idle", error: null },
  searchPresentationModeOverrides: {},
  foundationCommandMemory: {},
  foundationCommandRequestId: null,
  approvalPresentationAcknowledgement: null,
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
  appleReadEpoch: 0,
  appleContextRequestId: null,
  appleControlPlaneRequestId: null,
  revokedAppleControlPlaneSessionIds: [],
  settings: createInitialSettingsForRuntime(),
  setActiveSurface: (surfaceId) => {
    cancelProjectCatchUpDemoRun();
    set((state) => {
      const leavingWorkspace = surfaceId !== "blank" && state.workspaceSession.surfaces.length > 0;
      return {
        activeSurfaceId: surfaceId,
        commandOpen: false,
        appleControlPlaneRequestId: null,
        workspaceGeneration: leavingWorkspace
          ? state.workspaceGeneration + 1
          : state.workspaceGeneration,
        ...(leavingWorkspace ? captureActiveContext(state, "Opened another surface") : {}),
        ...(leavingWorkspace ? resetWorkspaceState() : {}),
      };
    });
  },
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
  startProjectCatchUpDemo: (utterance = FICTIONAL_DEMO_REQUEST.rawUtterance) => {
    const frames = createFictionalDemoWorkspaceFrames(utterance);
    const initialFrame = frames?.[0];
    if (!frames || !initialFrame) {
      return false;
    }

    get().clearWorkspace();
    const runToken = projectCatchUpDemoRuns.begin();
    set({
      activeSurfaceId: "blank",
      commandOpen: false,
      partialTranscript: "",
      committedTranscript: utterance,
      transcript: [
        {
          id: "transcript:project-catchup-demo",
          text: utterance,
          at: FICTIONAL_DEMO_NOW_MS,
          status: "committed",
        },
      ],
      workspaceSession: initialFrame.session,
      workspacePatches: [],
      lastCapabilityAction: `in-memory-fixture:${initialFrame.phase}`,
      lastApprovalRequired: false,
    });
    scheduleProjectCatchUpDemoFrames(set, runToken, frames.slice(1));
    return true;
  },
  runProjectCatchUpJudgeCommand: (text) => {
    if (!isProjectCatchUpJudgeMode()) {
      return false;
    }
    if (get().startProjectCatchUpDemo(text)) {
      return true;
    }

    const transition = createProjectCatchUpJudgeFollowUpPatches(
      get().workspaceSession,
      text,
    );
    if (!transition.ok) {
      return false;
    }

    cancelProjectCatchUpDemoRun();
    set((state) => ({
      activeSurfaceId: "blank",
      commandOpen: false,
      partialTranscript: "",
      committedTranscript: text,
      transcript: [
        {
          id: "transcript:project-catchup-demo:follow-up",
          text,
          at: PROJECT_CATCHUP_JUDGE_ACTION_AT_MS,
          status: "committed" as const,
        },
        ...state.transcript.filter((entry) => entry.id !== "transcript:project-catchup-demo:follow-up"),
      ].slice(0, 16),
      workspaceSession: applyWorkspacePatches(state.workspaceSession, transition.patches),
      workspacePatches: transition.patches,
      lastCapabilityAction: "in-memory-fixture:action-preview",
      lastApprovalRequired: true,
    }));
    return true;
  },
  updateProjectCatchUpReply: (field, value) => {
    if (!isProjectCatchUpJudgeMode()) {
      return false;
    }
    const transition = updateProjectCatchUpJudgeReplyPatches(
      get().workspaceSession,
      field,
      value,
    );
    if (!transition.ok) {
      return false;
    }

    set((state) => ({
      workspaceSession: applyWorkspacePatches(state.workspaceSession, transition.patches),
      workspacePatches: transition.patches,
      lastCapabilityAction: "in-memory-fixture:reply-edit",
    }));
    return true;
  },
  updateWorkspaceEmailDraftField: (surfaceId, field, value) => {
    const current = get();
    const surface = current.workspaceSession.surfaces.find(
      (candidate) => candidate.id === surfaceId,
    );
    const activeObjective = getActiveObjective(
      current.objectives,
      current.activeObjectiveId,
    );
    if (
      !surface
      || current.workspaceSession.primarySurfaceId !== surfaceId
      || activeObjective?.status === "needs_approval"
      || current.foundationCommandMemory.pendingApproval?.referentId === surfaceId
    ) {
      return false;
    }
    const patch = createWorkspaceEmailDraftFieldPatch(surface, field, value);
    if (patch === null) {
      return false;
    }

    set((state) => ({
      workspaceSession: applyWorkspacePatches(state.workspaceSession, [patch]),
      workspacePatches: [patch, ...state.workspacePatches].slice(0, 36),
    }));
    return true;
  },
  acknowledgeApprovalPresentation: (identity) => {
    const current = get();
    const acknowledgement = createApprovalPresentationAcknowledgement(
      identity,
      current.foundationCommandMemory.pendingApproval,
      current.workspaceSession,
      current.workspaceGeneration,
    );
    if (!acknowledgement) {
      return false;
    }
    const existing = current.approvalPresentationAcknowledgement;
    if (
      existing?.schemaVersion === acknowledgement.schemaVersion
      && existing.workspaceGeneration === acknowledgement.workspaceGeneration
      && existing.workspaceSessionId === acknowledgement.workspaceSessionId
      && existing.actionId === acknowledgement.actionId
      && existing.referentId === acknowledgement.referentId
      && existing.controlSurfaceId === acknowledgement.controlSurfaceId
      && existing.previewRevision === acknowledgement.previewRevision
    ) {
      return true;
    }
    set({ approvalPresentationAcknowledgement: acknowledgement });
    return true;
  },
  resolveProjectCatchUpReminderApproval: (resolution) => {
    if (!isProjectCatchUpJudgeMode()) {
      return false;
    }
    const transition = resolveProjectCatchUpJudgeApprovalPatches(
      get().workspaceSession,
      resolution,
    );
    if (!transition.ok) {
      return false;
    }

    set((state) => ({
      workspaceSession: applyWorkspacePatches(state.workspaceSession, transition.patches),
      workspacePatches: transition.patches,
      lastCapabilityAction: resolution.decision === "approve"
        ? "in-memory-fixture:approval-simulated"
        : "in-memory-fixture:approval-denied",
      lastApprovalRequired: false,
    }));
    return true;
  },
  receiveVoicePartial: (text, firstPartialLatencyMs = null) => {
    if (!isProjectCatchUpJudgeMode()) {
      cancelProjectCatchUpDemoRun();
    }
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
    });
  },
  receiveVoiceFinal: (text) => {
    const judgeMode = isProjectCatchUpJudgeMode();
    if (!judgeMode) {
      cancelProjectCatchUpDemoRun();
    }

    const voiceFinalGeneration = ++latestVoiceFinalGeneration;
    // Every final utterance supersedes any older unknown-rescue request,
    // including when this utterance is handled deterministically and never
    // starts another model call.
    set((state) => ({
      modelRouting: state.modelRouting.phase === "routing" || state.modelRouting.requestId
        ? { ...state.modelRouting, phase: "idle", requestId: null }
        : state.modelRouting,
      appleControlPlaneRequestId: null,
    }));

    if (/\b(clear|reset)\s+(the\s+)?workspace\b/i.test(text)) {
      if (judgeMode) {
        get().startProjectCatchUpDemo();
      } else {
        get().clearWorkspace();
      }
      return;
    }

    if (judgeMode) {
      get().runProjectCatchUpJudgeCommand(text);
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
    const routeOutcome = routeFinalVoiceThroughControlPlane(set, get, text, text, null, {
      voiceFinalGeneration,
    });

    if (shouldAttemptModelRouting(get().settings, isTauriRuntime())) {
      void refineFinalVoiceInBackground(
        set,
        get,
        text,
        intentTitleBeforeRouting,
        intentKindBeforeRouting,
        routeOutcome,
        voiceFinalGeneration,
      );
    }
  },
  clearVoiceDraft: () => {
    cancelProjectCatchUpDemoRun();
    set((state) => ({
      ...captureActiveContext(state, "Voice workspace cleared"),
      activeSurfaceId: "blank",
      partialTranscript: "",
      committedTranscript: "",
      activeIntent: null,
      activeSession: null,
      emittedPatches: [],
      draftSurface: null,
      firstPartialLatencyMs: null,
      workspaceGeneration: state.workspaceGeneration + 1,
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
      foundationCommandRequestId: null,
      controlPlane: createControlPlaneProjection(),
      modelRouting: { ...state.modelRouting, phase: "idle", requestId: null },
      emailGeneration: { phase: "idle", error: null },
      searchPresentationModeOverrides: {},
      debugHudOpen: false,
      appleControlPlaneRequestId: null,
    }));
  },
  clearWorkspace: () => {
    cancelProjectCatchUpDemoRun();
    set((state) => ({
      ...captureActiveContext(state, "Workspace cleared"),
      activeSurfaceId: "blank",
      partialTranscript: "",
      committedTranscript: "",
      activeIntent: null,
      activeSession: null,
      emittedPatches: [],
      draftSurface: null,
      firstPartialLatencyMs: null,
      workspaceGeneration: state.workspaceGeneration + 1,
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
      foundationCommandRequestId: null,
      controlPlane: createControlPlaneProjection(),
      modelRouting: { ...state.modelRouting, phase: "idle", requestId: null },
      emailGeneration: { phase: "idle", error: null },
      searchPresentationModeOverrides: {},
      transcript: commitTranscript(state.transcript, "clear workspace"),
      appleControlPlaneRequestId: null,
    }));
  },
  setSurfaceDensity: (surfaceDensity) => set({
    surfaceDensity,
    surfaceDensityPreference: surfaceDensity,
  }),
  clearSurfaceDensityPreference: () => set({
    surfaceDensityPreference: null,
  }),
  setControlPlaneDependencyInspection: (surfaceId, inspecting) => {
    const current = get();
    const map = readWorkflowDependencyMapV1(
      current.controlPlane.workflowDependencyMap,
    );
    const surface = current.workspaceSession.surfaces.find((candidate) => (
      candidate.id === surfaceId
    ));
    if (
      map === null
      || surfaceId !== CONTROL_PLANE_DEPENDENCY_SURFACE_ID
      || current.workspaceSession.primarySurfaceId !== surfaceId
      || surface?.status !== "active"
      || !workflowDependencyAuthorityMatches(map, {
        sessionId: current.controlPlane.sessionId ?? "",
        objectiveId: current.controlPlane.objectiveId ?? "",
        graphId: current.controlPlane.graphId,
        planRevision: current.controlPlane.planRevision,
      })
    ) {
      return false;
    }
    const authority = createWorkflowDependencyInspectionAuthority(map);
    if (authority === null) return false;

    set((state) => ({
      controlPlane: {
        ...state.controlPlane,
        dependencyInspectionAuthority: inspecting ? authority : null,
      },
    }));
    return true;
  },
  resumeContextCapsule: (capsuleId) => {
    const current = get();
    const snapshot = current.contextCapsuleSnapshots[capsuleId];
    if (!snapshot) {
      return false;
    }

    cancelProjectCatchUpDemoRun();
    const restoredWorkObjects = structuredClone(snapshot.workObjects);
    const restoredCommandMemory = structuredClone(snapshot.foundationCommandMemory);
    const candidatePendingApproval = restoredCommandMemory.pendingApproval;
    const restoredPendingApproval = candidatePendingApproval
      && isPendingApprovalBoundToCurrentSurface(candidatePendingApproval, snapshot.workspaceSession)
      ? candidatePendingApproval
      : undefined;
    const approvalExpiryPatches = expireUnboundApprovalSurfacePatches(
      snapshot.workspaceSession,
      restoredPendingApproval,
    );
    const approvalPreviewExpired = !restoredPendingApproval && (
      Boolean(candidatePendingApproval)
      || snapshot.capsule.continuity.pendingApprovalIds.length > 0
      || approvalExpiryPatches.length > 0
    );
    const { pendingApproval: _discardedPendingApproval, ...restoredReferentMemory } = restoredCommandMemory;
    void _discardedPendingApproval;
    const foundationCommandMemory: FoundationCommandMemory = restoredPendingApproval
      ? { ...restoredReferentMemory, pendingApproval: restoredPendingApproval }
      : restoredReferentMemory;
    const resumeBrief = buildResumeBrief(snapshot.capsule, approvalPreviewExpired
      ? {
          sinceThen: "The saved approval preview expired",
          next: "Request a fresh approval preview",
        }
      : undefined);
    const restoredWorkspaceSession = applyWorkspacePatches(
      snapshot.workspaceSession,
      approvalExpiryPatches,
    );
    const restoredObjectives = syncEmailApprovalObjective(
      restoreContextCapsuleObjectives(
        snapshot.objectives,
        restoredWorkObjects,
        restoredWorkspaceSession,
      ),
      snapshot.activeObjectiveId,
      restoredWorkspaceSession,
      foundationCommandMemory,
    );
    const capturedCurrent = captureActiveContext(current, "Switched to a preserved context");
    const capturedCapsules = capturedCurrent.contextCapsules ?? current.contextCapsules;
    const contextCapsules = capturedCapsules.some((capsule) => capsule.id === capsuleId)
      ? capturedCapsules
      : [...capturedCapsules.slice(0, 7), snapshot.capsule];
    const capturedSnapshots = capturedCurrent.contextCapsuleSnapshots ?? current.contextCapsuleSnapshots;
    const retainedIds = new Set(contextCapsules.map((capsule) => capsule.id));
    const contextCapsuleSnapshots = Object.fromEntries(
      Object.entries({
        ...capturedSnapshots,
        [capsuleId]: snapshot,
      }).filter(([id]) => retainedIds.has(id)),
    );
    set({
      contextCapsules,
      contextCapsuleSnapshots,
      activeSurfaceId: "blank",
      commandOpen: false,
      partialTranscript: "",
      activeIntent: null,
      draftSurface: null,
      workspaceGeneration: current.workspaceGeneration + 1,
      workspaceSession: {
        ...restoredWorkspaceSession,
        active: restoredWorkspaceSession.surfaces.length > 0,
        recentContext: {
          ...restoredWorkspaceSession.recentContext,
          contextResumeBrief: resumeBrief,
          surfaceContinuity: {
            operation: "Orient",
            latestChange: resumeBrief.sinceThen.replace(/^Since then:\s*/, ""),
            morphReason: "A preserved Context Capsule was restored",
          },
        },
      },
      workspacePatches: [],
      objectives: restoredObjectives,
      activeObjectiveId: snapshot.activeObjectiveId,
      objectiveHistory: snapshot.objectiveHistory,
      workObjects: restoredWorkObjects,
      relevantContextObjectIds: snapshot.relevantContextObjectIds.filter((id) => (
        restoredWorkObjects[id] !== undefined
      )),
      foundationCommandMemory,
      foundationCommandRequestId: null,
      lastResumedContextCapsuleId: capsuleId,
      lastCapabilityAction: "context-capsule:restored-in-memory",
      lastApprovalRequired: restoredPendingApproval !== undefined,
    });
    return true;
  },
  createDurableContextCapsuleCheckpoint: () => {
    const current = get();
    const capsule = createPrivacyBoundedContextCapsule(current, {
      capturedAt: Date.now(),
      capsuleId: durableContextCapsuleCheckpointId(current.workspaceSession.id),
    });
    if (capsule === null) return null;
    const objective = getActiveObjective(current.objectives, current.activeObjectiveId);
    return preparePersistableContextCapsuleV1(capsule, {
      objectiveKind: objective?.kind ?? null,
      contextSources: objective?.requiredContext.map((requirement) => requirement.source) ?? [],
      ...durableCompilerProjectionHints(current.workspaceSession, objective),
    });
  },
  readDurableContextCapsuleCaptures: () => {
    const current = get();
    return current.contextCapsules.map((capsule) => (
      prepareStoredContextCapsuleForDurablePersistence(current, capsule)
    ));
  },
  reconstructDurableContextCapsule: (candidate) => {
    let capsule: ContextCapsuleV1;
    try {
      capsule = parsePersistableContextCapsuleV1(candidate);
    } catch {
      return false;
    }

    const restoredWorkspaceSession = restoreWorkspaceSession(capsule);
    if (restoredWorkspaceSession.surfaces.length === 0) {
      return false;
    }

    cancelProjectCatchUpDemoRun();
    const current = get();
    const resumeBrief = buildResumeBrief(capsule, {
      sinceThen: "Saved context was reopened; source freshness has not yet been checked",
      next: capsule.taskIdentity?.resumeMode === "orientation_requires_refresh"
        || capsule.continuity.sourceReferences.length > 0
        ? "Refresh permitted sources before continuing"
        : undefined,
    });
    const capturedCurrent = captureActiveContext(current, "Opened saved context");
    const capturedCapsules = capturedCurrent.contextCapsules ?? current.contextCapsules;
    const contextCapsules = [
      capsule,
      ...capturedCapsules.filter((item) => item.id !== capsule.id),
    ].slice(0, 8);
    const retainedIds = new Set(contextCapsules.map((item) => item.id));
    const capturedSnapshots = capturedCurrent.contextCapsuleSnapshots
      ?? current.contextCapsuleSnapshots;
    const contextCapsuleSnapshots = Object.fromEntries(
      Object.entries(capturedSnapshots).filter(([id]) => (
        id !== capsule.id && retainedIds.has(id)
      )),
    );

    set({
      activeSurfaceId: "blank",
      commandOpen: false,
      partialTranscript: "",
      activeIntent: null,
      draftSurface: null,
      workspaceGeneration: current.workspaceGeneration + 1,
      workspaceSession: {
        ...restoredWorkspaceSession,
        active: true,
        recentContext: {
          contextResumeBrief: resumeBrief,
          surfaceContinuity: {
            operation: "Orient",
            latestChange: "Saved semantic context reopened; sources still need refresh",
            morphReason: "A cross-launch Context Capsule was reconstructed safely",
          },
        },
      },
      workspacePatches: [],
      contextCapsules,
      contextCapsuleSnapshots,
      lastResumedContextCapsuleId: capsule.id,
      objectives: [],
      activeObjectiveId: null,
      objectiveHistory: [],
      lastObjectiveRoutingDecision: null,
      workObjects: {},
      relevantContextObjectIds: [],
      foundationCommandMemory: {},
      foundationCommandRequestId: null,
      approvalPresentationAcknowledgement: null,
      controlPlane: createControlPlaneProjection(),
      emailGeneration: { phase: "idle", error: null },
      lastRoutedAction: null,
      lastCapabilityAction: "context-capsule:restored-durable-semantic",
      lastApprovalRequired: false,
    });
    return true;
  },
  reconcileDeletedDurableContextCapsule: (capsuleId) => set((state) => {
    const removedRawIds = new Set(
      state.contextCapsules.flatMap((capsule) => {
        if (capsule.id === capsuleId) return [capsule.id];
        try {
          return prepareStoredContextCapsuleForDurablePersistence(state, capsule).id === capsuleId
            ? [capsule.id]
            : [];
        } catch {
          return [];
        }
      }),
    );
    removedRawIds.add(capsuleId);
    const contextCapsuleSnapshots = Object.fromEntries(
      Object.entries(state.contextCapsuleSnapshots).filter(([id]) => !removedRawIds.has(id)),
    );
    return {
      contextCapsules: state.contextCapsules.filter((capsule) => !removedRawIds.has(capsule.id)),
      contextCapsuleSnapshots,
      lastResumedContextCapsuleId: state.lastResumedContextCapsuleId !== null
        && removedRawIds.has(state.lastResumedContextCapsuleId)
        ? null
        : state.lastResumedContextCapsuleId,
    };
  }),
  reconcileClearedDurableContextCapsules: () => set(emptyContextCapsuleState()),
  discardContextCapsule: (capsuleId) => {
    const current = get();
    if (!current.contextCapsuleSnapshots[capsuleId]) {
      return false;
    }
    const { [capsuleId]: _discarded, ...contextCapsuleSnapshots } = current.contextCapsuleSnapshots;
    void _discarded;
    set({
      contextCapsules: current.contextCapsules.filter((capsule) => capsule.id !== capsuleId),
      contextCapsuleSnapshots,
      lastResumedContextCapsuleId: current.lastResumedContextCapsuleId === capsuleId
        ? null
        : current.lastResumedContextCapsuleId,
    });
    return true;
  },
  discardAllContextCapsules: () => set(emptyContextCapsuleState()),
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
      persistIntegrationSettings(next);
      const routingSettingsChanged = didRoutingSettingsChange(state.settings, next);
      const contextAccessNarrowing = getContextAccessNarrowing(state.settings, next);
      const modelRouting = routingSettingsChanged
        ? {
            ...state.modelRouting,
            enabled: next.modelIntentRoutingEnabled,
            phase: "idle" as const,
            requestId: null,
            lastError: null,
          }
        : state.modelRouting;
      const contextSanitization = didContextAccessNarrow(contextAccessNarrowing)
        ? removeRevokedContextState(state, contextAccessNarrowing)
        : {};
      const contextSanitizedState = { ...state, ...contextSanitization };
      if (settings.appleScriptEnabled === false) {
        return {
          settings: next,
          modelRouting,
          appleReadEpoch: state.appleReadEpoch + 1,
          appleContextRequestId: null,
          appleControlPlaneRequestId: null,
          ...removeAppleDerivedState(contextSanitizedState),
          ...emptyContextCapsuleState(),
        };
      }
      return {
        settings: next,
        modelRouting,
        ...(didContextAccessNarrow(contextAccessNarrowing)
          ? {
              ...contextSanitization,
              ...emptyContextCapsuleState(),
            }
          : {}),
      };
    }),
  beginAppleContextRequest: () => {
    const state = get();
    if (!state.settings.appleScriptEnabled) {
      return null;
    }
    const token = { epoch: state.appleReadEpoch, requestId: crypto.randomUUID() };
    set({ appleContextRequestId: token.requestId });
    return token;
  },
  isAppleContextRequestCurrent: (token) => isAppleContextRequestCurrent(get(), token),
  setAppleContextBundle: (bundle, token) =>
    set((state) => isAppleContextRequestCurrent(state, token)
      ? applyAppleContextBundle(state, bundle)
      : state),
  refreshAppleContext: async () => {
    const token = get().beginAppleContextRequest();
    if (!token) {
      return;
    }
    set((state) => ({
      appleContext: { ...state.appleContext, loading: true, error: null },
      workspaceSession: updateAppleWorkspaceSurfaces(state.workspaceSession, state.appleContext, true),
    }));

    try {
      const bundle = await loadAppleContextBundle();
      get().setAppleContextBundle(bundle, token);
    } catch (error) {
      if (!get().isAppleContextRequestCurrent(token)) {
        return;
      }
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
    const statusRequestId = beginLocalModelInventoryRequest();
    set((state) => ({
      modelRouting: {
        ...state.modelRouting,
        statusChecking: true,
        statusRequestId,
      },
    }));
    try {
      const localModel = await loadLocalModelStatus();
      set((state) => state.modelRouting.statusRequestId === statusRequestId
        ? {
            modelRouting: {
              ...state.modelRouting,
              statusChecking: false,
              statusRequestId: null,
              localModel: isLatestLocalModelInventoryRequest(statusRequestId)
                ? localModel
                : state.modelRouting.localModel,
            },
          }
        : state);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to inspect the local model server.";
      set((state) => state.modelRouting.statusRequestId === statusRequestId
        ? {
            modelRouting: {
              ...state.modelRouting,
              statusChecking: false,
              statusRequestId: null,
              localModel: isLatestLocalModelInventoryRequest(statusRequestId)
                ? { ...defaultLocalModelStatus, message }
                : state.modelRouting.localModel,
            },
          }
        : state);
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
      ...(state.activeObjectiveId
        ? captureActiveContext(state, "Started a new objective")
        : {}),
      workspaceGeneration: state.workspaceGeneration + 1,
      foundationCommandRequestId: null,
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
  selectMailComparisonAlternative: (alternativeId) => {
    const state = get();
    const activeObjective = getActiveObjective(state.objectives, state.activeObjectiveId);
    const surface = state.workspaceSession.surfaces.find((item) => (
      item.id === MAIL_COMPARISON_SURFACE_ID && item.kind === "email_dashboard"
    ));
    if (
      activeObjective?.kind !== "compare_mail_action_groups"
      || !surface
    ) {
      return false;
    }
    const semanticMetadata = readValidMailActionGroupComparisonMetadata(surface.props);
    if (semanticMetadata === null) {
      return false;
    }
    const alternativeIds = new Set(
      semanticMetadata.comparison!.alternatives.map((alternative) => alternative.id),
    );
    if (!alternativeIds.has(alternativeId)) {
      return false;
    }

    set((current) => ({
      objectives: current.objectives.map((objective) => (
        objective.id === activeObjective.id && objective.kind === "compare_mail_action_groups"
          ? {
              ...objective,
              activeObjectIds: [
                ...objective.activeObjectIds.filter((id) => !alternativeIds.has(id)),
                alternativeId,
              ],
              updatedAt: Date.now(),
            }
          : objective
      )),
    }));
    return true;
  },
  completeObjective: (objectiveId) =>
    set((state) => ({
      ...(state.activeObjectiveId === objectiveId
        ? captureActiveContext(state, "Objective completed")
        : {}),
      objectives: state.objectives.map((objective) =>
        objective.id === objectiveId ? { ...objective, status: "completed", updatedAt: Date.now() } : objective,
      ),
      activeObjectiveId: state.activeObjectiveId === objectiveId ? null : state.activeObjectiveId,
      foundationCommandRequestId: state.activeObjectiveId === objectiveId
        ? null
        : state.foundationCommandRequestId,
    })),
  pauseObjective: (objectiveId) =>
    set((state) => ({
      ...captureActiveContext(state, "Objective paused"),
      objectives: state.objectives.map((objective) =>
        objective.id === objectiveId ? { ...objective, status: "paused", updatedAt: Date.now() } : objective,
      ),
      activeObjectiveId: state.activeObjectiveId === objectiveId ? null : state.activeObjectiveId,
      foundationCommandRequestId: state.activeObjectiveId === objectiveId
        ? null
        : state.foundationCommandRequestId,
    })),
  switchToObjective: (objectiveId) =>
    set((state) => ({
      ...captureActiveContext(state, "Switched objectives"),
      workspaceGeneration: state.workspaceGeneration + 1,
      foundationCommandRequestId: null,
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
    const routedCommand = routeFoundationCommand(text);
    if (!routedCommand) {
      return;
    }
    const originState = get();
    const foundationCommandRequestId = crypto.randomUUID();
    const origin = {
      requestId: foundationCommandRequestId,
      workspaceGeneration: originState.workspaceGeneration,
      workspaceSessionId: originState.workspaceSession.id,
      activeObjectiveId: originState.activeObjectiveId,
    };
    const command = bindPendingApprovalCommand(
      routedCommand,
      originState.foundationCommandMemory.pendingApproval,
    );
    command.layoutPreference = layoutPreference;
    const appleReadEpoch = originState.appleReadEpoch;
    const appleReadCommand = isAppleAppReadCommand(command);
    const appleReadStartedEnabled = originState.settings.appleScriptEnabled;

    set((state) => {
      const allLoadingPatches = createFoundationLoadingPatches(
        state.workspaceSession,
        command.surfaceKind,
        text,
        command.adapter,
        command.layoutPreference,
        isAppleAppReadCommand(command) && !state.settings.appleScriptEnabled,
        command.kind === "approve_pending_action",
      );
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
        foundationCommandRequestId,
      };
    });

    const current = get();
    const consumedApprovalCandidate = command.kind === "approve_pending_action"
      || command.kind === "cancel_pending_action"
      ? current.foundationCommandMemory.pendingApproval
      : undefined;
    const consumedApprovalWasCurrent = consumedApprovalCandidate
      ? isPendingApprovalBoundToCurrentSurface(consumedApprovalCandidate, current.workspaceSession)
      : false;
    const result = await runFoundationCommand(command, current.workspaceSession, current.foundationCommandMemory, {
      appleAppBridgeEnabled: current.settings.appleScriptEnabled,
      generationModelId: selectEmailAssessmentModelId(
        current.modelRouting.localModel,
        current.settings.generationModelId ?? "qwen3.5:27b",
      ),
      approvalPresentation: {
        workspaceGeneration: current.workspaceGeneration,
        acknowledgement: current.approvalPresentationAcknowledgement,
      },
    });
    if (!isCurrentFoundationCommandOrigin(get(), origin)) {
      return;
    }
    if (
      appleReadCommand && appleReadStartedEnabled &&
      (!get().settings.appleScriptEnabled || get().appleReadEpoch !== appleReadEpoch)
    ) {
      set((state) => state.foundationCommandRequestId === foundationCommandRequestId
        ? { foundationCommandRequestId: null }
        : state);
      return;
    }
    set((state) => {
      if (!isCurrentFoundationCommandOrigin(state, origin)) {
        return state;
      }
      const consumedApproval = consumedApprovalCandidate && !result.memory.pendingApproval
        ? consumedApprovalCandidate
        : undefined;
      const approvalCompletionPatches = consumedApproval
        ? clearConsumedApprovalSurfacePatches(
            consumedApproval,
            state.workspaceSession,
            command.kind === "cancel_pending_action"
              ? "canceled"
              : consumedApprovalWasCurrent
                ? "approved"
                : "expired",
          )
        : [];
      const appliedPatches = [...approvalCompletionPatches, ...result.patches];
      const workspaceSession = applyWorkspacePatches(state.workspaceSession, appliedPatches);
      const objectives = syncEmailApprovalObjective(
        state.objectives,
        state.activeObjectiveId,
        workspaceSession,
        result.memory,
      );
      return {
        foundationCommandMemory: result.memory,
        foundationCommandRequestId: null,
        contextCapsuleSnapshots: invalidateConsumedApprovalSnapshots(
          state.contextCapsuleSnapshots,
          consumedApproval,
        ),
        workspaceSession,
        workspacePatches: [...appliedPatches, ...state.workspacePatches].slice(0, 36),
        objectives,
        lastApprovalRequired: result.memory.pendingApproval !== undefined,
      };
    });
  },
  receiveControlPlaneRuntimeEvents: (events) => {
    applyControlPlaneRuntimeEvents(set, get, events);
  },
}));

// Presentation acknowledgement is intentionally ephemeral. Revalidate after
// every store transition so content changes, approval replacement or
// consumption, surface removal, and workspace generation/session changes
// synchronously revoke stale authority without entering Context Capsules.
useSurfaceStore.subscribe((state) => {
  const acknowledgement = state.approvalPresentationAcknowledgement;
  if (!acknowledgement) {
    return;
  }
  const pending = state.foundationCommandMemory.pendingApproval;
  if (
    !pending
    || !isCurrentApprovalPresentationAcknowledgement(
      {
        workspaceGeneration: state.workspaceGeneration,
        acknowledgement,
      },
      pending,
      state.workspaceSession,
    )
  ) {
    useSurfaceStore.setState({ approvalPresentationAcknowledgement: null });
  }
});

interface FoundationCommandOrigin {
  requestId: string;
  workspaceGeneration: number;
  workspaceSessionId: string;
  activeObjectiveId: string | null;
}

function isCurrentFoundationCommandOrigin(
  state: Pick<
    SurfaceState,
    "foundationCommandRequestId" | "workspaceGeneration" | "workspaceSession" | "activeObjectiveId"
  >,
  origin: FoundationCommandOrigin,
) {
  return state.foundationCommandRequestId === origin.requestId
    && state.workspaceGeneration === origin.workspaceGeneration
    && state.workspaceSession.id === origin.workspaceSessionId
    && state.activeObjectiveId === origin.activeObjectiveId;
}

function createInitialWorkspaceSessionForRuntime(): WorkspaceSession {
  if (!isProjectCatchUpJudgeMode()) {
    return createInitialWorkspaceSession();
  }

  return createFictionalDemoInitialWorkspaceSession() ?? createInitialWorkspaceSession();
}

function cancelProjectCatchUpDemoRun() {
  projectCatchUpDemoRuns.invalidate();
  for (const timer of projectCatchUpDemoTimers) {
    globalThis.clearTimeout(timer);
  }
  projectCatchUpDemoTimers.clear();
}

function scheduleProjectCatchUpDemoFrames(
  set: SurfaceStoreSet,
  runToken: number,
  frames: ProjectCatchUpDemoFrame[],
) {
  for (const frame of frames) {
    const timer = globalThis.setTimeout(() => {
      projectCatchUpDemoTimers.delete(timer);
      if (!projectCatchUpDemoRuns.isCurrent(runToken)) {
        return;
      }

      set((state) => state.workspaceSession.id === frame.session.id
        ? {
            workspaceSession: frame.session,
            lastCapabilityAction: `in-memory-fixture:${frame.phase}`,
          }
        : {});
    }, frame.delayMs);
    projectCatchUpDemoTimers.add(timer);
  }
}

type SurfaceStoreSet = (
  next:
    | SurfaceState
    | Partial<SurfaceState>
    | ((state: SurfaceState) => SurfaceState | Partial<SurfaceState>),
) => void;
type SurfaceStoreGet = () => SurfaceState;

/** How the deterministic pass handled a final utterance. */
type RouteOutcome = "control_plane" | "foundation" | "foundation_unsupported" | "workspace" | "unknown";

interface RouteOptions {
  /**
   * Set on the refinement re-route: the transcript was already committed and
   * the utterance already appended by the first deterministic pass.
   */
  skipTranscriptCommit?: boolean;
  /** Identifies the final utterance that owns any async generation it starts. */
  voiceFinalGeneration?: number;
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
  voiceFinalGeneration: number,
) {
  // Ask the model only when deterministic routing produced no action or a
  // recognized read-only request that the foundation path could not realize.
  // Executed commands remain final and never compete with a second model pass.
  const outcome = await routeOutcome;
  if (
    voiceFinalGeneration !== latestVoiceFinalGeneration
    || (outcome !== "unknown" && outcome !== "foundation_unsupported")
  ) {
    return;
  }

  const requestId = crypto.randomUUID();
  set((state) => ({
    modelRouting: { ...state.modelRouting, phase: "routing", requestId, lastError: null },
  }));

  const isCurrent = () =>
    voiceFinalGeneration === latestVoiceFinalGeneration &&
    get().modelRouting.requestId === requestId;

  try {
    let localModel: LocalModelStatus | null = get().modelRouting.localModel;
    if (!localModel) {
      const inventoryRequestId = beginLocalModelInventoryRequest();
      localModel = await loadLocalModelStatus();
      set((state) => isLatestLocalModelInventoryRequest(inventoryRequestId)
        ? { modelRouting: { ...state.modelRouting, localModel } }
        : state);
    }

    if (!isCurrent()) {
      return;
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
    const routingModel = selectRoutingModelId(
      snapshot.settings.routingModelId,
      localModel,
      snapshot.settings.localIntelligencePreset,
    );
    if (!routingModel) {
      if (isCurrent()) {
        set((state) => ({
          modelRouting: {
            ...state.modelRouting,
            phase: "fallback",
            requestId: null,
            lastError: "No promoted routing model is installed. Deterministic routing remains active.",
          },
        }));
      }
      return;
    }

    const refinement = await refineIntentLocal({
      transcript: text,
      localIntentTitle: intentTitle,
      localIntentKind: intentKind,
      activeObjectiveKind: activeObjective?.kind ?? null,
      activeSurfaceKind: activeSurface?.kind ?? null,
      model: routingModel,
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

    const routedText = selectRoutedUtterance(text, refinement, {
      activeObjectiveKind: activeObjective?.kind ?? null,
    });
    if (
      (outcome === "unknown" || outcome === "foundation_unsupported") &&
      refinement.status === "used" &&
      normalizeUtteranceText(routedText) !== normalizeUtteranceText(text)
    ) {
      await routeFinalVoiceThroughControlPlane(set, get, text, routedText, refinement, {
        skipTranscriptCommit: true,
        voiceFinalGeneration,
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

function didRoutingSettingsChange(previous: IntegrationSettings, next: IntegrationSettings) {
  return (
    previous.modelIntentRoutingEnabled !== next.modelIntentRoutingEnabled ||
    previous.localIntelligencePreset !== next.localIntelligencePreset ||
    previous.routingModelId !== next.routingModelId ||
    previous.generationModelId !== next.generationModelId
  );
}

interface ContextAccessNarrowing {
  revokedTrustedRoots: string[];
  revokedPersonalFileIndexPaths: string[];
  revokedSourceIds: ContextSourceId[];
  localFilesFullyRevoked: boolean;
}

function didLocalFileScopeNarrow(narrowing: ContextAccessNarrowing) {
  return narrowing.localFilesFullyRevoked
    || narrowing.revokedTrustedRoots.length > 0
    || narrowing.revokedPersonalFileIndexPaths.length > 0
    || narrowing.revokedSourceIds.includes("local-files");
}

function getContextAccessNarrowing(
  previous: IntegrationSettings,
  next: IntegrationSettings,
): ContextAccessNarrowing {
  const nextRoots = new Set(next.trustedFileRoots.map((root) => root.trim()).filter(Boolean));
  const revokedTrustedRoots = previous.trustedFileRoots
    .map((root) => root.trim())
    .filter(Boolean)
    .filter((root) => !nextRoots.has(root));
  const previousIndexPath = previous.personalFileIndexPath.trim();
  const nextIndexPath = next.personalFileIndexPath.trim();
  const revokedPersonalFileIndexPaths = Boolean(previousIndexPath)
    && previousIndexPath !== nextIndexPath
    ? [previousIndexPath]
    : [];
  const nextSources = new Map(next.contextSources.map((source) => [source.id, source]));
  const revokedSourceIds = previous.contextSources.flatMap((source) => {
    const nextSource = nextSources.get(source.id);
    const revoked = source.accessMode !== "disabled" && (
      !nextSource ||
      nextSource.accessMode === "disabled" ||
      (source.status === "ready" && nextSource.status !== "ready")
    );
    return revoked ? [source.id] : [];
  });
  const localFilesFullyRevoked = revokedSourceIds.includes("local-files")
    || revokedPersonalFileIndexPaths.length > 0
    || (revokedTrustedRoots.length > 0 && nextRoots.size === 0 && !nextIndexPath);

  return {
    revokedTrustedRoots,
    revokedPersonalFileIndexPaths,
    revokedSourceIds,
    localFilesFullyRevoked,
  };
}

function didContextAccessNarrow(narrowing: ContextAccessNarrowing) {
  return narrowing.revokedTrustedRoots.length > 0
    || narrowing.revokedPersonalFileIndexPaths.length > 0
    || narrowing.revokedSourceIds.length > 0;
}

function isAppleContextRequestCurrent(state: SurfaceState, token: AppleContextRequestToken) {
  return state.settings.appleScriptEnabled
    && state.appleReadEpoch === token.epoch
    && state.appleContextRequestId === token.requestId;
}

function beginAppleMailControlPlaneRequest(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
): AppleMailControlPlaneRequestToken {
  const state = get();
  const token: AppleMailControlPlaneRequestToken = {
    kind: "control_plane_inbox_triage",
    epoch: state.appleReadEpoch,
    requestId: crypto.randomUUID(),
  };
  set({ appleControlPlaneRequestId: token.requestId });
  return token;
}

function isAppleMailControlPlaneRequestCurrent(
  state: SurfaceState,
  token: AppleMailControlPlaneRequestToken,
) {
  return state.settings.appleScriptEnabled
    && state.appleReadEpoch === token.epoch
    && state.appleControlPlaneRequestId === token.requestId;
}

function revokeAppleControlPlaneSession(set: SurfaceStoreSet, sessionId: string) {
  set((state) => ({
    revokedAppleControlPlaneSessionIds: [
      sessionId,
      ...state.revokedAppleControlPlaneSessionIds.filter((id) => id !== sessionId),
    ].slice(0, 24),
  }));
}

function beginMailActionGroupComparison(
  state: SurfaceState,
  utterance: string,
  now = Date.now(),
): Partial<SurfaceState> {
  const decision: ObjectiveRoutingDecision = {
    route: "create_new_objective",
    objectiveKind: "compare_mail_action_groups",
    confidence: 1,
    reason: MAIL_ACTION_GROUP_COMPARISON_REASON,
    requestedContext: [{
      id: MAIL_ACTION_GROUP_COMPARISON_SCAN_REQUIREMENT_ID,
      source: "mail",
      reason: "Authoritative Apple Mail action groups are being scanned.",
      status: "loading",
    }],
  };
  const objectiveUpdate = applyObjectiveRouting(
    state.objectives,
    state.activeObjectiveId,
    decision,
    utterance,
    now,
  );
  const objectives = objectiveUpdate.objectives.map((objective) => (
    objective.id === objectiveUpdate.activeObjectiveId
      ? {
          ...objective,
          status: "waiting_for_context" as const,
          primarySurfaceId: MAIL_COMPARISON_SURFACE_ID,
          activeObjectIds: [MAIL_COMPARISON_SURFACE_ID],
          plannedActions: [],
          slots: {
            ...objective.slots,
            comparisonPolicy: "mail_action_group_review_order.v1",
            surfaceId: MAIL_COMPARISON_SURFACE_ID,
          },
        }
      : objective
  ));
  const contextCapture = state.activeObjectiveId
    ? captureActiveContext(state, "Started a Mail action-group comparison")
    : {};

  return {
    ...contextCapture,
    objectives,
    activeObjectiveId: objectiveUpdate.activeObjectiveId,
    objectiveHistory: objectiveUpdate.objectiveHistory,
    lastObjectiveRoutingDecision: decision,
    relevantContextObjectIds: [],
    lastApprovalRequired: false,
    lastCapabilityAction: null,
    workspaceGeneration: state.workspaceGeneration + 1,
    workspaceSession: {
      ...state.workspaceSession,
      currentGoal: utterance,
      mode: "reviewing",
    },
  };
}

function reconcileMailActionGroupComparisonObjective(
  state: SurfaceState,
  props: EmailDashboardSurfacePropsV1,
  terminal: boolean,
): Pick<SurfaceState, "objectives" | "relevantContextObjectIds" | "lastCapabilityAction" | "lastApprovalRequired"> {
  const activeObjective = getActiveObjective(state.objectives, state.activeObjectiveId);
  if (activeObjective?.kind !== "compare_mail_action_groups") {
    return {
      objectives: state.objectives,
      relevantContextObjectIds: state.relevantContextObjectIds,
      lastCapabilityAction: state.lastCapabilityAction,
      lastApprovalRequired: state.lastApprovalRequired,
    };
  }

  const readyMetadata = readValidMailActionGroupComparisonMetadata(props);
  const ready = readyMetadata !== null;
  const semanticObjectIds = readyMetadata
    ? new Set([
        ...readyMetadata.comparison!.criteria.map((criterion) => criterion.id),
        ...readyMetadata.comparison!.alternatives.map((alternative) => alternative.id),
      ])
    : new Set<string>();
  const requiredContext = readyMetadata
    ? readyMetadata.sourceObjectBindings.map((binding) => ({
        id: binding.requirementId,
        source: binding.requirementId === MAIL_ACTION_GROUP_COMPARISON_POLICY_REQUIREMENT_ID
          ? ("manual" as const)
          : ("mail" as const),
        reason: binding.requirementId === MAIL_ACTION_GROUP_COMPARISON_POLICY_REQUIREMENT_ID
          ? "Seamless Mail review order: priority, recency, then stable identity."
          : "Authoritative Apple Mail evidence for one review candidate.",
        status: "available" as const,
      }))
    : [{
        id: MAIL_ACTION_GROUP_COMPARISON_SCAN_REQUIREMENT_ID,
        source: "mail" as const,
        reason: terminal
          ? "A complete, stable Apple Mail comparison could not be proven."
          : "Authoritative Apple Mail action groups are being scanned.",
        status: terminal ? ("unavailable" as const) : ("loading" as const),
      }];
  const preservedSemanticSelection = activeObjective.activeObjectIds.filter((id) => semanticObjectIds.has(id));
  const objectives = state.objectives.map((objective) => (
    objective.id === activeObjective.id
      ? {
          ...objective,
          status: ready ? ("active" as const) : terminal ? ("blocked" as const) : ("waiting_for_context" as const),
          primarySurfaceId: MAIL_COMPARISON_SURFACE_ID,
          activeObjectIds: [MAIL_COMPARISON_SURFACE_ID, ...preservedSemanticSelection],
          requiredContext,
          plannedActions: [],
          slots: {
            ...objective.slots,
            dashboardId: props.dashboardId,
            dashboardRevision: props.revision,
            comparisonReady: ready,
          },
          updatedAt: Date.now(),
        }
      : objective
  ));

  return {
    objectives,
    relevantContextObjectIds: [],
    lastCapabilityAction: null,
    lastApprovalRequired: false,
  };
}

async function routeFinalVoiceThroughControlPlane(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  originalText: string,
  routingText: string,
  refinement: ModelIntentRefinement | null,
  options: RouteOptions = {},
): Promise<RouteOutcome> {
  const routingState = get();
  const activeSurface = routingState.workspaceSession.surfaces.find(
    (surface) => surface.id === routingState.workspaceSession.primarySurfaceId,
  );
  const dailyMailIntent = extractDailyMailTriageIntent(originalText, {
    activeSurfaceKind: activeSurface?.kind ?? null,
    semanticHint: routingText === originalText ? null : routingText,
  });
  const shouldUseControlPlane = isMigratedControlPlaneUtterance(routingText)
    || Boolean(dailyMailIntent)
    || isMigratedControlPlaneUtterance(routingText, {
      activeSurfaceKind: activeSurface?.kind ?? null,
    });
  if (!shouldUseControlPlane) {
    return routeFinalVoiceUtterance(set, get, originalText, routingText, refinement, options);
  }

  const isDesktopRuntime = isTauriRuntime();
  if (isDesktopRuntime && !get().settings.appleScriptEnabled) {
    const patches = controlPlaneAppleOptInPatches(originalText);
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
      controlPlane: createControlPlaneProjection(),
    }));
    return "control_plane";
  }

  if (dailyMailIntent?.comparisonMode === "action_groups") {
    set((state) => beginMailActionGroupComparison(state, originalText));
  }

  if (isDesktopRuntime) {
    return runNativeInboxNavigatorRoute(set, get, originalText, options, dailyMailIntent);
  }

  const appleControlPlaneToken = isDesktopRuntime
    ? beginAppleMailControlPlaneRequest(set, get)
    : null;

  set((state) => ({
    controlPlane: {
      ...createControlPlaneProjection(),
      phase: "routing",
      lastError: null,
      ...(appleControlPlaneToken
        ? { workflowKind: "inbox_triage" as const, contextSource: "apple_mail" as const }
        : {}),
    },
  }));

  try {
    if (isDesktopRuntime) {
      await ensureControlPlaneRuntimeEventListener((event) => {
        applyControlPlaneRuntimeEvents(set, get, [event], appleControlPlaneToken);
      });
      if (appleControlPlaneToken && !isAppleMailControlPlaneRequestCurrent(get(), appleControlPlaneToken)) {
        return "control_plane";
      }
    }

    // `routingText` can be a guarded model normalization while the native
    // command receives `originalText`, so enforce the acknowledged Apple read
    // gate at this typed migrated-route boundary as well.
    if (isDesktopRuntime) {
      assertAppleAppBridgeReadAcknowledged();
    }
    const response = isDesktopRuntime
      ? await submitFinalUtterance({
          utterance: originalText,
          sessionId: get().controlPlane.sessionId,
          clientRequestId: stableControlPlaneClientRequestId(originalText),
          modelIntentHint: refinement ? `${refinement.status}:${routingText}` : null,
        })
      : createMockControlPlaneResponse(dailyMailIntent ? originalText : routingText);

    if (appleControlPlaneToken && !isAppleMailControlPlaneRequestCurrent(get(), appleControlPlaneToken)) {
      revokeAppleControlPlaneSession(set, response.sessionId);
      return "control_plane";
    }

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
    applyControlPlaneRuntimeEvents(set, get, response.events, appleControlPlaneToken);
    if (isDesktopRuntime) {
      const cursor = get().controlPlane.lastSequence;
      const catchUp = await getRuntimeEventsAfter({
        sessionId: response.sessionId,
        afterSequence: cursor,
        limit: 200,
      });
      applyControlPlaneRuntimeEvents(set, get, catchUp.events, appleControlPlaneToken);
    } else {
      applyControlPlaneRuntimeEvents(
        set,
        get,
        createMockControlPlaneCompletionEvents(response, dailyMailIntent ? originalText : routingText),
        appleControlPlaneToken,
      );
      if (dailyMailIntent?.comparisonMode === "action_groups") {
        const comparisonSurface = get().workspaceSession.surfaces.find(
          (surface) => surface.id === MAIL_COMPARISON_SURFACE_ID && surface.kind === "email_dashboard",
        );
        if (comparisonSurface) {
          set((state) => reconcileMailActionGroupComparisonObjective(
            state,
            comparisonSurface.props as unknown as EmailDashboardSurfacePropsV1,
            true,
          ));
        }
      }
    }
    return "control_plane";
  } catch (error) {
    if (appleControlPlaneToken && !isAppleMailControlPlaneRequestCurrent(get(), appleControlPlaneToken)) {
      return "control_plane";
    }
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

async function runNativeInboxNavigatorRoute(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  utterance: string,
  options: RouteOptions,
  intent: DailyMailTriageIntentV1 | null,
): Promise<RouteOutcome> {
  const token = beginAppleMailControlPlaneRequest(set, get);
  const now = Date.now();
  const loadingPatch: WorkspacePatch = {
    type: "UPSERT_SURFACE",
    surface: {
      id: "control-plane-inbox-triage",
      kind: "email_dashboard",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: now,
      updatedAt: now,
      props: createInboxNavigatorStatusProps("scanning", utterance, undefined, intent) as unknown as Record<string, unknown>,
    },
  };
  set((state) => ({
    partialTranscript: "",
    committedTranscript: options.skipTranscriptCommit
      ? state.committedTranscript
      : `${state.committedTranscript} ${utterance}`.trim(),
    transcript: options.skipTranscriptCommit
      ? state.transcript
      : commitTranscript(state.transcript, utterance),
    activeIntent: null,
    workspaceSession: applyWorkspacePatches(state.workspaceSession, [loadingPatch]),
    workspacePatches: [loadingPatch, ...state.workspacePatches].slice(0, 36),
    controlPlane: {
      ...createControlPlaneProjection(),
      phase: "running",
      workflowKind: "inbox_triage",
      contextSource: "apple_mail",
      lastError: null,
    },
  }));

  try {
    const state = get();
    const model = selectEmailAssessmentModelId(
      state.modelRouting.localModel,
      state.settings.generationModelId ?? "qwen3.5:27b",
    );
    const publishProps = (props: Awaited<ReturnType<typeof runLocalInboxNavigator>>, phase: "running" | "succeeded") => {
      if (!isAppleMailControlPlaneRequestCurrent(get(), token)) return;
      const updatedAt = Date.now();
      const patch: WorkspacePatch = {
        type: "UPSERT_SURFACE",
        surface: {
          id: "control-plane-inbox-triage",
          kind: "email_dashboard",
          role: "primary",
          zone: "main",
          status: "active",
          createdAt: now,
          updatedAt,
          props: props as unknown as Record<string, unknown>,
        },
      };
      set((current) => ({
        workspaceSession: applyWorkspacePatches(current.workspaceSession, [patch]),
        workspacePatches: [patch, ...current.workspacePatches].slice(0, 36),
        controlPlane: { ...current.controlPlane, phase, lastError: null },
        ...(intent?.comparisonMode === "action_groups"
          ? reconcileMailActionGroupComparisonObjective(current, props, phase === "succeeded")
          : {}),
      }));
    };
    const props = await runLocalInboxNavigator({
      utterance,
      intent,
      model,
      onProgress: (progressProps) => publishProps(progressProps, "running"),
      shouldContinue: () => isAppleMailControlPlaneRequestCurrent(get(), token),
    });
    if (!isAppleMailControlPlaneRequestCurrent(get(), token)) return "control_plane";
    publishProps(props, "succeeded");
  } catch (error) {
    if (!isAppleMailControlPlaneRequestCurrent(get(), token)) return "control_plane";
    const message = error instanceof Error ? error.message : "Inbox navigator failed.";
    const failedAt = Date.now();
    const patch: WorkspacePatch = {
      type: "UPSERT_SURFACE",
      surface: {
        id: "control-plane-inbox-triage",
        kind: "email_dashboard",
        role: "primary",
        zone: "main",
        status: "active",
        createdAt: now,
        updatedAt: failedAt,
        props: createInboxNavigatorStatusProps("failed", utterance, message, intent) as unknown as Record<string, unknown>,
      },
    };
    set((current) => ({
      workspaceSession: applyWorkspacePatches(current.workspaceSession, [patch]),
      workspacePatches: [patch, ...current.workspacePatches].slice(0, 36),
      controlPlane: { ...current.controlPlane, phase: "failed", lastError: message },
      ...(intent?.comparisonMode === "action_groups"
        ? reconcileMailActionGroupComparisonObjective(
            current,
            patch.surface.props as unknown as EmailDashboardSurfacePropsV1,
            true,
          )
        : {}),
    }));
  }
  return "control_plane";
}

function applyControlPlaneRuntimeEvents(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  events: Parameters<typeof applyRuntimeEventsToWorkspace>[2],
  appleControlPlaneToken: AppleMailControlPlaneRequestToken | null = null,
) {
  if (!events.length) {
    return;
  }
  if (
    appleControlPlaneToken &&
    !isAppleMailControlPlaneRequestCurrent(get(), appleControlPlaneToken)
  ) {
    return;
  }

  const before = get();
  const typedAppleMailSessionIds = new Set(
    events
      .filter((event) => isAppleMailControlPlaneEvent(event, before.controlPlane))
      .map((event) => event.sessionId),
  );
  const acceptedEvents = events.filter((event) => {
    if (before.revokedAppleControlPlaneSessionIds.includes(event.sessionId)) {
      return false;
    }
    if (before.settings.appleScriptEnabled) {
      return true;
    }
    return !typedAppleMailSessionIds.has(event.sessionId);
  });
  if (!acceptedEvents.length) {
    return;
  }

  set((state) => {
    const reduced = applyRuntimeEventsToWorkspace(
      state.workspaceSession,
      state.controlPlane,
      acceptedEvents,
    );
    if (!state.settings.appleScriptEnabled && isAppleMailControlPlaneProjection(reduced.projection)) {
      return state;
    }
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
          applyControlPlaneRuntimeEvents(set, get, catchUp.events, appleControlPlaneToken);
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
          provenance: {
            owner: "control_plane",
            kind: "inbox_triage",
            source: "apple_mail",
            sourceCapabilityId: "mail.search",
          },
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

function controlPlaneAppleOptInPatches(command: string): WorkspacePatch[] {
  const now = Date.now();
  return [
    {
      type: "UPSERT_SURFACE",
      surface: {
        id: "control-plane-apple-opt-in",
        kind: "unsupported_context",
        role: "primary",
        zone: "main",
        status: "active",
        createdAt: now,
        updatedAt: now,
        props: {
          title: "Apple app access is off",
          status: "needs-configuration",
          command,
          adapter: "control-plane",
          provider: "Rust ControlPlaneService",
          summary: "Inbox triage did not start because Apple app access is disabled.",
          suggestedNextAction: "Enable Apple app bridge in Settings, then retry.",
          detail: {
            route: "inbox_triage",
            privacyGate: "apple_app_bridge_opt_in",
            readAttempted: false,
            adapterCalled: false,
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
  const voiceReferentOutcome = routeMailComparisonVoiceReferent(
    set,
    get,
    originalText,
    routingText,
    refinement,
    options,
  );
  if (voiceReferentOutcome !== null) {
    return voiceReferentOutcome;
  }

  const stateBeforeRouting = get();
  const activeObjectiveBeforeRouting = getActiveObjective(stateBeforeRouting.objectives, stateBeforeRouting.activeObjectiveId);
  const foundationCommand = routeFoundationCommand(routingText);
  if (foundationCommand && shouldRunFoundationBeforeWorkspace(routingText, foundationCommand, stateBeforeRouting.workspaceSession, activeObjectiveBeforeRouting)) {
    const keepAsSupport =
      foundationCommand.kind === "search_mail" &&
      Boolean(activeObjectiveBeforeRouting || stateBeforeRouting.workspaceSession.primarySurfaceId) &&
      isSupportingContextRequest(routingText);
    void get().executeFoundationCommand(routingText, keepAsSupport ? "supporting" : undefined, options);
    return foundationCommand.kind === "unsupported_local_context"
      ? "foundation_unsupported"
      : "foundation";
  }

  // Requires a resolvable foundation command: a bare local-context phrase with
  // no command would otherwise dead-end here (and block model re-routing).
  if (!activeObjectiveBeforeRouting && foundationCommand && isLocalContextUtterance(routingText) && !isExplicitEmailDraftUtterance(routingText)) {
    void get().executeFoundationCommand(routingText, undefined, options);
    return foundationCommand.kind === "unsupported_local_context"
      ? "foundation_unsupported"
      : "foundation";
  }

  let shouldRefreshAppleContext = false;
  let routedActionResult: RoutedVoiceAction | null = null;
  set((state) => {
    const activeObjective = getActiveObjective(state.objectives, state.activeObjectiveId);
    const routedAction = routeVoiceAction(state.workspaceSession, routingText);
    const referencedObjectiveId = resolveRenderedTableObjectiveReference(
      state.workspaceSession,
      routedAction,
      state.objectives,
    );
    const objectiveDecision = routeUtteranceToObjectiveFrame(
      routingText,
      activeObjective,
      state.objectives,
      { referencedObjectiveId },
    );
    const objectiveUpdate = applyObjectiveRouting(
      state.objectives,
      state.activeObjectiveId,
      objectiveDecision,
      originalText,
    );
    const startedNewObjective = objectiveDecision.route === "create_new_objective"
      && activeObjective !== null;
    const contextCapture = startedNewObjective
      ? captureActiveContext(state, "Started a new objective")
      : {};
    routedActionResult = routedAction;
    shouldRefreshAppleContext = routeRequestsAppleContext(routedAction) || objectiveRequestsAppleContext(objectiveDecision);
    const allPatches = routedActionToPatches(state.workspaceSession, routedAction, originalText);
    // A refinement re-route must not duplicate the already-appended utterance.
    const workspacePatches = options.skipTranscriptCommit
      ? allPatches.filter((patch) => patch.type !== "APPEND_UTTERANCE")
      : allPatches;
    const workspaceSession = applyWorkspacePatches(state.workspaceSession, workspacePatches);
    const foundationCommandMemory = pendingSendApprovalMemory(
      state.foundationCommandMemory,
      routedAction,
      workspaceSession,
      originalText,
    );
    const nextObjectives = syncEmailApprovalObjective(
      reconcileRenderedTableObjective(
        syncObjectiveSurfaceIds(objectiveUpdate.objectives, objectiveUpdate.activeObjectiveId, workspaceSession),
        objectiveUpdate.activeObjectiveId,
        workspaceSession,
        routedAction,
        workspacePatches,
      ),
      objectiveUpdate.activeObjectiveId,
      workspaceSession,
      foundationCommandMemory,
    );
    const relevantContextObjectIds = scoreRelevantContextIds(
      nextObjectives,
      objectiveUpdate.activeObjectiveId,
      state.workObjects,
    );
    const nextState: SurfaceState = {
      ...state,
      ...contextCapture,
      workspaceGeneration: startedNewObjective
        ? state.workspaceGeneration + 1
        : state.workspaceGeneration,
      foundationCommandRequestId: startedNewObjective
        ? null
        : state.foundationCommandRequestId,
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
      lastApprovalRequired: foundationCommandMemory.pendingApproval !== undefined,
      lastCapabilityAction: plannedCapabilityLabel(nextObjectives, objectiveUpdate.activeObjectiveId),
      debugHudOpen: workspaceSession.debugVisible,
      foundationCommandMemory,
      modelRouting: refinement
        ? { ...state.modelRouting, lastRefinement: refinement }
        : state.modelRouting,
    };

    return nextState;
  });

  if (shouldRefreshAppleContext && get().settings.appleScriptEnabled) {
    void get().refreshAppleContext();
  }

  if (routedActionResult && options.voiceFinalGeneration !== undefined) {
    maybeStartEmailGenerationForAction(
      set,
      get,
      routedActionResult,
      routingText,
      options.voiceFinalGeneration,
    );
  }

  const outcomeKind = (routedActionResult as RoutedVoiceAction | null)?.kind;
  return outcomeKind && outcomeKind !== "unknown" ? "workspace" : "unknown";
}

function routeMailComparisonVoiceReferent(
  set: SurfaceStoreSet,
  get: SurfaceStoreGet,
  originalText: string,
  routingText: string,
  refinement: ModelIntentRefinement | null,
  options: RouteOptions,
): RouteOutcome | null {
  const state = get();
  const activeObjective = getActiveObjective(state.objectives, state.activeObjectiveId);
  const surface = state.workspaceSession.surfaces.find((candidate) => (
    candidate.id === MAIL_COMPARISON_SURFACE_ID
    && candidate.kind === "email_dashboard"
    && candidate.role === "primary"
    && candidate.status === "active"
  ));
  if (
    activeObjective?.kind !== "compare_mail_action_groups"
    || activeObjective.status !== "active"
    || activeObjective.primarySurfaceId !== MAIL_COMPARISON_SURFACE_ID
    || state.workspaceSession.primarySurfaceId !== MAIL_COMPARISON_SURFACE_ID
    || !surface
  ) {
    return null;
  }

  const metadata = readValidMailActionGroupComparisonMetadata(surface.props);
  const candidates = metadata?.comparison?.alternatives.map((alternative) => ({
    id: alternative.id,
    label: alternative.label,
  })) ?? [];
  if (candidates.length < 2 || candidates.length > 6) {
    return null;
  }

  const clarificationSurface = state.workspaceSession.surfaces.find((candidate) => (
    candidate.id === MAIL_COMPARISON_VOICE_CLARIFICATION_SURFACE_ID
    && candidate.kind === "command_error"
    && candidate.status === "active"
    && candidate.props.adapter === "workspace_voice_referent"
  ));
  if (!isMailComparisonVoiceReferentUtterance(
    routingText,
    candidates,
    clarificationSurface !== undefined,
  )) {
    return null;
  }
  const context = {
    objectiveId: activeObjective.id,
    surfaceId: surface.id,
    candidates,
    clarification: clarificationSurface?.props.voiceReferentClarification,
  };
  let resolution = resolveWorkspaceVoiceReferent(routingText, context);
  if (
    resolution.kind === "not_applicable"
    && [
      "clarification_required",
      "stale_clarification",
      "out_of_range",
      "label_not_found",
    ].includes(resolution.reason)
  ) {
    resolution = resolveWorkspaceVoiceReferent("select that option", {
      ...context,
      clarification: undefined,
    });
  }

  if (resolution.kind === "not_applicable") {
    return null;
  }

  if (resolution.kind === "select_comparison_alternative") {
    if (!get().selectMailComparisonAlternative(resolution.alternativeId)) {
      return null;
    }
    commitMailComparisonVoiceReferentResult(
      set,
      originalText,
      refinement,
      options,
      resolution,
      clarificationSurface,
    );
    return "workspace";
  }

  commitMailComparisonVoiceReferentResult(
    set,
    originalText,
    refinement,
    options,
    resolution,
    clarificationSurface,
  );
  return "workspace";
}

function isMailComparisonVoiceReferentUtterance(
  utterance: string,
  candidates: readonly { id: string; label: string }[],
  clarificationVisible: boolean,
) {
  const normalized = utterance.trim().replace(/\s+/g, " ");
  if (/^(?:please\s+)?(?:select|choose|pick)\b/i.test(normalized)) {
    return true;
  }

  const correction = /^(?:actually|instead|no)\s*,?\s*(.+)$/i.exec(normalized)?.[1] ?? null;
  if (correction !== null && isClosedMailComparisonReference(correction, candidates)) {
    return true;
  }

  return clarificationVisible && isClosedMailComparisonReference(normalized, candidates);
}

function isClosedMailComparisonReference(
  value: string,
  candidates: readonly { id: string; label: string }[],
) {
  const normalized = value
    .trim()
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (/^(?:the\s+)?(?:first|second|third|fourth|fifth|sixth|last)(?:\s+(?:option|one))?$/.test(normalized)) {
    return true;
  }
  return candidates.some((candidate) => (
    candidate.label.trim().replace(/\s+/g, " ").toLowerCase() === normalized
  ));
}

function commitMailComparisonVoiceReferentResult(
  set: SurfaceStoreSet,
  originalText: string,
  refinement: ModelIntentRefinement | null,
  options: RouteOptions,
  resolution: Exclude<WorkspaceVoiceReferentResolution, { kind: "not_applicable" }>,
  existingClarificationSurface: SurfaceInstance | undefined,
) {
  const now = Date.now();
  set((state) => {
    const patches: WorkspacePatch[] = options.skipTranscriptCommit
      ? []
      : [{
          type: "APPEND_UTTERANCE",
          utterance: { id: crypto.randomUUID(), text: originalText, createdAt: now },
        }];

    if (resolution.kind === "select_comparison_alternative") {
      if (existingClarificationSurface) {
        patches.push({
          type: "REMOVE_SURFACE",
          surfaceId: existingClarificationSurface.id,
        });
      }
    } else {
      patches.push({
        type: "UPSERT_SURFACE",
        surface: {
          id: MAIL_COMPARISON_VOICE_CLARIFICATION_SURFACE_ID,
          kind: "command_error",
          role: "supporting",
          zone: "rightRail",
          status: "active",
          createdAt: existingClarificationSurface?.createdAt ?? now,
          updatedAt: now,
          props: {
            title: "Choose a Mail option",
            status: "available",
            command: originalText,
            adapter: "workspace_voice_referent",
            summary: resolution.prompt,
            suggestedNextAction: "Say first, second, another shown ordinal, or the exact visible option label.",
            detail: {
              choiceCount: resolution.clarification.candidateIds.length,
              sideEffect: "none",
            },
            voiceReferentClarification: resolution.clarification,
          } satisfies FoundationSurfaceProps & {
            voiceReferentClarification: typeof resolution.clarification;
          },
        },
      });
    }

    const workspaceSession = applyWorkspacePatches(state.workspaceSession, patches);
    const objectiveRoute = resolution.kind === "select_comparison_alternative"
      ? "refine_current_objective" as const
      : "unknown" as const;
    const objectives = state.objectives.map((objective) => (
      objective.id === state.activeObjectiveId && objective.kind === "compare_mail_action_groups"
        ? {
            ...objective,
            utterances: [{
              id: `utt_${now}_${Math.random().toString(36).slice(2, 7)}`,
              text: originalText,
              createdAt: now,
              route: objectiveRoute,
            }, ...objective.utterances].slice(0, 40),
            updatedAt: now,
          }
        : objective
    ));

    return {
      partialTranscript: "",
      committedTranscript: options.skipTranscriptCommit
        ? state.committedTranscript
        : `${state.committedTranscript} ${originalText}`.trim(),
      transcript: options.skipTranscriptCommit
        ? state.transcript
        : commitTranscript(state.transcript, originalText),
      activeIntent: null,
      workspaceSession,
      workspacePatches: [...patches, ...state.workspacePatches].slice(0, 36),
      lastRoutedAction: null,
      objectives,
      modelRouting: refinement
        ? { ...state.modelRouting, lastRefinement: refinement }
        : state.modelRouting,
    };
  });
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
    if (
      memory.pendingApproval?.kind === WORKSPACE_EMAIL_SEND_ACTION_ID
      && !isPendingApprovalBoundToCurrentSurface(memory.pendingApproval, session)
    ) {
      const { pendingApproval: _expired, ...retainedMemory } = memory;
      void _expired;
      return retainedMemory;
    }
    return memory;
  }

  const surface = session.surfaces.find((item) => item.id === action.targetSurfaceId);
  if (!surface || surface.kind !== "email_draft") {
    return memory;
  }

  const props = surface.props as Partial<EmailDraftSurfaceProps>;
  if (
    props.approval?.actionId !== WORKSPACE_EMAIL_SEND_ACTION_ID ||
    typeof props.approval.previewRevision !== "string"
  ) {
    return memory;
  }
  return {
    ...memory,
    pendingApproval: {
      kind: WORKSPACE_EMAIL_SEND_ACTION_ID,
      referentId: surface.id,
      previewRevision: props.approval.previewRevision,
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
  voiceFinalGeneration: number,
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

  const props = readWorkspaceEmailDraftSurfacePropsV1(surface.props);
  if (!props || props.approval !== undefined) {
    return;
  }
  const generationContentRevision = props.contentRevision;
  const generationModel = selectGenerationModelId(
    state.settings.generationModelId,
    localModel,
    state.settings.localIntelligencePreset,
  );
  if (!generationModel) {
    return;
  }
  const generationContext = state.settings.appleScriptEnabled
    ? buildEmailGenerationContext(state, utterance)
    : null;
  const appleReadEpoch = state.appleReadEpoch;
  const generationOrigin = {
    workspaceGeneration: state.workspaceGeneration,
    workspaceSessionId: state.workspaceSession.id,
    voiceFinalGeneration,
  };
  set({ emailGeneration: { phase: "streaming", error: null } });

  void startEmailGeneration(
    {
      surfaceId,
      kind,
      instruction,
      model: generationModel,
      currentBody: typeof props.body === "string" ? props.body : null,
      context: generationContext,
    },
    {
      applyBody: (targetSurfaceId, body, streaming) =>
        set((current) => {
          if (
            !isCurrentEmailGenerationOrigin(current, generationOrigin)
            || (
              generationContext
              && (!current.settings.appleScriptEnabled || current.appleReadEpoch !== appleReadEpoch)
            )
          ) {
            return current;
          }
          const workspaceSession = applyWorkspaceEmailDraftGenerationBody(
            current.workspaceSession,
            targetSurfaceId,
            generationContentRevision,
            body,
            streaming,
          );
          if (workspaceSession === current.workspaceSession) {
            return current;
          }
          return {
            workspaceSession,
          };
        }),
      setPhase: (phase, error) =>
        set((current) => {
          if (!isCurrentEmailGenerationOrigin(current, generationOrigin)) {
            return current;
          }
          return {
            emailGeneration: {
              phase: phase === "streaming" ? "streaming" : phase === "error" ? "error" : "idle",
              error: error ?? null,
            },
          };
        }),
    },
  );
}

interface EmailGenerationOrigin {
  workspaceGeneration: number;
  workspaceSessionId: string;
  voiceFinalGeneration: number;
}

function isCurrentEmailGenerationOrigin(
  state: Pick<SurfaceState, "workspaceGeneration" | "workspaceSession">,
  origin: EmailGenerationOrigin,
) {
  return state.workspaceGeneration === origin.workspaceGeneration
    && state.workspaceSession.id === origin.workspaceSessionId
    && latestVoiceFinalGeneration === origin.voiceFinalGeneration;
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
    foundationCommandRequestId: null,
    controlPlane: createControlPlaneProjection(),
    emailGeneration: { phase: "idle" as const, error: null },
    debugHudOpen: false,
  };
}

function emptyContextCapsuleState(): Pick<
  SurfaceState,
  "contextCapsules" | "contextCapsuleSnapshots" | "lastResumedContextCapsuleId"
> {
  return {
    contextCapsules: [],
    contextCapsuleSnapshots: {},
    lastResumedContextCapsuleId: null,
  };
}

function captureActiveContext(
  state: SurfaceState,
  _reason: string,
): Partial<Pick<
  SurfaceState,
  "contextCapsules" | "contextCapsuleSnapshots" | "lastResumedContextCapsuleId"
>> {
  const session = state.workspaceSession;
  if (!session.active || session.surfaces.length === 0) {
    return {};
  }

  const capturedAt = Date.now();
  const capsule = createPrivacyBoundedContextCapsule(state, {
    capturedAt,
    capsuleId: `context-capsule:${session.id}:${capturedAt}:${crypto.randomUUID()}`,
  });
  if (capsule === null) {
    return {};
  }

  const objective = getActiveObjective(state.objectives, state.activeObjectiveId);
  const runtimeSnapshot: ContextCapsuleRuntimeSnapshot = {
    capsule,
    workspaceSession: session,
    objectives: state.objectives,
    activeObjectiveId: state.activeObjectiveId,
    objectiveHistory: state.objectiveHistory,
    relevantContextObjectIds: state.relevantContextObjectIds,
    workObjects: cloneContextCapsuleWorkObjects(state, objective),
    foundationCommandMemory: structuredClone(state.foundationCommandMemory),
  };
  const contextCapsules = [
    capsule,
    ...state.contextCapsules.filter((item) => item.id !== capsule.id),
  ].slice(0, 8);
  const retainedIds = new Set(contextCapsules.map((item) => item.id));
  const contextCapsuleSnapshots = Object.fromEntries(
    Object.entries({
      ...state.contextCapsuleSnapshots,
      [capsule.id]: runtimeSnapshot,
    }).filter(([id]) => retainedIds.has(id)),
  );

  return {
    contextCapsules,
    contextCapsuleSnapshots,
    lastResumedContextCapsuleId: null,
  };
}

function createPrivacyBoundedContextCapsule(
  state: SurfaceState,
  identity: { capturedAt: number; capsuleId: string },
): ContextCapsuleV1 | null {
  const session = state.workspaceSession;
  if (!session.active || session.surfaces.length === 0) {
    return null;
  }

  const objective = getActiveObjective(state.objectives, state.activeObjectiveId);
  const lastCompletedAction = objective?.completedActions.at(-1) ?? null;
  const nextIntendedAction = objective?.plannedActions[0] ?? null;
  const approvalSurfaceIds = session.surfaces.flatMap((surface) => {
    const approval = readContextCapsuleRecord(surface.props.approval);
    const actionId = approval?.actionId;
    if (typeof actionId === "string" && actionId.trim()) {
      return [actionId];
    }
    return surface.kind === "approval" ? [surface.id] : [];
  });
  const pendingApprovalIds = Array.from(new Set([
    ...(objective?.plannedActions
      .filter((action) => action.requiresApproval)
      .map((action) => action.id) ?? []),
    ...approvalSurfaceIds,
  ]));
  const unresolvedLabels = readContextCapsuleLabels(
    session.recentContext.unresolvedQuestions,
  );
  const scopeLabels = readContextCapsuleLabels(
    session.recentContext.scopeLabels ?? session.recentContext.scope,
  );
  const filterLabels = readContextCapsuleLabels(
    session.recentContext.filterLabels ?? session.recentContext.filters,
  );
  const assumptionLabels = readContextCapsuleLabels(
    session.recentContext.assumptionLabels ?? session.recentContext.assumptions,
  );
  const reversibleHistory = readContextCapsuleHistory(
    session.recentContext.reversibleHistory,
  );
  const sourceReferences = (objective?.requiredContext ?? []).map((requirement) => ({
    id: requirement.id,
    label: requirement.source.replace(/_/g, " "),
  }));
  const selectedSemanticIds = contextCapsuleSelectedSemanticIds(state, objective);
  // The active objective is the compiler's goal authority. Keep the capsule's
  // visible goal aligned with the plan that will be restored instead of
  // persisting a generic workspace fallback such as "Draft an email".
  const capsuleSession = objective?.userGoal.trim()
    ? { ...session, currentGoal: objective.userGoal }
    : session;
  return captureContextCapsule(capsuleSession, {
    capturedAt: identity.capturedAt,
    capsuleId: identity.capsuleId,
    operation: contextCapsuleCognitiveOperation(state, objective, approvalSurfaceIds.length > 0),
    semanticPlanId: contextCapsuleSemanticPlanId(state, objective),
    presentationId: session.primarySurfaceId,
    focusedSemanticId: selectedSemanticIds[0] ?? session.primarySurfaceId,
    selectedSemanticIds,
    scopeLabels,
    filterLabels,
    assumptionLabels,
    unresolvedLabels,
    lastCompletedAction: lastCompletedAction
      ? {
          id: lastCompletedAction.id,
          label: lastCompletedAction.label,
          completedAt: lastCompletedAction.completedAt,
        }
      : null,
    nextIntendedAction: nextIntendedAction
      ? { id: nextIntendedAction.id, label: nextIntendedAction.label }
      : null,
    sourceReferences,
    pendingApprovalIds,
    reversibleHistory,
  });
}

function prepareStoredContextCapsuleForDurablePersistence(
  state: Pick<SurfaceState, "contextCapsuleSnapshots">,
  capsule: ContextCapsuleV1,
): ContextCapsuleV1 {
  const snapshot = state.contextCapsuleSnapshots[capsule.id];
  const objective = snapshot
    ? getActiveObjective(snapshot.objectives, snapshot.activeObjectiveId)
    : null;
  const workspaceSession = snapshot?.workspaceSession ?? restoreWorkspaceSession(capsule);
  const compilerHints = snapshot === undefined && capsule.taskIdentity !== undefined
    ? {}
    : durableCompilerProjectionHints(workspaceSession, objective);
  return preparePersistableContextCapsuleV1(capsule, {
    objectiveKind: objective?.kind ?? null,
    contextSources: objective?.requiredContext.map((requirement) => requirement.source) ?? undefined,
    ...compilerHints,
    captureInstanceId: snapshot === undefined
      ? null
      : readSameLaunchCapsuleInstanceId(snapshot, capsule),
  });
}

function durableCompilerProjectionHints(
  session: WorkspaceSession,
  objective: ObjectiveFrame | null,
): Pick<
  PersistableContextCapsuleProjectionHints,
  "compilerWorkflowObjectKind" | "compilerItemCount" | "compilerComparison"
> {
  const workflow = deriveWorkspaceCompilerWorkflow(session, objective);
  const primarySurface = session.primarySurfaceId === null
    ? null
    : session.surfaces.find((surface) => surface.id === session.primarySurfaceId) ?? null;
  const metadataResult = primarySurface === null
    ? null
    : readWorkspaceSurfaceSemanticMetadata(primarySurface.props);
  const metadata = metadataResult?.status === "valid" ? metadataResult.metadata : null;
  const compilerComparison = metadata?.comparison ?? null;
  const compilerItemCount = compilerComparison?.alternatives.length
    ?? metadata?.alignedTable?.rows.length
    ?? objective?.activeObjectIds.length
    ?? 0;

  return {
    compilerWorkflowObjectKind: workflow.objectType,
    compilerItemCount,
    compilerComparison,
  };
}

function readSameLaunchCapsuleInstanceId(
  snapshot: ContextCapsuleRuntimeSnapshot,
  capsule: ContextCapsuleV1,
): string | null {
  if (
    snapshot.capsule.id !== capsule.id
    || snapshot.capsule.capturedAt !== capsule.capturedAt
  ) {
    return null;
  }
  const prefix = `context-capsule:${snapshot.workspaceSession.id}:${capsule.capturedAt}:`;
  return capsule.id.startsWith(prefix) ? capsule.id.slice(prefix.length) : null;
}

export function durableContextCapsuleCheckpointId(sessionId: string): string {
  const normalized = sessionId.trim() || "workspace";
  const restoredPrefix = "workspace:durable-checkpoint:";
  if (normalized.startsWith(restoredPrefix)) {
    const suffix = normalized.slice(restoredPrefix.length);
    if (
      suffix.length === 16
      && [...suffix].every((character) => (
        (character >= "0" && character <= "9")
        || (character >= "a" && character <= "f")
      ))
    ) {
      return `context-capsule:checkpoint:${suffix}`;
    }
  }
  const first = stableContextCapsuleHash(normalized, 0x811c9dc5);
  const second = stableContextCapsuleHash(normalized, 0x9e3779b9);
  return `context-capsule:checkpoint:${first}${second}`;
}

function stableContextCapsuleHash(value: string, seed: number): string {
  let hash = seed >>> 0;
  const bytes = new TextEncoder().encode(value);
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function cloneContextCapsuleWorkObjects(
  state: SurfaceState,
  objective: ObjectiveFrame | null,
): WorkObjectIndex {
  const referencedIds = new Set([
    ...state.relevantContextObjectIds,
    ...(objective?.activeObjectIds ?? []),
    state.foundationCommandMemory.latestEmailId,
    state.foundationCommandMemory.latestEmailAnalysis?.sourceEmailId,
    state.foundationCommandMemory.latestNoteId,
  ].filter((id): id is string => typeof id === "string" && id.length > 0));
  const latestFilePath = state.foundationCommandMemory.latestFilePath;

  return Object.fromEntries(Object.entries(state.workObjects).flatMap(([id, object]) => {
    const isReferencedFile = typeof latestFilePath === "string"
      && object.metadata.path === latestFilePath;
    return referencedIds.has(id) || isReferencedFile
      ? [[id, structuredClone(object)] as const]
      : [];
  }));
}

function restoreContextCapsuleObjectives(
  objectives: ObjectiveFrame[],
  workObjects: WorkObjectIndex,
  session: WorkspaceSession,
) {
  const validActiveObjectIds = new Set([
    ...Object.keys(workObjects),
    ...session.surfaces
      .filter((surface) => surface.status !== "hidden" && surface.role !== "debug")
      .map((surface) => surface.id),
  ]);
  for (const surface of session.surfaces) {
    if (surface.kind !== "email_dashboard") continue;
    const comparison = readValidMailActionGroupComparisonMetadata(surface.props)?.comparison;
    for (const criterion of comparison?.criteria ?? []) {
      validActiveObjectIds.add(criterion.id);
    }
    for (const alternative of comparison?.alternatives ?? []) {
      validActiveObjectIds.add(alternative.id);
    }
  }

  return objectives.map((objective) => ({
    ...objective,
    activeObjectIds: objective.activeObjectIds.filter((id) => validActiveObjectIds.has(id)),
  }));
}

function invalidateConsumedApprovalSnapshots(
  snapshots: Record<string, ContextCapsuleRuntimeSnapshot>,
  consumedApproval: PendingApproval | undefined,
) {
  if (!consumedApproval) {
    return snapshots;
  }

  return Object.fromEntries(Object.entries(snapshots).map(([id, snapshot]) => {
    const snapshotPending = snapshot.foundationCommandMemory.pendingApproval;
    if (!snapshotPending || !samePendingApprovalBinding(snapshotPending, consumedApproval)) {
      return [id, snapshot];
    }
    const { pendingApproval: _consumed, ...referentMemory } = snapshot.foundationCommandMemory;
    void _consumed;
    return [id, {
      ...snapshot,
      foundationCommandMemory: referentMemory,
      workspaceSession: applyWorkspacePatches(
        snapshot.workspaceSession,
        expireUnboundApprovalSurfacePatches(snapshot.workspaceSession),
      ),
    }];
  }));
}

function samePendingApprovalBinding(left: PendingApproval, right: PendingApproval) {
  return left.kind === right.kind
    && left.referentId === right.referentId
    && left.previewRevision === right.previewRevision;
}

// Keep same-launch capture within the durable V1 envelope so a valid capsule
// never becomes unsaveable solely because selection count crossed a boundary.
const CONTEXT_CAPSULE_MAX_SELECTED_SEMANTIC_IDS = 8;

function contextCapsuleCognitiveOperation(
  state: SurfaceState,
  objective: ObjectiveFrame | null,
  hasApprovalSurface: boolean,
): CognitiveOperation {
  if (
    objective?.status === "needs_approval"
    || hasApprovalSurface
    || state.controlPlane.pendingApprovalCount > 0
  ) {
    return "commit";
  }
  if (state.controlPlane.phase === "routing" || state.controlPlane.phase === "running") {
    return "monitor";
  }
  return deriveCognitiveGrammarFromWorkflow(
    deriveWorkspaceCompilerWorkflow(state.workspaceSession, objective),
  );
}

function contextCapsuleSemanticPlanId(
  state: SurfaceState,
  objective: ObjectiveFrame | null,
) {
  if (objective) {
    return objective.id;
  }
  return state.controlPlane.phase !== "idle" || state.controlPlane.workflowKind
    ? state.controlPlane.objectiveId ?? state.controlPlane.graphId
    : null;
}

function contextCapsuleSelectedSemanticIds(
  state: SurfaceState,
  objective: ObjectiveFrame | null,
) {
  if (!objective) {
    return [];
  }
  const allowedSemanticIds = new Set<string>([
    ...Object.keys(state.workObjects).filter((id) => state.workObjects[id]?.id === id),
    ...state.workspaceSession.surfaces
      .filter((surface) => surface.status !== "hidden" && surface.role !== "debug")
      .map((surface) => surface.id),
  ]);
  const preferredFocusedSemanticIds = new Set<string>();
  for (const surface of state.workspaceSession.surfaces) {
    if (surface.kind !== "email_dashboard") continue;
    const metadata = readValidMailActionGroupComparisonMetadata(surface.props);
    for (const criterion of metadata?.comparison?.criteria ?? []) {
      allowedSemanticIds.add(criterion.id);
    }
    for (const alternative of metadata?.comparison?.alternatives ?? []) {
      allowedSemanticIds.add(alternative.id);
      preferredFocusedSemanticIds.add(alternative.id);
    }
  }
  const selected: string[] = [];
  const seen = new Set<string>();
  const orderedObjectIds = [
    ...objective.activeObjectIds.filter((id) => preferredFocusedSemanticIds.has(id)),
    ...objective.activeObjectIds.filter((id) => !preferredFocusedSemanticIds.has(id)),
  ];
  for (const objectId of orderedObjectIds) {
    if (selected.length >= CONTEXT_CAPSULE_MAX_SELECTED_SEMANTIC_IDS) {
      break;
    }
    if (!objectId.trim()
      || objectId !== objectId.trim()
      || seen.has(objectId)
      || !allowedSemanticIds.has(objectId)) {
      continue;
    }
    seen.add(objectId);
    selected.push(objectId);
  }
  return selected;
}

function readContextCapsuleRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readContextCapsuleLabels(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(new Set(
    value
      .filter((item): item is string => typeof item === "string")
      // The persistable projection applies the durable Unicode-scalar bound.
      // Avoid slicing UTF-16 code units here because that can split an emoji.
      .map((item) => item.trim())
      .filter(Boolean),
  )).slice(0, 8);
}

function readContextCapsuleHistory(value: unknown): ReversibleHistoryEntryV1[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const allowedStatuses = new Set<ReversibleHistoryEntryV1["status"]>([
    "available",
    "used",
    "expired",
    "unavailable",
  ]);
  const history: ReversibleHistoryEntryV1[] = [];
  for (const item of value) {
    const record = readContextCapsuleRecord(item);
    if (!record) continue;
    const { id, actionId, label, completedAt, rollbackId, status } = record;
    if (
      typeof id !== "string" || !id.trim() ||
      typeof actionId !== "string" || !actionId.trim() ||
      typeof label !== "string" || !label.trim() ||
      typeof completedAt !== "number" || !Number.isFinite(completedAt) ||
      (rollbackId !== null && rollbackId !== undefined && typeof rollbackId !== "string") ||
      typeof status !== "string" || !allowedStatuses.has(status as ReversibleHistoryEntryV1["status"])
    ) {
      continue;
    }
    history.push({
      id: id.trim(),
      actionId: actionId.trim(),
      label: label.trim().slice(0, 160),
      completedAt,
      rollbackId: typeof rollbackId === "string" && rollbackId.trim()
        ? rollbackId.trim()
        : null,
      status: status as ReversibleHistoryEntryV1["status"],
    });
    if (history.length === 8) break;
  }
  return history;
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
  blockedByAppleOptIn = false,
  preserveExistingSurface = false,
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
      title: blockedByAppleOptIn ? "Apple app access is off" : "Loading local context",
      status: blockedByAppleOptIn ? "needs-configuration" : "loading",
      command: utteranceText,
      adapter,
      summary: blockedByAppleOptIn
        ? "No Apple app adapter will be called until you opt in from Settings."
        : "Calling the local adapter now.",
    },
  };

  const utterancePatch: WorkspacePatch = {
    type: "APPEND_UTTERANCE",
    utterance: { id: crypto.randomUUID(), text: utteranceText, createdAt: now },
  };
  if (preserveExistingSurface) {
    return [utterancePatch];
  }

  return [
    utterancePatch,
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

const LOCAL_FILE_WORK_OBJECT_SOURCES = new Set<WorkObject["source"]>([
  "finder",
  "local_directory",
]);

const LOCAL_FILE_FOUNDATION_ADAPTERS = new Set([
  "read-local-file",
  "search-local-files",
  "tauri-fs",
]);

const LOCAL_FILE_WORKSPACE_SURFACE_IDS = new Set([
  "foundation-file_detail",
  "foundation-files",
  "workspace-files",
]);

const CONTEXT_PROVENANCE_KEYS = new Set([
  "adapter",
  "bridge",
  "connectorid",
  "contextsourceid",
  "provider",
  "source",
  "sourceid",
]);

function removeRevokedContextState(
  state: SurfaceState,
  narrowing: ContextAccessNarrowing,
) {
  const workObjects = Object.fromEntries(
    Object.entries(state.workObjects).filter(([, object]) => (
      !isRevokedContextWorkObject(object, narrowing)
    )),
  ) as WorkObjectIndex;
  const retainedObjectIds = new Set(Object.keys(workObjects));
  const revokedSurfaceIds = new Set(
    state.workspaceSession.surfaces
      .filter((surface) => isRevokedContextSurface(surface, narrowing))
      .map((surface) => surface.id),
  );
  const revokedRequirementSources = revokedObjectiveRequirementSources(narrowing);
  const objectives = state.objectives.map((objective) => ({
    ...objective,
    activeObjectIds: objective.activeObjectIds.filter((id) => retainedObjectIds.has(id)),
    primarySurfaceId: objective.primarySurfaceId && revokedSurfaceIds.has(objective.primarySurfaceId)
      ? undefined
      : objective.primarySurfaceId,
    requiredContext: objective.requiredContext.map((requirement) => (
      revokedRequirementSources.has(requirement.source)
        ? { ...requirement, status: "unavailable" as const }
        : requirement
    )),
    slots: sanitizeRevokedContextRecord(objective.slots, narrowing),
  }));
  const removalPatches: WorkspacePatch[] = [...revokedSurfaceIds]
    .map((surfaceId) => ({ type: "REMOVE_SURFACE" as const, surfaceId }));
  const sanitizedSession = applyWorkspacePatches(state.workspaceSession, removalPatches);
  const sanitizedRecentContext = sanitizeRevokedContextRecord(
    sanitizedSession.recentContext,
    narrowing,
  );
  const revokedPrimarySurface = Boolean(
    state.workspaceSession.primarySurfaceId
    && revokedSurfaceIds.has(state.workspaceSession.primarySurfaceId),
  );
  if (revokedPrimarySurface) {
    delete sanitizedRecentContext.contextResumeBrief;
    delete sanitizedRecentContext.surfaceContinuity;
  }
  const workspaceSession: WorkspaceSession = {
    ...sanitizedSession,
    recentContext: sanitizedRecentContext,
  };

  return {
    workObjects,
    objectives,
    relevantContextObjectIds: state.relevantContextObjectIds.filter((id) => retainedObjectIds.has(id)),
    foundationCommandMemory: removeRevokedContextFoundationMemory(
      state.foundationCommandMemory,
      narrowing,
    ),
    workspaceSession,
    workspacePatches: state.workspacePatches.filter((patch) => (
      !isRevokedContextWorkspacePatch(patch, revokedSurfaceIds, narrowing)
    )),
    lastRoutedAction: isRevokedContextRoutedAction(
      state.lastRoutedAction,
      revokedSurfaceIds,
      narrowing,
    )
      ? null
      : state.lastRoutedAction,
    controlPlane: containsRevokedContextValue(state.controlPlane, narrowing)
      ? createControlPlaneProjection()
      : state.controlPlane,
    lastCapabilityAction: state.lastCapabilityAction
      && (
        isRevokedCapabilityAction(state.lastCapabilityAction, narrowing)
        || (revokedPrimarySurface && Boolean(state.lastResumedContextCapsuleId))
      )
      ? null
      : state.lastCapabilityAction,
  };
}

function revokedObjectiveRequirementSources(narrowing: ContextAccessNarrowing) {
  const sources = new Set<ObjectiveFrame["requiredContext"][number]["source"]>();
  if (narrowing.localFilesFullyRevoked) {
    sources.add("files");
  }
  const appleSourceMap: Partial<Record<ContextSourceId, ObjectiveFrame["requiredContext"][number]["source"]>> = {
    "apple-calendar": "calendar",
    "apple-mail": "mail",
    "apple-notes": "notes",
    "apple-reminders": "reminders",
  };
  narrowing.revokedSourceIds.forEach((sourceId) => {
    const requirementSource = appleSourceMap[sourceId];
    if (requirementSource) {
      sources.add(requirementSource);
    }
  });
  return sources;
}

function removeRevokedContextFoundationMemory(
  memory: FoundationCommandMemory,
  narrowing: ContextAccessNarrowing,
): FoundationCommandMemory {
  if (!memory.latestFilePath || (
    !narrowing.localFilesFullyRevoked
    && !isWithinRevokedFileScope(memory.latestFilePath, narrowing)
  )) {
    return memory;
  }
  const { latestFilePath: _latestFilePath, ...retained } = memory;
  return retained;
}

function sanitizeRevokedContextRecord(
  record: Record<string, unknown>,
  narrowing: ContextAccessNarrowing,
) {
  return Object.fromEntries(
    Object.entries(record).filter(([key, value]) => (
      !isRevokedContextKey(key, narrowing)
      && !containsRevokedContextValue(value, narrowing)
    )),
  );
}

function isRevokedContextWorkObject(
  object: WorkObject,
  narrowing: ContextAccessNarrowing,
) {
  if (LOCAL_FILE_WORK_OBJECT_SOURCES.has(object.source)) {
    return narrowing.localFilesFullyRevoked || containsRevokedContextValue(object, narrowing);
  }
  return object.source === "future_connector"
    && containsRevokedContextValue(object, narrowing);
}

function isRevokedContextSurface(
  surface: SurfaceInstance,
  narrowing: ContextAccessNarrowing,
) {
  return (didLocalFileScopeNarrow(narrowing) && LOCAL_FILE_WORKSPACE_SURFACE_IDS.has(surface.id))
    || containsRevokedContextValue(surface.props, narrowing);
}

function containsRevokedContextValue(
  value: unknown,
  narrowing: ContextAccessNarrowing,
  seen = new WeakSet<object>(),
): boolean {
  if (typeof value === "string") {
    return isWithinRevokedFileScope(value, narrowing);
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);

  return Object.entries(value).some(([key, nested]) => {
    const normalizedKey = key.trim().toLowerCase();
    if (CONTEXT_PROVENANCE_KEYS.has(normalizedKey)
      && typeof nested === "string"
      && isRevokedContextMarker(nested, narrowing)) {
      return true;
    }
    if (normalizedKey === "sourcechips" && Array.isArray(nested)
      && nested.some((chip) => typeof chip === "string" && isRevokedContextMarker(chip, narrowing))) {
      return true;
    }
    return containsRevokedContextValue(nested, narrowing, seen);
  });
}

function isRevokedContextKey(key: string, narrowing: ContextAccessNarrowing) {
  const normalizedKey = normalizeContextMarker(key);
  if (didLocalFileScopeNarrow(narrowing) && ["file-detail", "files", "local-files"].includes(normalizedKey)) {
    return true;
  }
  return narrowing.revokedSourceIds.some((sourceId) => (
    contextSourceAliases(sourceId).has(normalizedKey)
  ));
}

function isRevokedContextMarker(marker: string, narrowing: ContextAccessNarrowing) {
  const normalizedMarker = normalizeContextMarker(marker);
  if (didLocalFileScopeNarrow(narrowing) && (
    LOCAL_FILE_FOUNDATION_ADAPTERS.has(normalizedMarker)
    || contextSourceAliases("local-files").has(normalizedMarker)
  )) {
    return true;
  }
  return narrowing.revokedSourceIds.some((sourceId) => (
    contextSourceAliases(sourceId).has(normalizedMarker)
  ));
}

function contextSourceAliases(sourceId: ContextSourceId) {
  const aliases: Record<ContextSourceId, string[]> = {
    "local-files": [
      "finder",
      "local-directory",
      "local-files",
      "read-local-file",
      "search-local-files",
      "tauri-fs",
    ],
    "apple-calendar": ["apple-calendar", "calendar"],
    "apple-reminders": ["apple-reminders", "reminders"],
    "apple-notes": ["apple-notes", "notes"],
    "apple-mail": ["apple-mail", "mail"],
    "email-account": ["email-account", "gmail", "mail-connector"],
    github: ["github"],
    slack: ["slack"],
    "chatgpt-history": ["chatgpt", "chatgpt-history"],
  };
  return new Set(aliases[sourceId].map(normalizeContextMarker));
}

function normalizeContextMarker(value: string) {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

function isWithinRevokedFileScope(value: string, narrowing: ContextAccessNarrowing) {
  const candidate = normalizeFileReference(value);
  return [
    ...narrowing.revokedTrustedRoots,
    ...narrowing.revokedPersonalFileIndexPaths,
  ].some((scope) => {
    const normalizedScope = normalizeFileReference(scope);
    return normalizedScope === "/"
      ? candidate.startsWith("/")
      : candidate === normalizedScope || candidate.startsWith(`${normalizedScope}/`);
  });
}

function normalizeFileReference(value: string) {
  const normalized = value.trim().replace(/^file:\/\//i, "");
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

function isRevokedContextWorkspacePatch(
  patch: WorkspacePatch,
  revokedSurfaceIds: ReadonlySet<string>,
  narrowing: ContextAccessNarrowing,
) {
  switch (patch.type) {
    case "CREATE_SURFACE":
    case "UPSERT_SURFACE":
      return isRevokedContextSurface(patch.surface, narrowing);
    case "UPDATE_SURFACE":
      return revokedSurfaceIds.has(patch.surfaceId)
        || containsRevokedContextValue(patch.props, narrowing);
    case "REMOVE_SURFACE":
    case "SET_PRIMARY_SURFACE":
    case "COLLAPSE_SURFACE":
      return revokedSurfaceIds.has(patch.surfaceId);
    case "STORE_CONTEXT_RESULT":
      return isRevokedContextKey(patch.key, narrowing)
        || containsRevokedContextValue(patch.value, narrowing);
    default:
      return false;
  }
}

function isRevokedContextRoutedAction(
  action: RoutedVoiceAction | null,
  revokedSurfaceIds: ReadonlySet<string>,
  narrowing: ContextAccessNarrowing,
) {
  if (!action) {
    return false;
  }
  if ("surfaceKind" in action) {
    return narrowing.localFilesFullyRevoked && ["file_detail", "files"].includes(action.surfaceKind);
  }
  if (action.kind === "add_multiple_supporting_surfaces") {
    return narrowing.localFilesFullyRevoked
      && action.surfaceKinds.some((kind) => ["file_detail", "files"].includes(kind));
  }
  return "targetSurfaceId" in action && revokedSurfaceIds.has(action.targetSurfaceId);
}

function isRevokedCapabilityAction(
  action: string,
  narrowing: ContextAccessNarrowing,
) {
  return isRevokedContextMarker(action, narrowing);
}

const APPLE_WORK_OBJECT_SOURCES = new Set<WorkObject["source"]>([
  "apple_mail",
  "apple_calendar",
  "apple_notes",
  "apple_reminders",
]);

const APPLE_CONTEXT_REQUIREMENT_SOURCES = new Set([
  "mail",
  "calendar",
  "notes",
  "reminders",
]);

const APPLE_DERIVED_FOUNDATION_ADAPTERS = new Set([
  "daily_briefing",
  "payment_triage",
  "meeting_prep",
  "load_mail_messages",
  "email_triage_artifact",
  "read_mail_message",
  "analyze_mail_message",
  "create_email_summary_artifact",
  "load_calendar_events",
  "load_reminders",
  "load_notes",
  "read_note",
  "search_contacts",
]);

const APPLE_DERIVED_SOURCE_CHIPS = new Set([
  "calendar",
  "apple calendar",
  "notes",
  "apple notes",
  "mail",
  "apple mail",
  "reminders",
  "apple reminders",
]);

const APPLE_WORKSPACE_SURFACE_IDS = new Set([
  "workspace-calendar",
  "workspace-mail",
  "workspace-notes",
  "workspace-reminders",
]);

function removeAppleDerivedState(state: SurfaceState) {
  const workObjects = Object.fromEntries(
    Object.entries(state.workObjects).filter(([, object]) => !isAppleDerivedWorkObject(object)),
  ) as WorkObjectIndex;
  const retainedObjectIds = new Set(Object.keys(workObjects));
  const appleFoundationSurfaceIds = new Set(
    state.workspaceSession.surfaces
      .filter((surface) => (
        APPLE_WORKSPACE_SURFACE_IDS.has(surface.id) || hasAppleDerivedFoundationProps(surface.props)
      ))
      .map((surface) => surface.id),
  );
  const objectives = state.objectives
    .filter((objective) => !hasAppleMailControlPlaneProvenance(objective.slots.provenance))
    .map((objective) => ({
      ...objective,
      activeObjectIds: objective.activeObjectIds.filter((id) => retainedObjectIds.has(id)),
      primarySurfaceId: objective.primarySurfaceId && appleFoundationSurfaceIds.has(objective.primarySurfaceId)
        ? undefined
        : objective.primarySurfaceId,
      requiredContext: objective.requiredContext.map((requirement) =>
        APPLE_CONTEXT_REQUIREMENT_SOURCES.has(requirement.source)
          ? { ...requirement, status: "unavailable" as const }
          : requirement,
      ),
    }));
  const retainedObjectiveIds = new Set(objectives.map((objective) => objective.id));
  const appleControlPlaneDerived = isAppleMailControlPlaneProjection(state.controlPlane)
    || state.workspaceSession.surfaces.some((surface) => hasAppleMailControlPlaneProvenance(surface.props));
  const revokedAppleControlPlaneSessionIds = appleControlPlaneDerived && state.controlPlane.sessionId
    ? [
        state.controlPlane.sessionId,
        ...state.revokedAppleControlPlaneSessionIds.filter((id) => id !== state.controlPlane.sessionId),
      ].slice(0, 24)
    : state.revokedAppleControlPlaneSessionIds;
  const appleContext: AppleContextState = {
    calendarEvents: [],
    mailMessages: [],
    notes: [],
    reminders: [],
    warnings: [],
    lastSyncedAt: null,
    loading: false,
    error: null,
  };
  const removalPatches: WorkspacePatch[] = [...appleFoundationSurfaceIds]
    .map((surfaceId) => ({ type: "REMOVE_SURFACE" as const, surfaceId }));
  const sanitizedSession = updateAppleWorkspaceSurfaces(
    applyWorkspacePatches(state.workspaceSession, removalPatches),
    appleContext,
    false,
  );
  const workspaceSession: WorkspaceSession = {
    ...sanitizedSession,
    recentContext: Object.fromEntries(
      Object.entries(sanitizedSession.recentContext)
        .filter(([, value]) => !containsAppleDerivedValue(value)),
    ),
  };

  return {
    appleContext,
    workObjects,
    objectives,
    activeObjectiveId: state.activeObjectiveId && retainedObjectiveIds.has(state.activeObjectiveId)
      ? state.activeObjectiveId
      : null,
    objectiveHistory: state.objectiveHistory.filter((id) => retainedObjectiveIds.has(id)),
    relevantContextObjectIds: state.relevantContextObjectIds.filter((id) => retainedObjectIds.has(id)),
    foundationCommandMemory: removeAppleDerivedFoundationMemory(state.foundationCommandMemory),
    workspaceSession,
    workspacePatches: state.workspacePatches.filter((patch) => (
      !isAppleDerivedWorkspacePatch(patch, appleFoundationSurfaceIds)
    )),
    lastRoutedAction: isAppleDerivedRoutedAction(state.lastRoutedAction, appleFoundationSurfaceIds)
      ? null
      : state.lastRoutedAction,
    controlPlane: appleControlPlaneDerived ? createControlPlaneProjection() : state.controlPlane,
    revokedAppleControlPlaneSessionIds,
    lastCapabilityAction: state.lastCapabilityAction && (
      APPLE_DERIVED_FOUNDATION_ADAPTERS.has(state.lastCapabilityAction)
      || (state.lastCapabilityAction === "control-plane" && appleControlPlaneDerived)
    )
      ? null
      : state.lastCapabilityAction,
    emailGeneration: { phase: "idle" as const, error: null },
  };
}

function removeAppleDerivedFoundationMemory(memory: FoundationCommandMemory): FoundationCommandMemory {
  const {
    latestEmailId: _latestEmailId,
    latestEmailAnalysis: _latestEmailAnalysis,
    latestNoteId: _latestNoteId,
    ...retained
  } = memory;
  return retained;
}

function hasAppleDerivedFoundationProps(value: unknown) {
  if (!value || typeof value !== "object") {
    return false;
  }
  const adapter = (value as { adapter?: unknown }).adapter;
  const sourceChips = (value as { sourceChips?: unknown }).sourceChips;
  return (typeof adapter === "string" && APPLE_DERIVED_FOUNDATION_ADAPTERS.has(adapter))
    || (Array.isArray(sourceChips) && sourceChips.some((chip) => (
      typeof chip === "string" && APPLE_DERIVED_SOURCE_CHIPS.has(chip.trim().toLowerCase())
    )))
    || hasAppleMailControlPlaneProvenance(value);
}

function hasAppleMailControlPlaneProvenance(value: unknown) {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = "provenance" in value
    ? (value as { provenance?: unknown }).provenance
    : value;
  if (!candidate || typeof candidate !== "object") {
    return false;
  }
  const provenance = candidate as Record<string, unknown>;
  return provenance.owner === "control_plane"
    && provenance.kind === "inbox_triage"
    && provenance.source === "apple_mail"
    && (provenance.sourceCapabilityId === "mail.search" || provenance.sourceCapabilityId === "artifact.create");
}

function isAppleDerivedWorkObject(object: WorkObject) {
  return APPLE_WORK_OBJECT_SOURCES.has(object.source)
    || hasAppleMailControlPlaneProvenance(object.metadata.provenance);
}

function containsAppleDerivedValue(value: unknown, seen = new WeakSet<object>()): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (hasAppleDerivedFoundationProps(value)) {
    return true;
  }
  const source = (value as { source?: unknown }).source;
  if (typeof source === "string" && APPLE_WORK_OBJECT_SOURCES.has(source as WorkObject["source"])) {
    return true;
  }
  return Object.values(value).some((nested) => containsAppleDerivedValue(nested, seen));
}

function isAppleDerivedWorkspacePatch(
  patch: WorkspacePatch,
  appleSurfaceIds: ReadonlySet<string>,
) {
  switch (patch.type) {
    case "CREATE_SURFACE":
    case "UPSERT_SURFACE":
      return hasAppleDerivedFoundationProps(patch.surface.props) || APPLE_WORKSPACE_SURFACE_IDS.has(patch.surface.id);
    case "UPDATE_SURFACE":
      return containsAppleDerivedValue(patch.props) || appleSurfaceIds.has(patch.surfaceId) || APPLE_WORKSPACE_SURFACE_IDS.has(patch.surfaceId);
    case "REMOVE_SURFACE":
    case "SET_PRIMARY_SURFACE":
    case "COLLAPSE_SURFACE":
      return appleSurfaceIds.has(patch.surfaceId) || APPLE_WORKSPACE_SURFACE_IDS.has(patch.surfaceId);
    case "STORE_CONTEXT_RESULT":
      return containsAppleDerivedValue(patch.value);
    default:
      return false;
  }
}

function isAppleDerivedRoutedAction(
  action: RoutedVoiceAction | null,
  appleSurfaceIds: ReadonlySet<string>,
) {
  if (!action) {
    return false;
  }
  if ("surfaceKind" in action) {
    return ["calendar", "mail", "notes", "reminders"].includes(action.surfaceKind);
  }
  if (action.kind === "add_multiple_supporting_surfaces") {
    return action.surfaceKinds.some((kind) => ["calendar", "mail", "notes", "reminders"].includes(kind));
  }
  return "targetSurfaceId" in action && appleSurfaceIds.has(action.targetSurfaceId);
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

const RENDERED_TABLE_CONTEXT_REQUIREMENT_ID = "analyze_file_or_table_surface";

function resolveRenderedTableObjectiveReference(
  session: WorkspaceSession,
  action: RoutedVoiceAction,
  objectives: ObjectiveFrame[],
) {
  const surface = readRoutedTypedAlignedTableSurface(session, action, []);
  if (!surface) return null;

  return objectives
    .filter((objective) => (
      objective.kind === "analyze_file_or_table"
      && objective.primarySurfaceId === surface.id
      && objective.activeObjectIds.includes(surface.id)
      && objective.requiredContext.some((requirement) => (
        requirement.id === RENDERED_TABLE_CONTEXT_REQUIREMENT_ID
        && requirement.source === "surface"
        && requirement.status === "available"
      ))
    ))
    .sort((left, right) => right.updatedAt - left.updatedAt)[0]?.id ?? null;
}

function reconcileRenderedTableObjective(
  objectives: ObjectiveFrame[],
  activeObjectiveId: string | null,
  session: WorkspaceSession,
  action: RoutedVoiceAction,
  patches: WorkspacePatch[],
) {
  if (!activeObjectiveId) return objectives;
  const surface = readRoutedTypedAlignedTableSurface(session, action, patches);
  if (!surface) return objectives;

  return objectives.map((objective) => {
    if (objective.id !== activeObjectiveId || objective.kind !== "analyze_file_or_table") {
      return objective;
    }

    return {
      ...objective,
      status: "active" as const,
      primarySurfaceId: surface.id,
      activeObjectIds: Array.from(new Set([...objective.activeObjectIds, surface.id])),
      requiredContext: [
        {
          id: RENDERED_TABLE_CONTEXT_REQUIREMENT_ID,
          source: "surface" as const,
          reason: "The validated typed table is rendered in the workspace.",
          status: "available" as const,
        },
        ...objective.requiredContext.filter((requirement) => (
          requirement.source !== "files"
          && requirement.id !== RENDERED_TABLE_CONTEXT_REQUIREMENT_ID
        )),
      ],
      // This objective inspects an app-owned table that is already present.
      // Advertising a file read here would invent work that is not pending.
      plannedActions: objective.plannedActions.filter((plannedAction) => (
        plannedAction.capabilityId !== "files.read"
      )),
      updatedAt: Date.now(),
    };
  });
}

function readRoutedTypedAlignedTableSurface(
  session: WorkspaceSession,
  action: RoutedVoiceAction,
  patches: WorkspacePatch[],
) {
  const patchedSurfaceId = patches.find((patch) => (
    (patch.type === "CREATE_SURFACE" || patch.type === "UPSERT_SURFACE")
    && patch.surface.kind === "table"
  ));
  const surfaceId = action.kind === "focus_existing_surface"
    ? action.targetSurfaceId
    : patchedSurfaceId && (patchedSurfaceId.type === "CREATE_SURFACE" || patchedSurfaceId.type === "UPSERT_SURFACE")
      ? patchedSurfaceId.surface.id
      : null;
  if (!surfaceId) return null;

  const surface = session.surfaces.find((candidate) => (
    candidate.id === surfaceId
    && candidate.kind === "table"
    && candidate.status !== "hidden"
  ));
  if (!surface) return null;

  const semanticMetadata = readWorkspaceSurfaceSemanticMetadata(
    surface.props,
    new Set(session.surfaces.map((candidate) => candidate.id)),
  );
  return semanticMetadata.status === "valid" && semanticMetadata.metadata.alignedTable
    ? surface
    : null;
}

function syncEmailApprovalObjective(
  objectives: ObjectiveFrame[],
  activeObjectiveId: string | null,
  session: WorkspaceSession,
  memory: FoundationCommandMemory,
) {
  const activeObjective = getActiveObjective(objectives, activeObjectiveId);
  if (
    !activeObjective
    || (activeObjective.kind !== "draft_email" && activeObjective.kind !== "reply_to_email")
  ) {
    return objectives;
  }

  const pending = memory.pendingApproval;
  const hasExactPendingSend = pending?.kind === WORKSPACE_EMAIL_SEND_ACTION_ID
    && isPendingApprovalBoundToCurrentSurface(pending, session);
  const hasPendingSendAction = activeObjective.plannedActions.some(
    (action) => action.id === WORKSPACE_EMAIL_SEND_ACTION_ID,
  );

  if (
    hasExactPendingSend
    && pending
    && activeObjective.status === "needs_approval"
    && activeObjective.primarySurfaceId === pending.referentId
    && activeObjective.activeObjectIds.includes(pending.referentId)
    && activeObjective.plannedActions.length === 1
    && activeObjective.plannedActions[0]?.id === WORKSPACE_EMAIL_SEND_ACTION_ID
    && activeObjective.plannedActions[0].capabilityId === "mail.draft"
    && activeObjective.plannedActions[0].requiresApproval
  ) {
    return objectives;
  }

  if (!hasExactPendingSend && !hasPendingSendAction && activeObjective.status !== "needs_approval") {
    return objectives;
  }

  return objectives.map((objective) => {
    if (objective.id !== activeObjective.id) return objective;
    if (hasExactPendingSend && pending) {
      return {
        ...objective,
        status: "needs_approval" as const,
        primarySurfaceId: pending.referentId,
        activeObjectIds: Array.from(new Set([...objective.activeObjectIds, pending.referentId])),
        plannedActions: [{
          id: WORKSPACE_EMAIL_SEND_ACTION_ID,
          capabilityId: "mail.draft" as const,
          label: "Open in Mail for review",
          requiresApproval: true,
        }],
        updatedAt: Date.now(),
      };
    }

    return {
      ...objective,
      status: objective.status === "needs_approval" ? ("active" as const) : objective.status,
      plannedActions: createPlannedActions(objective.kind),
      updatedAt: Date.now(),
    };
  });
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
