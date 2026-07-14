import { useCallback, useEffect, useRef, useState } from "react";
import * as m from "motion/react-m";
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
import { productErrorMessage } from "@/lib/product-feedback";

interface SourceHealthPanelProps {
  variant?: "full" | "compact" | "minimal";
  onJumpToSettingsTarget?: (targetId: SourceHealthSettingsTargetId) => void;
}

/** One quiet line for the home: active sources named, the rest counted. */
export function summarizeSourceHealthLine(
  lines: Array<{ label: string; summary: string; status: SourceHealthStatus }>,
): string {
  const active = lines.filter((line) => line.status !== "off");
  const offCount = lines.length - active.length;

  if (active.length === 0) {
    return "No sources connected yet";
  }

  const named = active
    .slice(0, 2)
    .map((line) => `${line.label}: ${line.summary}`)
    .join(" · ");
  const extraActive = active.length > 2 ? ` · +${active.length - 2} active` : "";
  const available = offCount > 0 ? ` · ${offCount} more available` : "";
  return `${named}${extraActive}${available}`;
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
      setError(productErrorMessage("source health", reason, "Source health could not be loaded."));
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

  if (variant === "minimal") {
    const lines = snapshot?.lines ?? [];
    const attentionLine = lines.find((line) => line.status === "attention");
    const jumpTarget: SourceHealthSettingsTargetId = attentionLine?.targetId ?? "context-source-graph";

    if ((state === "loading" && !snapshot) || (state === "ready" && !attentionLine)) {
      return null;
    }

    return (
      <button
        type="button"
        onClick={() => {
          if (onJumpToSettingsTarget) {
            onJumpToSettingsTarget(jumpTarget);
          }
        }}
        className="surface-row group flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:border-[var(--m3-outline,var(--border-subtle))]"
      >
        <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {state === "error"
            ? "Context status needs attention"
            : attentionLine?.summary ?? summarizeSourceHealthLine(lines)}
        </span>
        <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </button>
    );
  }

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
