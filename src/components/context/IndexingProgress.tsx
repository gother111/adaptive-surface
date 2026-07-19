import { useCallback, useEffect, useRef, useState } from "react";
import * as m from "motion/react-m";
import { Activity, RefreshCw } from "lucide-react";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants } from "@/components/motion/presets";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  loadSourceHealth,
  shouldPollIndexingProgress,
  type IndexingActivity,
  type SourceHealthSnapshot,
} from "@/components/context/source-health";
import { cn } from "@/lib/utils";
import { productErrorMessage } from "@/lib/product-feedback";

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
      setError(productErrorMessage("indexing progress", reason, "Indexing progress could not be loaded."));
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
  const contentUpdateVariants = getMotionPresetVariants("content-update");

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

      <Presence>
        {error ? (
          <m.p
            key="indexing-progress-error"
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
          snapshot.activities.length ? (
            <m.div
              key="indexing-activities"
              className="mt-4 space-y-2"
              variants={contentUpdateVariants}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              <Presence>
                {snapshot.activities.map((activity) => (
                  <ActivityRow key={activity.id} activity={activity} variants={contentUpdateVariants} />
                ))}
              </Presence>
            </m.div>
          ) : (
            <m.p
              key="indexing-quiet"
              className="mt-4 rounded-md border border-border-subtle bg-surface-2 px-3 py-2 text-sm text-muted-foreground"
              variants={contentUpdateVariants}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {snapshot.watchingFolderCount === 0
                ? "No folders are being watched. Choose trusted folders in Files settings to build local context."
                : `Index is up to date — watching ${snapshot.watchingFolderCount.toLocaleString()} ${snapshot.watchingFolderCount === 1 ? "folder" : "folders"}.`}
            </m.p>
          )
        ) : (
          <m.p
            key="indexing-loading"
            className="mt-4 rounded-md border border-border-subtle bg-surface-2 px-3 py-2 text-sm text-muted-foreground"
            variants={contentUpdateVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            Loading indexing progress.
          </m.p>
        )}
      </Presence>
    </section>
  );
}

function ActivityRow({
  activity,
  variants,
}: {
  activity: IndexingActivity;
  variants: ReturnType<typeof getMotionPresetVariants>;
}) {
  return (
    <m.div
      layout
      className="surface-row flex flex-wrap items-center gap-3 px-3 py-2"
      variants={variants}
      initial="initial"
      animate="animate"
      exit="exit"
    >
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
    </m.div>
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
