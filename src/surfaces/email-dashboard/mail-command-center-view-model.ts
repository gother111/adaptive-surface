import { rankMailCommandCenterActionGroups } from "@/email-intelligence/mail-action-ranking";
import type {
  EmailDashboardOutcomeKind,
  EmailDashboardSurfacePropsV1,
  EmailDashboardThreadV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";

export interface MailCommandCenterViewModel {
  dateLabel: string;
  status: EmailDashboardSurfacePropsV1["status"];
  totalReceived: number;
  inboxCount: number;
  junkCount: number;
  trashCount: number;
  accountCount: number;
  theme: string | null;
  actions: Array<{
    id: string;
    label: string;
    suggestedAction: string;
    messageCount: number;
    mailboxRoles: string[];
    priorityScore: number;
  }>;
  actionableOutsidePrimary: number;
  categories: Array<{
    id: string;
    label: string;
    messageCount: number;
    percentage: number;
  }>;
  outcomes: Array<{
    id: EmailDashboardOutcomeKind;
    label: string;
    messageCount: number;
  }>;
  duplicateGroupCount: number;
  duplicateMessageCount: number;
  synthesisStatus: string;
  synthesisPartial: boolean;
  coverageComplete: boolean;
  coverageLabel: string;
}

export function buildMailCommandCenterViewModel(
  props: EmailDashboardSurfacePropsV1,
): MailCommandCenterViewModel {
  const commandCenter = props.presentation.commandCenter;
  if (props.presentation.mode !== "command_center" || !commandCenter) {
    throw new Error("Mail command-center view model requires command-center presentation data.");
  }
  const folderCount = (role: string) => props.coverage.mailboxes
    .filter((mailbox) => mailbox.role === role)
    .reduce((sum, mailbox) => sum + mailbox.discovered, 0);
  const accountIds = new Set([
    ...props.coverage.mailboxes.map((mailbox) => mailbox.accountId),
    ...props.coverage.accountRoles.map((entry) => entry.accountId),
  ]);
  const actions = rankMailCommandCenterActionGroups(props);
  const representedThreads = new Set(commandCenter.actionGroups.flatMap((group) => group.threadIds));
  const actionableOutsidePrimary = props.threads.filter((thread) => (
    (thread.laneId === "attention_now" || thread.priorityScore >= 90 || thread.assessmentStatus === "unavailable")
    && !representedThreads.has(thread.threadId)
  )).length;

  const categories = commandCenter.categories
    .map((category) => {
      const messageCount = uniqueMessageCount(props.threads.filter((thread) => thread.projectId === category.categoryId));
      return {
        id: category.categoryId,
        label: category.label,
        messageCount,
        percentage: props.coverage.discovered > 0 ? Math.round((messageCount / props.coverage.discovered) * 100) : 0,
      };
    })
    .filter((category) => category.messageCount > 0)
    .sort((left, right) => right.messageCount - left.messageCount || left.label.localeCompare(right.label));
  const outcomes = OUTCOME_ORDER
    .map((outcome) => ({
      id: outcome,
      label: OUTCOME_LABELS[outcome],
      messageCount: uniqueMessageCount(props.threads.filter((thread) => thread.outcomeKind === outcome)),
    }))
    .filter((outcome) => outcome.messageCount > 0 && outcome.id !== "none" && outcome.id !== "unsure");
  const duplicateMessageIds = unique(commandCenter.duplicateGroups.flatMap((group) => group.messageIds));
  const hasCoverageGaps = props.coverage.unavailable + props.coverage.failed > 0
    || props.coverage.errors.length > 0
    || props.coverage.accountRoles.some((entry) => entry.status !== "present");
  const coverageComplete = props.status === "complete"
    && accountIds.size > 0
    && !hasCoverageGaps
    && props.coverage.discovered === props.coverage.analyzed + props.coverage.explicitlyExcluded;

  return {
    dateLabel: props.scope.localDate ?? "Today",
    status: props.status,
    totalReceived: props.coverage.discovered,
    inboxCount: folderCount("inbox"),
    junkCount: folderCount("junk"),
    trashCount: folderCount("trash"),
    accountCount: accountIds.size,
    theme: commandCenter.theme?.label ?? null,
    actions: actions.map((action) => ({
      id: action.actionGroupId,
      label: action.label,
      suggestedAction: action.suggestedAction,
      messageCount: action.messageCount,
      mailboxRoles: action.mailboxRoles,
      priorityScore: action.priorityScore,
    })),
    actionableOutsidePrimary,
    categories,
    outcomes,
    duplicateGroupCount: commandCenter.duplicateGroups.length,
    duplicateMessageCount: duplicateMessageIds.length,
    synthesisStatus: commandCenter.synthesis.status,
    synthesisPartial: commandCenter.synthesis.status === "used"
      && commandCenter.synthesis.warnings.some((warning) => warning.startsWith("Qwen reviewed")),
    coverageComplete,
    coverageLabel: props.status === "scanning"
      ? "Scanning all configured accounts across Inbox, Junk, and Trash."
      : props.status === "failed"
        ? "The Mail scan failed before coverage could be proven."
        : coverageComplete
          ? `${accountIds.size} account${accountIds.size === 1 ? "" : "s"}; Inbox, Junk, and Trash accounted for.`
          : accountIds.size === 0
            ? "No configured Mail account was discovered; coverage is not claimed."
            : "Coverage has an unavailable, missing-role, or failed item. No gap is hidden.",
  };
}

const OUTCOME_ORDER: EmailDashboardOutcomeKind[] = [
  "action_request",
  "interview",
  "lead",
  "invoice",
  "payment",
  "security",
  "verification",
  "account_change",
  "application_update",
  "rejection",
  "booking",
  "travel",
  "delivery",
  "refund",
  "receipt",
  "confirmation",
  "reference",
  "status_update",
  "newsletter",
  "promotion",
  "none",
  "unsure",
];

const OUTCOME_LABELS: Record<EmailDashboardOutcomeKind, string> = {
  action_request: "Action request",
  interview: "Interview",
  lead: "New lead",
  rejection: "Rejection",
  invoice: "Invoice",
  payment: "Payment",
  refund: "Refund",
  security: "Security",
  verification: "Verification",
  account_change: "Account change",
  booking: "Booking",
  travel: "Travel",
  delivery: "Delivery",
  application_update: "Application update",
  receipt: "Receipt",
  confirmation: "Confirmation",
  reference: "Reference",
  newsletter: "Newsletter",
  promotion: "Promotion",
  status_update: "Status update",
  none: "No action",
  unsure: "Needs review",
};

function uniqueMessageCount(threads: EmailDashboardThreadV1[]) {
  return new Set(threads.flatMap((thread) => thread.messageIds)).size;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}
