import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  loadSourceHealth,
  type SourceHealthSettingsTargetId,
  type SourceHealthSnapshot,
  type SourceHealthStatus,
} from "@/components/context/source-health";
import { cn } from "@/lib/utils";

interface SourceHealthPanelProps {
  variant?: "full" | "compact";
  onJumpToSettingsTarget?: (targetId: SourceHealthSettingsTargetId) => void;
}

type PanelState = "loading" | "ready" | "error";

export function SourceHealthPanel({
  variant = "full",
  onJumpToSettingsTarget,
}: SourceHealthPanelProps) {
  const mountedRef = useRef(false);
  const [snapshot, setSnapshot] = useState<SourceHealthSnapshot | null>(null);
  const [state, setState] = useState<PanelState>("loading");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setState("loading");
    setError(null);

    try {
      const next = await loadSourceHealth();
      if (!mountedRef.current) {
        return;
      }
      setSnapshot(next);
      setState("ready");
    } catch (reason) {
      if (!mountedRef.current) {
        return;
      }
      setError(reason instanceof Error ? reason.message : "Failed to load source health.");
      setState("error");
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();

    return () => {
      mountedRef.current = false;
    };
  }, [refresh]);

  const compact = variant === "compact";

  return (
    <section
      id={compact ? undefined : "context-source-health-panel"}
      className={cn(compact ? "surface-row p-3" : "surface-subpanel p-4")}
      aria-busy={state === "loading"}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="min-w-0">
            <h5 className="text-sm font-semibold">
              {compact ? "Fabric visibility" : "Source health"}
            </h5>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {compact ? "what the fabric can see right now" : "Current grants, sync state, and graph coverage."}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size={compact ? "icon" : "sm"}
          onClick={() => void refresh()}
          disabled={state === "loading"}
          title="Refresh source health"
        >
          <RefreshCw className={state === "loading" ? "animate-spin" : undefined} />
          {compact ? <span className="sr-only">Refresh source health</span> : "Refresh"}
        </Button>
      </div>

      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}

      {snapshot ? (
        <ul className={cn("mt-4 grid gap-2", compact ? "md:grid-cols-1" : "xl:grid-cols-5")}>
          {snapshot.lines.map((line) => (
            <li
              key={line.kind}
              className="flex min-w-0 items-center gap-2 rounded-md border border-border-subtle bg-surface-2 px-3 py-2"
            >
              <StatusDot status={line.status} />
              <p className="min-w-0 flex-1 truncate text-sm">
                <span className="font-medium text-foreground">{line.label}:</span>{" "}
                <span className={line.unavailable ? "text-muted-foreground" : "text-foreground"}>
                  {line.summary}
                </span>
              </p>
              {onJumpToSettingsTarget ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0"
                  onClick={() => onJumpToSettingsTarget(line.targetId)}
                  title={`Open ${line.label} settings`}
                >
                  <ArrowRight className="size-3.5" />
                  <span className="sr-only">Open {line.label} settings</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-4 rounded-md border border-border-subtle bg-surface-2 px-3 py-2 text-sm text-muted-foreground">
          Loading source health.
        </div>
      )}
    </section>
  );
}

function StatusDot({ status }: { status: SourceHealthStatus }) {
  return (
    <span
      className={cn(
        "size-2.5 shrink-0 rounded-full",
        status === "ok" ? "bg-success" : undefined,
        status === "attention" ? "bg-warning" : undefined,
        status === "off" ? "bg-muted-foreground" : undefined,
      )}
      aria-hidden="true"
    />
  );
}
