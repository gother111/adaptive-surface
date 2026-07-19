import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationCommand } from "@/local-context/work-command-types";
import type { MailTopicSearchOutcome } from "@/local-context/mail-topic-search";
import type { MailScanMessageV1, MailScanPageV1 } from "@/types/context";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { FoundationSurfaceProps } from "@/workspace/types";

const contextMocks = vi.hoisted(() => ({
  scanMailPage: vi.fn(),
}));
const topicMocks = vi.hoisted(() => ({
  runMailTopicSearch: vi.fn(),
}));

vi.mock("@/lib/context-api", () => ({
  scanMailPage: contextMocks.scanMailPage,
  loadMailMessages: vi.fn(async () => []),
  readMailMessage: vi.fn(async () => { throw new Error("not used"); }),
  loadCalendarEvents: vi.fn(async () => []),
  loadCapabilityDiagnostics: vi.fn(async () => []),
  loadNotes: vi.fn(async () => []),
  loadReminders: vi.fn(async () => []),
  searchContacts: vi.fn(async () => []),
  searchLocalFiles: vi.fn(async () => []),
  readLocalFile: vi.fn(async () => { throw new Error("not used"); }),
  readNote: vi.fn(async () => { throw new Error("not used"); }),
  createCalendarEvent: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  createNote: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  createReminder: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  openMailCompose: vi.fn(async () => ({ id: "", ok: true, message: "opened" })),
}));

vi.mock("@/local-context/mail-topic-search", () => ({
  runMailTopicSearch: topicMocks.runMailTopicSearch,
}));

import { runFoundationCommand } from "@/local-context/work-command-runner";

const SINCE = 1_752_200_000;
const BEFORE = SINCE + 86_400;
const RECEIVED_ROLES = ["inbox", "junk", "trash", "archive", "other"] as const;

function message(id = "mail-sqlite-row-42"): MailScanMessageV1 {
  return {
    id,
    threadId: id,
    threadIdentityStatus: "stable",
    accountId: "local-apple-mail",
    accountIdentityStatus: "stable",
    mailboxId: "mailbox-inbox",
    mailboxLabel: "Inbox",
    mailboxRole: "inbox",
    subject: "Next steps for your application",
    sender: "recruiting@example.test",
    receivedAt: "2026-07-11T10:00:00Z",
    receivedAtSeconds: SINCE + 3_600,
    isRead: false,
    body: null,
    bodyStatus: "not_requested",
    bodyErrorCode: null,
  };
}

function page(messages: MailScanMessageV1[]): MailScanPageV1 {
  return {
    schema: "seemless.mail_scan.v1",
    scanId: "scan-job-search-today",
    requestedRoles: [...RECEIVED_ROLES],
    upperReceivedAtSeconds: SINCE + 7_200,
    nextCursor: null,
    complete: true,
    messages,
    coverage: {
      discoveredInScope: messages.length,
      returnedThisPage: messages.length,
      bodiesAvailableThisPage: 0,
      bodiesUnavailableThisPage: 0,
      mailboxes: [],
      accountRoles: [],
    },
    schemaCapabilities: {
      conversationIdentityAvailable: true,
      exactDuplicateIdentityAvailable: true,
      mailboxSourceFallbackAvailable: true,
    },
    sourceSnapshot: {
      observedAtSeconds: BEFORE,
      storeUpdatedAtSeconds: BEFORE - 60,
      newestMessageReceivedAtSeconds: messages.at(0)?.receivedAtSeconds ?? SINCE - 60,
    },
    rawMailContentPersisted: false,
    writesToMailbox: false,
    appliedSubjectSenderKeyword: null,
    appliedSinceReceivedAtSeconds: SINCE,
    appliedBeforeReceivedAtSeconds: BEFORE,
  };
}

function command(): FoundationCommand {
  return {
    kind: "search_mail",
    utterance: "Any emails regarding my job applications today?",
    surfaceKind: "email_list",
    adapter: "scan_mail_page",
    requiresApproval: false,
    payload: {
      topic: "job_search",
      mailboxRoles: [...RECEIVED_ROLES],
      sinceReceivedAtSeconds: SINCE,
      beforeReceivedAtSeconds: BEFORE,
      windowLabel: "today",
      excludeSent: true,
    },
  };
}

function outcome(overrides: Partial<MailTopicSearchOutcome> = {}): MailTopicSearchOutcome {
  return {
    matches: [],
    needsReview: [],
    notRelatedCount: 0,
    prelabeledCount: 0,
    classifiedByModelCount: 0,
    bodiesRequestedCount: 0,
    bodiesAvailableCount: 0,
    bodiesUnavailableCount: 0,
    modelStatus: "not_needed",
    modelId: null,
    batches: 0,
    retries: 0,
    latencyMs: 0,
    warnings: [],
    ...overrides,
  };
}

function resultProps(result: Awaited<ReturnType<typeof runFoundationCommand>>) {
  const session = applyWorkspacePatches(createInitialWorkspaceSession(), result.patches);
  const surface = session.surfaces.find((candidate) => candidate.id === session.primarySurfaceId);
  if (!surface) throw new Error("Expected a primary Mail topic surface.");
  return surface.props as unknown as FoundationSurfaceProps;
}

describe("received-today job-search Mail execution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scans received folders from local midnight and renders a categorized match", async () => {
    const mail = message();
    contextMocks.scanMailPage.mockResolvedValue(page([mail]));
    topicMocks.runMailTopicSearch.mockResolvedValue(outcome({
      matches: [{
        message: mail,
        category: "interview_invite",
        reason: "The message asks the candidate to schedule an interview.",
        confidenceBand: "high",
        source: "model",
        warnings: [],
      }],
      classifiedByModelCount: 1,
      bodiesRequestedCount: 1,
      bodiesAvailableCount: 1,
      modelStatus: "used",
      modelId: "qwen3.5:27b",
      batches: 1,
      latencyMs: 150,
    }));

    const props = resultProps(await runFoundationCommand(
      command(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true, generationModelId: "qwen3.5:27b" },
    ));

    expect(contextMocks.scanMailPage).toHaveBeenCalledWith({
      mailboxRoles: [...RECEIVED_ROLES],
      pageSize: 100,
      cursor: null,
      includeBodies: false,
      sinceReceivedAtSeconds: SINCE,
      beforeReceivedAtSeconds: BEFORE,
      subjectSenderKeyword: null,
    });
    expect(topicMocks.runMailTopicSearch).toHaveBeenCalledWith({
      topic: "job_search",
      messages: [mail],
      model: "qwen3.5:27b",
    });
    expect(props.title).toBe("1 job-application email received today");
    expect(props.summary).toContain("1 confirmed job-search match");
    expect(props.items?.[0]).toMatchObject({
      subject: mail.subject,
      activityType: "Interview invitation",
      reviewStatus: "matched",
    });
    expect(props.detail).toMatchObject({
      topic: "job_search",
      sentExcluded: true,
      discoveredInWindow: 1,
      matchCount: 1,
      needsReviewCount: 0,
      modelStatus: "used",
      reasonCode: "mail_topic_matches_found",
      rawMailContentPersisted: false,
      writesToMailbox: false,
    });
  });

  it("shows an honest needs-review result when the local classifier is unavailable", async () => {
    const mail = message();
    contextMocks.scanMailPage.mockResolvedValue(page([mail]));
    topicMocks.runMailTopicSearch.mockResolvedValue(outcome({
      needsReview: [{
        message: mail,
        reason: "The local classifier did not return a valid verdict for this message.",
        warnings: ["Classifier unavailable."],
      }],
      bodiesRequestedCount: 1,
      bodiesUnavailableCount: 1,
      modelStatus: "unavailable",
      warnings: ["Classifier unavailable."],
    }));

    const props = resultProps(await runFoundationCommand(
      command(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true, generationModelId: "qwen3.5:27b" },
    ));

    expect(props.status).toBe("available");
    expect(props.title).toBe("1 received email needs review");
    expect(props.summary).toContain("No confirmed job-search match yet");
    expect(props.summary).toContain("local classifier was unavailable");
    expect(props.detail).toMatchObject({
      needsReviewCount: 1,
      modelStatus: "unavailable",
      reasonCode: "mail_topic_model_unavailable",
    });
  });

  it("renders a positive yesterday result from the same exact half-open Mail window", async () => {
    const mail = message();
    contextMocks.scanMailPage.mockResolvedValue(page([mail]));
    topicMocks.runMailTopicSearch.mockResolvedValue(outcome({
      matches: [{
        message: mail,
        category: "rejection",
        reason: "The employer says the candidacy will not move forward.",
        confidenceBand: "high",
        source: "model",
        warnings: [],
      }],
      classifiedByModelCount: 1,
      modelStatus: "used",
      modelId: "seemless-email-assessor:qwen3-4b-alignment-bf16",
      batches: 1,
    }));
    const yesterdayCommand = command();
    yesterdayCommand.utterance = "Any emails regarding my job applications yesterday?";
    yesterdayCommand.payload.windowLabel = "yesterday";

    const props = resultProps(await runFoundationCommand(
      yesterdayCommand,
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true, generationModelId: "seemless-email-assessor:qwen3-4b-alignment-bf16" },
    ));

    expect(props.title).toBe("1 job-application email received yesterday");
    expect(props.summary).toContain("among 1 email received yesterday");
    expect(props.detail).toMatchObject({
      window: "yesterday",
      windowStart: new Date(SINCE * 1_000).toISOString(),
      windowEndExclusive: new Date(BEFORE * 1_000).toISOString(),
      matchCount: 1,
    });
  });

  it("uses an empty state only after a complete, conclusive zero scan", async () => {
    contextMocks.scanMailPage.mockResolvedValue(page([]));
    topicMocks.runMailTopicSearch.mockResolvedValue(outcome());

    const props = resultProps(await runFoundationCommand(
      command(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true, generationModelId: "qwen3.5:27b" },
    ));

    expect(props.status).toBe("empty");
    expect(props.title).toBe("No job-application emails found today");
    expect(props.summary).toContain("Checked all 0 emails received today");
    expect(props.detail).toMatchObject({
      searchComplete: true,
      matchCount: 0,
      needsReviewCount: 0,
      reasonCode: "mail_topic_zero_matches",
    });
  });
});
