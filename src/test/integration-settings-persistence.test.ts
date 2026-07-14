import { describe, expect, it } from "vitest";
import {
  LEGACY_SETTINGS_STORAGE_KEY,
  PREVIOUS_SETTINGS_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  loadPersistedIntegrationSettings,
  persistIntegrationSettings,
  type SettingsStorage,
} from "@/stores/integration-settings-persistence";
import type { IntegrationSettings } from "@/types/surface";

const defaults: IntegrationSettings = {
  appleScriptEnabled: false,
  accessibilityEnabled: false,
  localBackendUrl: "http://127.0.0.1:8000",
  localIntelligencePreset: "precision",
  routingModelId: null,
  generationModelId: null,
  modelIntentRoutingEnabled: true,
  voiceMode: "continuous",
  trustedFileRoots: ["Documents"],
  personalFileIndexPath: "",
  contextSources: [],
};

describe("integration settings persistence", () => {
  it("migrates a legacy general model into drafting while leaving specialist routing automatic", () => {
    const storage = new MemorySettingsStorage({
      [LEGACY_SETTINGS_STORAGE_KEY]: JSON.stringify({ localModelId: "qwen3.5:27b" }),
    });

    const loaded = loadPersistedIntegrationSettings(defaults, storage);

    expect(loaded.routingModelId).toBeNull();
    expect(loaded.generationModelId).toBe("qwen3.5:27b");
    expect(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY) ?? "{}")).toMatchObject({
      localIntelligencePreset: "precision",
      routingModelId: null,
      generationModelId: "qwen3.5:27b",
    });
    expect(storage.getItem(LEGACY_SETTINGS_STORAGE_KEY)).not.toBeNull();
  });

  it("preserves a legacy Seemless specialist as an explicit routing choice", () => {
    const storage = new MemorySettingsStorage({
      [LEGACY_SETTINGS_STORAGE_KEY]: JSON.stringify({ localModelId: "seemless-router:legacy" }),
    });

    expect(loadPersistedIntegrationSettings(defaults, storage)).toMatchObject({
      localIntelligencePreset: "precision",
      routingModelId: "seemless-router:legacy",
      generationModelId: "seemless-router:legacy",
    });
  });

  it("preserves a legacy automatic null selection for both roles", () => {
    const storage = new MemorySettingsStorage({
      [LEGACY_SETTINGS_STORAGE_KEY]: JSON.stringify({ localModelId: null }),
    });

    expect(loadPersistedIntegrationSettings({ ...defaults, routingModelId: "fallback", generationModelId: "fallback" }, storage)).toMatchObject({
      routingModelId: null,
      generationModelId: null,
    });
  });

  it("migrates independent v2 choices to the Precision preset", () => {
    const storage = new MemorySettingsStorage({
      [PREVIOUS_SETTINGS_STORAGE_KEY]: JSON.stringify({
        routingModelId: "seemless-router:qwen3-4b-final-bf16",
        generationModelId: "qwen3.5:27b",
        modelIntentRoutingEnabled: false,
      }),
    });

    expect(loadPersistedIntegrationSettings(defaults, storage)).toMatchObject({
      localIntelligencePreset: "precision",
      routingModelId: "seemless-router:qwen3-4b-final-bf16",
      generationModelId: "qwen3.5:27b",
      modelIntentRoutingEnabled: false,
    });
    expect(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY) ?? "{}")).toMatchObject({
      localIntelligencePreset: "precision",
      routingModelId: "seemless-router:qwen3-4b-final-bf16",
      generationModelId: "qwen3.5:27b",
    });
    expect(storage.getItem(PREVIOUS_SETTINGS_STORAGE_KEY)).not.toBeNull();
  });

  it("keeps independent v3 choices and lets role-specific legacy fields win during migration", () => {
    const current = new MemorySettingsStorage({
      [SETTINGS_STORAGE_KEY]: JSON.stringify({
        localIntelligencePreset: "responsive",
        routingModelId: "seemless-router:qwen3-4b",
        generationModelId: "qwen3.5:27b",
      }),
      [LEGACY_SETTINGS_STORAGE_KEY]: JSON.stringify({ localModelId: "old:tag" }),
    });
    expect(loadPersistedIntegrationSettings(defaults, current)).toMatchObject({
      localIntelligencePreset: "responsive",
      routingModelId: "seemless-router:qwen3-4b",
      generationModelId: "qwen3.5:27b",
    });

    const intermediate = new MemorySettingsStorage({
      [LEGACY_SETTINGS_STORAGE_KEY]: JSON.stringify({
        localModelId: "qwen3.5:27b",
        routingModelId: "seemless-router:qwen3-4b",
      }),
    });
    expect(loadPersistedIntegrationSettings(defaults, intermediate)).toMatchObject({
      localIntelligencePreset: "precision",
      routingModelId: "seemless-router:qwen3-4b",
      generationModelId: "qwen3.5:27b",
    });
  });

  it("returns safe defaults for malformed or unavailable storage", () => {
    const malformed = new MemorySettingsStorage({
      [SETTINGS_STORAGE_KEY]: "not-json",
      [PREVIOUS_SETTINGS_STORAGE_KEY]: "also-not-json",
      [LEGACY_SETTINGS_STORAGE_KEY]: "also-not-json",
    });
    expect(loadPersistedIntegrationSettings(defaults, malformed)).toEqual(defaults);

    const unavailable: SettingsStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    };
    expect(loadPersistedIntegrationSettings(defaults, unavailable)).toEqual(defaults);
    expect(() => persistIntegrationSettings(defaults, unavailable)).not.toThrow();
  });

  it("never persists the removed combined model field", () => {
    const storage = new MemorySettingsStorage();
    persistIntegrationSettings(
      { ...defaults, routingModelId: "seemless-router:qwen3-4b", generationModelId: "qwen3.5:27b" },
      storage,
    );
    const saved = JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY) ?? "{}");
    expect(saved).not.toHaveProperty("localModelId");
    expect(saved).toMatchObject({
      localIntelligencePreset: "precision",
      routingModelId: "seemless-router:qwen3-4b",
      generationModelId: "qwen3.5:27b",
    });
  });

  it("rejects an unknown v3 preset without losing valid role overrides", () => {
    const storage = new MemorySettingsStorage({
      [SETTINGS_STORAGE_KEY]: JSON.stringify({
        localIntelligencePreset: "turbo",
        routingModelId: "seemless-router:qwen3-4b-final-int8",
        generationModelId: "qwen3.5:27b",
      }),
    });

    expect(loadPersistedIntegrationSettings(defaults, storage)).toMatchObject({
      localIntelligencePreset: "precision",
      routingModelId: "seemless-router:qwen3-4b-final-int8",
      generationModelId: "qwen3.5:27b",
    });
  });
});

class MemorySettingsStorage implements SettingsStorage {
  private readonly values = new Map<string, string>();

  constructor(initial: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(initial)) this.values.set(key, value);
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}
