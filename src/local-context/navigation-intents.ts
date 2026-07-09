export type NavigationTarget = "settings" | "context-map";

/**
 * Deterministic navigation phrases, matched by the surface store BEFORE the
 * foundation command pipeline (same precedent as the clear-workspace
 * intercept). Kept intentionally narrow so work commands like
 * "what's on my calendar today" never match.
 */
export function matchNavigationIntent(text: string): NavigationTarget | null {
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();

  if (/^(open |show |go to )?settings$/.test(normalized)) {
    return "settings";
  }

  if (
    /^(open |show |go to )?(the )?context map$/.test(normalized) ||
    /^set ?up my context$/.test(normalized) ||
    /^show (my )?sources$/.test(normalized)
  ) {
    return "context-map";
  }

  return null;
}
