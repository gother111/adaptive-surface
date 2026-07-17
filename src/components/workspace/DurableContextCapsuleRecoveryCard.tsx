import { History, RotateCw, ShieldAlert, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type {
  ContextCapsulePersistenceErrorKindV1,
  ContextCapsuleRecoveryStateV1,
  DurableContextCapsuleHeaderV1,
} from "@/context-capsules";

interface DurableContextCapsuleRecoveryCardProps {
  recovery: Readonly<ContextCapsuleRecoveryStateV1>;
  onSelect: (capsuleId: string) => void;
  onDelete: (capsuleId: string) => void;
  onClear: () => void;
  onRetry: () => void;
}

export function DurableContextCapsuleRecoveryCard({
  recovery,
  onSelect,
  onDelete,
  onClear,
  onRetry,
}: DurableContextCapsuleRecoveryCardProps) {
  const [clearConfirmationOpen, setClearConfirmationOpen] = useState(false);
  const headers = recovery.headers;
  const newestHeader = headers[0] ?? null;
  const busy = ["listing", "loading", "reconstructing", "deleting", "clearing"]
    .includes(recovery.phase);
  const blockedCapsuleId = recovery.error && !recovery.error.retryable
    ? recovery.selectedCapsuleId
    : null;

  if (!recovery.enabled || (headers.length === 0 && recovery.error === null)) {
    return null;
  }

  return (
    <article
      aria-labelledby="durable-context-capsule-title"
      aria-busy={busy}
      className="surface-panel mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center p-6 sm:p-8"
    >
      <div className="flex size-10 items-center justify-center rounded-md bg-primary/10 text-primary">
        {recovery.error ? (
          <ShieldAlert className="size-5" aria-hidden="true" />
        ) : (
          <History className="size-5" aria-hidden="true" />
        )}
      </div>
      <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.08em] surface-meta-text">
        Encrypted saved context
      </p>
      <h1 id="durable-context-capsule-title" className="mt-1 text-xl font-semibold tracking-tight">
        {recovery.error ? "Saved context needs attention" : "Saved context is available"}
      </h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 surface-muted-text">
        Only a private availability header was checked. The saved goal and sources remain closed
        until you choose one context to review.
      </p>

      {recovery.error ? (
        <DurableRecoveryError
          kind={recovery.error.kind}
          retryable={recovery.error.retryable}
          selectedCapsuleId={recovery.selectedCapsuleId}
          onDelete={onDelete}
          onRetry={onRetry}
        />
      ) : null}

      {newestHeader ? (
        <div className="surface-subpanel mt-5 px-4 py-4">
          <p className="text-sm font-medium text-foreground">Most recent saved context</p>
          <p className="mt-1 text-xs leading-5 surface-muted-text">
            Saved {formatSavedContextTime(newestHeader)}. Current source access will be checked
            before the semantic shell opens. Refresh sources before relying on live details.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={busy || blockedCapsuleId === newestHeader.capsuleId}
              data-select-saved-context="true"
              onClick={() => onSelect(newestHeader.capsuleId)}
            >
              {blockedCapsuleId === newestHeader.capsuleId
                ? "Cannot reopen safely"
                : recovery.phase === "loading" || recovery.phase === "reconstructing"
                ? "Opening saved context…"
                : "Review saved context"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              aria-label="Delete most recent saved context"
              onClick={() => onDelete(newestHeader.capsuleId)}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              Delete
            </Button>
          </div>
        </div>
      ) : null}

      {headers.length > 1 ? (
        <details className="surface-subpanel mt-4 p-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-foreground">
            {headers.length - 1} older saved {headers.length === 2 ? "context" : "contexts"}
          </summary>
          <ol className="mt-2 space-y-2" aria-label="Older saved contexts, newest first">
            {headers.slice(1).map((header) => (
              <DurableHeaderRow
                key={header.capsuleId}
                header={header}
                busy={busy}
                selectionBlocked={blockedCapsuleId === header.capsuleId}
                onSelect={onSelect}
                onDelete={onDelete}
              />
            ))}
          </ol>
        </details>
      ) : null}

      {headers.length > 0 ? (
        <div className="mt-4 min-h-11">
          {clearConfirmationOpen ? (
            <div
              role="group"
              aria-labelledby="clear-saved-context-consequence"
              className="surface-subpanel max-w-xl px-4 py-3"
            >
              <p id="clear-saved-context-consequence" className="text-sm font-medium text-foreground">
                Remove {headers.length} saved {headers.length === 1
                  ? "context"
                  : "contexts"} from Seemless and delete the current local app key?
              </p>
              <p className="mt-1 text-xs leading-5 surface-muted-text">
                This cannot be undone in this installation. Your active workspace is not deleted.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setClearConfirmationOpen(false);
                    onClear();
                  }}
                >
                  Confirm clear
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setClearConfirmationOpen(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setClearConfirmationOpen(true)}
            >
              Clear all saved context
            </Button>
          )}
        </div>
      ) : null}
    </article>
  );
}

function DurableHeaderRow({
  header,
  busy,
  selectionBlocked,
  onSelect,
  onDelete,
}: {
  header: Readonly<DurableContextCapsuleHeaderV1>;
  busy: boolean;
  selectionBlocked: boolean;
  onSelect: (capsuleId: string) => void;
  onDelete: (capsuleId: string) => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle p-3">
      <p className="text-xs leading-5 surface-muted-text">
        Saved {formatSavedContextTime(header)}
      </p>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || selectionBlocked}
          onClick={() => onSelect(header.capsuleId)}
        >
          {selectionBlocked ? "Cannot reopen" : "Review"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          aria-label={`Delete saved context from ${formatSavedContextTime(header)}`}
          onClick={() => onDelete(header.capsuleId)}
        >
          Delete
        </Button>
      </div>
    </li>
  );
}

function DurableRecoveryError({
  kind,
  retryable,
  selectedCapsuleId,
  onDelete,
  onRetry,
}: {
  kind: ContextCapsulePersistenceErrorKindV1;
  retryable: boolean;
  selectedCapsuleId: string | null;
  onDelete: (capsuleId: string) => void;
  onRetry: () => void;
}) {
  return (
    <div role="status" className="surface-subpanel mt-5 px-4 py-4">
      <p className="text-sm font-medium text-foreground">
        {durableRecoveryErrorCopy(kind)}
      </p>
      <p className="mt-1 text-xs leading-5 surface-muted-text">
        Nothing from the saved context was restored.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {retryable ? (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RotateCw className="size-4" aria-hidden="true" />
            Try again
          </Button>
        ) : null}
        {selectedCapsuleId ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onDelete(selectedCapsuleId)}
          >
            Delete this saved context
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function durableRecoveryErrorCopy(
  kind: ContextCapsulePersistenceErrorKindV1,
): string {
  switch (kind) {
    case "source_access_changed":
      return "Source access changed, so this saved context cannot be reopened safely.";
    case "expired":
      return "This saved context has expired and can no longer be reopened.";
    case "key_unavailable":
      return "The encryption key for saved context is unavailable.";
    case "corrupt":
      return "This saved context could not be verified.";
    case "unsupported_version":
      return "This saved context was created by an unsupported version.";
    case "unavailable":
      return "Saved context is temporarily unavailable.";
  }
}

function formatSavedContextTime(header: Readonly<DurableContextCapsuleHeaderV1>): string {
  const date = new Date(header.capturedAtMs);
  return Number.isNaN(date.getTime()) ? "at an unknown time" : date.toLocaleString();
}
