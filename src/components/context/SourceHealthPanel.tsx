import { useCallback, useEffect, useRef, useState } from "react";
import { m } from "motion/react";
import { ArrowRight, RefreshCw, ShieldCheck } from "lucide-react";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants } from "@/components/motion/presets";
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
  const contentUpdateVariants = getMotionPresetVariants("content-update");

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

      <Presence>
        {error ? (
          <m.p
            key="source-health-error"
            className="mt-3 text-sm text-destructive"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {error}
          </m.p>
        ) : null}
      </Presence>

      <Presence mode="wait">
        {snapshot ? (
          <m.ul
            key="source-health-lines"
            className={cn("mt-4 grid gap-2", compact ? "md:grid-cols-1" : "xl:grid-cols-5")}
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <Presence>
              {snapshot.lines.map((line) => (
                <m.li
                  key={`${line.kind}-${line.status}-${line.summary}`}
                  layout
                  className="flex min-w-0 items-center gap-2 rounded-md border border-border-subtle bg-surface-2 px-3 py-2"
                  variants={contentUpdateVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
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
                </m.li>
              ))}
            </Presence>
          </m.ul>
        ) : (
          <m.div
            key="source-health-loading"
            className="mt-4 rounded-md border border-border-subtle bg-surface-2 px-3 py-2 text-sm text-muted-foreground"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            Loading source health.
          </m.div>
        )}
      </Presence>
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
