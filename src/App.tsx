import { useEffect, useLayoutEffect } from "react";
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
import { setAppleAppBridgeEnabled } from "@/lib/context-api";
import { isTauriRuntime } from "@/lib/tauri";
import { isProjectCatchUpJudgeMode } from "@/project-catchup/judge-workspace";
import { PerceptionProviderRoot } from "@/perception/react/PerceptionContext";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { ThemePreferenceProvider, useThemePreference } from "@/surface-system/theme";
import { VoiceController } from "@/voice/VoiceController";

export function App() {
  const judgeMode = isProjectCatchUpJudgeMode();
  useGlobalShortcut(!judgeMode);
  useDebugShortcut(!judgeMode);
  useAppleAppBridgeGateSync();

  return (
    <ThemePreferenceProvider>
      <MotionProvider>
        <AppContent judgeMode={judgeMode} />
      </MotionProvider>
    </ThemePreferenceProvider>
  );
}

function useAppleAppBridgeGateSync() {
  const appleAppBridgeEnabled = useSurfaceStore((state) => state.settings.appleScriptEnabled);

  useLayoutEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    // The native read gate starts off on every process launch. The context API
    // fails closed synchronously here, before paint, then waits for the native
    // revision acknowledgement. This changes no macOS permission and performs
    // no Apple data read.
    void setAppleAppBridgeEnabled(appleAppBridgeEnabled).catch(() => undefined);
  }, [appleAppBridgeEnabled]);
}

function AppContent({ judgeMode }: { judgeMode: boolean }) {
  const { resolvedTheme } = useThemePreference();
  useContextOnboardingFirstLaunch(judgeMode);
  useProjectCatchUpJudgeDemo(judgeMode);

  return (
    <TooltipProvider>
      <div className="h-screen overflow-hidden bg-background text-foreground">
        {judgeMode ? (
          <AppShell judgeMode />
        ) : (
          <PerceptionProviderRoot>
            <GazeProviderRoot>
              <VoiceController />
              <AppShell />
              <CommandPalette />
              <DebugHUD />
              <FloatingMicButton />
            </GazeProviderRoot>
          </PerceptionProviderRoot>
        )}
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

function useProjectCatchUpJudgeDemo(enabled: boolean) {
  useEffect(() => {
    if (!enabled) {
      return;
    }

    useSurfaceStore.getState().startProjectCatchUpDemo();
  }, [enabled]);
}

function useContextOnboardingFirstLaunch(disabled = false) {
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);

  useEffect(() => {
    if (disabled || !isTauriRuntime()) {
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
  }, [disabled, setActiveSurface]);
}
