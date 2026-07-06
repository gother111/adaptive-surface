import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SUMMON_ANIMATION_MS,
  SUMMON_ATTRIBUTE,
  SUMMON_ATTRIBUTE_VALUE,
  pulseSummonAttribute,
} from "@/hooks/useGlobalShortcut";

function createAttributeRoot() {
  const attributes = new Map<string, string>();

  return {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    hasAttribute: (name: string) => attributes.has(name),
    removeAttribute: (name: string) => {
      attributes.delete(name);
    },
    setAttribute: (name: string, value: string) => {
      attributes.set(name, value);
    },
  } as HTMLElement;
}

describe("fluid motion summon polish", () => {
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("pulses the root summon attribute for the summon animation window", () => {
    vi.useFakeTimers();
    const root = createAttributeRoot();

    pulseSummonAttribute(root);

    expect(root.getAttribute(SUMMON_ATTRIBUTE)).toBe(SUMMON_ATTRIBUTE_VALUE);

    vi.advanceTimersByTime(SUMMON_ANIMATION_MS - 1);
    expect(root.getAttribute(SUMMON_ATTRIBUTE)).toBe(SUMMON_ATTRIBUTE_VALUE);

    vi.advanceTimersByTime(1);
    expect(root.hasAttribute(SUMMON_ATTRIBUTE)).toBe(false);
  });

  it("restarts an active summon pulse without dropping the attribute early", () => {
    vi.useFakeTimers();
    const root = createAttributeRoot();

    pulseSummonAttribute(root);
    vi.advanceTimersByTime(SUMMON_ANIMATION_MS / 2);
    pulseSummonAttribute(root);

    vi.advanceTimersByTime(SUMMON_ANIMATION_MS / 2);
    expect(root.getAttribute(SUMMON_ATTRIBUTE)).toBe(SUMMON_ATTRIBUTE_VALUE);

    vi.advanceTimersByTime(SUMMON_ANIMATION_MS / 2);
    expect(root.hasAttribute(SUMMON_ATTRIBUTE)).toBe(false);
  });
});
