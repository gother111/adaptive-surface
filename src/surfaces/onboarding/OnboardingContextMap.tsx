import { useMemo, useState } from "react";
import { m } from "motion/react";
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
  getSourceConnectorRecipe,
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
type SourceGroupId = "browsers" | "work-folders" | "cloud" | "apps";

const TRUST_PROMISE =
  "Adaptive Surface works best when it can understand your files, calendar, browser context, and work apps. You choose what it can see. Most indexing happens locally. You can revoke any source later.";

const sourceGroups: Array<{ id: SourceGroupId; label: string }> = [
  { id: "browsers", label: "Browsers" },
  { id: "work-folders", label: "Work folders" },
  { id: "cloud", label: "Cloud" },
  { id: "apps", label: "Apps" },
];

export function OnboardingContextMap({ config }: OnboardingContextMapProps) {
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
  const [readiness, setReadiness] = useState<ReadinessMap | null>(null);
  const [scanState, setScanState] = useState<LoadState>("idle");
  const [folderState, setFolderState] = useState<LoadState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [grantingPackId, setGrantingPackId] = useState<ContextPackId | null>(null);
  const desktopRuntime = isTauriRuntime();

  const groupedSources = useMemo(
    () => groupReadinessSources(readiness?.sources ?? []),
    [readiness],
  );
  const packStats = useMemo(
    () => contextPacks.map((pack) => createPackStats(pack, readiness?.sources ?? [])),
    [readiness],
  );
  const contentUpdateVariants = getMotionPresetVariants("content-update");
  const contentWillChange = useJustInTimeWillChange("opacity");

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
    const matchedSources = (readiness?.sources ?? [])
      .filter((item) => item.effectiveLevel < PermissionLevel.Metadata)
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
      notifySuccess(`${pack.name} is ready at metadata level.`);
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

  return (
    <div className="mx-auto flex h-[calc(100vh-13rem)] max-w-6xl flex-col gap-6 overflow-y-auto px-8 pb-8 pt-8">
      <div className="flex items-start justify-between gap-4">
        <SurfaceHeader title={config.title} subtitle={config.subtitle} status={config.streamStatus} />
        <Button type="button" variant="ghost" size="icon" aria-label="Dismiss context onboarding" onClick={() => dismiss("blank")}>
          <X />
        </Button>
      </div>

      <section className="m3-filled-card p-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 size-5 text-primary" />
          <div>
            <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Step 1</p>
            <h4 className="mt-1 text-sm font-semibold">Trust model</h4>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">{TRUST_PROMISE}</p>
          </div>
        </div>
      </section>

      <Presence mode="wait">
        {!desktopRuntime ? (
          <m.section
            key="browser-dev"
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
              <MapIcon className="mt-0.5 size-5 text-primary" />
              <div>
                <h4 className="text-sm font-semibold">Context Readiness Map</h4>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  The Context Fabric source controls are available inside the Tauri desktop runtime.
                  Browser dev mode does not scan your Mac, register folders, or call native grant commands.
                </p>
              </div>
            </div>
          </m.section>
        ) : (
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
          <section className="m3-filled-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <MapIcon className="mt-0.5 size-5 text-primary" />
                <div>
                  <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Step 2</p>
                  <h4 className="mt-1 text-sm font-semibold">Scan my Mac</h4>
                  <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
                    Detection records available sources at Level 0. It does not read file contents.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" onClick={() => void scanSources()} disabled={scanState === "loading"}>
                  <RefreshCw className={scanState === "loading" ? "animate-spin" : undefined} />
                  Scan my Mac
                </Button>
                <Button type="button" variant="secondary" onClick={() => void addFolderSource()} disabled={folderState === "loading"}>
                  {folderState === "loading" ? <Loader2 className="animate-spin" /> : <FolderPlus />}
                  Add a folder...
                </Button>
              </div>
            </div>

            <Presence>
              {error ? (
                <m.p
                  key="context-onboarding-error"
                  className="mt-4 text-sm text-destructive"
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  {error}
                </m.p>
              ) : null}
            </Presence>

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
                  <StaggerGroup className="grid gap-4 xl:grid-cols-2">
                    {sourceGroups.map((group) => (
                      <DetectedSourceGroup key={group.id} title={group.label} items={groupedSources[group.id]} />
                    ))}
                  </StaggerGroup>
                </m.div>
              ) : (
                <m.div
                  key="scan-empty"
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  <EmptyPanel body="Run source detection to build the readiness map." />
                </m.div>
              )}
            </Presence>
          </section>

          <section className="m3-filled-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 size-5 text-primary" />
                <div>
                  <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Step 3</p>
                  <h4 className="mt-1 text-sm font-semibold">Context packs</h4>
                  <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
                    Enabling a pack grants Level 1 metadata to matching detected sources.
                  </p>
                </div>
              </div>
              <Button type="button" variant="outline" onClick={() => dismiss("settings")}>
                Finish
              </Button>
            </div>

            <StaggerGroup className="mt-5 grid gap-4 xl:grid-cols-2">
              {packStats.map(({ pack, matchedSourceCount, grantedSourceCount, eligibleSourceCount }) => (
                <PermissionCard
                  key={pack.id}
                  pack={pack}
                  matchedSourceCount={matchedSourceCount}
                  grantedSourceCount={grantedSourceCount}
                  eligibleSourceCount={eligibleSourceCount}
                  busy={grantingPackId === pack.id}
                  onEnable={() => void enablePack(pack)}
                />
              ))}
            </StaggerGroup>
          </section>
          </m.div>
        )}
      </Presence>
    </div>
  );
}

function createPackStats(pack: ContextPack, sources: SourceReadiness[]) {
  const matchedSources = sources.filter((item) => pack.matcher(item.source));
  const grantedSources = matchedSources.filter((item) => item.effectiveLevel >= PermissionLevel.Metadata);

  return {
    pack,
    matchedSourceCount: matchedSources.length,
    grantedSourceCount: grantedSources.length,
    eligibleSourceCount: matchedSources.length - grantedSources.length,
  };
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
