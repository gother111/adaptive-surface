import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { AnimatePresence, useReducedMotion } from "motion/react";
import { REDUCED_MOTION_CROSSFADE_MS } from "@/components/motion/presets";

export type PresenceMode = "sync" | "wait" | "popLayout";

interface PresenceProps {
  children: ReactNode;
  initial?: boolean;
  mode?: PresenceMode;
  popLayout?: boolean;
}

interface MotionChildProps {
  animate?: unknown;
  exit?: unknown;
  initial?: unknown;
  transition?: unknown;
}

export function resolvePresenceMode(mode: PresenceMode = "sync", popLayout = false): PresenceMode {
  return popLayout ? "popLayout" : mode;
}

export function createReducedMotionPresenceProps(reducedMotion: boolean): MotionChildProps {
  if (!reducedMotion) {
    return {};
  }

  return {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: { duration: REDUCED_MOTION_CROSSFADE_MS / 1000 },
  };
}

function applyReducedMotionFallback(children: ReactNode, reducedMotion: boolean) {
  if (!reducedMotion) {
    return children;
  }

  const fallbackProps = createReducedMotionPresenceProps(true);
  return Children.map(children, (child) => {
    if (!isValidElement(child)) {
      return child;
    }

    return cloneElement(child as ReactElement<MotionChildProps>, fallbackProps);
  });
}

export function Presence({ children, initial, mode = "sync", popLayout = false }: PresenceProps) {
  const reducedMotion = useReducedMotion() === true;

  return (
    <AnimatePresence initial={initial} mode={resolvePresenceMode(mode, popLayout)}>
      {applyReducedMotionFallback(children, reducedMotion)}
    </AnimatePresence>
  );
}
