import { AlertTriangle, CheckCircle2, Loader2, Mic, MicOff, Search, SendHorizontal } from "lucide-react";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { notifyInfo } from "@/lib/product-feedback";
import { cn } from "@/lib/utils";
import { readCapabilityExceptionDashboardSurfaceProps } from "@/local-context/capability-exception-dashboard";
import { FICTIONAL_DEMO_REQUEST } from "@/project-catchup/fixtures/fictional-demo-project";
import {
  PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
  readProjectCatchUpJudgeFlow,
} from "@/project-catchup/judge-actions";
import { isProjectCatchUpJudgeMode } from "@/project-catchup/judge-workspace";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import type { SurfaceInstance } from "@/workspace/types";

export function FoundationCommandBar() {
  const judgeMode = isProjectCatchUpJudgeMode();
  const [value, setValue] = useState(
    judgeMode ? FICTIONAL_DEMO_REQUEST.rawUtterance : "",
  );
  const receiveVoiceFinal = useSurfaceStore((state) => state.receiveVoiceFinal);
  const runProjectCatchUpJudgeCommand = useSurfaceStore((state) => state.runProjectCatchUpJudgeCommand);
  const demoPhase = useSurfaceStore(
    (state) => state.workspaceSession.recentContext.projectCatchUpDemoPhase,
  );
  const judgeFlowStage = useSurfaceStore(
    (state) => readProjectCatchUpJudgeFlow(state.workspaceSession)?.stage ?? null,
  );
  const voiceSupported = useSurfaceStore((state) => state.voiceSupported);
  const listeningRequested = useSurfaceStore((state) => state.listeningRequested);
  const toggleListening = useSurfaceStore((state) => state.toggleListeningRequested);
  const foundationCommandRequestId = useSurfaceStore((state) => state.foundationCommandRequestId);
  const [submittedCommand, setSubmittedCommand] = useState<string | null>(null);
  const [settledPresentation, setSettledPresentation] = useState<CommandRunPresentation | null>(null);
  const controlPlanePhase = useSurfaceStore((state) => state.controlPlane.phase);
  const controlPlaneWorkflowKind = useSurfaceStore((state) => state.controlPlane.workflowKind);
  const modelRoutingPhase = useSurfaceStore((state) => state.modelRouting.phase);
  const primarySurfaceStatus = useSurfaceStore((state) => {
    const primary = state.workspaceSession.surfaces.find(
      (surface) => surface.id === state.workspaceSession.primarySurfaceId,
    );
    return typeof primary?.props.status === "string" ? primary.props.status : null;
  });
  const primarySurfaceSynthesisStatus = useSurfaceStore((state) => {
    const primary = state.workspaceSession.surfaces.find(
      (surface) => surface.id === state.workspaceSession.primarySurfaceId,
    );
    const presentation = primary?.props.presentation;
    if (!presentation || typeof presentation !== "object" || Array.isArray(presentation)) return null;
    const commandCenter = (presentation as Record<string, unknown>).commandCenter;
    if (!commandCenter || typeof commandCenter !== "object" || Array.isArray(commandCenter)) return null;
    const synthesis = (commandCenter as Record<string, unknown>).synthesis;
    if (!synthesis || typeof synthesis !== "object" || Array.isArray(synthesis)) return null;
    const status = (synthesis as Record<string, unknown>).status;
    return typeof status === "string" ? status : null;
  });
  const commandResultSurfaceStatus = useSurfaceStore((state) => getCommandResultSurfaceStatus(
    state.workspaceSession.surfaces,
    submittedCommand,
  ));
  const isEmpty = !value.trim();
  const activeRunKindRef = useRef<CommandRunKind | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const livePresentation = useMemo(() => getCommandRunPresentation({
    foundationCommandActive: foundationCommandRequestId !== null,
    controlPlanePhase,
    controlPlaneWorkflowKind,
    modelRoutingPhase,
    primarySurfaceStatus,
    primarySurfaceSynthesisStatus,
    command: submittedCommand,
  }), [
    controlPlanePhase,
    controlPlaneWorkflowKind,
    foundationCommandRequestId,
    modelRoutingPhase,
    primarySurfaceStatus,
    primarySurfaceSynthesisStatus,
    submittedCommand,
  ]);
  const visiblePresentation = livePresentation ?? settledPresentation;

  useEffect(() => {
    if (!judgeMode) {
      return;
    }
    if (judgeFlowStage === "receipt") {
      setValue(FICTIONAL_DEMO_REQUEST.rawUtterance);
      return;
    }
    if (judgeFlowStage === "action_preview") {
      setValue(PROJECT_CATCHUP_JUDGE_FOLLOW_UP);
      return;
    }
    if (demoPhase === "brief") {
      setValue((current) => current === FICTIONAL_DEMO_REQUEST.rawUtterance
        ? PROJECT_CATCHUP_JUDGE_FOLLOW_UP
        : current);
      return;
    }
    setValue(FICTIONAL_DEMO_REQUEST.rawUtterance);
  }, [demoPhase, judgeFlowStage, judgeMode]);

  useEffect(() => {
    if (!submittedCommand) return;
    if (livePresentation) {
      activeRunKindRef.current = livePresentation.kind;
      setSettledPresentation(null);
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      return;
    }

    const runKind = activeRunKindRef.current;
    if (!runKind) return;
    activeRunKindRef.current = null;
    const next = getSettledCommandPresentation({
      kind: runKind,
      command: submittedCommand,
      controlPlanePhase,
      modelRoutingPhase,
      resultSurfaceStatus: commandResultSurfaceStatus,
    });
    setSettledPresentation(next);
    settleTimerRef.current = window.setTimeout(() => {
      setSettledPresentation(null);
      setSubmittedCommand(null);
      settleTimerRef.current = null;
    }, 4_500);
  }, [
    controlPlanePhase,
    livePresentation,
    commandResultSurfaceStatus,
    modelRoutingPhase,
    primarySurfaceStatus,
    submittedCommand,
  ]);

  useEffect(() => () => {
    if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const command = value.trim();
    if (!command) return;

    if (judgeMode) {
      if (!runProjectCatchUpJudgeCommand(command)) {
        notifyInfo("Judge mode accepts only the fixed catch-up and follow-up commands for Demo Project.");
      }
      return;
    }

    setValue("");
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    setSubmittedCommand(command);
    setSettledPresentation(null);
    receiveVoiceFinal(command);
  }

  return (
    <>
      {!judgeMode && visiblePresentation ? (
        <output
          aria-live="polite"
          aria-atomic="true"
          data-command-run-state={visiblePresentation.state}
          className="surface-panel-elevated pointer-events-none fixed bottom-[10.25rem] left-1/2 z-40 flex min-h-10 max-w-[min(620px,calc(100vw-48px))] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-xs font-medium text-foreground shadow-lg"
        >
          <CommandRunIcon presentation={visiblePresentation} />
          <span className="truncate">{visiblePresentation.label}</span>
        </output>
      ) : null}
      <form
        onSubmit={submit}
        role="search"
        aria-label="Action Dock voice and text input"
        aria-busy={livePresentation !== null}
        data-action-dock="command-input"
        data-primary-input="true"
        data-input-state={isEmpty ? "empty" : "filled"}
        data-command-run-state={visiblePresentation?.state ?? "idle"}
        className={cn(
          "m3-search-bar no-drag fixed left-1/2 z-40 flex w-[min(720px,calc(100vw-32px))] -translate-x-1/2 items-center gap-2 py-2 pl-4 pr-2",
          judgeMode ? "bottom-4" : "bottom-24",
        )}
      >
        {livePresentation ? (
          <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
        ) : (
          <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        <input
          aria-label="Type a local command"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (event.target.value) setSettledPresentation(null);
          }}
          placeholder={livePresentation?.label ?? "Ask anything on this Mac"}
          className="min-w-0 flex-1 bg-transparent px-1 py-2 text-sm outline-none placeholder:text-muted-foreground"
        />
        {judgeMode ? null : <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={listeningRequested ? "Stop dictation" : "Start dictation"}
          className={cn("h-11 w-11 rounded-full", listeningRequested ? "text-primary" : "text-muted-foreground")}
          onClick={() => {
            if (!voiceSupported) {
              notifyInfo("Dictation is available in the native Mac app.");
            }
            toggleListening();
          }}
        >
          {listeningRequested ? <MicOff className="size-4" /> : <Mic className="size-4" />}
        </Button>}
        <Button
          type="submit"
          size="icon"
          disabled={!judgeMode && isEmpty}
          aria-label={judgeMode
            ? value === PROJECT_CATCHUP_JUDGE_FOLLOW_UP
              ? "Create local reply and reminder preview"
              : "Replay synthetic catch-up"
            : "Run command"}
          className="h-11 w-11 rounded-full"
        >
          <SendHorizontal className="size-4" />
        </Button>
      </form>
    </>
  );
}

type CommandRunKind = "mail" | "foundation" | "model";

export interface CommandRunSignals {
  foundationCommandActive: boolean;
  controlPlanePhase: "idle" | "routing" | "running" | "succeeded" | "failed" | "cancelled" | "timed_out" | "fallback";
  controlPlaneWorkflowKind: "inbox_triage" | null;
  modelRoutingPhase: string;
  primarySurfaceStatus: string | null;
  primarySurfaceSynthesisStatus: string | null;
  command: string | null;
}

export interface CommandRunPresentation {
  kind: CommandRunKind;
  state: "running" | "success" | "error";
  label: string;
}

export function getCommandRunPresentation(signals: CommandRunSignals): CommandRunPresentation | null {
  if (!signals.command) return null;
  const commandTarget = commandTargetLabel(signals.command);
  if (signals.foundationCommandActive) {
    return { kind: "foundation", state: "running", label: `Checking ${commandTarget}…` };
  }
  if (signals.controlPlanePhase === "routing" || signals.controlPlanePhase === "running") {
    const refiningMail = signals.controlPlaneWorkflowKind === "inbox_triage"
      && signals.primarySurfaceSynthesisStatus === "pending"
      && signals.primarySurfaceStatus !== "scanning";
    return {
      kind: "mail",
      state: "running",
      label: refiningMail ? "Refining your Mail summary locally…" : "Checking today’s Mail…",
    };
  }
  if (signals.modelRoutingPhase === "routing") {
    return { kind: "model", state: "running", label: "Understanding your request locally…" };
  }
  return null;
}

export function getSettledCommandPresentation(input: {
  kind: CommandRunKind;
  command: string;
  controlPlanePhase: CommandRunSignals["controlPlanePhase"];
  modelRoutingPhase: string;
  resultSurfaceStatus: string | null;
}): CommandRunPresentation {
  const target = commandTargetLabel(input.command);
  const foundationFailed = [
    "permission_error",
    "adapter_error",
    "not_implemented",
    "needs-configuration",
    "capability_attention",
    "missing_result",
  ].includes(
    input.resultSurfaceStatus ?? "",
  );
  const failed = input.kind === "mail"
    ? ["failed", "cancelled", "timed_out", "fallback"].includes(input.controlPlanePhase)
    : input.kind === "model"
      ? input.modelRoutingPhase === "error" || input.modelRoutingPhase === "fallback"
      : foundationFailed;
  return {
    kind: input.kind,
    state: failed ? "error" : "success",
    label: failed
      ? `${target} needs your attention`
      : input.kind === "mail"
        ? "Mail summary ready"
        : `${target} ready`,
  };
}

export function getCommandResultSurfaceStatus(
  surfaces: readonly Pick<SurfaceInstance, "id" | "kind" | "updatedAt" | "props">[],
  command: string | null,
): string | null {
  if (!command) return null;
  let surface: Pick<SurfaceInstance, "id" | "kind" | "updatedAt" | "props"> | null = null;
  for (const candidate of surfaces) {
    if (
      !candidate.id.startsWith("foundation-")
      || candidate.props.command !== command
      || (surface && candidate.updatedAt < surface.updatedAt)
    ) {
      continue;
    }
    surface = candidate;
  }
  if (!surface) return "missing_result";

  const status = typeof surface.props.status === "string" ? surface.props.status : null;
  if (surface.kind !== "capability_status") return status;

  const dashboard = readCapabilityExceptionDashboardSurfaceProps(surface.props);
  if (
    dashboard === null
    || dashboard.diagnostics.some((diagnostic) => diagnostic.status !== "available")
  ) {
    return "capability_attention";
  }
  return status;
}

function commandTargetLabel(command: string | null) {
  const value = command?.toLowerCase() ?? "";
  if (/\b(mail|email|inbox)\b/.test(value)) return "Mail";
  if (/\bcalendar\b/.test(value)) return "Calendar";
  if (/\breminder/.test(value)) return "Reminders";
  if (/\bnotes?\b/.test(value)) return "Notes";
  if (/\bcontacts?\b/.test(value)) return "Contacts";
  if (/\b(files?|documents?|downloads?|desktop)\b/.test(value)) return "Files";
  if (/\b(capability|capabilities|access|permissions?)\b/.test(value)) return "Access check";
  return "Result";
}

function CommandRunIcon({ presentation }: { presentation: CommandRunPresentation }) {
  if (presentation.state === "running") {
    return <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" />;
  }
  if (presentation.state === "error") {
    return <AlertTriangle aria-hidden className="size-4 shrink-0 text-warning" />;
  }
  return <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success" />;
}
