// Pure finalization logic for continuous dictation.
//
// SFSpeechRecognizer delivers partial transcripts continuously but only emits
// a true "final" when a recognition segment ends. To behave like Web Speech's
// interim/final flow, the TypeScript side commits a partial as final once it
// has been stable (unchanged) for a window, then asks the bridge to reset the
// recognition segment. Pure functions so vitest can cover the edge cases.

export const DEFAULT_STABILITY_WINDOW_MS = 1400;

export interface DictationFinalizerState {
  /** The most recent partial transcript observed. */
  pendingText: string;
  /** When the pending text last changed. */
  lastChangeAt: number;
  /** The last text committed as final (used to suppress duplicate echoes). */
  lastCommittedText: string;
  /** When the last final was committed. */
  lastCommittedAt: number;
}

export function createFinalizerState(now: number): DictationFinalizerState {
  return {
    pendingText: "",
    lastChangeAt: now,
    lastCommittedText: "",
    lastCommittedAt: 0,
  };
}

/** Records a new partial. Only a *changed* text restarts the stability clock. */
export function observePartial(
  state: DictationFinalizerState,
  text: string,
  now: number,
): DictationFinalizerState {
  const trimmed = text.trim();

  if (trimmed === state.pendingText) {
    return state;
  }

  return {
    ...state,
    pendingText: trimmed,
    lastChangeAt: now,
  };
}

/**
 * True when the pending partial should be committed as a final utterance:
 * non-empty, not a duplicate echo of the previous final, and stable for the
 * whole window.
 */
export function shouldFinalize(
  state: DictationFinalizerState,
  now: number,
  stabilityWindowMs: number = DEFAULT_STABILITY_WINDOW_MS,
): boolean {
  if (!state.pendingText) {
    return false;
  }
  if (isDuplicateEcho(state, state.pendingText, now)) {
    return false;
  }
  return now - state.lastChangeAt >= stabilityWindowMs;
}

/** Commits the pending partial; returns the final text and the reset state. */
export function commitFinal(
  state: DictationFinalizerState,
  now: number,
): { finalText: string; state: DictationFinalizerState } {
  return {
    finalText: state.pendingText,
    state: {
      pendingText: "",
      lastChangeAt: now,
      lastCommittedText: state.pendingText,
      lastCommittedAt: now,
    },
  };
}

/**
 * After a segment reset, the bridge can briefly re-emit the text that was just
 * committed (or the system can deliver its own final for the old segment).
 * Those echoes must not become duplicate commands.
 */
export function isDuplicateEcho(
  state: DictationFinalizerState,
  text: string,
  now: number,
  echoWindowMs = 2500,
): boolean {
  return (
    state.lastCommittedText.length > 0 &&
    text.trim() === state.lastCommittedText &&
    now - state.lastCommittedAt < echoWindowMs
  );
}
