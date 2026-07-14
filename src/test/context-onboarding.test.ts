import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONTEXT_ONBOARDING_DISMISSAL_KEY,
  markContextOnboardingDismissed,
  readContextOnboardingDismissed,
  shouldShowContextOnboarding,
} from "@/context-fabric/onboarding";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function source(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  } as Pick<Storage, "getItem" | "setItem">;
}

describe("context onboarding first-launch decision", () => {
  it("shows when the readiness map has zero granted sources and dismissal is absent", () => {
    expect(shouldShowContextOnboarding({ grantedSourceCount: 0 }, false)).toBe(true);
  });

  it("hides when sources are already granted or onboarding was dismissed", () => {
    expect(shouldShowContextOnboarding({ grantedSourceCount: 1 }, false)).toBe(false);
    expect(shouldShowContextOnboarding({ grantedSourceCount: 0 }, true)).toBe(false);
  });

  it("persists and reads the dismissal flag from localStorage-compatible storage", () => {
    const storage = createStorage();

    expect(readContextOnboardingDismissed(storage)).toBe(false);
    markContextOnboardingDismissed(storage);

    expect(readContextOnboardingDismissed(storage)).toBe(true);
    expect(storage.getItem(CONTEXT_ONBOARDING_DISMISSAL_KEY)).toBe("true");
  });

  it("ignores pre-v2 dismissal keys so redesigned onboarding greets again", () => {
    const storage = createStorage({
      "adaptive-surface:context-onboarding-dismissed": "true",
    });

    expect(CONTEXT_ONBOARDING_DISMISSAL_KEY).toMatch(/:v2$/);
    expect(readContextOnboardingDismissed(storage)).toBe(false);
  });
});

describe("context onboarding surface contract", () => {
  const onboardingSurface = source("src/surfaces/onboarding/OnboardingContextMap.tsx");
  const permissionCard = source("src/surfaces/onboarding/PermissionCard.tsx");

  it("uses a sequential three-step flow with focus and polite announcements", () => {
    expect(onboardingSurface).toContain("type OnboardingStep = 1 | 2 | 3");
    expect(onboardingSurface).toContain("useState<OnboardingStep>(1)");
    expect(onboardingSurface).toContain('aria-label="Context setup progress"');
    expect(onboardingSurface).toContain('aria-current={isActive ? "step" : undefined}');
    expect(onboardingSurface).toContain('aria-live="polite"');
    expect(onboardingSurface).toContain("useCallback((heading: HTMLHeadingElement | null)");
    expect(onboardingSurface).toContain("window.requestAnimationFrame(() => heading.focus())");
    expect(onboardingSurface).toContain("tabIndex={-1}");
    expect(onboardingSurface).toContain("activeStep === 1");
    expect(onboardingSurface).toContain("activeStep === 2");
    expect(onboardingSurface).toContain("activeStep === 3");
  });

  it("keeps browser preview read-only and preserves the native action boundaries", () => {
    const enablePackStart = onboardingSurface.indexOf("async function enablePack");
    const addFolderStart = onboardingSurface.indexOf("async function addFolderSource");
    const enablePackBody = onboardingSurface.slice(enablePackStart, addFolderStart);

    expect(enablePackBody).toContain("if (!desktopRuntime)");
    expect(onboardingSurface).toContain("Browser preview never scans your Mac");
    expect(onboardingSurface).toContain("contextDetectSources()");
    expect(onboardingSurface).toContain("contextRegisterFolderSource(path)");
    expect(onboardingSurface).toContain("contextGrantPermission(request)");
    expect(onboardingSurface).toContain("contextIndexSource(request.sourceId)");
    expect(onboardingSurface).toContain("contextIndexSource(registration.source.id)");
    expect(onboardingSurface).toContain("markContextOnboardingDismissed()");
  });

  it("keeps access, storage, and revocation facts before the enable action", () => {
    const disclosureIndex = permissionCard.indexOf("<details");
    const enableActionIndex = permissionCard.indexOf("onClick={onEnable}");

    expect(disclosureIndex).toBeGreaterThan(-1);
    expect(enableActionIndex).toBeGreaterThan(disclosureIndex);
    expect(permissionCard).toContain("pack.whatIsIndexed");
    expect(permissionCard).toContain("pack.storageNote");
    expect(permissionCard).toContain("pack.revokeNote");
    expect(permissionCard).toContain("Access, storage, and removal");
    expect(permissionCard).not.toContain("<Switch");
  });
});
