import { useCallback, useState, type CSSProperties } from "react";
import type { Transition, Variants } from "motion/react";
import type { MotionIntent } from "@/surface-system/motion";

export type CssMotionDurationToken =
  | "--motion-control-feedback"
  | "--motion-content-update"
  | "--motion-local-expand"
  | "--motion-structural"
  | "--motion-stage-morph";

export type CssMotionEaseToken = "--ease-standard" | "--ease-emphasized";

export type CssVariableReader = (name: CssMotionDurationToken | CssMotionEaseToken) => string | null | undefined;

export const REDUCED_MOTION_CROSSFADE_MS = 120;
const EXIT_DURATION_SCALE = 0.75;

export const cssMotionDurationFallbackMs: Record<CssMotionDurationToken, number> = {
  "--motion-control-feedback": 110,
  "--motion-content-update": 170,
  "--motion-local-expand": 210,
  "--motion-structural": 260,
  "--motion-stage-morph": 320,
};

export const cssMotionEaseFallbacks: Record<CssMotionEaseToken, [number, number, number, number]> = {
  "--ease-standard": [0.2, 0, 0, 1],
  "--ease-emphasized": [0.32, 0.72, 0, 1],
};

const durationTokenByIntent: Record<MotionIntent, CssMotionDurationToken> = {
  "control-feedback": "--motion-control-feedback",
  "content-update": "--motion-content-update",
  "local-insert": "--motion-content-update",
  "local-expand": "--motion-local-expand",
  "rail-open": "--motion-structural",
  "rail-close": "--motion-structural",
  "module-relayout": "--motion-structural",
  "shared-object-move": "--motion-structural",
  "stage-morph": "--motion-stage-morph",
  "commit-enter": "--motion-structural",
  "commit-exit": "--motion-structural",
  "error-localize": "--motion-content-update",
  "resume-restore": "--motion-stage-morph",
};

const durationScaleByIntent: Partial<Record<MotionIntent, number>> = {
  "commit-exit": EXIT_DURATION_SCALE,
};

const emphasizedIntents = new Set<MotionIntent>([
  "local-expand",
  "rail-open",
  "rail-close",
  "module-relayout",
  "shared-object-move",
]);

function readRootCssVariable(name: CssMotionDurationToken | CssMotionEaseToken) {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") {
    return "";
  }

  return getComputedStyle(document.documentElement).getPropertyValue(name);
}

export function parseCssDurationMs(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  const numericValue = Number.parseFloat(trimmed);
  if (!Number.isFinite(numericValue)) {
    return null;
  }

  if (trimmed.endsWith("ms")) {
    return numericValue;
  }

  if (trimmed.endsWith("s")) {
    return numericValue * 1000;
  }

  return null;
}

export function parseCubicBezier(value: string | null | undefined): [number, number, number, number] | null {
  const match = value?.trim().match(/^cubic-bezier\(([^)]+)\)$/);
  if (!match) {
    return null;
  }

  const parts = match[1].split(",").map((part) => Number.parseFloat(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }

  return parts as [number, number, number, number];
}

export function resolveMotionDurationMs(intent: MotionIntent, readCssVariable: CssVariableReader = readRootCssVariable) {
  const token = durationTokenByIntent[intent];
  const baseDuration = parseCssDurationMs(readCssVariable(token)) ?? cssMotionDurationFallbackMs[token];
  return Math.round(baseDuration * (durationScaleByIntent[intent] ?? 1));
}

export function resolveMotionExitDurationMs(intent: MotionIntent, readCssVariable: CssVariableReader = readRootCssVariable) {
  const duration = resolveMotionDurationMs(intent, readCssVariable);
  if (intent === "content-update" || intent === "commit-exit") {
    return duration;
  }

  return Math.round(duration * EXIT_DURATION_SCALE);
}

export function resolveMotionEase(
  intent: MotionIntent,
  readCssVariable: CssVariableReader = readRootCssVariable,
): Transition["ease"] {
  const token: CssMotionEaseToken = emphasizedIntents.has(intent) ? "--ease-emphasized" : "--ease-standard";
  return parseCubicBezier(readCssVariable(token)) ?? cssMotionEaseFallbacks[token];
}

export function createMotionTransition(
  intent: MotionIntent,
  durationMs = resolveMotionDurationMs(intent),
  readCssVariable: CssVariableReader = readRootCssVariable,
): Transition {
  return {
    duration: durationMs / 1000,
    ease: resolveMotionEase(intent, readCssVariable),
  };
}

export function createReducedMotionCrossfadeVariants(): Variants {
  const transition: Transition = {
    duration: REDUCED_MOTION_CROSSFADE_MS / 1000,
    ease: cssMotionEaseFallbacks["--ease-standard"],
  };

  return {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition },
    exit: { opacity: 0, transition },
  };
}

export function getMotionPresetVariants(
  intent: MotionIntent,
  readCssVariable: CssVariableReader = readRootCssVariable,
): Variants {
  const enterTransition = createMotionTransition(intent, resolveMotionDurationMs(intent, readCssVariable), readCssVariable);
  const exitTransition = createMotionTransition(intent, resolveMotionExitDurationMs(intent, readCssVariable), readCssVariable);

  switch (intent) {
    case "stage-morph":
    case "resume-restore":
      return {
        initial: { opacity: 0, scale: 1.01 },
        animate: { opacity: 1, scale: 1, transition: enterTransition },
        exit: { opacity: 0, scale: 0.985, transition: exitTransition },
      };
    case "local-expand":
    case "rail-open":
    case "rail-close":
    case "module-relayout":
    case "shared-object-move":
      return {
        initial: { opacity: 0, scale: 0.985 },
        animate: { opacity: 1, scale: 1, transition: enterTransition },
        exit: { opacity: 0, scale: 0.985, transition: exitTransition },
      };
    case "commit-enter":
      return {
        initial: { opacity: 0, y: 4 },
        animate: { opacity: 1, y: 0, transition: enterTransition },
        exit: { opacity: 0, y: -4, transition: exitTransition },
      };
    case "commit-exit":
      return {
        initial: { opacity: 1, y: 0 },
        animate: { opacity: 0, y: -4, transition: enterTransition },
        exit: { opacity: 0, y: -4, transition: exitTransition },
      };
    default:
      return {
        initial: { opacity: 0 },
        animate: { opacity: 1, transition: enterTransition },
        exit: { opacity: 0, transition: exitTransition },
      };
  }
}

export const motionPresetVariants: Record<MotionIntent, Variants> = {
  "control-feedback": getMotionPresetVariants("control-feedback"),
  "content-update": getMotionPresetVariants("content-update"),
  "local-insert": getMotionPresetVariants("local-insert"),
  "local-expand": getMotionPresetVariants("local-expand"),
  "rail-open": getMotionPresetVariants("rail-open"),
  "rail-close": getMotionPresetVariants("rail-close"),
  "module-relayout": getMotionPresetVariants("module-relayout"),
  "shared-object-move": getMotionPresetVariants("shared-object-move"),
  "stage-morph": getMotionPresetVariants("stage-morph"),
  "commit-enter": getMotionPresetVariants("commit-enter"),
  "commit-exit": getMotionPresetVariants("commit-exit"),
  "error-localize": getMotionPresetVariants("error-localize"),
  "resume-restore": getMotionPresetVariants("resume-restore"),
};

export function useJustInTimeWillChange(properties: CSSProperties["willChange"] = "transform, opacity") {
  const [willChange, setWillChange] = useState<CSSProperties["willChange"]>("auto");

  const onAnimationStart = useCallback(() => {
    setWillChange(properties);
  }, [properties]);

  const onAnimationComplete = useCallback(() => {
    setWillChange("auto");
  }, []);

  return {
    willChange,
    onAnimationStart,
    onAnimationComplete,
  };
}
