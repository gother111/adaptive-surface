import {
  AlertTriangle,
  CheckCircle2,
  Inbox,
  Layers3,
  LoaderCircle,
  Mail,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import type { EmailDashboardSurfacePropsV1 } from "@/surfaces/email-dashboard/email-dashboard-contract";
import { buildMailCommandCenterViewModel } from "@/surfaces/email-dashboard/mail-command-center-view-model";

interface MailCommandCenterViewProps {
  surfaceId: string;
  props: EmailDashboardSurfacePropsV1;
}

export function MailCommandCenterView({ surfaceId, props }: MailCommandCenterViewProps) {
  const view = buildMailCommandCenterViewModel(props);
  const receiveVoiceFinal = useSurfaceStore((state) => state.receiveVoiceFinal);
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
  const retry = () => {
    retryDailyMail(receiveVoiceFinal);
  };
  const openSettings = () => setActiveSurface("settings");

  if (view.status === "scanning") {
    return (
      <MailStateShell surfaceId={surfaceId} ariaBusy>
        <LoaderCircle className="size-7 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
        <p className="mt-4 text-lg font-semibold">Checking Mail</p>
        <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">
          Reading the local Mail index and confirming account and folder coverage.
        </p>
        <div className="mt-5 h-1.5 w-48 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className="h-full w-2/3 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
        </div>
      </MailStateShell>
    );
  }

  if (view.status === "failed") {
    return (
      <MailStateShell surfaceId={surfaceId} tone="warning">
        <AlertTriangle className="size-7 text-warning" aria-hidden="true" />
        <p className="mt-4 text-lg font-semibold">Mail could not be checked</p>
        <p className="mt-1 max-w-lg text-sm leading-6 text-muted-foreground">
          No current coverage is claimed. Retry once, then use Settings if Mail access still fails.
        </p>
        <MailStateActions onRetry={retry} onOpenSettings={openSettings} />
        <MailDiagnostics diagnostics={view.diagnostics} />
      </MailStateShell>
    );
  }

  if (view.status === "stale") {
    return (
      <MailStateShell surfaceId={surfaceId} tone="warning">
        <RefreshCw className="size-7 text-warning" aria-hidden="true" />
        <p className="mt-4 text-lg font-semibold">Mail needs a fresh sync</p>
        <p className="mt-1 max-w-lg text-sm leading-6 text-muted-foreground">
          {view.totalReceived > 0
            ? `The cached snapshot contains ${view.totalReceived} message${view.totalReceived === 1 ? "" : "s"}, but it may omit newer mail.`
            : "The current zero is not presented as an empty inbox because the local Mail snapshot is too old."}
        </p>
        {view.sourceUpdatedAtSeconds ? (
          <p className="mt-3 rounded-full border border-border-subtle bg-background/70 px-3 py-1.5 text-xs text-muted-foreground">
            Last local update {formatTimestamp(view.sourceUpdatedAtSeconds)}
          </p>
        ) : null}
        <MailStateActions onRetry={retry} onOpenSettings={openSettings} />
        <MailDiagnostics diagnostics={view.diagnostics} />
      </MailStateShell>
    );
  }

  if (view.trueEmpty) {
    return (
      <MailStateShell surfaceId={surfaceId}>
        <CheckCircle2 className="size-7 text-primary" aria-hidden="true" />
        <p className="mt-4 text-lg font-semibold">No mail found today</p>
        <p className="mt-1 max-w-lg text-sm leading-6 text-muted-foreground">
          The local snapshot is recent and coverage is complete across the requested Mail folders.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Badge variant="secondary">{view.accountCount} account{view.accountCount === 1 ? "" : "s"}</Badge>
          <Badge variant="outline">Inbox checked</Badge>
          <Badge variant="outline">Junk checked</Badge>
          <Badge variant="outline">Trash checked</Badge>
        </div>
        <Button className="mt-5" type="button" variant="outline" size="sm" onClick={retry}>
          <RefreshCw className="mr-2 size-3.5" aria-hidden="true" />Check again
        </Button>
      </MailStateShell>
    );
  }

  return (
    <section
      className="surface-panel flex h-full min-h-[560px] flex-col overflow-auto"
      aria-labelledby={`${surfaceId}-command-center-title`}
      aria-busy={view.synthesisStatus === "pending"}
    >
      <header className="border-b border-border-subtle px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-primary">
              <Inbox className="size-4" aria-hidden="true" />
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em]">Daily Mail command center</p>
            </div>
            <h2 id={`${surfaceId}-command-center-title`} className="mt-1 text-xl font-semibold tracking-tight">
              {formatDateLabel(view.dateLabel)}
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              All configured accounts across Inbox, Junk, and Trash. Mail remains unchanged.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2" aria-live="polite">
            {view.synthesisStatus === "used" ? (
              <Badge variant="secondary"><Sparkles className="mr-1 size-3" aria-hidden="true" />Qwen assisted</Badge>
            ) : view.synthesisStatus === "pending" ? (
              <Badge variant="outline"><Sparkles className="mr-1 size-3" aria-hidden="true" />Refining locally</Badge>
            ) : (
              <Badge variant="outline">Deterministic summary</Badge>
            )}
            <Badge variant={view.coverageComplete ? "secondary" : "outline"}>
              {view.coverageComplete ? "Coverage complete" : "Coverage gap visible"}
            </Badge>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="Mail totals">
          <HeroMetric label="Received" value={view.totalReceived} prominent />
          <HeroMetric label="Inbox" value={view.inboxCount} />
          <HeroMetric label="Junk" value={view.junkCount} />
          <HeroMetric label="Trash" value={view.trashCount} />
          <HeroMetric label="Accounts" value={view.accountCount} />
        </div>
      </header>

      <div className="grid flex-1 gap-4 p-4 sm:p-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
        <section aria-labelledby={`${surfaceId}-actions-title`}>
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">First look</p>
              <h3 id={`${surfaceId}-actions-title`} className="mt-1 text-base font-semibold">Needs your attention</h3>
            </div>
            <Badge variant="outline">{view.actions.length} primary</Badge>
          </div>

          {view.theme ? (
            <div className="mb-3 rounded-lg border border-primary/25 bg-primary/5 px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-medium text-primary">
                <Sparkles className="size-3.5" aria-hidden="true" />Today&apos;s pattern
              </div>
              <p className="mt-1 text-sm leading-6">{view.theme}</p>
            </div>
          ) : null}

          {view.synthesisStatus === "unavailable" || view.synthesisStatus === "invalid_response" ? (
            <div className="mb-3 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs leading-5 text-muted-foreground" role="status">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
              Local Qwen refinement was unavailable; the deterministic categories and authoritative coverage remain shown.
            </div>
          ) : null}

          {view.synthesisPartial ? (
            <div className="mb-3 rounded-lg border border-border-subtle bg-muted/40 px-3 py-2 text-xs leading-5 text-muted-foreground" role="status">
              Qwen reviewed one isolated unresolved thread. Other unresolved categories remain deterministic and are not presented as model-reviewed.
            </div>
          ) : null}

          {view.actions.length ? (
            <ol className="space-y-2">
              {view.actions.map((action, index) => (
                <li key={action.id} className="surface-row grid grid-cols-[auto_minmax(0,1fr)] gap-3 p-3.5">
                  <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-sm font-semibold leading-5">{action.label}</p>
                      <div className="flex flex-wrap gap-1">
                        {action.mailboxRoles.map((role) => <Badge key={role} variant="outline">{role}</Badge>)}
                        {action.messageCount > 1 ? <Badge variant="secondary">{action.messageCount} messages</Badge> : null}
                      </div>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{action.suggestedAction}</p>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <div className="surface-row flex items-start gap-3 p-4">
              <CheckCircle2 className="mt-0.5 size-5 text-primary" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium">No primary action surfaced</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">The remaining mail is still categorized and counted below.</p>
              </div>
            </div>
          )}

          {view.actionableOutsidePrimary > 0 ? (
            <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <AlertTriangle className="size-3.5" aria-hidden="true" />
              {view.actionableOutsidePrimary} additional item{view.actionableOutsidePrimary === 1 ? "" : "s"} may need review beyond the six-item focus limit.
            </p>
          ) : null}
        </section>

        <aside className="space-y-4" aria-label="Mail breakdown">
          <section className="surface-subpanel p-4" aria-labelledby={`${surfaceId}-categories-title`}>
            <div className="flex items-center gap-2">
              <Layers3 className="size-4 text-primary" aria-hidden="true" />
              <h3 id={`${surfaceId}-categories-title`} className="text-sm font-semibold">Your lanes</h3>
            </div>
            <div className="mt-4 space-y-3">
              {view.categories.map((category) => (
                <div key={category.id}>
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate font-medium">{category.label}</span>
                    <span className="tabular-nums text-muted-foreground">{category.messageCount} · {category.percentage}%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.max(1, category.percentage)}%` }}
                    />
                  </div>
                </div>
              ))}
              {!view.categories.length ? <p className="text-xs text-muted-foreground">No categorized mail in this window.</p> : null}
            </div>
          </section>

          <section className="surface-subpanel p-4" aria-labelledby={`${surfaceId}-outcomes-title`}>
            <div className="flex items-center gap-2">
              <Mail className="size-4 text-primary" aria-hidden="true" />
              <h3 id={`${surfaceId}-outcomes-title`} className="text-sm font-semibold">What happened</h3>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {view.outcomes.length ? view.outcomes.map((outcome) => (
                <Badge key={outcome.id} variant="outline">{outcome.label} · {outcome.messageCount}</Badge>
              )) : <p className="text-xs text-muted-foreground">No specific outcomes detected.</p>}
            </div>
            {view.duplicateGroupCount ? (
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                {view.duplicateMessageCount} messages form {view.duplicateGroupCount} exact duplicate group{view.duplicateGroupCount === 1 ? "" : "s"}; totals retain every physical copy.
              </p>
            ) : null}
          </section>
        </aside>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle px-5 py-3 text-[11px] leading-5 text-muted-foreground">
        <span className="flex items-center gap-2">
          {view.coverageComplete ? <ShieldCheck className="size-3.5" aria-hidden="true" /> : <AlertTriangle className="size-3.5" aria-hidden="true" />}
          {view.coverageLabel}
        </span>
        <span>Read-only · local Mail scan · no mailbox changes</span>
      </footer>
    </section>
  );
}

export function retryDailyMail(receiveVoiceFinal: (utterance: string) => void) {
  receiveVoiceFinal("Catch me up on today's emails");
}

function MailStateShell({
  surfaceId,
  children,
  tone = "neutral",
  ariaBusy = false,
}: {
  surfaceId: string;
  children: ReactNode;
  tone?: "neutral" | "warning";
  ariaBusy?: boolean;
}) {
  return (
    <section
      className="surface-panel flex h-full min-h-[420px] flex-col overflow-auto"
      aria-labelledby={`${surfaceId}-command-center-title`}
      aria-busy={ariaBusy}
    >
      <header className="border-b border-border-subtle px-5 py-4 sm:px-6">
        <div className="flex items-center gap-2 text-primary">
          <Inbox className="size-4" aria-hidden="true" />
          <h2 id={`${surfaceId}-command-center-title`} className="text-[11px] font-semibold uppercase tracking-[0.14em]">
            Daily Mail command center
          </h2>
        </div>
      </header>
      <div
        className={`flex flex-1 flex-col items-center justify-center px-6 py-12 text-center ${tone === "warning" ? "bg-warning/[0.035]" : ""}`}
        role="status"
        aria-live="polite"
      >
        {children}
      </div>
      <footer className="border-t border-border-subtle px-5 py-3 text-center text-[11px] text-muted-foreground">
        Read-only local Mail scan · no mailbox changes
      </footer>
    </section>
  );
}

function MailStateActions({
  onRetry,
  onOpenSettings,
}: {
  onRetry: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="mt-5 flex flex-wrap justify-center gap-2">
      <Button type="button" size="sm" onClick={onRetry}>
        <RefreshCw className="mr-2 size-3.5" aria-hidden="true" />Retry
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={onOpenSettings}>
        <Settings className="mr-2 size-3.5" aria-hidden="true" />Open Settings
      </Button>
    </div>
  );
}

function MailDiagnostics({
  diagnostics,
}: {
  diagnostics: Array<{ code: string; message: string; retryable: boolean }>;
}) {
  if (!diagnostics.length) return null;
  return (
    <details className="mt-5 w-full max-w-xl rounded-lg border border-border-subtle bg-background/70 px-3 py-2 text-left text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none font-medium text-foreground">Technical details</summary>
      <ul className="mt-2 space-y-2">
        {diagnostics.map((diagnostic, index) => (
          <li key={`${diagnostic.code}:${index}`}>
            <code className="text-[11px] text-foreground">{diagnostic.code}</code>
            <p className="mt-0.5 leading-5">{diagnostic.message}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}

function HeroMetric({ label, value, prominent = false }: { label: string; value: number; prominent?: boolean }) {
  return (
    <div className={`surface-row px-3 py-2.5 ${prominent ? "col-span-2 sm:col-span-1" : ""}`}>
      <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`mt-1 font-semibold tabular-nums ${prominent ? "text-2xl text-primary" : "text-lg"}`}>{value}</div>
    </div>
  );
}

function formatDateLabel(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(`${value}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(parsed);
}

function formatTimestamp(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value * 1_000));
}
