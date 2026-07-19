import { Loader2, Mic, MicOff, Sparkles } from "lucide-react";
import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import { useMemo } from "react";
import { Presence } from "@/components/motion/Presence";
import { createMotionTransition, getMotionPresetVariants } from "@/components/motion/presets";
import { Button } from "@/components/ui/button";
import type { IntentDetection } from "@/intent/types";
import { notifyInfo } from "@/lib/product-feedback";
import { cn } from "@/lib/utils";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

interface FloatingMicPresentationInput {
  activeIntent: IntentDetection | null;
  error: string | null;
  firstPartialLatencyMs: number | null;
  listening: boolean;
  listeningRequested: boolean;
  partialTranscript: string;
}

export interface FloatingMicPresentation {
  announcement: string | null;
  bubbleVisible: boolean;
  buttonLabel: string;
  contentKey: string;
  error: string | null;
  intentLabel: string | null;
  partialTranscript: string | null;
  showWaveform: boolean;
}

const contentCrossfadeTransition = { duration: 0.17, ease: [0.2, 0, 0, 1] } as const;

export function FloatingMicButton() {
  const supported = useSurfaceStore((state) => state.voiceSupported);
  const listening = useSurfaceStore((state) => state.listening);
  const listeningRequested = useSurfaceStore((state) => state.listeningRequested);
  const partialTranscript = useSurfaceStore((state) => state.partialTranscript);
  const activeIntent = useSurfaceStore((state) => state.activeIntent);
  const firstPartialLatencyMs = useSurfaceStore((state) => state.firstPartialLatencyMs);
  const error = useSurfaceStore((state) => state.voiceError);
  const toggle = useSurfaceStore((state) => state.toggleListeningRequested);
  const reducedMotion = useReducedMotion() === true;
  const bubbleLayoutTransition = useMemo(() => createMotionTransition("local-expand"), []);
  const localExpandVariants = useMemo(() => getMotionPresetVariants("local-expand"), []);
  const presentation = getFloatingMicPresentation({
    activeIntent,
    error,
    firstPartialLatencyMs,
    listening,
    listeningRequested,
    partialTranscript,
  });

  return (
    <div className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 flex-col items-center gap-3">
      <m.div
        layout={!reducedMotion}
        aria-live="off"
        className={cn(
          "surface-panel-elevated w-[min(720px,calc(100vw-32px))] overflow-hidden text-center text-sm",
          presentation.bubbleVisible ? "px-4 py-3" : "h-0 px-0 py-0 pointer-events-none",
        )}
        initial={false}
        animate={{ opacity: presentation.bubbleVisible ? 1 : 0 }}
        transition={
          reducedMotion
            ? { duration: 0.12, ease: [0.2, 0, 0, 1] }
            : { opacity: contentCrossfadeTransition, layout: bubbleLayoutTransition }
        }
      >
        <Presence mode="wait">
          {presentation.bubbleVisible ? (
            <m.div
              key={presentation.contentKey}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={contentCrossfadeTransition}
            >
              {presentation.intentLabel ? (
                <div className="mb-2 flex items-center justify-center gap-2 text-xs text-primary">
                  <Sparkles className="size-3.5" />
                  <span>{presentation.intentLabel}</span>
                </div>
              ) : null}
              {presentation.partialTranscript ? <p className="text-foreground">{presentation.partialTranscript}</p> : null}
              {presentation.error ? <p className="text-destructive">{presentation.error}</p> : null}
            </m.div>
          ) : null}
        </Presence>
      </m.div>

      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {presentation.announcement}
      </span>

      {/* Idle dictation now starts from the mic inside the command bar
          (M3 WP-D2 iteration): the floating button appears only while a
          session is requested/active, acting as status + stop control. */}
      <Presence initial={false}>
        {listeningRequested || listening ? (
          <m.div
            key="active-microphone-control"
            layoutId="voice:microphone-control"
            variants={localExpandVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <Button
              size="lg"
              className={cn(
                "motion-control h-16 rounded-full border border-border-subtle px-7 text-primary-foreground shadow-[var(--shadow-surface)]",
                "bg-primary ring-4 ring-primary/10",
              )}
              onClick={() => {
                if (!supported) {
                  notifyInfo("Dictation is available in the native Mac app.");
                }
                toggle();
              }}
            >
              {listeningRequested && !listening
                ? <Loader2 className="size-5 animate-spin motion-reduce:animate-none" />
                : listeningRequested
                  ? <MicOff className="size-5" />
                  : <Mic className="size-5" />}
              {presentation.buttonLabel}
              {presentation.showWaveform ? <ListeningWaveform /> : null}
            </Button>
          </m.div>
        ) : null}
      </Presence>
    </div>
  );
}

export function getFloatingMicPresentation(input: FloatingMicPresentationInput): FloatingMicPresentation {
  const hasPartialTranscript = input.partialTranscript.trim().length > 0;
  const hasError = Boolean(input.error);
  const hasIntent = Boolean(input.activeIntent);
  const intentLabel = input.activeIntent?.title ?? null;

  return {
    announcement: hasError
      ? "Dictation needs attention."
      : input.listening
        ? "Listening."
        : input.listeningRequested
          ? "Starting microphone."
        : null,
    bubbleVisible: hasPartialTranscript || hasError || hasIntent,
    buttonLabel: input.listening
      ? "Listening"
      : input.listeningRequested
        ? "Starting microphone…"
        : "Speak surface",
    contentKey: [
      hasIntent ? "intent" : "no-intent",
      hasPartialTranscript ? "transcript" : "no-transcript",
      hasError ? "error" : "no-error",
    ].join(":"),
    error: input.error,
    intentLabel,
    partialTranscript: hasPartialTranscript ? input.partialTranscript : null,
    showWaveform: input.listening,
  };
}

function ListeningWaveform() {
  return (
    <span className="mic-listening-waveform" aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}
