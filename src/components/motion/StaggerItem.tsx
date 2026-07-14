import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import type { HTMLMotionProps } from "motion/react";
import {
  createMotionTransition,
  createReducedMotionCrossfadeVariants,
  getMotionPresetVariants,
  resolveMotionDurationMs,
} from "@/components/motion/presets";

const STAGGER_INTERVAL_MS = 30;
const STAGGER_TOTAL_CAP_MS = 400;

interface StaggerItemProps extends HTMLMotionProps<"div"> {
  staggerIndex?: number;
}

export function getStaggerDelayMs(
  index: number,
  intervalMs = STAGGER_INTERVAL_MS,
  totalCapMs = STAGGER_TOTAL_CAP_MS,
) {
  return Math.min(Math.max(index, 0) * intervalMs, totalCapMs);
}

export function StaggerItem({ staggerIndex = 0, transition, variants, ...props }: StaggerItemProps) {
  const reducedMotion = useReducedMotion() === true;
  const delay = reducedMotion ? 0 : getStaggerDelayMs(staggerIndex) / 1000;
  const itemVariants = reducedMotion ? createReducedMotionCrossfadeVariants() : variants ?? getMotionPresetVariants("local-insert");
  const itemTransition =
    transition ??
    createMotionTransition("local-insert", resolveMotionDurationMs("content-update"));

  return (
    <m.div
      initial="initial"
      animate="animate"
      exit="exit"
      variants={itemVariants}
      transition={{ ...itemTransition, delay }}
      {...props}
    />
  );
}
