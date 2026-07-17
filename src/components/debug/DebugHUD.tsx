import { X } from "lucide-react";
import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import { Presence } from "@/components/motion/Presence";
import { FRAME_BUDGET_MS, TARGET_FRAME_RATE, useFrameBudgetMonitor } from "@/components/motion/frame-budget";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { useUiDiagnosticsStore } from "@/stores/useUiDiagnosticsStore";
import { redactAppleMailDebugValue } from "@/components/debug/debug-redaction";

export function DebugHUD() {
  const open = useSurfaceStore((state) => state.debugHudOpen);
  const setOpen = useSurfaceStore((state) => state.setDebugHudOpen);
  const activeIntent = useSurfaceStore((state) => state.activeIntent);
  const partialTranscript = useSurfaceStore((state) => state.partialTranscript);
  const committedTranscript = useSurfaceStore((state) => state.committedTranscript);
  const transcript = useSurfaceStore((state) => state.transcript);
  const activeSession = useSurfaceStore((state) => state.activeSession);
  const emittedPatches = useSurfaceStore((state) => state.emittedPatches);
  const workspaceSession = useSurfaceStore((state) => state.workspaceSession);
  const workspacePatches = useSurfaceStore((state) => state.workspacePatches);
  const lastRoutedAction = useSurfaceStore((state) => state.lastRoutedAction);
  const activeObjectiveId = useSurfaceStore((state) => state.activeObjectiveId);
  const objectives = useSurfaceStore((state) => state.objectives);
  const lastObjectiveRoutingDecision = useSurfaceStore((state) => state.lastObjectiveRoutingDecision);
  const workObjects = useSurfaceStore((state) => state.workObjects);
  const relevantContextObjectIds = useSurfaceStore((state) => state.relevantContextObjectIds);
  const lastCapabilityAction = useSurfaceStore((state) => state.lastCapabilityAction);
  const lastApprovalRequired = useSurfaceStore((state) => state.lastApprovalRequired);
  const appleContext = useSurfaceStore((state) => state.appleContext);
  const lastGoldenEvalStatus = useSurfaceStore((state) => state.lastGoldenEvalStatus);
  const modelRouting = useSurfaceStore((state) => state.modelRouting);
  const uiErrors = useUiDiagnosticsStore((state) => state.errors);
  const activeObjective = objectives.find((objective) => objective.id === activeObjectiveId) ?? null;
  const reducedMotion = useReducedMotion() === true;
  const panelWillChange = useJustInTimeWillChange(reducedMotion ? "opacity" : "transform, opacity");
  const localExpandVariants = getMotionPresetVariants("local-expand");
  const frameBudget = useFrameBudgetMonitor(open);
  const relevantContextObjects = relevantContextObjectIds
    .map((id) => workObjects[id])
    .filter(Boolean)
    .map((object) => ({ id: object.id, kind: object.kind, title: object.title, source: object.source }));

  return (
    <Presence>
      {open ? (
        <m.aside
          key="debug-hud"
          className="surface-panel-elevated fixed bottom-5 right-5 z-50 flex h-[min(620px,calc(100vh-40px))] w-[420px] max-w-[calc(100vw-32px)] flex-col overflow-hidden"
          variants={localExpandVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          style={{ willChange: panelWillChange.willChange }}
          onAnimationStart={panelWillChange.onAnimationStart}
          onAnimationComplete={panelWillChange.onAnimationComplete}
        >
      <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Debug HUD</h2>
          <p className="mt-1 text-xs text-muted-foreground">Intent, transcript, session, patches</p>
        </div>
        <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Hide debug HUD">
          <X className="size-4" />
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 p-4 text-xs">
          <DebugBlock title="Motion frame budget">
            <div className="flex items-center justify-between gap-3">
              <span>{TARGET_FRAME_RATE} fps target · {FRAME_BUDGET_MS.toFixed(2)} ms/frame</span>
              <span className={frameBudget.status === "smooth" ? "text-success" : frameBudget.status === "strained" ? "text-warning" : "text-muted-foreground"}>
                {frameBudget.status}
              </span>
            </div>
            {frameBudget.status === "paused" ? (
              <div className="mt-2 text-muted-foreground">Bring this window to the foreground to sample cadence.</div>
            ) : frameBudget.status === "sampling" ? (
              <div className="mt-2 text-muted-foreground">Sampling the visible render loop…</div>
            ) : (
              <div className="mt-2 grid grid-cols-3 gap-2 text-muted-foreground">
                <span>{Math.round(frameBudget.fps)} fps</span>
                <span>p95 {frameBudget.p95FrameMs.toFixed(1)} ms</span>
                <span>{frameBudget.longFrameCount} long frames</span>
              </div>
            )}
          </DebugBlock>

          <DebugBlock title="Intent">
            <div>{activeIntent?.title ?? "None"}</div>
            <div className="text-muted-foreground">confidence: {activeIntent ? `${Math.round(activeIntent.confidence * 100)}%` : "n/a"}</div>
            <div className="text-muted-foreground">rationale: {activeIntent?.rationale ?? "n/a"}</div>
          </DebugBlock>

          <DebugBlock title="Transcript">
            <div className="text-primary">partial: {partialTranscript || "none"}</div>
            <div className="text-muted-foreground">committed: {committedTranscript || "none"}</div>
            <div className="mt-2 space-y-1">
              {transcript.slice(0, 6).map((entry) => (
                <div key={entry.id} className="surface-row p-2">
                  <span className={entry.status === "partial" ? "text-primary" : "text-foreground"}>{entry.status}</span>
                  <span className="ml-2 text-muted-foreground">{entry.text}</span>
                </div>
              ))}
            </div>
          </DebugBlock>

          <DebugBlock title="Active session">
            <pre className="whitespace-pre-wrap break-words text-muted-foreground">
              {JSON.stringify(activeSession, null, 2)}
            </pre>
          </DebugBlock>

          <DebugBlock title="Routed action">
            <pre className="whitespace-pre-wrap break-words text-muted-foreground">
              {JSON.stringify(lastRoutedAction, null, 2)}
            </pre>
          </DebugBlock>

          <DebugBlock title="Objective">
            <div>activeObjectiveId: {activeObjectiveId ?? "none"}</div>
            <div className="text-muted-foreground">kind: {activeObjective?.kind ?? "n/a"}</div>
            <div className="text-muted-foreground">status: {activeObjective?.status ?? "n/a"}</div>
            <div className="text-muted-foreground">routing: {lastObjectiveRoutingDecision?.route ?? "n/a"}</div>
            <div className="text-muted-foreground">reason: {lastObjectiveRoutingDecision?.reason ?? "n/a"}</div>
          </DebugBlock>

          <DebugBlock title="Work data">
            <div>WorkObjects: {Object.keys(workObjects).length}</div>
            <div className="text-muted-foreground">Relevant context: {relevantContextObjectIds.length}</div>
            <pre className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">
              {JSON.stringify(relevantContextObjects, null, 2)}
            </pre>
          </DebugBlock>

          <DebugBlock title="Capability / approval">
            <div>last capability: {lastCapabilityAction ?? "none"}</div>
            <div className="text-muted-foreground">approval required: {lastApprovalRequired ? "yes" : "no"}</div>
            <div className="text-muted-foreground">golden eval: {lastGoldenEvalStatus ?? "not run in app"}</div>
          </DebugBlock>

          <DebugBlock title="Model routing">
            <div>{modelRouting.localModel?.preferredModel ?? "deterministic fallback"}</div>
            <div className="text-muted-foreground">phase: {modelRouting.phase}</div>
            <div className="text-muted-foreground">local model: {modelRouting.localModel?.reachable ? "reachable" : "offline"}</div>
            <div className="text-muted-foreground">last error: {modelRouting.lastError ?? "none"}</div>
            <pre className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">
              {JSON.stringify(modelRouting.lastRefinement, null, 2)}
            </pre>
          </DebugBlock>

          <DebugBlock title="UI errors">
            {uiErrors.length ? (
              <div className="space-y-2">
                {uiErrors.slice(0, 6).map((error) => (
                  <div key={error.id} className="surface-row p-2">
                    <div className="font-medium text-foreground">{error.area}</div>
                    <div className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{error.detail}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-muted-foreground">None</div>
            )}
          </DebugBlock>

          <DebugBlock title="Apple context">
            <div>loading: {appleContext.loading ? "yes" : "no"}</div>
            <div className="text-muted-foreground">lastSyncedAt: {appleContext.lastSyncedAt ?? "never"}</div>
            <div className="text-muted-foreground">
              mail {appleContext.mailMessages.length} | calendar {appleContext.calendarEvents.length} | notes {appleContext.notes.length}
            </div>
            <div className="text-muted-foreground">error: {appleContext.error ?? "none"}</div>
          </DebugBlock>

          <DebugBlock title="Workspace session">
            <pre className="whitespace-pre-wrap break-words text-muted-foreground">
              {JSON.stringify(redactAppleMailDebugValue(workspaceSession), null, 2)}
            </pre>
          </DebugBlock>

          <DebugBlock title="Workspace patches">
            <pre className="whitespace-pre-wrap break-words text-muted-foreground">
              {JSON.stringify(redactAppleMailDebugValue(workspacePatches), null, 2)}
            </pre>
          </DebugBlock>

          <DebugBlock title="Legacy patches">
            <pre className="whitespace-pre-wrap break-words text-muted-foreground">
              {JSON.stringify(redactAppleMailDebugValue(emittedPatches), null, 2)}
            </pre>
          </DebugBlock>
        </div>
      </ScrollArea>
        </m.aside>
      ) : null}
    </Presence>
  );
}

function DebugBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="surface-subpanel p-3">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
