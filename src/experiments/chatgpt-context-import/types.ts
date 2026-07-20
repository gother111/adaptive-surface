export const CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION = 1 as const;
export const MAX_CONTEXT_PASSPORT_CARDS = 24;

export type ChatGptContextCategory =
  | "identity"
  | "preference"
  | "working-style"
  | "project"
  | "goal"
  | "decision"
  | "reference";

export type ChatGptCandidateOrigin =
  | "conversation-user"
  | "conversation-assistant"
  | "memory-summary";

export interface ChatGptContextProvenance {
  provider: "chatgpt";
  sourceLabel: string;
  conversationTitle: string | null;
  occurredAt: string | null;
  authorRole: "user" | "assistant";
}

export interface ChatGptContextCandidate {
  id: string;
  category: ChatGptContextCategory;
  statement: string;
  origin: ChatGptCandidateOrigin;
  confidence: "explicit" | "likely" | "reference";
  selectedByDefault: boolean;
  provenance: ChatGptContextProvenance;
}

export interface ChatGptImportSummary {
  sourceFormat: "export-zip" | "conversations-json" | "memory-summary" | "combined";
  conversationCount: number;
  messagesScanned: number;
  userMessagesSeen: number;
  assistantMessagesSeen: number;
  skippedMessages: number;
  truncated: boolean;
}

export interface ChatGptImportInspection {
  schemaVersion: typeof CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION;
  candidates: ChatGptContextCandidate[];
  summary: ChatGptImportSummary;
  warnings: string[];
}

export interface ContextPassportCard {
  id: string;
  category: Exclude<ChatGptContextCategory, "reference"> | "other";
  statement: string;
  provenance: ChatGptContextProvenance;
}

export interface ChatGptContextPassport {
  schemaVersion: typeof CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION;
  id: string;
  activatedAt: string;
  cards: ContextPassportCard[];
  sourceSummary: Pick<
    ChatGptImportSummary,
    "sourceFormat" | "conversationCount" | "messagesScanned" | "truncated"
  >;
}

export type ContextPassportDemoIntent = "focus" | "collaboration" | "remember";

export interface ContextPassportDemonstration {
  title: string;
  explanation: string;
  cards: ContextPassportCard[];
}
