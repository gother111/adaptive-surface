import {
  AlertTriangle,
  CheckCircle2,
  Inbox,
  Layers3,
  Mail,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { EmailDashboardSurfacePropsV1 } from "@/surfaces/email-dashboard/email-dashboard-contract";
import { buildMailCommandCenterViewModel } from "@/surfaces/email-dashboard/mail-command-center-view-model";

interface MailCommandCenterViewProps {
  surfaceId: string;
  props: EmailDashboardSurfacePropsV1;
}

export function MailCommandCenterView({ surfaceId, props }: MailCommandCenterViewProps) {
  const view = buildMailCommandCenterViewModel(props);

  return (
    <section
      className="surface-panel flex h-full min-h-[560px] flex-col overflow-auto"
      aria-labelledby={`${surfaceId}-command-center-title`}
      aria-busy={view.status === "scanning" || view.synthesisStatus === "pending"}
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
              {view.status === "scanning"
                ? "Scanning coverage"
                : view.status === "failed"
                  ? "Coverage failed"
                  : view.coverageComplete
                    ? "Coverage complete"
                    : "Coverage gap visible"}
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
