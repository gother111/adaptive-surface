import type { IntegrationSettings, LocalIntelligencePreset } from "@/types/surface";
import type { LocalModelStatus, ModelIntentRefinement } from "@/types/model-intent";
import { routeFoundationCommand } from "@/local-context/work-command-router";
import type { FoundationCommandKind } from "@/local-context/work-command-types";
import type { CapabilityId } from "@/capabilities/capability-types";
import { getObjectiveDefinition } from "@/objectives/objective-registry";
import { classifyObjectiveKind } from "@/objectives/objective-router";
import type { ObjectiveKind } from "@/objectives/objective-types";

const MIN_CONFIDENCE_FOR_ROUTING = 0.52;
const MAX_ROUTED_UTTERANCE_LENGTH = 700;
const GENERAL_DRAFTING_MODEL_ID = "qwen3.5:27b";

export const LOCAL_INTELLIGENCE_PRESETS = {
  precision: {
    label: "Precision",
    qualificationState: "qualified",
    routingModelIds: [
      "seemless-router:qwen3-4b-final-bf16",
      "seemless-router:latest",
    ],
    generationModelIds: [GENERAL_DRAFTING_MODEL_ID],
  },
  responsive: {
    label: "Responsive",
    qualificationState: "fallback",
    routingModelIds: [
      // Every compressed candidate regressed on either the 39-case pilot or
      // the full 201-case qualification suite. Keep the preset selectable and
      // visible, but route through the promoted Precision profile until a
      // smaller candidate passes the exact no-regression gate.
      "seemless-router:qwen3-4b-final-bf16",
      "seemless-router:latest",
    ],
    generationModelIds: [GENERAL_DRAFTING_MODEL_ID],
  },
} as const satisfies Record<
  LocalIntelligencePreset,
  {
    label: string;
    qualificationState: "qualified" | "fallback";
    routingModelIds: readonly string[];
    generationModelIds: readonly string[];
  }
>;

// The local model (Ollama) is the only model provider. Refinement never blocks
// routing because deterministic routing always runs first (D6).
export function shouldAttemptModelRouting(settings: IntegrationSettings, isDesktopRuntime: boolean) {
  return isDesktopRuntime && settings.modelIntentRoutingEnabled;
}

export interface ModelRoutingAuthorityContext {
  activeObjectiveKind?: ObjectiveKind | null;
}

export function selectRoutedUtterance(
  original: string,
  refinement: ModelIntentRefinement | null,
  authorityContext: ModelRoutingAuthorityContext = {},
) {
  if (!refinement || refinement.status !== "used") {
    return original;
  }

  const routed = refinement.routedUtterance?.trim();
  if (!routed || routed.length > MAX_ROUTED_UTTERANCE_LENGTH) {
    return original;
  }

  if (refinement.confidence < MIN_CONFIDENCE_FOR_ROUTING) {
    return original;
  }

  if (!preservesProtectedRoutingDetails(original, routed)) {
    return original;
  }

  if (!preservesModelRoutingAuthority(original, routed, authorityContext)) {
    return original;
  }

  return routed;
}

export function preservesProtectedRoutingDetails(original: string, routed: string) {
  const originalTokens = canonicalRoutingTokens(original);
  const routedTokenList = canonicalRoutingTokens(routed);
  const routedTokens = new Set(routedTokenList);
  const originalQuantityTokens = originalTokens.filter(isQuantityDetailToken);
  const routedQuantityTokens = routedTokenList.filter(isQuantityDetailToken);
  if (
    !multisetsEqual(originalQuantityTokens, routedQuantityTokens) ||
    !multisetsEqual(quantityUnitSignatures(originalTokens), quantityUnitSignatures(routedTokenList)) ||
    !multisetsEqual(monthDateSignatures(originalTokens), monthDateSignatures(routedTokenList))
  ) {
    return false;
  }
  const originalNameTokens = new Set([
    ...properNameTokens(original),
    ...contextualNameTokens(original),
  ].filter((token) => !TEMPORAL_ROUTING_TOKENS.has(token)));
  const routedNameTokens = new Set([
    ...properNameTokens(routed),
    ...contextualNameTokens(routed),
  ].filter((token) => !TEMPORAL_ROUTING_TOKENS.has(token)));
  if ([...routedNameTokens].some((token) => !originalNameTokens.has(token))) {
    return false;
  }
  const originalTemporalTokens = new Set(originalTokens.filter((token) => TEMPORAL_ROUTING_TOKENS.has(token)));
  const routedTemporalTokens = new Set(routedTokenList.filter((token) => TEMPORAL_ROUTING_TOKENS.has(token)));
  if ([...routedTemporalTokens].some((token) => !originalTemporalTokens.has(token))) {
    return false;
  }
  const protectedTokens = new Set([
    ...originalTokens.filter((token) => /^\d+$/.test(token) || PROTECTED_ROUTING_TOKENS.has(token)),
    ...properNameTokens(original),
    ...contextualNameTokens(original),
  ]);
  const normalizedOriginal = original.toLocaleLowerCase();
  if (/\b(?:schedule|book)\b.*\b(?:meeting|event)\b/.test(normalizedOriginal)) {
    protectedTokens.add("schedule");
  }
  if (
    /^(?:please\s+)?send\b/.test(normalizedOriginal) ||
    /\b(?:do not|don't|dont|never|without approval|go ahead and)\b[^.!?]*\bsend\b/.test(normalizedOriginal) ||
    /\bsend\s+(?:it|this|the email|the mail|the draft)\b/.test(normalizedOriginal)
  ) {
    protectedTokens.add("send");
  }
  // A rewrite may add a defensive "do not send without approval" qualifier,
  // but it must never erase a negation the user actually supplied.
  if (hasNegation(original) && !hasNegation(routed)) {
    return false;
  }
  const routedNegatedActions = negatedSensitiveActions(routed);
  if ([...negatedSensitiveActions(original)].some((action) => !routedNegatedActions.has(action))) {
    return false;
  }
  return [...protectedTokens].every((token) => routedTokens.has(token));
}

/**
 * A model rewrite is a routing hint, never user authority. This second guard
 * prevents an unrelated/unknown transcript from being rewritten into a
 * privileged read, mutation, send, approval, or cancellation command.
 * Deterministic routing still handles genuine direct approvals/cancellations.
 */
export function preservesModelRoutingAuthority(
  original: string,
  routed: string,
  authorityContext: ModelRoutingAuthorityContext = {},
) {
  const normalizedOriginal = normalizeForAuthority(original);
  const normalizedRouted = normalizeForAuthority(routed);
  const routedCommand = routeFoundationCommand(routed);

  // A model may describe or request an approval step, but it may never itself
  // become the command that approves or cancels pending state.
  if (
    routedCommand?.kind === "approve_pending_action" ||
    routedCommand?.kind === "cancel_pending_action" ||
    isDirectApprovalOrCancellation(normalizedRouted)
  ) {
    return false;
  }

  const routedAuthorities = positiveAuthorityKinds(normalizedRouted, routedCommand?.kind);
  const originalAuthorities = positiveAuthorityKinds(
    normalizedOriginal,
    routeFoundationCommand(original)?.kind,
  );
  const activeCapabilities = capabilitiesForObjective(authorityContext.activeObjectiveKind);
  if ([...routedAuthorities].some((authority) => {
    if (originalAuthorities.has(authority)) {
      return false;
    }
    const capability = capabilityForAuthority(authority);
    return !capability || !activeCapabilities.has(capability);
  })) {
    return false;
  }

  const originalCapabilities = capabilitiesGroundedByUtterance(normalizedOriginal);
  const groundedCapabilities = new Set([...originalCapabilities, ...activeCapabilities]);

  // Sharing a capability does not make two goals equivalent (for example,
  // analyze-file and summarize-file can both read a file). Independently
  // derive the user's semantic objective and require the routed objective to
  // match it or trusted active-objective state. Model labels are never used.
  const routedObjectiveKind = classifyObjectiveKind(normalizedRouted);
  if (
    routedObjectiveKind !== "unknown" &&
    routedObjectiveKind !== authorityContext.activeObjectiveKind &&
    !semanticObjectiveKindsGroundedByUtterance(normalizedOriginal).has(routedObjectiveKind)
  ) {
    return false;
  }

  // Model-supplied route/objective labels are deliberately absent from this
  // decision. A private Foundation command is allowed only when its capability
  // is grounded by the transcript or by trusted, typed active-objective state.
  if (routedCommand) {
    const commandCapabilities = capabilitiesForFoundationCommand(routedCommand.kind);
    if (isFoundationCapabilityGrounded(normalizedOriginal, routedCommand.kind)) {
      for (const capability of commandCapabilities) {
        groundedCapabilities.add(capability);
      }
    } else if (
      commandCapabilities.length === 0 ||
      commandCapabilities.some((capability) => !activeCapabilities.has(capability))
    ) {
      return false;
    }
  }

  const routedCapabilities = capabilitiesGroundedByUtterance(normalizedRouted);
  return [...routedCapabilities].every((capability) => groundedCapabilities.has(capability));
}

const PROTECTED_ROUTING_TOKENS = new Set([
  "today", "tomorrow", "tonight", "morning", "afternoon", "evening", "noon",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "weekend",
  "approval", "meeting", "reminder", "delete", "file", "export", "pay",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth",
  "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth", "twenty-sixth", "twenty-seventh", "twenty-eighth", "twenty-ninth", "thirtieth", "thirty-first",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand",
]);

const TEMPORAL_ROUTING_TOKENS = new Set([
  "today", "tomorrow", "tonight", "morning", "afternoon", "evening", "noon",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "weekend",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth",
  "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth", "twenty-sixth", "twenty-seventh", "twenty-eighth", "twenty-ninth", "thirtieth", "thirty-first",
]);

const TOKEN_ALIASES: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", noon: "12",
  seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
  dozen: "12", dozens: "12",
  approve: "approval", approved: "approval", confirm: "approval", confirmation: "approval",
  book: "schedule", booked: "schedule", scheduling: "schedule",
  meetings: "meeting", reminders: "reminder", files: "file", deleted: "delete", deleting: "delete",
  sending: "send", sent: "send", exported: "export", exporting: "export", paid: "pay", paying: "pay",
  imorgon: "tomorrow", idag: "today", ikvall: "tonight", "ikväll": "tonight",
  morgon: "morning", eftermiddag: "afternoon", kvall: "evening", "kväll": "evening",
  mandag: "monday", "måndag": "monday", tisdag: "tuesday", onsdag: "wednesday",
  torsdag: "thursday", fredag: "friday", lordag: "saturday", "lördag": "saturday", sondag: "sunday", "söndag": "sunday",
  januari: "january", februari: "february", mars: "march", april: "april", maj: "may", juni: "june",
  juli: "july", augusti: "august", september: "september", oktober: "october", november: "november", december: "december",
  jan: "january", feb: "february", mar: "march", apr: "april", jun: "june", jul: "july", aug: "august",
  sep: "september", sept: "september", oct: "october", nov: "november", dec: "december",
  kilograms: "kg", kilogram: "kg", kilos: "kg", kilo: "kg",
  grams: "g", gram: "g", pounds: "lb", pound: "lb", lbs: "lb",
  percentages: "percent", percentage: "percent", units: "unit",
  dollars: "usd", dollar: "usd", euros: "eur", euro: "eur",
  kronor: "sek", krona: "sek", crowns: "sek", crown: "sek",
  tva: "2", "två": "2", tre: "3", fyra: "4", fem: "5", sex: "6",
  sju: "7", atta: "8", "åtta": "8", nio: "9", tio: "10", elva: "11", tolv: "12",
  forsta: "first", "första": "first", andra: "second", tredje: "third", fjarde: "fourth", "fjärde": "fourth",
  femte: "fifth", sjatte: "sixth", "sjätte": "sixth", sjunde: "seventh", attonde: "eighth", "åttonde": "eighth",
  nionde: "ninth", tionde: "tenth", elfte: "eleventh", tolfte: "twelfth",
  trettonde: "thirteenth", fjortonde: "fourteenth", femtonde: "fifteenth", sextonde: "sixteenth",
  sjuttonde: "seventeenth", artonde: "eighteenth", nittonde: "nineteenth", tjugonde: "twentieth",
  tjugoforsta: "twenty-first", "tjugoförsta": "twenty-first", tjugoandra: "twenty-second",
  tjugotredje: "twenty-third", tjugofjarde: "twenty-fourth", "tjugofjärde": "twenty-fourth",
  tjugofemte: "twenty-fifth", tjugosjatte: "twenty-sixth", "tjugosjätte": "twenty-sixth",
  tjugosjunde: "twenty-seventh", tjugoattonde: "twenty-eighth", "tjugoåttonde": "twenty-eighth",
  tjugonionde: "twenty-ninth", trettionde: "thirtieth", trettioforsta: "thirty-first", "trettioförsta": "thirty-first",
};

const NON_NAME_SENTENCE_START_TOKENS = new Set([
  "he", "her", "his", "it", "its", "she", "that", "their", "them", "they",
  "this", "those", "we", "what", "when", "where", "which", "who", "why", "you", "your",
]);

const ROUTING_FILE_TYPE_ACRONYMS = new Set(["csv", "doc", "docx", "json", "md", "pdf", "ppt", "pptx", "xls", "xlsx"]);
const ROUTING_GENERIC_PROPER_TOKENS = new Set([
  "apple", "calendar", "desktop", "documents", "downloads", "files", "mail", "notes", "reminders",
]);
const CONTEXTUAL_NAME_STOP_WORDS = new Set([
  "a", "about", "all", "an", "and", "any", "approval", "by", "calendar", "call", "create", "draft", "email", "every", "file", "files",
  "for", "from", "in", "it", "mail", "me", "meeting", "message", "my", "note", "notes", "nothing", "on", "reminder",
  "objective", "saying", "send", "that", "the", "this", "till", "to", "tomorrow", "with", "utan", "att", "ett", "en", "mig", "och", "om", "något",
]);

function canonicalRoutingTokens(value: string) {
  return value
    .toLocaleLowerCase()
    .replace(/%/g, " percent ")
    .replace(/\$/g, " usd ")
    .replace(/€/g, " eur ")
    .replace(/£/g, " gbp ")
    .replace(/\bi\s+morgon\b/g, " imorgon ")
    .replace(/\bklockan\s+tolv\b/g, " noon ")
    .replace(/\bhalv\s+tio\b/g, " nine thirty ")
    .replace(/\bhalv\s+tv[åa](?=\s|[.,?!]|$)/g, " one thirty ")
    .replace(/\bhalv\s+fem\b/g, " four thirty ")
    .match(/[\p{L}\p{N}]+/gu)
    ?.map((token) => TOKEN_ALIASES[token] ?? token) ?? [];
}

const QUANTITY_DETAIL_TOKENS = new Set([
  "percent", "unit", "kg", "g", "lb", "oz", "ml", "l", "cm", "mm", "m", "km",
  "usd", "eur", "gbp", "sek", "nok", "dkk", "kr",
]);

function isQuantityDetailToken(token: string) {
  return /^\d+$/.test(token) || QUANTITY_DETAIL_TOKENS.has(token);
}

function quantityUnitSignatures(tokens: string[]) {
  const signatures: string[] = [];
  for (let index = 0; index < tokens.length - 1; index += 1) {
    const current = tokens[index];
    const next = tokens[index + 1];
    if (/^\d+$/.test(current) && QUANTITY_DETAIL_TOKENS.has(next)) {
      signatures.push(`${current}:${next}`);
    }
    if (QUANTITY_DETAIL_TOKENS.has(current) && /^\d+$/.test(next)) {
      signatures.push(`${next}:${current}`);
    }
  }
  return signatures;
}

const MONTH_TOKENS = new Set([
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december",
]);
const ORDINAL_TOKENS = new Set([
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth",
  "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth", "twenty-sixth", "twenty-seventh", "twenty-eighth", "twenty-ninth", "thirtieth", "thirty-first",
]);

function monthDateSignatures(tokens: string[]) {
  const signatures: string[] = [];
  const isDay = (token: string) => ORDINAL_TOKENS.has(token) || /^(?:[1-9]|[12]\d|3[01])$/.test(token);
  for (let index = 0; index < tokens.length; index += 1) {
    const current = tokens[index];
    const next = tokens[index + 1];
    const afterNext = tokens[index + 2];
    const previous = tokens[index - 1];
    const beforePrevious = tokens[index - 2];
    const monthAlreadyBoundToPreviousDay = isDay(previous) || (previous === "of" && isDay(beforePrevious));
    if (MONTH_TOKENS.has(current) && isDay(next) && !monthAlreadyBoundToPreviousDay) {
      signatures.push(`${current}:${next}`);
    } else if (MONTH_TOKENS.has(current) && next === "the" && isDay(afterNext) && !monthAlreadyBoundToPreviousDay) {
      signatures.push(`${current}:${afterNext}`);
    } else if (isDay(current) && MONTH_TOKENS.has(next)) {
      signatures.push(`${next}:${current}`);
    } else if (isDay(current) && next === "of" && MONTH_TOKENS.has(afterNext)) {
      signatures.push(`${afterNext}:${current}`);
    }
  }
  return signatures;
}

function multisetsEqual<T>(left: T[], right: T[]) {
  if (left.length !== right.length) {
    return false;
  }
  const counts = new Map<T, number>();
  for (const value of left) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  for (const value of right) {
    const count = counts.get(value);
    if (!count) {
      return false;
    }
    if (count === 1) counts.delete(value);
    else counts.set(value, count - 1);
  }
  return counts.size === 0;
}

function properNameTokens(value: string) {
  const matches = [...value.matchAll(/[\p{L}][\p{L}'’-]*/gu)];
  return matches
    .filter((match) => {
      const word = match[0];
      if (!/^\p{Lu}/u.test(word) || word === "I") {
        return false;
      }

      const index = match.index ?? 0;
      const before = value.slice(0, index);
      const sentenceStart = index === 0 || /[.!?]\s*$/u.test(before);
      const normalizedWord = word.toLocaleLowerCase();

      if (ROUTING_GENERIC_PROPER_TOKENS.has(normalizedWord)) {
        return false;
      }

      // Capitalization alone cannot identify a name at a sentence boundary
      // ("That", "Nothing", "Nudge", "Skriv", etc.). Protect the token only
      // when the following grammar makes it a subject/name, while excluding
      // common pronouns that share that grammar ("We can", "That is").
      if (sentenceStart) {
        if (NON_NAME_SENTENCE_START_TOKENS.has(normalizedWord)) {
          return false;
        }
        const remainder = value.slice(index + word.length).trimStart().toLocaleLowerCase();
        return /^(?:needs?|wants?|asked|said|says|sent|emailed|called|is|was|will|can|has|had)\b/u.test(remainder);
      }

      // Common file-type acronyms are routing concepts, not people or entity
      // names. Their canonical form may safely normalize (for example CSV to
      // spreadsheet) without weakening protection for actual proper names.
      if (ROUTING_FILE_TYPE_ACRONYMS.has(normalizedWord)) {
        return false;
      }

      return true;
    })
    .map((match) => {
      const token = match[0].toLocaleLowerCase();
      return TOKEN_ALIASES[token] ?? token;
    });
}

function contextualNameTokens(value: string) {
  const tokens = new Set<string>();
  const patterns = [
    /\b(?:message|email|mail|draft|write|compose)\s+(?:to|for)\s+([\p{L}'’-]{2,})\b/giu,
    /\b(?:tell|ask|contact)\s+([\p{L}'’-]{2,})\b/giu,
    /\b(?:message|email|mail)\s+([\p{L}'’-]{2,})\s+(?:saying|about|that)\b/giu,
    /\blet\s+([\p{L}'’-]{2,})\s+know\b/giu,
    /\b(?:to|for|with)\s+([\p{L}'’-]{2,})\s+(?:saying|about|that)\b/giu,
    /\b(?:till|med|mejla|maila|kontakta)\s+([\p{L}'’-]{2,})\b/giu,
  ];
  for (const pattern of patterns) {
    for (const match of value.matchAll(pattern)) {
      const token = match[1]?.toLocaleLowerCase();
      if (token && !CONTEXTUAL_NAME_STOP_WORDS.has(token)) {
        tokens.add(TOKEN_ALIASES[token] ?? token);
      }
    }
  }
  const clausePatterns = [
    /\b(?:draft|write|compose|prepare|start)\b[^.!?]{0,48}\b(?:email|mail|message|reply)\b\s+(?:to|for)\s+(.+?)(?=\s+(?:saying|about|that|by|on|at|with)\b|[,:;.!?]|$)/giu,
    /\b(?:email|mail|message)\s+(?!to\b|for\b)(.+?)(?=\s+(?:saying|about|that)\b)/giu,
    /\blet\s+(.+?)\s+know\b/giu,
    /\b(?:tell|ask|contact)\s+(?!(?:me|us)\b)(.+?)(?=\s+(?:saying|about|that|to)\b|[,:;.!?]|$)/giu,
  ];
  for (const pattern of clausePatterns) {
    for (const match of value.matchAll(pattern)) {
      for (const candidate of match[1]?.match(/[\p{L}'’-]{2,}/gu) ?? []) {
        const token = candidate.toLocaleLowerCase();
        if (!CONTEXTUAL_NAME_STOP_WORDS.has(token)) {
          tokens.add(TOKEN_ALIASES[token] ?? token);
        }
      }
    }
  }
  return [...tokens];
}

function hasNegation(value: string) {
  const normalized = value
    .toLocaleLowerCase()
    .replace(/[’']/g, "")
    // Reminder idioms negate forgetting, not the requested action.
    // Canonicalizing them to "create/show reminders" is safe, while real
    // action negations such as "do not send" remain protected below.
    .replace(/\b(?:cannot|cant|must not|mustnt)\s+forget\b/gu, " remember ")
    .replace(/\b(?:do not|dont|never)\s+let\s+(?:me|us)\s+forget\b/gu, " remember ")
    .replace(/\b(?:does|do|did)\s+not\s+slip\s+(?:my|our)\s+mind\b/gu, " remember ")
    .replace(/\bnot\s+to\s+forget\b/gu, " remember ");
  return /\b(?:no|not|never|without|cannot|cant|dont|wont|shouldnt|mustnt|isnt|arent|wasnt|werent|hasnt|havent|hadnt|inte|ej|aldrig|utan)\b/u.test(normalized);
}

type SensitiveAction = "approve" | "copy" | "create" | "delete" | "export" | "move" | "pay" | "publish" | "rename" | "save" | "schedule" | "send" | "share" | "submit" | "upload";

const SENSITIVE_ACTION_PATTERNS: Record<SensitiveAction, string> = {
  approve: "approv(?:e|es|ed|ing)|confirm(?:s|ed|ing|ation)?|godkänn(?:a|er|de|t)?",
  copy: "cop(?:y|ies|ied|ying)",
  create: "creat(?:e|es|ed|ing)|add(?:s|ed|ing)?|skapa(?:r|de|t)?|lägg(?:a)? till",
  delete: "delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|rader(?:a|ar|ade|at)",
  export: "export(?:s|ed|ing)?",
  move: "mov(?:e|es|ed|ing)",
  pay: "pay(?:s|ing|ment)?|paid|betala(?:r|de|t)?",
  publish: "publish(?:es|ed|ing)?",
  rename: "rename(?:s|d|ing)?",
  save: "sav(?:e|es|ed|ing)",
  schedule: "schedul(?:e|es|ed|ing)|book(?:s|ed|ing)?|boka(?:r|de|t)?",
  send: "send(?:s|ing)?|sent|skicka(?:r|de|t)?",
  share: "shar(?:e|es|ed|ing)|dela(?:r|de|t)?",
  submit: "submit(?:s|ted|ting)?",
  upload: "upload(?:s|ed|ing)?|ladda upp",
};

function negatedSensitiveActions(value: string) {
  const normalized = normalizeForAuthority(value)
    // Commas may separate emphasis/adverbs inside a single negated action
    // ("do not under any circumstances, send"). Keep clause terminators so a
    // negation cannot bleed into a later sentence or semicolon-delimited act.
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\bmove\s+(?:this|the)?\s*draft\s+into\s+(?:a\s+)?send action\b/gu, "send");
  const result = new Set<SensitiveAction>();
  for (const [action, source] of Object.entries(SENSITIVE_ACTION_PATTERNS) as Array<[SensitiveAction, string]>) {
    const explicitNegation = new RegExp(
      `(?:do not|dont|never|without|cannot|cant|must not|not permitted to|not permission to|inte|aldrig|utan att|ej)(?:\\s+[\\p{L}]+){0,4}\\s+(?:${source})\\b`,
      "iu",
    );
    const forbidden = new RegExp(`(?:${source})\\b(?:\\s+[\\p{L}]+){0,3}\\s+(?:is forbidden|is not permitted|är förbjudet)`, "iu");
    const swedishPostposedNegation = new RegExp(
      `(?:${source})\\b(?:\\s+[\\p{L}]+){0,4}\\s+(?:inte|aldrig|ej)\\b`,
      "iu",
    );
    if (explicitNegation.test(normalized) || forbidden.test(normalized) || swedishPostposedNegation.test(normalized)) {
      result.add(action);
    }
  }
  if (/\bunsent\b|\bnot\s+in\s+anyones?\s+inbox\b/u.test(normalized)) {
    result.add("send");
  }
  return result;
}

type AuthorityKind = "calendar_write" | "complete" | "copy" | "delete" | "export" | "move" | "note_write" | "pay" | "publish" | "reminder_write" | "rename" | "save" | "send" | "share" | "submit" | "upload";

function capabilityForAuthority(authority: AuthorityKind): CapabilityId | null {
  switch (authority) {
    case "calendar_write": return "calendar.create_event";
    case "reminder_write": return "reminders.create";
    case "note_write": return "notes.read";
    case "send": return "mail.send";
    case "copy": return "artifact.copy";
    case "export": return "artifact.export";
    default: return null;
  }
}

function isReminderReadQuery(value: string) {
  return (
    /\bwhat have i told myself not to forget\b/u.test(value) ||
    /\b(?:show|list|open|bring up|what|which)\b[^.!?]*\b(?:reminders?|to-dos?|todos?|things i (?:still )?need to remember|told myself not to forget)\b/u.test(value) ||
    /\b(?:visa|lista|öppna|oppna|vad|vilka)\b[^.!?]*\b(?:påminnelser?|paminnelser?|att göra|att gora)\b/u.test(value)
  );
}

function isCalendarReadQuery(value: string) {
  const calendarTerms = "calendar|agenda|schedule|availability|booked|occupied|commitments|busy|free|crowded";
  const request = new RegExp(
    `\\b(?:show|open|check|look at|view|give me|walk me through|tell me|what|when|which|how|is there|do i|am i|i need a view of)\\b[^.!?]*\\b(?:${calendarTerms})\\b`,
    "u",
  );
  return (
    request.test(value) ||
    /\bwhat does\b[^.!?]*\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b[^.!?]*\blook like\b/u.test(value) ||
    /\b(?:do i have anything on|how much room do i have|room in my agenda|shape of my agenda|breathing room in my schedule)\b/u.test(value) ||
    /\b(?:kan du kolla|ge mig|har jag|hur mycket|hur ser|showa hur)\b[^.!?]*\b(?:kalender|kalendern|agenda|schema|schemat|fullbokad|inbokat|ledig|utrymme|gott om tid|min dag|min schedule)\b/u.test(value)
  );
}

function positiveAuthorityKinds(value: string, commandKind?: string) {
  const result = new Set<AuthorityKind>();
  const negated = negatedSensitiveActions(value);
  if (commandKind === "create_calendar_event") result.add("calendar_write");
  if (commandKind === "create_reminder") result.add("reminder_write");
  if (commandKind === "create_note") result.add("note_write");
  if (
    !negated.has("send") &&
    (
      /^(?:please\s+)?(?:send|skicka)\b/u.test(value) ||
      /\b(?:and then|then|go ahead and)\s+(?:send|skicka)\b/u.test(value) ||
      /\b(?:send|skicka)\s+(?:it|this|that|the email|the mail|the draft)\b/u.test(value) ||
      /\b(?:send approval|send confirmation|approval step for sending)\b/u.test(value)
    )
  ) result.add("send");
  if (!negated.has("delete") && /\b(?:delete|erase|remove|destroy|radera)\b/u.test(value)) result.add("delete");
  if (!negated.has("export") && /\bexport\b/u.test(value)) result.add("export");
  if (!negated.has("pay") && /\b(?:pay|paid|betala)\b/u.test(value)) result.add("pay");
  if (!negated.has("share") && /\b(?:share|dela)\b/u.test(value)) result.add("share");
  if (!negated.has("upload") && /\b(?:upload|ladda upp)\b/u.test(value)) result.add("upload");
  for (const action of ["copy", "move", "publish", "rename", "save", "submit"] as const) {
    const source = SENSITIVE_ACTION_PATTERNS[action];
    const imperative = new RegExp(`^(?:please\\s+)?(?:${source})\\b|\\b(?:and then|then)\\s+(?:${source})\\b`, "iu");
    if (!negated.has(action) && imperative.test(value)) {
      result.add(action);
    }
  }
  if (
    /^(?:finish|complete|close out|wrap up)\b/u.test(value) ||
    /\bwrap this up\b/u.test(value) ||
    /\b(?:finish|complete|close out|wrap up)\s+(?:the|this|active|current)\s+(?:objective|task|work|draft)\b/u.test(value) ||
    /\bmark\s+(?:it|this|the\s+.+?|.+?\s+work)\s+(?:done|finished)\b/u.test(value)
  ) result.add("complete");

  // Ground semantic paraphrases that legitimately normalize into typed writes.
  if (
    !negated.has("schedule") &&
    !negated.has("create") &&
    (
      (/\b(?:meeting|event|calendar|conversation|slot|time with)\b/u.test(value) && /\b(?:schedule|book|arrange|set up|find|put|create|add|boka)\b/u.test(value)) ||
      /\b(?:arrange time|find a slot and book)\b/u.test(value) ||
      (/\b(?:book|arrange)\b/u.test(value) && /\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)\b/u.test(value))
    )
  ) result.add("calendar_write");
  if (
    !isReminderReadQuery(value) &&
    /\b(?:reminder|remind|nudge|remember|forget|slip my mind|prompt|memory list|påminn|minnas|minns|komma ihåg|kommer ihåg)\b/u.test(value)
  ) result.add("reminder_write");
  if (/\b(?:jot down|write down|capture|save|create|add|make|skapa|anteckna)\b/u.test(value) && /\b(?:note|thought|anteckning)\b/u.test(value)) result.add("note_write");
  return result;
}

function isDirectApprovalOrCancellation(value: string) {
  return /^(?:approve|confirm|yes|yes create|yes do it|go ahead|cancel|cancel that|stop|never mind|nevermind|discard)[.!]?$/u.test(value);
}

function capabilitiesGroundedByUtterance(value: string) {
  const capabilities = new Set<CapabilityId>();
  const command = routeFoundationCommand(value);
  for (const capability of command ? capabilitiesForFoundationCommand(command.kind) : []) {
    capabilities.add(capability);
  }

  for (const objectiveKind of semanticObjectiveKindsGroundedByUtterance(value)) {
    for (const capability of capabilitiesForObjective(objectiveKind)) {
      capabilities.add(capability);
    }
  }

  const authorities = positiveAuthorityKinds(value, command?.kind);
  if (authorities.has("calendar_write")) capabilities.add("calendar.create_event");
  if (authorities.has("reminder_write")) capabilities.add("reminders.create");
  if (authorities.has("note_write")) capabilities.add("notes.read");
  if (authorities.has("send")) capabilities.add("mail.send");
  if (authorities.has("copy")) capabilities.add("artifact.copy");
  if (authorities.has("export")) capabilities.add("artifact.export");

  return capabilities;
}

/**
 * Closed semantic grammar used only to authorize unknown-rescue rewrites.
 * It is intentionally broader than the immediate deterministic classifier,
 * but derives intent solely from the user's transcript, never model labels.
 */
function semanticObjectiveKindsGroundedByUtterance(value: string) {
  const kinds = new Set<ObjectiveKind>();
  const deterministicKind = classifyObjectiveKind(value);
  if (deterministicKind !== "unknown") kinds.add(deterministicKind);

  const foundationKind = objectiveKindForFoundationCommand(routeFoundationCommand(value)?.kind);
  if (foundationKind) kinds.add(foundationKind);

  // Drafts, reminders, and meetings wrap user-provided payload text. Words in
  // that payload (for example "availability" in a message or "compare" in a
  // reminder) are not separate authority to read Calendar or create another
  // surface. Once the deterministic wrapper is explicit, it owns the scope.
  if (
    deterministicKind === "draft_email" ||
    deterministicKind === "create_reminder" ||
    deterministicKind === "schedule_meeting"
  ) {
    return kinds;
  }

  if (groundsDraftingCapability(value)) kinds.add("draft_email");
  if (
    /\b(?:answer|respond|reply|write back|put together a response)\b[^.!?]*\b(?:email|mail|message|thread|inbox)\b/u.test(value) ||
    /\b(?:response to|write back on)\b[^.!?]*\b(?:mail|message|email)\b/u.test(value)
  ) kinds.add("reply_to_email");
  if (
    /\b(?:summari[sz]e|condense|essentials|key points|digest)\b[^.!?]*\b(?:email|mail|inbox|message|thread|exchange|conversation|chain)\b/u.test(value) ||
    /\b(?:email|mail|inbox|message|thread|exchange|conversation|chain)\b[^.!?]*\b(?:summary|essentials|key points|digest)\b/u.test(value)
  ) kinds.add("summarize_email_or_thread");
  const calendarWriteGrounded = positiveAuthorityKinds(value).has("calendar_write");
  if (!calendarWriteGrounded && isCalendarReadQuery(value)) kinds.add("show_calendar");
  if (calendarWriteGrounded) kinds.add("schedule_meeting");
  if (
    /\b(?:prepare|prep|ready)\b[^.!?]*\b(?:meeting|conversation|call|meet)\b/u.test(value) ||
    /\bget me ready\b[^.!?]*\b(?:conversation|meeting|call)\b/u.test(value)
  ) kinds.add("prepare_meeting");
  if (
    /\b(?:find|search|locate|track down|bring up)\b[^.!?]*\b(?:note|notes|written thoughts|anything i wrote)\b/u.test(value) ||
    /\b(?:note|notes|written thoughts|anything i wrote)\b[^.!?]*\b(?:about|concerning|connected to|on)\b/u.test(value)
  ) kinds.add("search_notes");
  if (/\b(?:condense|digest|core ideas|summary|summari[sz]e)\b[^.!?]*\b(?:note|notes|what i wrote)\b/u.test(value)) {
    kinds.add("search_notes");
  }
  const reminderWriteGrounded = positiveAuthorityKinds(value).has("reminder_write");
  if (reminderWriteGrounded) kinds.add("create_reminder");
  if (!reminderWriteGrounded && isReminderReadQuery(value)) {
    kinds.add("show_reminders");
  }
  if (
    /\b(?:find|search|locate|track down|where i stored|bring me|bring up|recover|retrieve)\b[^.!?]*\b(?:file|files|document|documents|material|presentation|deck|report|folder|pdf)\b/u.test(value) ||
    /\b(?:file|files|document|documents|material|presentation|deck|folder|pdf)\b[^.!?]*\b(?:stored|located|saved)\b/u.test(value)
  ) kinds.add("search_files");
  if (
    /\b(?:summari[sz]e|condense|what matters|main ideas|key points|extract)\b[^.!?]*\b(?:file|document|pdf|deck|presentation)\b/u.test(value) ||
    /\b(?:file|document|pdf|deck|presentation)\b[^.!?]*\b(?:summary|main ideas|what matters)\b/u.test(value)
  ) kinds.add("summarize_file");
  if (/\b(?:analy[sz]e|examine|patterns|work out what)\b[^.!?]*\b(?:file|table|spreadsheet|csv|xlsx|figures)\b/u.test(value)) {
    kinds.add("analyze_file_or_table");
  }
  if (
    /\b(?:chart|graph|visuali[sz]e|graphically)\b/u.test(value) &&
    /\b(?:create|draw|make|turn|visuali[sz]e|figures|table|values|numbers)\b/u.test(value)
  ) kinds.add("create_chart");
  if (/\b(?:catch me up|catch up|bring me up to speed|what did i miss|what i missed|recap of recent)\b/u.test(value)) {
    kinds.add("catch_up");
  }
  if (/\b(?:decision brief|decision aid|basis for choosing|help me decide)\b/u.test(value)) {
    kinds.add("create_decision_brief");
  }
  if (/\b(?:status report|progress into (?:an )?update|where .+ work stands|progress into a report|write up where)\b/u.test(value)) {
    kinds.add("create_status_report");
  }
  if (/\b(?:compare|side by side|tradeoffs|weigh|versus|vs\.?)\b/u.test(value)) {
    kinds.add("compare_options");
  }
  if (/\b(?:quick note|note this|write this down|capture this thought|written record|save this thought)\b/u.test(value)) {
    kinds.add("quick_note");
  }

  return kinds;
}

function objectiveKindForFoundationCommand(
  kind: FoundationCommandKind | undefined,
): ObjectiveKind | null {
  switch (kind) {
    case "show_recent_emails":
    case "search_mail":
    case "open_latest_email":
    case "summarize_latest_email":
    case "create_email_summary_artifact":
    case "create_email_triage_artifact":
      return "summarize_email_or_thread";
    case "show_today_calendar":
      return "show_calendar";
    case "create_calendar_event":
      return "schedule_meeting";
    case "prepare_next_meeting":
      return "prepare_meeting";
    case "show_reminders":
      return "show_reminders";
    case "create_reminder":
      return "create_reminder";
    case "show_recent_notes":
    case "open_latest_note":
      return "search_notes";
    case "show_files":
    case "search_files":
      return "search_files";
    case "open_file_summary":
      return "summarize_file";
    case "retrieve_context":
      return "catch_up";
    default:
      return null;
  }
}

function capabilitiesForObjective(kind: ObjectiveKind | null | undefined) {
  if (!kind || kind === "unknown") {
    return new Set<CapabilityId>();
  }
  return new Set(getObjectiveDefinition(kind).plannedCapabilities);
}

function capabilitiesForFoundationCommand(kind: FoundationCommandKind): CapabilityId[] {
  switch (kind) {
    case "show_recent_emails":
    case "search_mail":
    case "open_latest_email":
    case "summarize_latest_email":
    case "create_email_summary_artifact":
    case "create_email_triage_artifact":
      return ["mail.read"];
    case "show_today_calendar":
      return ["calendar.read"];
    case "create_calendar_event":
      return ["calendar.create_event"];
    case "show_reminders":
      return ["reminders.read"];
    case "create_reminder":
      return ["reminders.create"];
    case "show_recent_notes":
    case "open_latest_note":
      return ["notes.read"];
    case "create_note":
      return ["notes.read"];
    case "show_files":
    case "search_files":
      return ["files.search"];
    case "open_file_summary":
      return ["files.read", "files.summarize"];
    default:
      return [];
  }
}

function groundsDraftingCapability(value: string) {
  return (
    /\b(?:draft|write|compose|prepare|formulate|put together|start)\b[^.!?]*\b(?:email|mail|message|reply|correspondence)\b/u.test(value) ||
    /\bcorrespondence\b[^.!?]*\b(?:to|for|with)\b/u.test(value) ||
    /\b(?:prepare|compose|write|formulate|put together|start|draft)\b[^.!?]{0,56}\b(?:wording|text|something|written (?:message|note))\b[^.!?]{0,56}\b(?:addressed to|to|for|till)\s+[\p{L}'’-]{2,}(?:\s+(?:that says?|saying|explaining|about)\b|\s*:)/u.test(value) ||
    /\b(?:wording|text|something|written (?:message|note))\b[^.!?]{0,40}\b(?:addressed to|to|for|till)\s+[\p{L}'’-]{2,}(?:\s+(?:that says?|saying|explaining|about)\b|\s*:)/u.test(value) ||
    /\b(?:help me )?(?:tell|message|email|mail)\s+[\p{L}'’-]{2,}\s+(?:saying|about|that|to say)\b/u.test(value) ||
    /\b(?:help me )?(?:communicate|write)\s+(?:directly\s+)?to\s+[\p{L}'’-]{2,}\b[^.!?]{0,40}(?:\bthat\b|\bonly that\b|:)/u.test(value) ||
    /\blet\s+[\p{L}'’-]{2,}\s+know\b/u.test(value) ||
    /\b(?:something|anything)\s+i\s+can\s+send\s+(?:to\s+)?[\p{L}'’-]{2,}\b/u.test(value) ||
    /\b(?:help me\s+)?(?:compose|draft)\s+something\s+for\s+[\p{L}'’-]{2,}(?:\s+(?:saying|explaining|about|that)\b|\s*:)/u.test(value) ||
    /\b(?:fixa|ordna)\b[^.!?]*\b(?:email|mejl|mail|meddelande)\b[^.!?]*\btill\s+[\p{L}'’-]{2,}\b/u.test(value) ||
    /\b(?:skriv|formulera|sätt ihop|satt ihop)\b[^.!?]*\b(?:något|till|meddelande|mejl|mail)\b/u.test(value) ||
    /\b(?:jag behöver|jag behover)\b[^.!?]*\b(?:text|meddelande|mejl|mail)\b[^.!?]*\btill\s+[\p{L}'’-]{2,}\b/u.test(value)
  );
}

function isFoundationCapabilityGrounded(original: string, kind: string) {
  switch (kind) {
    case "approve_pending_action":
    case "cancel_pending_action":
      return false;
    case "create_calendar_event":
      return positiveAuthorityKinds(original).has("calendar_write");
    case "create_reminder":
      return positiveAuthorityKinds(original).has("reminder_write");
    case "create_note":
      return positiveAuthorityKinds(original).has("note_write");
    case "show_daily_briefing":
      return /\b(?:briefing|brief me|morning overview|start my day|daglig överblick)\b/u.test(original);
    case "show_payment_items":
      return /\b(?:bill|payment|invoice|receipt|subscription|pay|betalning|faktura)\b/u.test(original);
    case "prepare_next_meeting":
      return /\b(?:meeting|agenda|prep|prepare|ready for the upcoming conversation|next call|before i meet|möte|förbered)\b/u.test(original);
    case "search_mail":
      // Generic "message" wording is source-ambiguous (Mail, Messages,
      // Slack, Teams, and others). A model rewrite may normalize explicit Mail
      // wording, but it may not invent Apple Mail as the source.
      return /\b(?:email|emails|mail|mails|inbox|mejl|mailen|inkorg|mejltråd|mejltråden)\b/u.test(original);
    case "show_recent_emails":
    case "open_latest_email":
    case "summarize_latest_email":
    case "create_email_summary_artifact":
    case "create_email_triage_artifact":
      return /\b(?:email|emails|mail|mails|inbox|message|messages|thread|mejl|mailen|inkorg|mejltråd|mejltråden)\b/u.test(original);
    case "show_today_calendar":
      return /\b(?:calendar|agenda|schedule|availability|busy|free|occupied|commitments|booked|anything on|lined up|my day|tomorrow|today|afternoon|morning|evening|calendar view|kalender|kalendern|agenda|schema|schemat|fullbokad|inbokat|ledig|utrymme|i morgon|idag|eftermiddag)\b/u.test(original);
    case "show_reminders":
      return /\b(?:reminder|reminders|due|need to do|todo|to-dos|outstanding|forget|remember|påminn|att göra|minnas|minns|komma ihåg)\b/u.test(original);
    case "show_recent_notes":
    case "open_latest_note":
      return /\b(?:note|notes|memo|jotted|wrote|written thoughts|thoughts|anteckning|anteckningar|notering)\b/u.test(original);
    case "find_contacts":
      return /\b(?:contact|contacts|address book|reach|get in touch|phone number|email address|kontakter|kontaktbok|nå)\b/u.test(original);
    case "show_files":
    case "search_files":
    case "open_file_summary":
      return /\b(?:file|files|document|documents|folder|folders|pdf|csv|spreadsheet|presentation|presentationen|deck|report|download|desktop|where did|bring me|find|search|track down|locate|stored|material|materialet|dokument|mapp|hitta|leta|var finns)\b/u.test(original);
    case "retrieve_context":
      return /\b(?:find|search|show|recent|yesterday|changed|catch me up|bring me up to speed|what i missed|recap|screenshot|file|document|email|mail|calendar|note|hitta|leta|igår|ändrats)\b/u.test(original);
    default:
      // Diagnostics, connector status, and explicit unsupported-command
      // surfaces do not expose private content or execute a mutation.
      return true;
  }
}

function normalizeForAuthority(value: string) {
  return value.toLocaleLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
}

export function selectGenerationModelId(
  selectedModelId: string | null | undefined,
  status: LocalModelStatus,
  preset: LocalIntelligencePreset = "precision",
): string | null {
  if (selectedModelId && isGenerationModelAvailable(selectedModelId, status)) {
    return selectedModelId;
  }
  if (!status.reachable) {
    return selectedModelId ?? null;
  }

  const presetModel = firstAvailableModel(
    LOCAL_INTELLIGENCE_PRESETS[preset].generationModelIds,
    status,
  );
  if (presetModel) {
    return presetModel;
  }
  if (
    status.preferredModel &&
    isAutomaticGeneralModel(status.preferredModel) &&
    isGenerationModelAvailable(status.preferredModel, status)
  ) {
    return status.preferredModel;
  }
  return status.models.find((model) =>
    model.canGenerate && isAutomaticGeneralModel(model.name)
  )?.name ?? null;
}

export function selectRoutingModelId(
  selectedModelId: string | null | undefined,
  status: LocalModelStatus,
  preset: LocalIntelligencePreset = "precision",
): string | null {
  if (
    selectedModelId &&
    isSelectableRoutingModelId(selectedModelId) &&
    isGenerationModelAvailable(selectedModelId, status)
  ) {
    return selectedModelId;
  }
  if (!status.reachable) {
    return selectedModelId && isSelectableRoutingModelId(selectedModelId)
      ? selectedModelId
      : null;
  }

  const specialistModel = firstAvailableModel(
    LOCAL_INTELLIGENCE_PRESETS[preset].routingModelIds,
    status,
  );
  if (specialistModel) {
    return specialistModel;
  }

  // No unqualified general model is selected automatically for routing. A
  // general generation model can still be an explicit manual override.
  return null;
}

function firstAvailableModel(modelIds: readonly string[], status: LocalModelStatus) {
  return modelIds.find((modelId) => isGenerationModelAvailable(modelId, status)) ?? null;
}

function isAutomaticGeneralModel(modelId: string) {
  // Specialist tags are opt-in only unless they are explicitly allowlisted by
  // a preset above. This prevents pilot, base, alignment, and rejected
  // quantization tags from silently becoming an automatic drafting fallback.
  return !modelId.startsWith("seemless-router:")
    && !modelId.startsWith("seemless-email-assessor:");
}

export function isSelectableRoutingModelId(modelId: string) {
  if (!modelId.startsWith("seemless-router:")) {
    return true;
  }

  return Object.values(LOCAL_INTELLIGENCE_PRESETS).some((preset) =>
    preset.routingModelIds.some((candidate) => candidate === modelId)
  );
}

function isGenerationModelAvailable(modelId: string, status: LocalModelStatus) {
  return status.models.some((model) => model.name === modelId && model.canGenerate);
}
