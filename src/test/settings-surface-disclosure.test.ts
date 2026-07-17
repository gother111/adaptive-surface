import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const settingsSurface = readFileSync(
  fileURLToPath(new URL("../surfaces/settings/SettingsSurface.tsx", import.meta.url)),
  "utf8",
);
const homeComposition = readFileSync(
  fileURLToPath(new URL("../components/home/HomeComposition.tsx", import.meta.url)),
  "utf8",
);

describe("settings surface disclosure", () => {
  it("defaults to the concise essentials category and keeps the other categories available", () => {
    expect(settingsSurface).toContain('useState<SettingsCategory>("essentials")');
    expect(settingsSurface).toContain('{ id: "essentials", label: "Essentials" }');
    expect(settingsSurface).toContain('{ id: "context-privacy", label: "Context & privacy" }');
    expect(settingsSurface).toContain('{ id: "advanced", label: "Advanced" }');
  });

  it("routes access management to Context & privacy and diagnostics to Advanced", () => {
    const jumpStart = settingsSurface.indexOf("function jumpToContextSourceTarget");
    const jumpEnd = settingsSurface.indexOf("async function refreshLocalPreview", jumpStart);
    const jumpHandler = settingsSurface.slice(jumpStart, jumpEnd);

    expect(jumpHandler.indexOf("setActiveCategory(settingsCategoryForContextTarget(targetId))")).toBeGreaterThan(-1);
    expect(jumpHandler.indexOf("setPendingContextTarget(targetId)")).toBeGreaterThan(
      jumpHandler.indexOf("setActiveCategory(settingsCategoryForContextTarget(targetId))"),
    );
    expect(settingsSurface).toContain('targetId === "context-source-files" ? "context-privacy" : "advanced"');
    expect(settingsSurface).toContain("activeCategory !== settingsCategoryForContextTarget(pendingContextTarget)");
    expect(settingsSurface).toContain('behavior: reducedMotion ? "auto" : "smooth"');
    expect(settingsSurface).toContain("[activeCategory, pendingContextTarget, reducedMotion]");
    expect(settingsSurface).toContain("target.focus({ preventScroll: true })");
    expect(settingsSurface).toContain("window.history.replaceState");
    expect(settingsSurface).toContain("Review and remove the metadata access you have granted.");
    expect(homeComposition).toContain("window.location.hash = targetId");
    expect(homeComposition).toContain("onJumpToSettingsTarget={openSettingsTarget}");

    for (const targetId of [
      "context-source-graph",
      "context-source-files",
      "context-source-browser",
      "context-source-calendar",
      "context-source-photos",
      "context-source-semantic",
    ]) {
      expect(settingsSurface).toContain(`id="${targetId}"`);
    }
  });

  it("discloses the trusted loopback Mail recipient boundary", () => {
    expect(settingsSurface).toContain(
      "Enabling it also authorizes bounded Mail excerpts to be sent to the user-configured loopback Ollama listener",
    );
    expect(settingsSurface).toContain(
      "Adaptive Surface cannot authenticate it or verify whether it retains content",
    );
    expect(settingsSurface).toContain(
      "Mail-content calls require loopback, bypass proxies, and reject redirects",
    );
  });

  it("keeps encrypted saved-context retention and destructive clearing visible in privacy settings", () => {
    expect(settingsSurface).toContain("up to eight encrypted semantic recovery capsules for seven days");
    expect(settingsSurface).toContain("message bodies, recipients, and file paths are");
    expect(settingsSurface).toContain("Clear all saved context");
    expect(settingsSurface).toContain("setSavedContextClearConfirmationOpen(true)");
    expect(settingsSurface).toContain("Confirm clear");
    expect(settingsSurface).toContain("This cannot be undone in this installation. Your active workspace is not deleted.");
    expect(settingsSurface).toContain("await savedContext.clearCapsules()");
  });
});
