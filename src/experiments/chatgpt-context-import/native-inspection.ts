import { invoke } from "@tauri-apps/api/core";
import {
  CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION,
  type ChatGptContextCandidate,
  type ChatGptContextCategory,
  type ChatGptImportInspection,
} from "./types";

type NativeCategory =
  | "identity"
  | "preference"
  | "workingStyle"
  | "project"
  | "goal"
  | "decision";

interface NativeChatGptCandidate {
  id: string;
  conversationOrdinal: number;
  conversationTitle?: string | null;
  messageOrdinal: number;
  createdAtUnixSeconds?: number | null;
  category: NativeCategory;
  confidence: "explicit" | "likely";
  content: string;
  sourceRole: "user";
  eligibleForMemory: true;
  treatment: "untrustedReviewOnly";
}

interface NativeChatGptAssistantReference {
  id: string;
  conversationOrdinal: number;
  conversationTitle?: string | null;
  messageOrdinal: number;
  createdAtUnixSeconds?: number | null;
  content: string;
  sourceRole: "assistant";
  eligibleForMemory: false;
  treatment: "untrustedReferenceOnly";
}

interface NativeChatGptInspectionResponse {
  schemaVersion: 1;
  provider: "chatgpt";
  sourceFormat: "exportZip" | "conversationsJson";
  inspectedFileCount: number;
  conversationCount: number;
  messagesScanned: number;
  userMessagesSeen: number;
  assistantMessagesSeen: number;
  skippedMessages: number;
  truncated: boolean;
  candidates: NativeChatGptCandidate[];
  assistantReferences: NativeChatGptAssistantReference[];
  warnings: Array<{ code: string; count: number }>;
  limits: unknown;
}

export async function chooseAndInspectNativeChatGptContextExport(): Promise<ChatGptImportInspection | null> {
  const response = await invoke<NativeChatGptInspectionResponse | null>(
    "choose_and_inspect_chatgpt_context_export",
  );
  return response ? normalizeNativeInspection(response) : null;
}

export function normalizeNativeInspection(
  response: NativeChatGptInspectionResponse,
): ChatGptImportInspection {
  if (response.schemaVersion !== CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION || response.provider !== "chatgpt") {
    throw new Error("The ChatGPT export inspector returned an unsupported response.");
  }

  const userCandidates = response.candidates
    .filter((candidate) => candidate.sourceRole === "user" && candidate.eligibleForMemory)
    .map(normalizeUserCandidate);
  const assistantReferences = response.assistantReferences
    .filter((candidate) => candidate.sourceRole === "assistant" && !candidate.eligibleForMemory)
    .map(normalizeAssistantReference);

  return {
    schemaVersion: CHATGPT_CONTEXT_IMPORT_SCHEMA_VERSION,
    candidates: [...userCandidates, ...assistantReferences],
    summary: {
      sourceFormat: response.sourceFormat === "exportZip" ? "export-zip" : "conversations-json",
      conversationCount: response.conversationCount,
      messagesScanned: response.messagesScanned,
      userMessagesSeen: response.userMessagesSeen,
      assistantMessagesSeen: response.assistantMessagesSeen,
      skippedMessages: response.skippedMessages,
      truncated: response.truncated,
    },
    warnings: response.warnings.map(formatNativeWarning),
  };
}

function formatNativeWarning(warning: { code: string; count: number }): string {
  const count = Math.max(0, Math.trunc(warning.count));
  switch (warning.code) {
    case "conversationLimitReached":
      return `The bounded conversation limit was reached (${count.toLocaleString()} records omitted).`;
    case "messageLimitReached":
      return `The bounded message limit was reached (${count.toLocaleString()} records omitted).`;
    case "malformedConversation":
      return `${count.toLocaleString()} malformed ${count === 1 ? "conversation was" : "conversations were"} skipped.`;
    case "unsupportedArchiveEntry":
      return `${count.toLocaleString()} unsupported archive ${count === 1 ? "entry was" : "entries were"} ignored.`;
    default:
      return `${count.toLocaleString()} export ${count === 1 ? "record was" : "records were"} skipped by the safe importer.`;
  }
}

function normalizeUserCandidate(candidate: NativeChatGptCandidate): ChatGptContextCandidate {
  return {
    id: candidate.id,
    category: normalizeCategory(candidate.category),
    statement: candidate.content,
    origin: "conversation-user",
    confidence: candidate.confidence,
    selectedByDefault: true,
    provenance: {
      provider: "chatgpt",
      sourceLabel: "ChatGPT export · you wrote",
      conversationTitle: candidate.conversationTitle?.trim() || null,
      occurredAt: unixSecondsToIso(candidate.createdAtUnixSeconds),
      authorRole: "user",
    },
  };
}

function normalizeAssistantReference(candidate: NativeChatGptAssistantReference): ChatGptContextCandidate {
  return {
    id: candidate.id,
    category: "reference",
    statement: candidate.content,
    origin: "conversation-assistant",
    confidence: "reference",
    selectedByDefault: false,
    provenance: {
      provider: "chatgpt",
      sourceLabel: "ChatGPT export · assistant reference",
      conversationTitle: candidate.conversationTitle?.trim() || null,
      occurredAt: unixSecondsToIso(candidate.createdAtUnixSeconds),
      authorRole: "assistant",
    },
  };
}

function normalizeCategory(category: NativeCategory): Exclude<ChatGptContextCategory, "reference"> {
  return category === "workingStyle" ? "working-style" : category;
}

function unixSecondsToIso(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const date = new Date(value * 1_000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
