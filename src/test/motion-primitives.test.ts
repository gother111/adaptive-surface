import { describe, expect, it } from "vitest";
import { createReducedMotionPresenceProps, resolvePresenceMode } from "@/components/motion/Presence";
import { getStaggerDelayMs } from "@/components/motion/StaggerItem";
import {
  getMotionPresetVariants,
  parseCssDurationMs,
  resolveMotionDurationMs,
  resolveMotionExitDurationMs,
} from "@/components/motion/presets";

describe("motion primitives", () => {
  it("resolves preset durations from CSS tokens with documented fallbacks", () => {
    const cssVars: Record<string, string> = {
      "--motion-stage-morph": "480ms",
      "--motion-content-update": "0.2s",
      "--ease-standard": "cubic-bezier(0.1, 0.2, 0.3, 0.4)",
    };
    const readCssVar = (name: string) => cssVars[name] ?? "";

    expect(parseCssDurationMs("0.17s")).toBe(170);
    expect(resolveMotionDurationMs("stage-morph", readCssVar)).toBe(480);
    expect(resolveMotionExitDurationMs("stage-morph", readCssVar)).toBe(360);
    expect(resolveMotionDurationMs("stage-morph", () => "")).toBe(320);

    const variants = getMotionPresetVariants("stage-morph", readCssVar);
    expect(variants.animate).toMatchObject({
      transition: {
        duration: 0.48,
        ease: [0.1, 0.2, 0.3, 0.4],
      },
    });
    expect(variants.exit).toMatchObject({
      transition: {
        duration: 0.36,
      },
    });
  });

  it("exposes reduced-motion presence fallback as a 120ms opacity crossfade", () => {
    expect(resolvePresenceMode("wait", false)).toBe("wait");
    expect(resolvePresenceMode("wait", true)).toBe("popLayout");

    expect(createReducedMotionPresenceProps(false)).toEqual({});
    expect(createReducedMotionPresenceProps(true)).toEqual({
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.12 },
    });
  });

  it("caps stagger delay at 400ms", () => {
    expect(getStaggerDelayMs(0)).toBe(0);
    expect(getStaggerDelayMs(1)).toBe(30);
    expect(getStaggerDelayMs(10)).toBe(300);
    expect(getStaggerDelayMs(20)).toBe(400);
    expect(getStaggerDelayMs(-1)).toBe(0);
  });
});
