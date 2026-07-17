import { describe, expect, it } from "vitest";
import { buildInboxDashboard, type EmailTriageMessage } from "@/email-intelligence";
import { withDeterministicMailCommandCenter } from "@/email-intelligence/mail-command-center";
import {
  buildEmailDashboardSurfaceProps,
  validateEmailDashboardSurfaceProps,
} from "@/surfaces/email-dashboard/email-dashboard-contract";

describe("email dashboard surface contract", () => {
  it("accepts a complete typed dashboard and rejects any omitted thread", () => {
    const messages = [message("one"), message("two")];
    const props = buildEmailDashboardSurfaceProps({
      dashboard: buildInboxDashboard({ messages, generatedAt: 100 }),
      messages,
      dashboardId: "dashboard-1",
      revision: 1,
      scope: {
        accountScope: "all_configured",
        accountIds: ["local"],
        mailboxRoles: ["inbox", "junk", "trash"],
        since: "2026-07-11T00:00:00+02:00",
        until: "2026-07-12T00:00:00+02:00",
        untilExclusive: true,
        localDate: "2026-07-11",
        timeZone: "Europe/Stockholm",
      },
    });

    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });

    const omitted = structuredClone(props);
    const owner = omitted.lanes.find((lane) => lane.threadIds.includes("one"));
    if (owner) owner.threadIds = owner.threadIds.filter((id) => id !== "one");

    const result = validateEmailDashboardSurfaceProps(omitted);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("Every thread must appear in exactly one lane; one appeared 0 times.");
  });

  it("accepts a bounded command center and requires every thread to keep an allowed category", () => {
    const messages = [message("one"), message("two")];
    const detailed = buildEmailDashboardSurfaceProps({
      dashboard: buildInboxDashboard({ messages, generatedAt: 100 }),
      messages,
      dashboardId: "dashboard-command-center",
      revision: 1,
      scope: {
        accountScope: "all_configured",
        accountIds: ["local"],
        mailboxRoles: ["inbox", "junk", "trash"],
        since: "2026-07-11T00:00:00+02:00",
        until: "2026-07-12T00:00:00+02:00",
        untilExclusive: true,
        localDate: "2026-07-11",
        timeZone: "Europe/Stockholm",
      },
      presentationMode: "command_center",
    });
    detailed.coverage.accountRoles = (["inbox", "junk", "trash"] as const).map((role) => ({
      accountId: "local",
      role,
      status: "present",
      mailboxIds: detailed.coverage.mailboxes.filter((mailbox) => mailbox.role === role).map((mailbox) => mailbox.mailboxId),
      discovered: detailed.coverage.mailboxes.filter((mailbox) => mailbox.role === role).reduce((sum, mailbox) => sum + mailbox.discovered, 0),
    }));
    const props = withDeterministicMailCommandCenter(detailed, messages, "fallback");

    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });

    const invalid = structuredClone(props);
    invalid.threads[0].projectId = "model-invented-category";
    const result = validateEmailDashboardSurfaceProps(invalid);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("Thread one must resolve to an allowed command-center category.");

    const malformed = structuredClone(props) as unknown as Record<string, unknown>;
    (malformed.presentation as Record<string, unknown>).commandCenter = {};
    expect(() => validateEmailDashboardSurfaceProps(malformed)).not.toThrow();
    expect(validateEmailDashboardSurfaceProps(malformed).errors).toContain(
      "Command-center presentation requires complete typed command-center data.",
    );
  });
});

function message(id: string): EmailTriageMessage {
  return {
    id,
    threadId: id,
    accountId: "local",
    mailbox: "Inbox",
    mailboxRole: "inbox",
    subject: `Message ${id}`,
    sender: `${id}@example.com`,
    receivedAt: "2026-07-11T09:00:00Z",
    isRead: false,
    preview: null,
    body: `Body ${id}`,
    bodyAvailable: true,
  };
}
