import { useEffect, useState } from "react";
import { SourceHealthPanel } from "@/components/context/SourceHealthPanel";
import type { SourceHealthSettingsTargetId } from "@/components/context/source-health";
import { contextGetReadinessMap } from "@/context-fabric/fabric-api";
import { buildHomeSuggestions, timeGreeting, type HomeSuggestion } from "@/context-fabric/home-suggestions";
import type { ReadinessMap } from "@/context-fabric/types";
import { isTauriRuntime } from "@/lib/tauri";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

/**
 * The home (blank shell) composition: greeting, source-aware assist chips,
 * and a quiet source-health row. Replaces the former empty void (M3 WP-D2).
 */
export function HomeComposition() {
  const receiveVoiceFinal = useSurfaceStore((state) => state.receiveVoiceFinal);
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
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

  const suggestions = buildHomeSuggestions(readiness);
  const now = new Date();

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

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pt-8 pb-10 text-center sm:pt-12">
      {/* Greeting + date */}
      <header className="space-y-2">
        <h1 className="cosmic-home-title">{timeGreeting(now)}</h1>
        <p className="text-sm font-medium text-muted-foreground tabular-nums">
          {now.toLocaleDateString(undefined, {
            weekday: "long",
            month: "long",
            day: "numeric",
          })}
        </p>
      </header>

      {/* Suggestions */}
      <div className="mt-8" role="region" aria-label="Suggestions">
        <p className="sr-only text-sm text-muted-foreground">
          {suggestions.length > 0 ? "Choose a suggestion to get started." : "No suggestions available."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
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
      </div>

      {/* Source readiness */}
      <div className="no-drag mx-auto mt-10 max-w-md">
        <SourceHealthPanel
          variant="minimal"
          onJumpToSettingsTarget={openSettingsTarget}
        />
      </div>
    </div>
  );
}
