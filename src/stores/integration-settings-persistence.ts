import type { IntegrationSettings } from "@/types/surface";

export const SETTINGS_STORAGE_KEY = "adaptiveSurface.settings.v3";
export const PREVIOUS_SETTINGS_STORAGE_KEY = "adaptiveSurface.settings.v2";
export const LEGACY_SETTINGS_STORAGE_KEY = "adaptiveSurface.settings.v1";

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type LegacySettings = Partial<IntegrationSettings> & {
  localModelId?: string | null;
};

export function loadPersistedIntegrationSettings(
  defaults: IntegrationSettings,
  storage: SettingsStorage | null = browserStorage(),
): IntegrationSettings {
  if (!storage) return defaults;

  const current = readObject(storage, SETTINGS_STORAGE_KEY);
  if (current) {
    return decodeSettings(defaults, current);
  }

  const previous = readObject(storage, PREVIOUS_SETTINGS_STORAGE_KEY);
  if (previous) {
    const migrated = decodeSettings(defaults, {
      ...previous,
      // v2 automatic routing was the promoted BF16 specialist, so preserve
      // that behavior even if the product default changes in the future.
      localIntelligencePreset: "precision",
    });
    persistIntegrationSettings(migrated, storage);
    return migrated;
  }

  const legacy = readObject(storage, LEGACY_SETTINGS_STORAGE_KEY) as LegacySettings | null;
  if (!legacy) return defaults;

  const migrated = decodeLegacySettings(defaults, legacy);
  persistIntegrationSettings(migrated, storage);
  return migrated;
}

export function persistIntegrationSettings(
  settings: IntegrationSettings,
  storage: SettingsStorage | null = browserStorage(),
) {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Hardened or quota-limited contexts keep settings for this session only.
  }
}

function decodeLegacySettings(defaults: IntegrationSettings, parsed: LegacySettings) {
  const legacyModel = isModelSelection(parsed.localModelId) ? parsed.localModelId : undefined;
  const routingModelId = isModelSelection(parsed.routingModelId)
    ? parsed.routingModelId
    : typeof legacyModel === "string" && legacyModel.startsWith("seemless-router:")
      ? legacyModel
      : null;
  const generationModelId = isModelSelection(parsed.generationModelId)
    ? parsed.generationModelId
    : legacyModel !== undefined
      ? legacyModel
      : defaults.generationModelId;
  return decodeSettings(defaults, {
    ...parsed,
    localIntelligencePreset: "precision",
    routingModelId,
    generationModelId,
  });
}

function decodeSettings(defaults: IntegrationSettings, parsed: Record<string, unknown>): IntegrationSettings {
  return {
    ...defaults,
    appleScriptEnabled: typeof parsed.appleScriptEnabled === "boolean" ? parsed.appleScriptEnabled : defaults.appleScriptEnabled,
    accessibilityEnabled: typeof parsed.accessibilityEnabled === "boolean" ? parsed.accessibilityEnabled : defaults.accessibilityEnabled,
    localBackendUrl: typeof parsed.localBackendUrl === "string" ? parsed.localBackendUrl : defaults.localBackendUrl,
    localIntelligencePreset:
      parsed.localIntelligencePreset === "precision" || parsed.localIntelligencePreset === "responsive"
        ? parsed.localIntelligencePreset
        : defaults.localIntelligencePreset,
    routingModelId: isModelSelection(parsed.routingModelId) ? parsed.routingModelId : defaults.routingModelId,
    generationModelId: isModelSelection(parsed.generationModelId) ? parsed.generationModelId : defaults.generationModelId,
    modelIntentRoutingEnabled:
      typeof parsed.modelIntentRoutingEnabled === "boolean"
        ? parsed.modelIntentRoutingEnabled
        : defaults.modelIntentRoutingEnabled,
    voiceMode:
      parsed.voiceMode === "push-to-talk" || parsed.voiceMode === "continuous"
        ? parsed.voiceMode
        : defaults.voiceMode,
    trustedFileRoots: Array.isArray(parsed.trustedFileRoots)
      ? parsed.trustedFileRoots.filter((value): value is string => typeof value === "string")
      : defaults.trustedFileRoots,
    personalFileIndexPath:
      typeof parsed.personalFileIndexPath === "string"
        ? parsed.personalFileIndexPath
        : defaults.personalFileIndexPath,
    contextSources: Array.isArray(parsed.contextSources)
      ? (parsed.contextSources as IntegrationSettings["contextSources"])
      : defaults.contextSources,
  };
}

function readObject(storage: SettingsStorage, key: string): Record<string, unknown> | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isModelSelection(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.trim().length > 0);
}

function browserStorage(): SettingsStorage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}
