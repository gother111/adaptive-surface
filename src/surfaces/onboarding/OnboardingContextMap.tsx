import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import * as m from "motion/react-m";
import { open } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  FolderPlus,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import { StaggerGroup } from "@/components/motion/StaggerGroup";
import { StaggerItem } from "@/components/motion/StaggerItem";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  applyPack,
  contextPacks,
  createContextPackStats,
  getSourceConnectorRecipe,
  METADATA_ONLY_PROMISE,
  requiredPermissionLevelForSource,
  type ContextPack,
  type ContextPackId,
} from "@/context-fabric/context-packs";
import {
  contextDetectSources,
  contextGetReadinessMap,
  contextGrantPermission,
  contextIndexSource,
  contextRegisterFolderSource,
} from "@/context-fabric/fabric-api";
import {
  markContextOnboardingDismissed,
} from "@/context-fabric/onboarding";
import { PermissionLevel, type ReadinessMap, type SourceReadiness } from "@/context-fabric/types";
import { isTauriRuntime } from "@/lib/tauri";
import { notifySuccess, productErrorMessage } from "@/lib/product-feedback";
import { SurfaceHeader } from "@/surfaces/shared/SurfaceHeader";
import { PermissionCard } from "@/surfaces/onboarding/PermissionCard";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import type { SurfaceConfig } from "@/types/surface";

interface OnboardingContextMapProps {
  config: SurfaceConfig;
}

type LoadState = "idle" | "loading" | "success" | "error";
type OnboardingStep = 1 | 2 | 3;
type SourceGroupId = "browsers" | "work-folders" | "cloud" | "apps";

const TRUST_PROMISE =
  "Nothing is connected automatically. You choose each source, most indexing stays on this Mac, and you can remove access later.";

const onboardingSteps: Array<{ id: OnboardingStep; label: string }> = [
  { id: 1, label: "Privacy" },
  { id: 2, label: "Find sources" },
  { id: 3, label: "Choose access" },
];

const sourceGroups: Array<{ id: SourceGroupId; label: string }> = [
  { id: "browsers", label: "Browsers" },
  { id: "work-folders", label: "Work folders" },
  { id: "cloud", label: "Cloud" },
  { id: "apps", label: "Apps" },
];

export function OnboardingContextMap({ config }: OnboardingContextMapProps) {
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
  const [activeStep, setActiveStep] = useState<OnboardingStep>(1);
  const [readiness, setReadiness] = useState<ReadinessMap | null>(null);
  const [scanState, setScanState] = useState<LoadState>("idle");
  const [folderState, setFolderState] = useState<LoadState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [grantingPackId, setGrantingPackId] = useState<ContextPackId | null>(null);
  const stepHeadingId = useId();
  const didMountRef = useRef(false);
  const desktopRuntime = isTauriRuntime();

  const groupedSources = useMemo(
    () => groupReadinessSources(readiness?.sources ?? []),
    [readiness],
  );
  const packStats = useMemo(
    () => contextPacks.map((pack) => createContextPackStats(pack, readiness?.sources ?? [])),
    [readiness],
  );
  const contentUpdateVariants = getMotionPresetVariants("content-update");
  const contentWillChange = useJustInTimeWillChange("opacity");

  const stepHeadingRef = useCallback((heading: HTMLHeadingElement | null) => {
    if (!heading || !didMountRef.current) {
      return;
    }

    window.requestAnimationFrame(() => heading.focus());
  }, []);

  useEffect(() => {
    didMountRef.current = true;
  }, []);

  async function scanSources() {
    if (!desktopRuntime) {
      return;
    }

    setScanState("loading");
    setError(null);

    try {
      const nextReadiness = await contextDetectSources();
      setReadiness(nextReadiness);
      setScanState("success");
    } catch (caught) {
      setScanState("error");
      setError(productErrorMessage("context source scan", caught, "Source detection could not finish. Try again."));
    }
  }

  async function refreshReadiness() {
    const nextReadiness = await contextGetReadinessMap();
    setReadiness(nextReadiness);
  }

  async function enablePack(pack: ContextPack) {
    if (!desktopRuntime) {
      return;
    }

    const matchedSources = (readiness?.sources ?? [])
      .filter(
        (item) =>
          pack.matcher(item.source) &&
          item.effectiveLevel < requiredPermissionLevelForSource(item.source),
      )
      .map((item) => item.source);
    const requests = applyPack(pack, matchedSources);

    if (requests.length === 0) {
      return;
    }

    setGrantingPackId(pack.id);
    setError(null);

    try {
      await Promise.all(requests.map((request) => contextGrantPermission(request)));
      // Granting must make the fabric useful immediately (gap G1): kick off
      // metadata indexing for every finder source this pack just enabled.
      const finderSourceIds = new Set(
        matchedSources
          .filter((source) => source.adapter === "finder")
          .map((source) => source.id),
      );
      for (const request of requests) {
        if (finderSourceIds.has(request.sourceId)) {
          void contextIndexSource(request.sourceId).catch(() => {
            // Indexing status stays visible through the activity strip.
          });
        }
      }
      await refreshReadiness();
      const grantedLevel = requests.reduce(
        (level, request) => Math.max(level, request.level),
        PermissionLevel.Metadata,
      ) as PermissionLevel;
      notifySuccess(`${pack.name} is ready at ${permissionLevelLabel(grantedLevel).toLowerCase()} level.`);
    } catch (caught) {
      setError(productErrorMessage(`context pack: ${pack.name}`, caught, `${pack.name} could not be enabled. Try again.`));
    } finally {
      setGrantingPackId(null);
    }
  }

  async function addFolderSource() {
    if (!desktopRuntime) {
      return;
    }

    setFolderState("loading");
    setError(null);

    try {
      const selected = await open({ directory: true, multiple: false });
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path !== "string" || !path) {
        setFolderState("idle");
        return;
      }

      const registration = await contextRegisterFolderSource(path);
      // A freshly granted folder starts indexing right away (gap G1).
      void contextIndexSource(registration.source.id).catch(() => {
        // Surfaced through the activity strip / source health instead.
      });
      await refreshReadiness();
      setFolderState("success");
      notifySuccess("Folder added. Metadata indexing has started.");
    } catch (caught) {
      setFolderState("error");
      setError(productErrorMessage("folder source", caught, "The folder could not be added. Try again."));
    }
  }

  function dismiss(destination: "blank" | "settings") {
    markContextOnboardingDismissed();
    setActiveSurface(destination);
  }

  const activeStepLabel = onboardingSteps[activeStep - 1].label;

  return (
    <div className="mx-auto flex h-[calc(100vh-13rem)] max-w-6xl flex-col gap-6 overflow-y-auto px-8 pb-8 pt-8">
      <div className="flex items-start justify-between gap-4">
        <SurfaceHeader title={config.title} subtitle={config.subtitle} status={config.streamStatus} />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="Dismiss context onboarding"
          onClick={() => dismiss("blank")}
        >
          <X />
        </Button>
      </div>

      <OnboardingStepProgress activeStep={activeStep} />
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        Step {activeStep} of {onboardingSteps.length}: {activeStepLabel}
      </p>

      <Presence>
        {error ? (
          <m.p
            key="context-onboarding-error"
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {error}
          </m.p>
        ) : null}
      </Presence>

      {activeStep === 1 ? (
        <section aria-labelledby={stepHeadingId} className="m3-filled-card p-5">
          <div className="flex items-start gap-3">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 text-primary" />
            <div>
              <p className="text-xs font-medium text-primary">Step 1 of 3</p>
              <h3
                id={stepHeadingId}
                ref={stepHeadingRef}
                tabIndex={-1}
                className="mt-1 text-base font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                You stay in control
              </h3>
              <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">{TRUST_PROMISE}</p>
            </div>
          </div>

          <details className="surface-row mt-5 p-4 text-sm text-muted-foreground">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">What the next steps do</summary>
            <ul className="mt-3 space-y-2 leading-6">
              <li>Finding sources records what is available. It does not read file contents or grant access.</li>
              <li>Most access starts at Level 1 Metadata: {METADATA_ONLY_PROMISE}.</li>
              <li>Event Memory clearly asks for Level 2 Preview before reading Calendar event details or PhotoKit library metadata.</li>
            </ul>
          </details>
        </section>
      ) : null}

      <Presence mode="wait">
        {!desktopRuntime ? activeStep > 1 ? (
          <m.section
            key={`browser-dev-${activeStep}`}
            aria-labelledby={stepHeadingId}
            className="m3-filled-card p-5"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: contentWillChange.willChange }}
            onAnimationStart={contentWillChange.onAnimationStart}
            onAnimationComplete={contentWillChange.onAnimationComplete}
          >
            <div className="flex items-start gap-3">
              {activeStep === 2 ? (
                <MapIcon aria-hidden="true" className="mt-0.5 size-5 text-primary" />
              ) : (
                <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 text-primary" />
              )}
              <div>
                <p className="text-xs font-medium text-primary">Step {activeStep} of 3</p>
                <h3
                  id={stepHeadingId}
                  ref={stepHeadingRef}
                  tabIndex={-1}
                  className="mt-1 text-base font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {activeStep === 2 ? "Find sources in the desktop app" : "Choose access in the desktop app"}
                </h3>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  Browser preview never scans your Mac, registers folders, or calls native permission commands.
                  You can review the flow here, then connect sources in Adaptive Surface on your Mac.
                </p>
              </div>
            </div>
          </m.section>
        ) : null : (
          <m.div
            key="desktop-runtime"
            className="flex flex-col gap-6"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: contentWillChange.willChange }}
            onAnimationStart={contentWillChange.onAnimationStart}
            onAnimationComplete={contentWillChange.onAnimationComplete}
          >
          {activeStep === 2 ? (
          <section
            aria-labelledby={stepHeadingId}
            aria-busy={scanState === "loading" || folderState === "loading"}
            className="m3-filled-card p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <MapIcon aria-hidden="true" className="mt-0.5 size-5 text-primary" />
                <div>
                  <p className="text-xs font-medium text-primary">Step 2 of 3</p>
                  <h3
                    id={stepHeadingId}
                    ref={stepHeadingRef}
                    tabIndex={-1}
                    className="mt-1 text-base font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    Find available sources
                  </h3>
                  <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
                    Scanning only records which sources are available. It does not read file contents or grant access.
                  </p>
                </div>
              </div>
            </div>

            <div className="surface-row mt-5 p-4 text-sm leading-6 text-muted-foreground">
              Adding a folder starts local metadata indexing: {METADATA_ONLY_PROMISE}. You can remove the source later in Settings.
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  className="min-h-11"
                  onClick={() => void scanSources()}
                  disabled={scanState === "loading"}
                >
                  <RefreshCw aria-hidden="true" className={scanState === "loading" ? "animate-spin" : undefined} />
                  Scan this Mac
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  onClick={() => void addFolderSource()}
                  disabled={folderState === "loading"}
                >
                  {folderState === "loading" ? (
                    <Loader2 aria-hidden="true" className="animate-spin" />
                  ) : (
                    <FolderPlus aria-hidden="true" />
                  )}
                  Add a folder
                </Button>
            </div>

            <Presence mode="wait">
              {readiness ? (
                <m.div
                  key="scan-results"
                  className="mt-5 space-y-4"
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">{readiness.detectedSourceCount} detected</Badge>
                    <Badge variant={readiness.grantedSourceCount > 0 ? "secondary" : "outline"}>
                      {readiness.grantedSourceCount} granted
                    </Badge>
                  </div>
                  <details className="surface-row p-4">
                    <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-foreground">Review detected sources</summary>
                    <StaggerGroup className="mt-4 grid gap-4 xl:grid-cols-2">
                      {sourceGroups.map((group) => (
                        <DetectedSourceGroup key={group.id} title={group.label} items={groupedSources[group.id]} />
                      ))}
                    </StaggerGroup>
                  </details>
                </m.div>
              ) : (
                <m.div
                  key="scan-empty"
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  <EmptyPanel body="No scan yet. You can continue and return later." />
                </m.div>
              )}
            </Presence>
          </section>
          ) : null}

          {activeStep === 3 ? (
          <section aria-labelledby={stepHeadingId} aria-busy={grantingPackId !== null} className="m3-filled-card p-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 text-primary" />
              <div>
                <p className="text-xs font-medium text-primary">Step 3 of 3</p>
                <h3
                  id={stepHeadingId}
                  ref={stepHeadingRef}
                  tabIndex={-1}
                  className="mt-1 text-base font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  Choose what to connect
                </h3>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
                  Enable only the groups you want. Each card explains access, local storage, and removal before you choose.
                </p>
              </div>
            </div>

            <StaggerGroup className="mt-5 grid gap-4 xl:grid-cols-2">
              {packStats.map(({ pack, matchedSourceCount, grantedSourceCount, eligibleSourceCount, requiredPermissionLevel }) => (
                <PermissionCard
                  key={pack.id}
                  pack={pack}
                  matchedSourceCount={matchedSourceCount}
                  grantedSourceCount={grantedSourceCount}
                  eligibleSourceCount={eligibleSourceCount}
                  requiredPermissionLevel={requiredPermissionLevel}
                  busy={grantingPackId === pack.id}
                  onEnable={() => void enablePack(pack)}
                />
              ))}
            </StaggerGroup>
          </section>
          ) : null}
          </m.div>
        )}
      </Presence>

      <OnboardingStepActions
        activeStep={activeStep}
        desktopRuntime={desktopRuntime}
        onBack={() => setActiveStep(previousOnboardingStep)}
        onContinue={() => setActiveStep(nextOnboardingStep)}
        onFinish={() => dismiss("settings")}
      />
    </div>
  );
}

function OnboardingStepProgress({ activeStep }: { activeStep: OnboardingStep }) {
  return (
    <nav aria-label="Context setup progress">
      <ol className="grid grid-cols-3 gap-2">
        {onboardingSteps.map((step) => {
          const isActive = step.id === activeStep;

          return (
            <li key={step.id}>
              <span
                aria-current={isActive ? "step" : undefined}
                aria-label={`Step ${step.id} of ${onboardingSteps.length}: ${step.label}`}
                className={isActive
                  ? "flex min-h-11 items-center justify-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-foreground"
                  : "flex min-h-11 items-center justify-center gap-2 rounded-full border border-border-subtle px-3 text-xs text-muted-foreground"}
              >
                <span aria-hidden="true">{step.id}</span>
                <span className="hidden sm:inline">{step.label}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function OnboardingStepActions({
  activeStep,
  desktopRuntime,
  onBack,
  onContinue,
  onFinish,
}: {
  activeStep: OnboardingStep;
  desktopRuntime: boolean;
  onBack: () => void;
  onContinue: () => void;
  onFinish: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-3">
      {activeStep > 1 ? (
        <Button type="button" variant="ghost" className="min-h-11" onClick={onBack}>
          Back
        </Button>
      ) : null}
      {activeStep < 3 ? (
        <Button type="button" className="min-h-11" onClick={onContinue}>
          {activeStep === 1 ? "Continue" : "Choose access"}
        </Button>
      ) : (
        <Button type="button" variant="outline" className="min-h-11" onClick={onFinish}>
          {desktopRuntime ? "Finish" : "Finish for now"}
        </Button>
      )}
    </div>
  );
}

function nextOnboardingStep(step: OnboardingStep): OnboardingStep {
  return step === 1 ? 2 : 3;
}

function previousOnboardingStep(step: OnboardingStep): OnboardingStep {
  return step === 3 ? 2 : 1;
}

function DetectedSourceGroup({
  title,
  items,
  staggerIndex,
}: {
  title: string;
  items: SourceReadiness[];
  staggerIndex?: number;
}) {
  return (
    <StaggerItem staggerIndex={staggerIndex} layout className="m3-filled-card p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{title}</p>
        <Badge variant="outline">{items.length}</Badge>
      </div>
      {items.length ? (
        <StaggerGroup className="mt-3 space-y-3">
          {items.map((item) => <DetectedSourceRow key={item.source.id} item={item} />)}
        </StaggerGroup>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">No sources detected.</p>
      )}
    </StaggerItem>
  );
}

function DetectedSourceRow({ item, staggerIndex }: { item: SourceReadiness; staggerIndex?: number }) {
  return (
    <StaggerItem staggerIndex={staggerIndex} layout className="m3-list-row border border-border-subtle p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-foreground">{item.source.label}</p>
          <p className="mt-1 text-xs text-muted-foreground">{shortenSourceLocation(item.source.rootUri ?? item.source.id)}</p>
        </div>
        <Badge variant={item.effectiveLevel >= PermissionLevel.Metadata ? "secondary" : "outline"}>
          {permissionLevelLabel(item.effectiveLevel)}
        </Badge>
      </div>
      <p className="mt-3 text-sm leading-5 text-muted-foreground">{item.recommendedNextStep}</p>
    </StaggerItem>
  );
}

function EmptyPanel({ body }: { body: string }) {
  return (
    <div className="m3-filled-card mt-5 border-dashed p-4 text-sm leading-6 text-muted-foreground">
      {body}
    </div>
  );
}

function groupReadinessSources(items: SourceReadiness[]) {
  const grouped: Record<SourceGroupId, SourceReadiness[]> = {
    browsers: [],
    "work-folders": [],
    cloud: [],
    apps: [],
  };

  for (const item of items) {
    grouped[sourceGroupFor(item)].push(item);
  }

  return grouped;
}

function sourceGroupFor(item: SourceReadiness): SourceGroupId {
  const recipe = getSourceConnectorRecipe(item.source);
  const recipeKind = normalize(recipe.kind);
  const recipeAdapter = normalize(recipe.adapter);
  const sourceKind = normalize(item.source.kind);
  const sourceAdapter = normalize(item.source.adapter);

  if (recipeKind === "browser" || recipeAdapter.startsWith("browser.") || sourceKind === "browser") {
    return "browsers";
  }

  if (recipeKind === "cloud" || sourceKind === "cloud" || sourceAdapter === "cloud") {
    return "cloud";
  }

  if (recipeKind === "local" || sourceKind === "local" || sourceAdapter === "finder") {
    return "work-folders";
  }

  return "apps";
}

function permissionLevelLabel(level: PermissionLevel) {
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

function shortenSourceLocation(value: string) {
  if (value.length <= 86) {
    return value;
  }

  return `${value.slice(0, 38)}...${value.slice(-44)}`;
}

function normalize(value: string | null | undefined) {
  return (value ?? "").toLowerCase().trim();
}
