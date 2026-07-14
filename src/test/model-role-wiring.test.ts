import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

describe("local model role wiring", () => {
  it("uses the routing specialist only for typed refinement and the drafting model only for generation", () => {
    const store = readFileSync(path.join(root, "src/stores/useSurfaceStore.ts"), "utf8");

    expect(store).toContain("snapshot.settings.localIntelligencePreset");
    expect(store).toContain("state.settings.localIntelligencePreset");
    expect(store).toContain("const routingModel = selectRoutingModelId(");
    expect(store).toContain("model: routingModel");
    expect(store).toContain("const generationModel = selectGenerationModelId(");
    expect(store).toContain("model: generationModel");
    expect(store).not.toContain("settings.localModelId");
  });

  it("keeps both selectors generation-capable and independently accessible", () => {
    const settingsSurface = readFileSync(path.join(root, "src/surfaces/settings/SettingsSurface.tsx"), "utf8");

    expect(settingsSurface).toContain('id="routing-model"');
    expect(settingsSurface).toContain('id="generation-model"');
    expect(settingsSurface).toContain("models.filter((model) => model.canGenerate)");
    expect(settingsSurface).toContain('<option value="">');
    expect(settingsSurface).toContain("routingModelId: event.target.value || null");
    expect(settingsSurface).toContain("generationModelId: event.target.value || null");
  });

  it("exposes two accessible presets while preserving manual model overrides", () => {
    const settingsSurface = readFileSync(path.join(root, "src/surfaces/settings/SettingsSurface.tsx"), "utf8");

    expect(settingsSurface).toContain("<fieldset");
    expect(settingsSurface).toContain("<legend className=\"text-sm font-medium\">Runtime preset</legend>");
    expect(settingsSurface).toContain('type="radio"');
    expect(settingsSurface).toContain('name="local-intelligence-preset"');
    expect(settingsSurface).toContain("localIntelligencePreset: preset");
    expect(settingsSurface).toContain("Typed capability guards, detail-preservation checks");
    expect(settingsSurface).toContain("Only promoted routing models can be");
    expect(settingsSurface).toContain("Responsive qualification fallback");
    expect(settingsSurface).toContain('role="status"');
  });
});
