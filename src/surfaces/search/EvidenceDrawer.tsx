import { useState, type ReactNode } from "react";
import { m } from "motion/react";
import {
  ChevronDown,
  GitBranch,
  Info,
  SearchCheck,
} from "lucide-react";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  groupEvidenceByKind,
  planStepSurfacedResult,
  type EvidenceKindGroupViewModel,
  type SearchPlanStepViewModel,
  type SearchResultViewModel,
} from "@/surfaces/search/search-view-model";

interface EvidenceDrawerProps {
  result: SearchResultViewModel | null;
  planSteps: SearchPlanStepViewModel[];
}

export function EvidenceDrawer({ result, planSteps }: EvidenceDrawerProps) {
  const [evidenceOpen, setEvidenceOpen] = useState(true);
  const [planOpen, setPlanOpen] = useState(true);
  const contentUpdateVariants = getMotionPresetVariants("content-update");
  const drawerWillChange = useJustInTimeWillChange("opacity");

  if (!result) {
    return (
      <Presence mode="wait">
        <m.aside
          key="empty"
          layout
          className="surface-subpanel flex h-full min-h-[320px] flex-col justify-center p-5 text-sm leading-6 text-muted-foreground"
          variants={contentUpdateVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          style={{ willChange: drawerWillChange.willChange }}
          onAnimationStart={drawerWillChange.onAnimationStart}
          onAnimationComplete={drawerWillChange.onAnimationComplete}
        >
          <div className="mb-3 flex size-10 items-center justify-center rounded-md border border-border-subtle bg-surface-2 text-primary">
            <Info className="size-4" />
          </div>
          Select a result to inspect why it appeared and which retrieval plan step found it.
        </m.aside>
      </Presence>
    );
  }

  const evidenceGroups = groupEvidenceByKind(result.evidence);

  return (
    <Presence mode="wait">
      <m.aside
        key={result.id}
        layout
        className="surface-subpanel flex h-full min-h-[420px] flex-col overflow-hidden"
        variants={contentUpdateVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        style={{ willChange: drawerWillChange.willChange }}
        onAnimationStart={drawerWillChange.onAnimationStart}
        onAnimationComplete={drawerWillChange.onAnimationComplete}
      >
        <div className="border-b border-border-subtle px-4 py-3">
          <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Evidence</p>
          <h3 className="mt-1 truncate text-sm font-semibold">{result.title}</h3>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          <EvidenceDisclosure
            icon={<SearchCheck className="size-4 text-primary" />}
            title="Why this result?"
            open={evidenceOpen}
            onToggle={() => setEvidenceOpen((open) => !open)}
          >
            <div className="space-y-3">
              {evidenceGroups.length ? (
                evidenceGroups.map((group) => <EvidenceGroup key={group.kind} group={group} />)
              ) : (
                <p className="text-xs leading-5 text-muted-foreground">
                  No evidence entries were attached to this result.
                </p>
              )}
            </div>
          </EvidenceDisclosure>

          <EvidenceDisclosure
            className="mt-4"
            icon={<GitBranch className="size-4 text-primary" />}
            title="Retrieval plan"
            open={planOpen}
            onToggle={() => setPlanOpen((open) => !open)}
          >
            <div className="space-y-2">
              {planSteps.length ? (
                planSteps.map((step) => (
                  <article key={`${step.index}-${step.channel}`} className="rounded-md border border-border-subtle bg-surface-2/70 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="text-[10px]">
                        {step.channel}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {formatResultCount(step.resultCount)}
                      </Badge>
                      {planStepSurfacedResult(step, result) ? (
                        <Badge variant="secondary" className="text-[10px]">
                          Surfaced this result
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">{step.rationale}</p>
                  </article>
                ))
              ) : (
                <p className="text-xs leading-5 text-muted-foreground">No retrieval plan steps were available.</p>
              )}
            </div>
          </EvidenceDisclosure>
        </div>
      </m.aside>
    </Presence>
  );
}

function EvidenceDisclosure({
  children,
  className,
  icon,
  onToggle,
  open,
  title,
}: {
  children: ReactNode;
  className?: string;
  icon: ReactNode;
  onToggle: () => void;
  open: boolean;
  title: string;
}) {
  const localExpandVariants = getMotionPresetVariants("local-expand");
  const contentWillChange = useJustInTimeWillChange("transform, opacity");

  return (
    <m.section layout className={cn("surface-row p-3", className)}>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left text-sm font-semibold"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="flex min-w-0 items-center gap-2">
          {icon}
          <span>{title}</span>
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground motion-structural",
            open ? "rotate-180" : undefined,
          )}
        />
      </button>

      <Presence initial={false}>
        {open ? (
          <m.div
            key="content"
            layout
            className="mt-3"
            variants={localExpandVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: contentWillChange.willChange }}
            onAnimationStart={contentWillChange.onAnimationStart}
            onAnimationComplete={contentWillChange.onAnimationComplete}
          >
            {children}
          </m.div>
        ) : null}
      </Presence>
    </m.section>
  );
}

function EvidenceGroup({ group }: { group: EvidenceKindGroupViewModel }) {
  return (
    <section className="rounded-md border border-border-subtle bg-surface-2/70 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="text-xs font-semibold">{group.label}</p>
        <Badge variant="outline" className="text-[10px]">
          {group.kind}
        </Badge>
      </div>
      <div className="space-y-2">
        {group.entries.map((entry) => (
          <div key={entry.id} className="text-xs leading-5 text-muted-foreground">
            <p className="text-foreground">{entry.label}</p>
            {entry.snippet ? <p className="mt-1 whitespace-pre-wrap break-words">{entry.snippet}</p> : null}
            {entry.uri ? <p className="mt-1 break-words surface-meta-text">{entry.uri}</p> : null}
          </div>
        ))}
      </div>
    </section>
  );
}

function formatResultCount(count: number) {
  return `${count} result${count === 1 ? "" : "s"}`;
}
