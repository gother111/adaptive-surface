import { describe, expect, it } from "vitest";
import {
  CONTEXT_ONBOARDING_DISMISSAL_KEY,
  markContextOnboardingDismissed,
  readContextOnboardingDismissed,
  shouldShowContextOnboarding,
} from "@/context-fabric/onboarding";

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
