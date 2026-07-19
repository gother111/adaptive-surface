import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  CapabilityExceptionDashboardDiagnosticV1,
  CapabilityExceptionDashboardV1,
} from "@/local-context/capability-exception-dashboard";
import type { LocalCapabilityStatus } from "@/local-context/capability-registry";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

type CapabilityExceptionStatus = Exclude<LocalCapabilityStatus, "available">;

const exceptionStatusOrder = [
  "failed",
  "needs-permission",
  "needs-configuration",
  "not-implemented",
] as const satisfies readonly CapabilityExceptionStatus[];

export function CompiledCapabilityExceptionDashboard({
  dashboard,
}: {
  dashboard: CapabilityExceptionDashboardV1;
}) {
  const headingId = useId();
  const exceptions = dashboard.diagnostics.filter(isException);
  const available = dashboard.diagnostics.filter((diagnostic) => diagnostic.status === "available");

  return (
    <section
      aria-labelledby={headingId}
      className="surface-panel overflow-hidden"
      data-compiler-representation="exception_dashboard"
      data-workspace-representation-renderer="compiled_exception_dashboard"
    >
      <header className="border-b border-border-subtle px-5 py-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] surface-meta-text">
          Access check
        </p>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id={headingId} className="text-base font-semibold text-foreground">
              What Adaptive Surface can use
            </h2>
            <p className="mt-1 text-xs leading-5 surface-muted-text">
              {exceptions.length > 0
                ? `${exceptions.length} of ${dashboard.diagnostics.length} sources need your attention.`
                : `All ${dashboard.diagnostics.length} checked sources are available.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={exceptions.length > 0 ? "outline" : "secondary"}>
              {exceptions.length > 0 ? `${exceptions.length} need attention` : "All available"}
            </Badge>
            {exceptions.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => useSurfaceStore.getState().setActiveSurface("settings")}
              >
                Open Settings
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      <div className="space-y-5 p-4 sm:p-5">
        {exceptions.length > 0 ? (
          <div className="space-y-5" aria-label="Sources needing attention, ordered by status">
            {exceptionStatusOrder.map((status) => {
              const diagnostics = exceptions.filter((diagnostic) => diagnostic.status === status);
              if (diagnostics.length === 0) return null;
              const groupId = `${headingId}-${status}`;
              return (
                <section key={status} aria-labelledby={groupId} data-exception-status-group={status}>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <h3 id={groupId} className="text-sm font-semibold text-foreground">
                      {statusGroupLabel(status)}
                    </h3>
                    <span className="text-xs tabular-nums surface-muted-text">
                      {diagnostics.length}
                    </span>
                  </div>
                  <ul className="space-y-2">
                    {diagnostics.map((diagnostic) => (
                      <ExceptionDiagnostic key={diagnostic.id} diagnostic={diagnostic} />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="surface-row p-4 text-sm text-foreground" role="status">
            Every checked local capability is available.
          </div>
        )}

        <details
          className="surface-subpanel px-4 py-3 text-xs leading-5 surface-muted-text"
          data-normal-capabilities="true"
        >
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">
            Available capabilities ({available.length})
          </summary>
          {available.length > 0 ? (
            <ul className="mt-2 space-y-2">
              {available.map((diagnostic) => (
                <li
                  key={diagnostic.id}
                  className="surface-row px-3 py-2"
                  data-capability-id={diagnostic.id}
                  data-capability-status={diagnostic.status}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-medium text-foreground">{diagnostic.label}</div>
                      <div className="mt-0.5 break-words">{diagnostic.provider}</div>
                    </div>
                    <Badge variant="secondary">Available</Badge>
                  </div>
                  <div className="mt-1">
                    Checked <time dateTime={timestampIso(diagnostic.lastCheckedAt)}>{timestampIso(diagnostic.lastCheckedAt)}</time>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2">No capability reported an available state.</p>
          )}
        </details>
      </div>

      <footer className="border-t border-border-subtle px-5 py-3 text-[11px] leading-5 surface-muted-text">
        Read-only check. A permission prompt may follow an explicit source command or Settings action; external apps open only after an explicit action.
      </footer>
    </section>
  );
}

function ExceptionDiagnostic({
  diagnostic,
}: {
  diagnostic: CapabilityExceptionDashboardDiagnosticV1 & { status: CapabilityExceptionStatus };
}) {
  return (
    <li
      className="surface-row p-3.5"
      data-capability-id={diagnostic.id}
      data-capability-status={diagnostic.status}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-foreground">{diagnostic.label}</h4>
          <p className="mt-1 break-words text-xs leading-5 surface-muted-text">
            {diagnostic.permissionInstructions}
          </p>
        </div>
        <Badge variant={diagnostic.status === "failed" ? "destructive" : "outline"}>
          {statusItemLabel(diagnostic.status)}
        </Badge>
      </div>

      <details className="mt-2 text-xs leading-5 surface-muted-text">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">
          Technical details
        </summary>
        <dl className="mt-1 grid gap-2 sm:grid-cols-[max-content_minmax(0,1fr)]">
          <dt className="font-medium text-foreground">Provider</dt>
          <dd className="break-words">{diagnostic.provider}</dd>
          {diagnostic.lastError ? (
            <>
              <dt className="font-medium text-foreground">Diagnostic</dt>
              <dd className="break-words">{diagnostic.lastError}</dd>
            </>
          ) : null}
          <dt className="font-medium text-foreground">Checked</dt>
          <dd>
            <time dateTime={timestampIso(diagnostic.lastCheckedAt)}>{timestampIso(diagnostic.lastCheckedAt)}</time>
          </dd>
        </dl>
      </details>
    </li>
  );
}

function isException(
  diagnostic: CapabilityExceptionDashboardDiagnosticV1,
): diagnostic is CapabilityExceptionDashboardDiagnosticV1 & { status: CapabilityExceptionStatus } {
  return diagnostic.status !== "available";
}

function statusGroupLabel(status: CapabilityExceptionStatus) {
  if (status === "failed") return "Failed checks";
  if (status === "needs-permission") return "Permission needed";
  if (status === "needs-configuration") return "Developer setup needed";
  return "Unavailable in this build";
}

function statusItemLabel(status: CapabilityExceptionStatus) {
  if (status === "failed") return "Failed";
  if (status === "needs-permission") return "Needs permission";
  if (status === "needs-configuration") return "Developer setup";
  return "Unavailable";
}

function timestampIso(timestamp: number) {
  return new Date(timestamp).toISOString();
}
