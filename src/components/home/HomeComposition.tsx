import { useEffect, useState } from "react";
import { SourceHealthPanel } from "@/components/context/SourceHealthPanel";
import type { SourceHealthSettingsTargetId } from "@/components/context/source-health";
import { contextGetReadinessMap } from "@/context-fabric/fabric-api";
import { buildHomeSuggestions, timeGreeting, type HomeSuggestion } from "@/context-fabric/home-suggestions";
import type { ReadinessMap } from "@/context-fabric/types";
import { CHATGPT_CONTEXT_IMPORT_ENABLED } from "@/experiments/chatgpt-context-import/feature-flag";
import {
  requestChatGptContextPassportOpen,
  useChatGptContextSessionStatus,
} from "@/experiments/chatgpt-context-import/session-store";
import { isTauriRuntime } from "@/lib/tauri";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

/**
 * The home (blank shell) composition: greeting, source-aware assist chips,
 * and a quiet source-health row. Replaces the former empty void (M3 WP-D2).
 */
export function HomeComposition() {
  const receiveVoiceFinal = useSurfaceStore((state) => state.receiveVoiceFinal);
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
  const chatGptContext = useChatGptContextSessionStatus();
  const [readiness, setReadiness] = useState<ReadinessMap | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    let cancelled = false;
    void contextGetReadinessMap()
      .then((map) => {
        if (!cancelled) {
          setReadiness(map);
        }
      })
      .catch(() => {
        // The home stays useful without readiness data.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const importedContextReady = CHATGPT_CONTEXT_IMPORT_ENABLED && chatGptContext.active;
  const suggestions = buildHomeSuggestions(readiness).slice(0, importedContextReady ? 2 : 3);

  function runSuggestion(suggestion: HomeSuggestion) {
    if (suggestion.action.type === "open-context-map") {
      setActiveSurface("context-map");
      return;
    }
    receiveVoiceFinal(suggestion.action.utterance);
  }

  function openSettingsTarget(targetId: SourceHealthSettingsTargetId) {
    if (typeof window !== "undefined") {
      window.location.hash = targetId;
    }
    setActiveSurface("settings");
  }

  function openImportedContext() {
    requestChatGptContextPassportOpen();
    setActiveSurface("settings");
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-6 text-center">
      <h1 className="cosmic-home-title">{timeGreeting(new Date())}</h1>
      <p className="mt-4 text-base leading-7 text-muted-foreground">What would you like to do?</p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
        {importedContextReady ? (
          <button
            type="button"
            onClick={openImportedContext}
            className="assist-chip no-drag"
            aria-label={`Preview ${chatGptContext.cardCount} reviewed memories available this session.`}
          >
            Preview imported context
          </button>
        ) : null}
        {suggestions.map((suggestion) => (
          <button
            key={suggestion.id}
            type="button"
            onClick={() => runSuggestion(suggestion)}
            className="assist-chip no-drag"
          >
            {suggestion.label}
          </button>
        ))}
      </div>

      <div className="no-drag mx-auto mt-10 max-w-md">
        <SourceHealthPanel
          variant="minimal"
          onJumpToSettingsTarget={openSettingsTarget}
        />
      </div>
    </div>
  );
}
