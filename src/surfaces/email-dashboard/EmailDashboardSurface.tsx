import { AlertTriangle, ChevronDown, ChevronRight, Inbox, RotateCcw, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import {
  appendEmailDashboardCorrection,
  createEmailDashboardCorrection,
  loadEmailDashboardCorrections,
  persistEmailDashboardCorrections,
  removeEmailDashboardCorrection,
  type EmailDashboardCorrectionKind,
} from "@/email-intelligence/corrections";
import { useEmailDashboardPresentationStore } from "@/stores/useEmailDashboardPresentationStore";
import {
  validateEmailDashboardSurfaceProps,
  type EmailDashboardSurfacePropsV1,
  type EmailDashboardThreadV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";
import { MailCommandCenterView } from "@/surfaces/email-dashboard/MailCommandCenterView";
import type { InboxLaneId } from "@/email-intelligence";

interface EmailDashboardSurfaceProps {
  surfaceId: string;
  props: unknown;
  allowCorrections?: boolean;
  selectionSync?: EmailDashboardSelectionSync | null;
}

export interface EmailDashboardSelectionSync {
  key: string;
  threadId: string | null;
}

export function EmailDashboardSurface({
  surfaceId,
  props: rawProps,
  allowCorrections = true,
  selectionSync = null,
}: EmailDashboardSurfaceProps) {
  const validation = validateEmailDashboardSurfaceProps(rawProps);
  if (!validation.ok) {
    return <InvalidDashboard errors={validation.errors} />;
  }
  const props = rawProps as EmailDashboardSurfacePropsV1;
  if (props.presentation.mode === "command_center") {
    return <MailCommandCenterView surfaceId={surfaceId} props={props} />;
  }
  return (
    <ValidatedEmailDashboard
      surfaceId={surfaceId}
      props={props}
      allowCorrections={allowCorrections}
      selectionSync={selectionSync}
    />
  );
}

function ValidatedEmailDashboard({
  surfaceId,
  props,
  allowCorrections,
  selectionSync,
}: {
  surfaceId: string;
  props: EmailDashboardSurfacePropsV1;
  allowCorrections: boolean;
  selectionSync: EmailDashboardSelectionSync | null;
}) {
  const ensureDashboard = useEmailDashboardPresentationStore((state) => state.ensureDashboard);
  const presentation = useEmailDashboardPresentationStore((state) => state.dashboards[surfaceId]);
  const selectThread = useEmailDashboardPresentationStore((state) => state.selectThread);
  const toggleLane = useEmailDashboardPresentationStore((state) => state.toggleLane);
  const setCorrectionThread = useEmailDashboardPresentationStore((state) => state.setCorrectionThread);
  const [appliedSelectionSyncKey, setAppliedSelectionSyncKey] = useState<string | null>(
    () => selectionSync?.key ?? null,
  );
  const [correctedThreadIds, setCorrectedThreadIds] = useState<Set<string>>(() => {
    if (!allowCorrections || typeof window === "undefined" || !window.localStorage) return new Set();
    return new Set(
      loadEmailDashboardCorrections(window.localStorage)
        .map((correction) => correction.threadId)
        .filter((threadId): threadId is string => Boolean(threadId)),
    );
  });

  useEffect(() => ensureDashboard(surfaceId), [ensureDashboard, surfaceId]);
  useEffect(() => {
    const nextKey = selectionSync?.key ?? null;
    if (nextKey === appliedSelectionSyncKey) return;
    if (selectionSync) {
      selectThread(surfaceId, selectionSync.threadId);
    }
    setAppliedSelectionSyncKey(nextKey);
  }, [appliedSelectionSyncKey, selectThread, selectionSync, surfaceId]);

  const selectedThread = useMemo(() => {
    const selectedId = resolveEmailDashboardSelectedThreadId({
      presentationSelectedThreadId: presentation?.selectedThreadId ?? null,
      selectionSync,
      appliedSelectionSyncKey,
    });
    return props.threads.find((thread) => thread.threadId === selectedId) ?? null;
  }, [appliedSelectionSyncKey, presentation?.selectedThreadId, props.threads, selectionSync]);

  return (
    <section className="surface-panel flex h-full min-h-[620px] flex-col overflow-hidden" aria-labelledby={`${surfaceId}-title`}>
      <header className="border-b border-border-subtle px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Inbox className="size-4 text-primary" aria-hidden="true" />
              <h2 id={`${surfaceId}-title`} className="text-sm font-semibold">Inbox navigator</h2>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Every discovered message is visible, counted, or explicitly marked unavailable.</p>
          </div>
          <Badge variant={props.status === "complete" ? "secondary" : "outline"}>
            {props.status.replace(/_/g, " ")}
          </Badge>
        </div>
        <CoverageStrip props={props} />
      </header>

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {selectedThread ? `Evidence view updated for ${selectedThread.subject || "the selected Mail thread"}.` : ""}
      </p>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.38fr)]">
        <div className="min-h-0 overflow-auto p-4" aria-label="Inbox priority lanes">
          <div className="space-y-3">
            {props.lanes.map((lane) => {
              const expanded = presentation?.expandedLanes[lane.id] ?? lane.id !== "low_priority";
              const threads = lane.threadIds
                .map((threadId) => props.threads.find((thread) => thread.threadId === threadId))
                .filter((thread): thread is EmailDashboardThreadV1 => Boolean(thread));
              return (
                <section key={lane.id} aria-labelledby={`${surfaceId}-${lane.id}-title`} className="surface-subpanel overflow-hidden">
                  <button
                    type="button"
                    className="flex w-full items-start gap-3 px-4 py-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-expanded={expanded}
                    onClick={() => toggleLane(surfaceId, lane.id)}
                  >
                    {expanded ? <ChevronDown className="mt-0.5 size-4 text-muted-foreground" /> : <ChevronRight className="mail-disclosure-chevron mt-0.5 size-4 text-muted-foreground" />}
                    <span className="min-w-0 flex-1">
                      <span id={`${surfaceId}-${lane.id}-title`} className="block text-sm font-medium">{lane.title}</span>
                      <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{lane.description}</span>
                    </span>
                    <Badge variant="outline">{threads.length}</Badge>
                  </button>
                  {expanded ? (
                    <div className="border-t border-border-subtle p-2">
                      {threads.length ? threads.map((thread) => (
                        <ThreadRow
                          key={thread.threadId}
                          thread={thread}
                          selected={selectedThread?.threadId === thread.threadId}
                          corrected={allowCorrections && correctedThreadIds.has(thread.threadId)}
                          onSelect={() => selectThread(surfaceId, thread.threadId)}
                        />
                      )) : (
                        <p className="px-3 py-4 text-xs text-muted-foreground">No messages in this lane.</p>
                      )}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        </div>

        <aside className="min-h-0 overflow-auto border-t border-border-subtle bg-surface-2/35 p-4 lg:border-s lg:border-t-0" aria-labelledby={`${surfaceId}-evidence-title`}>
          <h3 id={`${surfaceId}-evidence-title`} className="text-sm font-semibold">Why and evidence</h3>
          {selectedThread ? (
            <EvidencePanel
              props={props}
              thread={selectedThread}
              allowCorrections={allowCorrections}
              correctionOpen={allowCorrections && presentation?.correctionThreadId === selectedThread.threadId}
              onOpenCorrection={() => setCorrectionThread(surfaceId, selectedThread.threadId)}
              onCloseCorrection={() => setCorrectionThread(surfaceId, null)}
              onCorrected={() => setCorrectedThreadIds((current) => new Set(current).add(selectedThread.threadId))}
              onUndone={(stillCorrected) => setCorrectedThreadIds((current) => {
                const next = new Set(current);
                if (stillCorrected) next.add(selectedThread.threadId);
                else next.delete(selectedThread.threadId);
                return next;
              })}
            />
          ) : (
            <p className="mt-3 text-xs leading-5 text-muted-foreground">Select a message to inspect the facts, inference, uncertainty, and next step.</p>
          )}
        </aside>
      </div>
    </section>
  );
}

export function resolveEmailDashboardSelectedThreadId({
  presentationSelectedThreadId,
  selectionSync,
  appliedSelectionSyncKey,
}: {
  presentationSelectedThreadId: string | null;
  selectionSync: EmailDashboardSelectionSync | null;
  appliedSelectionSyncKey: string | null;
}): string | null {
  if (selectionSync && selectionSync.key !== appliedSelectionSyncKey) {
    return selectionSync.threadId;
  }
  return presentationSelectedThreadId ?? selectionSync?.threadId ?? null;
}

function CoverageStrip({ props }: { props: EmailDashboardSurfacePropsV1 }) {
  const coverage = props.coverage;
  const accounted = coverage.analyzed + coverage.unavailable + coverage.explicitlyExcluded + coverage.failed;
  const hasGaps = coverage.unavailable + coverage.failed > 0;
  return (
    <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-live="polite">
      <CoverageMetric label="Discovered" value={coverage.discovered} detail={`${accounted} accounted for`} />
      <CoverageMetric label="Bodies analyzed" value={coverage.bodiesAnalyzed} detail={`${coverage.bodiesUnavailable} unavailable`} />
      <CoverageMetric label="Recovery folders" value={coverage.mailboxes.filter((mailbox) => mailbox.role === "junk" || mailbox.role === "trash").reduce((sum, mailbox) => sum + mailbox.discovered, 0)} detail="Junk and Trash visible" />
      <CoverageMetric label={hasGaps ? "Needs review" : "Coverage"} value={coverage.unavailable + coverage.failed} detail={hasGaps ? "No gap was hidden" : "Complete for shown scope"} />
    </div>
  );
}

function CoverageMetric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <div className="surface-row px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-[11px] text-muted-foreground">{detail}</div>
    </div>
  );
}

function ThreadRow({ thread, selected, corrected, onSelect }: { thread: EmailDashboardThreadV1; selected: boolean; corrected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      className="surface-row mb-2 w-full px-3 py-3 text-start last:mb-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-pressed={selected}
      onClick={onSelect}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{thread.subject}</span>
        <span className="text-[11px] text-muted-foreground">{confidenceLabel(thread)}</span>
      </div>
      <div className="mt-1 truncate text-xs text-muted-foreground">{thread.participants.join(", ") || "Unknown sender"}</div>
      <div className="mt-2 text-xs leading-5 text-foreground/80">{thread.attentionReason}</div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {thread.mailboxRoles.map((role) => <Badge key={role} variant="outline">{role}</Badge>)}
        {thread.unreadCount ? <Badge variant="secondary">{thread.unreadCount} unread</Badge> : null}
        {corrected ? <Badge variant="secondary">corrected locally</Badge> : null}
      </div>
    </button>
  );
}

function EvidencePanel({ props, thread, allowCorrections, correctionOpen, onOpenCorrection, onCloseCorrection, onCorrected, onUndone }: {
  props: EmailDashboardSurfacePropsV1;
  thread: EmailDashboardThreadV1;
  allowCorrections: boolean;
  correctionOpen: boolean;
  onOpenCorrection: () => void;
  onCloseCorrection: () => void;
  onCorrected: () => void;
  onUndone: (stillCorrected: boolean) => void;
}) {
  const evidence = thread.evidenceIds
    .map((id) => props.evidence.find((item) => item.evidenceId === id))
    .filter((item): item is EmailDashboardSurfacePropsV1["evidence"][number] => Boolean(item));
  return (
    <div className="mt-3 space-y-3">
      <div className="surface-row p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{thread.assessmentStatus.replace(/_/g, " ")}</Badge>
          <Badge variant="outline">{confidenceLabel(thread)}</Badge>
        </div>
        <p className="mt-3 text-sm leading-6">{thread.attentionReason}</p>
      </div>
      {evidence.length ? evidence.map((item) => (
        <div key={item.evidenceId} className="surface-row p-3 text-xs leading-5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium capitalize">{item.claimKind}</span>
            <span className="text-muted-foreground">{item.label}</span>
          </div>
          <p className="mt-2 text-muted-foreground">{item.excerpt ?? "Evidence unavailable."}</p>
        </div>
      )) : (
        <div className="rounded-md border border-warning/30 bg-warning/10 p-3 text-xs leading-5 text-muted-foreground">
          <AlertTriangle className="mb-2 size-4" aria-hidden="true" />
          No evidence is available. This item cannot be safely deprioritized.
        </div>
      )}
      {thread.confidence.reasons.length ? (
        <div className="surface-row p-3 text-xs leading-5 text-muted-foreground">
          <div className="font-medium text-foreground">Uncertainty and safeguards</div>
          <ul className="mt-2 list-disc space-y-1 ps-4">
            {thread.confidence.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        </div>
      ) : null}
      {allowCorrections ? (
        correctionOpen ? (
          <CorrectionComposer props={props} thread={thread} onClose={onCloseCorrection} onCorrected={onCorrected} onUndone={onUndone} />
        ) : (
          <button type="button" className="w-full rounded-md border border-border-subtle px-3 py-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={onOpenCorrection}>
            Correct this assessment
          </button>
        )
      ) : (
        <p className="text-xs leading-5 text-muted-foreground">
          Assessment corrections are unavailable in this read-only comparison inspection.
        </p>
      )}
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <ShieldCheck className="size-3.5" aria-hidden="true" />
        Read-only. Mail remains unchanged.
      </div>
    </div>
  );
}

function CorrectionComposer({ props, thread, onClose, onCorrected, onUndone }: { props: EmailDashboardSurfacePropsV1; thread: EmailDashboardThreadV1; onClose: () => void; onCorrected: () => void; onUndone: (stillCorrected: boolean) => void }) {
  const save = (kind: EmailDashboardCorrectionKind, targetLaneId: InboxLaneId | null) => {
    if (typeof window === "undefined" || !window.localStorage) return;
    const correction = createEmailDashboardCorrection({
      correctionId: crypto.randomUUID(),
      dashboardId: props.dashboardId,
      dashboardRevision: props.revision,
      threadId: thread.threadId,
      kind,
      targetLaneId,
    });
    const existing = loadEmailDashboardCorrections(window.localStorage);
    const next = appendEmailDashboardCorrection(existing, correction);
    persistEmailDashboardCorrections(window.localStorage, next);
    onCorrected();
    onClose();
    toast.success("Correction saved for this thread only.", {
      action: {
        label: "Undo",
        onClick: () => {
          const latest = loadEmailDashboardCorrections(window.localStorage);
          const remaining = removeEmailDashboardCorrection(latest, correction.correctionId);
          persistEmailDashboardCorrections(window.localStorage, remaining);
          onUndone(remaining.some((item) => item.threadId === thread.threadId));
          toast.info("Correction removed.");
        },
      },
    });
  };
  return (
    <div className="surface-row p-3" aria-label="Correct this assessment">
      <div className="text-xs font-medium">What was wrong?</div>
      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">A correction applies only to this thread. The app will never create a general rule from one click.</p>
      <div className="mt-3 grid gap-2">
        <CorrectionButton label="More important" onClick={() => save("importance_up", "attention_now")} />
        <CorrectionButton label="Less important" onClick={() => save("importance_down", "low_priority")} />
        <CorrectionButton label="Not relevant" onClick={() => save("not_relevant", "low_priority")} />
        <CorrectionButton label="Do not learn from this" onClick={() => save("do_not_generalize", thread.laneId)} />
        <button type="button" className="mt-1 text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function CorrectionButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="rounded-md border border-border-subtle px-3 py-2 text-start text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={onClick}>{label}</button>;
}

function confidenceLabel(thread: EmailDashboardThreadV1) {
  return thread.confidence.band === "unrated"
    ? "not calibrated"
    : `${thread.confidence.band} confidence`;
}

function InvalidDashboard({ errors }: { errors: string[] }) {
  return (
    <section className="surface-panel p-5" role="alert">
      <div className="flex items-center gap-2 text-sm font-semibold"><RotateCcw className="size-4 text-warning" />Inbox dashboard unavailable</div>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">The typed dashboard failed validation, so no incomplete or misleading result was rendered.</p>
      <ul className="mt-3 list-disc space-y-1 ps-5 text-xs text-muted-foreground">{errors.map((error) => <li key={error}>{error}</li>)}</ul>
    </section>
  );
}
