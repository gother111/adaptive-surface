import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  buildResumeBrief,
  type ContextCapsuleV1,
  type ContextResumeBriefV1,
} from "@/context-capsules";

interface ContextCapsuleResumeCardProps {
  capsules: readonly ContextCapsuleV1[];
  onResume: (capsuleId: string) => void;
  onDiscard?: (capsuleId: string) => void;
  onDiscardAll?: () => void;
  durableSavePhase?: "disabled" | "idle" | "saving" | "saved" | "error";
}

export function ContextCapsuleResumeCard({
  capsules,
  onResume,
  onDiscard,
  onDiscardAll,
  durableSavePhase = "disabled",
}: ContextCapsuleResumeCardProps) {
  const orderedCapsules = sortContextCapsulesNewestFirst(capsules);
  const newestCapsule = orderedCapsules[0];
  const olderCapsules = orderedCapsules.slice(1);

  if (!newestCapsule) {
    return null;
  }

  const newestBrief = buildResumeBrief(newestCapsule);

  return (
    <article
      aria-labelledby="context-capsule-resume-title"
      className="surface-panel mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center p-6 sm:p-8"
    >
      <div className="flex size-10 items-center justify-center rounded-md bg-primary/10 text-primary">
        <History className="size-5" aria-hidden="true" />
      </div>
      <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.08em] surface-meta-text">
        Context Capsule
      </p>
      <h1 id="context-capsule-resume-title" className="mt-1 text-xl font-semibold tracking-tight">
        Resume without reconstructing your place
      </h1>
      <p className="mt-5 text-xs font-semibold uppercase tracking-[0.08em] surface-meta-text">
        Most recent
      </p>
      <ContextCapsuleBrief brief={newestBrief} className="mt-2" />
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          data-context-capsule-id={newestCapsule.id}
          data-resume-priority="primary"
          onClick={() => onResume(newestCapsule.id)}
        >
          Resume most recent context
        </Button>
        {onDiscard ? (
          <Button
            type="button"
            variant="ghost"
            data-discard-context-capsule-id={newestCapsule.id}
            onClick={() => onDiscard(newestCapsule.id)}
          >
            Discard this preserved context
          </Button>
        ) : null}
        <p className="text-xs leading-5 surface-muted-text">
          {contextCapsulePersistenceCopy(durableSavePhase)}
        </p>
      </div>
      {olderCapsules.length > 0 ? (
        <details className="surface-subpanel mt-5 p-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-foreground">
            {olderCapsules.length} older preserved {olderCapsules.length === 1 ? "context" : "contexts"}
          </summary>
          <ol className="mt-2 space-y-3" aria-label="Older Context Capsules, newest first">
            {olderCapsules.map((capsule, index) => {
              const brief = buildResumeBrief(capsule);
              const headingId = `context-capsule-older-${index + 1}-heading`;

              return (
                <li
                  key={capsule.id}
                  aria-labelledby={headingId}
                  className="rounded-md border border-border-subtle p-3"
                >
                  <h2 id={headingId} className="text-sm font-medium">
                    {capsule.workspace.currentGoal ?? "Preserved workspace"}
                  </h2>
                  <ContextCapsuleBrief brief={brief} className="mt-2" compact />
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-context-capsule-id={capsule.id}
                      data-resume-priority="secondary"
                      onClick={() => onResume(capsule.id)}
                    >
                      Resume this context
                    </Button>
                    {onDiscard ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        data-discard-context-capsule-id={capsule.id}
                        onClick={() => onDiscard(capsule.id)}
                      >
                        Discard
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </details>
      ) : null}
      {onDiscardAll && orderedCapsules.length > 1 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-4 self-start"
          data-discard-all-context-capsules="true"
          onClick={onDiscardAll}
        >
          Discard all preserved contexts
        </Button>
      ) : null}
    </article>
  );
}

export function contextCapsulePersistenceCopy(
  phase: NonNullable<ContextCapsuleResumeCardProps["durableSavePhase"]>,
): string {
  switch (phase) {
    case "saving":
      return "Saving an encrypted recovery copy…";
    case "saved":
      return "Encrypted for recovery after you close the app.";
    case "error":
      return "Available in this app session; cross-launch save is temporarily unavailable.";
    case "idle":
      return "Ready to save an encrypted recovery copy.";
    case "disabled":
      return "Preserved for this app session only.";
  }
}

export function sortContextCapsulesNewestFirst(
  capsules: readonly ContextCapsuleV1[],
): ContextCapsuleV1[] {
  return [...capsules].sort((left, right) => (
    right.capturedAt - left.capturedAt || left.id.localeCompare(right.id)
  ));
}

function ContextCapsuleBrief({
  brief,
  className,
  compact = false,
}: {
  brief: ContextResumeBriefV1;
  className?: string;
  compact?: boolean;
}) {
  return (
    <dl className={`${className ?? ""} grid ${compact ? "gap-2" : "gap-3"} text-sm leading-6`.trim()}>
      <ContextCapsuleBriefLine label="Previous state" value={brief.youWere} compact={compact} />
      <ContextCapsuleBriefLine label="Changes since capture" value={brief.sinceThen} compact={compact} />
      <ContextCapsuleBriefLine label="Recommended next step" value={brief.next} compact={compact} />
    </dl>
  );
}

function ContextCapsuleBriefLine({
  label,
  value,
  compact,
}: {
  label: string;
  value: string;
  compact: boolean;
}) {
  return (
    <div className={compact ? "text-xs leading-5 surface-muted-text" : "surface-subpanel px-4 py-3"}>
      <dt className="sr-only">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
