import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MailComparisonContext } from "@/surfaces/email-dashboard/MailComparisonContext";
import {
  validateEmailDashboardSurfaceProps,
  type EmailDashboardSurfacePropsV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";

describe("Mail comparison context", () => {
  it("externalizes scope, coverage, freshness, synthesis, and read-only behavior without private Mail fields", () => {
    const props = fixture();
    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });

    const markup = renderToStaticMarkup(createElement(MailComparisonContext, { props }));

    expect(markup).toContain('aria-label="Mail comparison context"');
    expect(markup).toContain("2026-07-15 in Europe/Stockholm");
    expect(markup).toContain("All configured accounts · Inbox, Junk, Trash");
    expect(markup).toContain("Coverage complete for the shown scope");
    expect(markup).toContain("0 primary action groups are compared in this matrix");
    expect(markup).toContain("No additional actionable candidates remain outside this matrix");
    expect(markup).toContain("Generated snapshot");
    expect(markup).toContain("Deterministic synthesis only");
    expect(markup).toContain("Mail remains unchanged");
    expect(markup).toContain('dateTime="2026-07-15T16:00:00.000Z"');
    expect(markup).not.toContain("Confidential acquisition subject");
    expect(markup).not.toContain("private.sender@example.com");
    expect(markup).not.toContain("Private body excerpt");
  });

  it("makes gaps, staleness, and rejected synthesis explicit", () => {
    const props = fixture();
    props.status = "stale";
    props.coverage.discovered = 3;
    props.coverage.analyzed = 1;
    props.coverage.unavailable = 1;
    props.coverage.failed = 1;
    props.coverage.mailboxes[0].discovered = 3;
    props.coverage.mailboxes[0].analyzed = 1;
    props.coverage.mailboxes[0].unavailable = 1;
    props.coverage.mailboxes[0].failed = 1;
    props.coverage.accountRoles[1].status = "degraded";
    props.coverage.errors = [{
      id: "scan-error:1",
      mailboxId: "mailbox:inbox",
      code: "message_unavailable",
      message: "One message was unavailable.",
      retryable: true,
    }];
    const synthesis = props.presentation.commandCenter?.synthesis;
    if (!synthesis) throw new Error("Expected command-center synthesis.");
    synthesis.status = "invalid_response";
    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });

    const markup = renderToStaticMarkup(createElement(MailComparisonContext, { props }));

    expect(markup).toContain("Stale snapshot");
    expect(markup).toContain("Coverage gap visible");
    expect(markup).toContain("1 unavailable; 1 failed; 1 missing or degraded mailbox role; 1 reported scan error");
    expect(markup).toContain("Invalid local refinement was rejected");
    expect(markup).toContain("The deterministic comparison remains available");
  });

  it("discloses the six compared groups and any additional actionable candidates without Mail content", () => {
    const props = fixture();
    const baseThread = props.threads[0];
    const baseEvidence = props.evidence[0];
    const threads = Array.from({ length: 7 }, (_, index) => ({
      ...baseThread,
      threadId: `thread:private:${index + 1}`,
      messageIds: [`message:private:${index + 1}`],
      priorityScore: 100 - index,
      evidenceIds: [`evidence:private:${index + 1}`],
      subject: `Private subject ${index + 1}`,
      participants: [`private.sender.${index + 1}@example.com`],
      attentionReason: `Private excerpt ${index + 1}`,
    }));
    const evidence = threads.map((thread, index) => ({
      ...baseEvidence,
      evidenceId: thread.evidenceIds[0],
      threadId: thread.threadId,
      messageId: thread.messageIds[0],
      excerpt: `Private excerpt ${index + 1}`,
    }));
    props.threads = threads;
    props.evidence = evidence;
    props.lanes[0].threadIds = threads.map((thread) => thread.threadId);
    props.coverage.discovered = 7;
    props.coverage.analyzed = 7;
    props.coverage.bodiesAnalyzed = 7;
    props.coverage.mailboxes[0].discovered = 7;
    props.coverage.mailboxes[0].analyzed = 7;
    props.coverage.accountRoles[0].discovered = 7;
    const commandCenter = props.presentation.commandCenter;
    if (!commandCenter) throw new Error("Expected command-center data.");
    commandCenter.actionGroups = threads.slice(0, 6).map((thread, index) => ({
      actionGroupId: `action-group:${index + 1}`,
      label: "Review action candidate",
      suggestedAction: "Open and review this message before deciding what to do.",
      threadIds: [thread.threadId],
      evidenceIds: [...thread.evidenceIds],
    }));
    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });

    const markup = renderToStaticMarkup(createElement(MailComparisonContext, { props }));

    expect(markup).toContain("6 primary action groups are compared in this matrix");
    expect(markup).toContain("1 additional actionable candidate remains in the full evidence view and is not included in this top-six matrix");
    expect(markup).not.toContain("Private subject");
    expect(markup).not.toContain("private.sender");
    expect(markup).not.toContain("Private excerpt");
  });
});

function fixture(): EmailDashboardSurfacePropsV1 {
  return {
    schema: "seemless.email_dashboard.v1",
    dashboardId: "mail-comparison-context",
    revision: 1,
    generatedAtMs: Date.parse("2026-07-15T18:00:00+02:00"),
    status: "complete",
    scope: {
      accountScope: "all_configured",
      accountIds: ["local-account"],
      mailboxRoles: ["inbox", "junk", "trash"],
      since: "2026-07-15T00:00:00+02:00",
      until: "2026-07-16T00:00:00+02:00",
      untilExclusive: true,
      localDate: "2026-07-15",
      timeZone: "Europe/Stockholm",
    },
    coverage: {
      discovered: 1,
      analyzed: 1,
      unavailable: 0,
      explicitlyExcluded: 0,
      failed: 0,
      bodiesAnalyzed: 1,
      bodiesUnavailable: 0,
      attachmentsAnalyzed: 0,
      attachmentsNotAnalyzed: 0,
      mailboxes: [
        {
          mailboxId: "mailbox:inbox",
          accountId: "local-account",
          role: "inbox",
          label: "Inbox",
          discovered: 1,
          analyzed: 1,
          unavailable: 0,
          explicitlyExcluded: 0,
          failed: 0,
        },
        {
          mailboxId: "mailbox:junk",
          accountId: "local-account",
          role: "junk",
          label: "Junk",
          discovered: 0,
          analyzed: 0,
          unavailable: 0,
          explicitlyExcluded: 0,
          failed: 0,
        },
        {
          mailboxId: "mailbox:trash",
          accountId: "local-account",
          role: "trash",
          label: "Trash",
          discovered: 0,
          analyzed: 0,
          unavailable: 0,
          explicitlyExcluded: 0,
          failed: 0,
        },
      ],
      accountRoles: ["inbox", "junk", "trash"].map((role) => ({
        accountId: "local-account",
        role: role as "inbox" | "junk" | "trash",
        status: "present" as const,
        mailboxIds: [`mailbox:${role}`],
        discovered: role === "inbox" ? 1 : 0,
      })),
      errors: [],
    },
    presentation: {
      mode: "command_center",
      commandCenter: {
        theme: null,
        categories: [{ categoryId: "other", label: "Other" }],
        actionGroups: [],
        duplicateGroups: [],
        synthesis: {
          status: "fallback",
          provider: null,
          model: null,
          warnings: [],
        },
      },
    },
    lanes: [{
      id: "useful",
      title: "Useful",
      description: "Useful context.",
      threadIds: ["thread:private"],
    }],
    threads: [{
      threadId: "thread:private",
      identityStatus: "complete",
      messageIds: ["message:private"],
      laneId: "useful",
      subject: "Confidential acquisition subject",
      participants: ["private.sender@example.com"],
      latestReceivedAt: "2026-07-15T09:00:00+02:00",
      mailboxRoles: ["inbox"],
      unreadCount: 1,
      messageCount: 1,
      priorityScore: 50,
      projectId: "other",
      outcomeKind: "reference",
      attentionReason: "Private body excerpt",
      confidence: { band: "high", calibratedScore: 0.9, reasons: [] },
      assessmentStatus: "assessed",
      evidenceIds: ["evidence:private"],
      suggestedActions: [{ id: "open:private", label: "Open", kind: "open" }],
    }],
    evidence: [{
      evidenceId: "evidence:private",
      threadId: "thread:private",
      messageId: "message:private",
      claimKind: "fact",
      sourceKind: "body_span",
      label: "Private evidence",
      excerpt: "Private body excerpt",
      locator: null,
      availability: "available",
    }],
    provenance: {
      owner: "control_plane",
      kind: "inbox_triage",
      source: "apple_mail",
      sourceCapabilityId: "mail.search",
      fullBodiesRead: true,
      rawAppleContentPersisted: false,
      writesToMailbox: false,
    },
  };
}
