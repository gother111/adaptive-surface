import { describe, expect, it } from "vitest";
import { buildInboxDashboard, type EmailTriageMessage } from "@/email-intelligence";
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
        accountIds: ["local"],
        mailboxRoles: ["inbox", "junk", "trash"],
        since: null,
        until: null,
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
