import type { PropsWithChildren } from "react";
import { LazyMotion, MotionConfig } from "motion/react";

const loadDomMax = () => import("motion/react").then((module) => module.domMax);

export function MotionProvider({ children }: PropsWithChildren) {
  return (
    <LazyMotion features={loadDomMax} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}
