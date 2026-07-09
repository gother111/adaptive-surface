import { PermissionLevel } from "@/context-fabric/types";

export interface HomeSuggestion {
  id: string;
  label: string;
  action: { type: "utterance"; utterance: string } | { type: "open-context-map" };
}

/** Structural view so tests and callers stay light; ReadinessMap satisfies it. */
export interface SuggestionReadinessView {
  grantedSourceCount: number;
  sources: Array<{
    effectiveLevel: PermissionLevel;
    source: { id: string; adapter: string };
  }>;
}

/**
 * Source-aware assist chips for the home (blank shell) state. Pure so the
 * decision table stays unit-testable: granted sources decide which prompts
 * are worth suggesting; a fabric with no grants suggests setting one up.
 */
export function buildHomeSuggestions(
  readiness: SuggestionReadinessView | null,
): HomeSuggestion[] {
  if (!readiness || readiness.grantedSourceCount === 0) {
    return [
      {
        id: "setup-context",
        label: "Set up my context",
        action: { type: "open-context-map" },
      },
    ];
  }

  const granted = readiness.sources.filter(
    (item) => item.effectiveLevel >= PermissionLevel.Metadata,
  );
  const suggestions: HomeSuggestion[] = [];

  if (granted.some((item) => item.source.adapter === "finder")) {
    suggestions.push({
      id: "files-this-week",
      label: "Find my files from this week",
      action: { type: "utterance", utterance: "find my files from this week" },
    });
  }

  if (
    granted.some(
      (item) =>
        item.source.adapter === "calendar.eventkit" ||
        item.source.id === "app:com.apple.iCal",
    )
  ) {
    suggestions.push({
      id: "calendar-today",
      label: "What's on my calendar today?",
      action: { type: "utterance", utterance: "what's on my calendar today" },
    });
  }

  suggestions.push({
    id: "catch-up",
    label: "What changed since yesterday?",
    action: { type: "utterance", utterance: "what changed since yesterday" },
  });

  return suggestions.slice(0, 3);
}

export function timeGreeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}
