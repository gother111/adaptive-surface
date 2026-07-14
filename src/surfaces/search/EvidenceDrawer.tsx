import { useId, useState, type ReactNode } from "react";
import * as m from "motion/react-m";
import {
  ChevronDown,
  GitBranch,
  SearchCheck,
  X,
} from "lucide-react";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  groupEvidenceByKind,
  planStepSurfacedResult,
  type EvidenceKindGroupViewModel,
  type SearchPlanStepViewModel,
  type SearchResultViewModel,
} from "@/surfaces/search/search-view-model";

interface EvidenceDrawerProps {
  result: SearchResultViewModel;
  planSteps: SearchPlanStepViewModel[];
  onClose: () => void;
}

export const SEARCH_EVIDENCE_DRAWER_ID = "search-evidence-drawer";
const SEARCH_EVIDENCE_DRAWER_TITLE_ID = `${SEARCH_EVIDENCE_DRAWER_ID}-title`;

export function EvidenceDrawer({ result, planSteps, onClose }: EvidenceDrawerProps) {
  const contentUpdateVariants = getMotionPresetVariants("content-update");
  const drawerWillChange = useJustInTimeWillChange("opacity");

  const evidenceGroups = groupEvidenceByKind(result.evidence);

  return (
    <Presence mode="wait">
      <m.aside
        key={result.id}
        id={SEARCH_EVIDENCE_DRAWER_ID}
        aria-labelledby={SEARCH_EVIDENCE_DRAWER_TITLE_ID}
        layout
        className="m3-side-sheet flex h-full min-h-[420px] flex-col overflow-hidden"
        variants={contentUpdateVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        style={{ willChange: drawerWillChange.willChange }}
        onAnimationStart={drawerWillChange.onAnimationStart}
        onAnimationComplete={drawerWillChange.onAnimationComplete}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Evidence</p>
            <h3 id={SEARCH_EVIDENCE_DRAWER_TITLE_ID} className="mt-1 truncate text-sm font-semibold">
              {result.title}
            </h3>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-2 -mt-1"
            aria-label="Close evidence"
            onClick={onClose}
          >
            <X />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          <EvidenceDisclosure
            key={`${result.id}-evidence`}
            icon={<SearchCheck className="size-4 text-primary" />}
            title="Why this result?"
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
            key={`${result.id}-plan`}
            className="mt-4"
            icon={<GitBranch className="size-4 text-primary" />}
            title="Retrieval plan"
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
  title,
}: {
  children: ReactNode;
  className?: string;
  icon: ReactNode;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const localExpandVariants = getMotionPresetVariants("local-expand");
  const contentWillChange = useJustInTimeWillChange("transform, opacity");

  return (
    <m.section layout className={cn("m3-filled-card p-3", className)}>
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm font-semibold"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="flex min-w-0 items-center gap-2">
          {icon}
          <span>{title}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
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
            id={contentId}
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
    <section className="m3-list-row border border-border-subtle p-3">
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
