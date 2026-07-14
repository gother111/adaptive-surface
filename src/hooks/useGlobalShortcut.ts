import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "@/lib/tauri";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

const SHORTCUT = "CommandOrControl+Shift+Space";
export const SUMMON_ATTRIBUTE = "data-summon";
export const SUMMON_ATTRIBUTE_VALUE = "active";
export const SUMMON_ANIMATION_MS = 200;

let summonTimeoutId: ReturnType<typeof setTimeout> | null = null;
let activeSummonRoot: HTMLElement | null = null;

export function pulseSummonAttribute(root = typeof document === "undefined" ? null : document.documentElement) {
  if (!root) {
    return;
  }

  if (summonTimeoutId !== null) {
    clearTimeout(summonTimeoutId);
    summonTimeoutId = null;
  }

  if (activeSummonRoot && activeSummonRoot !== root) {
    activeSummonRoot.removeAttribute(SUMMON_ATTRIBUTE);
  }

  activeSummonRoot = root;
  root.setAttribute(SUMMON_ATTRIBUTE, SUMMON_ATTRIBUTE_VALUE);

  summonTimeoutId = setTimeout(() => {
    root.removeAttribute(SUMMON_ATTRIBUTE);
    if (activeSummonRoot === root) {
      activeSummonRoot = null;
    }
    summonTimeoutId = null;
  }, SUMMON_ANIMATION_MS);
}

export function useGlobalShortcut(enabled = true) {
  const toggleListeningRequested = useSurfaceStore((state) => state.toggleListeningRequested);

  useEffect(() => {
    if (!enabled) {
      return;
    }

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
    const appWindow = getCurrentWindow();

    const focusCleanup = appWindow
      .onFocusChanged(({ payload: focused }) => {
        if (focused) {
          pulseSummonAttribute();
        }
      })
      .catch((error) => {
        console.error("Failed to listen for window focus changes", error);
      });

    async function registerShortcut() {
      const { isRegistered, register, unregister } = await import("@tauri-apps/plugin-global-shortcut");

      if (await isRegistered(SHORTCUT)) {
        await unregister(SHORTCUT);
      }

      await register(SHORTCUT, async (event) => {
        if (event.state !== "Pressed") {
          return;
        }

        await appWindow.show();
        await appWindow.unminimize();
        await appWindow.setFocus();
        pulseSummonAttribute();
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
      void focusCleanup.then((unlisten) => unlisten?.()).catch((error) => {
        console.error("Failed to remove window focus listener", error);
      });
      void cleanup.then((unregister) => unregister?.());
    };
  }, [enabled, toggleListeningRequested]);
}
