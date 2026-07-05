import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "@/lib/tauri";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

const SHORTCUT = "CommandOrControl+Shift+Space";

export function useGlobalShortcut() {
  const toggleListeningRequested = useSurfaceStore((state) => state.toggleListeningRequested);

  useEffect(() => {
    function handleLocalShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === "Space") {
        event.preventDefault();
        toggleListeningRequested();
        return;
      }

      // Escape ladder: first stop dictation, then hide the surface so the
      // user lands back on whatever app is underneath (summon again with
      // Cmd+Shift+Space). Skipped while a dialog/input owns the event.
      if (event.key === "Escape" && !event.defaultPrevented) {
        const state = useSurfaceStore.getState();
        if (state.listeningRequested) {
          state.setListeningRequested(false);
          return;
        }
        const target = event.target as HTMLElement | null;
        const targetIsOverlayContent = Boolean(target && target !== document.body && target.closest("[role='dialog'], input, textarea, [contenteditable='true']"));
        if (!state.commandOpen && !targetIsOverlayContent && isTauriRuntime()) {
          void getCurrentWindow().hide();
        }
      }
    }

    window.addEventListener("keydown", handleLocalShortcut);

    if (!isTauriRuntime()) {
      return () => window.removeEventListener("keydown", handleLocalShortcut);
    }

    let disposed = false;

    async function registerShortcut() {
      const { isRegistered, register, unregister } = await import("@tauri-apps/plugin-global-shortcut");

      if (await isRegistered(SHORTCUT)) {
        await unregister(SHORTCUT);
      }

      await register(SHORTCUT, async (event) => {
        if (event.state !== "Pressed") {
          return;
        }

        const appWindow = getCurrentWindow();
        await appWindow.show();
        await appWindow.unminimize();
        await appWindow.setFocus();
        toggleListeningRequested();
      });

      return async () => {
        if (!disposed && (await isRegistered(SHORTCUT))) {
          await unregister(SHORTCUT);
        }
      };
    }

    const cleanup = registerShortcut().catch((error) => {
      console.error("Failed to register global shortcut", error);
    });

    return () => {
      window.removeEventListener("keydown", handleLocalShortcut);
      disposed = true;
      void cleanup.then((unregister) => unregister?.());
    };
  }, [toggleListeningRequested]);
}
