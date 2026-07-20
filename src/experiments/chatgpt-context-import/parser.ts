import {
  CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION,
  MAX_CONTEXT_PASSPORT_CARDS,
  type ChatGptContextCandidate,
  type ChatGptContextCategory,
  type ChatGptContextPassport,
  type ChatGptImportInspection,
  type ChatGptImportSummary,
  type ContextPassportDemonstration,
  type ContextPassportDemoIntent,
} from "./types";

const MAX_USER_CANDIDATES = 18;
const MAX_ASSISTANT_REFERENCES = 4;
const MAX_MEMORY_SUMMARY_REFERENCES = 8;
const MAX_STATEMENT_LENGTH = 360;
export const MAX_BROWSER_JSON_BYTES = 32 * 1024 * 1024;
const MAX_CONVERSATIONS_SCANNED = 2_000;
const MAX_MAPPING_NODES_SCANNED = 100_000;
const MAX_NODES_PER_CONVERSATION = 4_096;
const MAX_MESSAGE_PARTS = 16;
const MAX_MESSAGE_PART_LENGTH = 20_000;
const MAX_MESSAGE_TEXT_LENGTH = 40_000;

interface ExportMessage {
  role: "user" | "assistant";
  text: string;
  conversationTitle: string | null;
  occurredAt: string | null;
  ordinal: number;
}

interface ScoredMessage extends ExportMessage {
  category: Exclude<ChatGptContextCategory, "reference">;
  score: number;
  explicit: boolean;
}

interface ConversationNodeSelection {
  nodes: Array<{ id: string; value: unknown }>;
  nodesScanned: number;
  truncated: boolean;
}

export interface EditableContextCandidate extends ChatGptContextCandidate {
  selected: boolean;
}

export function inspectChatGptConversationsJson(raw: string): ChatGptImportInspection {
  if (!isBrowserJsonWithinLimit(raw)) {
    throw new Error("This conversations.json is too large for the browser fallback. Use the Adaptive Surface desktop export picker instead.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("This file is not valid JSON. Choose conversations.json from your ChatGPT export.");
  }

  if (!Array.isArray(parsed)) {
    throw new Error("This does not look like ChatGPT conversations.json. Expected a list of conversations.");
  }

  const messages: ExportMessage[] = [];
  let skippedMessages = 0;
  let mappingNodesScanned = 0;
  let scanTruncated = parsed.length > MAX_CONVERSATIONS_SCANNED;

  parsed.slice(0, MAX_CONVERSATIONS_SCANNED).forEach((conversation, conversationIndex) => {
    const record = asRecord(conversation);
    if (!record) {
      return;
    }
    const title = typeof record.title === "string" ? cleanTitle(record.title) : null;
    const mapping = asRecord(record.mapping);
    if (!mapping) {
      return;
    }

    const selection = selectConversationNodes(
      record,
      mapping,
      Math.max(0, MAX_MAPPING_NODES_SCANNED - mappingNodesScanned),
    );
    mappingNodesScanned += selection.nodesScanned;
    scanTruncated ||= selection.truncated;

    selection.nodes.forEach(({ value: node }, nodeIndex) => {
      const message = asRecord(asRecord(node)?.message);
      const metadata = asRecord(message?.metadata);
      if (metadata?.is_visually_hidden_from_conversation === true) {
        skippedMessages += 1;
        return;
      }
      const author = asRecord(message?.author);
      const role = author?.role;
      if (role !== "user" && role !== "assistant") {
        if (message) skippedMessages += 1;
        return;
      }
      const text = extractMessageText(asRecord(message?.content));
      if (!text) {
        skippedMessages += 1;
        return;
      }
      messages.push({
        role,
        text,
        conversationTitle: title,
        occurredAt: unixSecondsToIso(message?.create_time),
        ordinal: conversationIndex * 100_000 + nodeIndex,
      });
    });
  });

  const userMessages = messages.filter((message) => message.role === "user");
  const assistantMessages = messages.filter((message) => message.role === "assistant");
  const userCandidates = selectUserCandidates(userMessages);
  const assistantReferences = selectAssistantReferences(assistantMessages, userCandidates.length);
  const candidates = [...userCandidates, ...assistantReferences];

  return {
    schemaVersion: CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION,
    candidates,
    summary: {
      sourceFormat: "conversations-json",
      conversationCount: Math.min(parsed.length, MAX_CONVERSATIONS_SCANNED),
      messagesScanned: messages.length,
      userMessagesSeen: userMessages.length,
      assistantMessagesSeen: assistantMessages.length,
      skippedMessages,
      truncated:
        scanTruncated ||
        userCandidates.length === MAX_USER_CANDIDATES ||
        assistantReferences.length === MAX_ASSISTANT_REFERENCES,
    },
    warnings: [
      ...(scanTruncated
        ? ["The browser fallback reached its bounded scan limit. Review is based on a safe sample of the export."]
        : []),
      ...(candidates.length
        ? []
        : ["No concise, memory-like statements were found. You can paste a ChatGPT Memory Summary instead."]),
    ],
  };
}

export function isBrowserJsonWithinLimit(
  raw: string,
  maxBytes = MAX_BROWSER_JSON_BYTES,
): boolean {
  return maxBytes >= 0 && !utf8ByteLengthExceeds(raw, maxBytes);
}

export function addMemorySummaryReferences(
  inspection: ChatGptImportInspection | null,
  memorySummary: string,
): ChatGptImportInspection {
  const summaryCandidates = splitStatements(memorySummary)
    .slice(0, MAX_MEMORY_SUMMARY_REFERENCES)
    .map((statement, index): ChatGptContextCandidate => ({
      id: `chatgpt-memory-summary-${stableHash(`${index}:${statement}`)}`,
      category: classifyStatement(statement),
      statement,
      origin: "memory-summary",
      confidence: "reference",
      selectedByDefault: false,
      provenance: {
        provider: "chatgpt",
        sourceLabel: "Pasted ChatGPT Memory Summary",
        conversationTitle: null,
        occurredAt: null,
        authorRole: "assistant",
      },
    }));

  if (!inspection) {
    return {
      schemaVersion: CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION,
      candidates: summaryCandidates,
      summary: {
        sourceFormat: "memory-summary",
        conversationCount: 0,
        messagesScanned: summaryCandidates.length,
        userMessagesSeen: 0,
        assistantMessagesSeen: summaryCandidates.length,
        skippedMessages: 0,
        truncated: splitStatements(memorySummary).length > MAX_MEMORY_SUMMARY_REFERENCES,
      },
      warnings: summaryCandidates.length
        ? ["ChatGPT Memory Summary items are references. Review and select them individually before activation."]
        : ["The pasted Memory Summary did not contain any reviewable statements."],
    };
  }

  if (!summaryCandidates.length) {
    return inspection;
  }

  return {
    ...inspection,
    candidates: deduplicateCandidates([...inspection.candidates, ...summaryCandidates]),
    summary: {
      ...inspection.summary,
      sourceFormat: "combined",
      messagesScanned: inspection.summary.messagesScanned + summaryCandidates.length,
      assistantMessagesSeen: inspection.summary.assistantMessagesSeen + summaryCandidates.length,
      truncated:
        inspection.summary.truncated ||
        splitStatements(memorySummary).length > MAX_MEMORY_SUMMARY_REFERENCES,
    },
    warnings: [
      ...inspection.warnings,
      "ChatGPT Memory Summary items are references. Review and select them individually before activation.",
    ],
  };
}

export function prepareCandidatesForReview(
  inspection: ChatGptImportInspection,
): EditableContextCandidate[] {
  let selectedCount = 0;
  return inspection.candidates.map((candidate) => ({
    ...candidate,
    selected: candidate.selectedByDefault && selectedCount++ < MAX_CONTEXT_PASSPORT_CARDS,
  }));
}

export function createContextPassport(
  candidates: readonly EditableContextCandidate[],
  summary: ChatGptImportSummary,
  activatedAt = new Date().toISOString(),
): ChatGptContextPassport {
  const cards = candidates
    .filter((candidate) => candidate.selected && candidate.statement.trim())
    .slice(0, MAX_CONTEXT_PASSPORT_CARDS)
    .map((candidate) => ({
      id: candidate.id,
      category: candidate.category === "reference" ? "other" as const : candidate.category,
      statement: normalizeWhitespace(candidate.statement).slice(0, MAX_STATEMENT_LENGTH),
      provenance: candidate.provenance,
    }));

  return {
    schemaVersion: CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION,
    id: `chatgpt-context-passport-${stableHash(`${activatedAt}:${cards.map((card) => card.id).join(":")}`)}`,
    activatedAt,
    cards,
    sourceSummary: {
      sourceFormat: summary.sourceFormat,
      conversationCount: summary.conversationCount,
      messagesScanned: summary.messagesScanned,
      truncated: summary.truncated,
    },
  };
}

export function demonstrateContextPassport(
  passport: ChatGptContextPassport,
  intent: ContextPassportDemoIntent,
): ContextPassportDemonstration {
  const categoryPreference: Record<ContextPassportDemoIntent, ChatGptContextPassport["cards"][number]["category"][]> = {
    focus: ["goal", "project", "decision"],
    collaboration: ["working-style", "preference"],
    remember: ["identity", "preference", "working-style", "project", "goal", "decision", "other"],
  };
  const preferred = categoryPreference[intent];
  const matching = passport.cards.filter((card) => preferred.includes(card.category));
  const cards = matching.slice(0, intent === "remember" ? 5 : 3);

  if (intent === "focus") {
    return {
      title: "A context-aware starting point",
      explanation: "Seemless could foreground these accepted goals and projects before asking you to repeat them.",
      cards,
    };
  }
  if (intent === "collaboration") {
    return {
      title: "How Seemless would adapt",
      explanation: "These accepted preferences could shape the structure and tone of future assistance.",
      cards,
    };
  }
  return {
    title: "What Seemless remembers this session",
    explanation: "Every item below was explicitly accepted and keeps its ChatGPT provenance.",
    cards,
  };
}

function selectUserCandidates(messages: ExportMessage[]): ChatGptContextCandidate[] {
  const scored: ScoredMessage[] = [];
  messages.forEach((message) => {
    splitStatements(message.text).forEach((statement, statementIndex) => {
      const assessment = scoreUserStatement(statement);
      if (assessment.score < 4) return;
      scored.push({
        ...message,
        text: statement,
        ordinal: message.ordinal + statementIndex,
        ...assessment,
      });
    });
  });

  scored.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    const dateOrder = (right.occurredAt ?? "").localeCompare(left.occurredAt ?? "");
    return dateOrder || right.ordinal - left.ordinal;
  });

  return deduplicateCandidates(scored.map((message) => ({
    id: `chatgpt-user-${stableHash(`${message.ordinal}:${message.text}`)}`,
    category: message.category,
    statement: message.text,
    origin: "conversation-user" as const,
    confidence: message.explicit ? "explicit" as const : "likely" as const,
    selectedByDefault: true,
    provenance: {
      provider: "chatgpt" as const,
      sourceLabel: "ChatGPT conversation",
      conversationTitle: message.conversationTitle,
      occurredAt: message.occurredAt,
      authorRole: "user" as const,
    },
  }))).slice(0, MAX_USER_CANDIDATES);
}

function selectAssistantReferences(
  messages: ExportMessage[],
  userCandidateCount: number,
): ChatGptContextCandidate[] {
  if (userCandidateCount === 0) return [];

  return deduplicateCandidates(messages
    .flatMap((message) => splitStatements(message.text).map((statement) => ({ ...message, text: statement })))
    .filter((message) => /\b(?:you prefer|your (?:goal|project|work|business)|you are|you work|based on what you|you(?:'ve| have) said)\b/i.test(message.text))
    .sort((left, right) => (right.occurredAt ?? "").localeCompare(left.occurredAt ?? ""))
    .map((message) => ({
      id: `chatgpt-assistant-${stableHash(`${message.ordinal}:${message.text}`)}`,
      category: "reference" as const,
      statement: message.text,
      origin: "conversation-assistant" as const,
      confidence: "reference" as const,
      selectedByDefault: false,
      provenance: {
        provider: "chatgpt" as const,
        sourceLabel: "ChatGPT assistant reference",
        conversationTitle: message.conversationTitle,
        occurredAt: message.occurredAt,
        authorRole: "assistant" as const,
      },
    }))).slice(0, MAX_ASSISTANT_REFERENCES);
}

function scoreUserStatement(statement: string): Pick<ScoredMessage, "category" | "score" | "explicit"> {
  const category = classifyStatement(statement);
  const hasFirstPerson = /\b(?:i|i'm|i’ve|i've|me|my|mine|we|our)\b/i.test(statement);
  const explicitPattern = /\b(?:i (?:am|live|work|use|need|want|prefer|like|love|hate|always|never|decided|chose)|i'm|i’ve|i've|my (?:name|goal|preference|project|business|work|priority)|we (?:are|use|need|want|decided|chose)|please (?:always|never))\b/i;
  const explicit = explicitPattern.test(statement);
  let score = explicit ? 5 : hasFirstPerson ? 2 : 0;
  score += 1;
  if (statement.length >= 18 && statement.length <= 260) score += 1;
  if (/^(?:can|could|would|what|when|where|why|how|is|are|do|does)\b/i.test(statement)) score -= 3;
  if (statement.endsWith("?") && !explicit) score -= 2;
  return { category, score, explicit };
}

function classifyStatement(statement: string): Exclude<ChatGptContextCategory, "reference"> {
  if (/\b(?:my name|i am|i'm|i live|i'm based|i am based|my role|i work as)\b/i.test(statement)) return "identity";
  if (/\b(?:working on|building|developing|my project|our project|my business|our business|this app|this product)\b/i.test(statement)) return "project";
  if (/\b(?:my goal|our goal|i want|we want|i need|we need|aim|trying to|priority|focus on)\b/i.test(statement)) return "goal";
  if (/\b(?:i decided|we decided|i chose|we chose|we will use|i will use|decision)\b/i.test(statement)) return "decision";
  if (/\b(?:please always|please never|keep it|be concise|be detailed|tone|format|workflow|how you should|work with me)\b/i.test(statement)) return "working-style";
  return "preference";
}

function splitStatements(value: string): string[] {
  const normalized = value.replace(/\r/g, "\n").trim();
  if (!normalized) return [];
  return normalized
    .split(/(?:\n+|(?<=[.!?])\s+(?=[A-Z0-9]))/u)
    .map((statement) => normalizeWhitespace(statement.replace(/^[-*•\d.)\s]+/u, "")))
    .filter((statement) => statement.length >= 8)
    .map((statement) => statement.slice(0, MAX_STATEMENT_LENGTH));
}

function selectConversationNodes(
  conversation: Record<string, unknown>,
  mapping: Record<string, unknown>,
  remainingNodeBudget: number,
): ConversationNodeSelection {
  if (remainingNodeBudget <= 0) {
    return { nodes: [], nodesScanned: 0, truncated: true };
  }

  if (typeof conversation.current_node === "string") {
    const selected: Array<{ id: string; value: unknown }> = [];
    const visited = new Set<string>();
    let next: string | null = conversation.current_node;

    while (next !== null) {
      if (
        selected.length >= MAX_NODES_PER_CONVERSATION ||
        selected.length >= remainingNodeBudget
      ) {
        return { nodes: [], nodesScanned: selected.length, truncated: true };
      }
      if (visited.has(next) || !Object.prototype.hasOwnProperty.call(mapping, next)) {
        return { nodes: [], nodesScanned: selected.length, truncated: false };
      }

      visited.add(next);
      const value: unknown = mapping[next];
      selected.push({ id: next, value });
      const parent: unknown = asRecord(value)?.parent;
      next = typeof parent === "string" ? parent : null;
    }

    selected.reverse();
    return { nodes: selected, nodesScanned: selected.length, truncated: false };
  }

  const nodeIds = Object.keys(mapping).sort(compareNodeIds);
  const selectedCount = Math.min(
    nodeIds.length,
    MAX_NODES_PER_CONVERSATION,
    remainingNodeBudget,
  );
  const nodes = nodeIds
    .slice(0, selectedCount)
    .map((id) => ({ id, value: mapping[id] }))
    .sort((left, right) => {
      const timestampOrder = nodeTimestamp(left.value) - nodeTimestamp(right.value);
      return timestampOrder || compareNodeIds(left.id, right.id);
    });

  return {
    nodes,
    nodesScanned: selectedCount,
    truncated: nodeIds.length > selectedCount,
  };
}

function nodeTimestamp(node: unknown): number {
  const createTime = asRecord(asRecord(node)?.message)?.create_time;
  return typeof createTime === "number" && Number.isFinite(createTime) && createTime >= 0
    ? createTime
    : 0;
}

function compareNodeIds(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function extractMessageText(content: Record<string, unknown> | null): string {
  const parts = content?.parts;
  if (!Array.isArray(parts)) return "";
  let text = "";
  for (const part of parts.slice(0, MAX_MESSAGE_PARTS)) {
    if (typeof part !== "string") continue;
    const remaining = MAX_MESSAGE_TEXT_LENGTH - text.length;
    if (remaining <= 0) break;
    const boundedPart = part.slice(0, Math.min(MAX_MESSAGE_PART_LENGTH, remaining));
    text += `${text ? "\n" : ""}${boundedPart}`;
  }
  return normalizeWhitespace(text);
}

function deduplicateCandidates(candidates: ChatGptContextCandidate[]): ChatGptContextCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = normalizeWhitespace(candidate.statement).toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function unixSecondsToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const date = new Date(value * 1_000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function cleanTitle(value: string): string | null {
  const title = normalizeWhitespace(value).slice(0, 120);
  return title || null;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function stableHash(value: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(36);
}

function utf8ByteLengthExceeds(value: string, limit: number): boolean {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else bytes += 3;
    if (bytes > limit) return true;
  }
  return false;
}
