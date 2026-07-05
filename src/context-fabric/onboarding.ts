import type { ReadinessMap } from "@/context-fabric/types";

export const CONTEXT_ONBOARDING_DISMISSAL_KEY = "adaptive-surface:context-onboarding-dismissed";

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

export function shouldShowContextOnboarding(
  readiness: Pick<ReadinessMap, "grantedSourceCount">,
  dismissed: boolean,
): boolean {
  return readiness.grantedSourceCount === 0 && !dismissed;
}

export function readContextOnboardingDismissed(storage = browserStorage()): boolean {
  if (!storage) {
    return false;
  }

  try {
    return storage.getItem(CONTEXT_ONBOARDING_DISMISSAL_KEY) === "true";
  } catch {
    return false;
  }
}

export function markContextOnboardingDismissed(storage = browserStorage()) {
  if (!storage) {
    return;
  }

  try {
    storage.setItem(CONTEXT_ONBOARDING_DISMISSAL_KEY, "true");
  } catch {
    // Hardened storage contexts should not block closing the onboarding surface.
  }
}

function browserStorage(): (ReadableStorage & WritableStorage) | null {
  if (typeof window === "undefined" || !window.localStorage) {
    return null;
  }

  return window.localStorage;
}
