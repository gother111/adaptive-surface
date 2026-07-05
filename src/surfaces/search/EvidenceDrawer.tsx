import {
  ChevronDown,
  GitBranch,
  Info,
  SearchCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
  if (!result) {
    return (
      <aside className="surface-subpanel flex h-full min-h-[320px] flex-col justify-center p-5 text-sm leading-6 text-muted-foreground">
        <div className="mb-3 flex size-10 items-center justify-center rounded-md border border-border-subtle bg-surface-2 text-primary">
          <Info className="size-4" />
        </div>
        Select a result to inspect why it appeared and which retrieval plan step found it.
      </aside>
    );
  }

  const evidenceGroups = groupEvidenceByKind(result.evidence);

  return (
    <aside className="surface-subpanel flex h-full min-h-[420px] flex-col overflow-hidden">
      <div className="border-b border-border-subtle px-4 py-3">
        <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Evidence</p>
        <h3 className="mt-1 truncate text-sm font-semibold">{result.title}</h3>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        <details open className="group surface-row p-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold">
            <span className="flex min-w-0 items-center gap-2">
              <SearchCheck className="size-4 text-primary" />
              <span>Why this result?</span>
            </span>
            <ChevronDown className="size-4 text-muted-foreground" />
          </summary>

          <div className="mt-3 space-y-3">
            {evidenceGroups.length ? (
              evidenceGroups.map((group) => <EvidenceGroup key={group.kind} group={group} />)
            ) : (
              <p className="text-xs leading-5 text-muted-foreground">
                No evidence entries were attached to this result.
              </p>
            )}
          </div>
        </details>

        <section className="mt-4 surface-row p-3">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <GitBranch className="size-4 text-primary" />
            Retrieval plan
          </div>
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
        </section>
      </div>
    </aside>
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
