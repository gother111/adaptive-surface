import { Mic, MicOff, Search, SendHorizontal } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { notifyInfo } from "@/lib/product-feedback";
import { cn } from "@/lib/utils";
import { FICTIONAL_DEMO_REQUEST } from "@/project-catchup/fixtures/fictional-demo-project";
import {
  PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
  readProjectCatchUpJudgeFlow,
} from "@/project-catchup/judge-actions";
import { isProjectCatchUpJudgeMode } from "@/project-catchup/judge-workspace";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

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
    receiveVoiceFinal(command);
  }

  return (
    <form
      onSubmit={submit}
      role="search"
      aria-label="Action Dock voice and text input"
      data-action-dock="command-input"
      data-primary-input="true"
      className={cn(
        "m3-search-bar no-drag fixed left-1/2 z-40 flex w-[min(720px,calc(100vw-32px))] -translate-x-1/2 items-center gap-2 py-2 pl-4 pr-2",
        judgeMode ? "bottom-4" : "bottom-24",
      )}
    >
      <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <input
        aria-label="Type a local command"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="Ask about your files, calendar, or anything on this Mac"
        className="min-w-0 flex-1 bg-transparent px-1 py-2 text-sm outline-none placeholder:text-muted-foreground"
      />
      {judgeMode ? null : <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={listeningRequested ? "Stop dictation" : "Start dictation"}
        className={cn("rounded-full", listeningRequested ? "text-primary" : "text-muted-foreground")}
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
        aria-label={judgeMode
          ? value === PROJECT_CATCHUP_JUDGE_FOLLOW_UP
            ? "Create local reply and reminder preview"
            : "Replay synthetic catch-up"
          : "Run command"}
        className="rounded-full"
      >
        <SendHorizontal className="size-4" />
      </Button>
    </form>
  );
}
