import { useEffect, useState } from "react";

export const TARGET_FRAME_RATE = 60;
export const FRAME_BUDGET_MS = 1000 / TARGET_FRAME_RATE;
export const SMOOTH_FPS_FLOOR = 55;
export const LONG_FRAME_THRESHOLD_MS = FRAME_BUDGET_MS * 1.5;

export interface FrameBudgetSample {
  fps: number;
  frameCount: number;
  longFrameCount: number;
  longFrameRatio: number;
  meanFrameMs: number;
  p95FrameMs: number;
  status: "paused" | "sampling" | "smooth" | "strained";
}

const initialSample: FrameBudgetSample = {
  fps: 0,
  frameCount: 0,
  longFrameCount: 0,
  longFrameRatio: 0,
  meanFrameMs: 0,
  p95FrameMs: 0,
  status: "sampling",
};

const pausedSample: FrameBudgetSample = {
  ...initialSample,
  status: "paused",
};

export function summarizeFrameTimestamps(timestamps: number[]): FrameBudgetSample {
  if (timestamps.length < 2) {
    return initialSample;
  }

  const intervals = timestamps.slice(1).map((timestamp, index) => timestamp - timestamps[index]);
  const elapsedMs = timestamps[timestamps.length - 1] - timestamps[0];
  if (elapsedMs <= 0) {
    return initialSample;
  }

  const orderedIntervals = [...intervals].sort((left, right) => left - right);
  const meanFrameMs = elapsedMs / intervals.length;
  const p95Index = Math.max(0, Math.ceil(orderedIntervals.length * 0.95) - 1);
  const p95FrameMs = orderedIntervals[p95Index] ?? meanFrameMs;
  const longFrameCount = intervals.filter((interval) => interval > LONG_FRAME_THRESHOLD_MS).length;
  const longFrameRatio = longFrameCount / intervals.length;
  const fps = 1000 / meanFrameMs;
  const browserThrottled = fps < 5 && p95FrameMs >= 500;
  const smooth = fps >= SMOOTH_FPS_FLOOR && p95FrameMs <= LONG_FRAME_THRESHOLD_MS && longFrameRatio <= 0.05;

  return {
    fps,
    frameCount: intervals.length,
    longFrameCount,
    longFrameRatio,
    meanFrameMs,
    p95FrameMs,
    status: browserThrottled ? "paused" : smooth ? "smooth" : "strained",
  };
}

export function useFrameBudgetMonitor(enabled: boolean, sampleWindowMs = 1000) {
  const [sample, setSample] = useState<FrameBudgetSample>(initialSample);

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof document === "undefined") {
      setSample(initialSample);
      return;
    }

    let frameId = 0;
    let timestamps: number[] = [];
    let windowStartedAt = 0;

    const sampleFrame = (timestamp: number) => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) {
        timestamps = [];
        windowStartedAt = timestamp;
        setSample(pausedSample);
        frameId = window.requestAnimationFrame(sampleFrame);
        return;
      }

      if (timestamps.length === 0) {
        setSample(initialSample);
      }

      if (!windowStartedAt) {
        windowStartedAt = timestamp;
      }
      timestamps.push(timestamp);

      if (timestamp - windowStartedAt >= sampleWindowMs) {
        setSample(summarizeFrameTimestamps(timestamps));
        timestamps = [timestamp];
        windowStartedAt = timestamp;
      }

      frameId = window.requestAnimationFrame(sampleFrame);
    };

    frameId = window.requestAnimationFrame(sampleFrame);
    return () => window.cancelAnimationFrame(frameId);
  }, [enabled, sampleWindowMs]);

  return sample;
}
