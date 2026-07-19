import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, ScanText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  contextGetOcrRunStatus,
  contextGetOcrStatus,
  contextListSources,
  contextOcrSource,
  contextSetOcrProvider,
} from "@/context-fabric/fabric-api";
import {
  PermissionLevel,
  type ContextSourceWithGrantLevel,
  type OcrLayerStatus,
  type OcrProviderSelection,
  type OcrRunState,
} from "@/context-fabric/types";
import { productErrorMessage } from "@/lib/product-feedback";

interface OcrSettingsCardProps {
  desktopRuntime: boolean;
}

type LoadState = "idle" | "loading" | "ready" | "error";

const PROVIDER_LABELS: Record<OcrProviderSelection, string> = {
  "unlimited-ocr": "Unlimited OCR (MLX)",
  "apple-vision": "Apple Vision",
  disabled: "Disabled",
};

export function OcrSettingsCard({ desktopRuntime }: OcrSettingsCardProps) {
  const [status, setStatus] = useState<OcrLayerStatus | null>(null);
  const [sources, setSources] = useState<ContextSourceWithGrantLevel[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [run, setRun] = useState<OcrRunState | null>(null);
  const [state, setState] = useState<LoadState>("idle");
  const [error, setError] = useState<string | null>(null);

  const eligibleSources = useMemo(
    () =>
      sources.filter(
        (source) =>
          source.effectiveLevel >= PermissionLevel.Content &&
          source.source.adapter === "finder",
      ),
    [sources],
  );
  const activeRun = run?.status === "queued" || run?.status === "running";

  useEffect(() => {
    if (!desktopRuntime) {
      return;
    }
    void refresh();
    // Refresh only reads provider and source state. It never starts OCR or prompts for access.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktopRuntime]);

  useEffect(() => {
    if (!desktopRuntime || !selectedSourceId || !activeRun) {
      return;
    }
    const interval = window.setInterval(() => {
      void contextGetOcrRunStatus(selectedSourceId)
        .then((next) => {
          setRun(next);
          if (next?.status === "failed") {
            setError(next.error ?? "The OCR run failed.");
          }
        })
        .catch((cause) => setError(productErrorMessage("settings: OCR progress", cause, "Could not refresh OCR progress.")));
    }, 1_500);
    return () => window.clearInterval(interval);
  }, [activeRun, desktopRuntime, selectedSourceId]);

  async function refresh() {
    setState("loading");
    setError(null);
    try {
      const [nextStatus, nextSources] = await Promise.all([
        contextGetOcrStatus(),
        contextListSources(),
      ]);
      setStatus(nextStatus);
      setSources(nextSources);
      const nextEligible = nextSources.filter(
        (source) =>
          source.effectiveLevel >= PermissionLevel.Content &&
          source.source.adapter === "finder",
      );
      setSelectedSourceId((current) =>
        nextEligible.some((source) => source.source.id === current)
          ? current
          : (nextEligible[0]?.source.id ?? ""),
      );
      setState("ready");
    } catch (cause) {
      setState("error");
      setError(productErrorMessage("settings: OCR status", cause, "Could not load local OCR status."));
    }
  }

  async function chooseProvider(provider: OcrProviderSelection) {
    setState("loading");
    setError(null);
    try {
      setStatus(await contextSetOcrProvider(provider));
      setState("ready");
    } catch (cause) {
      setState("error");
      setError(productErrorMessage("settings: OCR provider", cause, "Could not update the OCR provider."));
    }
  }

  async function startOcr() {
    if (!selectedSourceId) {
      return;
    }
    setError(null);
    try {
      const runId = await contextOcrSource(selectedSourceId, 10);
      setRun({
        runId,
        sourceId: selectedSourceId,
        status: "queued",
        startedAt: Date.now(),
        completedAt: null,
        lastSummary: run?.lastSummary ?? null,
        error: null,
      });
    } catch (cause) {
      setError(productErrorMessage("settings: OCR run", cause, "Could not start local OCR."));
    }
  }

  const badge = statusBadge(status, state);
  const summary = run?.lastSummary;

  return (
    <section className="surface-panel p-5 xl:col-span-2" aria-labelledby="local-ocr-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <ScanText className="mt-0.5 size-5 text-primary" />
          <div>
            <h4 id="local-ocr-heading" className="text-sm font-semibold">Local document OCR</h4>
            <p className="text-sm text-muted-foreground">
              Makes text in images and scanned PDFs searchable inside the existing Context Fabric.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={badge.variant}>{badge.label}</Badge>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Refresh local OCR status"
            disabled={!desktopRuntime || state === "loading"}
            onClick={() => void refresh()}
          >
            <RefreshCw className={state === "loading" ? "animate-spin" : undefined} />
          </Button>
        </div>
      </div>

      {!desktopRuntime ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Local OCR status and processing are available in the installed macOS app.
        </p>
      ) : (
        <>
          <fieldset className="mt-5">
            <legend className="text-sm font-medium">OCR provider</legend>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {(["unlimited-ocr", "apple-vision", "disabled"] as OcrProviderSelection[]).map((provider) => (
                <label
                  key={provider}
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-3 transition-colors ${
                    status?.configuredProvider === provider
                      ? "border-primary/60 bg-primary/10"
                      : "border-border/70 bg-background/35 hover:border-primary/35"
                  }`}
                >
                  <input
                    type="radio"
                    name="ocr-provider"
                    value={provider}
                    checked={status?.configuredProvider === provider}
                    disabled={state === "loading" || activeRun}
                    onChange={() => void chooseProvider(provider)}
                    className="mt-0.5 size-4 accent-primary"
                  />
                  <span>
                    <span className="block text-sm font-semibold">{PROVIDER_LABELS[provider]}</span>
                    <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                      {providerDescription(provider)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <p className="mt-4 text-sm leading-6 text-muted-foreground" role="status" aria-live="polite">
            {status?.message ?? "Checking the local OCR providers…"}
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <div className="space-y-2">
              <Label htmlFor="ocr-source">Content-approved folder</Label>
              <select
                id="ocr-source"
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                value={selectedSourceId}
                disabled={eligibleSources.length === 0 || activeRun}
                onChange={(event) => {
                  setSelectedSourceId(event.target.value);
                  setRun(null);
                }}
              >
                {eligibleSources.length === 0 ? (
                  <option value="">Grant Content access in Context Map first</option>
                ) : (
                  eligibleSources.map((source) => (
                    <option key={source.source.id} value={source.source.id}>
                      {source.source.label}
                    </option>
                  ))
                )}
              </select>
            </div>
            <Button
              type="button"
              disabled={
                !selectedSourceId ||
                activeRun ||
                status?.configuredProvider === "disabled" ||
                state === "loading"
              }
              onClick={() => void startOcr()}
            >
              {activeRun ? <Loader2 className="animate-spin" /> : <ScanText />}
              {activeRun ? "Reading locally" : "Read next 10 files"}
            </Button>
          </div>

          {run ? (
            <p className="mt-3 text-xs leading-5 text-muted-foreground" role="status" aria-live="polite">
              Run {run.status}
              {summary
                ? ` · ${summary.succeeded}/${summary.processed} completed · ${summary.fallbacks} fallback · ${summary.remaining} remaining`
                : ""}
            </p>
          ) : null}
          {error ? <p className="mt-3 text-sm text-destructive" role="alert">{error}</p> : null}

          <div className="mt-4 rounded-lg border border-border/70 bg-background/35 px-4 py-3 text-xs leading-5 text-muted-foreground">
            Unlimited OCR receives bounded file bytes through an unauthenticated loopback-only listener. Proxies and
            redirects are rejected. The worker does not retain requests, but Adaptive Surface cannot authenticate or
            inspect another process bound to that port. OCR output is untrusted searchable text only and can never
            invoke an action. PDFs use resumable per-file, per-page inference; one-shot multi-page mode stays disabled.
          </div>
        </>
      )}
    </section>
  );
}

function providerDescription(provider: OcrProviderSelection) {
  if (provider === "unlimited-ocr") {
    return "Pinned Baidu 3B model through MLX, with automatic Apple Vision fallback.";
  }
  if (provider === "apple-vision") {
    return "Fast in-process macOS OCR with no loopback model request.";
  }
  return "Stops new OCR runs without deleting text already indexed.";
}

function statusBadge(status: OcrLayerStatus | null, state: LoadState) {
  if (state === "loading" || !status) {
    return { label: "Checking", variant: "outline" as const };
  }
  if (state === "error") {
    return { label: "Needs attention", variant: "destructive" as const };
  }
  if (status.state === "ready") {
    return { label: status.activeProvider === "unlimited-ocr" ? "Unlimited ready" : "Vision ready", variant: "secondary" as const };
  }
  if (status.state === "fallback") {
    return { label: "Vision fallback", variant: "outline" as const };
  }
  return { label: "Disabled", variant: "outline" as const };
}
