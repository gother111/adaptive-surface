import type { MailboxRole } from "@/types/context";
import { resolveSpokenDateWindow } from "@/lib/spoken-datetime";
import { resolveMailTopic, type MailTopicId } from "@/local-context/mail-topic-lexicon";
import { findUnsupportedMailTimeScope } from "@/email-intelligence/daily-mail-intent";

const MAIL_NOUN_PATTERN = "(?:e-?mails?|mails?)";
const MAILBOX_LOCATION_PATTERN = [
  MAIL_NOUN_PATTERN,
  "inbox",
  "(?:junk|spam)(?:\\s+(?:mail|folder|mailbox))?",
  "trash(?:\\s+(?:mail|folder|mailbox))?",
  "archive(?:d)?(?:\\s+(?:mail|e-?mails?|folder|mailbox))?",
  "sent(?:\\s+(?:mail|e-?mails?|items|folder|mailbox))",
].join("|");
const MAIL_CONTEXT = new RegExp(`\\b(?:${MAILBOX_LOCATION_PATTERN})\\b`, "i");
const MAIL_SEARCH_CUE = /\b(?:search|find|look for|show|list|check|anything|any|what|which|where|is there|are there|do i have|have i|have i got|did i receive|did i get)\b/i;
const MAIL_TIME_CONTEXT = /\b(?:e-?mails?|mails?|inbox|junk|spam|trash|archive|sent|messages?|mejl(?:en|et)?|e-post(?:en)?|inkorg(?:en)?|skräppost(?:en)?|papperskorg(?:en)?)\b/i;
const EXPLICIT_MAIL_TIME_SEARCH_CUE = /\b(?:search|find|look for|show|list|check|anything|is there|are there|do i have|have i|have i got|did i receive|did i get|summari[sz]e|summary|digest|briefing|snapshot|review|recap|categorize|categorise|classify|triage|audit|dashboard|overview|sammanfatta|summera|granska|kategorisera|överblick|översikt|sammanfattning|summering|genomgång)\b|\b(?:what|which|where|vad|vilka)\b[^.!?]{0,48}\b(?:e-?mails?|mails?|inbox|junk|spam|trash|archive|sent|messages?|mejl|e-post|inkorg|skräppost|papperskorg)\b/i;
const MAIL_MUTATION_VERB_PATTERN = [
  "send(?:s|ing)?",
  "forward(?:s|ed|ing)?",
  "repl(?:y|ies|ied|ying)",
  "delet(?:e|es|ed|ing)",
  "archiv(?:e|es|ed|ing)",
  "mov(?:e|es|ed|ing)",
  "label(?:s|ed|ing)?",
  "unsubscrib(?:e|es|ed|ing)",
  "block(?:s|ed|ing)?",
  "attach(?:es|ed|ing)?",
  "star(?:s|red|ring)?",
  "flag(?:s|ged|ging)?",
  "trash(?:es|ed|ing)?",
  "clear(?:s|ed|ing)?(?:\\s+out)?",
  "mut(?:e|es|ed|ing)",
  "snooz(?:e|es|ed|ing)",
  "mark(?:s|ed|ing)?(?:\\s+(?:it|them|these|those|the\\s+(?:messages?|e-?mails?|mails?)))?\\s+(?:as\\s+)?(?:read|unread|junk|spam|important)",
].join("|");
const EXPLICIT_MAIL_MUTATION = new RegExp(
  `(?:^(?:(?:please|kindly)\\s+)?(?:(?:can|could|would|will)\\s+you\\s+)?|\\b(?:and|then|also)\\s+(?:please\\s+)?|[.!?;,:]\\s*(?:please\\s+)?|\\bplease\\s+|\\b(?:should|can|could|would)\\s+i\\s+|\\bto\\s+)(?:${MAIL_MUTATION_VERB_PATTERN})\\b`,
  "i",
);
const DRAFT_OR_EDIT_REQUEST = new RegExp(
  `(?:^(?:please\\s+)?(?:(?:can|could|would)\\s+you\\s+)?(?:draft|write|compose|make|change|keep|use|edit|rewrite|revise|reword|shorten|lengthen|expand|polish)\\b.*\\b(?:${MAIL_NOUN_PATTERN}|messages?|draft|reply)\\b|\\b(?:should|can|could|would)\\s+i\\s+(?:write|say|change|edit|rewrite|reply)\\b.*\\b(?:${MAIL_NOUN_PATTERN}|messages?|draft|reply)\\b)`,
  "i",
);
const COMPETING_SOURCE_PATTERN = "(?:gmail|google mail|outlook|slack|microsoft teams|teams|imessage|apple messages|messages app|sms|text messages?)";
const COMPETING_SOURCE_CONTEXT = new RegExp(
  `\\b(?:search|check|look\\s+(?:through|in)|find\\s+things?\\s+in)\\s+(?:my\\s+|the\\s+)?${COMPETING_SOURCE_PATTERN}\\b|\\b(?:in|across|inside|within|through|on)\\s+(?:my\\s+|the\\s+)?${COMPETING_SOURCE_PATTERN}\\b|\\b${COMPETING_SOURCE_PATTERN}\\s+(?:inbox|messages?|history|mailbox|mail|e-?mails?)\\b`,
  "i",
);
const QUERY_EMBEDS_COMPETING_SOURCE = new RegExp(
  `\\b(?:in|across|inside|within|through|on)\\s+(?:my\\s+|the\\s+)?${COMPETING_SOURCE_PATTERN}\\b`,
  "i",
);
const UNSUPPORTED_TIME_SCOPE = /\b(?:today|yesterday|tomorrow|tonight)\b|\b(?:last|this|previous|next|past)\s+(?:day|week|month|quarter|year|weekend)\b|\b(?:last|past)\s+\d+\s+(?:hours?|days?|weeks?|months?|years?)\b|\b(?:since|before|after|between)\b/i;
const UNRESOLVED_REFERENCE_QUERY = /^(?:it|this|that|them|these|those|the meeting|my meeting|the project|my project)$/i;
const MAX_MAIL_SEARCH_QUERY_LENGTH = 256;

export const ALL_MAIL_SEARCH_ROLES: MailboxRole[] = ["inbox", "junk", "trash", "archive", "sent", "other"];
export const RECEIVED_MAIL_SEARCH_ROLES: MailboxRole[] = ["inbox", "junk", "trash", "archive", "other"];

export interface MailSearchIntent {
  query: string;
  mailboxRoles: MailboxRole[];
  reasonCode: "mail_subject_sender_query";
}

export interface MailTopicSearchIntent {
  topic: MailTopicId;
  matchedPhrase: string;
  mailboxRoles: MailboxRole[];
  sinceReceivedAtSeconds: number;
  beforeReceivedAtSeconds: number;
  windowLabel: "today" | "yesterday";
  excludeSent: true;
  reasonCode: "mail_topic_received_window";
}

export interface UnsupportedMailTimeScope {
  matchedScope: string;
  reasonCode: "mail_search_unsupported_time_scope";
}

export function extractMailTopicSearchIntent(
  utterance: string,
  now: Date = new Date(),
): MailTopicSearchIntent | null {
  const text = utterance.replace(/\s+/g, " ").trim();
  if (
    !text
    || !MAIL_CONTEXT.test(text)
    || !MAIL_SEARCH_CUE.test(text)
    || EXPLICIT_MAIL_MUTATION.test(text)
    || DRAFT_OR_EDIT_REQUEST.test(text)
  ) return null;

  const topic = resolveMailTopic(text);
  const window = resolveSpokenDateWindow(text, now);
  if (!topic || (window?.label !== "today" && window?.label !== "yesterday")) return null;

  return {
    topic: topic.topicId,
    matchedPhrase: topic.matchedPhrase,
    mailboxRoles: [...RECEIVED_MAIL_SEARCH_ROLES],
    sinceReceivedAtSeconds: Math.floor(window.start / 1_000),
    beforeReceivedAtSeconds: Math.floor(window.end / 1_000),
    windowLabel: window.label,
    excludeSent: true,
    reasonCode: "mail_topic_received_window",
  };
}

export function extractUnsupportedMailTimeScope(
  utterance: string,
): UnsupportedMailTimeScope | null {
  const text = utterance.replace(/\s+/g, " ").trim();
  if (!text || !MAIL_TIME_CONTEXT.test(text) || !EXPLICIT_MAIL_TIME_SEARCH_CUE.test(text)) return null;
  const matchedScope = findUnsupportedMailTimeScope(text);
  return matchedScope
    ? {
        matchedScope,
        reasonCode: "mail_search_unsupported_time_scope",
      }
    : null;
}

/**
 * Extracts a bounded metadata query from common natural Mail-search wording.
 * Mutating wording deliberately stays in the existing fail-closed guards.
 */
export function extractMailSearchIntent(utterance: string): MailSearchIntent | null {
  const text = utterance.replace(/\s+/g, " ").trim();
  if (
    !text ||
    !MAIL_CONTEXT.test(text) ||
    !MAIL_SEARCH_CUE.test(text) ||
    EXPLICIT_MAIL_MUTATION.test(text) ||
    DRAFT_OR_EDIT_REQUEST.test(text) ||
    UNSUPPORTED_TIME_SCOPE.test(text)
  ) return null;

  const patterns = [
    new RegExp(
      `\\b(?:find|search(?:\\s+for)?|look\\s+for|check\\s+for)\\s+(.+?)\\s+\\b(?:in|across|inside|within)\\s+(?:my\\s+|the\\s+)?(?:${MAILBOX_LOCATION_PATTERN})\\b`,
      "i",
    ),
    new RegExp(
      `\\b(?:about|regarding|related\\s+to|from|on)\\s+(.+?)\\s+\\b(?:in|across|inside|within)\\s+(?:my\\s+|the\\s+)?(?:${MAILBOX_LOCATION_PATTERN})\\b`,
      "i",
    ),
    new RegExp(
      `\\b(?:${MAILBOX_LOCATION_PATTERN})\\b[^.!?]{0,48}?\\b(?:about|mention(?:s|ed|ing)?|regarding|related\\s+to|for|from)\\s+(.+)$`,
      "i",
    ),
    new RegExp(
      `\\b(?:find|search\\s+for|look\\s+for)\\s+(.+?)\\s+(?:${MAIL_NOUN_PATTERN})\\b`,
      "i",
    ),
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    const candidate = match?.[1];
    const query = candidate ? cleanMailSearchQuery(candidate) : "";
    if (!query || Array.from(query).length > MAX_MAIL_SEARCH_QUERY_LENGTH) continue;
    if (UNRESOLVED_REFERENCE_QUERY.test(query)) continue;
    if (Array.from(query).some((character) => /[\u0000-\u001f\u007f]/.test(character))) continue;
    const scopeContext = match && candidate ? withoutCapturedQuery(text, match, candidate) : text;
    if (COMPETING_SOURCE_CONTEXT.test(scopeContext) || QUERY_EMBEDS_COMPETING_SOURCE.test(candidate ?? "")) continue;
    return {
      query,
      mailboxRoles: inferMailboxRoles(scopeContext),
      reasonCode: "mail_subject_sender_query",
    };
  }

  return null;
}

function withoutCapturedQuery(text: string, match: RegExpExecArray, candidate: string) {
  const relativeStart = match[0].lastIndexOf(candidate);
  if (relativeStart < 0) return text;
  const start = match.index + relativeStart;
  return `${text.slice(0, start)} ${text.slice(start + candidate.length)}`.replace(/\s+/g, " ").trim();
}

function inferMailboxRoles(text: string): MailboxRole[] {
  const scopedRoles: MailboxRole[] = [];
  const add = (role: MailboxRole, pattern: RegExp) => {
    if (pattern.test(text)) scopedRoles.push(role);
  };

  add("inbox", /\binbox\b/i);
  add("junk", /\b(?:in|across|inside|within|search|check)\s+(?:my\s+|the\s+)?(?:junk|spam)\b|\b(?:junk|spam)\s+(?:mail|e-?mails?|folder|mailbox)\b/i);
  add("trash", /\b(?:in|across|inside|within|search|check)\s+(?:my\s+|the\s+)?trash\b|\btrash\s+(?:mail|e-?mails?|folder|mailbox)\b/i);
  add("archive", /\b(?:in|across|inside|within|search|check)\s+(?:my\s+|the\s+)?archive(?:d)?\b|\barchive(?:d)?\s+(?:mail|e-?mails?|folder|mailbox)\b/i);
  add("sent", /\b(?:in|across|inside|within|search|check)\s+(?:my\s+|the\s+)?sent(?:\s+(?:mail|e-?mails?|folder|items|mailbox))?\b|\bsent\s+(?:mail|e-?mails?|folder|items|mailbox)\b/i);

  return scopedRoles.length ? Array.from(new Set(scopedRoles)) : [...ALL_MAIL_SEARCH_ROLES];
}

function cleanMailSearchQuery(value: string) {
  return value
    .replace(/[?!.,;:]+$/g, "")
    .replace(
      new RegExp(`\\s+\\b(?:in|across|inside|within)\\s+(?:my\\s+|the\\s+)?(?:${MAILBOX_LOCATION_PATTERN})\\b$`, "i"),
      "",
    )
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
