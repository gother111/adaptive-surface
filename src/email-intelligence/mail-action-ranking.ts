import type { MailboxRole } from "@/email-intelligence";
import type {
  EmailDashboardSurfacePropsV1,
  EmailDashboardThreadV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";

const MAILBOX_ROLE_ORDER: readonly MailboxRole[] = [
  "inbox",
  "junk",
  "trash",
  "archive",
  "sent",
  "other",
];

export interface RankedMailCommandCenterActionGroup {
  actionGroupId: string;
  label: string;
  suggestedAction: string;
  threadIds: string[];
  evidenceIds: string[];
  rank: number;
  priorityScore: number;
  latestReceivedAt: string | null;
  latestReceivedAtMs: number | null;
  messageCount: number;
  unreadCount: number;
  mailboxRoles: MailboxRole[];
}

interface MailActionRankKey {
  priorityScore: number;
  latestReceivedAtMs: number | null;
  identity: string;
}

/**
 * Creates a stable opaque token for a Mail identity without directly copying
 * the underlying account or conversation identifier into rendered metadata.
 * This is an identity token, not a security hash; collisions are rejected by
 * the comparison producer.
 */
export function opaqueMailIdentityToken(value: string): string {
  const bytes = new TextEncoder().encode(value);
  return [
    fnv1a64(bytes, 0xcbf29ce484222325n),
    fnv1a64([...bytes].reverse(), 0x84222325cbf29ce4n),
  ].map((part) => part.toString(16).padStart(16, "0")).join("");
}

export function stableMailActionGroupId(threadId: string): string {
  return `mail-action-group:${opaqueMailIdentityToken(threadId)}`;
}

export function stableMailActionAlternativeId(threadId: string): string {
  return `mail-action:${opaqueMailIdentityToken(threadId)}`;
}

export function compareMailActionThreads(
  left: EmailDashboardThreadV1,
  right: EmailDashboardThreadV1,
): number {
  return compareMailActionRankKeys(
    {
      priorityScore: left.priorityScore,
      latestReceivedAtMs: parseTimestamp(left.latestReceivedAt),
      identity: left.threadId,
    },
    {
      priorityScore: right.priorityScore,
      latestReceivedAtMs: parseTimestamp(right.latestReceivedAt),
      identity: right.threadId,
    },
  );
}

/**
 * Projects and ranks action groups using the same app-owned policy as the
 * command-center producer: priority descending, recency descending, then a
 * stable thread-identity tie break. This function never reads message copy.
 */
export function rankMailCommandCenterActionGroups(
  props: EmailDashboardSurfacePropsV1,
): RankedMailCommandCenterActionGroup[] {
  const commandCenter = props.presentation.mode === "command_center"
    ? props.presentation.commandCenter
    : null;
  if (!commandCenter) return [];

  const threadById = new Map(props.threads.map((thread) => [thread.threadId, thread]));
  return commandCenter.actionGroups
    .map((group) => {
      const threads = group.threadIds
        .map((threadId) => threadById.get(threadId))
        .filter((thread): thread is EmailDashboardThreadV1 => Boolean(thread));
      const latestThread = [...threads]
        .map((thread) => ({ thread, timestamp: parseTimestamp(thread.latestReceivedAt) }))
        .filter((entry): entry is { thread: EmailDashboardThreadV1; timestamp: number } => (
          entry.timestamp !== null
        ))
        .sort((left, right) => (
          right.timestamp - left.timestamp
          || compareCodeUnits(left.thread.threadId, right.thread.threadId)
        ))[0];
      const threadIds = unique(group.threadIds);
      return {
        actionGroupId: group.actionGroupId,
        label: group.label,
        suggestedAction: group.suggestedAction,
        threadIds,
        evidenceIds: unique(group.evidenceIds),
        rank: 0,
        priorityScore: Math.max(0, ...threads.map((thread) => thread.priorityScore)),
        latestReceivedAt: latestThread?.thread.latestReceivedAt ?? null,
        latestReceivedAtMs: latestThread?.timestamp ?? null,
        messageCount: new Set(threads.flatMap((thread) => thread.messageIds)).size,
        unreadCount: threads.reduce((sum, thread) => sum + thread.unreadCount, 0),
        mailboxRoles: sortMailboxRoles(unique(threads.flatMap((thread) => thread.mailboxRoles))),
      };
    })
    .sort((left, right) => compareMailActionRankKeys(
      {
        priorityScore: left.priorityScore,
        latestReceivedAtMs: left.latestReceivedAtMs,
        identity: stableGroupRankingIdentity(left.threadIds, left.actionGroupId),
      },
      {
        priorityScore: right.priorityScore,
        latestReceivedAtMs: right.latestReceivedAtMs,
        identity: stableGroupRankingIdentity(right.threadIds, right.actionGroupId),
      },
    ))
    .map((group, index) => ({ ...group, rank: index + 1 }));
}

function compareMailActionRankKeys(left: MailActionRankKey, right: MailActionRankKey): number {
  if (left.priorityScore !== right.priorityScore) return right.priorityScore - left.priorityScore;
  const leftTimestamp = left.latestReceivedAtMs ?? Number.NEGATIVE_INFINITY;
  const rightTimestamp = right.latestReceivedAtMs ?? Number.NEGATIVE_INFINITY;
  if (leftTimestamp !== rightTimestamp) return rightTimestamp - leftTimestamp;
  return compareCodeUnits(left.identity, right.identity);
}

function stableGroupRankingIdentity(threadIds: string[], actionGroupId: string): string {
  if (threadIds.length > 0) return [...threadIds].sort(compareCodeUnits).join("\u0000");
  return actionGroupId;
}

function parseTimestamp(value: string | null): number | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function sortMailboxRoles(roles: MailboxRole[]): MailboxRole[] {
  const position = new Map(MAILBOX_ROLE_ORDER.map((role, index) => [role, index]));
  return [...roles].sort((left, right) => (
    (position.get(left) ?? MAILBOX_ROLE_ORDER.length)
    - (position.get(right) ?? MAILBOX_ROLE_ORDER.length)
    || compareCodeUnits(left, right)
  ));
}

function fnv1a64(bytes: Iterable<number>, seed: bigint): bigint {
  let hash = seed;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}
