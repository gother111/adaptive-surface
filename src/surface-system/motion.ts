export type MotionIntent =
  | "control-feedback"
  | "content-update"
  | "local-insert"
  | "local-expand"
  | "rail-open"
  | "rail-close"
  | "module-relayout"
  | "shared-object-move"
  | "stage-morph"
  | "commit-enter"
  | "commit-exit"
  | "error-localize"
  | "resume-restore";

export interface MotionPlan {
  intent: MotionIntent;
  durationMs: number;
  easing: string;
  properties: Array<"opacity" | "transform" | "background-color" | "border-color" | "box-shadow" | "height" | "width">;
  reduced: boolean;
}

// CSS custom properties in src/styles.css are canonical; this is the TS mirror for non-DOM planning code.
export const motionDurations: Record<MotionIntent, number> = {
  "control-feedback": 110,
  "content-update": 170,
  "local-insert": 170,
  "local-expand": 210,
  "rail-open": 260,
  "rail-close": 260,
  "module-relayout": 260,
  "shared-object-move": 260,
  "stage-morph": 320,
  "commit-enter": 260,
  "commit-exit": 195,
  "error-localize": 170,
  "resume-restore": 320,
};

export const standardEasing = "cubic-bezier(0.2, 0, 0, 1)";
export const emphasizedEasing = "cubic-bezier(0.32, 0.72, 0, 1)";

const structuralIntents: MotionIntent[] = [
  "rail-open",
  "rail-close",
  "module-relayout",
  "shared-object-move",
  "stage-morph",
  "commit-enter",
  "commit-exit",
  "resume-restore",
];

export function isStructuralMotion(intent: MotionIntent) {
  return structuralIntents.includes(intent);
}

export function createMotionPlan(
  intent: MotionIntent,
  options: { reducedMotion?: boolean; distancePx?: number } = {},
): MotionPlan {
  if (options.reducedMotion) {
    return {
      intent,
      durationMs: Math.min(120, motionDurations[intent]),
      easing: standardEasing,
      properties: ["opacity"],
      reduced: true,
    };
  }

  return {
    intent,
    durationMs: motionDurations[intent],
    easing: isStructuralMotion(intent) && intent !== "stage-morph" ? emphasizedEasing : standardEasing,
    properties: isStructuralMotion(intent) ? ["opacity", "transform"] : ["opacity"],
    reduced: false,
  };
}
