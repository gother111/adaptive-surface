import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function source(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("M3 component completion", () => {
  it("defines the shared component, Context Fabric, and expressive layers", () => {
    const styles = source("src/styles.css");

    for (const className of [
      ".m3-button-filled",
      ".m3-input",
      ".m3-badge-tonal",
      ".m3-toast",
      ".m3-filled-card",
      ".m3-side-sheet",
      ".m3-list-row",
      ".m3-legacy-hero",
      ".m3-shimmer",
    ]) {
      expect(styles).toContain(className);
    }

    expect(styles).not.toContain("transition: all");
    expect(styles).toContain("--cosmic-blue: #0175ff");
    expect(styles).toContain("--cosmic-amber: #ffac0a");
    expect(styles).toContain("--cosmic-champagne: #ffcd7d");
    expect(styles).toContain(".cosmic-ambient");
    expect(styles).toContain("prefers-reduced-transparency: reduce");
    expect(styles).not.toContain("framerusercontent.com");
    expect(source("src/components/app/AppShell.tsx")).toContain("data-atmosphere={atmosphere}");
  });

  it("routes product notices through the taxonomy boundary", () => {
    const directSonnerImports = [
      "src/components/command/FoundationCommandBar.tsx",
      "src/components/voice/FloatingMicButton.tsx",
      "src/surfaces/approval/ApprovalSurface.tsx",
      "src/surfaces/onboarding/OnboardingContextMap.tsx",
    ].filter((path) => source(path).includes('from "sonner"'));

    expect(directSonnerImports).toEqual([]);
    expect(source("src/lib/product-feedback.ts")).toContain('from "sonner"');
  });

  it("applies the M3 surface roles to the planned D4 and D5 surfaces", () => {
    expect(source("src/surfaces/search/SearchWorkspace.tsx")).toContain("m3-event-card");
    expect(source("src/surfaces/search/EvidenceDrawer.tsx")).toContain("m3-side-sheet");
    expect(source("src/surfaces/onboarding/PermissionCard.tsx")).toContain("m3-permission-card");
    expect(source("src/surfaces/settings/SettingsSurface.tsx")).toContain("m3-settings-surface");
    expect(source("src/surfaces/brief/BriefSurface.tsx")).not.toContain("m3-shimmer");
    expect(source("src/surfaces/brief/BriefSurface.tsx")).not.toContain("Live activity");
    expect(source("src/surfaces/adaptive/AdaptiveSurface.tsx")).not.toContain("m3-legacy-hero");
    expect(source("src/surfaces/adaptive/AdaptiveSurface.tsx")).toContain("Activity details");
  });
});
