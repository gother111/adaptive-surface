import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  loadSourceHealth,
  shouldPollIndexingProgress,
  type IndexingActivity,
  type SourceHealthSnapshot,
} from "@/components/context/source-health";
import { cn } from "@/lib/utils";

interface IndexingProgressProps {
  variant?: "full" | "compact";
}

type ProgressState = "loading" | "ready" | "error";

export function IndexingProgress({ variant = "full" }: IndexingProgressProps) {
  const mountedRef = useRef(false);
  const [panelRef, visible] = usePanelVisibility();
  const [snapshot, setSnapshot] = useState<SourceHealthSnapshot | null>(null);
  const [state, setState] = useState<ProgressState>("loading");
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
      setError(reason instanceof Error ? reason.message : "Failed to load indexing progress.");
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

  useEffect(() => {
    if (!shouldPollIndexingProgress(visible, snapshot?.hasActiveRuns ?? false)) {
      return;
    }

    const intervalId = window.setInterval(() => {
      void refresh();
    }, 2_000);

    return () => window.clearInterval(intervalId);
  }, [refresh, snapshot?.hasActiveRuns, visible]);

  const compact = variant === "compact";

  return (
    <section
      ref={panelRef}
      id={compact ? undefined : "context-source-indexing"}
      className={cn(compact ? "surface-row p-3" : "surface-subpanel p-4")}
      aria-busy={state === "loading"}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <Activity className="mt-0.5 size-4 shrink-0 text-primary" />
          <div>
            <h5 className="text-sm font-semibold">Indexing progress</h5>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Live source work and watcher coverage.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size={compact ? "icon" : "sm"}
          onClick={() => void refresh()}
          disabled={state === "loading"}
          title="Refresh indexing progress"
        >
          <RefreshCw className={state === "loading" ? "animate-spin" : undefined} />
          {compact ? <span className="sr-only">Refresh indexing progress</span> : "Refresh"}
        </Button>
      </div>

      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}

      {snapshot ? (
        snapshot.activities.length ? (
          <div className="mt-4 space-y-2">
            {snapshot.activities.map((activity) => (
              <ActivityRow key={activity.id} activity={activity} />
            ))}
          </div>
        ) : (
          <p className="mt-4 rounded-md border border-border-subtle bg-surface-2 px-3 py-2 text-sm text-muted-foreground">
            Index is quiet — watching {snapshot.watchingFolderCount.toLocaleString()}{" "}
            {snapshot.watchingFolderCount === 1 ? "folder" : "folders"}
          </p>
        )
      ) : (
        <p className="mt-4 rounded-md border border-border-subtle bg-surface-2 px-3 py-2 text-sm text-muted-foreground">
          Loading indexing progress.
        </p>
      )}
    </section>
  );
}

function ActivityRow({ activity }: { activity: IndexingActivity }) {
  return (
    <div className="surface-row flex flex-wrap items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-foreground">{activity.label}</p>
          <Badge variant={activity.state === "running" ? "secondary" : "outline"}>
            {activity.state === "running" ? "Running" : "Queued"}
          </Badge>
          <span className="min-w-0 truncate text-xs text-muted-foreground">{activity.source}</span>
        </div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{activity.summary}</p>
      </div>
    </div>
  );
}

function usePanelVisibility() {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        setVisible(entry?.isIntersecting ?? true);
      },
      { threshold: 0.01 },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return [ref, visible] as const;
}
