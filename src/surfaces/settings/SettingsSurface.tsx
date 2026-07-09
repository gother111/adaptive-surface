import { useEffect, useState, type ReactNode } from "react";
import { m } from "motion/react";
import {
  BadgeAlert,
  BrainCircuit,
  CalendarDays,
  DatabaseZap,
  Eye,
  FolderCog,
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
import { getMotionPresetVariants } from "@/components/motion/presets";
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
  loadAppleContextBundle,
  loadExternalAuthRequirements,
  loadLocalContextPreview,
} from "@/lib/context-api";
import { isTauriRuntime } from "@/lib/tauri";
import { productErrorMessage } from "@/lib/product-feedback";
import { SurfaceHeader } from "@/surfaces/shared/SurfaceHeader";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import type {
  AppleCalendarEvent,
  AppleContextBundle,
  AppleContextWarning,
  AppleMailMessage,
  AppleNotePreview,
  ExternalAuthRequirement,
  LocalContextPreview,
} from "@/types/context";
import type { ContextSourceConfig, SurfaceConfig } from "@/types/surface";

interface SettingsSurfaceProps {
  config: SurfaceConfig;
}

type LoadState = "idle" | "loading" | "success" | "error";

export function SettingsSurface({ config }: SettingsSurfaceProps) {
  const settings = useSurfaceStore((state) => state.settings);
  const updateSettings = useSurfaceStore((state) => state.updateSettings);
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
  const setAppleContextBundle = useSurfaceStore((state) => state.setAppleContextBundle);
  const modelRouting = useSurfaceStore((state) => state.modelRouting);
  const refreshLocalModelStatus = useSurfaceStore((state) => state.refreshLocalModelStatus);
  const voiceProvider = useSurfaceStore((state) => state.voiceProvider);
  const voiceError = useSurfaceStore((state) => state.voiceError);
  const desktopRuntime = isTauriRuntime();

  const [localPreview, setLocalPreview] = useState<LocalContextPreview | null>(null);
  const [localState, setLocalState] = useState<LoadState>("idle");
  const [localError, setLocalError] = useState<string | null>(null);

  const [applePreview, setApplePreview] = useState<AppleContextBundle | null>(null);
  const [appleState, setAppleState] = useState<LoadState>("idle");
  const [appleError, setAppleError] = useState<string | null>(null);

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
  const contentUpdateVariants = getMotionPresetVariants("content-update");

  useEffect(() => {
    void refreshLocalPreview();
    void refreshAuthRequirements();
    void refreshLocalModelStatus();
    // We want this to refresh only when the configured roots or index path change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.personalFileIndexPath, settings.trustedFileRoots.join("|")]);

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
    if (typeof window === "undefined") {
      return;
    }

    const targetId = window.location.hash.slice(1);
    if (isSourceHealthSettingsTargetId(targetId)) {
      window.requestAnimationFrame(() => jumpToContextSourceTarget(targetId));
    }
  }, []);

  function jumpToContextSourceTarget(targetId: SourceHealthSettingsTargetId) {
    if (typeof window !== "undefined") {
      window.location.hash = targetId;
    }

    window.requestAnimationFrame(() => {
      const target = document.getElementById(targetId);
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true });
      }
    });
  }

  async function refreshLocalPreview() {
    setLocalState("loading");
    setLocalError(null);

    try {
      const preview = await loadLocalContextPreview(
        settings.trustedFileRoots,
        settings.personalFileIndexPath,
      );
      setLocalPreview(preview);
      setLocalState("success");
    } catch (error) {
      setLocalState("error");
      setLocalError(productErrorMessage("settings: local context", error, "Local context could not be loaded. Try again."));
    }
  }

  async function refreshApplePreview() {
    setAppleState("loading");
    setAppleError(null);

    try {
      const preview = await loadAppleContextBundle();
      setApplePreview(preview);
      setAppleContextBundle(preview);
      setAppleState("success");
    } catch (error) {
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
  const selectedGenerationModel = generationModels.some((model) => model.name === settings.localModelId)
    ? settings.localModelId
    : modelRouting.localModel?.preferredModel ?? "";

  return (
    <div className="m3-settings-surface mx-auto flex h-[calc(100vh-13rem)] max-w-6xl flex-col gap-8 overflow-y-auto px-8 pb-8 pt-8">
      <SurfaceHeader title={config.title} subtitle={config.subtitle} status={config.streamStatus} />

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="surface-panel p-5">
          <div className="flex items-center justify-between gap-3">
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
              <div className="flex items-center gap-2 text-sm font-medium">
                <BrainCircuit className="size-4 text-primary" />
                {selectedGenerationModel || "No generation model yet"}
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void refreshLocalModelStatus()}
              >
                <RefreshCw />
                Check
              </Button>
            </div>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              {modelRouting.localModel?.message ??
                "Ollama powers intent refinement and drafting fully on this Mac. This 32 GB setup recommends qwen3.5:27b."}
            </p>
            {generationModels.length ? (
              <div className="mt-3 space-y-2">
                <Label htmlFor="local-model">Model for routing + drafting</Label>
                <select
                  id="local-model"
                  className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                  value={selectedGenerationModel ?? ""}
                  onChange={(event) => updateSettings({ localModelId: event.target.value || null })}
                >
                  {generationModels.map((model) => (
                    <option key={model.name} value={model.name}>
                      {model.name}
                      {model.parameterSize ? ` (${model.parameterSize})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : modelRouting.localModel?.reachable ? (
              <p className="mt-3 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-sm text-foreground">
                The installed embedding model is kept for semantic search. Install <strong>qwen3.5:27b</strong> for
                routing and drafting.
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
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
          </div>
          <SettingToggle
            label="Local intent refinement"
            description="Normalize final voice commands with the on-device model. Deterministic routing always renders first; execution stays behind typed routing and approvals."
            checked={settings.modelIntentRoutingEnabled}
            onCheckedChange={(checked) => updateSettings({ modelIntentRoutingEnabled: checked })}
          />
        </section>

        <section className="surface-panel p-5">
          <div className="flex items-center justify-between gap-3">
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
            description="Required for local read-only Calendar, Notes, and Mail previews through a narrow allowlisted bridge."
            checked={settings.appleScriptEnabled}
            onCheckedChange={(checked) => updateSettings({ appleScriptEnabled: checked })}
          />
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
              onChange={(event) => updateSettings({ personalFileIndexPath: event.target.value })}
            />
          </div>

          <div className="mt-5 surface-subpanel p-4">
            <p className="text-sm font-medium">Trusted folders</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {settings.trustedFileRoots.map((path) => (
                <Badge key={path} variant="secondary" className="bg-surface-2 text-foreground">
                  {path}
                </Badge>
              ))}
            </div>
            <div className="mt-4 flex items-center gap-3">
              <Button
                type="button"
                size="sm"
                onClick={() => void refreshLocalPreview()}
                disabled={localState === "loading"}
              >
                <RefreshCw className={localState === "loading" ? "animate-spin" : undefined} />
                Refresh local context
              </Button>
              <StatusBadge state={localState} />
            </div>
            {localError ? <p className="mt-3 text-sm text-destructive">{localError}</p> : null}
          </div>
        </section>
      </div>

      <section className="surface-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 size-5 text-primary" />
            <div>
              <h4 className="text-sm font-semibold">Context sources</h4>
              <p className="text-sm text-muted-foreground">
                Metadata grants for Context Fabric sources detected on this Mac.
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

            <Presence mode="wait">
              {fabricSources.length ? (
                <m.div
                  key="context-source-files-populated"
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
                  key="context-source-files-empty"
                  id="context-source-files"
                  tabIndex={-1}
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  <EmptyState body="No Context Fabric sources are registered yet. Open the Context Map and scan this Mac." />
                </m.div>
              )}
            </Presence>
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
                  Live scan of your approved local folders plus the personal directory index file.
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
            <EmptyState body="Run the local context refresh to inspect your approved folders and personal directory file." />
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
              disabled={appleState === "loading"}
            >
              <RefreshCw className={appleState === "loading" ? "animate-spin" : undefined} />
              Preview Apple apps
            </Button>
          </div>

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
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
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

      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        <Badge variant="outline">Kind: {item.source.kind}</Badge>
        <Badge variant="outline">Adapter: {item.source.adapter}</Badge>
        <Badge variant="outline">Health: {item.source.health}</Badge>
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
    value === "context-source-graph"
  );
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
