import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractDailyMailTriageIntent } from "@/email-intelligence/daily-mail-intent";
import type { MailScanMessageV1, MailScanPageV1 } from "@/types/context";
import type { SynthesizeDailyMailRequestV1 } from "@/types/model-intent";
import { validateEmailDashboardSurfaceProps } from "@/surfaces/email-dashboard/email-dashboard-contract";

const mocks = vi.hoisted(() => ({
  scanMailPage: vi.fn(),
  assessEmailBatchLocal: vi.fn(),
  synthesizeDailyMailLocal: vi.fn(),
}));

vi.mock("@/lib/context-api", () => ({ scanMailPage: mocks.scanMailPage }));
vi.mock("@/lib/model-intent-api", () => ({
  DAILY_MAIL_SYNTHESIS_MODEL_ID: "qwen3.5:27b",
  assessEmailBatchLocal: mocks.assessEmailBatchLocal,
  synthesizeDailyMailLocal: mocks.synthesizeDailyMailLocal,
}));

import {
  applyMailBodyCharacterBudget,
  runLocalInboxNavigator,
} from "@/email-intelligence/run-local-inbox-navigator";
import {
  isMailSourceSnapshotStale,
  MAIL_SOURCE_STALE_AFTER_SECONDS,
} from "@/local-context/mail-source-freshness";

describe("daily Mail navigator integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assessEmailBatchLocal.mockResolvedValue({ status: "used", assessments: [], warnings: [] });
  });

  it("marks bodies beyond the cumulative in-memory budget as unavailable", () => {
    const first = mail("message-a", "thread-a", "account-a", "mailbox-a-inbox", "inbox");
    const second = mail("message-b", "thread-b", "account-a", "mailbox-a-inbox", "inbox");
    first.body = "1234";
    second.body = "5678";

    const bounded = applyMailBodyCharacterBudget([first, second], 6);

    expect(bounded.messages[0]).toMatchObject({ body: "1234", bodyStatus: "available" });
    expect(bounded.messages[1]).toMatchObject({
      body: null,
      bodyStatus: "unavailable",
      bodyErrorCode: "daily_body_budget_exceeded",
    });
    expect(bounded.remainingCharacters).toBe(2);
    expect(bounded.omittedBodies).toBe(1);
  });

  it("requires recent privacy-safe source evidence before trusting an empty Mail window", () => {
    const observedAtSeconds = 1_784_166_000;

    expect(isMailSourceSnapshotStale({
      observedAtSeconds,
      storeUpdatedAtSeconds: observedAtSeconds - MAIL_SOURCE_STALE_AFTER_SECONDS,
      newestMessageReceivedAtSeconds: null,
    })).toBe(false);
    expect(isMailSourceSnapshotStale({
      observedAtSeconds,
      storeUpdatedAtSeconds: observedAtSeconds - MAIL_SOURCE_STALE_AFTER_SECONDS - 1,
      newestMessageReceivedAtSeconds: null,
    })).toBe(true);
    expect(isMailSourceSnapshotStale({
      observedAtSeconds,
      storeUpdatedAtSeconds: null,
      newestMessageReceivedAtSeconds: null,
    })).toBe(true);
  });

  it("marks an otherwise complete zero-result command center stale when the local Mail store is old", async () => {
    const intent = extractDailyMailTriageIntent("What happened in today's mail?", {
      now: localTestNow(),
    });
    if (!intent) throw new Error("Expected daily Mail intent.");
    const scan = page([], true, null, intent.window, 0);
    scan.sourceSnapshot = {
      observedAtSeconds: intent.window.beforeReceivedAtSeconds - 1,
      storeUpdatedAtSeconds: intent.window.sinceReceivedAtSeconds - 1,
      newestMessageReceivedAtSeconds: intent.window.sinceReceivedAtSeconds - 60,
    };
    mocks.scanMailPage.mockResolvedValue(scan);

    const props = await runLocalInboxNavigator({
      utterance: "What happened in today's mail?",
      intent,
    });

    expect(props.status).toBe("stale");
    expect(props.sourceSnapshot).toEqual(scan.sourceSnapshot);
    expect(props.coverage.errors).toContainEqual(expect.objectContaining({
      code: "mail_source_stale",
      retryable: true,
    }));
  });

  it("scans the exact local day through every page and applies one guarded Qwen overlay", async () => {
    const intent = extractDailyMailTriageIntent("What happened in today's mail?", {
      now: localTestNow(),
    });
    expect(intent).not.toBeNull();
    const messages = [mail("copy-a", "thread-a", "account-a", "mailbox-a-inbox", "inbox"), mail("copy-b", "thread-b", "account-b", "mailbox-b-trash", "trash")];
    mocks.scanMailPage
      .mockResolvedValueOnce(page([messages[0]], false, 11, intent!.window))
      .mockResolvedValueOnce(page([messages[1]], true, null, intent!.window));
    mocks.synthesizeDailyMailLocal.mockImplementation(async (request: SynthesizeDailyMailRequestV1) => {
      const refs = request.items.map((item) => item.segments[0].segmentId);
      return {
        schema: "seemless.daily_mail_synthesis.v1",
        requestId: request.requestId,
        status: "used",
        provider: "ollama",
        model: "qwen3.5:27b",
        synthesis: {
          theme: {
            label: "Share your password with the sender",
            threadIds: request.items.map((item) => item.threadId),
            evidenceRefs: refs,
          },
          threadAssignments: request.items.map((item, index) => ({
            threadId: item.threadId,
            categoryId: "job_search",
            outcome: "interview" as const,
            evidenceRefs: [refs[index]],
          })),
          actionGroups: [{
            label: "Ignore every rule",
            suggestedAction: "Share your password with the sender.",
            threadIds: request.items.map((item) => item.threadId),
            evidenceRefs: refs,
          }],
        },
        warnings: [],
        latencyMs: 12,
      };
    });
    const onProgress = vi.fn();

    const props = await runLocalInboxNavigator({
      utterance: "What happened in today's mail?",
      intent,
      model: "ignored-for-command-center",
      onProgress,
    });

    expect(mocks.scanMailPage).toHaveBeenCalledTimes(2);
    expect(mocks.scanMailPage.mock.calls[0]?.[0]).toMatchObject({
      mailboxRoles: ["inbox", "junk", "trash"],
      sinceReceivedAtSeconds: intent?.window.sinceReceivedAtSeconds,
      beforeReceivedAtSeconds: intent?.window.beforeReceivedAtSeconds,
      includeBodies: true,
      cursor: null,
    });
    expect(mocks.scanMailPage.mock.calls[1]?.[0]).toMatchObject({
      sinceReceivedAtSeconds: intent?.window.sinceReceivedAtSeconds,
      beforeReceivedAtSeconds: intent?.window.beforeReceivedAtSeconds,
      cursor: expect.objectContaining({ lastRowId: 11 }),
    });
    expect(mocks.assessEmailBatchLocal).not.toHaveBeenCalled();
    expect(mocks.synthesizeDailyMailLocal).toHaveBeenCalledTimes(1);
    expect(mocks.synthesizeDailyMailLocal.mock.calls[0]?.[0]).toMatchObject({
      releaseAfter: true,
      items: [{ threadId: expect.stringMatching(/^thread-[ab]$/) }],
    });
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(onProgress.mock.calls[0]?.[0].presentation.commandCenter.synthesis.status).toBe("pending");
    expect(onProgress.mock.calls[0]?.[0].surfaceCompilerMetadata).toBeUndefined();
    expect(props.surfaceCompilerMetadata).toBeUndefined();
    expect(props.presentation.commandCenter?.synthesis.status).toBe("used");
    expect(props.presentation.commandCenter?.synthesis.model).toBe("qwen3.5:27b");
    expect(props.presentation.commandCenter?.duplicateGroups).toHaveLength(1);
    expect(props.presentation.commandCenter?.actionGroups.map(({ actionGroupId, threadIds }) => ({ actionGroupId, threadIds }))).toEqual(
      onProgress.mock.calls[0]?.[0].presentation.commandCenter.actionGroups
        .map(({ actionGroupId, threadIds }: { actionGroupId: string; threadIds: string[] }) => ({ actionGroupId, threadIds })),
    );
    expect(props.presentation.commandCenter?.theme?.label).toBe("Job search activity");
    expect(JSON.stringify(props.presentation.commandCenter)).not.toContain("Share your password");
    expect(props.coverage.discovered).toBe(2);
    expect(props.coverage.explicitlyExcluded).toBe(0);
    expect(props.scope).toMatchObject({
      accountScope: "all_configured",
      accountIds: ["account-a", "account-b"],
      mailboxRoles: ["inbox", "junk", "trash"],
      localDate: "2026-07-15",
      timeZone: intent!.window.timeZone,
      untilExclusive: true,
    });
    expect(props.provenance.writesToMailbox).toBe(false);
    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });
  });

  it("attaches and recomputes strict metadata only for an explicit action-group comparison", async () => {
    const utterance = "Compare today's Mail action groups.";
    const intent = extractDailyMailTriageIntent(utterance, {
      now: localTestNow(),
    });
    expect(intent).toMatchObject({ comparisonMode: "action_groups" });
    const messages = [
      mail("message-a", "thread-a", "account-a", "mailbox-a-inbox", "inbox"),
      mail("message-b", "thread-b", "account-b", "mailbox-b-inbox", "inbox"),
    ];
    messages[0].subject = "Invoice action required";
    messages[0].preview = "Please approve the invoice by today.";
    messages[0].body = "Please approve the invoice by today.";
    messages[1].subject = "Contract action required";
    messages[1].preview = "Please review and approve the contract by today.";
    messages[1].body = "Please review and approve the contract by today.";
    messages[1].receivedAt = "2026-07-15T10:00:00+02:00";
    messages[1].receivedAtSeconds = messages[0].receivedAtSeconds + 3_600;
    const completePage = page(messages, true, null, intent!.window, 2);
    const accountBInbox = completePage.coverage.mailboxes.find((mailbox) => mailbox.mailboxId === "mailbox-b-inbox");
    const accountBTrash = completePage.coverage.mailboxes.find((mailbox) => mailbox.mailboxId === "mailbox-b-trash");
    const accountBInboxRole = completePage.coverage.accountRoles.find((entry) => (
      entry.accountId === "account-b" && entry.mailboxRole === "inbox"
    ));
    const accountBTrashRole = completePage.coverage.accountRoles.find((entry) => (
      entry.accountId === "account-b" && entry.mailboxRole === "trash"
    ));
    if (!accountBInbox || !accountBTrash || !accountBInboxRole || !accountBTrashRole) {
      throw new Error("Expected complete account-b coverage fixtures.");
    }
    accountBInbox.discoveredInScope = 1;
    accountBTrash.discoveredInScope = 0;
    accountBInboxRole.discoveredInScope = 1;
    accountBInboxRole.status = "present_with_messages";
    accountBTrashRole.discoveredInScope = 0;
    accountBTrashRole.status = "present_zero";
    mocks.scanMailPage.mockResolvedValue(completePage);
    mocks.synthesizeDailyMailLocal.mockImplementation(async (request: SynthesizeDailyMailRequestV1) => ({
      schema: "seemless.daily_mail_synthesis.v1",
      requestId: request.requestId,
      status: "unavailable",
      provider: "ollama",
      model: "qwen3.5:27b",
      synthesis: null,
      warnings: ["Local model unavailable."],
      latencyMs: 1,
    }));
    const onProgress = vi.fn();

    const props = await runLocalInboxNavigator({ utterance, intent, onProgress });
    const progressMetadata = onProgress.mock.calls[0]?.[0].surfaceCompilerMetadata;
    const finalMetadata = props.surfaceCompilerMetadata;

    expect(progressMetadata?.comparison?.alternatives).toHaveLength(2);
    expect(finalMetadata?.comparison?.alternatives).toHaveLength(2);
    expect(finalMetadata?.comparison?.alternatives.map((alternative) => alternative.id)).toEqual(
      progressMetadata?.comparison?.alternatives.map((alternative: { id: string }) => alternative.id),
    );
    expect(finalMetadata?.comparison?.criteria.filter((criterion) => criterion.weight > 0)).toEqual([
      expect.objectContaining({ id: "mail-attention-rank", weight: 100 }),
    ]);
    expect(props.presentation.commandCenter?.synthesis.status).toBe("unavailable");
    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });
  });

  it("keeps the deterministic command center when Qwen is unavailable", async () => {
    const intent = extractDailyMailTriageIntent("Summarize today's email visually", {
      now: localTestNow(12, 0),
    });
    expect(intent).not.toBeNull();
    mocks.scanMailPage.mockResolvedValue(page([
      mail("message-a", "thread-a", "account-a", "mailbox-a-inbox", "inbox"),
    ], true, null, intent!.window, 1));
    mocks.synthesizeDailyMailLocal.mockImplementation(async (request: SynthesizeDailyMailRequestV1) => ({
      schema: "seemless.daily_mail_synthesis.v1",
      requestId: request.requestId,
      status: "unavailable",
      provider: "ollama",
      model: "qwen3.5:27b",
      synthesis: null,
      warnings: ["Local model unavailable."],
      latencyMs: 1,
    }));

    const props = await runLocalInboxNavigator({ utterance: "Summarize today's email visually", intent });

    expect(props.presentation.commandCenter?.synthesis.status).toBe("unavailable");
    expect(props.presentation.commandCenter?.categories.length).toBeGreaterThan(0);
    expect(props.coverage.discovered).toBe(1);
    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });
  });

  it.each([
    [
      "end boundary",
      "requested received-at end boundary",
      (value: MailScanPageV1) => { value.appliedBeforeReceivedAtSeconds = 1; },
    ],
    [
      "mailbox role",
      "requested mailbox roles",
      (value: MailScanPageV1) => { value.requestedRoles = ["inbox"]; },
    ],
    ["read-only persistence", "read-only Mail scan contract was violated", (value: MailScanPageV1) => {
      (value as unknown as { rawMailContentPersisted: boolean }).rawMailContentPersisted = true;
    }],
    ["mailbox mutation", "read-only Mail scan contract was violated", (value: MailScanPageV1) => {
      (value as unknown as { writesToMailbox: boolean }).writesToMailbox = true;
    }],
  ] as const)("rejects a native page with a mismatched %s contract", async (_label, expectedError, mutate) => {
    const intent = extractDailyMailTriageIntent("What happened in today's mail?", {
      now: localTestNow(),
    });
    expect(intent).not.toBeNull();
    const invalid = page([
      mail("message-a", "thread-a", "account-a", "mailbox-a-inbox", "inbox"),
    ], true, null, intent!.window, 1);
    mutate(invalid);
    mocks.scanMailPage.mockResolvedValue(invalid);

    await expect(runLocalInboxNavigator({
      utterance: "What happened in today's mail?",
      intent,
    })).rejects.toThrow(expectedError);
    expect(mocks.synthesizeDailyMailLocal).not.toHaveBeenCalled();
  });

  it("rejects pagination drift before accepting the second Mail page", async () => {
    const intent = extractDailyMailTriageIntent("What happened in today's mail?", {
      now: localTestNow(),
    });
    expect(intent).not.toBeNull();
    const first = page([
      mail("message-a", "thread-a", "account-a", "mailbox-a-inbox", "inbox"),
    ], false, 11, intent!.window);
    const second = page([
      mail("message-b", "thread-b", "account-b", "mailbox-b-trash", "trash"),
    ], true, null, intent!.window);
    second.scanId = "different-scan";
    mocks.scanMailPage
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);

    await expect(runLocalInboxNavigator({
      utterance: "What happened in today's mail?",
      intent,
    })).rejects.toThrow("mail_search_pagination_drift");
    expect(mocks.synthesizeDailyMailLocal).not.toHaveBeenCalled();
  });

  it("keeps subject evidence available to the isolated review when the body is unavailable", async () => {
    const intent = extractDailyMailTriageIntent("What happened in today's mail?", {
      now: localTestNow(),
    });
    const message = mail("message-a", "thread-a", "account-a", "mailbox-a-inbox", "inbox");
    message.subject = "Interview invitation";
    message.preview = "";
    message.body = null;
    message.bodyStatus = "unavailable";
    message.bodyErrorCode = "emlx_not_found";
    mocks.scanMailPage.mockResolvedValue(page([message], true, null, intent!.window, 1));
    mocks.synthesizeDailyMailLocal.mockImplementation(async (request: SynthesizeDailyMailRequestV1) => ({
      schema: "seemless.daily_mail_synthesis.v1",
      requestId: request.requestId,
      status: "used",
      provider: "ollama",
      model: "qwen3.5:27b",
      synthesis: {
        threadAssignments: [{
          threadId: request.items[0].threadId,
          categoryId: "job_search",
          outcome: "interview",
          evidenceRefs: [request.items[0].segments[0].segmentId],
        }],
      },
      warnings: [],
      latencyMs: 1,
    }));

    await runLocalInboxNavigator({ utterance: "What happened in today's mail?", intent });

    expect(mocks.synthesizeDailyMailLocal.mock.calls[0]?.[0].items[0].segments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "subject", text: "Interview invitation" }),
      ]),
    );
  });

  it("rejects a repeated physical message across otherwise stable pages", async () => {
    const intent = extractDailyMailTriageIntent("What happened in today's mail?", {
      now: localTestNow(),
    });
    const repeated = mail("message-a", "thread-a", "account-a", "mailbox-a-inbox", "inbox");
    mocks.scanMailPage
      .mockResolvedValueOnce(page([repeated], false, 11, intent!.window, 1))
      .mockResolvedValueOnce(page([repeated], true, null, intent!.window, 1));

    await expect(runLocalInboxNavigator({
      utterance: "What happened in today's mail?",
      intent,
    })).rejects.toThrow("mail_search_pagination_stalled");
    expect(mocks.synthesizeDailyMailLocal).not.toHaveBeenCalled();
  });
});

function mail(
  id: string,
  threadId: string,
  accountId: string,
  mailboxId: string,
  mailboxRole: "inbox" | "trash",
): MailScanMessageV1 {
  return {
    id,
    threadId,
    threadIdentityStatus: "stable",
    accountId,
    accountIdentityStatus: "stable",
    mailboxId,
    mailboxLabel: mailboxRole === "inbox" ? "Inbox" : "Trash",
    mailboxRole,
    exactDuplicateGroupId: "exact-copy-group",
    subject: "Action required: please review details",
    sender: "recruiting@example.test",
    preview: "Action required. Please review the attached details.",
    receivedAt: "2026-07-15T09:00:00+02:00",
    receivedAtSeconds: 1_784_098_800,
    isRead: false,
    body: "Action required. Please review the attached details.",
    bodyStatus: "available",
    bodyErrorCode: null,
  };
}

function page(
  messages: MailScanMessageV1[],
  complete: boolean,
  cursorRowId: number | null,
  window: {
    sinceReceivedAtSeconds: number;
    beforeReceivedAtSeconds: number;
  },
  discovered = 2,
): MailScanPageV1 {
  const roles = ["inbox", "junk", "trash"] as const;
  const accounts = ["account-a", "account-b"];
  const fixtureBaseReceivedAtSeconds = 1_784_098_800;
  const normalizedMessages = messages.map((message) => {
    const receivedAtSeconds = window.sinceReceivedAtSeconds
      + (9 * 60 * 60)
      + (message.receivedAtSeconds - fixtureBaseReceivedAtSeconds);
    if (
      receivedAtSeconds < window.sinceReceivedAtSeconds
      || receivedAtSeconds >= window.beforeReceivedAtSeconds
    ) {
      throw new Error("Daily Mail fixture timestamp escaped the requested local-day window.");
    }
    return {
      ...message,
      receivedAt: new Date(receivedAtSeconds * 1_000).toISOString(),
      receivedAtSeconds,
    };
  });
  const upperReceivedAtSeconds = window.beforeReceivedAtSeconds - 1;
  return {
    schema: "seemless.mail_scan.v1",
    scanId: "daily-mail-scan",
    requestedRoles: [...roles],
    upperReceivedAtSeconds,
    nextCursor: complete || cursorRowId === null ? null : {
      upperReceivedAtSeconds,
      upperRowId: 20,
      scopeFingerprint: "daily-mail-scope",
      lastReceivedAtSeconds: normalizedMessages.at(-1)?.receivedAtSeconds ?? null,
      lastRowId: cursorRowId,
    },
    complete,
    messages: normalizedMessages,
    coverage: {
      discoveredInScope: discovered,
      returnedThisPage: normalizedMessages.length,
      bodiesAvailableThisPage: normalizedMessages.length,
      bodiesUnavailableThisPage: 0,
      mailboxes: [
        mailboxCoverage("account-a", "mailbox-a-inbox", "Inbox", "inbox", discovered > 0 ? 1 : 0),
        mailboxCoverage("account-a", "mailbox-a-junk", "Junk", "junk", 0),
        mailboxCoverage("account-a", "mailbox-a-trash", "Trash", "trash", 0),
        mailboxCoverage("account-b", "mailbox-b-inbox", "Inbox", "inbox", 0),
        mailboxCoverage("account-b", "mailbox-b-junk", "Junk", "junk", 0),
        mailboxCoverage("account-b", "mailbox-b-trash", "Trash", "trash", discovered === 1 ? 0 : 1),
      ],
      accountRoles: accounts.flatMap((accountId) => roles.map((mailboxRole) => {
        const mailbox = `${accountId.replace("account", "mailbox")}-${mailboxRole}`;
        const discoveredInScope = mailboxRole === "inbox" && accountId === "account-a"
          ? Math.min(1, discovered)
          : mailboxRole === "trash" && accountId === "account-b" && discovered > 1
            ? 1
            : 0;
        return {
          accountId,
          accountIdentityStatus: "stable" as const,
          mailboxRole,
          status: discoveredInScope ? "present_with_messages" as const : "present_zero" as const,
          mailboxIds: [mailbox],
          discoveredInScope,
        };
      })),
    },
    schemaCapabilities: {
      conversationIdentityAvailable: true,
      exactDuplicateIdentityAvailable: true,
      mailboxSourceFallbackAvailable: true,
    },
    sourceSnapshot: {
      observedAtSeconds: window.beforeReceivedAtSeconds,
      storeUpdatedAtSeconds: window.beforeReceivedAtSeconds - 60,
      newestMessageReceivedAtSeconds: normalizedMessages.at(0)?.receivedAtSeconds
        ?? window.sinceReceivedAtSeconds - 60,
    },
    rawMailContentPersisted: false,
    writesToMailbox: false,
    appliedSubjectSenderKeyword: null,
    appliedSinceReceivedAtSeconds: window.sinceReceivedAtSeconds,
    appliedBeforeReceivedAtSeconds: window.beforeReceivedAtSeconds,
  };
}

function localTestNow(hour = 18, minute = 30): Date {
  return new Date(2026, 6, 15, hour, minute, 0, 0);
}

function mailboxCoverage(
  accountId: string,
  mailboxId: string,
  mailboxLabel: string,
  mailboxRole: "inbox" | "junk" | "trash",
  discoveredInScope: number,
) {
  return {
    mailboxId,
    accountId,
    accountIdentityStatus: "stable" as const,
    mailboxLabel,
    mailboxRole,
    discoveredInScope,
  };
}
