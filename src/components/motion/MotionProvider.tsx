import type { PropsWithChildren } from "react";
import { LazyMotion, MotionConfig } from "motion/react";

const loadDomMax = () => import("@/components/motion/dom-max-features").then((module) => module.default);

export function MotionProvider({ children }: PropsWithChildren) {
  return (
    <LazyMotion features={loadDomMax} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}
