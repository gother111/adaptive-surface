import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import {
  commitFinal,
  createFinalizerState,
  isDuplicateEcho,
  observePartial,
  shouldFinalize,
  type DictationFinalizerState,
} from "@/voice/dictation-finalizer";

const POLL_INTERVAL_MS = 90;

interface SpeechProviderStatus {
  provider: string;
  active: boolean;
  available: boolean;
  onDeviceSupported: boolean;
  onDeviceActive: boolean;
  speechAuthStatus: string;
  microphoneAuthStatus: string;
  localeIdentifier: string;
}

interface SpeechDictationEvent {
  type: "partial" | "final" | "error" | "ended";
  text?: string;
  message?: string;
}

/**
 * Native macOS dictation provider. Drives the SFSpeechRecognizer bridge via
 * Tauri commands and polls `speech_poll_events` while listening. Finals are
 * committed on the TypeScript side by the stability-window finalizer, after
 * which the recognition segment resets (see voice/dictation-finalizer.ts).
 */
export function useNativeDictation(enabled: boolean) {
  const listeningRequested = useSurfaceStore((state) => state.listeningRequested);
  const setListening = useSurfaceStore((state) => state.setListening);
  const setListeningRequested = useSurfaceStore((state) => state.setListeningRequested);
  const setVoiceRuntime = useSurfaceStore((state) => state.setVoiceRuntime);
  const receiveVoicePartial = useSurfaceStore((state) => state.receiveVoicePartial);
  const receiveVoiceFinal = useSurfaceStore((state) => state.receiveVoiceFinal);

  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef(false);
  const finalizerRef = useRef<DictationFinalizerState>(createFinalizerState(0));
  const sessionStartedAtRef = useRef<number | null>(null);
  const firstPartialReceivedRef = useRef(false);
  const startedRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    setVoiceRuntime({
      voiceSupported: true,
      voiceProvider: "native-macos",
      voiceError: null,
    });
  }, [enabled, setVoiceRuntime]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let disposed = false;

    function clearPollTimer() {
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    }

    async function stopSession(commitPending: boolean) {
      clearPollTimer();

      if (commitPending && finalizerRef.current.pendingText) {
        const { finalText, state } = commitFinal(finalizerRef.current, Date.now());
        finalizerRef.current = state;
        receiveVoiceFinal(finalText);
      }

      if (startedRef.current) {
        startedRef.current = false;
        try {
          await invoke("speech_stop_dictation");
        } catch {
          // Stop failures leave nothing actionable for the user; state below
          // is reset regardless.
        }
      }
      setListening(false);
    }

    async function drainEvents() {
      if (disposed || pollInFlightRef.current) {
        return;
      }
      pollInFlightRef.current = true;

      try {
        const events = await invoke<SpeechDictationEvent[]>("speech_poll_events");
        if (disposed) {
          return;
        }

        const now = Date.now();
        for (const event of events) {
          if (event.type === "partial" || event.type === "final") {
            const text = (event.text ?? "").trim();
            if (!text || isDuplicateEcho(finalizerRef.current, text, now)) {
              continue;
            }

            finalizerRef.current = observePartial(finalizerRef.current, text, now);

            const latency = firstPartialReceivedRef.current
              ? null
              : Math.round(performance.now() - (sessionStartedAtRef.current ?? performance.now()));
            firstPartialReceivedRef.current = true;
            receiveVoicePartial(text, latency);
          } else if (event.type === "error") {
            setVoiceRuntime({ voiceError: event.message ?? "Dictation stopped unexpectedly." });
            setListening(false);
            setListeningRequested(false);
            return;
          } else if (event.type === "ended") {
            setListening(false);
          }
        }

        if (shouldFinalize(finalizerRef.current, Date.now())) {
          const { finalText, state } = commitFinal(finalizerRef.current, Date.now());
          finalizerRef.current = state;
          receiveVoiceFinal(finalText);
          try {
            await invoke("speech_reset_segment");
          } catch {
            // A failed reset means the old segment keeps running; the echo
            // guard suppresses repeats of the committed text.
          }
        }
      } catch (error) {
        if (!disposed) {
          setVoiceRuntime({
            voiceError: error instanceof Error ? error.message : "Dictation polling failed.",
          });
          setListening(false);
          setListeningRequested(false);
        }
      } finally {
        pollInFlightRef.current = false;
        if (!disposed && useSurfaceStore.getState().listeningRequested) {
          pollTimerRef.current = window.setTimeout(() => {
            void drainEvents();
          }, POLL_INTERVAL_MS);
        }
      }
    }

    async function startSession() {
      finalizerRef.current = createFinalizerState(Date.now());
      sessionStartedAtRef.current = performance.now();
      firstPartialReceivedRef.current = false;
      setVoiceRuntime({ voiceError: null });

      try {
        const status = await invoke<SpeechProviderStatus>("speech_start_dictation", {
          request: { localeIdentifier: "en-US", preferOnDevice: true },
        });
        if (disposed) {
          return;
        }

        startedRef.current = true;
        setListening(true);
        setVoiceRuntime({
          voiceSupported: true,
          voiceProvider: "native-macos",
          voiceError: status.available
            ? null
            : "The speech recognizer reported it is not available yet; trying anyway.",
        });
        void drainEvents();
      } catch (error) {
        if (disposed) {
          return;
        }
        setVoiceRuntime({
          voiceProvider: "native-macos",
          voiceError:
            error instanceof Error
              ? error.message
              : typeof error === "string"
                ? error
                : "Native dictation failed to start.",
        });
        setListening(false);
        setListeningRequested(false);
      }
    }

    if (listeningRequested) {
      void startSession();
    } else {
      void stopSession(true);
    }

    return () => {
      disposed = true;
      clearPollTimer();
      if (startedRef.current) {
        startedRef.current = false;
        void invoke("speech_stop_dictation").catch(() => undefined);
      }
    };
  }, [
    enabled,
    listeningRequested,
    receiveVoiceFinal,
    receiveVoicePartial,
    setListening,
    setListeningRequested,
    setVoiceRuntime,
  ]);
}
