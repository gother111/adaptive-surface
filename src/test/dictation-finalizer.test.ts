import { describe, expect, it } from "vitest";
import {
  commitFinal,
  createFinalizerState,
  DEFAULT_STABILITY_WINDOW_MS,
  isDuplicateEcho,
  observePartial,
  shouldFinalize,
} from "@/voice/dictation-finalizer";

describe("dictation finalizer", () => {
  it("does not finalize while the partial keeps changing", () => {
    let state = createFinalizerState(0);
    state = observePartial(state, "draft an", 100);
    state = observePartial(state, "draft an email", 900);

    expect(shouldFinalize(state, 900 + DEFAULT_STABILITY_WINDOW_MS - 1)).toBe(false);
  });

  it("finalizes once the partial has been stable for the window", () => {
    let state = createFinalizerState(0);
    state = observePartial(state, "draft an email to sam", 500);

    expect(shouldFinalize(state, 500 + DEFAULT_STABILITY_WINDOW_MS)).toBe(true);

    const { finalText, state: reset } = commitFinal(state, 2000);
    expect(finalText).toBe("draft an email to sam");
    expect(reset.pendingText).toBe("");
    expect(reset.lastCommittedText).toBe("draft an email to sam");
  });

  it("re-observing the identical partial does not restart the stability clock", () => {
    let state = createFinalizerState(0);
    state = observePartial(state, "show my calendar", 200);
    const before = state.lastChangeAt;
    state = observePartial(state, "show my calendar", 1000);

    expect(state.lastChangeAt).toBe(before);
  });

  it("never finalizes an empty partial", () => {
    const state = createFinalizerState(0);
    expect(shouldFinalize(state, 10_000)).toBe(false);
  });

  it("suppresses duplicate echoes of the last committed final", () => {
    let state = createFinalizerState(0);
    state = observePartial(state, "add a reminder to call jacob", 100);
    const { state: afterCommit } = commitFinal(state, 2000);

    expect(isDuplicateEcho(afterCommit, "add a reminder to call jacob", 3000)).toBe(true);
    expect(isDuplicateEcho(afterCommit, "add a reminder to call jacob", 6000)).toBe(false);
    expect(isDuplicateEcho(afterCommit, "something new", 3000)).toBe(false);

    // A duplicate echo re-observed as a partial must not finalize again.
    const echoed = observePartial(afterCommit, "add a reminder to call jacob", 2100);
    expect(shouldFinalize(echoed, 2100 + DEFAULT_STABILITY_WINDOW_MS)).toBe(false);
  });
});
