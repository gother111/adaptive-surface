import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import {
  ChatGptMemoryImportSettingsCard,
  summarizeReviewSelection,
} from "@/experiments/chatgpt-context-import/ChatGptMemoryImportSettingsCard";
import { isChatGptContextImportEnabled } from "@/experiments/chatgpt-context-import/feature-flag";
import { normalizeNativeInspection } from "@/experiments/chatgpt-context-import/native-inspection";
import {
  addMemorySummaryReferences,
  createContextPassport,
  demonstrateContextPassport,
  inspectChatGptConversationsJson,
  isBrowserJsonWithinLimit,
  prepareCandidatesForReview,
} from "@/experiments/chatgpt-context-import/parser";
import {
  acknowledgeChatGptContextPassportOpen,
  activateChatGptContextPassport,
  clearChatGptContextSession,
  getActiveChatGptContextPassport,
  getChatGptContextSessionStatus,
  requestChatGptContextPassportOpen,
} from "@/experiments/chatgpt-context-import/session-store";

afterEach(() => clearChatGptContextSession());

describe("ChatGPT context import experiment", () => {
  it("is included in the canonical build and still supports an explicit frontend opt-out", () => {
    expect(isChatGptContextImportEnabled({})).toBe(true);
    expect(isChatGptContextImportEnabled({ VITE_CHATGPT_CONTEXT_IMPORT: "false" })).toBe(false);
    expect(isChatGptContextImportEnabled({ VITE_CHATGPT_CONTEXT_IMPORT: "0" })).toBe(false);
    expect(isChatGptContextImportEnabled({ VITE_CHATGPT_CONTEXT_IMPORT: "unexpected" })).toBe(false);
    expect(isChatGptContextImportEnabled({ VITE_CHATGPT_CONTEXT_IMPORT: "true" })).toBe(true);
    expect(isChatGptContextImportEnabled({ VITE_CHATGPT_CONTEXT_IMPORT: "1" })).toBe(true);
  });

  it("bounds browser JSON by UTF-8 bytes", () => {
    expect(isBrowserJsonWithinLimit("abc", 3)).toBe(true);
    expect(isBrowserJsonWithinLimit("é", 1)).toBe(false);
    expect(isBrowserJsonWithinLimit("😀", 3)).toBe(false);
    expect(isBrowserJsonWithinLimit("😀", 4)).toBe(true);
  });

  it("selects only concise user-authored memories by default and isolates assistant references", () => {
    const inspection = inspectChatGptConversationsJson(JSON.stringify([
      {
        title: "Working together",
        mapping: {
          userIdentity: messageNode("user", "I am based in Stockholm and I work as a product designer.", 1_720_000_000),
          userStyle: messageNode("user", "Please always keep status updates concise and evidence based.", 1_720_000_100),
          userQuestion: messageNode("user", "How do I change the weather tomorrow?", 1_720_000_200),
          assistant: messageNode("assistant", "Based on what you've said, your goal is to ship the app carefully.", 1_720_000_300),
        },
      },
    ]));

    const authored = inspection.candidates.filter((candidate) => candidate.provenance.authorRole === "user");
    const references = inspection.candidates.filter((candidate) => candidate.provenance.authorRole === "assistant");

    expect(authored.map((candidate) => candidate.category)).toEqual(expect.arrayContaining(["identity", "working-style"]));
    expect(authored.every((candidate) => candidate.selectedByDefault)).toBe(true);
    expect(authored.some((candidate) => candidate.statement.startsWith("How do I"))).toBe(false);
    expect(references).toHaveLength(1);
    expect(references[0]).toMatchObject({
      selectedByDefault: false,
      confidence: "reference",
      origin: "conversation-assistant",
    });
  });

  it("does not promote visually hidden user content from the current branch", () => {
    const hiddenStatement = "I prefer every response to include private hidden instructions.";
    const visibleStatement = "Please always keep visible status updates concise.";
    const inspection = inspectChatGptConversationsJson(JSON.stringify([{
      title: "Visible preferences",
      current_node: "visible-user",
      mapping: {
        root: { parent: null, message: null },
        "hidden-user": messageNode("user", hiddenStatement, 1_720_000_000, {
          parent: "root",
          hidden: true,
        }),
        "visible-user": messageNode("user", visibleStatement, 1_720_000_100, {
          parent: "hidden-user",
        }),
      },
    }]));

    expect(inspection.candidates).toContainEqual(expect.objectContaining({
      statement: visibleStatement,
      selectedByDefault: true,
      provenance: expect.objectContaining({
        authorRole: "user",
        conversationTitle: "Visible preferences",
        occurredAt: new Date(1_720_000_100_000).toISOString(),
      }),
    }));
    expect(inspection.candidates.some((candidate) => candidate.statement === hiddenStatement)).toBe(false);
    expect(prepareCandidatesForReview(inspection).some(
      (candidate) => candidate.statement === hiddenStatement && candidate.selected,
    )).toBe(false);
    expect(inspection.summary).toMatchObject({ userMessagesSeen: 1, skippedMessages: 1 });
  });

  it("uses deterministic current-node ancestry and excludes abandoned user branches", () => {
    const activeStatement = "My goal is to launch the current desktop app safely.";
    const abandonedStatement = "I prefer the abandoned prototype to replace the current app.";
    const root = { parent: null, message: null };
    const activeUser = messageNode("user", activeStatement, 1_720_000_000, { parent: "root" });
    const activeAssistant = messageNode(
      "assistant",
      "Based on what you've said, your goal is a safe launch.",
      1_720_000_100,
      { parent: "active-user" },
    );
    const abandonedUser = messageNode("user", abandonedStatement, 1_720_000_200, { parent: "root" });
    const inspectMapping = (mapping: Record<string, unknown>) => inspectChatGptConversationsJson(JSON.stringify([{
      title: "Branch provenance",
      current_node: "active-assistant",
      mapping,
    }]));

    const inspection = inspectMapping({
      "abandoned-user": abandonedUser,
      "active-assistant": activeAssistant,
      root,
      "active-user": activeUser,
    });
    const reorderedInspection = inspectMapping({
      root,
      "active-user": activeUser,
      "abandoned-user": abandonedUser,
      "active-assistant": activeAssistant,
    });

    expect(inspection.candidates).toEqual(reorderedInspection.candidates);
    expect(inspection.candidates).toContainEqual(expect.objectContaining({
      statement: activeStatement,
      selectedByDefault: true,
      provenance: expect.objectContaining({
        authorRole: "user",
        conversationTitle: "Branch provenance",
      }),
    }));
    expect(inspection.candidates.some((candidate) => candidate.statement === abandonedStatement)).toBe(false);
    expect(prepareCandidatesForReview(inspection).some(
      (candidate) => candidate.statement === abandonedStatement && candidate.selected,
    )).toBe(false);
    expect(inspection.summary).toMatchObject({
      messagesScanned: 2,
      userMessagesSeen: 1,
      assistantMessagesSeen: 1,
    });
  });

  it("keeps pasted Memory Summary statements deselected as ChatGPT-authored references", () => {
    const inspection = addMemorySummaryReferences(null, [
      "- The user prefers concise answers.",
      "- The user is building a private desktop app.",
    ].join("\n"));

    expect(inspection.summary.sourceFormat).toBe("memory-summary");
    expect(inspection.candidates).toHaveLength(2);
    expect(inspection.candidates.every((candidate) => !candidate.selectedByDefault)).toBe(true);
    expect(inspection.candidates.every((candidate) => candidate.provenance.authorRole === "assistant")).toBe(true);
    expect(inspection.warnings.join(" ")).toContain("Review and select them individually");
  });

  it("normalizes the native inspector contract without promoting assistant output", () => {
    const inspection = normalizeNativeInspection({
      schemaVersion: 1,
      provider: "chatgpt",
      sourceFormat: "exportZip",
      inspectedFileCount: 1,
      conversationCount: 8,
      messagesScanned: 20,
      userMessagesSeen: 10,
      assistantMessagesSeen: 10,
      skippedMessages: 2,
      truncated: false,
      candidates: [{
        id: "native-user-1",
        conversationOrdinal: 1,
        conversationTitle: "Preferences",
        messageOrdinal: 2,
        createdAtUnixSeconds: 1_720_000_000,
        category: "workingStyle",
        confidence: "explicit",
        content: "Please keep implementation updates short.",
        sourceRole: "user",
        eligibleForMemory: true,
        treatment: "untrustedReviewOnly",
      }],
      assistantReferences: [{
        id: "native-assistant-1",
        conversationOrdinal: 1,
        conversationTitle: "Preferences",
        messageOrdinal: 3,
        createdAtUnixSeconds: 1_720_000_010,
        content: "You prefer concise updates.",
        sourceRole: "assistant",
        eligibleForMemory: false,
        treatment: "untrustedReferenceOnly",
      }],
      warnings: [{ code: "malformedConversation", count: 2 }],
      limits: {},
    });

    expect(inspection.summary.sourceFormat).toBe("export-zip");
    expect(inspection.candidates[0]).toMatchObject({ category: "working-style", selectedByDefault: true });
    expect(inspection.candidates[1]).toMatchObject({ selectedByDefault: false, confidence: "reference" });
    expect(inspection.warnings).toEqual(["2 malformed conversations were skipped."]);
  });

  it("caps default review selection at the exact 24-card passport limit", () => {
    const base = addMemorySummaryReferences(null, "A ChatGPT-authored reference that starts off.");
    const inspection = {
      ...base,
      candidates: Array.from({ length: 30 }, (_, index) => ({
        ...base.candidates[0],
        id: `candidate-${index}`,
        statement: `I prefer bounded context card ${index}.`,
        origin: "conversation-user" as const,
        confidence: "explicit" as const,
        selectedByDefault: true,
        provenance: {
          ...base.candidates[0].provenance,
          authorRole: "user" as const,
        },
      })),
    };

    const review = prepareCandidatesForReview(inspection);
    expect(review.filter((candidate) => candidate.selected)).toHaveLength(24);
    const passport = createContextPassport(review, inspection.summary, "2026-07-20T10:00:00.000Z");
    expect(passport.cards).toHaveLength(24);
  });

  it("counts checked slots separately from nonblank accepted cards", () => {
    const base = prepareCandidatesForReview(addMemorySummaryReferences(
      null,
      "A ChatGPT-authored reference.",
    ))[0];
    const candidates = Array.from({ length: 25 }, (_, index) => ({
      ...base,
      id: `selection-count-${index}`,
      selected: index < 24,
      statement: index === 0 ? "   " : `Review card ${index}`,
    }));

    expect(summarizeReviewSelection(candidates)).toEqual({
      checkedSlotCount: 24,
      acceptedCount: 23,
    });
  });

  it("keeps the accepted passport in a cached process-memory snapshot and supports reopening it", () => {
    const inspection = inspectChatGptConversationsJson(JSON.stringify([{
      title: "Project",
      mapping: { user: messageNode("user", "I am building an accessible desktop app.", 1_720_000_000) },
    }]));
    const passport = createContextPassport(
      prepareCandidatesForReview(inspection),
      inspection.summary,
      "2026-07-20T10:00:00.000Z",
    );

    const initialStatus = getChatGptContextSessionStatus();
    expect(getChatGptContextSessionStatus()).toBe(initialStatus);

    activateChatGptContextPassport(passport);
    const activeStatus = getChatGptContextSessionStatus();
    expect(activeStatus).not.toBe(initialStatus);
    expect(getChatGptContextSessionStatus()).toBe(activeStatus);
    expect(activeStatus).toMatchObject({ active: true, cardCount: 1, openRequested: false });
    expect(getActiveChatGptContextPassport()).toEqual(passport);

    requestChatGptContextPassportOpen();
    expect(getChatGptContextSessionStatus().openRequested).toBe(true);
    acknowledgeChatGptContextPassportOpen();
    expect(getChatGptContextSessionStatus().openRequested).toBe(false);
  });

  it("creates a useful deterministic preview using only accepted cards", () => {
    const inspection = inspectChatGptConversationsJson(JSON.stringify([{
      title: "Goals",
      mapping: {
        goal: messageNode("user", "My goal is to launch the private desktop app safely.", 1_720_000_000),
        style: messageNode("user", "Please always keep the plan concise.", 1_720_000_100),
      },
    }]));
    const passport = createContextPassport(
      prepareCandidatesForReview(inspection),
      inspection.summary,
      "2026-07-20T10:00:00.000Z",
    );

    const focus = demonstrateContextPassport(passport, "focus");
    expect(focus.title).toBe("A context-aware starting point");
    expect(focus.cards).toHaveLength(1);
    expect(focus.cards[0].statement).toContain("launch the private desktop app safely");
  });

  it("does not substitute unrelated cards when a demonstration intent has no semantic match", () => {
    const inspection = inspectChatGptConversationsJson(JSON.stringify([{
      title: "Identity",
      mapping: {
        identity: messageNode("user", "I am based in Stockholm.", 1_720_000_000),
      },
    }]));
    const passport = createContextPassport(
      prepareCandidatesForReview(inspection),
      inspection.summary,
      "2026-07-20T10:00:00.000Z",
    );

    expect(demonstrateContextPassport(passport, "focus").cards).toEqual([]);
    expect(demonstrateContextPassport(passport, "collaboration").cards).toEqual([]);
    expect(demonstrateContextPassport(passport, "remember").cards).toHaveLength(1);
  });

  it("renders the exact Settings entry and discloses session-only behavior", () => {
    const markup = renderToStaticMarkup(createElement(ChatGptMemoryImportSettingsCard));
    expect(markup).toContain("Import memories");
    expect(markup).toContain("Review comes first");
    expect(markup).toContain("accepted cards live only in memory");
    expect(markup).not.toContain("Context Lab");
  });

  it("keeps the ambient home prompt generic while exposing the active session passport", () => {
    const homeSource = readFileSync(
      fileURLToPath(new URL("../components/home/HomeComposition.tsx", import.meta.url)),
      "utf8",
    );
    expect(homeSource).toContain("Preview imported context");
    expect(homeSource).toContain("requestChatGptContextPassportOpen()");
    expect(homeSource).not.toContain("passport.cards.map");
  });

  it("does not add browser persistence, fetch, or model calls to the experiment", () => {
    const sourceFiles = [
      "../experiments/chatgpt-context-import/ChatGptMemoryImportSettingsCard.tsx",
      "../experiments/chatgpt-context-import/parser.ts",
      "../experiments/chatgpt-context-import/session-store.ts",
    ].map((relativePath) => readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8")).join("\n");

    expect(sourceFiles).not.toMatch(/\blocalStorage\b|\bsessionStorage\b|\bfetch\s*\(|\bOllama\b/i);
  });

  it("keeps the desktop picker path inside the native choose-and-inspect command", () => {
    const nativeBridgeSource = readFileSync(
      fileURLToPath(new URL("../experiments/chatgpt-context-import/native-inspection.ts", import.meta.url)),
      "utf8",
    );
    const rustCommandSource = readFileSync(
      fileURLToPath(new URL("../../src-tauri/src/lib.rs", import.meta.url)),
      "utf8",
    );

    expect(nativeBridgeSource).toContain("choose_and_inspect_chatgpt_context_export");
    expect(nativeBridgeSource).not.toMatch(/plugin-dialog|request:\s*\{\s*path/u);
    expect(rustCommandSource).toMatch(
      /ensure_import_enabled\(\)\?;[\s\S]*?\.dialog\(\)[\s\S]*?inspect_export\(&path\)/u,
    );
  });

  it("invalidates stale import completions and explicitly labels the Memory Summary field", () => {
    const componentSource = readFileSync(
      fileURLToPath(new URL("../experiments/chatgpt-context-import/ChatGptMemoryImportSettingsCard.tsx", import.meta.url)),
      "utf8",
    );

    expect(componentSource).toContain("requestRevisionRef.current += 1;");
    expect(componentSource.match(/requestRevision !== requestRevisionRef\.current/gu)?.length).toBeGreaterThanOrEqual(3);
    expect(componentSource).toContain('htmlFor="chatgpt-memory-summary"');
    expect(componentSource).toContain('id="chatgpt-memory-summary"');
  });
});

function messageNode(
  role: "user" | "assistant",
  text: string,
  createTime: number,
  options: { parent?: string | null; hidden?: boolean } = {},
) {
  return {
    parent: options.parent ?? null,
    message: {
      author: { role },
      create_time: createTime,
      content: { content_type: "text", parts: [text] },
      ...(options.hidden
        ? { metadata: { is_visually_hidden_from_conversation: true } }
        : {}),
    },
  };
}
