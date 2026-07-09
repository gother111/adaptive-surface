import { useEffect } from "react";
import { Toaster } from "sonner";
import { AppShell } from "@/components/app/AppShell";
import { CommandPalette } from "@/components/command/CommandPalette";
import { DebugHUD } from "@/components/debug/DebugHUD";
import { MotionProvider } from "@/components/motion/MotionProvider";
import { FloatingMicButton } from "@/components/voice/FloatingMicButton";
import { contextGetReadinessMap } from "@/context-fabric/fabric-api";
import { reconcileUnindexedSources } from "@/context-fabric/index-reconcile";
import {
  readContextOnboardingDismissed,
  shouldShowContextOnboarding,
} from "@/context-fabric/onboarding";
import { TooltipProvider } from "@/components/ui/tooltip";
import { GazeProviderRoot } from "@/gaze/react/GazeContext";
import { useDebugShortcut } from "@/hooks/useDebugShortcut";
import { useGlobalShortcut } from "@/hooks/useGlobalShortcut";
import { isTauriRuntime } from "@/lib/tauri";
import { PerceptionProviderRoot } from "@/perception/react/PerceptionContext";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { ThemePreferenceProvider, useThemePreference } from "@/surface-system/theme";
import { VoiceController } from "@/voice/VoiceController";

export function App() {
  useGlobalShortcut();
  useDebugShortcut();

  return (
    <ThemePreferenceProvider>
      <MotionProvider>
        <AppContent />
      </MotionProvider>
    </ThemePreferenceProvider>
  );
}

function AppContent() {
  const { resolvedTheme } = useThemePreference();
  useContextOnboardingFirstLaunch();

  return (
    <TooltipProvider>
      <div className="h-screen overflow-hidden bg-background text-foreground">
        <PerceptionProviderRoot>
          <GazeProviderRoot>
            <VoiceController />
            <AppShell />
            <CommandPalette />
            <DebugHUD />
            <FloatingMicButton />
          </GazeProviderRoot>
        </PerceptionProviderRoot>
        <Toaster
          theme={resolvedTheme}
          position="top-right"
          richColors={false}
          toastOptions={{ className: "m3-toast" }}
        />
      </div>
    </TooltipProvider>
  );
}

function useContextOnboardingFirstLaunch() {
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    // Granted-but-never-indexed folders start indexing on launch (gap G1).
    void reconcileUnindexedSources();

    if (readContextOnboardingDismissed()) {
      return;
    }

    let cancelled = false;

    void contextGetReadinessMap()
      .then((readiness) => {
        const { activeSurfaceId } = useSurfaceStore.getState();
        if (
          !cancelled &&
          activeSurfaceId === "blank" &&
          shouldShowContextOnboarding(readiness, readContextOnboardingDismissed())
        ) {
          setActiveSurface("context-map");
        }
      })
      .catch(() => {
        // First-launch discovery is opportunistic; Settings keeps the map reachable.
      });

    return () => {
      cancelled = true;
    };
  }, [setActiveSurface]);
}
