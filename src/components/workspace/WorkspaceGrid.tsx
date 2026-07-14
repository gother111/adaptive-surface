import { History, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { Presence } from "@/components/motion/Presence";
import { createMotionTransition, getMotionPresetVariants } from "@/components/motion/presets";
import { cn } from "@/lib/utils";
import { isProjectCatchUpJudgeMode } from "@/project-catchup/judge-workspace";
import {
  createInitialPresentationState,
  shouldFreezeStructuralAdaptation,
  type InteractionState,
} from "@/surface-system/reconciliation";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

const moduleRelayoutTransition = createMotionTransition("module-relayout");
const railOpenTransition = createMotionTransition("rail-open");
const railCloseTransition = createMotionTransition("rail-close");
const contentUpdateTransition = createMotionTransition("content-update");
const moduleRelayoutVariants = getMotionPresetVariants("module-relayout");
const contentUpdateVariants = getMotionPresetVariants("content-update");

interface WorkspaceGridProps {
  session: WorkspaceSession;
  renderSurface: (surface: SurfaceInstance) => ReactNode;
}

interface WorkspaceInteractionInput {
  commandOpen: boolean;
  dragging: boolean;
  listening: boolean;
  listeningRequested: boolean;
  partialTranscript: string;
}

interface WorkspaceRailStateInput {
  contextOpen: boolean;
  inspectorOpen: boolean;
}

interface JudgeResponsiveRailInput {
  bottomDockCount: number;
  rightRailCount: number;
  wideWorkspace: boolean;
}

export function WorkspaceGrid({ session, renderSurface }: WorkspaceGridProps) {
  const judgeMode = isProjectCatchUpJudgeMode();
  const commandOpen = useSurfaceStore((state) => state.commandOpen);
  const listening = useSurfaceStore((state) => state.listening);
  const listeningRequested = useSurfaceStore((state) => state.listeningRequested);
  const partialTranscript = useSurfaceStore((state) => state.partialTranscript);
  const activeSurfaces = session.surfaces.filter((surface) => surface.status !== "hidden" && surface.role !== "debug");
  const mainSurface =
    activeSurfaces.find((surface) => surface.id === session.primarySurfaceId) ??
    activeSurfaces.find((surface) => surface.zone === "main") ??
    activeSurfaces[0];
  const sideSurfaces = activeSurfaces.filter((surface) => surface.id !== mainSurface?.id);
  const leftRail = sideSurfaces.filter((surface) => normalizeZone(surface.zone) === "leftRail").sort(sortByUpdated);
  const rightRail = sideSurfaces.filter((surface) => normalizeZone(surface.zone) === "rightRail").sort(sortByUpdated);
  const bottomDock = sideSurfaces.filter((surface) => normalizeZone(surface.zone) === "bottomDock").sort(sortByUpdated);
  const [contextOpen, setContextOpen] = useStoredBoolean(
    "adaptive-surface.context-rail-open.v2",
    judgeMode,
    !judgeMode,
  );
  const [inspectorOpen, setInspectorOpen] = useStoredBoolean(
    "adaptive-surface.inspector-rail-open.v2",
    judgeMode && Boolean(rightRail.length),
    !judgeMode,
  );
  const [draggingSurfaceId, setDraggingSurfaceId] = useState<string | null>(null);
  const reducedMotion = useReducedMotion() === true;
  const layoutAnimationsEnabled =
    !reducedMotion &&
    shouldAnimateWorkspaceRelocation({
      commandOpen,
      dragging: Boolean(draggingSurfaceId),
      listening,
      listeningRequested,
      partialTranscript,
    });
  const effectiveContextOpen = contextOpen && (judgeMode || leftRail.length > 0);
  const effectiveInspectorOpen = inspectorOpen && (judgeMode || rightRail.length > 0);
  const railState = getWorkspaceRailState({
    contextOpen: effectiveContextOpen,
    inspectorOpen: effectiveInspectorOpen,
  });
  const modeLabel = modeToOccupation(session.mode, Boolean(mainSurface), Boolean(bottomDock.length));

  useEffect(() => {
    if (!judgeMode) {
      return;
    }

    const wideWorkspaceQuery = globalThis.window?.matchMedia?.("(min-width: 1100px)");
    if (!wideWorkspaceQuery) {
      return;
    }

    const synchronizeJudgeRails = () => {
      const nextRailState = getJudgeResponsiveRailState({
        bottomDockCount: bottomDock.length,
        rightRailCount: rightRail.length,
        wideWorkspace: wideWorkspaceQuery.matches,
      });
      if (!nextRailState) {
        return;
      }

      setContextOpen(nextRailState.contextOpen);
      setInspectorOpen(nextRailState.inspectorOpen);
    };

    synchronizeJudgeRails();
    wideWorkspaceQuery.addEventListener("change", synchronizeJudgeRails);
    return () => wideWorkspaceQuery.removeEventListener("change", synchronizeJudgeRails);
  }, [bottomDock.length, judgeMode, rightRail.length, setContextOpen, setInspectorOpen]);

  useEffect(() => {
    if (!draggingSurfaceId) {
      return;
    }

    const clearDraggingSurface = () => setDraggingSurfaceId(null);
    window.addEventListener("pointerup", clearDraggingSurface);
    window.addEventListener("pointercancel", clearDraggingSurface);
    window.addEventListener("blur", clearDraggingSurface);

    return () => {
      window.removeEventListener("pointerup", clearDraggingSurface);
      window.removeEventListener("pointercancel", clearDraggingSurface);
      window.removeEventListener("blur", clearDraggingSurface);
    };
  }, [draggingSurfaceId]);

  return (
    <section
      data-judge-workspace={judgeMode ? "true" : "false"}
      className={cn(
        "grid h-screen min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] px-4 pt-16 sm:px-5 lg:px-6",
        judgeMode ? "overflow-y-auto pb-24" : "overflow-hidden pb-40",
      )}
    >
      <ContinuityBar
        goal={session.currentGoal}
        modeLabel={modeLabel}
        historyCount={session.transcriptHistory.length}
        judgeMode={judgeMode}
        contextAvailable={leftRail.length > 0}
        inspectorAvailable={rightRail.length > 0}
        contextOpen={effectiveContextOpen}
        inspectorOpen={effectiveInspectorOpen}
        onToggleContext={() => setContextOpen(!contextOpen)}
        onToggleInspector={() => setInspectorOpen(!inspectorOpen)}
      />
      <div
        className="adaptive-workspace-grid mx-auto h-full w-full max-w-[1680px]"
        data-context={railState.context}
        data-inspector={railState.inspector}
        data-judge-mode={judgeMode ? "true" : "false"}
      >
        <Rail
          open={effectiveContextOpen}
          title="Context"
          description="Sources, constraints, and pinned work"
          emptyLabel="No supporting context is pinned yet."
          showDescription={judgeMode}
          showEmptyState={judgeMode}
          zone="context"
          surfaces={leftRail}
          layoutAnimationsEnabled={layoutAnimationsEnabled}
          onSurfacePointerDown={setDraggingSurfaceId}
          renderSurface={renderSurface}
        />
        <m.main
          data-zone="stage"
          data-motion-path="flip"
          aria-label="Primary workspace surface"
          className="no-drag min-h-0"
          layout={layoutAnimationsEnabled}
          transition={{ layout: moduleRelayoutTransition }}
        >
          <StageViewport
            surface={mainSurface}
            compactBottomInset={judgeMode}
            layoutAnimationsEnabled={layoutAnimationsEnabled}
            onSurfacePointerDown={setDraggingSurfaceId}
            renderSurface={renderSurface}
          />
        </m.main>
        <Rail
          open={effectiveInspectorOpen}
          title="Inspector"
          description="Why, assumptions, and next action"
          emptyLabel="Inspector stays quiet until details or approval matter."
          showDescription={judgeMode}
          showEmptyState={judgeMode}
          zone="inspector"
          surfaces={rightRail}
          layoutAnimationsEnabled={layoutAnimationsEnabled}
          onSurfacePointerDown={setDraggingSurfaceId}
          renderSurface={renderSurface}
        />
        {bottomDock.length ? (
          <div
            data-zone="interaction"
            aria-label="Pending interactions"
            tabIndex={0}
            className={cn(
              "no-drag grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto rounded-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 xl:col-span-full",
              judgeMode
                ? "max-h-[min(35vh,22rem)] scroll-pb-3 overflow-x-hidden pb-3 min-[1100px]:max-h-[min(42vh,22rem)]"
                : "max-h-52 scroll-pb-36 overflow-x-auto pb-36",
              bottomDock.length > 1 && "xl:grid-cols-[repeat(2,minmax(0,1fr))]",
            )}
          >
            <Presence popLayout>
              {bottomDock.map((surface) => (
                <WorkspaceSurfaceMotionCard
                  key={surface.id}
                  className="min-w-0"
                  surfaceId={surface.id}
                  layoutAnimationsEnabled={layoutAnimationsEnabled}
                  onSurfacePointerDown={setDraggingSurfaceId}
                >
                  {renderSurface(surface)}
                </WorkspaceSurfaceMotionCard>
              ))}
            </Presence>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ContinuityBar({
  goal,
  modeLabel,
  historyCount,
  judgeMode,
  contextAvailable,
  inspectorAvailable,
  contextOpen,
  inspectorOpen,
  onToggleContext,
  onToggleInspector,
}: {
  goal: string | null;
  modeLabel: string;
  historyCount: number;
  judgeMode: boolean;
  contextAvailable: boolean;
  inspectorAvailable: boolean;
  contextOpen: boolean;
  inspectorOpen: boolean;
  onToggleContext: () => void;
  onToggleInspector: () => void;
}) {
  return (
    <header
      aria-label={`${goal ?? "Ready for a surface"}. ${modeLabel}. ${historyCount} checkpoints.`}
      className="no-drag mx-auto mb-3 flex w-full max-w-[1680px] items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface-1/70 px-3 py-2 shadow-[var(--shadow-surface)] backdrop-blur-md"
    >
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{goal ?? "Ready for a surface"}</div>
        {judgeMode ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs surface-muted-text">
            <span>{modeLabel}</span>
            <span aria-hidden="true">/</span>
            <span>Local-first scope</span>
            <span aria-hidden="true">/</span>
            <span className="inline-flex items-center gap-1">
              <History className="size-3" />
              {historyCount} checkpoints
            </span>
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {judgeMode || contextAvailable ? <button
          type="button"
          className="surface-segmented-item"
          aria-controls="workspace-context-rail"
          aria-expanded={contextOpen}
          aria-label={contextOpen ? "Collapse context rail" : "Open context rail"}
          aria-pressed={contextOpen}
          onClick={onToggleContext}
        >
          {contextOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
        </button> : null}
        {judgeMode || inspectorAvailable ? <button
          type="button"
          className="surface-segmented-item"
          aria-controls="workspace-inspector-rail"
          aria-expanded={inspectorOpen}
          aria-label={inspectorOpen ? "Collapse inspector rail" : "Open inspector rail"}
          aria-pressed={inspectorOpen}
          onClick={onToggleInspector}
        >
          {inspectorOpen ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
        </button> : null}
      </div>
    </header>
  );
}

function StageViewport({
  surface,
  compactBottomInset,
  layoutAnimationsEnabled,
  onSurfacePointerDown,
  renderSurface,
}: {
  surface: SurfaceInstance | undefined;
  compactBottomInset: boolean;
  layoutAnimationsEnabled: boolean;
  onSurfacePointerDown: (surfaceId: string) => void;
  renderSurface: (surface: SurfaceInstance) => ReactNode;
}) {
  if (!surface) {
    return (
      <div className="surface-panel grid h-full place-items-center p-8 text-center">
        <div className="max-w-sm">
          <p className="text-sm font-medium">Stage is reserved</p>
          <p className="mt-2 text-sm leading-6 surface-muted-text">
            The primary artifact will render here without moving context or inspector regions.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Scrollable primary surface content"
      tabIndex={0}
      className={cn(
        "h-full min-h-0 overflow-y-auto rounded-md pr-1 motion-structural focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        compactBottomInset ? "scroll-pb-3 pb-3" : "scroll-pb-36 pb-36",
      )}
    >
      <Presence mode="popLayout">
        <WorkspaceSurfaceMotionCard
          key={surface.id}
          surfaceId={surface.id}
          layoutAnimationsEnabled={layoutAnimationsEnabled}
          onSurfacePointerDown={onSurfacePointerDown}
          className="h-full"
        >
          {renderSurface(surface)}
        </WorkspaceSurfaceMotionCard>
      </Presence>
    </div>
  );
}

function Rail({
  open,
  surfaces,
  renderSurface,
  title,
  description,
  emptyLabel,
  showDescription,
  showEmptyState,
  zone,
  layoutAnimationsEnabled,
  onSurfacePointerDown,
}: {
  open: boolean;
  surfaces: SurfaceInstance[];
  renderSurface: (surface: SurfaceInstance) => ReactNode;
  title: string;
  description: string;
  emptyLabel: string;
  showDescription: boolean;
  showEmptyState: boolean;
  zone: "context" | "inspector";
  layoutAnimationsEnabled: boolean;
  onSurfacePointerDown: (surfaceId: string) => void;
}) {
  if (!surfaces.length && !showEmptyState) {
    return null;
  }

  const headingId = `workspace-${zone}-heading`;

  return (
    <m.aside
      id={`workspace-${zone}-rail`}
      data-zone={zone}
      data-motion-path="flip"
      aria-labelledby={headingId}
      aria-hidden={!open}
      inert={!open}
      tabIndex={open ? 0 : -1}
      className="no-drag min-h-0 scroll-pb-3 flex-col overflow-auto rounded-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      layout={layoutAnimationsEnabled}
      layoutScroll
      transition={{ layout: zone === "context" ? railOpenTransition : railCloseTransition }}
    >
      <div className="workspace-rail-inner">
        <div className="surface-panel p-3">
          <h2 id={headingId} className="text-sm font-medium">{title}</h2>
          {showDescription ? <p className="mt-1 text-xs leading-5 surface-muted-text">{description}</p> : null}
        </div>
        <Presence popLayout>
          {surfaces.length ? (
            surfaces.map((surface) => (
              <WorkspaceSurfaceMotionCard
                key={surface.id}
                surfaceId={surface.id}
                layoutAnimationsEnabled={layoutAnimationsEnabled}
                onSurfacePointerDown={onSurfacePointerDown}
              >
                {renderSurface(surface)}
              </WorkspaceSurfaceMotionCard>
            ))
          ) : showEmptyState ? (
            <WorkspaceEmptyRailCard key="empty" layoutAnimationsEnabled={layoutAnimationsEnabled}>
              {emptyLabel}
            </WorkspaceEmptyRailCard>
          ) : null}
        </Presence>
      </div>
    </m.aside>
  );
}

function WorkspaceSurfaceMotionCard({
  children,
  className = "",
  layoutAnimationsEnabled,
  onSurfacePointerDown,
  surfaceId,
}: {
  children: ReactNode;
  className?: string;
  layoutAnimationsEnabled: boolean;
  onSurfacePointerDown: (surfaceId: string) => void;
  surfaceId: string;
}) {
  return (
    <m.div
      className={className}
      layoutId={`surface:${surfaceId}`}
      data-layout-motion={layoutAnimationsEnabled ? "enabled" : "deferred"}
      layout={layoutAnimationsEnabled}
      variants={moduleRelayoutVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={{
        ...moduleRelayoutTransition,
        layout: moduleRelayoutTransition,
      }}
      onPointerDownCapture={() => onSurfacePointerDown(surfaceId)}
    >
      {children}
    </m.div>
  );
}

function WorkspaceEmptyRailCard({
  children,
  layoutAnimationsEnabled,
}: {
  children: ReactNode;
  layoutAnimationsEnabled: boolean;
}) {
  return (
    <m.div
      className="surface-subpanel p-3 text-xs leading-5 surface-muted-text"
      data-layout-motion={layoutAnimationsEnabled ? "enabled" : "deferred"}
      layout={layoutAnimationsEnabled}
      variants={contentUpdateVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={contentUpdateTransition}
    >
      {children}
    </m.div>
  );
}

export function deriveWorkspaceInteractionState(input: WorkspaceInteractionInput): InteractionState {
  if (input.dragging) {
    return "dragging";
  }

  if (input.listening || input.listeningRequested || input.partialTranscript.trim().length > 0) {
    return "dictating";
  }

  if (input.commandOpen) {
    return "typing";
  }

  return "idle";
}

export function shouldAnimateWorkspaceRelocation(input: WorkspaceInteractionInput) {
  return !shouldFreezeStructuralAdaptation(
    createInitialPresentationState({
      interactionState: deriveWorkspaceInteractionState(input),
    }),
  );
}

export function getWorkspaceRailState(input: WorkspaceRailStateInput) {
  return {
    context: input.contextOpen ? "open" : "closed",
    inspector: input.inspectorOpen ? "open" : "closed",
  } as const;
}

export function getJudgeResponsiveRailState(
  input: JudgeResponsiveRailInput,
): WorkspaceRailStateInput | null {
  if (input.bottomDockCount > 0 && !input.wideWorkspace) {
    return { contextOpen: false, inspectorOpen: false };
  }
  if (input.rightRailCount > 0 && input.wideWorkspace) {
    return { contextOpen: true, inspectorOpen: true };
  }
  return null;
}

function normalizeZone(zone: SurfaceInstance["zone"]) {
  if (zone === "left" || zone === "top_left" || zone === "bottom_left") return "leftRail";
  if (zone === "right") return "rightRail";
  if (zone === "bottom" || zone === "overlay") return "bottomDock";
  return zone;
}

function sortByUpdated(a: SurfaceInstance, b: SurfaceInstance) {
  return b.updatedAt - a.updatedAt || b.createdAt - a.createdAt;
}

function modeToOccupation(mode: WorkspaceSession["mode"], hasStage: boolean, hasCommit: boolean) {
  if (hasCommit) return "Commit boundary";
  if (!hasStage) return "Ambient";
  if (mode === "researching") return "Focus / research";
  if (mode === "drafting" || mode === "composing") return "Focus / composing";
  if (mode === "reviewing") return "Review";
  return "Focus";
}

function useStoredBoolean(key: string, initialValue: boolean, persist = true) {
  const [value, setValue] = useState(() => {
    if (!persist) {
      return initialValue;
    }

    try {
      const stored = globalThis.window?.localStorage.getItem(key);
      if (stored === "true") return true;
      if (stored === "false") return false;
    } catch {
      return initialValue;
    }

    return initialValue;
  });

  useEffect(() => {
    if (!persist) {
      return;
    }

    try {
      globalThis.window?.localStorage.setItem(key, String(value));
    } catch {
      // Local storage can be unavailable in restricted WebView contexts.
    }
  }, [key, persist, value]);

  return [value, setValue] as const;
}
