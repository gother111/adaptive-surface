import { describe, expect, it } from "vitest";
import {
  buildInboxDashboard,
  recordEmailCorrection,
  createEmptyPersonalEmailPolicy,
  type EmailTriageMessage,
} from "@/email-intelligence";
import {
  PROMOTED_EMAIL_ASSESSMENT_MODEL_ID,
  selectEmailAssessmentModelId,
  shouldRequestModelAssessment,
} from "@/email-intelligence/run-local-inbox-navigator";

describe("trust-first inbox dashboard", () => {
  it("accounts for every discovered message exactly once and fails unavailable bodies into review", () => {
    const messages: EmailTriageMessage[] = [
      message({ id: "inbox-1", mailboxRole: "inbox", subject: "Please confirm Friday" }),
      message({ id: "junk-1", mailboxRole: "junk", subject: "Interview availability" }),
      message({
        id: "trash-1",
        mailboxRole: "trash",
        subject: "Receipt",
        body: null,
        bodyAvailable: false,
      }),
    ];

    const dashboard = buildInboxDashboard({ messages, generatedAt: 100 });
    const assignedIds = dashboard.lanes.flatMap((lane) => lane.items.map((item) => item.messageId));

    expect(assignedIds.sort()).toEqual(messages.map((item) => item.id).sort());
    expect(new Set(assignedIds).size).toBe(messages.length);
    expect(dashboard.coverage).toMatchObject({
      discovered: 3,
      analyzed: 2,
      bodyUnavailable: 1,
      failed: 0,
      complete: false,
      mailboxCounts: { inbox: 1, junk: 1, trash: 1 },
    });
    expect(
      dashboard.lanes.find((lane) => lane.id === "unsure")?.items.map((item) => item.messageId),
    ).toContain("trash-1");
  });

  it("elevates concrete deadline and payment requests with exact evidence", () => {
    const dashboard = buildInboxDashboard({
      messages: [message({
        id: "invoice-1",
        subject: "Invoice 472 needs approval",
        body: "Please approve invoice 472 by Friday at 15:00 to avoid a late fee.",
      })],
      generatedAt: 100,
    });

    const result = dashboard.lanes.find((lane) => lane.id === "attention_now")?.items[0];

    expect(result).toMatchObject({
      messageId: "invoice-1",
      lane: "attention_now",
      suggestedAction: "Review the request and its deadline before acting.",
    });
    expect(result?.evidence.map((item) => item.quote)).toContain(
      "Please approve invoice 472 by Friday at 15:00 to avoid a late fee.",
    );
  });

  it("keeps every analyzable Junk and Trash message in a dedicated recovery lane", () => {
    const dashboard = buildInboxDashboard({
      messages: [
        message({ id: "junk-urgent", mailbox: "Junk", mailboxRole: "junk", subject: "Security verification", body: "Please verify your account today." }),
        message({ id: "trash-info", mailbox: "Trash", mailboxRole: "trash", subject: "Community update", body: "Here is the monthly community update." }),
      ],
    });

    expect(
      dashboard.lanes.find((lane) => lane.id === "check_junk_trash")?.items.map((item) => item.messageId).sort(),
    ).toEqual(["junk-urgent", "trash-info"]);
  });

  it("applies an explicit correction immediately without silently generalizing it", () => {
    const policy = recordEmailCorrection(createEmptyPersonalEmailPolicy(), {
      id: "correction-1",
      messageId: "newsletter-1",
      sender: "founder@example.com",
      desiredLane: "attention_now",
      reason: "This founder's monthly note contains commitments I track.",
      scope: "message_only",
      createdAt: 100,
    });

    const dashboard = buildInboxDashboard({
      messages: [
        message({ id: "newsletter-1", sender: "founder@example.com", subject: "Monthly note" }),
        message({ id: "newsletter-2", sender: "founder@example.com", subject: "Another monthly note" }),
      ],
      policy,
    });

    expect(findItem(dashboard, "newsletter-1")).toMatchObject({
      lane: "attention_now",
      reason: "This founder's monthly note contains commitments I track.",
    });
    expect(findItem(dashboard, "newsletter-2")?.lane).not.toBe("attention_now");
  });

  it("spends model time only on analyzable messages without a protected lane", () => {
    expect(shouldRequestModelAssessment({ bodyStatus: "available" }, "unsure")).toBe(true);
    expect(shouldRequestModelAssessment({ bodyStatus: "available" }, "attention_now")).toBe(false);
    expect(shouldRequestModelAssessment({ bodyStatus: "available" }, "check_junk_trash")).toBe(false);
    expect(shouldRequestModelAssessment({ bodyStatus: "unavailable" }, "unsure")).toBe(false);
  });

  it("keeps explicit tracking and reference evidence from being model-deprioritized", () => {
    const messages = [
      message({ id: "tracking", threadId: "tracking", body: "The sample shipped. Tracking will follow tomorrow." }),
      message({ id: "reference", threadId: "reference", body: "Final dimensions are approved for your records." }),
    ];
    const dashboard = buildInboxDashboard({
      messages,
      assessments: messages.map((item) => ({
        threadId: item.threadId,
        lane: "low_priority" as const,
        reason: "The model proposed low priority.",
        suggestedAction: "Review later.",
        evidence: [{ source: "body" as const, quote: item.body ?? "" }],
        uncertaintyReasons: [],
        guarded: false,
      })),
    });

    expect(findItem(dashboard, "tracking")?.lane).toBe("tracking");
    expect(findItem(dashboard, "reference")?.lane).toBe("useful");
  });

  it("uses the promoted assessor only when the local inventory confirms it", () => {
    const status = {
      provider: "ollama" as const,
      reachable: true,
      baseUrl: "http://127.0.0.1:11434",
      models: [{ name: PROMOTED_EMAIL_ASSESSMENT_MODEL_ID, capabilities: ["completion"], canGenerate: true, canEmbed: false }],
      preferredModel: PROMOTED_EMAIL_ASSESSMENT_MODEL_ID,
      generationReady: true,
      embeddingReady: false,
      message: "ready",
    };
    expect(selectEmailAssessmentModelId(status, "qwen3.5:27b")).toBe(PROMOTED_EMAIL_ASSESSMENT_MODEL_ID);
    expect(selectEmailAssessmentModelId(null, "qwen3.5:27b")).toBe("qwen3.5:27b");
  });
});

function findItem(dashboard: ReturnType<typeof buildInboxDashboard>, messageId: string) {
  return dashboard.lanes.flatMap((lane) => lane.items).find((item) => item.messageId === messageId);
}

function message(overrides: Partial<EmailTriageMessage>): EmailTriageMessage {
  return {
    id: "message-1",
    threadId: "thread-1",
    accountId: "local",
    mailbox: "Inbox",
    mailboxRole: "inbox",
    subject: "Project update",
    sender: "person@example.com",
    receivedAt: "2026-07-11T09:00:00Z",
    isRead: false,
    preview: null,
    body: "Here is the latest project update.",
    bodyAvailable: true,
    ...overrides,
  };
}
