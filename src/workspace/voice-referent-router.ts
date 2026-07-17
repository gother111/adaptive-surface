export const WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION = 1 as const;

const MIN_CANDIDATES = 2;
const MAX_CANDIDATES = 6;
const MAX_ID_LENGTH = 160;
const MAX_LABEL_LENGTH = 160;
const MAX_UTTERANCE_LENGTH = 320;

const CLARIFICATION_KEYS = [
  "version",
  "kind",
  "objectiveId",
  "surfaceId",
  "candidateIds",
] as const;

const ORDINAL_INDEX = {
  first: 0,
  second: 1,
  third: 2,
  fourth: 3,
  fifth: 4,
  sixth: 5,
} as const;

const ORDINAL_PATTERN = "first|second|third|fourth|fifth|sixth|last";
const REJECTED_EXECUTION_LANGUAGE = /\b(?:approve|confirm|send|submit|publish|continue|cancel|stop|undo)\b|\bdo\s+that\b/i;
const AMBIGUOUS_SELECTION = /^(?:please\s+)?(?:select|choose|pick)\s+(?:(?:the\s+)?(?:that|this)(?:\s+(?:option|one))?|it)[.!?]*$/i;
const EXPLICIT_SELECTION = /^(?:please\s+)?(?:select|choose|pick)\s+(.+)$/i;
const CORRECTION_PREFIX = /^(?:actually|instead|no)\b\s*,?\s*/i;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

export interface WorkspaceVoiceReferentCandidate {
  id: string;
  label: string;
}

export interface WorkspaceVoiceReferentClarificationV1 {
  version: typeof WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION;
  kind: "comparison_alternative";
  objectiveId: string;
  surfaceId: string;
  candidateIds: string[];
}

export interface WorkspaceVoiceReferentContext {
  objectiveId: string;
  surfaceId: string;
  candidates: readonly WorkspaceVoiceReferentCandidate[];
  clarification?: unknown;
}

export type WorkspaceVoiceReferentNotApplicableReason =
  | "invalid_context"
  | "unsupported_utterance"
  | "execution_language"
  | "clarification_required"
  | "stale_clarification"
  | "out_of_range"
  | "label_not_found";

export type WorkspaceVoiceReferentResolution =
  | {
      kind: "select_comparison_alternative";
      objectiveId: string;
      surfaceId: string;
      alternativeId: string;
      alternativeLabel: string;
      resolvedBy: "ordinal" | "exact_label";
    }
  | {
      kind: "clarify_comparison_alternative";
      prompt: "Which numbered option should I select?";
      clarification: WorkspaceVoiceReferentClarificationV1;
    }
  | {
      kind: "not_applicable";
      reason: WorkspaceVoiceReferentNotApplicableReason;
    };

/**
 * Resolves only presentation-level selection referents. It never returns an
 * executable action, capability, or approval decision.
 */
export function resolveWorkspaceVoiceReferent(
  utterance: string,
  input: WorkspaceVoiceReferentContext,
): WorkspaceVoiceReferentResolution {
  const context = readContext(input);
  if (context === null) {
    return notApplicable("invalid_context");
  }

  const command = normalizeUtterance(utterance);
  if (!command || command.length > MAX_UTTERANCE_LENGTH) {
    return notApplicable("unsupported_utterance");
  }
  if (REJECTED_EXECUTION_LANGUAGE.test(command)) {
    return notApplicable("execution_language");
  }

  const correction = stripCorrectionPrefix(command);
  const selectionCommand = correction.isCorrection ? correction.remainder : command;
  if (!selectionCommand) {
    return notApplicable("unsupported_utterance");
  }
  if (AMBIGUOUS_SELECTION.test(selectionCommand)) {
    return clarificationResult(context);
  }

  const explicitReference = EXPLICIT_SELECTION.exec(selectionCommand)?.[1]?.trim() ?? null;
  if (explicitReference !== null) {
    return resolveReference(explicitReference, context);
  }
  if (correction.isCorrection) {
    return resolveReference(selectionCommand, context);
  }

  if (input.clarification === undefined) {
    const unboundReference = resolveReference(selectionCommand, context);
    return unboundReference.kind === "select_comparison_alternative"
      ? notApplicable("clarification_required")
      : notApplicable("unsupported_utterance");
  }
  const clarification = readWorkspaceVoiceReferentClarificationV1(
    input.clarification,
    context,
  );
  if (clarification === null) {
    return notApplicable("stale_clarification");
  }

  return resolveReference(selectionCommand, context);
}

/**
 * Reads only an exact V1 envelope bound to the current objective, surface, and
 * ordered candidate IDs. Reordering candidates invalidates ordinal meaning.
 */
export function readWorkspaceVoiceReferentClarificationV1(
  value: unknown,
  expected: Pick<WorkspaceVoiceReferentContext, "objectiveId" | "surfaceId"> & {
    candidateIds: readonly string[];
  },
): WorkspaceVoiceReferentClarificationV1 | null {
  if (
    !isRecord(value)
    || !hasExactKeys(value, CLARIFICATION_KEYS)
    || value.version !== WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION
    || value.kind !== "comparison_alternative"
    || !isValidId(value.objectiveId)
    || !isValidId(value.surfaceId)
    || !isValidCandidateIds(value.candidateIds)
    || !isValidId(expected.objectiveId)
    || !isValidId(expected.surfaceId)
    || !isValidCandidateIds(expected.candidateIds)
    || value.objectiveId !== expected.objectiveId
    || value.surfaceId !== expected.surfaceId
    || !sameOrderedIds(value.candidateIds, expected.candidateIds)
  ) {
    return null;
  }

  return {
    version: WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION,
    kind: "comparison_alternative",
    objectiveId: value.objectiveId,
    surfaceId: value.surfaceId,
    candidateIds: [...value.candidateIds],
  };
}

interface ValidatedContext {
  objectiveId: string;
  surfaceId: string;
  candidates: WorkspaceVoiceReferentCandidate[];
  candidateIds: string[];
}

function readContext(input: WorkspaceVoiceReferentContext): ValidatedContext | null {
  if (
    !isValidId(input.objectiveId)
    || !isValidId(input.surfaceId)
    || !Array.isArray(input.candidates)
    || input.candidates.length < MIN_CANDIDATES
    || input.candidates.length > MAX_CANDIDATES
  ) {
    return null;
  }

  const candidates: WorkspaceVoiceReferentCandidate[] = [];
  const candidateIds = new Set<string>();
  for (const candidate of input.candidates) {
    if (
      !isRecord(candidate)
      || !hasExactKeys(candidate, ["id", "label"] as const)
      || !isValidId(candidate.id)
      || !isValidLabel(candidate.label)
      || candidateIds.has(candidate.id)
    ) {
      return null;
    }
    candidateIds.add(candidate.id);
    candidates.push({ id: candidate.id, label: candidate.label });
  }

  return {
    objectiveId: input.objectiveId,
    surfaceId: input.surfaceId,
    candidates,
    candidateIds: candidates.map((candidate) => candidate.id),
  };
}

function resolveReference(
  rawReference: string,
  context: ValidatedContext,
): WorkspaceVoiceReferentResolution {
  const reference = stripTerminalCommandPunctuation(rawReference);
  const ordinalMatch = new RegExp(
    `^(?:the\\s+)?(${ORDINAL_PATTERN})(?:\\s+(?:option|one))?$`,
    "i",
  ).exec(reference);
  if (ordinalMatch?.[1]) {
    const ordinal = ordinalMatch[1].toLowerCase();
    const index = ordinal === "last"
      ? context.candidates.length - 1
      : ORDINAL_INDEX[ordinal as keyof typeof ORDINAL_INDEX];
    const candidate = context.candidates[index];
    return candidate
      ? selectionResult(context, candidate, "ordinal")
      : notApplicable("out_of_range");
  }

  const normalizedReference = normalizeLabel(reference);
  const matches = context.candidates.filter(
    (candidate) => normalizeLabel(candidate.label) === normalizedReference,
  );
  if (matches.length === 1) {
    return selectionResult(context, matches[0], "exact_label");
  }
  if (matches.length > 1) {
    return clarificationResult(context);
  }
  return notApplicable("label_not_found");
}

function selectionResult(
  context: ValidatedContext,
  candidate: WorkspaceVoiceReferentCandidate,
  resolvedBy: "ordinal" | "exact_label",
): WorkspaceVoiceReferentResolution {
  return {
    kind: "select_comparison_alternative",
    objectiveId: context.objectiveId,
    surfaceId: context.surfaceId,
    alternativeId: candidate.id,
    alternativeLabel: candidate.label,
    resolvedBy,
  };
}

function clarificationResult(context: ValidatedContext): WorkspaceVoiceReferentResolution {
  return {
    kind: "clarify_comparison_alternative",
    prompt: "Which numbered option should I select?",
    clarification: {
      version: WORKSPACE_VOICE_REFERENT_CLARIFICATION_VERSION,
      kind: "comparison_alternative",
      objectiveId: context.objectiveId,
      surfaceId: context.surfaceId,
      candidateIds: [...context.candidateIds],
    },
  };
}

function notApplicable(reason: WorkspaceVoiceReferentNotApplicableReason): WorkspaceVoiceReferentResolution {
  return { kind: "not_applicable", reason };
}

function stripCorrectionPrefix(value: string): { isCorrection: boolean; remainder: string } {
  const match = CORRECTION_PREFIX.exec(value);
  if (!match) {
    return { isCorrection: false, remainder: value };
  }
  return {
    isCorrection: true,
    remainder: value.slice(match[0].length).trim(),
  };
}

function normalizeUtterance(value: string): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function stripTerminalCommandPunctuation(value: string): string {
  return value.trim().replace(/[.!?]+$/, "").trim();
}

function normalizeLabel(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function isValidId(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= MAX_ID_LENGTH
    && value === value.trim()
    && !CONTROL_CHARACTER.test(value);
}

function isValidLabel(value: unknown): value is string {
  if (typeof value !== "string" || CONTROL_CHARACTER.test(value)) {
    return false;
  }
  const normalized = value.trim().replace(/\s+/g, " ");
  return normalized.length > 0 && normalized.length <= MAX_LABEL_LENGTH;
}

function isValidCandidateIds(value: unknown): value is string[] | readonly string[] {
  return Array.isArray(value)
    && value.length >= MIN_CANDIDATES
    && value.length <= MAX_CANDIDATES
    && value.every(isValidId)
    && new Set(value).size === value.length;
}

function sameOrderedIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function hasExactKeys<const Key extends string>(
  value: Record<string, unknown>,
  keys: readonly Key[],
): value is Record<Key, unknown> {
  const expected = new Set<string>(keys);
  const actual = Object.keys(value);
  return actual.length === expected.size && actual.every((key) => expected.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
