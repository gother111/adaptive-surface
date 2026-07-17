import type { EmailTriageMessage } from "@/email-intelligence";
import {
  MAIL_COMMAND_CENTER_CATEGORIES,
  MAIL_COMMAND_CENTER_FALLBACK_CATEGORY_ID,
} from "@/email-intelligence/mail-command-center-profile";
import {
  compareMailActionThreads,
  stableMailActionGroupId,
} from "@/email-intelligence/mail-action-ranking";
import type {
  EmailDashboardCommandCenterV1,
  EmailDashboardOutcomeKind,
  EmailDashboardSurfacePropsV1,
  EmailDashboardThreadV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";

export function withDeterministicMailCommandCenter(
  props: EmailDashboardSurfacePropsV1,
  messages: EmailTriageMessage[],
  synthesisStatus: EmailDashboardCommandCenterV1["synthesis"]["status"] = "pending",
  warnings: string[] = [],
): EmailDashboardSurfacePropsV1 {
  const messagesByThread = groupBy(messages, (message) => message.threadId);
  const threads = props.threads.map((thread) => {
    const threadMessages = messagesByThread.get(thread.threadId) ?? [];
    return {
      ...thread,
      projectId: inferCategory(threadMessages),
      outcomeKind: inferOutcome(thread, threadMessages),
    };
  });
  const sortedActionCandidates = [...threads]
    .filter(isPrimaryActionCandidate)
    .sort(compareMailActionThreads)
    .slice(0, 6);
  const actionGroups = sortedActionCandidates.map((thread) => ({
    actionGroupId: stableMailActionGroupId(thread.threadId),
    ...appOwnedActionCopy(thread),
    threadIds: [thread.threadId],
    evidenceIds: thread.evidenceIds.slice(0, 4),
  }));
  const duplicateGroups = exactDuplicateGroups(messages, threads);

  return {
    ...props,
    threads,
    presentation: {
      mode: "command_center",
      commandCenter: {
        theme: null,
        categories: MAIL_COMMAND_CENTER_CATEGORIES.map(({ categoryId, label }) => ({ categoryId, label })),
        actionGroups,
        duplicateGroups,
        synthesis: {
          status: synthesisStatus,
          provider: synthesisStatus === "pending" ? "ollama" : null,
          model: synthesisStatus === "pending" ? "qwen3.5:27b" : null,
          warnings: unique(warnings),
        },
      },
    },
  };
}

export function appOwnedActionCopy(thread: EmailDashboardThreadV1) {
  if (thread.mailboxRoles.some((role) => role === "junk" || role === "trash")) {
    return {
      label: "Review a message from Junk or Trash",
      suggestedAction: "Verify the sender and context before deciding whether to act.",
    };
  }
  const category = MAIL_COMMAND_CENTER_CATEGORIES.find((item) => item.categoryId === thread.projectId);
  return {
    label: `${category?.label ?? "Mail"}: review message`,
    suggestedAction: "Open and review this message before deciding what to do.",
  };
}

function inferCategory(messages: EmailTriageMessage[]) {
  const text = messages
    .flatMap((message) => [message.subject, message.sender, message.preview, message.body])
    .filter((value): value is string => Boolean(value))
    .join("\n")
    .toLocaleLowerCase();
  let best: { id: string; score: number } | null = null;
  for (const category of MAIL_COMMAND_CENTER_CATEGORIES) {
    if (category.categoryId === MAIL_COMMAND_CENTER_FALLBACK_CATEGORY_ID) continue;
    const candidates = [category.label, ...category.aliases]
      .map((value) => value.toLocaleLowerCase().trim())
      .filter(Boolean);
    const score = candidates.reduce((sum, candidate) => sum + (text.includes(candidate) ? candidate.length : 0), 0);
    if (score > 0 && (!best || score > best.score)) best = { id: category.categoryId, score };
  }
  return best?.id ?? MAIL_COMMAND_CENTER_FALLBACK_CATEGORY_ID;
}

function inferOutcome(
  thread: EmailDashboardThreadV1,
  messages: EmailTriageMessage[],
): EmailDashboardOutcomeKind {
  const text = messages
    .flatMap((message) => [message.subject, message.preview, message.body])
    .filter((value): value is string => Boolean(value))
    .join("\n")
    .toLocaleLowerCase();
  const patterns: Array<[EmailDashboardOutcomeKind, RegExp]> = [
    ["interview", /\binterview|video[- ]?call|träffa dig|intervju\b/],
    ["lead", /\bnew (?:lead|inquiry|enquiry)|private dining inquiry|förfrågan\b/],
    ["rejection", /\bunfortunately|not (?:move|moving) forward|thank you for your interest|avslag\b/],
    ["invoice", /\binvoice|faktura\b/],
    ["refund", /\brefund|återbetalning\b/],
    ["payment", /\bpayment|purchase was declined|betalning|köpet nekades\b/],
    ["security", /\bsecurity alert|suspicious|unrecognized|unauthori[sz]ed|säkerhetsvarning\b/],
    ["verification", /\bverification code|one[- ]time code|verifieringskod\b/],
    ["account_change", /\bdelete (?:the |your )?account|account deletion|gdpr|konto.*rader\b/],
    ["booking", /\bbooking|reservation|bokning\b/],
    ["travel", /\bflight|airline|car rental|travel|flyg|resa\b/],
    ["delivery", /\bdelivery|shipment|tracking number|leverans|spårning\b/],
    ["application_update", /\bapplication|candidate|recruitment process|ansökan|rekrytering\b/],
    ["receipt", /\breceipt|kvitto\b/],
    ["confirmation", /\bconfirmed|confirmation|acknowledg|bekräft\b/],
    ["newsletter", /\bnewsletter|digest|nyhetsbrev\b/],
    ["promotion", /\bdiscount|offer expires|save \d+%|promotion|rabatt\b/],
    ["status_update", /\bstatus update|progress update|uppdatering\b/],
  ];
  for (const [outcome, pattern] of patterns) {
    if (pattern.test(text)) return outcome;
  }
  if (thread.laneId === "attention_now" || thread.priorityScore >= 90) return "action_request";
  if (thread.laneId === "low_priority") return "none";
  return "unsure";
}

function isPrimaryActionCandidate(thread: EmailDashboardThreadV1) {
  return thread.laneId === "attention_now"
    || thread.priorityScore >= 90
    || thread.assessmentStatus === "unavailable";
}

function exactDuplicateGroups(
  messages: EmailTriageMessage[],
  threads: EmailDashboardThreadV1[],
): EmailDashboardCommandCenterV1["duplicateGroups"] {
  const threadByMessage = new Map(threads.flatMap((thread) => thread.messageIds.map((id) => [id, thread.threadId] as const)));
  const groups = groupBy(
    messages.filter((message) => Boolean(message.exactDuplicateGroupId)),
    (message) => message.exactDuplicateGroupId as string,
  );
  return [...groups.entries()]
    .filter(([, groupedMessages]) => groupedMessages.length > 1)
    .map(([duplicateGroupId, groupedMessages]) => {
      const messageIds = groupedMessages.map((message) => message.id);
      const threadIds = unique(messageIds.map((messageId) => threadByMessage.get(messageId)).filter((id): id is string => Boolean(id)));
      const evidenceIds = unique(threadIds.flatMap((threadId) => threads.find((thread) => thread.threadId === threadId)?.evidenceIds.slice(0, 2) ?? []));
      return {
        duplicateGroupId,
        kind: "exact_duplicate" as const,
        label: "Exact duplicate copies",
        messageIds,
        threadIds,
        evidenceIds,
      };
    });
}

function groupBy<T>(items: T[], keyFor: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFor(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}
