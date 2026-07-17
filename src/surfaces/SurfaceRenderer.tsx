import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import { lazy, Suspense } from "react";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import type { SurfaceConfig } from "@/types/surface";
import { SurfaceRuntime } from "@/surface-engine/surface-runtime";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { AdaptiveSurface } from "@/surfaces/adaptive/AdaptiveSurface";
import { ApprovalSurface } from "@/surfaces/approval/ApprovalSurface";
import { BriefSurface } from "@/surfaces/brief/BriefSurface";
import { DecisionSurface } from "@/surfaces/decision/DecisionSurface";
import { OnboardingContextMap } from "@/surfaces/onboarding/OnboardingContextMap";
import { SettingsSurface } from "@/surfaces/settings/SettingsSurface";
import { VisualizationToolboxSurface } from "@/surfaces/visualization-toolbox/VisualizationToolboxSurface";

const CanvasSurface = lazy(() => import("@/surfaces/canvas/CanvasSurface").then((module) => ({
  default: module.CanvasSurface,
})));

interface SurfaceRendererProps {
  config: SurfaceConfig;
}

export function SurfaceRenderer({ config }: SurfaceRendererProps) {
  const setFocusedNode = useSurfaceStore((state) => state.setFocusedNode);
  const setSelectedNode = useSurfaceStore((state) => state.setSelectedNode);
  const reducedMotion = useReducedMotion() === true;
  const stageMorphVariants = getMotionPresetVariants("stage-morph");
  const stageWillChange = useJustInTimeWillChange(reducedMotion ? "opacity" : "transform, opacity");

  let content: React.ReactNode;
  if (config.blueprint) {
    content = (
      <SurfaceRuntime
        blueprint={config.blueprint}
        surfaceId={config.id}
        onFocusNode={setFocusedNode}
        onSelectNode={setSelectedNode}
      />
    );
  } else {
    switch (config.kind) {
      case "brief":
        content = <BriefSurface config={config} />;
        break;
      case "canvas":
        content = (
          <Suspense fallback={<CanvasSurfaceFallback />}>
            <CanvasSurface config={config} />
          </Suspense>
        );
        break;
      case "decision":
        content = <DecisionSurface config={config} />;
        break;
      case "approval":
        content = <ApprovalSurface config={config} />;
        break;
      case "settings":
        content = <SettingsSurface config={config} />;
        break;
      case "context_onboarding":
        content = <OnboardingContextMap config={config} />;
        break;
      case "visualization_toolbox":
        content = <VisualizationToolboxSurface />;
        break;
      case "summary":
      case "note":
      case "research":
      case "catch_up":
      case "comparison":
      case "email_draft":
        content = <AdaptiveSurface config={config} />;
        break;
      default:
        content = null;
        break;
    }
  }

  if (!content) {
    return null;
  }

  return (
    <Presence mode="wait">
      <m.div
        key={config.id}
        layoutId={`surface:${config.id}`}
        className="h-full min-h-0"
        variants={stageMorphVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        style={{ willChange: stageWillChange.willChange }}
        onAnimationStart={stageWillChange.onAnimationStart}
        onAnimationComplete={stageWillChange.onAnimationComplete}
      >
        {content}
      </m.div>
    </Presence>
  );
}

function CanvasSurfaceFallback() {
  return (
    <div className="grid h-[calc(100vh-13rem)] place-items-center bg-canvas-subtle px-8" aria-busy="true">
      <div className="m3-shimmer surface-subpanel w-full max-w-sm p-5 text-center">
        <div className="text-sm font-medium">Preparing canvas</div>
        <div className="mt-2 text-xs text-muted-foreground">Loading the spatial editing tools only when they are needed.</div>
      </div>
    </div>
  );
}
