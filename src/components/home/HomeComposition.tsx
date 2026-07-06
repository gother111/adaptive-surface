import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { SourceHealthPanel } from "@/components/context/SourceHealthPanel";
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

  function runSuggestion(suggestion: HomeSuggestion) {
    if (suggestion.action.type === "open-context-map") {
      setActiveSurface("context-map");
      return;
    }
    receiveVoiceFinal(suggestion.action.utterance);
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-6 text-center">
      <div className="surface-subpanel mx-auto mb-6 flex size-12 items-center justify-center rounded-2xl text-primary">
        <Sparkles className="size-5" />
      </div>
      <h1 className="text-3xl font-semibold tracking-tight">{timeGreeting(new Date())}</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        Speak or type, and the surface adapts to what you need.
      </p>

      <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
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

      <div className="no-drag mx-auto mt-10 max-w-xl text-left">
        <SourceHealthPanel
          variant="compact"
          onJumpToSettingsTarget={() => setActiveSurface("settings")}
        />
      </div>
    </div>
  );
}
