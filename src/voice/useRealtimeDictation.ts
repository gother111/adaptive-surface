import { useEffect, useMemo, useRef } from "react";
import { isTauriRuntime } from "@/lib/tauri";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { useNativeDictation } from "@/voice/useNativeDictation";
import type { SpeechRecognition, SpeechRecognitionEvent } from "@/voice/speech-types";

/**
 * Provider selection:
 * - Tauri desktop runtime → native SFSpeechRecognizer bridge (local, in-process
 *   permission prompts, on-device recognition when supported).
 * - Browser (`npm run dev`) → Web Speech API, which WKWebView does not expose
 *   but development browsers do.
 * Both providers feed the same store actions, so routing and surfaces are
 * provider-agnostic.
 */
export function useRealtimeDictation() {
  const nativeRuntime = isTauriRuntime();
  useNativeDictation(nativeRuntime);
  useWebSpeechDictation(!nativeRuntime);
}

function useWebSpeechDictation(enabled: boolean) {
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const sessionStartedAtRef = useRef<number | null>(null);
  const firstPartialReceivedRef = useRef(false);

  const listeningRequested = useSurfaceStore((state) => state.listeningRequested);
  const setListening = useSurfaceStore((state) => state.setListening);
  const setListeningRequested = useSurfaceStore((state) => state.setListeningRequested);
  const setVoiceRuntime = useSurfaceStore((state) => state.setVoiceRuntime);
  const receiveVoicePartial = useSurfaceStore((state) => state.receiveVoicePartial);
  const receiveVoiceFinal = useSurfaceStore((state) => state.receiveVoiceFinal);

  const SpeechRecognitionApi = useMemo(
    () => (enabled ? (window.SpeechRecognition ?? window.webkitSpeechRecognition) : undefined),
    [enabled],
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }

    setVoiceRuntime({
      voiceSupported: Boolean(SpeechRecognitionApi),
      voiceProvider: SpeechRecognitionApi ? "web-speech" : "unavailable",
      voiceError: SpeechRecognitionApi
        ? null
        : "No Web Speech provider is exposed in this browser. Run the native app for local dictation.",
    });
  }, [enabled, SpeechRecognitionApi, setVoiceRuntime]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    if (!listeningRequested) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    if (!SpeechRecognitionApi) {
      setListening(false);
      setListeningRequested(false);
      setVoiceRuntime({
        voiceProvider: "unavailable",
        voiceError:
          "Dictation is unavailable in this browser. Use the native macOS app (npm run tauri:dev) for local dictation.",
      });
      return;
    }

    const recognition = new SpeechRecognitionApi();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    recognition.onresult = (event) => handleSpeechResult(event);
    recognition.onerror = (event) => {
      setVoiceRuntime({ voiceError: `Voice recognition stopped: ${event.error}` });
      setListening(false);
      setListeningRequested(false);
    };
    recognition.onend = () => {
      setListening(false);
      if (useSurfaceStore.getState().listeningRequested) {
        // Web Speech can stop after silence. Restarting keeps continuous dictation alive.
        window.setTimeout(() => {
          if (useSurfaceStore.getState().listeningRequested) {
            try {
              recognition.start();
              setListening(true);
            } catch {
              setListeningRequested(false);
            }
          }
        }, 120);
      }
    };

    recognitionRef.current = recognition;
    sessionStartedAtRef.current = performance.now();
    firstPartialReceivedRef.current = false;
    setVoiceRuntime({ voiceError: null });

    try {
      recognition.start();
      setListening(true);
    } catch (error) {
      setVoiceRuntime({ voiceError: error instanceof Error ? error.message : "Failed to start dictation." });
      setListening(false);
      setListeningRequested(false);
    }

    function handleSpeechResult(event: SpeechRecognitionEvent) {
      let partial = "";

      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const text = result[0]?.transcript.trim();

        if (!text) {
          continue;
        }

        if (result.isFinal) {
          receiveVoiceFinal(text);
        } else {
          partial = `${partial} ${text}`.trim();
        }
      }

      if (partial) {
        const latency = firstPartialReceivedRef.current
          ? null
          : Math.round(performance.now() - (sessionStartedAtRef.current ?? performance.now()));

        firstPartialReceivedRef.current = true;
        receiveVoicePartial(partial, latency);
      }
    }

    return () => {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.abort();
      recognitionRef.current = null;
      setListening(false);
    };
  }, [
    enabled,
    SpeechRecognitionApi,
    listeningRequested,
    receiveVoiceFinal,
    receiveVoicePartial,
    setListening,
    setListeningRequested,
    setVoiceRuntime,
  ]);
}
