import { AlertTriangle, Clock3, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { EmailDashboardSurfacePropsV1 } from "@/surfaces/email-dashboard/email-dashboard-contract";
import { buildMailCommandCenterViewModel } from "@/surfaces/email-dashboard/mail-command-center-view-model";

interface MailComparisonContextProps {
  props: EmailDashboardSurfacePropsV1;
  className?: string;
}

export function MailComparisonContext({ props, className }: MailComparisonContextProps) {
  const coverage = describeCoverage(props);
  const synthesis = describeSynthesis(props);
  const commandCenter = buildMailCommandCenterViewModel(props);
  const generatedAt = formatGeneratedAt(props.generatedAtMs, props.scope.timeZone);
  const generatedAtIso = toIsoTimestamp(props.generatedAtMs);

  return (
    <section
      className={cn("surface-subpanel p-4", className)}
      aria-label="Mail comparison context"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Comparison context
          </p>
          <h3 className="mt-1 text-sm font-semibold">What this Mail view covers</h3>
        </div>
        <Badge variant={props.status === "stale" || props.status === "failed" ? "outline" : "secondary"}>
          {freshnessLabel(props.status)}
        </Badge>
      </div>

      <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
        <ContextItem term="Date and scope">
          <span>{formatDateScope(props)}</span>
          <span className="block text-muted-foreground">{formatSourceScope(props)}</span>
        </ContextItem>

        <ContextItem term="Coverage" warning={!coverage.complete}>
          <span>{coverage.summary}</span>
          <span className="block text-muted-foreground">{coverage.detail}</span>
        </ContextItem>

        <ContextItem term="Comparison set" warning={commandCenter.actionableOutsidePrimary > 0}>
          <span>
            {commandCenter.actions.length} primary action group{commandCenter.actions.length === 1 ? " is" : "s are"} compared in this matrix.
          </span>
          <span className="block text-muted-foreground">
            {describeOmittedActionCandidates(commandCenter.actionableOutsidePrimary)}
          </span>
        </ContextItem>

        <ContextItem term="Snapshot">
          <span className="inline-flex items-start gap-1.5">
            <Clock3 className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>
              Generated <time dateTime={generatedAtIso}>{generatedAt}</time>
            </span>
          </span>
        </ContextItem>

        <ContextItem term="Synthesis" warning={synthesis.warning}>
          <span className="inline-flex items-start gap-1.5">
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{synthesis.label}</span>
          </span>
          <span className="block text-muted-foreground">{synthesis.detail}</span>
        </ContextItem>
      </dl>

      <div className="mt-4 flex items-start gap-2 border-t border-border-subtle pt-3 text-xs leading-5 text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <p>
          <span className="font-medium text-foreground">Read-only.</span>{" "}
          Mail remains unchanged: this view does not send, move, delete, mark, or edit messages.
        </p>
      </div>
    </section>
  );
}

function describeOmittedActionCandidates(count: number): string {
  if (count === 0) {
    return "No additional actionable candidates remain outside this matrix.";
  }
  return `${count} additional actionable candidate${count === 1 ? " remains" : "s remain"} in the full evidence view and ${count === 1 ? "is" : "are"} not included in this top-six matrix.`;
}

function ContextItem({
  term,
  warning = false,
  children,
}: {
  term: string;
  warning?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("surface-row p-3", warning && "border-warning/30 bg-warning/10")}>
      <dt className="flex items-center gap-1.5 font-medium text-foreground">
        {warning ? <AlertTriangle className="size-3.5 text-warning" aria-hidden="true" /> : null}
        {term}
      </dt>
      <dd className="mt-1 space-y-0.5 leading-5 text-foreground/90">{children}</dd>
    </div>
  );
}

function describeCoverage(props: EmailDashboardSurfacePropsV1): {
  complete: boolean;
  summary: string;
  detail: string;
} {
  const coverage = props.coverage;
  const accounted = coverage.analyzed
    + coverage.unavailable
    + coverage.explicitlyExcluded
    + coverage.failed;
  const accountCount = new Set([
    ...props.scope.accountIds,
    ...coverage.mailboxes.map((mailbox) => mailbox.accountId),
    ...coverage.accountRoles.map((entry) => entry.accountId),
  ]).size;
  const degradedRoles = coverage.accountRoles.filter((entry) => entry.status !== "present").length;
  const hasGaps = coverage.unavailable > 0
    || coverage.failed > 0
    || coverage.errors.length > 0
    || degradedRoles > 0;
  const complete = (props.status === "complete" || props.status === "stale")
    && accountCount > 0
    && !hasGaps
    && coverage.discovered === coverage.analyzed + coverage.explicitlyExcluded;

  if (props.status === "scanning") {
    return {
      complete: false,
      summary: "Coverage is still being collected.",
      detail: `${accounted} of ${coverage.discovered} discovered messages accounted for so far.`,
    };
  }
  if (props.status === "failed") {
    return {
      complete: false,
      summary: "Coverage could not be completed.",
      detail: coverage.failed > 0
        ? `${coverage.failed} message${coverage.failed === 1 ? "" : "s"} failed during the scan.`
        : "The Mail scan failed before complete coverage could be proven.",
    };
  }
  if (complete) {
    return {
      complete: true,
      summary: props.status === "stale"
        ? "Coverage was complete when this snapshot was generated."
        : "Coverage complete for the shown scope.",
      detail: `${coverage.discovered} of ${coverage.discovered} discovered messages accounted for; no gap is hidden.`,
    };
  }

  if (accountCount === 0) {
    return {
      complete: false,
      summary: "Coverage has not been proven.",
      detail: "No configured Mail account was discovered for this snapshot.",
    };
  }

  const gaps = [
    coverage.unavailable > 0 ? `${coverage.unavailable} unavailable` : null,
    coverage.failed > 0 ? `${coverage.failed} failed` : null,
    degradedRoles > 0 ? `${degradedRoles} missing or degraded mailbox role${degradedRoles === 1 ? "" : "s"}` : null,
    coverage.errors.length > 0 ? `${coverage.errors.length} reported scan error${coverage.errors.length === 1 ? "" : "s"}` : null,
  ].filter((value): value is string => Boolean(value));

  return {
    complete: false,
    summary: "Coverage gap visible.",
    detail: gaps.length ? `${gaps.join("; ")}.` : "Complete coverage has not been proven for this snapshot.",
  };
}

function describeSynthesis(props: EmailDashboardSurfacePropsV1): {
  label: string;
  detail: string;
  warning: boolean;
} {
  const status = props.presentation.commandCenter?.synthesis.status;
  switch (status) {
    case "used":
      return {
        label: "Local Qwen assistance used.",
        detail: "Deterministic coverage and app-owned ordering remain authoritative.",
        warning: false,
      };
    case "pending":
      return {
        label: "Local refinement is in progress.",
        detail: "The deterministic comparison remains available while refinement runs.",
        warning: false,
      };
    case "unavailable":
      return {
        label: "Local refinement was unavailable.",
        detail: "The deterministic comparison remains available.",
        warning: true,
      };
    case "invalid_response":
      return {
        label: "Invalid local refinement was rejected.",
        detail: "The deterministic comparison remains available.",
        warning: true,
      };
    case "fallback":
      return {
        label: "Deterministic synthesis only.",
        detail: "No model-generated ordering is used.",
        warning: false,
      };
    default:
      return {
        label: "No synthesis is attached.",
        detail: "The source coverage remains authoritative.",
        warning: false,
      };
  }
}

function formatDateScope(props: EmailDashboardSurfacePropsV1): string {
  const date = props.scope.localDate ?? "Date not reported";
  return props.scope.timeZone ? `${date} in ${props.scope.timeZone}` : date;
}

function formatSourceScope(props: EmailDashboardSurfacePropsV1): string {
  const accountLabel = props.scope.accountScope === "all_configured"
    ? "All configured accounts"
    : `${props.scope.accountIds.length} selected account${props.scope.accountIds.length === 1 ? "" : "s"}`;
  const mailboxLabels = [...new Set(props.scope.mailboxRoles)].map(formatMailboxRole);
  return mailboxLabels.length
    ? `${accountLabel} · ${mailboxLabels.join(", ")}`
    : `${accountLabel} · no mailbox roles reported`;
}

function formatMailboxRole(role: EmailDashboardSurfacePropsV1["scope"]["mailboxRoles"][number]): string {
  switch (role) {
    case "inbox": return "Inbox";
    case "junk": return "Junk";
    case "trash": return "Trash";
    case "archive": return "Archive";
    case "sent": return "Sent";
    case "other": return "Other";
  }
}

function freshnessLabel(status: EmailDashboardSurfacePropsV1["status"]): string {
  switch (status) {
    case "scanning": return "Updating snapshot";
    case "stale": return "Stale snapshot";
    case "failed": return "Failed snapshot";
    case "complete_with_gaps": return "Snapshot with gaps";
    case "complete": return "Generated snapshot";
  }
}

function formatGeneratedAt(generatedAtMs: number, timeZone: string | null): string {
  const generatedAt = new Date(generatedAtMs);
  if (Number.isNaN(generatedAt.getTime())) return "at an unavailable time";
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  };
  try {
    return new Intl.DateTimeFormat(undefined, timeZone ? { ...options, timeZone } : options).format(generatedAt);
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(generatedAt);
  }
}

function toIsoTimestamp(generatedAtMs: number): string | undefined {
  const generatedAt = new Date(generatedAtMs);
  return Number.isNaN(generatedAt.getTime()) ? undefined : generatedAt.toISOString();
}
