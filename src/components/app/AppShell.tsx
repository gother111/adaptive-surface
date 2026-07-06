import { useState } from "react";
import { m, useReducedMotion } from "motion/react";
import { DevDrawer } from "@/components/app/DevDrawer";
import { FloatingSurfaceControls } from "@/components/app/FloatingSurfaceControls";
import { SurfaceStage } from "@/components/app/SurfaceStage";
import { FoundationCommandBar } from "@/components/command/FoundationCommandBar";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import { WorkspaceStage } from "@/components/workspace/WorkspaceStage";
import { GazeSettingsPanel } from "@/gaze/react/GazeSettingsPanel";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

export function AppShell() {
  const [devDrawerOpen, setDevDrawerOpen] = useState(false);
  const [gazePanelOpen, setGazePanelOpen] = useState(false);
  const reducedMotion = useReducedMotion() === true;
  const stageWillChange = useJustInTimeWillChange(reducedMotion ? "opacity" : "transform, opacity");
  const gazePanelWillChange = useJustInTimeWillChange(reducedMotion ? "opacity" : "transform, opacity");
  const stageMorphVariants = getMotionPresetVariants("stage-morph");
  const gazePanelVariants = getMotionPresetVariants("local-expand");
  const activeSurfaceId = useSurfaceStore((state) => state.activeSurfaceId);
  const surfaces = useSurfaceStore((state) => state.surfaces);
  const draftSurface = useSurfaceStore((state) => state.draftSurface);
  const workspaceSession = useSurfaceStore((state) => state.workspaceSession);
  const hasWorkspaceSurfaces = workspaceSession.surfaces.some(
    (surface) => surface.status !== "hidden" && surface.role !== "debug",
  );
  const showWorkspaceStage = hasWorkspaceSurfaces || activeSurfaceId === "blank";
  const activeSurface =
    draftSurface && activeSurfaceId === draftSurface.id
      ? draftSurface
      : surfaces.find((surface) => surface.id === activeSurfaceId) ?? null;

  return (
    <main className="surface-app relative h-screen overflow-hidden">
      <Presence mode="wait">
        {showWorkspaceStage ? (
          <m.div
            key="workspace-stage"
            className="absolute inset-0"
            variants={stageMorphVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: stageWillChange.willChange }}
            onAnimationStart={stageWillChange.onAnimationStart}
            onAnimationComplete={stageWillChange.onAnimationComplete}
          >
            <WorkspaceStage session={workspaceSession} />
          </m.div>
        ) : (
          <m.div
            key="surface-stage"
            className="absolute inset-0"
            variants={stageMorphVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: stageWillChange.willChange }}
            onAnimationStart={stageWillChange.onAnimationStart}
            onAnimationComplete={stageWillChange.onAnimationComplete}
          >
            <SurfaceStage surface={activeSurface} />
          </m.div>
        )}
      </Presence>
      <FloatingSurfaceControls
        activeSurface={activeSurface}
        gazePanelOpen={gazePanelOpen}
        onToggleGazePanel={() => setGazePanelOpen((open) => !open)}
        onOpenDevDrawer={() => setDevDrawerOpen(true)}
      />
      <Presence>
        {gazePanelOpen ? (
          <m.div
            key="gaze-settings-panel"
            className="surface-panel-elevated no-drag fixed right-4 top-16 z-50 w-[360px] max-w-[calc(100vw-32px)] p-2"
            variants={gazePanelVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: gazePanelWillChange.willChange }}
            onAnimationStart={gazePanelWillChange.onAnimationStart}
            onAnimationComplete={gazePanelWillChange.onAnimationComplete}
          >
            <GazeSettingsPanel />
          </m.div>
        ) : null}
      </Presence>
      <FoundationCommandBar />
      {import.meta.env.DEV ? (
        <DevDrawer open={devDrawerOpen} onOpenChange={setDevDrawerOpen} activeSurfaceId={activeSurfaceId} />
      ) : null}
    </main>
  );
}
