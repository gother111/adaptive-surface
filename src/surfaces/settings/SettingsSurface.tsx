import { useEffect, useMemo, useState, type ReactNode } from "react";
import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import {
  BadgeAlert,
  BrainCircuit,
  CalendarDays,
  DatabaseZap,
  Eye,
  FolderCog,
  History,
  Images,
  KeyRound,
  Mail,
  Map as MapIcon,
  Mic2,
  Network,
  NotebookPen,
  RefreshCw,
  ScrollText,
  ShieldCheck,
} from "lucide-react";
import { Presence } from "@/components/motion/Presence";
import { createMotionTransition, getMotionPresetVariants } from "@/components/motion/presets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IndexingProgress } from "@/components/context/IndexingProgress";
import { SourceHealthPanel } from "@/components/context/SourceHealthPanel";
import type { SourceHealthSettingsTargetId } from "@/components/context/source-health";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  contextEmbedSource,
  contextListGrants,
  contextListSources,
  contextGetBrowserBridgeStatus,
  contextGetCalendarSyncStatus,
  contextGetSemanticStatus,
  contextGetPhotosStatus,
  contextGetPhotosSyncStatus,
  contextRevealPairingToken,
  contextRequestPhotosAccess,
  contextRevokePermission,
  contextRotatePairingToken,
  contextSetEmbeddingModel,
  contextSyncCalendar,
  contextSyncPhotos,
} from "@/context-fabric/fabric-api";
import {
  PermissionLevel,
  type BrowserBridgeStatus,
  type CalendarSyncRunState,
  type ContextSourceWithGrantLevel,
  type PermissionGrantRecord,
  type PhotosAuthorizationSnapshot,
  type PhotosSyncRunState,
  type SemanticLayerStatus,
} from "@/context-fabric/types";
import {
  getAppleAppBridgeGateStatus,
  loadAppleContextBundle,
  loadExternalAuthRequirements,
  loadLocalContextPreview,
  subscribeAppleAppBridgeGateStatus,
  type AppleAppBridgeGateStatus,
} from "@/lib/context-api";
import { isTauriRuntime } from "@/lib/tauri";
import { createLatestRequestGuard } from "@/lib/latest-request-guard";
import { productErrorMessage } from "@/lib/product-feedback";
import { useContextCapsulePersistenceLifecycle } from "@/context-capsules/tauri-lifecycle";
import { ChatGptMemoryImportSettingsCard } from "@/experiments/chatgpt-context-import/ChatGptMemoryImportSettingsCard";
import { CHATGPT_CONTEXT_IMPORT_ENABLED } from "@/experiments/chatgpt-context-import/feature-flag";
import { useChatGptContextSessionStatus } from "@/experiments/chatgpt-context-import/session-store";
import {
  LOCAL_INTELLIGENCE_PRESETS,
  isSelectableRoutingModelId,
  selectGenerationModelId,
  selectRoutingModelId,
} from "@/model-intent/model-intent-routing";
import { SurfaceHeader } from "@/surfaces/shared/SurfaceHeader";
import { useSurfaceStore, type AppleContextRequestToken } from "@/stores/useSurfaceStore";
import type {
  AppleCalendarEvent,
  AppleContextBundle,
  AppleContextWarning,
  AppleMailMessage,
  AppleNotePreview,
  ExternalAuthRequirement,
  LocalContextPreview,
} from "@/types/context";
import type {
  ContextSourceConfig,
  LocalIntelligencePreset,
  SurfaceConfig,
} from "@/types/surface";

interface SettingsSurfaceProps {
  config: SurfaceConfig;
}

type LoadState = "idle" | "loading" | "success" | "error";

export async function loadApplePreviewForSettings(
  token: AppleContextRequestToken,
  boundary: {
    load: () => Promise<AppleContextBundle>;
    isCurrent: (requestToken: AppleContextRequestToken) => boolean;
    commit: (bundle: AppleContextBundle, requestToken: AppleContextRequestToken) => void;
  },
) {
  const preview = await boundary.load();
  if (!boundary.isCurrent(token)) {
    return null;
  }
  boundary.commit(preview, token);
  return boundary.isCurrent(token) ? preview : null;
}

const LOCAL_INTELLIGENCE_PRESET_COPY: Record<
  LocalIntelligencePreset,
  { description: string; detail: string }
> = {
  precision: {
    description: "Best measured routing quality",
    detail: "BF16 specialist with qwen3.5:27b drafting.",
  },
  responsive: {
    description: "Qualification-gated response profile",
    detail: "No smaller candidate matched Precision. Safely using the BF16 router with qwen3.5:27b drafting.",
  },
};

const SETTINGS_CATEGORIES = [
  { id: "essentials", label: "Essentials" },
  { id: "context-privacy", label: "Context & privacy" },
  { id: "advanced", label: "Advanced" },
] as const;

type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number]["id"];

export function SettingsSurface({ config }: SettingsSurfaceProps) {
  const settings = useSurfaceStore((state) => state.settings);
  const updateSettings = useSurfaceStore((state) => state.updateSettings);
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
  const beginAppleContextRequest = useSurfaceStore((state) => state.beginAppleContextRequest);
  const isAppleContextRequestCurrent = useSurfaceStore((state) => state.isAppleContextRequestCurrent);
  const setAppleContextBundle = useSurfaceStore((state) => state.setAppleContextBundle);
  const modelRouting = useSurfaceStore((state) => state.modelRouting);
  const refreshLocalModelStatus = useSurfaceStore((state) => state.refreshLocalModelStatus);
  const voiceProvider = useSurfaceStore((state) => state.voiceProvider);
  const voiceError = useSurfaceStore((state) => state.voiceError);
  const savedContext = useContextCapsulePersistenceLifecycle();
  const chatGptContextSession = useChatGptContextSessionStatus();
  const desktopRuntime = isTauriRuntime();
  const reducedMotion = useReducedMotion() === true;
  const presetSelectionTransition = useMemo(() => createMotionTransition("local-expand"), []);
  const contentUpdateVariants = useMemo(() => getMotionPresetVariants("content-update"), []);
  const localContextConfigured =
    settings.trustedFileRoots.some((path) => path.trim().length > 0) ||
    settings.personalFileIndexPath.trim().length > 0;
  const localContextConfigurationKey = JSON.stringify([
    settings.trustedFileRoots,
    settings.personalFileIndexPath,
  ]);

  const [localPreview, setLocalPreview] = useState<LocalContextPreview | null>(null);
  const [localState, setLocalState] = useState<LoadState>("idle");
  const [localError, setLocalError] = useState<string | null>(null);
  const [localPreviewRequests] = useState(createLatestRequestGuard);

  const [applePreview, setApplePreview] = useState<AppleContextBundle | null>(null);
  const [appleState, setAppleState] = useState<LoadState>("idle");
  const [appleError, setAppleError] = useState<string | null>(null);
  const [appleGateStatus, setAppleGateStatus] = useState<AppleAppBridgeGateStatus>(
    getAppleAppBridgeGateStatus,
  );

  const [authRequirements, setAuthRequirements] = useState<ExternalAuthRequirement[]>([]);
  const [authState, setAuthState] = useState<LoadState>("idle");
  const [authError, setAuthError] = useState<string | null>(null);

  const [fabricSources, setFabricSources] = useState<ContextSourceWithGrantLevel[]>([]);
  const [fabricGrants, setFabricGrants] = useState<Record<string, PermissionGrantRecord[]>>({});
  const [fabricState, setFabricState] = useState<LoadState>("idle");
  const [fabricError, setFabricError] = useState<string | null>(null);
  const [revokingGrantId, setRevokingGrantId] = useState<string | null>(null);
  const [browserBridgeStatus, setBrowserBridgeStatus] = useState<BrowserBridgeStatus | null>(null);
  const [browserBridgeState, setBrowserBridgeState] = useState<LoadState>("idle");
  const [browserBridgeError, setBrowserBridgeError] = useState<string | null>(null);
  const [browserBridgeToken, setBrowserBridgeToken] = useState<string | null>(null);
  const [browserBridgeTokenAction, setBrowserBridgeTokenAction] = useState<"reveal" | "rotate" | null>(null);
  const [calendarSyncStatus, setCalendarSyncStatus] = useState<CalendarSyncRunState | null>(null);
  const [calendarSyncState, setCalendarSyncState] = useState<LoadState>("idle");
  const [calendarSyncError, setCalendarSyncError] = useState<string | null>(null);
  const [calendarSyncAction, setCalendarSyncAction] = useState(false);
  const [photosStatus, setPhotosStatus] = useState<PhotosAuthorizationSnapshot | null>(null);
  const [photosStatusState, setPhotosStatusState] = useState<LoadState>("idle");
  const [photosStatusError, setPhotosStatusError] = useState<string | null>(null);
  const [photosSyncStatus, setPhotosSyncStatus] = useState<PhotosSyncRunState | null>(null);
  const [photosSyncState, setPhotosSyncState] = useState<LoadState>("idle");
  const [photosSyncError, setPhotosSyncError] = useState<string | null>(null);
  const [photosSyncAction, setPhotosSyncAction] = useState(false);
  const [photosAccessAction, setPhotosAccessAction] = useState(false);
  const [semanticStatus, setSemanticStatus] = useState<SemanticLayerStatus | null>(null);
  const [semanticState, setSemanticState] = useState<LoadState>("idle");
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const [semanticActionSourceId, setSemanticActionSourceId] = useState<string | null>(null);
  const [semanticModelInput, setSemanticModelInput] = useState("nomic-embed-text");
  const [semanticModelAction, setSemanticModelAction] = useState(false);
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>("essentials");
  const [pendingContextTarget, setPendingContextTarget] = useState<SourceHealthSettingsTargetId | null>(null);
  const [savedContextClearConfirmationOpen, setSavedContextClearConfirmationOpen] = useState(false);
  const [savedContextClearState, setSavedContextClearState] = useState<LoadState>("idle");

  useEffect(() => {
    if (CHATGPT_CONTEXT_IMPORT_ENABLED && chatGptContextSession.openRequested) {
      setActiveCategory("context-privacy");
    }
  }, [chatGptContextSession.openRequestRevision, chatGptContextSession.openRequested]);

  useEffect(() => {
    localPreviewRequests.invalidate();
    setLocalPreview(null);
    setLocalState("idle");
    setLocalError(null);
    void refreshAuthRequirements();
    void refreshLocalModelStatus();
    return () => localPreviewRequests.invalidate();
    // Local paths are read only after the user explicitly requests a preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localContextConfigurationKey]);

  useEffect(() => {
    void refreshContextFabricSources();
    void refreshBrowserBridgeStatus();
    void refreshCalendarSyncStatus();
    void refreshPhotosStatus();
    void refreshPhotosSyncStatus();
    void refreshSemanticStatus();
    // The desktop runtime flag is fixed for the lifetime of the app session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!settings.appleScriptEnabled) {
      setApplePreview(null);
      setAppleState("idle");
      setAppleError(null);
    }
  }, [settings.appleScriptEnabled]);

  useEffect(() => subscribeAppleAppBridgeGateStatus((status) => {
    setAppleGateStatus({ ...status });
  }), []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const targetId = window.location.hash.slice(1);
    if (isSourceHealthSettingsTargetId(targetId)) {
      window.requestAnimationFrame(() => jumpToContextSourceTarget(targetId));
    }
  }, []);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      pendingContextTarget === null ||
      activeCategory !== settingsCategoryForContextTarget(pendingContextTarget)
    ) {
      return;
    }

    const animationFrame = window.requestAnimationFrame(() => {
      const target = document.getElementById(pendingContextTarget);
      target?.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true });
      }
      if (window.location.hash === `#${pendingContextTarget}`) {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      }
      setPendingContextTarget(null);
    });

    return () => window.cancelAnimationFrame(animationFrame);
  }, [activeCategory, pendingContextTarget, reducedMotion]);

  function jumpToContextSourceTarget(targetId: SourceHealthSettingsTargetId) {
    if (typeof window !== "undefined") {
      window.location.hash = targetId;
    }
    setActiveCategory(settingsCategoryForContextTarget(targetId));
    setPendingContextTarget(targetId);
  }

  async function refreshLocalPreview() {
    const requestToken = localPreviewRequests.begin();

    if (!localContextConfigured) {
      setLocalPreview(null);
      setLocalState("idle");
      setLocalError(null);
      return;
    }

    setLocalState("loading");
    setLocalError(null);

    try {
      const preview = await loadLocalContextPreview(
        [...settings.trustedFileRoots],
        settings.personalFileIndexPath,
      );
      if (!localPreviewRequests.isCurrent(requestToken)) {
        return;
      }
      setLocalPreview(preview);
      setLocalState("success");
    } catch (error) {
      if (!localPreviewRequests.isCurrent(requestToken)) {
        return;
      }
      setLocalState("error");
      setLocalError(productErrorMessage("settings: local context", error, "Local context could not be loaded. Try again."));
    }
  }

  async function clearAllSavedContext() {
    setSavedContextClearState("loading");
    const cleared = await savedContext.clearCapsules();
    setSavedContextClearConfirmationOpen(false);
    setSavedContextClearState(cleared ? "success" : "error");
  }

  async function refreshApplePreview() {
    const requestToken = beginAppleContextRequest();
    if (!requestToken) {
      setAppleState("idle");
      setAppleError("Enable Apple app bridge before reading Calendar, Notes, or Mail previews.");
      return;
    }
    setAppleState("loading");
    setAppleError(null);

    try {
      const preview = await loadApplePreviewForSettings(requestToken, {
        load: loadAppleContextBundle,
        isCurrent: isAppleContextRequestCurrent,
        commit: setAppleContextBundle,
      });
      if (!preview) {
        return;
      }
      setApplePreview(preview);
      setAppleState("success");
    } catch (error) {
      if (!isAppleContextRequestCurrent(requestToken)) {
        return;
      }
      setAppleState("error");
      setAppleError(productErrorMessage("settings: Apple context", error, "Apple app context could not be loaded. Try again."));
    }
  }

  async function refreshAuthRequirements() {
    setAuthState("loading");
    setAuthError(null);

    try {
      const requirements = await loadExternalAuthRequirements();
      setAuthRequirements(requirements);
      setAuthState("success");
    } catch (error) {
      setAuthState("error");
      setAuthError(productErrorMessage("settings: connected accounts", error, "Connected-account requirements could not be loaded."));
    }
  }

  async function refreshContextFabricSources() {
    if (!desktopRuntime) {
      setFabricState("idle");
      setFabricError(null);
      return;
    }

    setFabricState("loading");
    setFabricError(null);

    try {
      const sources = await contextListSources();
      const grantsBySource = await Promise.all(
        sources.map(async (item) => {
          const grants = await contextListGrants(item.source.id);
          return [item.source.id, grants] as const;
        }),
      );

      setFabricSources(sources);
      setFabricGrants(Object.fromEntries(grantsBySource));
      setFabricState("success");
    } catch (error) {
      setFabricState("error");
      setFabricError(productErrorMessage("settings: Context Fabric sources", error, "Context sources could not be loaded. Try again."));
    }
  }

  async function refreshBrowserBridgeStatus() {
    if (!desktopRuntime) {
      setBrowserBridgeState("idle");
      setBrowserBridgeError(null);
      return;
    }

    setBrowserBridgeState("loading");
    setBrowserBridgeError(null);

    try {
      const status = await contextGetBrowserBridgeStatus();
      setBrowserBridgeStatus(status);
      setBrowserBridgeState("success");
    } catch (error) {
      setBrowserBridgeState("error");
      setBrowserBridgeError(productErrorMessage("settings: browser bridge", error, "Browser connection status could not be loaded."));
    }
  }

  async function refreshCalendarSyncStatus() {
    if (!desktopRuntime) {
      setCalendarSyncState("idle");
      setCalendarSyncError(null);
      return;
    }

    setCalendarSyncState("loading");
    setCalendarSyncError(null);

    try {
      const status = await contextGetCalendarSyncStatus();
      setCalendarSyncStatus(status);
      setCalendarSyncState("success");
    } catch (error) {
      setCalendarSyncState("error");
      setCalendarSyncError(productErrorMessage("settings: Calendar sync", error, "Calendar sync status could not be loaded."));
    }
  }

  async function refreshPhotosStatus() {
    if (!desktopRuntime) {
      setPhotosStatusState("idle");
      setPhotosStatusError(null);
      return;
    }

    setPhotosStatusState("loading");
    setPhotosStatusError(null);

    try {
      const status = await contextGetPhotosStatus();
      setPhotosStatus(status);
      setPhotosStatusState("success");
    } catch (error) {
      setPhotosStatusState("error");
      setPhotosStatusError(productErrorMessage("settings: Photos access", error, "Photos access status could not be loaded."));
    }
  }

  async function refreshPhotosSyncStatus() {
    if (!desktopRuntime) {
      setPhotosSyncState("idle");
      setPhotosSyncError(null);
      return;
    }

    setPhotosSyncState("loading");
    setPhotosSyncError(null);

    try {
      const status = await contextGetPhotosSyncStatus();
      setPhotosSyncStatus(status);
      setPhotosSyncState("success");
    } catch (error) {
      setPhotosSyncState("error");
      setPhotosSyncError(productErrorMessage("settings: Photos sync", error, "Photos sync status could not be loaded."));
    }
  }

  async function refreshSemanticStatus() {
    if (!desktopRuntime) {
      setSemanticState("idle");
      setSemanticError(null);
      return;
    }

    setSemanticState("loading");
    setSemanticError(null);

    try {
      const status = await contextGetSemanticStatus();
      setSemanticStatus(status);
      setSemanticModelInput(status.modelId);
      setSemanticState("success");
    } catch (error) {
      setSemanticState("error");
      setSemanticError(productErrorMessage("settings: semantic search", error, "Semantic search status could not be loaded."));
    }
  }

  async function requestPhotosAccess() {
    setPhotosAccessAction(true);
    setPhotosStatusError(null);

    try {
      const status = await contextRequestPhotosAccess();
      setPhotosStatus(status);
      setPhotosStatusState("success");
    } catch (error) {
      setPhotosStatusError(productErrorMessage("settings: request Photos access", error, "Photos access could not be requested."));
      await refreshPhotosStatus();
    } finally {
      setPhotosAccessAction(false);
    }
  }

  async function syncCalendarNow() {
    setCalendarSyncAction(true);
    setCalendarSyncError(null);

    try {
      await contextSyncCalendar();
      await Promise.all([
        refreshCalendarSyncStatus(),
        refreshContextFabricSources(),
      ]);
    } catch (error) {
      setCalendarSyncError(productErrorMessage("settings: start Calendar sync", error, "Calendar sync could not start. Try again."));
      await Promise.all([
        refreshCalendarSyncStatus(),
        refreshContextFabricSources(),
      ]);
    } finally {
      setCalendarSyncAction(false);
    }
  }

  async function syncPhotosNow() {
    setPhotosSyncAction(true);
    setPhotosSyncError(null);

    try {
      await contextSyncPhotos();
      await Promise.all([
        refreshPhotosSyncStatus(),
        refreshPhotosStatus(),
        refreshContextFabricSources(),
      ]);
    } catch (error) {
      setPhotosSyncError(productErrorMessage("settings: start Photos sync", error, "Photos sync could not start. Try again."));
      await Promise.all([
        refreshPhotosSyncStatus(),
        refreshPhotosStatus(),
        refreshContextFabricSources(),
      ]);
    } finally {
      setPhotosSyncAction(false);
    }
  }

  async function embedSourceNow(sourceId: string) {
    setSemanticActionSourceId(sourceId);
    setSemanticError(null);

    try {
      await contextEmbedSource(sourceId);
      await refreshSemanticStatus();
    } catch (error) {
      setSemanticError(productErrorMessage("settings: start semantic indexing", error, "Semantic indexing could not start. Try again."));
      await refreshSemanticStatus();
    } finally {
      setSemanticActionSourceId(null);
    }
  }

  async function saveSemanticModel() {
    setSemanticModelAction(true);
    setSemanticError(null);

    try {
      const status = await contextSetEmbeddingModel(semanticModelInput || null);
      setSemanticStatus(status);
      setSemanticModelInput(status.modelId);
      setSemanticState("success");
    } catch (error) {
      setSemanticError(productErrorMessage("settings: save semantic model", error, "The semantic model could not be saved."));
    } finally {
      setSemanticModelAction(false);
    }
  }

  async function revealBrowserBridgeToken() {
    setBrowserBridgeTokenAction("reveal");
    setBrowserBridgeError(null);

    try {
      const token = await contextRevealPairingToken();
      setBrowserBridgeToken(token);
      await refreshBrowserBridgeStatus();
    } catch (error) {
      setBrowserBridgeError(productErrorMessage("settings: reveal browser token", error, "The browser pairing token could not be revealed."));
    } finally {
      setBrowserBridgeTokenAction(null);
    }
  }

  async function rotateBrowserBridgeToken() {
    setBrowserBridgeTokenAction("rotate");
    setBrowserBridgeError(null);

    try {
      const token = await contextRotatePairingToken();
      setBrowserBridgeToken(token);
      await refreshBrowserBridgeStatus();
    } catch (error) {
      setBrowserBridgeError(productErrorMessage("settings: rotate browser token", error, "The browser pairing token could not be rotated."));
    } finally {
      setBrowserBridgeTokenAction(null);
    }
  }

  async function revokeContextGrant(grantId: string) {
    setRevokingGrantId(grantId);
    setFabricError(null);

    try {
      await contextRevokePermission(grantId);
      await refreshContextFabricSources();
    } catch (error) {
      setFabricError(productErrorMessage("settings: revoke source access", error, "Source access could not be revoked. Try again."));
    } finally {
      setRevokingGrantId(null);
    }
  }

  const generationModels = modelRouting.localModel?.models.filter((model) => model.canGenerate) ?? [];
  const routingModels = generationModels.filter((model) => isSelectableRoutingModelId(model.name));
  const activePreset = LOCAL_INTELLIGENCE_PRESETS[settings.localIntelligencePreset];
  const effectiveRoutingModel = modelRouting.localModel
    ? selectRoutingModelId(
        settings.routingModelId,
        modelRouting.localModel,
        settings.localIntelligencePreset,
      )
    : settings.routingModelId;
  const effectiveGenerationModel = modelRouting.localModel
    ? selectGenerationModelId(
        settings.generationModelId,
        modelRouting.localModel,
        settings.localIntelligencePreset,
      )
    : settings.generationModelId;
  const routingSelectionUnavailable = Boolean(
    settings.routingModelId && !routingModels.some((model) => model.name === settings.routingModelId),
  );
  const generationSelectionUnavailable = Boolean(
    settings.generationModelId && !generationModels.some((model) => model.name === settings.generationModelId),
  );
  const automaticRoutingFallback = Boolean(
    !settings.routingModelId &&
    modelRouting.localModel?.reachable &&
    effectiveRoutingModel &&
    effectiveRoutingModel !== activePreset.routingModelIds[0],
  );
  const automaticGenerationFallback = Boolean(
    !settings.generationModelId &&
    modelRouting.localModel?.reachable &&
    effectiveGenerationModel &&
    effectiveGenerationModel !== activePreset.generationModelIds[0],
  );
  const qualificationFallback = Boolean(
    !settings.routingModelId && activePreset.qualificationState === "fallback",
  );
  const checkingModels = modelRouting.statusChecking;
  const activeCategoryLabel = SETTINGS_CATEGORIES.find((category) => category.id === activeCategory)?.label ?? "Settings";

  return (
    <div className="m3-settings-surface mx-auto flex h-[calc(100vh-13rem)] max-w-6xl flex-col gap-8 overflow-y-auto px-8 pb-8 pt-8">
      <SurfaceHeader title={config.title} subtitle={config.subtitle} status={config.streamStatus} />

      <nav aria-label="Settings categories" className="flex flex-wrap gap-1">
        {SETTINGS_CATEGORIES.map((category) => (
          <Button
            key={category.id}
            type="button"
            size="sm"
            variant={activeCategory === category.id ? "secondary" : "ghost"}
            aria-pressed={activeCategory === category.id}
            aria-controls="settings-category-panel"
            onClick={() => setActiveCategory(category.id)}
          >
            {category.label}
          </Button>
        ))}
      </nav>

      {activeCategory === "essentials" ? (
        <div
          id="settings-category-panel"
          role="region"
          aria-label={`${activeCategoryLabel} settings`}
          className="grid gap-4 xl:grid-cols-2"
        >
          <section className="surface-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Network className="size-5 text-primary" />
              <h4 className="text-sm font-semibold">Local intelligence</h4>
            </div>
            <Badge variant={modelRouting.localModel?.generationReady ? "secondary" : "outline"}>
              {modelRouting.localModel?.generationReady
                ? "Generation ready"
                : modelRouting.localModel?.reachable
                  ? "Model needed"
                  : "Ollama not detected"}
            </Badge>
          </div>
          <div className="mt-4 surface-subpanel p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium">
                  <BrainCircuit className="size-4 text-primary" />
                  Local model roles
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Routing: {effectiveRoutingModel || "not ready"} · Drafting: {effectiveGenerationModel || "not ready"}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void refreshLocalModelStatus()}
                disabled={checkingModels}
                aria-busy={checkingModels}
              >
                <RefreshCw className={checkingModels ? "animate-spin" : undefined} />
                {checkingModels ? "Checking" : "Check"}
              </Button>
            </div>
            <p className="mt-3 text-sm leading-6 text-muted-foreground" role="status" aria-live="polite">
              {modelRouting.localModel?.message ??
                "Ollama powers intent refinement and drafting through the configured server. Mail-content calls require loopback, bypass proxies, and reject redirects, but Adaptive Surface cannot authenticate the listener or verify whether it retains content. This 32 GB setup recommends qwen3.5:27b."}
            </p>
            <fieldset className="mt-4 space-y-3" aria-describedby="local-intelligence-preset-help">
              <legend className="text-sm font-medium">Runtime preset</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {(Object.keys(LOCAL_INTELLIGENCE_PRESETS) as LocalIntelligencePreset[]).map((preset) => {
                  const selected = settings.localIntelligencePreset === preset;
                  const definition = LOCAL_INTELLIGENCE_PRESETS[preset];
                  const copy = LOCAL_INTELLIGENCE_PRESET_COPY[preset];
                  return (
                    <m.label
                      key={preset}
                      htmlFor={`local-intelligence-preset-${preset}`}
                      className={`relative isolate flex cursor-pointer gap-3 overflow-hidden rounded-lg border px-3 py-3 transition-colors ${
                        selected
                          ? "border-primary/60"
                          : "border-border/70 bg-background/35 hover:border-primary/35"
                      }`}
                    >
                      {selected ? (
                        <m.span
                          aria-hidden="true"
                          className="absolute inset-0 -z-10 bg-primary/10"
                          layoutId={reducedMotion ? undefined : "local-intelligence-preset-selection"}
                          initial={reducedMotion ? { opacity: 0 } : false}
                          animate={{ opacity: 1 }}
                          transition={reducedMotion ? { duration: 0.12 } : presetSelectionTransition}
                        />
                      ) : null}
                      <input
                        id={`local-intelligence-preset-${preset}`}
                        type="radio"
                        name="local-intelligence-preset"
                        value={preset}
                        checked={selected}
                        onChange={() => updateSettings({ localIntelligencePreset: preset })}
                        className="mt-0.5 size-4 shrink-0 accent-primary"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold">{definition.label}</span>
                        <span className="mt-0.5 block text-xs text-foreground">{copy.description}</span>
                        <span className="mt-1 block text-xs leading-5 text-muted-foreground">{copy.detail}</span>
                      </span>
                    </m.label>
                  );
                })}
              </div>
              <p id="local-intelligence-preset-help" className="text-xs leading-5 text-muted-foreground">
                Presets choose automatic local models only. Typed capability guards, detail-preservation checks,
                and explicit approval gates stay identical in both modes. Only promoted routing models can be
                selected below; a manual role choice overrides its preset default.
              </p>
            </fieldset>
            <Presence initial={false}>
              {qualificationFallback ? (
                <m.p
                  key="responsive-qualification-fallback"
                  className="mt-3 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-xs leading-5 text-foreground"
                  role="status"
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  Responsive qualification fallback: no smaller routing candidate matched Precision on both the
                  39-case pilot and the 201-case adversarial suite. Seemless is using the promoted BF16 Precision
                  router without weakening schemas, preservation checks, or approval gates.
                </m.p>
              ) : null}
            </Presence>
            {generationModels.length ? (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="routing-model">Routing specialist</Label>
                  <select
                    id="routing-model"
                    className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                    value={settings.routingModelId ?? ""}
                    onChange={(event) => updateSettings({ routingModelId: event.target.value || null })}
                  >
                    <option value="">
                      Automatic{effectiveRoutingModel ? ` (${effectiveRoutingModel})` : ""}
                    </option>
                    {routingSelectionUnavailable ? (
                      <option value={settings.routingModelId ?? ""}>
                        {settings.routingModelId} (unavailable)
                      </option>
                    ) : null}
                    {routingModels.map((model) => (
                      <option key={model.name} value={model.name}>
                        {model.name}
                        {model.parameterSize ? ` (${model.parameterSize})` : ""}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Produces a typed routing hint. It cannot execute an action.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="generation-model">Drafting model</Label>
                  <select
                    id="generation-model"
                    className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                    value={settings.generationModelId ?? ""}
                    onChange={(event) => updateSettings({ generationModelId: event.target.value || null })}
                  >
                    <option value="">
                      Automatic{effectiveGenerationModel ? ` (${effectiveGenerationModel})` : ""}
                    </option>
                    {generationSelectionUnavailable ? (
                      <option value={settings.generationModelId ?? ""}>
                        {settings.generationModelId} (unavailable)
                      </option>
                    ) : null}
                    {generationModels.map((model) => (
                      <option key={model.name} value={model.name}>
                        {model.name}
                        {model.parameterSize ? ` (${model.parameterSize})` : ""}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Writes reviewable surface text; nothing is sent automatically.
                  </p>
                </div>
              </div>
            ) : modelRouting.localModel?.reachable ? (
              <p className="mt-3 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-sm text-foreground">
                The installed embedding model is kept for semantic search. Install <strong>qwen3.5:27b</strong> for
                routing and drafting.
              </p>
            ) : null}
            {routingSelectionUnavailable || generationSelectionUnavailable ? (
              <p className="mt-3 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-xs leading-5 text-foreground" role="status">
                A saved manual model is unavailable or not qualified for its role. Seemless is using the safest
                available automatic fallback for this session without changing your saved override.
              </p>
            ) : automaticRoutingFallback || automaticGenerationFallback ? (
              <p className="mt-3 rounded-md border border-border/70 bg-background/35 px-3 py-2 text-xs leading-5 text-muted-foreground" role="status">
                The preferred {settings.localIntelligencePreset === "responsive" ? "Responsive" : "Precision"}
                {automaticRoutingFallback && automaticGenerationFallback
                  ? " routing and drafting models are"
                  : automaticRoutingFallback
                    ? " routing model is"
                    : " drafting model is"} unavailable. Using {effectiveRoutingModel || "no routing model"} for
                routing and {effectiveGenerationModel || "no drafting model"} for drafting.
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge variant="secondary">Preset: {activePreset.label}</Badge>
              <Badge variant="outline">{modelRouting.localModel?.baseUrl ?? "http://127.0.0.1:11434"}</Badge>
              {effectiveRoutingModel ? <Badge variant="outline">Routing: {effectiveRoutingModel}</Badge> : null}
              {effectiveGenerationModel ? <Badge variant="outline">Drafting: {effectiveGenerationModel}</Badge> : null}
              {modelRouting.localModel?.embeddingReady ? <Badge variant="outline">Embeddings ready</Badge> : null}
              <Badge variant="outline">Runtime: {modelRouting.phase}</Badge>
              {modelRouting.lastRefinement ? (
                <Badge variant="outline">
                  Last routing: {modelRouting.lastRefinement.status}
                  {modelRouting.lastRefinement.latencyMs !== null ? ` · ${modelRouting.lastRefinement.latencyMs}ms` : ""}
                </Badge>
              ) : null}
            </div>
          </div>
          <SettingToggle
            label="Local intent refinement"
            description="Normalize final voice commands with the on-device model. Deterministic routing always renders first; execution stays behind typed routing and approvals."
            checked={settings.modelIntentRoutingEnabled}
            onCheckedChange={(checked) => updateSettings({ modelIntentRoutingEnabled: checked })}
          />
          </section>

          <section className="surface-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Mic2 className="size-5 text-primary" />
              <h4 className="text-sm font-semibold">Voice</h4>
            </div>
            <Badge variant={voiceProvider === "unavailable" ? "outline" : "secondary"}>
              {voiceProvider === "native-macos"
                ? "Local macOS dictation"
                : voiceProvider === "web-speech"
                  ? "Web Speech (browser dev)"
                  : "No provider"}
            </Badge>
          </div>
          <SettingToggle
            label="Continuous listening"
            description="Keep the microphone session open while the work surface is active."
            checked={settings.voiceMode === "continuous"}
            onCheckedChange={(checked) =>
              updateSettings({ voiceMode: checked ? "continuous" : "push-to-talk" })
            }
          />
          {voiceError ? (
            <p className="mt-3 text-sm leading-6 text-destructive">{voiceError}</p>
          ) : (
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              Dictation runs on this Mac through the Speech framework; audio never leaves the device when
              on-device recognition is supported. ⌘⇧Space toggles listening.
            </p>
          )}
          </section>
        </div>
      ) : null}

      {activeCategory === "context-privacy" ? (
        <div
          id="settings-category-panel"
          role="region"
          aria-label={`${activeCategoryLabel} settings`}
          className="grid gap-4 xl:grid-cols-2"
        >
          {CHATGPT_CONTEXT_IMPORT_ENABLED ? <ChatGptMemoryImportSettingsCard /> : null}

          <section className="surface-panel p-5">
          <div className="flex items-center gap-3">
            <KeyRound className="size-5 text-primary" />
            <h4 className="text-sm font-semibold">Permissions</h4>
          </div>
          <SettingToggle
            label="Accessibility bridge"
            description="Needed later for deeper app control, but not for the first read-focused context pass."
            checked={settings.accessibilityEnabled}
            onCheckedChange={(checked) => updateSettings({ accessibilityEnabled: checked })}
          />
          <SettingToggle
            label="Apple app bridge"
            description="Required for local read-only Calendar, Notes, and Mail previews through a narrow allowlisted bridge. Enabling it also authorizes bounded Mail excerpts to be sent to the user-configured loopback Ollama listener for local classification. Treat that listener as a trusted local recipient: Adaptive Surface cannot authenticate it or verify whether it retains content."
            checked={settings.appleScriptEnabled}
            onCheckedChange={(checked) => {
              updateSettings({ appleScriptEnabled: checked });
              if (!checked) {
                setApplePreview(null);
                setAppleState("idle");
                setAppleError(null);
              }
            }}
          />
          {desktopRuntime && appleGateStatus.pending ? (
            <p
              className={`mt-3 text-xs leading-5 ${
                appleGateStatus.syncError ? "text-destructive" : "text-muted-foreground"
              }`}
              role={appleGateStatus.syncError ? "alert" : "status"}
            >
              {appleGateStatus.syncError
                ? "Native Apple bridge synchronization failed. Apple reads and saved-context recovery remain blocked while Seemless retries."
                : "Synchronizing the native Apple bridge. Apple reads and saved-context recovery remain blocked until acknowledgement."}
            </p>
          ) : null}
          </section>

          <section className="surface-panel p-5">
            <div className="flex items-center gap-3">
              <History className="size-5 text-primary" />
              <h4 className="text-sm font-semibold">Saved context</h4>
            </div>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              Seemless keeps up to eight encrypted semantic recovery capsules for seven days.
              Exact surface content, transcripts, message bodies, recipients, and file paths are
              not stored in the durable capsule.
            </p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground" role="status">
              {savedContext.recovery.headers.length > 0
                ? `${savedContext.recovery.headers.length} encrypted saved ${
                    savedContext.recovery.headers.length === 1 ? "context" : "contexts"
                  } currently available.`
                : savedContext.enabled
                  ? "No encrypted saved context is currently available."
                  : "Saved-context management is available in the native desktop app."}
            </p>
            {savedContextClearConfirmationOpen ? (
              <div
                className="surface-subpanel mt-4 p-4"
                role="group"
                aria-labelledby="settings-clear-saved-context-consequence"
              >
                <p id="settings-clear-saved-context-consequence" className="text-sm font-medium">
                  Remove every saved context from Seemless and delete its current local app key?
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  This cannot be undone in this installation. Your active workspace is not deleted.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={savedContextClearState === "loading"}
                    onClick={() => void clearAllSavedContext()}
                  >
                    {savedContextClearState === "loading" ? "Clearing…" : "Confirm clear"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={savedContextClearState === "loading"}
                    onClick={() => setSavedContextClearConfirmationOpen(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                disabled={!desktopRuntime || !savedContext.enabled}
                onClick={() => {
                  setSavedContextClearState("idle");
                  setSavedContextClearConfirmationOpen(true);
                }}
              >
                Clear all saved context
              </Button>
            )}
            {savedContextClearState === "success" ? (
              <p className="mt-3 text-xs leading-5 text-muted-foreground" role="status">
                Saved context was removed from this installation and its current app key was deleted.
                The active workspace remains open.
              </p>
            ) : savedContextClearState === "error" ? (
              <p className="mt-3 text-xs leading-5 text-destructive" role="alert">
                Saved-context removal could not be confirmed. Retry to verify this installation's state.
              </p>
            ) : null}
          </section>

          <section className="surface-panel p-5">
          <div className="flex items-center gap-3">
            <FolderCog className="size-5 text-primary" />
            <h4 className="text-sm font-semibold">Local file context</h4>
          </div>

          <div className="mt-5 space-y-3">
            <Label htmlFor="indexPath">Personal directory index path</Label>
            <Input
              id="indexPath"
              value={settings.personalFileIndexPath}
              placeholder="Optional path selected by the user"
              onChange={(event) => updateSettings({ personalFileIndexPath: event.target.value })}
            />
          </div>

          <div className="mt-5 surface-subpanel p-4">
            <p className="text-sm font-medium">Trusted folders</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {settings.trustedFileRoots.length ? (
                settings.trustedFileRoots.map((path) => (
                  <Badge key={path} variant="secondary" className="bg-surface-2 text-foreground">
                    {path}
                  </Badge>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">No trusted folders selected.</p>
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Folder grants remain managed by the existing Context Map access boundary.
            </p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full sm:w-auto"
                onClick={() => setActiveSurface("context-map")}
              >
                <MapIcon />
                Open Context Map
              </Button>
              <Button
                type="button"
                size="sm"
                className="w-full sm:w-auto"
                onClick={() => void refreshLocalPreview()}
                disabled={!localContextConfigured || localState === "loading"}
              >
                <RefreshCw className={localState === "loading" ? "animate-spin" : undefined} />
                Refresh local context
              </Button>
              <StatusBadge state={localState} />
            </div>
            {localError ? <p className="mt-3 text-sm text-destructive">{localError}</p> : null}
          </div>
          </section>

          <section className="surface-panel p-5 xl:col-span-2">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 size-5 text-primary" />
                <div>
                  <h4 className="text-sm font-semibold">Connected sources</h4>
                  <p className="text-sm text-muted-foreground">
                    Review and remove the metadata access you have granted.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="secondary" size="sm" onClick={() => setActiveSurface("context-map")}>
                  <MapIcon />
                  Open Context Map
                </Button>
                {desktopRuntime ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void refreshContextFabricSources()}
                    disabled={fabricState === "loading"}
                  >
                    <RefreshCw className={fabricState === "loading" ? "animate-spin" : undefined} />
                    Refresh access
                  </Button>
                ) : null}
              </div>
            </div>

            {desktopRuntime ? (
              <>
                <Presence>
                  {fabricError ? (
                    <m.p
                      key="context-access-error"
                      className="mt-4 text-sm text-destructive"
                      variants={contentUpdateVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                    >
                      {fabricError}
                    </m.p>
                  ) : null}
                </Presence>
                <Presence mode="wait">
                  {fabricSources.length ? (
                    <m.div
                      key="context-access-populated"
                      id="context-source-files"
                      tabIndex={-1}
                      className="mt-5 grid gap-4 xl:grid-cols-2"
                      variants={contentUpdateVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                    >
                      {fabricSources.map((item) => (
                        <FabricSourceCard
                          key={item.source.id}
                          item={item}
                          grants={fabricGrants[item.source.id] ?? []}
                          revokingGrantId={revokingGrantId}
                          onRevoke={(grantId) => void revokeContextGrant(grantId)}
                        />
                      ))}
                    </m.div>
                  ) : (
                    <m.div
                      key="context-access-empty"
                      id="context-source-files"
                      tabIndex={-1}
                      variants={contentUpdateVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                    >
                      <EmptyState body="No Context Fabric sources are registered yet. Open the Context Map to add one." />
                    </m.div>
                  )}
                </Presence>
              </>
            ) : (
              <EmptyState body="Source access controls are available inside the Tauri desktop app." />
            )}
          </section>
        </div>
      ) : null}

      {activeCategory === "advanced" ? (
        <div
          id="settings-category-panel"
          role="region"
          aria-label={`${activeCategoryLabel} settings`}
          className="space-y-8"
        >
          <section className="surface-panel p-5">
            <div className="flex items-start gap-3">
              <Network className="mt-0.5 size-5 text-primary" />
              <div>
                <h4 className="text-sm font-semibold">Local intelligence diagnostics</h4>
                <p className="text-sm text-muted-foreground">
                  Runtime details for troubleshooting local routing and drafting.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge variant="outline">{modelRouting.localModel?.baseUrl ?? "http://127.0.0.1:11434"}</Badge>
              {modelRouting.localModel?.embeddingReady ? <Badge variant="outline">Embeddings ready</Badge> : null}
              <Badge variant="outline">Runtime: {modelRouting.phase}</Badge>
              {modelRouting.lastRefinement ? (
                <Badge variant="outline">
                  Last routing: {modelRouting.lastRefinement.status}
                  {modelRouting.lastRefinement.latencyMs !== null ? ` · ${modelRouting.lastRefinement.latencyMs}ms` : ""}
                </Badge>
              ) : null}
            </div>
          </section>

          <section className="surface-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 size-5 text-primary" />
            <div>
              <h4 className="text-sm font-semibold">Context diagnostics</h4>
              <p className="text-sm text-muted-foreground">
                Source health, indexing, sync, and semantic details for troubleshooting.
              </p>
            </div>
          </div>
          <div id="context-source-graph" tabIndex={-1} className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" size="sm" onClick={() => setActiveSurface("context-map")}>
              <MapIcon />
              Open Context Map
            </Button>
            {desktopRuntime ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void refreshContextFabricSources();
                  void refreshBrowserBridgeStatus();
                  void refreshCalendarSyncStatus();
                  void refreshPhotosStatus();
                  void refreshPhotosSyncStatus();
                  void refreshSemanticStatus();
                }}
                disabled={fabricState === "loading" || browserBridgeState === "loading" || calendarSyncState === "loading" || photosStatusState === "loading" || photosSyncState === "loading" || semanticState === "loading"}
              >
                <RefreshCw className={fabricState === "loading" || browserBridgeState === "loading" || calendarSyncState === "loading" || photosStatusState === "loading" || photosSyncState === "loading" || semanticState === "loading" ? "animate-spin" : undefined} />
                Refresh sources
              </Button>
            ) : null}
            {desktopRuntime ? <StatusBadge state={fabricState} /> : null}
          </div>
        </div>

        {desktopRuntime ? (
          <>
            <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
              <SourceHealthPanel onJumpToSettingsTarget={jumpToContextSourceTarget} />
              <IndexingProgress />
            </div>
            <Presence>
              {fabricError ? (
                <m.p
                  key="context-source-error"
                  className="mt-4 text-sm text-destructive"
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  {fabricError}
                </m.p>
              ) : null}
            </Presence>
            <BrowserBridgeRow
              status={browserBridgeStatus}
              state={browserBridgeState}
              error={browserBridgeError}
              token={browserBridgeToken}
              tokenAction={browserBridgeTokenAction}
              onRefresh={() => void refreshBrowserBridgeStatus()}
              onReveal={() => void revealBrowserBridgeToken()}
              onRotate={() => void rotateBrowserBridgeToken()}
            />
            <CalendarSyncRow
              source={fabricSources.find((item) => item.source.id === "app:com.apple.iCal") ?? null}
              status={calendarSyncStatus}
              state={calendarSyncState}
              error={calendarSyncError}
              actionPending={calendarSyncAction}
              onRefresh={() => void refreshCalendarSyncStatus()}
              onSync={() => void syncCalendarNow()}
            />
            <PhotosSyncRow
              source={fabricSources.find((item) => item.source.id === "app:com.apple.Photos") ?? null}
              authStatus={photosStatus}
              authState={photosStatusState}
              authError={photosStatusError}
              syncStatus={photosSyncStatus}
              syncState={photosSyncState}
              syncError={photosSyncError}
              syncActionPending={photosSyncAction}
              accessActionPending={photosAccessAction}
              onRefresh={() => {
                void refreshPhotosStatus();
                void refreshPhotosSyncStatus();
              }}
              onRequestAccess={() => void requestPhotosAccess()}
              onSync={() => void syncPhotosNow()}
            />
            <SemanticLayerRow
              sources={fabricSources}
              status={semanticStatus}
              state={semanticState}
              error={semanticError}
              actionSourceId={semanticActionSourceId}
              modelInput={semanticModelInput}
              modelAction={semanticModelAction}
              onRefresh={() => void refreshSemanticStatus()}
              onModelInputChange={setSemanticModelInput}
              onSaveModel={() => void saveSemanticModel()}
              onEmbed={(sourceId) => void embedSourceNow(sourceId)}
            />

          </>
        ) : (
          <EmptyState body="Context Fabric source controls are available inside the Tauri desktop app. Browser dev mode does not call native source or grant commands." />
        )}
      </section>

      <section className="surface-panel p-5">
        <div className="flex items-center gap-3">
          <DatabaseZap className="size-5 text-primary" />
          <div>
            <h4 className="text-sm font-semibold">Context source policy</h4>
            <p className="text-sm text-muted-foreground">
              This reflects your current approval model, not a generic default.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-4 xl:grid-cols-2">
          {settings.contextSources.map((source) => (
            <ContextSourceCard key={source.id} source={source} />
          ))}
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
        <section className="surface-panel p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ScrollText className="size-5 text-primary" />
              <div>
                <h4 className="text-sm font-semibold">Local context preview</h4>
                <p className="text-sm text-muted-foreground">
                  Preview only the folders and optional index file you explicitly configured.
                </p>
              </div>
            </div>
            <StatusBadge state={localState} />
          </div>

          {localPreview ? (
            <div className="mt-5 space-y-4">
              <div className="grid gap-3 md:grid-cols-4">
                <MetricCard label="Files" value={localPreview.totalFiles.toLocaleString()} />
                <MetricCard label="Folders" value={localPreview.totalDirectories.toLocaleString()} />
                <MetricCard label="Scanned entries" value={localPreview.scannedEntries.toLocaleString()} />
                <MetricCard
                  label="Index file"
                  value={localPreview.indexFound ? "Found" : "Missing"}
                />
              </div>

              <div className="grid gap-4 xl:grid-cols-2">
                <PreviewListCard
                  title="Top file types"
                  items={localPreview.topExtensions.map(
                    (item) => `${item.extension} | ${item.count.toLocaleString()}`,
                  )}
                  emptyLabel="No file extensions found yet."
                />
                <PreviewListCard
                  title="Recent files"
                  items={localPreview.recentFiles.map(
                    (item) =>
                      `${new Date(item.modifiedAtMs).toLocaleString()} | ${shortenPath(item.path)}`,
                  )}
                  emptyLabel="No recent files found yet."
                />
              </div>

              <PreviewListCard
                title="Personal directory index excerpt"
                items={localPreview.indexPreview}
                emptyLabel="The personal directory index file was not found or had no readable lines."
              />
            </div>
          ) : (
            <EmptyState
              body={localContextConfigured
                ? "Run the local context refresh to inspect your configured folders and index file."
                : "Choose a trusted folder or optional index path before loading local context."}
            />
          )}
        </section>

        <section className="surface-panel p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CalendarDays className="size-5 text-primary" />
              <div>
                <h4 className="text-sm font-semibold">Apple app preview</h4>
                <p className="text-sm text-muted-foreground">
                  Pulls typed local read previews from Calendar, Notes, and Mail.
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => void refreshApplePreview()}
              disabled={!settings.appleScriptEnabled || appleState === "loading"}
            >
              <RefreshCw className={appleState === "loading" ? "animate-spin" : undefined} />
              Preview Apple apps
            </Button>
          </div>

          {!settings.appleScriptEnabled ? (
            <p className="mt-4 text-sm text-muted-foreground" role="status">
              Apple app bridge is off. No Calendar, Notes, or Mail preview will be read.
            </p>
          ) : null}

          {appleError ? <p className="mt-4 text-sm text-destructive">{appleError}</p> : null}

          {applePreview ? (
            <div className="mt-5 space-y-4">
              <AppleSourceCard
                title="Calendar"
                icon={CalendarDays}
                items={applePreview.calendarEvents}
                emptyLabel="No calendar preview returned."
                renderItem={(event) => <CalendarPreviewItem event={event} />}
              />
              <AppleSourceCard
                title="Notes"
                icon={NotebookPen}
                items={applePreview.notes}
                emptyLabel="No notes preview returned."
                renderItem={(note) => <NotePreviewItem note={note} />}
              />
              <AppleSourceCard
                title="Mail"
                icon={Mail}
                items={applePreview.mailMessages}
                emptyLabel="No mail preview returned."
                renderItem={(message) => <MailPreviewItem message={message} />}
              />

              {applePreview.warnings.length ? (
                <div className="rounded-md border border-warning/30 bg-warning/10 p-4">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <BadgeAlert className="size-4" />
                    macOS permission warnings
                  </div>
                  <div className="mt-3 space-y-2 text-sm text-muted-foreground">
                    {groupWarnings(applePreview.warnings).map((warningGroup) => (
                      <div key={warningGroup.source}>
                        <p className="font-medium capitalize">{warningGroup.source}</p>
                        {warningGroup.messages.map((message) => (
                          <p key={message}>{message}</p>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <EmptyState body="This will likely trigger macOS automation prompts the first time you run it inside the desktop app." />
          )}
        </section>
      </div>

      <section className="surface-panel p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BadgeAlert className="size-5 text-primary" />
            <div>
              <h4 className="text-sm font-semibold">OAuth blockers still missing</h4>
              <p className="text-sm text-muted-foreground">
                These are the exact app-level inputs the repo still needs before GitHub, Slack, and
                Gmail sign-in can become real.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void refreshAuthRequirements()}
              disabled={authState === "loading"}
            >
              <RefreshCw className={authState === "loading" ? "animate-spin" : undefined} />
              Refresh blockers
            </Button>
            <StatusBadge state={authState} />
          </div>
        </div>

        {authError ? <p className="mt-4 text-sm text-destructive">{authError}</p> : null}

        <div className="mt-5 grid gap-4 xl:grid-cols-3">
          {authRequirements.map((requirement) => (
            <article
              key={requirement.id}
              className="surface-subpanel p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">{requirement.label}</p>
                  <p className="mt-1 text-sm leading-5 text-muted-foreground">
                    {requirement.provider}
                  </p>
                </div>
                <Badge variant="outline">Ready to configure</Badge>
              </div>

              <p className="mt-4 text-sm font-medium">Required values</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {requirement.requiredValues.map((item) => (
                  <Badge key={item} variant="secondary" className="bg-surface-2 text-foreground">
                    {item}
                  </Badge>
                ))}
              </div>

              <p className="mt-4 text-sm font-medium">Redirect strategy</p>
              <p className="mt-1 text-sm leading-5 text-muted-foreground">
                {requirement.redirectStrategy}
              </p>

              <div className="mt-4 space-y-2 text-sm text-muted-foreground">
                {requirement.notes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>
        </div>
      ) : null}
    </div>
  );
}

interface SettingToggleProps {
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

function SettingToggle({ label, description, checked, onCheckedChange }: SettingToggleProps) {
  return (
    <div className="mt-5 flex items-start justify-between gap-4 surface-subpanel p-4">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">{description}</p>
      </div>
      <Switch aria-label={label} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

function ContextSourceCard({ source }: { source: ContextSourceConfig }) {
  return (
    <article className="surface-subpanel p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{source.label}</p>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">{source.description}</p>
        </div>
        <Badge variant={badgeVariantForStatus(source.status)}>{labelForStatus(source.status)}</Badge>
      </div>

      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        <Badge variant="outline">Mode: {labelForMode(source.accessMode)}</Badge>
        <Badge variant="outline">Bridge: {labelForBridge(source.bridge)}</Badge>
        <Badge variant="outline">Writes: {labelForWritePolicy(source.writePolicy)}</Badge>
      </div>

      {source.detail ? (
        <p className="mt-4 text-sm leading-5 text-muted-foreground">{source.detail}</p>
      ) : null}

      {source.userValue ? (
        <p className="mt-3 text-sm leading-5 text-foreground/90">Configured value: {source.userValue}</p>
      ) : null}
    </article>
  );
}

function BrowserBridgeRow({
  status,
  state,
  error,
  token,
  tokenAction,
  onRefresh,
  onReveal,
  onRotate,
}: {
  status: BrowserBridgeStatus | null;
  state: LoadState;
  error: string | null;
  token: string | null;
  tokenAction: "reveal" | "rotate" | null;
  onRefresh: () => void;
  onReveal: () => void;
  onRotate: () => void;
}) {
  const tokenFieldValue = token ?? (status?.tokenExists ? "Click Reveal token to show" : "Click Reveal token to create");
  const bridgeReady = status?.paired ?? false;

  return (
    <article id="context-source-browser" tabIndex={-1} className="mt-5 surface-subpanel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Browser bridge</p>
            <Badge variant={bridgeReady ? "secondary" : "outline"}>
              {bridgeReady ? "Paired" : "Needs pairing"}
            </Badge>
            {status ? <Badge variant="outline">{labelForPermissionLevel(status.effectiveLevel)}</Badge> : null}
          </div>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">
            {status
              ? `${status.source.label} | ${shortenPath(status.source.id)}`
              : "Chrome native messaging source is not loaded yet."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onRefresh} disabled={state === "loading"}>
            <RefreshCw className={state === "loading" ? "animate-spin" : undefined} />
            Refresh
          </Button>
          <StatusBadge state={state} />
        </div>
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
        <Input
          readOnly
          value={tokenFieldValue}
          onClick={() => {
            if (!token) {
              onReveal();
            }
          }}
          className={token ? "font-mono text-xs" : undefined}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={onReveal}
            disabled={tokenAction !== null}
          >
            {tokenAction === "reveal" ? <RefreshCw className="animate-spin" /> : <Eye />}
            Reveal token
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onRotate}
            disabled={tokenAction !== null}
          >
            <RefreshCw className={tokenAction === "rotate" ? "animate-spin" : undefined} />
            Rotate
          </Button>
        </div>
      </div>

      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}

      <div className="mt-4 grid gap-2 text-sm text-muted-foreground md:grid-cols-4">
        <p>Build the host binary.</p>
        <p>Run `scripts/install-browser-bridge.sh &lt;extension-id&gt;`.</p>
        <p>Paste this token in the extension Options page.</p>
        <p>Grant Live context to the browser source.</p>
      </div>
    </article>
  );
}

function CalendarSyncRow({
  source,
  status,
  state,
  error,
  actionPending,
  onRefresh,
  onSync,
}: {
  source: ContextSourceWithGrantLevel | null;
  status: CalendarSyncRunState | null;
  state: LoadState;
  error: string | null;
  actionPending: boolean;
  onRefresh: () => void;
  onSync: () => void;
}) {
  const effectiveLevel = source?.effectiveLevel ?? PermissionLevel.Detected;
  const isRunning = actionPending || status?.status === "queued" || status?.status === "running";
  const summary = status?.lastSummary ?? null;

  return (
    <article id="context-source-calendar" tabIndex={-1} className="mt-5 surface-subpanel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Calendar</p>
            <Badge variant={effectiveLevel >= PermissionLevel.Preview ? "secondary" : "outline"}>
              {labelForPermissionLevel(effectiveLevel)}
            </Badge>
            {status ? <Badge variant="outline">{labelForCalendarSyncStatus(status.status)}</Badge> : null}
          </div>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">
            {source
              ? `${source.source.label} | ${shortenPath(source.source.id)}`
              : "app:com.apple.iCal"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onSync} disabled={isRunning}>
            <RefreshCw className={isRunning ? "animate-spin" : undefined} />
            Sync now
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onRefresh} disabled={state === "loading"}>
            <RefreshCw className={state === "loading" ? "animate-spin" : undefined} />
            Refresh
          </Button>
          <StatusBadge state={state} />
        </div>
      </div>

      {summary ? (
        <div className="mt-4 grid gap-3 text-sm md:grid-cols-5">
          <MetricPill label="Fetched" value={summary.fetched.toLocaleString()} />
          <MetricPill label="Indexed" value={summary.indexed.toLocaleString()} />
          <MetricPill label="Updated" value={summary.updated.toLocaleString()} />
          <MetricPill label="Removed" value={summary.removed.toLocaleString()} />
          <MetricPill label="Duration" value={`${summary.durationMs.toLocaleString()}ms`} />
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">No sync summary yet.</p>
      )}

      {status?.completedAt ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Last completed {new Date(status.completedAt).toLocaleString()}
        </p>
      ) : null}
      {status?.error ? <p className="mt-3 text-sm text-destructive">{status.error}</p> : null}
      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}
    </article>
  );
}

function PhotosSyncRow({
  source,
  authStatus,
  authState,
  authError,
  syncStatus,
  syncState,
  syncError,
  syncActionPending,
  accessActionPending,
  onRefresh,
  onRequestAccess,
  onSync,
}: {
  source: ContextSourceWithGrantLevel | null;
  authStatus: PhotosAuthorizationSnapshot | null;
  authState: LoadState;
  authError: string | null;
  syncStatus: PhotosSyncRunState | null;
  syncState: LoadState;
  syncError: string | null;
  syncActionPending: boolean;
  accessActionPending: boolean;
  onRefresh: () => void;
  onRequestAccess: () => void;
  onSync: () => void;
}) {
  const effectiveLevel = source?.effectiveLevel ?? PermissionLevel.Detected;
  const authorized = authStatus?.authorized ?? false;
  const isRunning = syncActionPending || syncStatus?.status === "queued" || syncStatus?.status === "running";
  const summary = syncStatus?.lastSummary ?? null;

  return (
    <article id="context-source-photos" tabIndex={-1} className="mt-5 surface-subpanel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Images className="size-4 text-primary" />
            <p className="text-sm font-medium">Photos</p>
            <Badge variant={effectiveLevel >= PermissionLevel.Preview ? "secondary" : "outline"}>
              {labelForPermissionLevel(effectiveLevel)}
            </Badge>
            <Badge variant={authorized ? "secondary" : "outline"}>
              {labelForPhotosAuthorization(authStatus)}
            </Badge>
            {syncStatus ? <Badge variant="outline">{labelForCalendarSyncStatus(syncStatus.status)}</Badge> : null}
          </div>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">
            {source
              ? `${source.source.label} | ${shortenPath(source.source.id)}`
              : "app:com.apple.Photos"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onSync} disabled={isRunning}>
            <RefreshCw className={isRunning ? "animate-spin" : undefined} />
            Sync now
          </Button>
          {!authorized ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRequestAccess}
              disabled={accessActionPending}
            >
              <KeyRound className={accessActionPending ? "animate-pulse" : undefined} />
              Request access
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={authState === "loading" || syncState === "loading"}
          >
            <RefreshCw className={authState === "loading" || syncState === "loading" ? "animate-spin" : undefined} />
            Refresh
          </Button>
          <StatusBadge state={authState === "error" ? authState : syncState} />
        </div>
      </div>

      {summary ? (
        <div className="mt-4 grid gap-3 text-sm md:grid-cols-5">
          <MetricPill label="Fetched" value={summary.fetched.toLocaleString()} />
          <MetricPill label="Indexed" value={summary.indexed.toLocaleString()} />
          <MetricPill label="Updated" value={summary.updated.toLocaleString()} />
          <MetricPill label="Removed" value={summary.removed.toLocaleString()} />
          <MetricPill label="Duration" value={`${summary.durationMs.toLocaleString()}ms`} />
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">No sync summary yet.</p>
      )}

      {authStatus ? (
        <p className="mt-3 text-xs text-muted-foreground">
          PhotoKit status: {authStatus.status} | access level: {authStatus.accessLevel}
        </p>
      ) : null}
      {syncStatus?.completedAt ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Last completed {new Date(syncStatus.completedAt).toLocaleString()}
        </p>
      ) : null}
      {syncStatus?.error ? <p className="mt-3 text-sm text-destructive">{syncStatus.error}</p> : null}
      {authError ? <p className="mt-3 text-sm text-destructive">{authError}</p> : null}
      {syncError ? <p className="mt-3 text-sm text-destructive">{syncError}</p> : null}
    </article>
  );
}

function SemanticLayerRow({
  sources,
  status,
  state,
  error,
  actionSourceId,
  modelInput,
  modelAction,
  onRefresh,
  onModelInputChange,
  onSaveModel,
  onEmbed,
}: {
  sources: ContextSourceWithGrantLevel[];
  status: SemanticLayerStatus | null;
  state: LoadState;
  error: string | null;
  actionSourceId: string | null;
  modelInput: string;
  modelAction: boolean;
  onRefresh: () => void;
  onModelInputChange: (value: string) => void;
  onSaveModel: () => void;
  onEmbed: (sourceId: string) => void;
}) {
  const contentSources = sources.filter((item) => item.effectiveLevel >= PermissionLevel.Content);
  const running = actionSourceId !== null;

  return (
    <article id="context-source-semantic" tabIndex={-1} className="mt-5 surface-subpanel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <BrainCircuit className="size-4 text-primary" />
            <p className="text-sm font-medium">Semantic layer</p>
            <Badge variant={status?.available ? "secondary" : "outline"}>
              {status?.available ? "Ollama running" : "Ollama not running"}
            </Badge>
          </div>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">
            {status ? `${status.modelId} | ${status.dimensions} dims` : "nomic-embed-text | 768 dims"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onRefresh} disabled={state === "loading"}>
            <RefreshCw className={state === "loading" ? "animate-spin" : undefined} />
            Refresh
          </Button>
          <StatusBadge state={state} />
        </div>
      </div>

      <div className="mt-4 grid gap-3 text-sm md:grid-cols-3">
        <MetricPill label="Embedded" value={(status?.embeddedObjectCount ?? 0).toLocaleString()} />
        <MetricPill label="Model" value={status?.modelId ?? "nomic-embed-text"} />
        <MetricPill label="Provider" value={status?.provider ?? "ollama"} />
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
        <Input
          value={modelInput}
          onChange={(event) => onModelInputChange(event.target.value)}
          aria-label="Embedding model"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onSaveModel}
          disabled={modelAction}
        >
          <RefreshCw className={modelAction ? "animate-spin" : undefined} />
          Save model
        </Button>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {contentSources.length ? (
          contentSources.map((item) => (
            <Button
              key={item.source.id}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onEmbed(item.source.id)}
              disabled={running || status?.available === false}
            >
              <RefreshCw className={actionSourceId === item.source.id ? "animate-spin" : undefined} />
              Embed {sourceDisplayName(item.source)}
            </Button>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">Grant Content access to a source before embedding.</p>
        )}
      </div>

      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}
    </article>
  );
}

function FabricSourceCard({
  item,
  grants,
  revokingGrantId,
  onRevoke,
}: {
  item: ContextSourceWithGrantLevel;
  grants: PermissionGrantRecord[];
  revokingGrantId: string | null;
  onRevoke: (grantId: string) => void;
}) {
  const activeGrants = grants.filter(
    (grant) => grant.revokedAt === null && grant.level > PermissionLevel.Detected,
  );
  const contentUpdateVariants = getMotionPresetVariants("content-update");

  return (
    <article className="surface-subpanel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{item.source.label}</p>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">
            {shortenPath(item.source.rootUri ?? item.source.id)}
          </p>
        </div>
        <Badge variant={item.effectiveLevel >= PermissionLevel.Metadata ? "secondary" : "outline"}>
          {labelForPermissionLevel(item.effectiveLevel)}
        </Badge>
      </div>

      <Presence mode="wait">
        {activeGrants.length ? (
          <m.div
            key="active-grants"
            className="mt-4 space-y-3"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <Presence>
              {activeGrants.map((grant) => (
                <m.div
                  key={grant.id}
                  layout
                  className="surface-row flex flex-wrap items-center justify-between gap-3 p-3"
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  <div>
                    <p className="text-sm font-medium text-foreground">{labelForPermissionLevel(grant.level)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {grant.grantedVia ?? "manual grant"} | {new Date(grant.grantedAt).toLocaleString()}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => onRevoke(grant.id)}
                    disabled={revokingGrantId === grant.id}
                  >
                    <Presence initial={false}>
                      {revokingGrantId === grant.id ? (
                        <m.span
                          key="revoking"
                          variants={contentUpdateVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                        >
                          <RefreshCw className="animate-spin" />
                        </m.span>
                      ) : null}
                    </Presence>
                    Revoke
                  </Button>
                </m.div>
              ))}
            </Presence>
          </m.div>
        ) : (
          <m.p
            key="no-active-grants"
            className="mt-4 text-sm text-muted-foreground"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            No active grants.
          </m.p>
        )}
      </Presence>
    </article>
  );
}

function MetricPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="surface-row p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium text-foreground">{value}</p>
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="surface-subpanel p-4">
      <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">{label}</p>
      <p className="mt-2 text-xl font-semibold text-foreground">{value}</p>
    </div>
  );
}

function PreviewListCard({
  title,
  items,
  emptyLabel,
}: {
  title: string;
  items: string[];
  emptyLabel: string;
}) {
  return (
    <div className="surface-subpanel p-4">
      <p className="text-sm font-medium">{title}</p>
      <div className="mt-3 space-y-2 text-sm text-muted-foreground">
        {items.length ? items.map((item) => <p key={item}>{item}</p>) : <p>{emptyLabel}</p>}
      </div>
    </div>
  );
}

function AppleSourceCard<T extends { id: string }>({
  title,
  icon: Icon,
  items,
  emptyLabel,
  renderItem,
}: {
  title: string;
  icon: typeof CalendarDays;
  items: T[];
  emptyLabel: string;
  renderItem: (item: T) => ReactNode;
}) {
  return (
    <div className="surface-subpanel p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Icon className="size-4 text-primary" />
        {title}
      </div>
      <div className="mt-3 space-y-2 text-sm text-muted-foreground">
        {items.length ? items.map((item) => <div key={item.id}>{renderItem(item)}</div>) : <p>{emptyLabel}</p>}
      </div>
    </div>
  );
}

function CalendarPreviewItem({ event }: { event: AppleCalendarEvent }) {
  return (
    <article className="surface-row p-3">
      <p className="font-medium text-foreground">{event.title}</p>
      <p className="mt-1 text-xs">{event.startAt}</p>
      <p className="mt-1 text-xs">{event.calendarName}</p>
      {event.location ? <p className="mt-1 text-xs">Location: {event.location}</p> : null}
    </article>
  );
}

function MailPreviewItem({ message }: { message: AppleMailMessage }) {
  return (
    <article className="surface-row p-3">
      <div className="flex items-start justify-between gap-3">
        <p className="font-medium text-foreground">{message.subject}</p>
        <Badge variant={message.isRead ? "outline" : "secondary"}>
          {message.isRead ? "Read" : "Unread"}
        </Badge>
      </div>
      <p className="mt-1 text-xs">{message.sender}</p>
      <p className="mt-1 text-xs">{message.mailbox}</p>
      {message.receivedAt ? <p className="mt-1 text-xs">{message.receivedAt}</p> : null}
      {message.preview ? <p className="mt-2 text-xs leading-5">{message.preview}</p> : null}
    </article>
  );
}

function NotePreviewItem({ note }: { note: AppleNotePreview }) {
  return (
    <article className="surface-row p-3">
      <p className="font-medium text-foreground">{note.title}</p>
      <p className="mt-1 text-xs">{note.folder}</p>
      {note.modifiedAt ? <p className="mt-1 text-xs">Modified: {note.modifiedAt}</p> : null}
      {note.preview ? <p className="mt-2 text-xs leading-5">{note.preview}</p> : null}
    </article>
  );
}

function groupWarnings(warnings: AppleContextWarning[]) {
  const grouped = new Map<AppleContextWarning["source"], string[]>();
  for (const warning of warnings) {
    grouped.set(warning.source, [...(grouped.get(warning.source) ?? []), warning.message]);
  }
  return Array.from(grouped.entries()).map(([source, messages]) => ({ source, messages }));
}

function EmptyState({ body }: { body: string }) {
  return (
    <div className="mt-5 surface-subpanel border-dashed p-4 text-sm leading-6 text-muted-foreground">
      {body}
    </div>
  );
}

function StatusBadge({ state }: { state: LoadState }) {
  switch (state) {
    case "idle":
      return <Badge variant="outline">Idle</Badge>;
    case "loading":
      return <Badge variant="default">Loading</Badge>;
    case "success":
      return <Badge variant="secondary">Ready</Badge>;
    case "error":
      return <Badge variant="destructive">Error</Badge>;
  }
}

function badgeVariantForStatus(status: ContextSourceConfig["status"]) {
  switch (status) {
    case "ready":
      return "secondary";
    case "needs-permission":
    case "needs-auth":
    case "needs-oauth-config":
    case "needs-path":
      return "outline";
    case "planned":
      return "default";
  }
}

function labelForStatus(status: ContextSourceConfig["status"]) {
  switch (status) {
    case "ready":
      return "Ready";
    case "needs-permission":
      return "Needs permission";
    case "needs-auth":
      return "Needs sign-in";
    case "needs-oauth-config":
      return "Needs OAuth setup";
    case "needs-path":
      return "Needs path";
    case "planned":
      return "Planned";
  }
}

function labelForPermissionLevel(level: PermissionLevel) {
  switch (level) {
    case PermissionLevel.Detected:
      return "Detected";
    case PermissionLevel.Metadata:
      return "Metadata";
    case PermissionLevel.Preview:
      return "Preview";
    case PermissionLevel.Content:
      return "Content";
    case PermissionLevel.LiveContext:
      return "Live context";
    case PermissionLevel.Action:
      return "Action";
  }
}

function labelForCalendarSyncStatus(status: CalendarSyncRunState["status"]) {
  switch (status) {
    case "queued":
      return "Queued";
    case "running":
      return "Running";
    case "completed":
      return "Synced";
    case "failed":
      return "Failed";
  }
}

function labelForPhotosAuthorization(status: PhotosAuthorizationSnapshot | null) {
  if (!status) {
    return "Status unknown";
  }
  switch (status.status) {
    case "authorized":
      return "Authorized";
    case "limited":
      return "Limited";
    case "not_determined":
      return "Not determined";
    case "denied":
      return "Denied";
    case "restricted":
      return "Restricted";
    default:
      return status.status;
  }
}

function isSourceHealthSettingsTargetId(value: string): value is SourceHealthSettingsTargetId {
  return (
    value === "context-source-files" ||
    value === "context-source-browser" ||
    value === "context-source-calendar" ||
    value === "context-source-photos" ||
    value === "context-source-graph" ||
    value === "context-source-semantic"
  );
}

function settingsCategoryForContextTarget(targetId: SourceHealthSettingsTargetId): SettingsCategory {
  return targetId === "context-source-files" ? "context-privacy" : "advanced";
}

function labelForMode(mode: ContextSourceConfig["accessMode"]) {
  switch (mode) {
    case "disabled":
      return "Off";
    case "read":
      return "Read";
    case "approval":
      return "Approval gated";
  }
}

function labelForBridge(bridge: ContextSourceConfig["bridge"]) {
  switch (bridge) {
    case "tauri-fs":
      return "Tauri file access";
    case "applescript-read":
      return "AppleScript bridge";
    case "mail-connector":
      return "Mailbox connector";
    case "oauth-api":
      return "OAuth API";
    case "manual-import":
      return "Manual import";
  }
}

function labelForWritePolicy(policy: ContextSourceConfig["writePolicy"]) {
  switch (policy) {
    case "read-only":
      return "Read only";
    case "drafts-allowed":
      return "Drafts allowed";
    case "full-write":
      return "Full write";
  }
}

function shortenPath(path: string) {
  if (path.length <= 88) {
    return path;
  }

  return `${path.slice(0, 38)}...${path.slice(-44)}`;
}

function sourceDisplayName(source: ContextSourceWithGrantLevel["source"]) {
  const raw = source.label || source.rootUri || source.id;
  const trimmed = raw.trim();
  if (!trimmed) {
    return source.id;
  }
  const withoutTrailingSlash = trimmed.replace(/\/+$/, "");
  return withoutTrailingSlash.split("/").pop() || withoutTrailingSlash;
}
