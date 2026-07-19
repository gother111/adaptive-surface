import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildInboxDashboard, type EmailTriageMessage } from "@/email-intelligence";
import { withDeterministicMailCommandCenter } from "@/email-intelligence/mail-command-center";
import {
  buildEmailDashboardSurfaceProps,
  type EmailDashboardSurfacePropsV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";
import { MailCommandCenterView, retryDailyMail } from "@/surfaces/email-dashboard/MailCommandCenterView";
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

  it("renders distinct compact scanning, failed, stale, and trustworthy-empty states", () => {
    const scanning = emptyFixture("scanning");
    const failed = emptyFixture("failed");
    failed.coverage.errors.push({
      id: "mail-failed",
      mailboxId: null,
      code: "mail_unavailable",
      message: "The local Mail provider did not respond.",
      retryable: true,
    });
    const stale = emptyFixture("stale");
    stale.coverage.errors.push({
      id: "mail-stale",
      mailboxId: null,
      code: "mail_source_stale",
      message: "The local snapshot needs a refresh.",
      retryable: true,
    });
    stale.sourceSnapshot = {
      observedAtSeconds: 1_784_166_000,
      storeUpdatedAtSeconds: 1_784_080_000,
      newestMessageReceivedAtSeconds: 1_784_076_000,
    };

    const scanningMarkup = renderCommandCenter(scanning);
    const failedMarkup = renderCommandCenter(failed);
    const staleMarkup = renderCommandCenter(stale);
    const emptyMarkup = renderCommandCenter(emptyFixture("complete"));

    expect(scanningMarkup).toContain("Checking Mail");
    expect(scanningMarkup).not.toContain("Received</div>");
    expect(failedMarkup).toContain("Mail could not be checked");
    expect(failedMarkup).toContain("Open Settings");
    expect(failedMarkup).toContain("<details");
    expect(staleMarkup).toContain("Mail needs a fresh sync");
    expect(staleMarkup).toContain("current zero is not presented as an empty inbox");
    expect(emptyMarkup).toContain("No mail found today");
    expect(emptyMarkup).toContain("coverage is complete");
  });

  it("treats legacy complete dashboards without freshness evidence as stale", () => {
    const legacy = emptyFixture("complete");
    delete legacy.sourceSnapshot;

    const view = buildMailCommandCenterViewModel(legacy);
    expect(view.status).toBe("stale");
    expect(view.trueEmpty).toBe(false);
    expect(renderCommandCenter(legacy)).toContain("Mail needs a fresh sync");
  });

  it("retries through the full voice route so the native inbox navigator runs", () => {
    const receiveVoiceFinal = vi.fn();

    retryDailyMail(receiveVoiceFinal);

    expect(receiveVoiceFinal).toHaveBeenCalledWith("Catch me up on today's emails");
  });

  it("names each missing mailbox role and exact affected account count", () => {
    const props = fixture();
    props.status = "complete_with_gaps";
    props.coverage.accountRoles = props.coverage.accountRoles.map((entry) => (
      entry.role === "junk" ? { ...entry, status: "not_discovered" as const, mailboxIds: [] } : entry
    ));
    props.coverage.errors.push({
      id: "mailbox-role-not-discovered:junk",
      mailboxId: null,
      code: "mailbox_role_not_discovered",
      message: "Junk was not discovered for 2 configured Mail accounts.",
      retryable: true,
    });

    const view = buildMailCommandCenterViewModel(props);

    expect(view.missingRoleCoverage).toEqual([{ role: "junk", accountCount: 2 }]);
    expect(view.coverageLabel).toBe("Junk missing for 2 accounts.");
  });
});

function renderCommandCenter(props: EmailDashboardSurfacePropsV1) {
  return renderToStaticMarkup(createElement(MailCommandCenterView, {
    surfaceId: "daily-mail-state",
    props,
  }));
}

function emptyFixture(status: EmailDashboardSurfacePropsV1["status"]): EmailDashboardSurfacePropsV1 {
  const messages: EmailTriageMessage[] = [];
  const detailed = buildEmailDashboardSurfaceProps({
    dashboard: buildInboxDashboard({ messages, generatedAt: Date.parse("2026-07-15T18:00:00+02:00") }),
    messages,
    dashboardId: `daily-mail-empty-${status}`,
    revision: 1,
    presentationMode: "command_center",
    scope: {
      accountScope: "all_configured",
      accountIds: ["local-a"],
      mailboxRoles: ["inbox", "junk", "trash"],
      since: "2026-07-15T00:00:00+02:00",
      until: "2026-07-16T00:00:00+02:00",
      untilExclusive: true,
      localDate: "2026-07-15",
      timeZone: "Europe/Stockholm",
    },
  });
  detailed.status = status;
  detailed.sourceSnapshot = {
    observedAtSeconds: 1_784_166_000,
    storeUpdatedAtSeconds: 1_784_165_900,
    newestMessageReceivedAtSeconds: 1_784_080_000,
  };
  detailed.coverage.mailboxes = (["inbox", "junk", "trash"] as const).map((role) => ({
    mailboxId: `local-a-${role}`,
    accountId: "local-a",
    role,
    label: role,
    discovered: 0,
    analyzed: 0,
    unavailable: 0,
    explicitlyExcluded: 0,
    failed: 0,
  }));
  detailed.coverage.accountRoles = (["inbox", "junk", "trash"] as const).map((role) => ({
    accountId: "local-a",
    role,
    status: "present" as const,
    mailboxIds: [`local-a-${role}`],
    discovered: 0,
  }));
  return withDeterministicMailCommandCenter(detailed, messages, status === "scanning" ? "pending" : "fallback");
}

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
  const observedAtSeconds = Math.floor(Date.parse("2026-07-15T18:00:00+02:00") / 1_000);
  detailed.sourceSnapshot = {
    observedAtSeconds,
    storeUpdatedAtSeconds: observedAtSeconds - 60,
    newestMessageReceivedAtSeconds: Math.floor(Date.parse("2026-07-15T09:00:00+02:00") / 1_000),
  };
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
