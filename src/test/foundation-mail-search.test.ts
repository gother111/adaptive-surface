import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationCommand } from "@/local-context/work-command-types";
import type { MailboxRole, MailScanMessageV1, MailScanPageV1 } from "@/types/context";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { FoundationSurfaceProps } from "@/workspace/types";

const contextMocks = vi.hoisted(() => ({
  scanMailPage: vi.fn(),
}));

vi.mock("@/lib/context-api", () => ({
  scanMailPage: contextMocks.scanMailPage,
  loadMailMessages: vi.fn(async () => []),
  readMailMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  loadCalendarEvents: vi.fn(async () => []),
  loadCapabilityDiagnostics: vi.fn(async () => []),
  loadNotes: vi.fn(async () => []),
  loadReminders: vi.fn(async () => []),
  searchContacts: vi.fn(async () => []),
  searchLocalFiles: vi.fn(async () => []),
  readLocalFile: vi.fn(async () => {
    throw new Error("not used");
  }),
  readNote: vi.fn(async () => {
    throw new Error("not used");
  }),
  createCalendarEvent: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  createNote: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  createReminder: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  openMailCompose: vi.fn(async () => ({ id: "", ok: true, message: "opened" })),
}));

import { runFoundationCommand } from "@/local-context/work-command-runner";

const ALL_MAIL_ROLES = ["inbox", "junk", "trash", "archive", "sent", "other"] as const;

function message(id: string, subject = "Samas renovation", sender = "hello@samas.se"): MailScanMessageV1 {
  return {
    id,
    threadId: id,
    threadIdentityStatus: "stable",
    accountId: "local-apple-mail",
    accountIdentityStatus: "stable",
    mailboxId: "mailbox-inbox",
    mailboxLabel: "Inbox",
    mailboxRole: "inbox",
    subject,
    sender,
    receivedAt: "2026-07-11T10:00:00Z",
    receivedAtSeconds: 1_752_227_200,
    isRead: false,
    body: null,
    bodyStatus: "not_requested",
    bodyErrorCode: null,
  };
}

interface PageOptions {
  complete?: boolean;
  cursorRowId?: number;
  discovered?: number;
  requestedRoles?: MailboxRole[];
  scanId?: string;
  upperReceivedAtSeconds?: number;
}

function page(
  messages: MailScanMessageV1[],
  options: PageOptions = {},
): MailScanPageV1 {
  const complete = options.complete ?? true;
  const upperReceivedAtSeconds = options.upperReceivedAtSeconds ?? 1_752_227_200;
  return {
    schema: "seemless.mail_scan.v1",
    scanId: options.scanId ?? "scan-samas",
    requestedRoles: options.requestedRoles ?? [...ALL_MAIL_ROLES],
    upperReceivedAtSeconds,
    nextCursor: complete
      ? null
      : {
          upperReceivedAtSeconds,
          upperRowId: 100,
          scopeFingerprint: "scope-samas",
          lastReceivedAtSeconds: 1_752_227_200,
          lastRowId: options.cursorRowId ?? 10,
        },
    complete,
    messages,
    coverage: {
      discoveredInScope: options.discovered ?? messages.length,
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
      observedAtSeconds: upperReceivedAtSeconds + 60,
      storeUpdatedAtSeconds: upperReceivedAtSeconds + 30,
      newestMessageReceivedAtSeconds: upperReceivedAtSeconds,
    },
    rawMailContentPersisted: false,
    writesToMailbox: false,
    appliedSubjectSenderKeyword: "Samas",
    appliedSinceReceivedAtSeconds: null,
    appliedBeforeReceivedAtSeconds: null,
  };
}

function searchCommand(mailboxRoles: MailboxRole[] = [...ALL_MAIL_ROLES]): FoundationCommand {
  return {
    kind: "search_mail" as FoundationCommand["kind"],
    utterance: "is there anything about Samas in my mails?",
    surfaceKind: "email_list",
    adapter: "scan_mail_page",
    requiresApproval: false,
    payload: { query: "Samas", mailboxRoles },
  };
}

function resultProps(result: Awaited<ReturnType<typeof runFoundationCommand>>) {
  const session = applyWorkspacePatches(createInitialWorkspaceSession(), result.patches);
  const surface = session.surfaces.find((candidate) => candidate.id === session.primarySurfaceId);
  if (!surface) throw new Error("Expected a primary Mail search surface.");
  return surface.props as unknown as FoundationSurfaceProps;
}

describe("foundation Mail search", () => {
  beforeEach(() => {
    contextMocks.scanMailPage.mockReset();
  });

  it("reports an honest zero-match result and preserves the query at the adapter boundary", async () => {
    contextMocks.scanMailPage.mockResolvedValue(page([], { discovered: 0 }));

    const result = await runFoundationCommand(
      searchCommand(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    );
    const props = resultProps(result);

    expect(contextMocks.scanMailPage).toHaveBeenCalledWith({
      mailboxRoles: [...ALL_MAIL_ROLES],
      pageSize: 100,
      cursor: null,
      includeBodies: false,
      subjectSenderKeyword: "Samas",
    });
    expect(props.status).toBe("empty");
    expect(props.summary).toContain('0 messages matched "Samas"');
    expect(props.detail).toMatchObject({
      query: "Samas",
      matchCount: 0,
      searchedFields: ["subject", "sender"],
      searchedRoles: [...ALL_MAIL_ROLES],
      searchComplete: true,
      bodiesSearched: false,
      rawMailContentPersisted: false,
      writesToMailbox: false,
      reasonCode: "mail_search_zero_matches",
    });
  });

  it("keeps the broad all-mailbox default for legacy direct commands that omit a scope", async () => {
    const legacyCommand = searchCommand();
    legacyCommand.payload = { query: "Samas" };
    contextMocks.scanMailPage.mockResolvedValue(page([], { discovered: 0 }));

    await runFoundationCommand(
      legacyCommand,
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    );

    expect(contextMocks.scanMailPage).toHaveBeenCalledWith(expect.objectContaining({
      mailboxRoles: [...ALL_MAIL_ROLES],
    }));
  });

  it("rejects an explicitly malformed mailbox scope before calling the provider", async () => {
    const malformedCommand = searchCommand();
    malformedCommand.payload = { query: "Samas", mailboxRoles: ["drafts"] };

    const props = resultProps(await runFoundationCommand(
      malformedCommand,
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    ));

    expect(contextMocks.scanMailPage).not.toHaveBeenCalled();
    expect(props.status).toBe("adapter_error");
    expect(props.error).toContain("invalid_mail_search_roles");
  });

  it("uses singular copy for one metadata match", async () => {
    contextMocks.scanMailPage.mockResolvedValue(page([message("mail-1")], { discovered: 1 }));

    const props = resultProps(await runFoundationCommand(
      searchCommand(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    ));

    expect(props.status).toBe("available");
    expect(props.summary).toContain('1 message matched "Samas"');
    expect(props.items).toHaveLength(1);
    expect(props.items?.[0]).toMatchObject({ subject: "Samas renovation", sender: "hello@samas.se" });
  });

  it("preserves an explicit Inbox-only scope through the adapter and outcome", async () => {
    contextMocks.scanMailPage.mockResolvedValue(page([message("mail-inbox")], {
      discovered: 1,
      requestedRoles: ["inbox"],
    }));

    const props = resultProps(await runFoundationCommand(
      searchCommand(["inbox"]),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    ));

    expect(contextMocks.scanMailPage).toHaveBeenCalledWith(expect.objectContaining({
      mailboxRoles: ["inbox"],
      subjectSenderKeyword: "Samas",
    }));
    expect(props.summary).toContain("in Inbox");
    expect(props.detail).toMatchObject({ searchedRoles: ["inbox"] });
  });

  it("paginates to completion and combines many matches without reading bodies", async () => {
    contextMocks.scanMailPage
      .mockResolvedValueOnce(page([message("mail-2")], { complete: false, cursorRowId: 20, discovered: 2 }))
      .mockResolvedValueOnce(page([message("mail-1", "Project update", "samas@vendor.test")], { discovered: 2 }));

    const props = resultProps(await runFoundationCommand(
      searchCommand(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    ));

    expect(contextMocks.scanMailPage).toHaveBeenCalledTimes(2);
    expect(contextMocks.scanMailPage.mock.calls[1]?.[0]).toMatchObject({
      subjectSenderKeyword: "Samas",
      includeBodies: false,
      cursor: { lastRowId: 20 },
    });
    expect(props.status).toBe("available");
    expect(props.summary).toContain('2 messages matched "Samas"');
    expect(props.items).toHaveLength(2);
    expect(props.detail).toMatchObject({ matchCount: 2, pagesScanned: 2, searchComplete: true });
  });

  it("keeps native Mail permission failures visible and source-specific", async () => {
    contextMocks.scanMailPage.mockRejectedValue(new Error(
      "provider=EnvelopeIndexProvider errorKind=Permission didOpenExternalApp=false exactError=full_disk_access_missing: Apple Mail metadata is not readable",
    ));

    const props = resultProps(await runFoundationCommand(
      searchCommand(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    ));

    expect(props.status).toBe("permission_error");
    expect(props.errorKind).toBe("permission");
    expect(props.permissionHint).toContain("Full Disk Access");
    expect(props.didOpenExternalApp).toBe(false);
  });

  it("fails closed if the native provider does not confirm the applied query", async () => {
    const unconfirmed = page([message("mail-unfiltered")], { discovered: 1 });
    unconfirmed.appliedSubjectSenderKeyword = null;
    contextMocks.scanMailPage.mockResolvedValue(unconfirmed);

    const props = resultProps(await runFoundationCommand(
      searchCommand(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    ));

    expect(props.status).toBe("adapter_error");
    expect(props.error).toContain("mail_search_contract_mismatch");
    expect(props.items).toBeUndefined();
  });

  it.each([
    {
      label: "message row",
      makePage: () => {
        const outOfScopeMessage = message("mail-sent");
        outOfScopeMessage.mailboxRole = "sent";
        return page([outOfScopeMessage], { requestedRoles: ["inbox"], discovered: 1 });
      },
      expectedError: "returned a message outside the requested mailbox roles",
    },
    {
      label: "coverage row",
      makePage: () => {
        const result = page([], { requestedRoles: ["inbox"], discovered: 0 });
        result.coverage.mailboxes = [{
          mailboxId: "mailbox-sent",
          accountId: "local-apple-mail",
          accountIdentityStatus: "stable",
          mailboxLabel: "Sent",
          mailboxRole: "sent",
          discoveredInScope: 0,
        }];
        return result;
      },
      expectedError: "reported coverage outside the requested mailbox roles",
    },
  ])("fails closed when a $label escapes the confirmed mailbox scope", async ({ makePage, expectedError }) => {
    contextMocks.scanMailPage.mockResolvedValue(makePage());

    const props = resultProps(await runFoundationCommand(
      searchCommand(["inbox"]),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    ));

    expect(props.status).toBe("adapter_error");
    expect(props.error).toContain(expectedError);
    expect(props.items).toBeUndefined();
  });

  it.each([
    {
      label: "mailbox role scope",
      secondPage: { requestedRoles: ["inbox"] as MailboxRole[], discovered: 2 },
      expectedError: "mail_search_scope_mismatch",
    },
    {
      label: "scan identity",
      secondPage: { scanId: "scan-changed", discovered: 2 },
      expectedError: "mail_search_pagination_drift: The Mail scan identity changed",
    },
    {
      label: "snapshot upper bound",
      secondPage: { upperReceivedAtSeconds: 1_752_227_201, discovered: 2 },
      expectedError: "mail_search_pagination_drift: The Mail snapshot boundary changed",
    },
    {
      label: "discovered result coverage",
      secondPage: { discovered: 3 },
      expectedError: "mail_search_pagination_drift: The Mail result coverage changed",
    },
  ])("fails closed when $label drifts between pages", async ({ secondPage, expectedError }) => {
    contextMocks.scanMailPage
      .mockResolvedValueOnce(page([message("mail-2")], { complete: false, cursorRowId: 20, discovered: 2 }))
      .mockResolvedValueOnce(page([message("mail-1")], secondPage));

    const props = resultProps(await runFoundationCommand(
      searchCommand(),
      createInitialWorkspaceSession(),
      {},
      { appleAppBridgeEnabled: true },
    ));

    expect(props.status).toBe("adapter_error");
    expect(props.error).toContain(expectedError);
    expect(props.items).toBeUndefined();
  });
});
