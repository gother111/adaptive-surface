import { describe, expect, it } from "vitest";
import type { IntentDetection } from "@/intent/types";
import {
  deriveWorkspaceInteractionState,
  getWorkspaceRailState,
  shouldAnimateWorkspaceRelocation,
} from "@/components/workspace/WorkspaceGrid";
import { getFloatingMicPresentation } from "@/components/voice/FloatingMicButton";

const baseWorkspaceInteraction = {
  commandOpen: false,
  dragging: false,
  listening: false,
  listeningRequested: false,
  partialTranscript: "",
};

function testIntent(overrides: Partial<IntentDetection> = {}): IntentDetection {
  return {
    intent: "quick_note",
    confidence: 0.84,
    surfaceKind: "note",
    title: "Quick note",
    topic: "launch",
    slots: {
      entities: [],
      actionWords: [],
    },
    rationale: "test",
    ...overrides,
  };
}

describe("fluid motion workspace gates", () => {
  it("maps rail booleans to stable data attributes", () => {
    expect(getWorkspaceRailState({ contextOpen: true, inspectorOpen: false })).toEqual({
      context: "open",
      inspector: "closed",
    });
    expect(getWorkspaceRailState({ contextOpen: false, inspectorOpen: true })).toEqual({
      context: "closed",
      inspector: "open",
    });
  });

  it("allows relocation FLIP only outside protected interaction windows", () => {
    expect(deriveWorkspaceInteractionState(baseWorkspaceInteraction)).toBe("idle");
    expect(shouldAnimateWorkspaceRelocation(baseWorkspaceInteraction)).toBe(true);

    expect(deriveWorkspaceInteractionState({ ...baseWorkspaceInteraction, commandOpen: true })).toBe("typing");
    expect(shouldAnimateWorkspaceRelocation({ ...baseWorkspaceInteraction, commandOpen: true })).toBe(false);

    expect(deriveWorkspaceInteractionState({ ...baseWorkspaceInteraction, listening: true })).toBe("dictating");
    expect(shouldAnimateWorkspaceRelocation({ ...baseWorkspaceInteraction, listening: true })).toBe(false);

    expect(deriveWorkspaceInteractionState({ ...baseWorkspaceInteraction, dragging: true })).toBe("dragging");
    expect(shouldAnimateWorkspaceRelocation({ ...baseWorkspaceInteraction, dragging: true })).toBe(false);
  });
});

describe("floating mic presentation mapping", () => {
  it("keeps idle button semantics while hiding the bubble", () => {
    expect(
      getFloatingMicPresentation({
        activeIntent: null,
        error: null,
        firstPartialLatencyMs: null,
        listening: false,
        listeningRequested: false,
        partialTranscript: "",
      }),
    ).toMatchObject({
      bubbleVisible: false,
      buttonLabel: "Speak surface",
      contentKey: "no-intent:no-transcript:no-error",
      showWaveform: false,
    });
  });

  it("derives visible transcript and waveform state without keying per word", () => {
    const first = getFloatingMicPresentation({
      activeIntent: testIntent(),
      error: null,
      firstPartialLatencyMs: 118,
      listening: true,
      listeningRequested: true,
      partialTranscript: "draft a note",
    });
    const second = getFloatingMicPresentation({
      activeIntent: testIntent(),
      error: null,
      firstPartialLatencyMs: 118,
      listening: true,
      listeningRequested: true,
      partialTranscript: "draft a note about Friday",
    });

    expect(first).toMatchObject({
      bubbleVisible: true,
      buttonLabel: "Listening live",
      contentKey: "intent:transcript:no-error",
      intentLabel: "Quick note · 84% · first words 118ms",
      partialTranscript: "draft a note",
      showWaveform: true,
    });
    expect(second.contentKey).toBe(first.contentKey);
    expect(second.partialTranscript).toBe("draft a note about Friday");
  });

  it("includes error content without changing voice-state semantics", () => {
    expect(
      getFloatingMicPresentation({
        activeIntent: null,
        error: "Microphone unavailable",
        firstPartialLatencyMs: null,
        listening: false,
        listeningRequested: true,
        partialTranscript: "",
      }),
    ).toMatchObject({
      bubbleVisible: true,
      buttonLabel: "Listening live",
      contentKey: "no-intent:no-transcript:error",
      error: "Microphone unavailable",
      showWaveform: false,
    });
  });
});
