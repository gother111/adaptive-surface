import type { MailboxRole } from "@/types/context";

export const DAILY_MAILBOX_ROLES = [
  "inbox",
  "junk",
  "trash",
] as const satisfies readonly MailboxRole[];

export type DailyMailPresentationMode = "command_center" | "detailed";
export type DailyMailComparisonMode = "action_groups" | null;

export interface DailyMailTriageIntentV1 {
  schema: "seemless.daily_mail_triage_intent.v1";
  kind: "daily_mail_triage";
  source: "apple_mail";
  requestedAtMs: number;
  window: {
    kind: "local_calendar_day";
    label: "today";
    localDate: string;
    timeZone: string;
    sinceReceivedAtSeconds: number;
    beforeReceivedAtSeconds: number;
  };
  accountScope: "all_configured";
  mailboxRoles: ["inbox", "junk", "trash"];
  includeBodies: true;
  presentationMode: DailyMailPresentationMode;
  comparisonMode: DailyMailComparisonMode;
  maxPrimaryActions: 6;
  readOnly: true;
  grounding: {
    source: "utterance" | "active_mail_surface";
    matchedCue: string;
  };
}

export interface ExtractDailyMailTriageIntentOptions {
  now?: Date;
  activeSurfaceKind?: string | null;
  /**
   * A guarded local-model normalization may supply a semantic cue, but it may
   * never supply Mail grounding, a time window, or authority for a mutation.
   */
  semanticHint?: string | null;
}

const ACTIVE_MAIL_SURFACE_KINDS = new Set([
  "email_dashboard",
  "email_list",
  "email_detail",
]);

const MAIL_SOURCE_PATTERN =
  /(?:^|[^\p{L}\p{N}_])(?:e-?mails?|mails?|mailen|mailöversikt|inbox(?:es)?|inboxen|junk(?:\s+(?:mail|folder|mailbox))?|spam(?:\s+(?:mail|folder|mailbox))?|trash(?:\s+(?:mail|folder|mailbox))?|deleted\s+messages?|mejl(?:en|et)?|mejlbild|e-post(?:en)?|inkorg(?:en|ar|arna|söversikt)?|skräppost(?:en)?|papperskorg(?:en)?)(?=$|[^\p{L}\p{N}_])/iu;

const COMPETING_SOURCE_PATTERN =
  /(?:^|[^\p{L}\p{N}_])(?:calendar|calendars|calendar\s+app|apple\s+calendar|kalender(?:n)?|gmail|google\s+mail|outlook|slack|microsoft\s+teams|teams|i-?message|messages\s+app|apple\s+messages|sms|text\s+messages?|whats-?app|signal|discord)(?=$|[^\p{L}\p{N}_])/iu;

const TODAY_PHRASE_PATTERN =
  /\b(?:today's|today|idag|i\s+dag|dagens)\b/giu;

const NON_TODAY_WINDOW_PATTERN =
  /\b(?:yesterday|tomorrow|tonight|igår|i\s+går|imorgon|i\s+morgon)\b|\b(?:last|past|previous|next|this)\s+(?:day|week|month|quarter|year|weekend)\b|\b(?:förra|föregående|nästa|denna|den\s+här)\s+(?:dagen|veckan|månaden|kvartalet|året|helgen)\b|\b(?:last|past)\s+\d{1,3}\s+(?:hours?|days?|weeks?|months?)\b|\b(?:de\s+)?senaste\s+\d{1,3}\s+(?:timm(?:e|ar|arna)|dag(?:en|ar|arna)|veck(?:a|or|orna)|månad(?:en|er|erna))\b|\b(?:since|before|after|between)\s+(?:then|now)\b|\b(?:före|efter|mellan)\s+(?:då|nu)\b/iu;

// A daily command center must never steal a single-message read/review route.
// Keep the pattern narrow enough that collective wording such as "today's
// email" still means the user's Mail stream rather than one selected message.
const SINGLE_MESSAGE_PATTERN =
  /\b(?:summari[sz]e|review|read|open|explain|analy[sz]e|sammanfatta|summera|granska|läs|öppna|förklara|analysera)\s+(?:(?:the|my|this|that|current|selected|open|latest|newest|most\s+recent|important|urgent|unread|new|an?|one|detta|det|det\s+här|det\s+där|aktuella?|valda?|öppna?|senaste|nyaste|viktiga?|brådskande|olästa?|nya?|mitt|ett|en)\s+){0,4}(?:e-?mail|message|mejl(?:et)?|e-postmeddelande(?:t)?|meddelande(?:t)?)\b|\b(?:the|my|this|that|current|selected|open|latest|newest|most\s+recent|detta|det\s+här|det\s+där|mitt|aktuella?|valda?|öppna?|senaste|nyaste)\s+(?:e-?mail|message|mejl(?:et)?|e-postmeddelande(?:t)?|meddelande(?:t)?)\s+(?:from|by|about|från|av|om)\b/iu;

const PARTIAL_DAY_PATTERN =
  /\b(?:last\s+night|overnight|this\s+morning(?:'s)?|this\s+afternoon(?:'s)?|this\s+evening(?:'s)?|i\s+natt|över\s+natten|i\s+morse|i\s+förmiddags|i\s+eftermiddags|i\s+kväll)\b|\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b|\b(?:noon|midnight|lunch(?:time)?|middag|midnatt)\b/iu;

const UNSUPPORTED_RELATIVE_WINDOW_PATTERN =
  /\b(?:yesterday|tomorrow|tonight|last\s+night|overnight|igår|i\s+går|imorgon|i\s+morgon|ikväll|i\s+natt|över\s+natten)\b/iu;

const ENGLISH_DURATION_QUANTITY_PATTERN =
  "(?:(?:a\\s+)?couple(?:\\s+of)?|an?|few|several|\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
const ENGLISH_DURATION_UNIT_PATTERN =
  "(?:hours?|hrs?|days?|workdays?|weekdays?|weeks?|fortnights?|months?|quarters?|years?|weekends?)";
const ENGLISH_DURATION_MODIFIER_PATTERN = "(?:(?:calendar|business|working)\\s+)?";
const ENGLISH_WINDOW_DIRECTION_PATTERN =
  "(?:last|past|previous|next|this|current|coming|upcoming|following|forthcoming|rolling|trailing)";

const SWEDISH_DURATION_QUANTITY_PATTERN =
  "(?:ett\\s+par(?:\\s+av)?|några|flera|\\d{1,3}|en|ett|två|tre|fyra|fem|sex|sju|åtta|nio|tio|elva|tolv)";
const SWEDISH_DURATION_UNIT_PATTERN =
  "(?:tim(?:me|mar(?:na|s)?)|dag(?:en|ar(?:na|s)?)|vardag(?:en|ar(?:na|s)?)|arbetsdag(?:en|ar(?:na|s)?)|veck(?:a|or(?:na|s)?)|kalenderveck(?:a|or(?:na|s)?)|månad(?:en|er(?:na|s)?)|kvartal(?:et|s)?|år(?:et|s)?|helg(?:en|er(?:na|s)?))";
const SWEDISH_WINDOW_DIRECTION_PATTERN =
  "(?:senaste|förra|föregående|nästa|denna|den\\s+här|innevarande|kommande|nästkommande|rullande|släpande)";

const DURATION_DASH_PATTERN = "[-‐‑‒–—]";
const ENGLISH_BARE_DURATION_PATTERN =
  `(?:(?:an?\\s+)?${ENGLISH_DURATION_QUANTITY_PATTERN}\\s+${ENGLISH_DURATION_MODIFIER_PATTERN}${ENGLISH_DURATION_UNIT_PATTERN}|(?:an?\\s+)?${ENGLISH_DURATION_QUANTITY_PATTERN}${DURATION_DASH_PATTERN}${ENGLISH_DURATION_MODIFIER_PATTERN}${ENGLISH_DURATION_UNIT_PATTERN})`;
const SWEDISH_BARE_DURATION_PATTERN =
  `(?:${SWEDISH_DURATION_QUANTITY_PATTERN}\\s+${SWEDISH_DURATION_UNIT_PATTERN}|${SWEDISH_DURATION_QUANTITY_PATTERN}${DURATION_DASH_PATTERN}(?:tim(?:me|mars?)|dag(?:s|ars?)|veck(?:s|ors?)|månads|års))`;
const MAIL_DURATION_PRESENTATION_PATTERN =
  /\b(?:recap|dashboard|overview|triage|summary|digest|briefing|snapshot|audit|command\s+cent(?:er|re)|överblick|översikt|sammanfattning|summering|genomgång|sammanfatta|summera|kategorisera|triagera)\b/iu;
const MAIL_TOPIC_SEARCH_LEAD_PATTERN =
  /\b(?:find|search|show|list|check|look\s+for|sök|hitta|visa|lista)\b[^.!?]{0,72}(?:e-?mails?|mails?|inbox|mejl|e-post|inkorg)[^.!?]{0,24}\b(?:about|regarding|for|mention(?:s|ed|ing)?|om|angående|efter)\s+(?:(?:the|our|my|a|an|det|den|vår[at]?|mina?)\s+)?$/iu;
const MAIL_SEARCH_BEFORE_FOR_PATTERN =
  /\b(?:find|search|show|list|check|look\s+for|sök|hitta|visa|lista)\b[^.!?]{0,72}(?:e-?mails?|mails?|inbox|mejl|e-post|inkorg)[^.!?]{0,16}$/iu;

const ENGLISH_FOR_DURATION_PATTERN = new RegExp(
  `\\bfor\\s+(?:the\\s+)?(?:${ENGLISH_WINDOW_DIRECTION_PATTERN}\\s+)?${ENGLISH_DURATION_QUANTITY_PATTERN}\\s+${ENGLISH_DURATION_MODIFIER_PATTERN}${ENGLISH_DURATION_UNIT_PATTERN}\\b`,
  "iu",
);
const ENGLISH_FOR_HYPHENATED_DURATION_PATTERN = new RegExp(
  `\\bfor\\s+(?:the\\s+)?(?:${ENGLISH_WINDOW_DIRECTION_PATTERN}\\s+)?(?:an?\\s+)?${ENGLISH_DURATION_QUANTITY_PATTERN}${DURATION_DASH_PATTERN}${ENGLISH_DURATION_MODIFIER_PATTERN}${ENGLISH_DURATION_UNIT_PATTERN}\\b`,
  "iu",
);
const BARE_MAIL_DURATION_PATTERNS: RegExp[] = [
  new RegExp(`\\b${ENGLISH_BARE_DURATION_PATTERN}\\b`, "iu"),
  new RegExp(`\\b${SWEDISH_BARE_DURATION_PATTERN}\\b`, "iu"),
];

const UNSUPPORTED_DURATION_WINDOW_PATTERNS: RegExp[] = [
  new RegExp(
    `\\b(?:the\\s+)?${ENGLISH_WINDOW_DIRECTION_PATTERN}\\s+(?:${ENGLISH_DURATION_QUANTITY_PATTERN}\\s+${ENGLISH_DURATION_MODIFIER_PATTERN})?${ENGLISH_DURATION_UNIT_PATTERN}\\b`,
    "iu",
  ),
  new RegExp(
    `\\b(?:over|during|within|in)\\s+(?:the\\s+)?(?:${ENGLISH_WINDOW_DIRECTION_PATTERN}\\s+)?${ENGLISH_DURATION_QUANTITY_PATTERN}\\s+${ENGLISH_DURATION_MODIFIER_PATTERN}${ENGLISH_DURATION_UNIT_PATTERN}\\b`,
    "iu",
  ),
  new RegExp(
    `\\b(?:(?:the\\s+)?${ENGLISH_WINDOW_DIRECTION_PATTERN}|over|during|within|in)\\s+(?:the\\s+)?(?:an?\\s+)?${ENGLISH_DURATION_QUANTITY_PATTERN}${DURATION_DASH_PATTERN}${ENGLISH_DURATION_MODIFIER_PATTERN}${ENGLISH_DURATION_UNIT_PATTERN}\\b`,
    "iu",
  ),
  new RegExp(
    `\\b(?:the\\s+)?(?:day|week|fortnight|month|quarter|year|weekend)s?\\s+ahead\\b|\\b(?:day|week|month|quarter|year)[-\\s]+to[-\\s]+date\\b`,
    "iu",
  ),
  new RegExp(
    `\\b(?:de\\s+)?${SWEDISH_WINDOW_DIRECTION_PATTERN}\\s+(?:${SWEDISH_DURATION_QUANTITY_PATTERN}\\s+)?${SWEDISH_DURATION_UNIT_PATTERN}\\b`,
    "iu",
  ),
  new RegExp(
    `\\b(?:under|över|inom|i)\\s+(?:de\\s+)?(?:${SWEDISH_WINDOW_DIRECTION_PATTERN}\\s+)?${SWEDISH_DURATION_QUANTITY_PATTERN}\\s+${SWEDISH_DURATION_UNIT_PATTERN}\\b`,
    "iu",
  ),
  new RegExp(
    `\\b(?:(?:de\\s+)?${SWEDISH_WINDOW_DIRECTION_PATTERN}|under|över|inom|i)\\s+(?:de\\s+)?${SWEDISH_DURATION_QUANTITY_PATTERN}${DURATION_DASH_PATTERN}(?:tim(?:me|mars?)|dag(?:s|ars?)|veck(?:s|ors?)|månads|års)\\b`,
    "iu",
  ),
];

const MONTH_NAME_PATTERN =
  "(?:jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch|s)?|apr(?:il)?|may|maj|jun(?:e|i)?|jul(?:y|i)?|aug(?:ust|usti)?|sep(?:t(?:ember)?)?|okt(?:ober)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const ORDINAL_DAY_NAME_PATTERN =
  "(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty[-\\s]+first|twenty[-\\s]+second|twenty[-\\s]+third|twenty[-\\s]+fourth|twenty[-\\s]+fifth|twenty[-\\s]+sixth|twenty[-\\s]+seventh|twenty[-\\s]+eighth|twenty[-\\s]+ninth|thirtieth|thirty[-\\s]+first)";
const SWEDISH_ORDINAL_DAY_NAME_PATTERN =
  "(?:första|andra|tredje|fjärde|femte|sjätte|sjunde|åttonde|nionde|tionde|elfte|tolfte|trettonde|fjortonde|femtonde|sextonde|sjuttonde|artonde|nittonde|tjugonde|tjugoförsta|tjugoandra|tjugotredje|tjugofjärde|tjugofemte|tjugosjätte|tjugosjunde|tjugoåttonde|tjugonionde|trettionde|trettioförsta)";
const NUMERIC_DAY_PATTERN = "(?:\\d{1,2}(?:st|nd|rd|th|:e|:a)?)";
const NAMED_DAY_PATTERN =
  `(?:${NUMERIC_DAY_PATTERN}|${ORDINAL_DAY_NAME_PATTERN}|${SWEDISH_ORDINAL_DAY_NAME_PATTERN})`;
const ABBREVIATED_OR_FULL_YEAR_PATTERN = "(?:\\d{4}|['’]\\d{2})";
const DATE_PART_SEPARATOR_PATTERN = "(?:\\s*[-/.]\\s*|\\s+)";
const DATE_PUNCTUATION_SEPARATOR_PATTERN = "(?:\\s*[-/,]\\s*|\\s+)";
const WEEKDAY_PATTERN =
  "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|måndag|tisdag|onsdag|torsdag|fredag|lördag|söndag)";
const ABSOLUTE_DATE_PATTERNS: RegExp[] = [
  /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/iu,
  /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/iu,
  new RegExp(
    `\\b\\d{4}${DATE_PART_SEPARATOR_PATTERN}${MONTH_NAME_PATTERN}\\.?${DATE_PART_SEPARATOR_PATTERN}${NUMERIC_DAY_PATTERN}\\b`,
    "iu",
  ),
  new RegExp(
    `\\b${MONTH_NAME_PATTERN}\\.?${DATE_PUNCTUATION_SEPARATOR_PATTERN}(?:(?:the|den)\\s+)?${NAMED_DAY_PATTERN}(?:${DATE_PUNCTUATION_SEPARATOR_PATTERN}${ABBREVIATED_OR_FULL_YEAR_PATTERN})?\\b`,
    "iu",
  ),
  new RegExp(
    `\\b(?:(?:the|den)\\s+)?${NAMED_DAY_PATTERN}(?:\\s+of\\s+|${DATE_PART_SEPARATOR_PATTERN})${MONTH_NAME_PATTERN}\\.?(?:${DATE_PUNCTUATION_SEPARATOR_PATTERN}${ABBREVIATED_OR_FULL_YEAR_PATTERN})?\\b`,
    "iu",
  ),
  new RegExp(
    `\\b(?:this\\s+|next\\s+|last\\s+|denna\\s+|nästa\\s+|förra\\s+)?${WEEKDAY_PATTERN}(?:['’]s)?\\b`,
    "iu",
  ),
  /\b(?:on|for|from|dated|received(?:\s+on)?|på|för|från|daterad|mottagen(?:\s+den)?)\s+(?:the\s+|den\s+)?\d{1,2}(?:st|nd|rd|th|:e|:a)\b/iu,
];

const COMMAND_CENTER_CUES: RegExp[] = [
  /\b(?:inbox|email|mail)\s+(?:triage|dashboard|command\s+cent(?:er|re)|overview|snapshot|digest)\b/iu,
  /\b(?:triage|triaging|categorize|categorise|classify|classification|kategorisera|kategorisering|triagera)\b/iu,
  /\b(?:catch\s+me\s+up|bring\s+me\s+up\s+to\s+speed|brief\s+me|recap|kom\s+ikapp)\b/iu,
  /\b(?:what\s+happened|what\s+has\s+happened|what\s+did\s+i\s+miss|how\s+did\s+(?:my\s+)?inbox\s+shake\s+out|vad(?:\s+som)?\s+hände|vad\s+har\s+hänt|vad\s+missade\s+jag)\b/iu,
  /\b(?:what|which|vad|vilka)\b[^.!?]{0,56}\b(?:needs?|deserves?|requires?|behöver|kräver)\b[^.!?]{0,36}\b(?:my\s+attention|attention|uppmärksamhet)\b/iu,
  /\b(?:what\s+matters|what(?:'s|\s+is)\s+important|important\s+story|just\s+the\s+important|only\s+the\s+important|vad\s+är\s+viktigt|bara\s+det\s+viktiga|det\s+viktigaste)\b/iu,
  /\b(?:make\s+sense|help\s+me\s+understand|få\s+grepp\s+om|gör\b[^.!?]{0,48}\bbegriplig)\b/iu,
  /\b(?:quick|daily|visual|visuell|snabb|daglig)?\s*(?:overview|briefing|summary|digest|snapshot|recap|överblick|översikt|sammanfattning|summering|genomgång)\b/iu,
  /\b(?:summari[sz]e|visuali[sz]e|visually|sammanfatta|summera|visualisera|visuellt)\b/iu,
  /\b(?:at\s+a\s+glance|mail\s+picture|mejlbild|inkorgsöversikt)\b/iu,
  /\b(?:what(?:'s|\s+is)\s+in\s+(?:my\s+)?(?:mail|email|inbox)|what\s+(?:mail|email)\s+came\s+in|what\s+came\s+in|vad\s+kom\s+in)\b/iu,
  /\b(?:review|check|look\s+over|gå\s+igenom|granska)\b[^.!?]{0,48}\b(?:mail|email|inbox|mejl|e-post|inkorg)\b/iu,
];

// Comparison authority must come from the user's original wording. A model
// hint may choose command-center versus detailed presentation, but it may not
// turn an ordinary Mail summary into a ranked comparison.
const ACTION_GROUP_COMPARISON_CUES: RegExp[] = [
  /\bcompare\b[^.!?]{0,64}\b(?:mail\s+)?(?:action\s+groups?|review\s+candidates?|attention\s+items?)\b/iu,
  /\bcompare\b[^.!?]{0,72}\b(?:items?|messages?|emails?|mail)\b[^.!?]{0,48}\b(?:need(?:ing|s)?|deserv(?:e|es|ing)|requir(?:e|es|ing))\b[^.!?]{0,28}\b(?:my\s+)?attention\b/iu,
  /\bjämför\b[^.!?]{0,64}\b(?:mejlens?|mailens?|inkorgens?)?\s*(?:åtgärdsgrupper?|granskningskandidater?|uppmärksamhetsposter?)\b/iu,
];

const DETAILED_CUES: RegExp[] = [
  /\b(?:detailed|detail(?:ed)?\s+view|full\s+details?|drill[-\s]?down|detaljerad|detaljerat|alla\s+detaljer)\b/iu,
  /\b(?:inbox\s+navigator|audit|evidence|auditera|bevis|underlag)\b/iu,
  /\b(?:why|how|varför|hur)\b[^.!?]{0,72}\b(?:classified|categorized|categorised|kategoriserad|kategoriserades|bedömdes)\b/iu,
  /\b(?:each|every|varje)\s+(?:email|mail|message|mejl|meddelande)\b[^.!?]{0,64}\b(?:one\s+by\s+one|individually|row|evidence|reason|ett\s+i\s+taget|rad|underlag|anledning)\b/iu,
  /\b(?:show|list|visa|lista)\b[^.!?]{0,48}\b(?:every|each|varje)\b[^.!?]{0,36}\b(?:detail|reason|evidence|detalj|anledning|underlag)\b/iu,
];

const MUTATION_ACTION_PATTERN = [
  "send(?:s|ing)?",
  "draft(?:s|ed|ing)?",
  "compos(?:e|es|ed|ing)",
  "repl(?:y|ies|ied|ying)",
  "forward(?:s|ed|ing)?",
  "delet(?:e|es|ed|ing)",
  "archiv(?:e|es|ed|ing)",
  "mov(?:e|es|ed|ing)",
  "label(?:s|ed|ing)?",
  "unsubscrib(?:e|es|ed|ing)",
  "block(?:s|ed|ing)?",
  "attach(?:es|ed|ing)?",
  "star(?:s|red|ring)?",
  "flag(?:s|ged|ging)?",
  "trash(?:es|ed|ing)?\\s+(?:(?:the|these|those|all|my)\\s+)?(?:emails?|mail|messages?)",
  "clear(?:s|ed|ing)?(?:\\s+out)?",
  "mut(?:e|es|ed|ing)",
  "snooz(?:e|es|ed|ing)",
  "mark(?:s|ed|ing)?",
  "sort(?:s|ed|ing)?\\s+(?:(?:my|the|these|those|all)\\s+)?(?:inbox|mail|emails?|messages?)",
  "writ(?:e|es|ing|ten)\\s+(?:(?:an?|the)\\s+)?(?:email|mail|message|reply)",
  "writ(?:e|es|ing|ten)\\s+to",
  "skicka(?:r|de|t)?",
  "svara(?:r|de|t)?",
  "besvara(?:r|de|t)?",
  "vidarebefordra(?:r|de|t)?",
  "radera(?:r|de|t)?",
  "ta\\s+bort",
  "arkivera(?:r|de|t)?",
  "flytta(?:r|de|t)?",
  "etikettera(?:r|de|t)?",
  "avprenumerera(?:r|de|t)?",
  "blockera(?:r|de|t)?",
  "bifoga(?:r|de|t)?",
  "stjärnmarkera(?:r|de|t)?",
  "flagga(?:r|de|t)?",
  "släng(?:a|er|de|t)?",
  "töm(?:ma|mer|de|t)?",
  "rensa(?:r|de|t)?",
  "tysta(?:r|de|t)?",
  "snooza(?:r|de|t)?",
  "markera(?:r|de|t)?",
  "sortera(?:r|de|t)?\\s+(?:(?:min|mina|den|de|alla)\\s+)?(?:inkorg|mail|mejl|meddelanden?)",
  "skriv(?:a|er|it)?\\s+(?:(?:ett|en|det)\\s+)?(?:mejl|mail|e-post|meddelande|svar)",
  "skriv(?:a|er|it)?\\s+till",
].join("|");

const LEADING_MUTATION_REQUEST = new RegExp(
  `^\\s*(?:(?:please|kindly|vänligen|snälla)\\s+)?(?:(?:(?:can|could|would|will)\\s+you|kan\\s+du|skulle\\s+du\\s+kunna)\\s+(?:please\\s+)?|(?:i\\s+(?:want|need|would\\s+like)\\s+(?:you\\s+)?to|jag\\s+vill\\s+(?:att\\s+du\\s+(?:ska\\s+)?)?|jag\\s+behöver\\s+att\\s+du)\\s+)?(?:${MUTATION_ACTION_PATTERN})(?=$|[^\\p{L}\\p{N}_])`,
  "iu",
);

const EMBEDDED_MUTATION_REQUEST = new RegExp(
  `\\b(?:(?:and(?:\\s+then)?|then|also|och(?:\\s+sedan)?|sedan|därefter|också|please|kindly|vänligen|snälla)\\s+(?:please\\s+)?|(?:can|could|would|will)\\s+you\\s+(?:please\\s+)?|kan\\s+du\\s+|skulle\\s+du\\s+kunna\\s+)(?:${MUTATION_ACTION_PATTERN})(?=$|[^\\p{L}\\p{N}_])`,
  "iu",
);

const FIRST_PERSON_MUTATION_REQUEST = new RegExp(
  `\\b(?:i\\s+(?:want|need|would\\s+like)\\s+(?:you\\s+)?to|should\\s+i|can\\s+i|could\\s+i|jag\\s+vill\\s+(?:att\\s+du\\s+(?:ska\\s+)?)?|jag\\s+behöver\\s+att\\s+du|bör\\s+jag|ska\\s+jag|kan\\s+jag)\\s+(?:${MUTATION_ACTION_PATTERN})(?=$|[^\\p{L}\\p{N}_])`,
  "iu",
);

/**
 * Detects explicit requests to mutate Mail or create/send Mail content. Past-
 * tense descriptions such as "What did Acme send me?" are intentionally not
 * treated as authority to send anything.
 */
export function isExplicitMailMutationRequest(utterance: string): boolean {
  const text = normalize(utterance);
  return LEADING_MUTATION_REQUEST.test(text)
    || EMBEDDED_MUTATION_REQUEST.test(text)
    || FIRST_PERSON_MUTATION_REQUEST.test(text);
}

export function hasExplicitCompetingMailSource(utterance: string): boolean {
  return COMPETING_SOURCE_PATTERN.test(normalize(utterance));
}

/**
 * Returns the first explicit time scope that cannot be represented by the
 * exact one-calendar-day Mail contract. Legacy routing uses the same matcher
 * so an unsupported range cannot be reinterpreted as an unbounded or latest-
 * message request.
 */
export function findUnsupportedMailTimeScope(utterance: string): string | null {
  const text = normalize(utterance);
  if (!text) return null;

  for (const pattern of [
    ...ABSOLUTE_DATE_PATTERNS,
    PARTIAL_DAY_PATTERN,
    UNSUPPORTED_RELATIVE_WINDOW_PATTERN,
    ...UNSUPPORTED_DURATION_WINDOW_PATTERNS,
  ]) {
    const match = pattern.exec(text);
    if (match?.[0]) return match[0];
  }

  for (const pattern of [
    ENGLISH_FOR_DURATION_PATTERN,
    ENGLISH_FOR_HYPHENATED_DURATION_PATTERN,
  ]) {
    const match = pattern.exec(text);
    if (!match?.[0]) continue;
    const prefix = text.slice(Math.max(0, match.index - 120), match.index);
    const isTopicSearch = MAIL_SEARCH_BEFORE_FOR_PATTERN.test(prefix)
      && !MAIL_DURATION_PRESENTATION_PATTERN.test(prefix);
    if (!isTopicSearch) return match[0];
  }

  const bareDuration = findBareMailDurationScope(text);
  if (bareDuration) return bareDuration;

  const withoutTodayPhrases = text.replace(TODAY_PHRASE_PATTERN, " ");
  return NON_TODAY_WINDOW_PATTERN.exec(withoutTodayPhrases)?.[0] ?? null;
}

function findBareMailDurationScope(text: string): string | null {
  for (const pattern of BARE_MAIL_DURATION_PATTERNS) {
    const match = pattern.exec(text);
    if (!match?.[0]) continue;
    const prefix = text.slice(Math.max(0, match.index - 120), match.index);
    if (MAIL_TOPIC_SEARCH_LEAD_PATTERN.test(prefix)) continue;
    const nearby = text.slice(
      Math.max(0, match.index - 72),
      Math.min(text.length, match.index + match[0].length + 72),
    );
    if (MAIL_SOURCE_PATTERN.test(nearby) && MAIL_DURATION_PRESENTATION_PATTERN.test(nearby)) {
      return match[0];
    }
  }
  return null;
}

/** Shared fail-closed exclusions for both daily and legacy Mail routing. */
export function hasUnsafeMailRouteWording(utterance: string): boolean {
  const text = normalize(utterance);
  return hasExplicitCompetingMailSource(text)
    || isExplicitMailMutationRequest(text)
    || SINGLE_MESSAGE_PATTERN.test(text)
    || findUnsupportedMailTimeScope(text) !== null;
}

export function extractDailyMailTriageIntent(
  utterance: string,
  options: ExtractDailyMailTriageIntentOptions = {},
): DailyMailTriageIntentV1 | null {
  const original = normalize(utterance);
  const now = options.now ? new Date(options.now.getTime()) : new Date();
  if (!original || Number.isNaN(now.getTime())) return null;
  if (hasUnsafeMailRouteWording(original)) return null;

  const explicitlyGrounded = MAIL_SOURCE_PATTERN.test(original);
  const activeSurfaceKind = options.activeSurfaceKind?.trim().toLowerCase() ?? "";
  const groundedByActiveSurface = ACTIVE_MAIL_SURFACE_KINDS.has(activeSurfaceKind);
  if (!explicitlyGrounded && !groundedByActiveSurface) return null;

  if (
    hasNonTodayWindow(original)
  ) return null;

  const semanticHint = normalize(options.semanticHint ?? "");
  const comparisonCue = findCue(original, ACTION_GROUP_COMPARISON_CUES);
  const detailedCue = findCue(original, DETAILED_CUES) ?? findCue(semanticHint, DETAILED_CUES);
  const commandCenterCue = comparisonCue
    ?? findCue(original, COMMAND_CENTER_CUES)
    ?? findCue(semanticHint, COMMAND_CENTER_CUES);
  if (!detailedCue && !commandCenterCue) return null;

  const comparisonMode: DailyMailComparisonMode = comparisonCue ? "action_groups" : null;
  const presentationMode: DailyMailPresentationMode = comparisonMode
    ? "command_center"
    : detailedCue
      ? "detailed"
      : "command_center";
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);

  return {
    schema: "seemless.daily_mail_triage_intent.v1",
    kind: "daily_mail_triage",
    source: "apple_mail",
    requestedAtMs: now.getTime(),
    window: {
      kind: "local_calendar_day",
      label: "today",
      localDate: formatLocalDate(start),
      timeZone: resolveLocalTimeZone(),
      sinceReceivedAtSeconds: Math.floor(start.getTime() / 1_000),
      beforeReceivedAtSeconds: Math.floor(end.getTime() / 1_000),
    },
    accountScope: "all_configured",
    mailboxRoles: [...DAILY_MAILBOX_ROLES],
    includeBodies: true,
    presentationMode,
    comparisonMode,
    maxPrimaryActions: 6,
    readOnly: true,
    grounding: {
      source: explicitlyGrounded ? "utterance" : "active_mail_surface",
      matchedCue: detailedCue ?? commandCenterCue ?? "daily mail triage",
    },
  };
}

function hasNonTodayWindow(value: string): boolean {
  const withoutTodayPhrases = value.replace(TODAY_PHRASE_PATTERN, " ");
  return NON_TODAY_WINDOW_PATTERN.test(withoutTodayPhrases);
}

function findCue(value: string, patterns: RegExp[]): string | null {
  if (!value) return null;
  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (match?.[0]) return match[0];
  }
  return null;
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function formatLocalDate(value: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function resolveLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "system-local";
  } catch {
    return "system-local";
  }
}
