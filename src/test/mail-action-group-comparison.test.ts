import { describe, expect, it } from "vitest";
import { buildInboxDashboard, type EmailTriageMessage } from "@/email-intelligence";
import {
  MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID,
  MAIL_ACTION_GROUP_COMPARISON_POLICY_REQUIREMENT_ID,
  MAIL_ACTION_GROUP_COMPARISON_SCAN_REQUIREMENT_ID,
  buildMailActionGroupComparisonMetadata,
  mailActionGroupEvidenceRequirementId,
  readValidMailActionGroupComparisonMetadata,
  withMailActionGroupComparisonMetadata,
} from "@/email-intelligence/mail-action-group-comparison";
import { withDeterministicMailCommandCenter } from "@/email-intelligence/mail-command-center";
import {
  rankMailCommandCenterActionGroups,
  stableMailActionAlternativeId,
  stableMailActionGroupId,
} from "@/email-intelligence/mail-action-ranking";
import {
  buildEmailDashboardSurfaceProps,
  type EmailDashboardSurfacePropsV1,
  validateEmailDashboardSurfaceProps,
} from "@/surfaces/email-dashboard/email-dashboard-contract";
import {
  readWorkspaceSurfaceSemanticMetadata,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP,
} from "@/surface-compiler/workspace-semantic-metadata";

describe("Mail action-group comparison producer", () => {
  it("emits a strict, privacy-bounded comparison from complete command-center data", () => {
    const props = fixture();
    const result = buildMailActionGroupComparisonMetadata(props);
    if (result.status !== "ready") throw new Error(result.reason);

    expect(result.rankedGroups.map((group) => group.threadIds[0])).toEqual([
      "private-thread-charlie",
      "private-thread-alpha",
      "private-thread-bravo",
    ]);
    expect(result.rankedGroups.map((group) => group.rank)).toEqual([1, 2, 3]);
    const comparison = result.metadata.comparison;
    expect(comparison).not.toBeNull();
    expect(comparison?.criteria.filter((criterion) => criterion.weight > 0)).toEqual([
      expect.objectContaining({
        id: MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID,
        direction: "minimize",
        weight: 100,
      }),
    ]);
    expect(comparison?.alternatives.map((alternative) => alternative.id)).toEqual(
      [...(comparison?.alternatives ?? [])]
        .map((alternative) => alternative.id)
        .sort(),
    );
    const alternativeById = new Map(comparison?.alternatives.map((alternative) => [alternative.id, alternative]));
    for (const group of result.rankedGroups) {
      const alternative = alternativeById.get(stableMailActionAlternativeId(group.threadIds[0]));
      expect(alternative?.values[MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID]).toBe(group.rank);
    }
    const alternatives = comparison?.alternatives ?? [];
    expect(new Set(alternatives.map((alternative) => alternative.label)).size).toBe(alternatives.length);
    expect(alternatives.every((alternative) => / · [A-Z][a-z]+ [A-Z][a-z]+ \d{1,2}$/.test(alternative.label))).toBe(true);

    const bindings = result.metadata.sourceObjectBindings;
    expect(bindings[0]).toEqual({
      requirementId: MAIL_ACTION_GROUP_COMPARISON_POLICY_REQUIREMENT_ID,
      objectIds: [MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID],
    });
    expect(bindings[1]?.requirementId).toBe(MAIL_ACTION_GROUP_COMPARISON_SCAN_REQUIREMENT_ID);
    const alternativeIds = comparison?.alternatives.map((alternative) => alternative.id) ?? [];
    expect(bindings.slice(2).map((binding) => binding.requirementId)).toEqual(
      alternativeIds.map(mailActionGroupEvidenceRequirementId),
    );
    expect(bindings.slice(2).map((binding) => binding.objectIds)).toEqual(
      alternativeIds.map((alternativeId) => [alternativeId]),
    );
    expect(readWorkspaceSurfaceSemanticMetadata({
      [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: result.metadata,
    }).status).toBe("valid");

    const serialized = JSON.stringify(result.metadata);
    expect(serialized).not.toContain("private-thread");
    expect(serialized).not.toContain("private-subject");
    expect(serialized).not.toContain("private-sender");
    expect(serialized).not.toContain("private-body");
    expect(serialized).not.toContain("evidence:");
    expect(serialized).not.toContain("private-account");
  });

  it("keeps group and alternative identity stable while rank changes in place", () => {
    const before = fixture();
    const after = structuredClone(before);
    const alpha = after.threads.find((thread) => thread.threadId === "private-thread-alpha");
    const charlie = after.threads.find((thread) => thread.threadId === "private-thread-charlie");
    if (!alpha || !charlie) throw new Error("Expected fixture threads.");
    alpha.priorityScore = 100;
    charlie.priorityScore = 90;

    const beforeResult = buildMailActionGroupComparisonMetadata(before);
    const afterResult = buildMailActionGroupComparisonMetadata(after);
    if (beforeResult.status !== "ready") throw new Error(beforeResult.reason);
    if (afterResult.status !== "ready") throw new Error(afterResult.reason);

    expect(beforeResult.metadata.comparison?.alternatives.map((item) => item.id)).toEqual(
      afterResult.metadata.comparison?.alternatives.map((item) => item.id),
    );
    expect(before.presentation.commandCenter?.actionGroups.map((group) => group.actionGroupId).sort()).toEqual(
      after.presentation.commandCenter?.actionGroups.map((group) => group.actionGroupId).sort(),
    );
    const beforeRanks = Object.fromEntries((beforeResult.metadata.comparison?.alternatives ?? []).map((item) => [
      item.id,
      item.values[MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID],
    ]));
    const afterRanks = Object.fromEntries((afterResult.metadata.comparison?.alternatives ?? []).map((item) => [
      item.id,
      item.values[MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID],
    ]));
    expect(beforeRanks).not.toEqual(afterRanks);
    expect(afterRanks[stableMailActionAlternativeId("private-thread-alpha")]).toBe(1);
  });

  it("disambiguates duplicate app-owned labels with stable dashboard-scoped aliases", () => {
    const props = fixture();
    const groups = props.presentation.commandCenter?.actionGroups ?? [];
    const inboxGroups = groups.filter((group) => (
      props.threads.find((thread) => thread.threadId === group.threadIds[0])?.mailboxRoles.includes("inbox")
    ));
    const [firstGroup, secondGroup] = inboxGroups;
    const firstThread = props.threads.find((thread) => thread.threadId === firstGroup?.threadIds[0]);
    const secondThread = props.threads.find((thread) => thread.threadId === secondGroup?.threadIds[0]);
    if (!firstGroup || !secondGroup || !firstThread || !secondThread) {
      throw new Error("Expected two Inbox action groups.");
    }
    secondThread.projectId = firstThread.projectId;
    secondGroup.label = firstGroup.label;
    secondGroup.suggestedAction = firstGroup.suggestedAction;
    const rawLabels = props.presentation.commandCenter?.actionGroups.map((group) => group.label) ?? [];
    expect(new Set(rawLabels).size).toBeLessThan(rawLabels.length);

    const firstResult = buildMailActionGroupComparisonMetadata(props);
    const secondResult = buildMailActionGroupComparisonMetadata(structuredClone(props));
    if (firstResult.status !== "ready") throw new Error(firstResult.reason);
    if (secondResult.status !== "ready") throw new Error(secondResult.reason);

    const firstLabels = firstResult.metadata.comparison?.alternatives.map((item) => item.label) ?? [];
    const secondLabels = secondResult.metadata.comparison?.alternatives.map((item) => item.label) ?? [];
    expect(new Set(firstLabels).size).toBe(firstLabels.length);
    expect(firstLabels).toEqual(secondLabels);
    expect(JSON.stringify(firstLabels)).not.toContain("private-thread");
  });

  it("shares one deterministic ranking projection with rank-independent action-group IDs", () => {
    const props = fixture();
    const commandCenter = props.presentation.commandCenter;
    if (!commandCenter) throw new Error("Expected command-center fixture.");
    commandCenter.actionGroups.reverse();

    expect(rankMailCommandCenterActionGroups(props).map((group) => group.threadIds[0])).toEqual([
      "private-thread-charlie",
      "private-thread-alpha",
      "private-thread-bravo",
    ]);
    for (const group of commandCenter.actionGroups) {
      expect(group.actionGroupId).toBe(stableMailActionGroupId(group.threadIds[0]));
      expect(group.actionGroupId).not.toMatch(/fallback-action:\d/);
    }
  });

  it.each([
    ["incomplete coverage", (props: EmailDashboardSurfacePropsV1) => {
      props.status = "complete_with_gaps";
      props.coverage.errors.push({
        id: "gap",
        mailboxId: null,
        code: "gap",
        message: "Coverage gap",
        retryable: true,
      });
    }],
    ["one option", (props: EmailDashboardSurfacePropsV1) => {
      props.presentation.commandCenter?.actionGroups.splice(1);
    }],
    ["grouped identities", (props: EmailDashboardSurfacePropsV1) => {
      const groups = props.presentation.commandCenter?.actionGroups;
      if (!groups) return;
      const removed = groups.splice(1, 1)[0];
      groups[0].threadIds.push(...removed.threadIds);
      groups[0].evidenceIds.push(...removed.evidenceIds);
    }],
    ["degraded thread identity", (props: EmailDashboardSurfacePropsV1) => {
      props.threads[0].identityStatus = "degraded";
    }],
    ["invalid received timestamp", (props: EmailDashboardSurfacePropsV1) => {
      props.threads[0].latestReceivedAt = "not-a-date";
    }],
    ["unavailable evidence", (props: EmailDashboardSurfacePropsV1) => {
      const evidenceId = props.presentation.commandCenter?.actionGroups[0]?.evidenceIds[0];
      const evidence = props.evidence.find((item) => item.evidenceId === evidenceId);
      if (evidence) evidence.availability = "unavailable";
    }],
    ["untrusted action copy", (props: EmailDashboardSurfacePropsV1) => {
      const group = props.presentation.commandCenter?.actionGroups[0];
      if (group) group.label = "private-subject-alpha";
    }],
    ["coverage larger than represented thread messages", (props: EmailDashboardSurfacePropsV1) => {
      props.coverage.discovered += 1;
      props.coverage.analyzed += 1;
      const mailbox = props.coverage.mailboxes.find((item) => item.role === "inbox");
      const accountRole = props.coverage.accountRoles.find((item) => item.role === "inbox");
      if (mailbox) {
        mailbox.discovered += 1;
        mailbox.analyzed += 1;
      }
      if (accountRole) accountRole.discovered += 1;
    }],
    ["duplicate message ownership inside a thread", (props: EmailDashboardSurfacePropsV1) => {
      props.threads[0].messageIds.push(props.threads[0].messageIds[0]);
    }],
    ["blank represented message identity", (props: EmailDashboardSurfacePropsV1) => {
      props.threads[0].messageIds[0] = " ";
    }],
  ] as const)("abstains on %s", (_label, mutate) => {
    const props = fixture();
    mutate(props);
    expect(buildMailActionGroupComparisonMetadata(props)).toMatchObject({
      status: "abstain",
      metadata: null,
      rankedGroups: [],
    });
  });

  it("attaches only for action-group comparison intent and strips stale metadata otherwise", () => {
    const props = fixture();
    const attached = withMailActionGroupComparisonMetadata(props, { comparisonMode: "action_groups" });
    expect(attached.surfaceCompilerMetadata).toBeDefined();
    expect(validateEmailDashboardSurfaceProps(attached)).toEqual({ ok: true, errors: [] });

    const ordinary = withMailActionGroupComparisonMetadata(attached, { comparisonMode: null });
    expect(WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP in ordinary).toBe(false);

    const incomplete = structuredClone(attached);
    incomplete.status = "complete_with_gaps";
    const failedClosed = withMailActionGroupComparisonMetadata(incomplete, { comparisonMode: "action_groups" });
    expect(WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP in failedClosed).toBe(false);
  });

  it("rejects structurally valid comparison metadata when the Mail dashboard is invalid", () => {
    const attached = withMailActionGroupComparisonMetadata(fixture(), { comparisonMode: "action_groups" });
    expect(readValidMailActionGroupComparisonMetadata(attached)).not.toBeNull();

    const invalidDashboard = structuredClone(attached);
    invalidDashboard.threads[0].priorityScore = Number.POSITIVE_INFINITY;
    expect(readWorkspaceSurfaceSemanticMetadata({
      [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: invalidDashboard.surfaceCompilerMetadata,
    }).status).toBe("valid");
    expect(validateEmailDashboardSurfaceProps(invalidDashboard).ok).toBe(false);
    expect(readValidMailActionGroupComparisonMetadata(invalidDashboard)).toBeNull();
  });
});

function fixture(): EmailDashboardSurfacePropsV1 {
  const messages: EmailTriageMessage[] = [
    message(
      "alpha",
      "private-thread-alpha",
      "inbox",
      "2026-07-15T09:00:00+02:00",
      "private-subject-alpha invoice",
      "Please approve this private-body-alpha invoice by today.",
    ),
    message(
      "bravo",
      "private-thread-bravo",
      "trash",
      "2026-07-15T12:00:00+02:00",
      "private-subject-bravo security alert",
      "Please verify this private-body-bravo account today.",
    ),
    message(
      "charlie",
      "private-thread-charlie",
      "inbox",
      "2026-07-15T11:00:00+02:00",
      "private-subject-charlie contract",
      "Please approve this private-body-charlie contract by today.",
    ),
  ];
  const props = buildEmailDashboardSurfaceProps({
    dashboard: buildInboxDashboard({
      messages,
      generatedAt: Date.parse("2026-07-15T18:00:00+02:00"),
    }),
    messages,
    dashboardId: "daily-mail-2026-07-15",
    revision: 1,
    presentationMode: "command_center",
    scope: {
      accountScope: "all_configured",
      accountIds: ["private-account"],
      mailboxRoles: ["inbox", "junk", "trash"],
      since: "2026-07-15T00:00:00+02:00",
      until: "2026-07-16T00:00:00+02:00",
      untilExclusive: true,
      localDate: "2026-07-15",
      timeZone: "Europe/Stockholm",
    },
  });
  props.coverage.accountRoles = (["inbox", "junk", "trash"] as const).map((role) => ({
    accountId: "private-account",
    role,
    status: "present" as const,
    mailboxIds: props.coverage.mailboxes
      .filter((mailbox) => mailbox.accountId === "private-account" && mailbox.role === role)
      .map((mailbox) => mailbox.mailboxId),
    discovered: props.coverage.mailboxes
      .filter((mailbox) => mailbox.accountId === "private-account" && mailbox.role === role)
      .reduce((sum, mailbox) => sum + mailbox.discovered, 0),
  }));
  return withDeterministicMailCommandCenter(props, messages, "fallback");
}

function message(
  id: string,
  threadId: string,
  mailboxRole: EmailTriageMessage["mailboxRole"],
  receivedAt: string,
  subject: string,
  body: string,
): EmailTriageMessage {
  return {
    id: `private-message-${id}`,
    threadId,
    accountId: "private-account",
    identityStatus: "complete",
    mailboxId: `private-account-${mailboxRole}`,
    mailbox: mailboxRole === "inbox" ? "Inbox" : mailboxRole === "junk" ? "Junk" : "Trash",
    mailboxRole,
    subject,
    sender: `private-sender-${id}@example.com`,
    receivedAt,
    isRead: id === "bravo",
    preview: body,
    body,
    bodyAvailable: true,
  };
}
