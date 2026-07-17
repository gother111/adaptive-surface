import { appOwnedActionCopy } from "@/email-intelligence/mail-command-center";
import {
  opaqueMailIdentityToken,
  rankMailCommandCenterActionGroups,
  stableMailActionAlternativeId,
  stableMailActionGroupId,
  type RankedMailCommandCenterActionGroup,
} from "@/email-intelligence/mail-action-ranking";
import {
  type EmailDashboardSurfacePropsV1,
  validateEmailDashboardSurfaceProps,
} from "@/surfaces/email-dashboard/email-dashboard-contract";
import {
  readWorkspaceSurfaceSemanticMetadata,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
  type WorkspaceSurfaceSemanticMetadataV1,
} from "@/surface-compiler/workspace-semantic-metadata";

export { rankMailCommandCenterActionGroups } from "@/email-intelligence/mail-action-ranking";

export const MAIL_ACTION_GROUP_COMPARISON_POLICY_REQUIREMENT_ID =
  "mail.action-groups.policy.v1";
export const MAIL_ACTION_GROUP_COMPARISON_SCAN_REQUIREMENT_ID =
  "mail.action-groups.scan.v1";
export const MAIL_ACTION_GROUP_COMPARISON_INSPECT_ACTION_ID =
  "mail.action-groups.inspect.v1";
export const MAIL_ACTION_GROUP_COMPARISON_REASON =
  "Authoritative Apple Mail action groups ranked by the app-owned attention policy: priority, then recency, then stable identity.";

export const MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID = "mail-attention-rank";
export const MAIL_ACTION_GROUP_PRIORITY_CRITERION_ID = "mail-priority-score";
export const MAIL_ACTION_GROUP_RECEIVED_CRITERION_ID = "mail-latest-received";
export const MAIL_ACTION_GROUP_MESSAGE_COUNT_CRITERION_ID = "mail-message-count";
export const MAIL_ACTION_GROUP_UNREAD_COUNT_CRITERION_ID = "mail-unread-count";
export const MAIL_ACTION_GROUP_MAILBOX_CRITERION_ID = "mail-mailbox";

const DAILY_MAILBOX_ROLES = ["inbox", "junk", "trash"] as const;
const MAIL_CANDIDATE_ADJECTIVES = [
  "Amber", "Bright", "Calm", "Clear", "Coral", "Gentle", "Golden", "Green",
  "Indigo", "Lively", "Quiet", "Silver", "Soft", "Swift", "Violet", "Warm",
] as const;
const MAIL_CANDIDATE_NOUNS = [
  "Birch", "Cedar", "Clover", "Fern", "Harbor", "Juniper", "Lake", "Maple",
  "Meadow", "Oak", "Pine", "River", "Rowan", "Sage", "Willow", "Wren",
] as const;

export interface MailActionGroupComparisonIntentLike {
  comparisonMode?: "action_groups" | null;
}

export type EmailDashboardWithSemanticMetadataV1 = EmailDashboardSurfacePropsV1 & {
  surfaceCompilerMetadata?: WorkspaceSurfaceSemanticMetadataV1;
};

export type MailActionGroupComparisonBuildResult =
  | {
      status: "ready";
      reason: typeof MAIL_ACTION_GROUP_COMPARISON_REASON;
      metadata: WorkspaceSurfaceSemanticMetadataV1;
      rankedGroups: RankedMailCommandCenterActionGroup[];
    }
  | {
      status: "abstain";
      reason: string;
      metadata: null;
      rankedGroups: [];
    };

export function mailActionGroupEvidenceRequirementId(alternativeId: string): string {
  return `mail.action-groups.evidence.${opaqueMailIdentityToken(alternativeId)}`;
}

export function readValidMailActionGroupComparisonMetadata(
  props: unknown,
): WorkspaceSurfaceSemanticMetadataV1 | null {
  if (!validateEmailDashboardSurfaceProps(props).ok) return null;
  const result = readWorkspaceSurfaceSemanticMetadata(props as Readonly<Record<string, unknown>>);
  return result.status === "valid" && result.metadata.comparison !== null
    ? result.metadata
    : null;
}

/**
 * Compiles only complete, validated, read-only command-center facts. The
 * output contains fixed vocabulary, aggregate values, dates, and opaque IDs;
 * it never carries subjects, senders, excerpts, account IDs, or thread IDs.
 */
export function buildMailActionGroupComparisonMetadata(
  props: EmailDashboardSurfacePropsV1,
): MailActionGroupComparisonBuildResult {
  const cleanProps = stripSemanticMetadata(props);
  if (!validateEmailDashboardSurfaceProps(cleanProps).ok) {
    return abstain("The Mail dashboard contract is invalid.");
  }
  if (!hasCompleteDailyMailCoverage(cleanProps)) {
    return abstain("Complete all-account Inbox, Junk, and Trash coverage is unavailable.");
  }
  const commandCenter = cleanProps.presentation.mode === "command_center"
    ? cleanProps.presentation.commandCenter
    : null;
  if (!commandCenter || commandCenter.actionGroups.length < 2 || commandCenter.actionGroups.length > 6) {
    return abstain("Two to six command-center action groups are required.");
  }

  const threadById = new Map(cleanProps.threads.map((thread) => [thread.threadId, thread]));
  const evidenceById = new Map(cleanProps.evidence.map((evidence) => [evidence.evidenceId, evidence]));
  const actionGroupById = new Map(commandCenter.actionGroups.map((group) => [group.actionGroupId, group]));
  const stableThreadIds = new Set<string>();
  for (const group of commandCenter.actionGroups) {
    if (group.threadIds.length !== 1 || new Set(group.threadIds).size !== 1) {
      return abstain("Every action group must resolve to exactly one stable Mail thread.");
    }
    const threadId = group.threadIds[0];
    const thread = threadById.get(threadId);
    if (
      !thread
      || !threadId.trim()
      || thread.identityStatus !== "complete"
      || stableThreadIds.has(threadId)
      || group.actionGroupId !== stableMailActionGroupId(threadId)
    ) {
      return abstain("An action group lacks a unique app-owned stable identity.");
    }
    stableThreadIds.add(threadId);
    const expectedCopy = appOwnedActionCopy(thread);
    if (group.label !== expectedCopy.label || group.suggestedAction !== expectedCopy.suggestedAction) {
      return abstain("An action group contains copy outside the app-owned safe vocabulary.");
    }
    if (
      group.evidenceIds.length === 0
      || new Set(group.evidenceIds).size !== group.evidenceIds.length
      || group.evidenceIds.some((evidenceId) => {
        const evidence = evidenceById.get(evidenceId);
        return !evidence || evidence.threadId !== threadId || evidence.availability !== "available";
      })
    ) {
      return abstain("An action group lacks available evidence owned by its Mail thread.");
    }
  }

  const rankedGroups = rankMailCommandCenterActionGroups(cleanProps);
  if (rankedGroups.length !== commandCenter.actionGroups.length) {
    return abstain("The action-group ranking projection is incomplete.");
  }
  const alternativeIds = rankedGroups.map((group) => stableMailActionAlternativeId(group.threadIds[0] ?? ""));
  if (new Set(alternativeIds).size !== alternativeIds.length) {
    return abstain("Stable Mail identities collided while producing comparison alternatives.");
  }
  for (const group of rankedGroups) {
    if (
      !actionGroupById.has(group.actionGroupId)
      || group.threadIds.length !== 1
      || group.latestReceivedAt === null
      || group.latestReceivedAtMs === null
      || !Number.isFinite(group.priorityScore)
      || !Number.isInteger(group.messageCount)
      || group.messageCount < 1
      || !Number.isInteger(group.unreadCount)
      || group.unreadCount < 0
      || group.unreadCount > group.messageCount
      || group.mailboxRoles.length === 0
      || group.mailboxRoles.some((role) => !DAILY_MAILBOX_ROLES.includes(role as typeof DAILY_MAILBOX_ROLES[number]))
    ) {
      return abstain("An action group has incomplete or invalid comparison facts.");
    }
  }
  const semanticGroups = [...rankedGroups].sort((left, right) => {
    const leftId = stableMailActionAlternativeId(left.threadIds[0]);
    const rightId = stableMailActionAlternativeId(right.threadIds[0]);
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });
  const visibleAlternativeLabels = semanticGroups.map((group) => (
    privacySafeAlternativeLabel(group.label, cleanProps.dashboardId, group.threadIds[0])
  ));
  if (new Set(visibleAlternativeLabels).size !== visibleAlternativeLabels.length) {
    return abstain("Privacy-safe Mail comparison labels collided.");
  }

  const metadata: WorkspaceSurfaceSemanticMetadataV1 = {
    version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
    comparison: {
      criteria: [
        {
          id: MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID,
          label: "Attention rank",
          valueType: "number",
          direction: "minimize",
          weight: 100,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: MAIL_ACTION_GROUP_PRIORITY_CRITERION_ID,
          label: "Priority score",
          valueType: "number",
          direction: "informational",
          weight: 0,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: MAIL_ACTION_GROUP_RECEIVED_CRITERION_ID,
          label: "Latest received",
          valueType: "date",
          direction: "informational",
          weight: 0,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: MAIL_ACTION_GROUP_MESSAGE_COUNT_CRITERION_ID,
          label: "Messages",
          valueType: "number",
          direction: "informational",
          weight: 0,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: MAIL_ACTION_GROUP_UNREAD_COUNT_CRITERION_ID,
          label: "Unread",
          valueType: "number",
          direction: "informational",
          weight: 0,
          hardMinimum: null,
          hardMaximum: null,
        },
        {
          id: MAIL_ACTION_GROUP_MAILBOX_CRITERION_ID,
          label: "Mailbox",
          valueType: "text",
          direction: "informational",
          weight: 0,
          hardMinimum: null,
          hardMaximum: null,
        },
      ],
      // Stable semantic identity controls column order. Current review order is
      // expressed only by the attention-rank value so a refresh cannot move a
      // learned column merely because its urgency changed.
      alternatives: semanticGroups.map((group, index) => {
        const threadId = group.threadIds[0];
        return {
          id: stableMailActionAlternativeId(threadId),
          label: visibleAlternativeLabels[index],
          values: {
            [MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID]: group.rank,
            [MAIL_ACTION_GROUP_PRIORITY_CRITERION_ID]: group.priorityScore,
            [MAIL_ACTION_GROUP_RECEIVED_CRITERION_ID]: new Date(group.latestReceivedAtMs as number).toISOString(),
            [MAIL_ACTION_GROUP_MESSAGE_COUNT_CRITERION_ID]: group.messageCount,
            [MAIL_ACTION_GROUP_UNREAD_COUNT_CRITERION_ID]: group.unreadCount,
            [MAIL_ACTION_GROUP_MAILBOX_CRITERION_ID]: mailboxLabel(group.mailboxRoles),
          },
        };
      }),
    },
    relations: [],
    sourceObjectBindings: [
      {
        requirementId: MAIL_ACTION_GROUP_COMPARISON_POLICY_REQUIREMENT_ID,
        objectIds: [MAIL_ACTION_GROUP_ATTENTION_RANK_CRITERION_ID],
      },
      {
        requirementId: MAIL_ACTION_GROUP_COMPARISON_SCAN_REQUIREMENT_ID,
        objectIds: [
          MAIL_ACTION_GROUP_PRIORITY_CRITERION_ID,
          MAIL_ACTION_GROUP_RECEIVED_CRITERION_ID,
          MAIL_ACTION_GROUP_MESSAGE_COUNT_CRITERION_ID,
          MAIL_ACTION_GROUP_UNREAD_COUNT_CRITERION_ID,
          MAIL_ACTION_GROUP_MAILBOX_CRITERION_ID,
        ],
      },
      ...semanticGroups.map((group) => {
        const alternativeId = stableMailActionAlternativeId(group.threadIds[0]);
        return {
          requirementId: mailActionGroupEvidenceRequirementId(alternativeId),
          objectIds: [alternativeId],
        };
      }),
    ],
  };
  const readResult = readWorkspaceSurfaceSemanticMetadata({
    [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: metadata,
  });
  if (readResult.status !== "valid") {
    return abstain("The generated Mail comparison metadata failed strict validation.");
  }
  return {
    status: "ready",
    reason: MAIL_ACTION_GROUP_COMPARISON_REASON,
    metadata: readResult.metadata,
    rankedGroups,
  };
}

export function withMailActionGroupComparisonMetadata(
  props: EmailDashboardWithSemanticMetadataV1,
  intent: MailActionGroupComparisonIntentLike | null | undefined,
): EmailDashboardWithSemanticMetadataV1 {
  const cleanProps = stripSemanticMetadata(props);
  if (intent?.comparisonMode !== "action_groups") return cleanProps;
  const result = buildMailActionGroupComparisonMetadata(cleanProps);
  return result.status === "ready"
    ? { ...cleanProps, [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: result.metadata }
    : cleanProps;
}

function hasCompleteDailyMailCoverage(props: EmailDashboardSurfacePropsV1): boolean {
  const accountIds = props.scope.accountIds;
  const exactRoles = [...new Set(props.scope.mailboxRoles)].sort().join(",") === "inbox,junk,trash";
  if (
    props.status !== "complete"
    || props.scope.accountScope !== "all_configured"
    || accountIds.length === 0
    || new Set(accountIds).size !== accountIds.length
    || !exactRoles
    || !props.scope.since
    || !props.scope.until
    || !props.scope.untilExclusive
    || !props.scope.localDate
    || !props.scope.timeZone
    || !isOrderedTimeWindow(props.scope.since, props.scope.until)
    || props.coverage.unavailable !== 0
    || props.coverage.failed !== 0
    || props.coverage.explicitlyExcluded !== 0
    || props.coverage.errors.length !== 0
    || props.coverage.discovered !== props.coverage.analyzed
    || !hasExactThreadMessageCoverage(props)
    || props.provenance.owner !== "control_plane"
    || props.provenance.kind !== "inbox_triage"
    || props.provenance.source !== "apple_mail"
    || props.provenance.sourceCapabilityId !== "mail.search"
    || props.provenance.rawAppleContentPersisted
    || props.provenance.writesToMailbox
  ) {
    return false;
  }
  if (props.coverage.accountRoles.length !== accountIds.length * DAILY_MAILBOX_ROLES.length) {
    return false;
  }
  const expectedAccounts = new Set(accountIds);
  const roleKeys = new Set<string>();
  for (const entry of props.coverage.accountRoles) {
    const key = `${entry.accountId}\u0000${entry.role}`;
    if (
      !expectedAccounts.has(entry.accountId)
      || !DAILY_MAILBOX_ROLES.includes(entry.role as typeof DAILY_MAILBOX_ROLES[number])
      || entry.status !== "present"
      || roleKeys.has(key)
    ) {
      return false;
    }
    roleKeys.add(key);
    const roleMailboxes = props.coverage.mailboxes.filter((mailbox) => (
      mailbox.accountId === entry.accountId && mailbox.role === entry.role
    ));
    const expectedMailboxIds = new Set(roleMailboxes.map((mailbox) => mailbox.mailboxId));
    if (
      new Set(entry.mailboxIds).size !== entry.mailboxIds.length
      || entry.mailboxIds.some((mailboxId) => !expectedMailboxIds.has(mailboxId))
      || expectedMailboxIds.size !== entry.mailboxIds.length
      || entry.discovered !== roleMailboxes.reduce((sum, mailbox) => sum + mailbox.discovered, 0)
    ) {
      return false;
    }
  }
  for (const accountId of accountIds) {
    for (const role of DAILY_MAILBOX_ROLES) {
      if (!roleKeys.has(`${accountId}\u0000${role}`)) return false;
    }
  }
  return props.coverage.mailboxes.every((mailbox) => (
    expectedAccounts.has(mailbox.accountId)
    && DAILY_MAILBOX_ROLES.includes(mailbox.role as typeof DAILY_MAILBOX_ROLES[number])
    && mailbox.unavailable === 0
    && mailbox.failed === 0
    && mailbox.explicitlyExcluded === 0
    && mailbox.discovered === mailbox.analyzed
  ));
}

function hasExactThreadMessageCoverage(props: EmailDashboardSurfacePropsV1): boolean {
  const representedMessageIds = new Set<string>();
  for (const thread of props.threads) {
    for (const messageId of thread.messageIds) {
      if (!messageId.trim() || representedMessageIds.has(messageId)) return false;
      representedMessageIds.add(messageId);
    }
  }
  return representedMessageIds.size === props.coverage.discovered;
}

function isOrderedTimeWindow(since: string, until: string): boolean {
  const sinceMs = Date.parse(since);
  const untilMs = Date.parse(until);
  return Number.isFinite(sinceMs) && Number.isFinite(untilMs) && sinceMs < untilMs;
}

function mailboxLabel(roles: RankedMailCommandCenterActionGroup["mailboxRoles"]): string {
  return roles.map((role) => (
    role === "inbox" ? "Inbox" : role === "junk" ? "Junk" : "Trash"
  )).join(", ");
}

function privacySafeAlternativeLabel(
  appOwnedLabel: string,
  dashboardId: string,
  threadId: string,
): string {
  const token = opaqueMailIdentityToken(`${dashboardId}\u0000${threadId}`);
  const adjective = MAIL_CANDIDATE_ADJECTIVES[Number.parseInt(token.slice(0, 2), 16) % MAIL_CANDIDATE_ADJECTIVES.length];
  const noun = MAIL_CANDIDATE_NOUNS[Number.parseInt(token.slice(2, 4), 16) % MAIL_CANDIDATE_NOUNS.length];
  const number = (Number.parseInt(token.slice(4, 6), 16) % 64) + 1;
  return `${appOwnedLabel} · ${adjective} ${noun} ${number}`;
}

function stripSemanticMetadata(
  props: EmailDashboardWithSemanticMetadataV1,
): EmailDashboardWithSemanticMetadataV1 {
  const record = props as EmailDashboardWithSemanticMetadataV1 & Record<string, unknown>;
  const { [WORKSPACE_SURFACE_SEMANTIC_METADATA_PROP]: _metadata, ...cleanProps } = record;
  return cleanProps as EmailDashboardWithSemanticMetadataV1;
}

function abstain(reason: string): MailActionGroupComparisonBuildResult {
  return { status: "abstain", reason, metadata: null, rankedGroups: [] };
}
