import { describe, expect, it } from "vitest";
import { createReducedMotionPresenceProps, resolvePresenceMode } from "@/components/motion/Presence";
import { getStaggerDelayMs } from "@/components/motion/StaggerItem";
import {
  FRAME_BUDGET_MS,
  LONG_FRAME_THRESHOLD_MS,
  summarizeFrameTimestamps,
} from "@/components/motion/frame-budget";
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

  it("classifies a sustained 60 fps frame cadence against the 16.67 ms budget", () => {
    const timestamps = Array.from({ length: 61 }, (_, index) => index * FRAME_BUDGET_MS);
    const sample = summarizeFrameTimestamps(timestamps);

    expect(sample.status).toBe("smooth");
    expect(sample.fps).toBeCloseTo(60, 4);
    expect(sample.p95FrameMs).toBeCloseTo(FRAME_BUDGET_MS, 4);
    expect(sample.longFrameCount).toBe(0);
  });

  it("reports sustained long frames instead of labeling a janky cadence smooth", () => {
    const timestamps = Array.from({ length: 31 }, (_, index) => index * (LONG_FRAME_THRESHOLD_MS + 8));
    const sample = summarizeFrameTimestamps(timestamps);

    expect(sample.status).toBe("strained");
    expect(sample.fps).toBeLessThan(40);
    expect(sample.longFrameCount).toBe(30);
  });

  it("labels one-frame-per-second browser throttling as paused rather than app jank", () => {
    expect(summarizeFrameTimestamps([0, 1000, 2000])).toMatchObject({
      fps: 1,
      status: "paused",
    });
  });
});
