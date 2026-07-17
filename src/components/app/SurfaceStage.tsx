import { Command } from "lucide-react";
import * as m from "motion/react-m";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import { SurfaceRenderer } from "@/surfaces/SurfaceRenderer";
import type { SurfaceConfig } from "@/types/surface";

interface SurfaceStageProps {
  surface: SurfaceConfig | null;
}

export function SurfaceStage({ surface }: SurfaceStageProps) {
  const contentUpdateVariants = getMotionPresetVariants("content-update");
  const contentWillChange = useJustInTimeWillChange("opacity");

  return (
    <main
      className="relative h-screen min-h-0 overflow-hidden"
      aria-label="Adaptive Surface content"
    >
      <Presence mode="wait">
        {surface ? (
          <m.div
            key="surface-populated"
            className="absolute inset-0 min-h-0 pb-44 pt-16 sm:pt-0"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: contentWillChange.willChange }}
            onAnimationStart={contentWillChange.onAnimationStart}
            onAnimationComplete={contentWillChange.onAnimationComplete}
          >
            <SurfaceRenderer config={surface} />
          </m.div>
        ) : (
          <m.div
            key="surface-empty"
            className="drag-region absolute inset-0 grid place-items-center px-6"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: contentWillChange.willChange }}
            onAnimationStart={contentWillChange.onAnimationStart}
            onAnimationComplete={contentWillChange.onAnimationComplete}
          >
            <div className="max-w-md text-center">
              <div className="surface-subpanel mx-auto mb-5 flex size-12 items-center justify-center text-primary shadow-[var(--shadow-surface)]">
                <Command className="size-5" />
              </div>
              <h1 className="text-lg font-medium">Speak or press Cmd Shift Space</h1>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                A surface will form only when there is something useful to show.
              </p>
            </div>
          </m.div>
        )}
      </Presence>
    </main>
  );
}
