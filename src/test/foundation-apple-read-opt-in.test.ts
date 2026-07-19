import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationCommand, FoundationCommandMemory } from "@/local-context/work-command-types";
import type {
  AppleCalendarEvent,
  AppleContact,
  AppleMailMessage,
  AppleMailMessageDetail,
  AppleNoteDetail,
  AppleNotePreview,
  AppleReminder,
} from "@/types/context";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";

const contextMocks = vi.hoisted(() => ({
  scanMailPage: vi.fn(),
  loadMailMessages: vi.fn(),
  readMailMessage: vi.fn(),
  loadCalendarEvents: vi.fn(),
  loadNotes: vi.fn(),
  readNote: vi.fn(),
  loadReminders: vi.fn(),
  searchContacts: vi.fn(),
}));

vi.mock("@/lib/context-api", () => ({
  scanMailPage: contextMocks.scanMailPage,
  loadMailMessages: contextMocks.loadMailMessages,
  readMailMessage: contextMocks.readMailMessage,
  loadCalendarEvents: contextMocks.loadCalendarEvents,
  loadNotes: contextMocks.loadNotes,
  readNote: contextMocks.readNote,
  loadReminders: contextMocks.loadReminders,
  searchContacts: contextMocks.searchContacts,
  loadCapabilityDiagnostics: vi.fn(async () => []),
  searchLocalFiles: vi.fn(async () => []),
  readLocalFile: vi.fn(async () => {
    throw new Error("not used");
  }),
  createCalendarEvent: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  createNote: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  createReminder: vi.fn(async () => ({ id: "", ok: true, message: "created" })),
  openMailCompose: vi.fn(async () => ({ id: "", ok: true, message: "opened" })),
}));

import { runFoundationCommand } from "@/local-context/work-command-runner";

const mail: AppleMailMessage = {
  id: "mail-1",
  mailbox: "Inbox",
  subject: "Friday",
  sender: "Jacob",
  isRead: false,
};
const mailDetail: AppleMailMessageDetail = { ...mail, body: "Friday works." };
const event: AppleCalendarEvent = {
  id: "event-1",
  title: "Planning",
  calendarName: "Work",
  startAt: "2026-07-10T09:00:00Z",
};
const note: AppleNotePreview = { id: "note-1", title: "Planning", folder: "Notes" };
const noteDetail: AppleNoteDetail = { ...note, body: "Planning notes" };
const reminder: AppleReminder = {
  id: "reminder-1",
  title: "Review",
  listName: "Work",
  completed: false,
};
const contact: AppleContact = {
  id: "contact-1",
  displayName: "Jacob",
  emails: ["jacob@example.com"],
  phoneNumbers: [],
};

function command(
  kind: FoundationCommand["kind"],
  adapter: string,
  payload: Record<string, unknown> = {},
): FoundationCommand {
  return {
    kind,
    utterance: `test ${kind}`,
    surfaceKind: "document",
    adapter,
    requiresApproval: false,
    payload,
  };
}

function resultProps(result: Awaited<ReturnType<typeof runFoundationCommand>>) {
  const patch = result.patches.find((candidate) => candidate.type === "UPSERT_SURFACE");
  if (!patch || patch.type !== "UPSERT_SURFACE") throw new Error("Expected a visible foundation surface.");
  return patch.surface.props;
}

describe("Foundation Apple read opt-in", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    contextMocks.scanMailPage.mockResolvedValue({
      schema: "seemless.mail_scan.v1",
      scanId: "scan-samas",
      requestedRoles: ["inbox", "junk", "trash", "archive", "sent", "other"],
      upperReceivedAtSeconds: 1,
      nextCursor: null,
      complete: true,
      messages: [],
      coverage: {
        discoveredInScope: 0,
        returnedThisPage: 0,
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
        observedAtSeconds: 2,
        storeUpdatedAtSeconds: 1,
        newestMessageReceivedAtSeconds: null,
      },
      rawMailContentPersisted: false,
      writesToMailbox: false,
      appliedSubjectSenderKeyword: "Samas",
      appliedSinceReceivedAtSeconds: null,
      appliedBeforeReceivedAtSeconds: null,
    });
    contextMocks.loadMailMessages.mockResolvedValue([mail]);
    contextMocks.readMailMessage.mockResolvedValue(mailDetail);
    contextMocks.loadCalendarEvents.mockResolvedValue([event]);
    contextMocks.loadNotes.mockResolvedValue([note]);
    contextMocks.readNote.mockResolvedValue(noteDetail);
    contextMocks.loadReminders.mockResolvedValue([reminder]);
    contextMocks.searchContacts.mockResolvedValue([contact]);
  });

  it("blocks every direct Apple read command before any native adapter is called", async () => {
    const cases: Array<{ command: FoundationCommand; memory?: FoundationCommandMemory }> = [
      { command: command("show_daily_briefing", "daily_briefing") },
      { command: command("show_payment_items", "payment_triage") },
      { command: command("prepare_next_meeting", "meeting_prep") },
      { command: command("show_recent_emails", "load_mail_messages") },
      { command: command("search_mail" as FoundationCommand["kind"], "scan_mail_page", { query: "Samas" }) },
      { command: command("create_email_triage_artifact", "email_triage_artifact") },
      { command: command("open_latest_email", "read_mail_message"), memory: { latestEmailId: mail.id } },
      { command: command("summarize_latest_email", "analyze_mail_message"), memory: { latestEmailId: mail.id } },
      { command: command("show_today_calendar", "load_calendar_events") },
      { command: command("show_reminders", "load_reminders") },
      { command: command("show_recent_notes", "load_notes") },
      { command: command("open_latest_note", "read_note"), memory: { latestNoteId: note.id } },
      { command: command("find_contacts", "search_contacts") },
    ];

    for (const testCase of cases) {
      const result = await runFoundationCommand(
        testCase.command,
        createInitialWorkspaceSession(),
        testCase.memory ?? {},
        { appleAppBridgeEnabled: false },
      );
      const props = resultProps(result);
      expect(props).toMatchObject({
        title: "Apple app access is off",
        status: "needs-configuration",
        didOpenExternalApp: false,
        detail: {
          privacyGate: "apple_app_bridge_opt_in",
          bridgeEnabled: false,
          readAttempted: false,
          adapterCalled: false,
          externalWrite: false,
        },
      });
    }

    expect(contextMocks.loadMailMessages).not.toHaveBeenCalled();
    expect(contextMocks.scanMailPage).not.toHaveBeenCalled();
    expect(contextMocks.readMailMessage).not.toHaveBeenCalled();
    expect(contextMocks.loadCalendarEvents).not.toHaveBeenCalled();
    expect(contextMocks.loadNotes).not.toHaveBeenCalled();
    expect(contextMocks.readNote).not.toHaveBeenCalled();
    expect(contextMocks.loadReminders).not.toHaveBeenCalled();
    expect(contextMocks.searchContacts).not.toHaveBeenCalled();
  });

  it("preserves native reads for each Apple source after explicit opt-in", async () => {
    const enabled = { appleAppBridgeEnabled: true };
    const session = createInitialWorkspaceSession();

    await runFoundationCommand(command("show_recent_emails", "load_mail_messages"), session, {}, enabled);
    await runFoundationCommand(
      command("search_mail" as FoundationCommand["kind"], "scan_mail_page", { query: "Samas" }),
      session,
      {},
      enabled,
    );
    await runFoundationCommand(command("open_latest_email", "read_mail_message"), session, { latestEmailId: mail.id }, enabled);
    await runFoundationCommand(command("summarize_latest_email", "analyze_mail_message"), session, { latestEmailId: mail.id }, enabled);
    await runFoundationCommand(command("show_today_calendar", "load_calendar_events"), session, {}, enabled);
    await runFoundationCommand(command("show_reminders", "load_reminders"), session, {}, enabled);
    await runFoundationCommand(command("show_recent_notes", "load_notes"), session, {}, enabled);
    await runFoundationCommand(command("open_latest_note", "read_note"), session, { latestNoteId: note.id }, enabled);
    await runFoundationCommand(command("find_contacts", "search_contacts"), session, {}, enabled);

    expect(contextMocks.loadMailMessages).toHaveBeenCalledTimes(1);
    expect(contextMocks.scanMailPage).toHaveBeenCalledTimes(1);
    expect(contextMocks.readMailMessage).toHaveBeenCalledTimes(2);
    expect(contextMocks.loadCalendarEvents).toHaveBeenCalledTimes(1);
    expect(contextMocks.loadReminders).toHaveBeenCalledTimes(1);
    expect(contextMocks.loadNotes).toHaveBeenCalledTimes(1);
    expect(contextMocks.readNote).toHaveBeenCalledTimes(1);
    expect(contextMocks.searchContacts).toHaveBeenCalledTimes(1);
  });
});
