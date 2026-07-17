import { useEffect, useLayoutEffect } from "react";
import { Toaster } from "sonner";
import { AppShell } from "@/components/app/AppShell";
import { CommandPalette } from "@/components/command/CommandPalette";
import { DebugHUD } from "@/components/debug/DebugHUD";
import { MotionProvider } from "@/components/motion/MotionProvider";
import { FloatingMicButton } from "@/components/voice/FloatingMicButton";
import { contextGetReadinessMap } from "@/context-fabric/fabric-api";
import { reconcileUnindexedSources } from "@/context-fabric/index-reconcile";
import { ContextCapsulePersistenceProvider } from "@/context-capsules/tauri-lifecycle";
import {
  readContextOnboardingDismissed,
  shouldShowContextOnboarding,
} from "@/context-fabric/onboarding";
import { TooltipProvider } from "@/components/ui/tooltip";
import { GazeProviderRoot } from "@/gaze/react/GazeContext";
import { useDebugShortcut } from "@/hooks/useDebugShortcut";
import { useGlobalShortcut } from "@/hooks/useGlobalShortcut";
import {
  isAppleAppBridgeGateSynchronized,
  setAppleAppBridgeEnabled,
} from "@/lib/context-api";
import { isTauriRuntime } from "@/lib/tauri";
import {
  isProjectCatchUpJudgeMode,
  resolveProjectCatchUpJudgeDirection,
} from "@/project-catchup/judge-workspace";
import { PerceptionProviderRoot } from "@/perception/react/PerceptionContext";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { ThemePreferenceProvider, useThemePreference } from "@/surface-system/theme";
import { VoiceController } from "@/voice/VoiceController";

export function App() {
  const judgeMode = isProjectCatchUpJudgeMode();
  useGlobalShortcut(!judgeMode);
  useDebugShortcut(!judgeMode);
  useAppleAppBridgeGateSync();
  useJudgeDocumentDirection(judgeMode);

  return (
    <ThemePreferenceProvider>
      <MotionProvider>
        <AppContent judgeMode={judgeMode} />
      </MotionProvider>
    </ThemePreferenceProvider>
  );
}

function useJudgeDocumentDirection(enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled) {
      return;
    }

    const root = document.documentElement;
    const previousDirection = root.getAttribute("dir");
    root.setAttribute("dir", resolveProjectCatchUpJudgeDirection());

    return () => {
      if (previousDirection === null) {
        root.removeAttribute("dir");
      } else {
        root.setAttribute("dir", previousDirection);
      }
    };
  }, [enabled]);
}

function useAppleAppBridgeGateSync() {
  const appleAppBridgeEnabled = useSurfaceStore((state) => state.settings.appleScriptEnabled);

  useLayoutEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    const retryDelaysMs = [250, 1_000, 3_000, 10_000] as const;

    // The native read gate starts off on every process launch. The context API
    // fails closed synchronously here, before paint, then waits for the native
    // revision acknowledgement. This changes no macOS permission and performs
    // no Apple data read. Failed acknowledgements remain visible in Settings
    // and retry while this desired state is current; renderer reads and durable
    // recovery stay blocked throughout the unsettled interval.
    const synchronize = async () => {
      try {
        const status = await setAppleAppBridgeEnabled(appleAppBridgeEnabled);
        if (cancelled || isAppleAppBridgeGateSynchronized(appleAppBridgeEnabled, status)) {
          return;
        }
      } catch {
        if (cancelled) return;
      }

      const delay = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)];
      attempt += 1;
      retryTimer = setTimeout(() => void synchronize(), delay);
    };

    void synchronize();
    return () => {
      cancelled = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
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
          <ContextCapsulePersistenceProvider>
            <PerceptionProviderRoot>
              <GazeProviderRoot>
                <VoiceController />
                <AppShell />
                <CommandPalette />
                <DebugHUD />
                <FloatingMicButton />
              </GazeProviderRoot>
            </PerceptionProviderRoot>
          </ContextCapsulePersistenceProvider>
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
