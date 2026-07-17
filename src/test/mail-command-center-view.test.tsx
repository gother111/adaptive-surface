import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildInboxDashboard, type EmailTriageMessage } from "@/email-intelligence";
import { withDeterministicMailCommandCenter } from "@/email-intelligence/mail-command-center";
import {
  buildEmailDashboardSurfaceProps,
  type EmailDashboardSurfacePropsV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";
import { MailCommandCenterView } from "@/surfaces/email-dashboard/MailCommandCenterView";
import { buildMailCommandCenterViewModel } from "@/surfaces/email-dashboard/mail-command-center-view-model";

describe("Mail command center", () => {
  it("derives totals from authoritative coverage rather than synthesis text", () => {
    const props = fixture();
    const view = buildMailCommandCenterViewModel(props);

    expect(view.totalReceived).toBe(3);
    expect(view.inboxCount).toBe(1);
    expect(view.junkCount).toBe(1);
    expect(view.trashCount).toBe(1);
    expect(view.accountCount).toBe(2);
    expect(view.categories.reduce((total, category) => total + category.messageCount, 0)).toBe(3);
    expect(view.actions.length).toBeLessThanOrEqual(6);
    expect(view.coverageComplete).toBe(true);
  });

  it("renders a compact overview without the detailed evidence rail", () => {
    const markup = renderToStaticMarkup(createElement(MailCommandCenterView, {
      surfaceId: "daily-mail",
      props: fixture(),
    }));

    expect(markup).toContain("Daily Mail command center");
    expect(markup).toContain("Needs your attention");
    expect(markup).toContain("Your lanes");
    expect(markup).toContain("What happened");
    expect(markup).toContain("Read-only");
    expect(markup).not.toContain("Why and evidence");
    expect(markup).not.toContain("<main");
    expect(markup).toContain('<section aria-labelledby="daily-mail-actions-title">');
  });

  it("discloses when Qwen assisted only one of several unresolved threads", () => {
    const props = fixture();
    const synthesis = props.presentation.commandCenter?.synthesis;
    if (!synthesis) throw new Error("Expected command-center synthesis metadata.");
    synthesis.status = "used";
    synthesis.provider = "ollama";
    synthesis.model = "qwen3.5:27b";
    synthesis.warnings = ["Qwen reviewed 1 isolated unresolved thread; deterministic categorization remained authoritative for 2 additional unresolved threads."];

    const markup = renderToStaticMarkup(createElement(MailCommandCenterView, {
      surfaceId: "daily-mail",
      props,
    }));

    expect(markup).toContain("Qwen assisted");
    expect(markup).toContain("Other unresolved categories remain deterministic");
  });
});

function fixture(): EmailDashboardSurfacePropsV1 {
  const messages: EmailTriageMessage[] = [
    message("interview", "local-a", "inbox", "Interview invitation", "Please choose an interview time."),
    message("invoice", "local-a", "trash", "Invoice available", "Your invoice needs payment."),
    message("newsletter", "local-b", "junk", "Weekly newsletter", "Optional newsletter digest."),
  ];
  const detailed = buildEmailDashboardSurfaceProps({
    dashboard: buildInboxDashboard({ messages, generatedAt: Date.parse("2026-07-15T18:00:00+02:00") }),
    messages,
    dashboardId: "daily-mail-2026-07-15",
    revision: 1,
    presentationMode: "command_center",
    scope: {
      accountScope: "all_configured",
      accountIds: ["local-a", "local-b"],
      mailboxRoles: ["inbox", "junk", "trash"],
      since: "2026-07-15T00:00:00+02:00",
      until: "2026-07-16T00:00:00+02:00",
      untilExclusive: true,
      localDate: "2026-07-15",
      timeZone: "Europe/Stockholm",
    },
  });
  detailed.coverage.accountRoles = ["local-a", "local-b"].flatMap((accountId) => (
    ["inbox", "junk", "trash"] as const
  ).map((role) => ({
    accountId,
    role,
    status: "present" as const,
    mailboxIds: detailed.coverage.mailboxes
      .filter((mailbox) => mailbox.accountId === accountId && mailbox.role === role)
      .map((mailbox) => mailbox.mailboxId),
    discovered: detailed.coverage.mailboxes
      .filter((mailbox) => mailbox.accountId === accountId && mailbox.role === role)
      .reduce((sum, mailbox) => sum + mailbox.discovered, 0),
  })));
  return withDeterministicMailCommandCenter(detailed, messages, "fallback");
}

function message(
  id: string,
  accountId: string,
  mailboxRole: EmailTriageMessage["mailboxRole"],
  subject: string,
  body: string,
): EmailTriageMessage {
  return {
    id,
    threadId: id,
    accountId,
    mailbox: mailboxRole === "inbox" ? "Inbox" : mailboxRole === "junk" ? "Junk" : "Trash",
    mailboxRole,
    subject,
    sender: `${id}@example.com`,
    receivedAt: "2026-07-15T09:00:00+02:00",
    isRead: false,
    preview: body,
    body,
    bodyAvailable: true,
  };
}
