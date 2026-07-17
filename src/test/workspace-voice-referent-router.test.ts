import { describe, expect, it } from "vitest";
import {
  WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION,
  readWorkspaceVoiceReferentClarificationV1,
  resolveWorkspaceVoiceReferent,
  type WorkspaceVoiceReferentContext,
} from "@/workspace/voice-referent-router";

const sixCandidates = [
  { id: "mail-option:1", label: "Review now" },
  { id: "mail-option:2", label: "Waiting for reply" },
  { id: "mail-option:3", label: "Due this week" },
  { id: "mail-option:4", label: "Low urgency" },
  { id: "mail-option:5", label: "Needs evidence" },
  { id: "mail-option:6", label: "Archive candidate" },
] as const;

function context(
  overrides: Partial<WorkspaceVoiceReferentContext> = {},
): WorkspaceVoiceReferentContext {
  return {
    objectiveId: "objective:mail-comparison",
    surfaceId: "surface:mail-comparison",
    candidates: sixCandidates,
    ...overrides,
  };
}

describe("workspace voice referent router", () => {
  it.each([
    ["select the first option", "mail-option:1"],
    ["choose second", "mail-option:2"],
    ["pick the third one", "mail-option:3"],
    ["select fourth", "mail-option:4"],
    ["select the fifth option", "mail-option:5"],
    ["choose sixth", "mail-option:6"],
    ["pick the last one", "mail-option:6"],
  ])("resolves the closed ordinal command %s", (utterance, alternativeId) => {
    expect(resolveWorkspaceVoiceReferent(utterance, context())).toMatchObject({
      kind: "select_comparison_alternative",
      objectiveId: "objective:mail-comparison",
      surfaceId: "surface:mail-comparison",
      alternativeId,
      resolvedBy: "ordinal",
    });
  });

  it("matches exact unique labels after case and whitespace normalization", () => {
    expect(resolveWorkspaceVoiceReferent(
      "select   WAITING   for REPLY",
      context(),
    )).toEqual({
      kind: "select_comparison_alternative",
      objectiveId: "objective:mail-comparison",
      surfaceId: "surface:mail-comparison",
      alternativeId: "mail-option:2",
      alternativeLabel: "Waiting for reply",
      resolvedBy: "exact_label",
    });
  });

  it("asks exactly one bounded question for an ambiguous explicit selection", () => {
    const result = resolveWorkspaceVoiceReferent("select that option", context());

    expect(result).toEqual({
      kind: "clarify_comparison_alternative",
      prompt: "Which numbered option should I select?",
      clarification: {
        version: WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION,
        kind: "comparison_alternative",
        objectiveId: "objective:mail-comparison",
        surfaceId: "surface:mail-comparison",
        candidateIds: sixCandidates.map((candidate) => candidate.id),
      },
    });
    if (result.kind === "clarify_comparison_alternative") {
      expect(result.prompt.match(/\?/g)).toHaveLength(1);
    }
  });

  it("accepts a bare constrained answer only for the exact current clarification", () => {
    const clarification = resolveWorkspaceVoiceReferent("select that option", context());
    if (clarification.kind !== "clarify_comparison_alternative") {
      throw new Error("Expected a typed clarification envelope.");
    }

    expect(resolveWorkspaceVoiceReferent("the second one", context({
      clarification: clarification.clarification,
    }))).toMatchObject({
      kind: "select_comparison_alternative",
      alternativeId: "mail-option:2",
      resolvedBy: "ordinal",
    });
    expect(resolveWorkspaceVoiceReferent("the second one", context())).toEqual({
      kind: "not_applicable",
      reason: "clarification_required",
    });
  });

  it("does not turn unrelated workspace commands into a comparison clarification", () => {
    expect(resolveWorkspaceVoiceReferent("show my calendar", context())).toEqual({
      kind: "not_applicable",
      reason: "unsupported_utterance",
    });
  });

  it("accepts closed correction wording without inventing another referent", () => {
    expect(resolveWorkspaceVoiceReferent("Actually, the first one.", context())).toMatchObject({
      kind: "select_comparison_alternative",
      alternativeId: "mail-option:1",
      resolvedBy: "ordinal",
    });
  });

  it.each([
    "approve it",
    "send it",
    "do that",
    "continue",
    "cancel that",
  ])("rejects execution language: %s", (utterance) => {
    expect(resolveWorkspaceVoiceReferent(utterance, context())).toEqual({
      kind: "not_applicable",
      reason: "execution_language",
    });
  });

  it("fails closed on out-of-range ordinals", () => {
    expect(resolveWorkspaceVoiceReferent("select the third option", context({
      candidates: sixCandidates.slice(0, 2),
    }))).toEqual({
      kind: "not_applicable",
      reason: "out_of_range",
    });
  });

  it("fails closed on fuzzy or partial labels", () => {
    expect(resolveWorkspaceVoiceReferent("select waiting", context())).toEqual({
      kind: "not_applicable",
      reason: "label_not_found",
    });
    expect(resolveWorkspaceVoiceReferent("select review right now", context())).toEqual({
      kind: "not_applicable",
      reason: "label_not_found",
    });
  });

  it("clarifies duplicate exact labels instead of choosing by producer order", () => {
    expect(resolveWorkspaceVoiceReferent("select Review now", context({
      candidates: [
        { id: "mail-option:a", label: "Review now" },
        { id: "mail-option:b", label: "  review   NOW  " },
      ],
    }))).toMatchObject({
      kind: "clarify_comparison_alternative",
      prompt: "Which numbered option should I select?",
    });
  });

  it.each([
    [{ candidates: sixCandidates.slice(0, 1) }, "invalid_context"],
    [{ candidates: [...sixCandidates, { id: "mail-option:7", label: "Seventh" }] }, "invalid_context"],
    [{ candidates: [{ id: "duplicate", label: "One" }, { id: "duplicate", label: "Two" }] }, "invalid_context"],
    [{ candidates: [{ id: "one", label: "" }, { id: "two", label: "Two" }] }, "invalid_context"],
  ] satisfies Array<[Partial<WorkspaceVoiceReferentContext>, "invalid_context"]>)(
    "rejects malformed candidate context %#",
    (overrides, reason) => {
      expect(resolveWorkspaceVoiceReferent("select first", context(overrides))).toEqual({
        kind: "not_applicable",
        reason,
      });
    },
  );

  it("strictly validates the clarification version, shape, and binding", () => {
    const candidateIds = sixCandidates.map((candidate) => candidate.id);
    const envelope = {
      version: WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION,
      kind: "comparison_alternative",
      objectiveId: "objective:mail-comparison",
      surfaceId: "surface:mail-comparison",
      candidateIds,
    };
    const expected = {
      objectiveId: "objective:mail-comparison",
      surfaceId: "surface:mail-comparison",
      candidateIds,
    };

    expect(readWorkspaceVoiceReferentClarificationV1(envelope, expected)).toEqual(envelope);
    expect(readWorkspaceVoiceReferentClarificationV1(
      { ...envelope, objectiveId: "objective:other" },
      expected,
    )).toBeNull();
    expect(readWorkspaceVoiceReferentClarificationV1(
      { ...envelope, surfaceId: "surface:other" },
      expected,
    )).toBeNull();
    expect(readWorkspaceVoiceReferentClarificationV1(
      { ...envelope, candidateIds: [...candidateIds].reverse() },
      expected,
    )).toBeNull();
    expect(readWorkspaceVoiceReferentClarificationV1(
      { ...envelope, version: 2 },
      expected,
    )).toBeNull();
    expect(readWorkspaceVoiceReferentClarificationV1(
      { ...envelope, unexpected: true },
      expected,
    )).toBeNull();
  });

  it("does not consume a bare answer from a stale clarification envelope", () => {
    const staleClarification = {
      version: WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION,
      kind: "comparison_alternative",
      objectiveId: "objective:other",
      surfaceId: "surface:mail-comparison",
      candidateIds: sixCandidates.map((candidate) => candidate.id),
    };

    expect(resolveWorkspaceVoiceReferent("second", context({
      clarification: staleClarification,
    }))).toEqual({
      kind: "not_applicable",
      reason: "stale_clarification",
    });
  });
});
