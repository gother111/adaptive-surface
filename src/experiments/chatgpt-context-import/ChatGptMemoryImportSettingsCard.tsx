import * as Dialog from "@radix-ui/react-dialog";
import {
  Check,
  FileArchive,
  FileJson,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isTauriRuntime } from "@/lib/tauri";
import { ContextPassportPreview } from "./ContextPassportPreview";
import {
  MAX_BROWSER_JSON_BYTES,
  addMemorySummaryReferences,
  createContextPassport,
  inspectChatGptConversationsJson,
  prepareCandidatesForReview,
  type EditableContextCandidate,
} from "./parser";
import {
  chooseAndInspectNativeChatGptContextExport,
} from "./native-inspection";
import {
  acknowledgeChatGptContextPassportOpen,
  activateChatGptContextPassport,
  clearChatGptContextSession,
  useActiveChatGptContextPassport,
  useChatGptContextSessionStatus,
} from "./session-store";
import { MAX_CONTEXT_PASSPORT_CARDS, type ChatGptImportInspection } from "./types";

type ImportStage = "source" | "review" | "active";

export function summarizeReviewSelection(candidates: EditableContextCandidate[]) {
  return {
    checkedSlotCount: candidates.filter((candidate) => candidate.selected).length,
    acceptedCount: candidates.filter(
      (candidate) => candidate.selected && candidate.statement.trim(),
    ).length,
  };
}

export function ChatGptMemoryImportSettingsCard() {
  const passport = useActiveChatGptContextPassport();
  const sessionStatus = useChatGptContextSessionStatus();
  const desktopRuntime = isTauriRuntime();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestRevisionRef = useRef(0);
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<ImportStage>(passport ? "active" : "source");
  const [nativeInspection, setNativeInspection] = useState<ChatGptImportInspection | null>(null);
  const [browserFile, setBrowserFile] = useState<File | null>(null);
  const [memorySummary, setMemorySummary] = useState("");
  const [inspection, setInspection] = useState<ChatGptImportInspection | null>(null);
  const [reviewCandidates, setReviewCandidates] = useState<EditableContextCandidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionStatus.openRequested) return;
    setStage(passport ? "active" : "source");
    setOpen(true);
    acknowledgeChatGptContextPassportOpen();
  }, [passport, sessionStatus.openRequestRevision, sessionStatus.openRequested]);

  const { checkedSlotCount, acceptedCount } = useMemo(
    () => summarizeReviewSelection(reviewCandidates),
    [reviewCandidates],
  );
  const userCandidateCount = useMemo(
    () => reviewCandidates.filter((candidate) => candidate.provenance.authorRole === "user").length,
    [reviewCandidates],
  );

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      if (passport) setStage("active");
      return;
    }
    if (stage !== "active") resetDraft();
  }

  function resetDraft() {
    requestRevisionRef.current += 1;
    setStage("source");
    setNativeInspection(null);
    setBrowserFile(null);
    setMemorySummary("");
    setInspection(null);
    setReviewCandidates([]);
    setBusy(false);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function chooseNativeExport() {
    const requestRevision = ++requestRevisionRef.current;
    setBusy(true);
    setError(null);
    try {
      const result = await chooseAndInspectNativeChatGptContextExport();
      if (requestRevision !== requestRevisionRef.current) return;
      if (result) {
        setNativeInspection(result);
        setBrowserFile(null);
      }
    } catch (caught) {
      if (requestRevision !== requestRevisionRef.current) return;
      setError(errorMessage(caught, "The ChatGPT export picker could not be opened."));
    } finally {
      if (requestRevision === requestRevisionRef.current) setBusy(false);
    }
  }

  function chooseBrowserExport(event: ChangeEvent<HTMLInputElement>) {
    requestRevisionRef.current += 1;
    const file = event.target.files?.[0] ?? null;
    setError(null);
    setBrowserFile(file);
    setNativeInspection(null);
  }

  async function reviewImport() {
    if (!nativeInspection && !browserFile && !memorySummary.trim()) {
      setError("Choose a ChatGPT export or paste a Memory Summary first.");
      return;
    }
    if (browserFile && browserFile.size > MAX_BROWSER_JSON_BYTES) {
      setError("This JSON file is too large for browser fallback. Open the Adaptive Surface desktop app and choose the export there.");
      return;
    }

    const requestRevision = ++requestRevisionRef.current;
    setBusy(true);
    setError(null);
    try {
      let result: ChatGptImportInspection | null = null;
      if (nativeInspection) {
        result = nativeInspection;
      } else if (browserFile) {
        const source = await browserFile.text();
        if (requestRevision !== requestRevisionRef.current) return;
        result = inspectChatGptConversationsJson(source);
      }
      result = addMemorySummaryReferences(result, memorySummary);
      if (requestRevision !== requestRevisionRef.current) return;
      setInspection(result);
      setReviewCandidates(prepareCandidatesForReview(result));
      setNativeInspection(null);
      setBrowserFile(null);
      setMemorySummary("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setStage("review");
    } catch (caught) {
      if (requestRevision !== requestRevisionRef.current) return;
      setError(errorMessage(caught, "The ChatGPT export could not be inspected."));
    } finally {
      if (requestRevision === requestRevisionRef.current) setBusy(false);
    }
  }

  function updateCandidate(id: string, update: Partial<Pick<EditableContextCandidate, "selected" | "statement">>) {
    setReviewCandidates((current) => {
      const target = current.find((candidate) => candidate.id === id);
      const atLimit = current.filter((candidate) => candidate.selected).length >= MAX_CONTEXT_PASSPORT_CARDS;
      if (update.selected && !target?.selected && atLimit) return current;
      return current.map((candidate) => candidate.id === id ? { ...candidate, ...update } : candidate);
    });
  }

  function selectUserAuthoredCandidates() {
    setReviewCandidates((current) => {
      let selected = 0;
      return current.map((candidate) => {
        const shouldSelect = candidate.provenance.authorRole === "user" && selected < MAX_CONTEXT_PASSPORT_CARDS;
        if (shouldSelect) selected += 1;
        return { ...candidate, selected: shouldSelect };
      });
    });
  }

  function activatePassport() {
    if (!inspection || acceptedCount === 0) return;
    const nextPassport = createContextPassport(reviewCandidates, inspection.summary);
    activateChatGptContextPassport(nextPassport);
    setStage("active");
  }

  function forgetSessionContext() {
    clearChatGptContextSession();
    resetDraft();
  }

  return (
    <section className="surface-panel p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Sparkles className="mt-0.5 size-5 text-primary" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold">ChatGPT context</h4>
              <Badge variant="outline">Session only</Badge>
            </div>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Preview how a small set of reviewed ChatGPT memories could personalize assistance.
            </p>
          </div>
        </div>
        {sessionStatus.active ? (
          <Badge variant="secondary">{sessionStatus.cardCount} active in preview</Badge>
        ) : null}
      </div>

      <div className="mt-4 surface-subpanel p-4">
        <div className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>
            Review comes first. Raw export content stays local, accepted cards live only in memory,
            and closing Adaptive Surface clears them.
          </p>
        </div>
        <Dialog.Root open={open} onOpenChange={handleOpenChange}>
          <Dialog.Trigger asChild>
            <Button type="button" size="sm" className="mt-4">
              Import memories
            </Button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim backdrop-blur-sm" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-[71] max-h-[min(88vh,860px)] w-[min(920px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto surface-panel-elevated p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <Dialog.Title className="text-lg font-semibold">Import memories</Dialog.Title>
                  <Dialog.Description className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
                    Create a small Context Passport from reviewable ChatGPT statements. Nothing is
                    activated until you choose the individual cards.
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <Button type="button" variant="ghost" size="icon" aria-label="Close memory import">
                    <X />
                  </Button>
                </Dialog.Close>
              </div>

              {stage === "source" ? (
                <SourceStep
                  desktopRuntime={desktopRuntime}
                  nativeInspectionReady={Boolean(nativeInspection)}
                  browserFile={browserFile}
                  memorySummary={memorySummary}
                  busy={busy}
                  error={error}
                  fileInputRef={fileInputRef}
                  onChooseNative={() => void chooseNativeExport()}
                  onChooseBrowser={chooseBrowserExport}
                  onMemorySummaryChange={setMemorySummary}
                  onReview={() => void reviewImport()}
                />
              ) : null}

              {stage === "review" && inspection ? (
                <ReviewStep
                  inspection={inspection}
                  candidates={reviewCandidates}
                  checkedSlotCount={checkedSlotCount}
                  acceptedCount={acceptedCount}
                  userCandidateCount={userCandidateCount}
                  onUpdate={updateCandidate}
                  selectionAtLimit={checkedSlotCount >= MAX_CONTEXT_PASSPORT_CARDS}
                  onSelectUserAuthored={selectUserAuthoredCandidates}
                  onClearSelection={() => setReviewCandidates((current) => current.map((candidate) => ({ ...candidate, selected: false })))}
                  onBack={resetDraft}
                  onActivate={activatePassport}
                />
              ) : null}

              {stage === "active" && passport ? (
                <ActiveStep
                  passport={passport}
                  onImportAnother={resetDraft}
                  onForget={forgetSessionContext}
                />
              ) : null}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </section>
  );
}

function SourceStep({
  desktopRuntime,
  nativeInspectionReady,
  browserFile,
  memorySummary,
  busy,
  error,
  fileInputRef,
  onChooseNative,
  onChooseBrowser,
  onMemorySummaryChange,
  onReview,
}: {
  desktopRuntime: boolean;
  nativeInspectionReady: boolean;
  browserFile: File | null;
  memorySummary: string;
  busy: boolean;
  error: string | null;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onChooseNative: () => void;
  onChooseBrowser: (event: ChangeEvent<HTMLInputElement>) => void;
  onMemorySummaryChange: (value: string) => void;
  onReview: () => void;
}) {
  const hasSource = Boolean(nativeInspectionReady || browserFile || memorySummary.trim());
  return (
    <div className="mt-6 space-y-5">
      <section className="surface-subpanel p-4" aria-labelledby="chatgpt-export-source-title">
        <div className="flex items-start gap-3">
          {desktopRuntime ? <FileArchive className="mt-0.5 size-5 text-primary" /> : <FileJson className="mt-0.5 size-5 text-primary" />}
          <div className="min-w-0 flex-1">
            <h3 id="chatgpt-export-source-title" className="text-sm font-semibold">ChatGPT export</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {desktopRuntime
                ? "Choose the ZIP downloaded from ChatGPT, or its extracted conversations.json. Inspection is local and bounded."
                : "Browser preview supports conversations.json up to 32 MB. The Adaptive Surface desktop app also supports the export ZIP."}
            </p>
            {desktopRuntime ? (
              <Button type="button" size="sm" variant="outline" className="mt-3" onClick={onChooseNative} disabled={busy}>
                <FileArchive />
                Choose ChatGPT export
              </Button>
            ) : (
              <div className="mt-3">
                <label htmlFor="chatgpt-conversations-json" className="text-xs font-medium">Choose conversations.json</label>
                <input
                  ref={fileInputRef}
                  id="chatgpt-conversations-json"
                  type="file"
                  accept=".json,application/json"
                  className="mt-2 block w-full rounded-[var(--m3-shape-sm)] border border-input bg-surface-1 px-3 py-2 text-sm file:mr-3 file:rounded-full file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-xs file:font-medium focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  onChange={onChooseBrowser}
                  disabled={busy}
                />
              </div>
            )}
            {nativeInspectionReady || browserFile ? (
              <p className="mt-3 text-xs text-muted-foreground" role="status">
                Ready to review: {nativeInspectionReady ? "selected ChatGPT export" : browserFile?.name}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      <section className="surface-subpanel p-4" aria-labelledby="chatgpt-memory-summary-title">
        <label id="chatgpt-memory-summary-title" htmlFor="chatgpt-memory-summary" className="text-sm font-semibold">
          Optional ChatGPT Memory Summary
        </label>
        <p id="chatgpt-memory-summary-help" className="mt-1 text-sm leading-6 text-muted-foreground">
          Paste it here if you have one. Because ChatGPT authored the summary, every item starts
          deselected and must be explicitly accepted.
        </p>
        <textarea
          id="chatgpt-memory-summary"
          value={memorySummary}
          onChange={(event) => onMemorySummaryChange(event.target.value)}
          rows={6}
          maxLength={20_000}
          aria-describedby="chatgpt-memory-summary-help"
          className="mt-3 w-full resize-y rounded-[var(--m3-shape-sm)] border border-input bg-surface-1 px-3 py-2 text-sm leading-6 placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          placeholder="Paste your ChatGPT Memory Summary…"
          disabled={busy}
        />
      </section>

      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild>
          <Button type="button" size="sm" variant="ghost" disabled={busy}>Cancel</Button>
        </Dialog.Close>
        <Button type="button" size="sm" onClick={onReview} disabled={!hasSource || busy} aria-busy={busy}>
          {busy ? <RefreshCw className="animate-spin" /> : <ShieldCheck />}
          {busy ? "Inspecting locally…" : "Review context"}
        </Button>
      </div>
    </div>
  );
}

function ReviewStep({
  inspection,
  candidates,
  checkedSlotCount,
  acceptedCount,
  userCandidateCount,
  onUpdate,
  selectionAtLimit,
  onSelectUserAuthored,
  onClearSelection,
  onBack,
  onActivate,
}: {
  inspection: ChatGptImportInspection;
  candidates: EditableContextCandidate[];
  checkedSlotCount: number;
  acceptedCount: number;
  userCandidateCount: number;
  onUpdate: (id: string, update: Partial<Pick<EditableContextCandidate, "selected" | "statement">>) => void;
  selectionAtLimit: boolean;
  onSelectUserAuthored: () => void;
  onClearSelection: () => void;
  onBack: () => void;
  onActivate: () => void;
}) {
  return (
    <div className="mt-6 space-y-5">
      <section className="surface-subpanel p-4" aria-labelledby="chatgpt-import-summary-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id="chatgpt-import-summary-title" className="text-sm font-semibold">Inspection complete</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {inspection.summary.conversationCount.toLocaleString()} conversations inspected · {inspection.summary.messagesScanned.toLocaleString()} messages sampled · {candidates.length.toLocaleString()} review cards
            </p>
          </div>
          <Badge variant="secondary">{checkedSlotCount} selected</Badge>
        </div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Statements you wrote are selected by default. Assistant responses and pasted Memory Summary
          items are untrusted references and remain off unless you choose them. A Context Passport holds
          at most {MAX_CONTEXT_PASSPORT_CARDS} cards.
        </p>
        {inspection.warnings.length ? (
          <ul className="mt-3 space-y-1 text-xs leading-5 text-muted-foreground" aria-label="Import warnings">
            {inspection.warnings.map((warning, index) => <li key={`${index}:${warning}`}>• {warning}</li>)}
          </ul>
        ) : null}
      </section>

      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onSelectUserAuthored} disabled={userCandidateCount === 0}>
          Select only what I wrote
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClearSelection}>Clear selection</Button>
      </div>

      <div className="max-h-[390px] space-y-3 overflow-y-auto pr-1" aria-label="Review memory candidates">
        {candidates.length ? candidates.map((candidate) => (
          <CandidateReviewCard
            key={candidate.id}
            candidate={candidate}
            selectionAtLimit={selectionAtLimit}
            onUpdate={onUpdate}
          />
        )) : (
          <p className="surface-subpanel p-4 text-sm text-muted-foreground">
            No reviewable memories were found. Go back and paste a Memory Summary or choose another export.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p className="text-xs text-muted-foreground" role="status">
          {selectionAtLimit
            ? `All ${MAX_CONTEXT_PASSPORT_CARDS} slots are checked; ${acceptedCount} nonblank ${acceptedCount === 1 ? "card is" : "cards are"} ready. Deselect one to choose another.`
            : `Exactly ${acceptedCount} accepted ${acceptedCount === 1 ? "card" : "cards"} will enter session memory.`}
        </p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onBack}>Back</Button>
          <Button type="button" size="sm" onClick={onActivate} disabled={acceptedCount === 0}>
            <Check />
            Activate Context Passport
          </Button>
        </div>
      </div>
    </div>
  );
}

function CandidateReviewCard({
  candidate,
  selectionAtLimit,
  onUpdate,
}: {
  candidate: EditableContextCandidate;
  selectionAtLimit: boolean;
  onUpdate: (id: string, update: Partial<Pick<EditableContextCandidate, "selected" | "statement">>) => void;
}) {
  const userAuthored = candidate.provenance.authorRole === "user";
  const sourceId = `chatgpt-candidate-source-${candidate.id}`;
  return (
    <article className={`rounded-[var(--m3-shape-md)] border p-4 ${candidate.selected ? "border-primary/50 bg-primary/5" : "border-border bg-surface-1"}`}>
      <div className="flex items-start gap-3">
        <input
          id={`chatgpt-candidate-${candidate.id}`}
          type="checkbox"
          checked={candidate.selected}
          disabled={!candidate.selected && selectionAtLimit}
          onChange={(event) => onUpdate(candidate.id, { selected: event.target.checked })}
          aria-describedby={sourceId}
          className="mt-1 size-4 shrink-0 accent-[var(--primary)] focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        <div className="min-w-0 flex-1">
          <label htmlFor={`chatgpt-candidate-${candidate.id}`} className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium">
            {userAuthored ? "You wrote" : "ChatGPT-authored reference"}
            <Badge variant={userAuthored ? "secondary" : "outline"}>{categoryLabel(candidate.category)}</Badge>
            {!userAuthored ? <Badge variant="outline">Deselected by default</Badge> : null}
          </label>
          <p id={sourceId} className="mt-1 text-xs text-muted-foreground">
            {candidate.provenance.conversationTitle ?? candidate.provenance.sourceLabel}
            {candidate.provenance.occurredAt ? ` · ${new Date(candidate.provenance.occurredAt).toLocaleDateString()}` : ""}
          </p>
          <textarea
            value={candidate.statement}
            onChange={(event) => onUpdate(candidate.id, { statement: event.target.value.slice(0, 360) })}
            rows={2}
            maxLength={360}
            aria-label={`Edit ${userAuthored ? "your memory" : "ChatGPT reference"}`}
            className="mt-3 w-full resize-y rounded-[var(--m3-shape-sm)] border border-input bg-surface-2 px-3 py-2 text-sm leading-6 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
        </div>
      </div>
    </article>
  );
}

function ActiveStep({
  passport,
  onImportAnother,
  onForget,
}: {
  passport: NonNullable<ReturnType<typeof useActiveChatGptContextPassport>>;
  onImportAnother: () => void;
  onForget: () => void;
}) {
  return (
    <div className="mt-6 space-y-5">
      <section className="rounded-[var(--m3-shape-md)] border border-primary/40 bg-primary/5 p-4" role="status">
        <div className="flex items-start gap-3">
          <Check className="mt-0.5 size-5 text-primary" />
          <div>
            <h3 className="text-sm font-semibold">Context Passport active</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Your reviewed Context Passport is active for this preview with {passport.cards.length} accepted {passport.cards.length === 1 ? "memory" : "memories"}.
            </p>
          </div>
        </div>
      </section>

      <ContextPassportPreview passport={passport} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs leading-5 text-muted-foreground">
          Closing the app clears this Context Passport. No raw export or card is saved to disk.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onImportAnother}>Import another</Button>
          <Button type="button" size="sm" variant="ghost" onClick={onForget}>Forget session context</Button>
        </div>
      </div>
    </div>
  );
}

function categoryLabel(category: EditableContextCandidate["category"]): string {
  if (category === "working-style") return "Working style";
  return `${category.charAt(0).toUpperCase()}${category.slice(1)}`;
}

function errorMessage(caught: unknown, fallback: string): string {
  return caught instanceof Error && caught.message ? caught.message : fallback;
}
