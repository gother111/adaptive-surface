import { useEffect } from "react";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { useRealtimeDictation } from "@/voice/useRealtimeDictation";

export function VoiceController() {
  useRealtimeDictation();

  // Probe the local model server once at startup so routing and drafting know
  // whether local intelligence is available before the first utterance.
  useEffect(() => {
    void useSurfaceStore.getState().refreshLocalModelStatus();
  }, []);

  return null;
}
