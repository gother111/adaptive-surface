import { useMemo, useState } from "react";
import {
  CalendarDays,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Map as MapIcon,
  MapPin,
  Presentation,
  Search,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { EvidenceDrawer } from "@/surfaces/search/EvidenceDrawer";
import {
  createSearchWorkspaceViewModel,
  type SearchEventGroupViewModel,
  type SearchResultGroupId,
  type SearchResultViewModel,
  type SearchWorkspaceViewModel,
} from "@/surfaces/search/search-view-model";

interface SearchWorkspaceProps {
  props: Record<string, unknown>;
}

export function SearchWorkspace({ props }: SearchWorkspaceProps) {
  const viewModel = useMemo(() => createSearchWorkspaceViewModel(props), [props]);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const selectedResult = viewModel.results.find((result) => result.id === selectedResultId) ?? null;

  if (viewModel.status === "not_implemented") {
    return <UnavailableSearchState viewModel={viewModel} />;
  }

  return (
    <section className="surface-panel flex h-full min-h-[520px] flex-col overflow-hidden">
      <SearchHeader viewModel={viewModel} />

      {viewModel.results.length ? (
        <div className="grid min-h-0 flex-1 gap-4 overflow-hidden p-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-h-0 overflow-auto pr-1">
            <div className="space-y-4">
              {viewModel.eventGroups.length ? (
                <EventGroupsSection
                  groups={viewModel.eventGroups}
                  selectedResultId={selectedResultId}
                  onSelectResult={setSelectedResultId}
                />
              ) : null}
              {viewModel.eventGroups.length && viewModel.groups.length ? <OtherMatchesDivider /> : null}
              {viewModel.groups.map((group) => (
                <section key={group.id} className="surface-subpanel p-3">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <ResultGroupIcon groupId={group.id} className="size-4 text-primary" />
                      {group.label}
                    </div>
                    <Badge variant="outline">{group.count}</Badge>
                  </div>
                  <div className="space-y-2">
                    {group.results.map((result) => (
                      <ResultRow
                        key={result.id}
                        result={result}
                        selected={selectedResultId === result.id}
                        onSelect={() => setSelectedResultId(result.id)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
          <EvidenceDrawer result={selectedResult} planSteps={viewModel.planSteps} />
        </div>
      ) : (
        <SearchEmptyState viewModel={viewModel} />
      )}
    </section>
  );
}

function EventGroupsSection({
  groups,
  selectedResultId,
  onSelectResult,
}: {
  groups: SearchEventGroupViewModel[];
  selectedResultId: string | null;
  onSelectResult: (resultId: string) => void;
}) {
  return (
    <section className="space-y-3" aria-label={groups[0]?.label ?? "Found likely event"}>
      {groups.map((group) => (
        <EventGroupCard
          key={group.id}
          group={group}
          selectedResultId={selectedResultId}
          onSelectResult={onSelectResult}
        />
      ))}
    </section>
  );
}

function EventGroupCard({
  group,
  selectedResultId,
  onSelectResult,
}: {
  group: SearchEventGroupViewModel;
  selectedResultId: string | null;
  onSelectResult: (resultId: string) => void;
}) {
  return (
    <article className="surface-subpanel p-3">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{group.label}</p>
          <h3 className="mt-1 min-w-0 truncate text-sm font-semibold text-foreground">{group.title}</h3>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs leading-5 text-muted-foreground">
            {group.dateRangeLabel ? (
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="size-3.5 text-primary" />
                {group.dateRangeLabel}
              </span>
            ) : null}
            {group.location ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <MapPin className="size-3.5 shrink-0 text-primary" />
                <span className="truncate">{group.location}</span>
              </span>
            ) : null}
          </div>
        </div>
        <Badge variant="secondary">{group.memberCountSummary}</Badge>
      </div>

      {group.memberGroups.length ? (
        <div className="space-y-3">
          {group.memberGroups.map((memberGroup) => (
            <section key={memberGroup.kind}>
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-xs font-semibold text-muted-foreground">{memberGroup.label}</p>
                <Badge variant="outline">{memberGroup.count}</Badge>
              </div>
              <div className="space-y-2">
                {memberGroup.results.map((result) => (
                  <ResultRow
                    key={result.id}
                    result={result}
                    selected={selectedResultId === result.id}
                    onSelect={() => onSelectResult(result.id)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <p className="text-xs leading-5 text-muted-foreground">No grouped matches for this event.</p>
      )}
    </article>
  );
}

function OtherMatchesDivider() {
  return (
    <div className="flex items-center gap-3 py-1">
      <div className="h-px flex-1 bg-border-subtle" />
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Other matches</p>
      <div className="h-px flex-1 bg-border-subtle" />
    </div>
  );
}

function SearchHeader({ viewModel }: { viewModel: SearchWorkspaceViewModel }) {
  return (
    <header className="border-b border-border-subtle px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Search className="size-4 text-primary" />
            <span>{viewModel.title}</span>
          </div>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">{viewModel.interpretedIntent}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={viewModel.resultCount > 0 ? "secondary" : "outline"}>{viewModel.resultCountLabel}</Badge>
          {viewModel.durationLabel ? <Badge variant="outline">{viewModel.durationLabel}</Badge> : null}
        </div>
      </div>
      {viewModel.summary ? <p className="mt-3 text-sm leading-6 text-muted-foreground">{viewModel.summary}</p> : null}
    </header>
  );
}

function ResultRow({
  result,
  selected,
  onSelect,
}: {
  result: SearchResultViewModel;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "surface-row motion-control flex w-full items-start gap-3 p-3 text-left hover:border-primary/30 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        selected ? "border-primary/40 bg-primary/10" : undefined,
      )}
      aria-pressed={selected}
    >
      <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-surface-2 text-primary">
        <ResultGroupIcon groupId={result.groupId} extension={result.extension} className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 truncate text-sm font-medium text-foreground">{result.title}</h3>
          {result.extension ? (
            <Badge variant="outline" className="text-[10px] uppercase">
              {result.extension}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 min-w-0 break-words text-xs leading-5 text-muted-foreground" title={result.path}>
          {result.pathLabel}
        </p>
        <p className="mt-1 text-xs leading-5 surface-meta-text">{result.modifiedLabel}</p>
      </div>
    </button>
  );
}

function SearchEmptyState({ viewModel }: { viewModel: SearchWorkspaceViewModel }) {
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);

  return (
    <div className="min-h-0 flex-1 overflow-auto p-5">
      <div className="surface-subpanel border-dashed p-5">
        <div className="flex items-start gap-3">
          <Search className="mt-0.5 size-5 text-primary" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">No matching context yet</h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">Searched: {viewModel.emptyState.searchedLabel}</p>
          </div>
        </div>

        <div className="mt-5 surface-row p-3">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Plan steps tried</p>
          <ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
            {viewModel.emptyState.planMessages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{viewModel.emptyState.sourceHint}</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => setActiveSurface(viewModel.emptyState.contextMapSurfaceId)}>
            <MapIcon />
            Open Context Map
          </Button>
        </div>
      </div>
    </div>
  );
}

function UnavailableSearchState({ viewModel }: { viewModel: SearchWorkspaceViewModel }) {
  return (
    <section className="surface-panel flex h-full min-h-[420px] flex-col overflow-hidden">
      <SearchHeader viewModel={viewModel} />
      <div className="p-5">
        <div className="surface-subpanel p-5 text-sm leading-6 text-muted-foreground">
          {viewModel.summary ? <p>{viewModel.summary}</p> : null}
          {viewModel.suggestedNextAction ? <p className="mt-2">{viewModel.suggestedNextAction}</p> : null}
          {viewModel.command || viewModel.adapter ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {viewModel.command ? <Badge variant="outline">Command: {viewModel.command}</Badge> : null}
              {viewModel.adapter ? <Badge variant="outline">Adapter: {viewModel.adapter}</Badge> : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function ResultGroupIcon({
  groupId,
  extension,
  className,
}: {
  groupId: SearchResultGroupId;
  extension?: string | null;
  className?: string;
}) {
  if (groupId === "images") {
    return <FileImage className={className} />;
  }

  if (groupId === "spreadsheets") {
    return <FileSpreadsheet className={className} />;
  }

  if (groupId === "presentations") {
    return <Presentation className={className} />;
  }

  if (groupId === "documents" || extension === "pdf") {
    return <FileText className={className} />;
  }

  return <File className={className} />;
}
