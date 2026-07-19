import {
  PermissionLevel,
  type ContextSource,
  type JsonValue,
  type PermissionGrantRequest,
  type SourceReadiness,
} from "@/context-fabric/types";

export type ContextPackId =
  | "essential-local-context"
  | "current-work-context"
  | "event-memory"
  | "web-work-context"
  | "communication-context";

export type ContextPackAvailability = "enableable" | "intent-only" | "disabled";

export interface ConnectorRecipe {
  adapter: string | null;
  kind: string | null;
  recommendedPack: string | null;
  recommendedConnector: string | null;
}

export interface ContextPack {
  id: ContextPackId;
  name: string;
  value: string;
  whatIsIndexed: string;
  storageNote: string;
  revokeNote: string;
  availability: ContextPackAvailability;
  statusLabel: string;
  matcher: (source: ContextSource) => boolean;
}

export interface ContextPackStats {
  pack: ContextPack;
  matchedSourceCount: number;
  grantedSourceCount: number;
  eligibleSourceCount: number;
  requiredPermissionLevel: PermissionLevel;
}

export const METADATA_ONLY_PROMISE = "filenames, dates, and types, not file contents";
export const ONBOARDING_PACK_GRANT_SOURCE = "onboarding-pack";

const storageNote = "Indexed locally on this Mac; nothing leaves this device";
const revokeNote = "Revoke any source later from Settings > Context & privacy > Connected sources.";

export const contextPacks: ContextPack[] = [
  {
    id: "essential-local-context",
    name: "Essential Local Context",
    value: "Find my files naturally.",
    whatIsIndexed: `Local folder and cloud-sync metadata: ${METADATA_ONLY_PROMISE}.`,
    storageNote,
    revokeNote,
    availability: "enableable",
    statusLabel: "Ready",
    matcher: (source) => sourceBelongsToPack(source, "essential-local-context"),
  },
  {
    id: "current-work-context",
    name: "Current Work Context",
    value: "Reconnect projects, tools, and work documents.",
    whatIsIndexed: `Work app and document-source metadata: ${METADATA_ONLY_PROMISE}.`,
    storageNote,
    revokeNote,
    availability: "enableable",
    statusLabel: "Ready",
    matcher: (source) => sourceBelongsToPack(source, "current-work-context"),
  },
  {
    id: "event-memory",
    name: "Event Memory",
    value: "Tie work back to dates and moments.",
    whatIsIndexed:
      "Level 2 Preview reads calendar event details (title, calendar, time, location, and attendees) and PhotoKit library metadata (dates, albums, dimensions, favorites, and precise location when present). It does not read photo pixels, thumbnails, faces, or file contents.",
    storageNote,
    revokeNote,
    availability: "enableable",
    statusLabel: "Ready",
    matcher: (source) => sourceBelongsToPack(source, "event-memory"),
  },
  {
    id: "web-work-context",
    name: "Web Work Context",
    value: "Remember browser work when the companion is ready.",
    whatIsIndexed: `Detected browser metadata and Level 1 intent: ${METADATA_ONLY_PROMISE}.`,
    storageNote,
    revokeNote,
    availability: "intent-only",
    statusLabel: "Browser companion arrives in a later update",
    matcher: (source) => sourceBelongsToPack(source, "web-work-context"),
  },
  {
    id: "communication-context",
    name: "Communication Context",
    value: "Bring conversations into context after connectors exist.",
    whatIsIndexed: `Displayed for planning only: ${METADATA_ONLY_PROMISE}.`,
    storageNote,
    revokeNote,
    availability: "disabled",
    statusLabel: "Not connected",
    matcher: (source) => sourceBelongsToPack(source, "communication-context"),
  },
];

export function applyPack(
  pack: ContextPack,
  sources: ContextSource[],
): PermissionGrantRequest[] {
  if (pack.availability === "disabled") {
    return [];
  }

  return sources
    .filter(pack.matcher)
    .map((source) => ({
      sourceId: source.id,
      level: requiredPermissionLevelForSource(source),
      scope: { pack: pack.id },
      grantedVia: ONBOARDING_PACK_GRANT_SOURCE,
    }));
}

/**
 * The minimum fabric grant that makes a detected source useful. Most sources
 * only expose presence and file-style metadata at Level 1. EventKit Calendar
 * and PhotoKit need Level 2 because their adapters read structured event or
 * library fields rather than detection metadata alone.
 */
export function requiredPermissionLevelForSource(source: ContextSource): PermissionLevel {
  const recipeAdapter = normalize(getSourceConnectorRecipe(source).adapter);
  const sourceAdapter = normalize(source.adapter);
  const sourceId = normalize(source.id);
  const rootUri = normalize(source.rootUri);
  const adapters = [recipeAdapter, sourceAdapter];

  const requiresPreview = adapters.some(
    (adapter) =>
      adapter === "calendar.eventkit" ||
      adapter.startsWith("calendar.eventkit.") ||
      adapter === "photos.photokit" ||
      adapter.startsWith("photos.photokit."),
  ) || [sourceId, rootUri].some(
    (identifier) =>
      identifier === "app:com.apple.ical" ||
      identifier === "com.apple.ical" ||
      identifier === "app:com.apple.photos" ||
      identifier === "com.apple.photos",
  );

  return requiresPreview ? PermissionLevel.Preview : PermissionLevel.Metadata;
}

export function createContextPackStats(
  pack: ContextPack,
  sources: SourceReadiness[],
): ContextPackStats {
  const matchedSources = sources.filter((item) => pack.matcher(item.source));
  const requiredPermissionLevels = matchedSources.map((item) => requiredPermissionLevelForSource(item.source));
  const grantedSources = matchedSources.filter(
    (item) => item.effectiveLevel >= requiredPermissionLevelForSource(item.source),
  );

  return {
    pack,
    matchedSourceCount: matchedSources.length,
    grantedSourceCount: grantedSources.length,
    eligibleSourceCount: matchedSources.length - grantedSources.length,
    requiredPermissionLevel: requiredPermissionLevels.length > 0
      ? Math.max(...requiredPermissionLevels) as PermissionLevel
      : defaultPermissionLevelForPack(pack),
  };
}

function defaultPermissionLevelForPack(pack: ContextPack): PermissionLevel {
  return pack.id === "event-memory" ? PermissionLevel.Preview : PermissionLevel.Metadata;
}

export function sourceBelongsToPack(source: ContextSource, packId: ContextPackId): boolean {
  const recommendedPackId = packIdFromRecommendedLabel(getSourceConnectorRecipe(source).recommendedPack);
  if (recommendedPackId) {
    return recommendedPackId === packId;
  }

  return fallbackSourceBelongsToPack(source, packId);
}

export function getSourceConnectorRecipe(source: ContextSource): ConnectorRecipe {
  const config = asRecord(source.config);
  const recipe = asRecord(config?.connectorRecipe);

  return {
    adapter: readString(recipe?.adapter),
    kind: readString(recipe?.kind),
    recommendedPack: readString(recipe?.recommendedPack),
    recommendedConnector: readString(recipe?.recommendedConnector),
  };
}

function fallbackSourceBelongsToPack(source: ContextSource, packId: ContextPackId): boolean {
  const recipe = getSourceConnectorRecipe(source);
  const recipeAdapter = normalize(recipe.adapter);
  const recipeKind = normalize(recipe.kind);
  const sourceAdapter = normalize(source.adapter);
  const sourceKind = normalize(source.kind);
  const label = normalize(source.label);
  const id = normalize(source.id);

  switch (packId) {
    case "essential-local-context":
      return (
        sourceKind === "local" ||
        sourceKind === "cloud" ||
        recipeKind === "local" ||
        recipeKind === "cloud" ||
        sourceAdapter === "finder" ||
        sourceAdapter === "cloud" ||
        recipeAdapter.startsWith("files.") ||
        recipeAdapter.startsWith("cloud.")
      );
    case "current-work-context":
      return (
        recipeAdapter.startsWith("workspace.") ||
        recipeAdapter.startsWith("office.") ||
        recipeAdapter.startsWith("notes.") ||
        recipeAdapter.startsWith("reminders.") ||
        ["notion", "linear", "figma", "excel", "powerpoint", "keynote", "pages", "numbers", "reminders", "notes"].some(
          (needle) => label.includes(needle),
        )
      );
    case "event-memory":
      return (
        recipeAdapter.startsWith("calendar.") ||
        recipeAdapter.startsWith("photos.") ||
        id.includes("ical") ||
        id.includes("photos") ||
        label.includes("calendar") ||
        label.includes("photos")
      );
    case "web-work-context":
      return (
        recipeKind === "browser" ||
        sourceKind === "browser" ||
        recipeAdapter.startsWith("browser.") ||
        ["chrome", "safari", "firefox", "arc", "brave", "edge"].some((needle) => label.includes(needle))
      );
    case "communication-context":
      return (
        recipeAdapter.startsWith("mail.") ||
        recipeAdapter.startsWith("communication.") ||
        ["mail", "outlook", "spark", "slack", "teams", "discord"].some((needle) => label.includes(needle))
      );
  }
}

function packIdFromRecommendedLabel(value: string | null): ContextPackId | null {
  switch (normalize(value)) {
    case "essential local":
    case "essential local context":
      return "essential-local-context";
    case "current work":
    case "current work context":
      return "current-work-context";
    case "event memory":
      return "event-memory";
    case "web work":
    case "web work context":
      return "web-work-context";
    case "communication":
    case "communication context":
      return "communication-context";
    default:
      return null;
  }
}

function asRecord(value: JsonValue | undefined): Record<string, JsonValue> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value;
}

function readString(value: JsonValue | undefined): string | null {
  return typeof value === "string" ? value : null;
}

function normalize(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}
