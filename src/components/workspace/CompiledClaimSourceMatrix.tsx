import { useId } from "react";
import { useWorkspacePresentationScroll } from "@/components/workspace/workspace-presentation-scroll";
import type {
  ClaimSourceGroundingV1,
  ClaimSourceMatrixV1,
  SourceBindingKind,
} from "@/surface-compiler";

export function CompiledClaimSourceMatrix({
  matrix,
}: {
  matrix: ClaimSourceMatrixV1;
}) {
  const headingId = useId();
  const sourceById = new Map(matrix.sources.map((source) => [source.id, source]));
  const presentationScroll = useWorkspacePresentationScroll(
    "claim-source-matrix:viewport",
    "both",
  );

  return (
    <section
      aria-labelledby={headingId}
      className="surface-panel overflow-hidden"
      data-compiled-claim-source-matrix="true"
    >
      <div className="border-b border-border-subtle px-5 py-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] surface-meta-text">
          Claim-source matrix
        </p>
        <h2 id={headingId} className="mt-1 text-base font-semibold text-foreground">
          {matrix.title}
        </h2>
        <p className="mt-1 text-xs leading-5 surface-muted-text">
          {matrix.claims.length} claims aligned with {matrix.sources.length} grounded sources.
        </p>
      </div>

      <div
        ref={presentationScroll.ref}
        role="region"
        aria-label={`Scrollable claim-source matrix for ${matrix.title}`}
        data-presentation-scroll-id={presentationScroll.scrollKey ?? undefined}
        tabIndex={0}
        onKeyDown={presentationScroll.onKeyDown}
        onScroll={presentationScroll.onScroll}
        className="overflow-auto focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <table className="w-full min-w-[760px] border-separate border-spacing-0 text-sm">
          <caption className="sr-only">
            Claims in rows and grounded evidence sources in columns. Linked cells identify explicit evidence bindings.
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky start-0 top-0 z-30 min-w-64 border-b border-e border-border-subtle bg-surface-1 px-4 py-3 text-start font-semibold"
              >
                Claim
              </th>
              <th
                scope="col"
                className="sticky top-0 z-20 min-w-32 border-b border-e border-border-subtle bg-surface-1 px-3 py-3 text-start font-semibold"
              >
                Grounding
              </th>
              {matrix.sources.map((source) => (
                <th
                  key={source.id}
                  scope="col"
                  data-source-id={source.id}
                  className="sticky top-0 z-20 min-w-40 border-b border-e border-border-subtle bg-surface-1 px-3 py-3 text-start align-bottom font-semibold last:border-e-0"
                  title={source.provenanceSummary}
                >
                  <span className="block break-words">{source.label}</span>
                  <span className="mt-1 block text-[11px] font-normal surface-muted-text">
                    {sourceKindLabel(source.kind)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.claims.map((claim) => {
              const linkedSourceIds = new Set(claim.sourceIds);
              return (
                <tr key={claim.id} data-claim-id={claim.id} data-grounding={claim.grounding}>
                  <th
                    scope="row"
                    className="sticky start-0 z-10 border-b border-e border-border-subtle bg-surface-1 px-4 py-3 text-start align-top font-medium"
                  >
                    <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] surface-meta-text">
                      {claim.groupLabel}
                    </span>
                    <span className="mt-1 block max-w-md whitespace-normal break-words leading-5">
                      {claim.label}
                    </span>
                  </th>
                  <td className="border-b border-e border-border-subtle px-3 py-3 align-top">
                    <span className="surface-subpanel inline-flex min-h-7 items-center px-2 text-xs font-medium">
                      {groundingLabel(claim.grounding)}
                    </span>
                  </td>
                  {matrix.sources.map((source) => {
                    const linked = linkedSourceIds.has(source.id);
                    return (
                      <td
                        key={source.id}
                        className="border-b border-e border-border-subtle px-3 py-3 text-center align-middle last:border-e-0"
                        data-claim-id={claim.id}
                        data-source-id={source.id}
                        data-source-link={linked ? "linked" : "none"}
                      >
                        {linked ? (
                          <span className="inline-flex min-h-7 items-center rounded-md bg-primary/10 px-2 text-xs font-semibold text-primary">
                            <span aria-hidden="true">Linked</span>
                            <span className="sr-only">
                              {sourceById.get(source.id)?.label} is linked evidence for {claim.label}.
                            </span>
                          </span>
                        ) : (
                          <span className="surface-muted-text" aria-label={`No evidence link from ${source.label}`}>
                            <span aria-hidden="true">—</span>
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <details className="border-t border-border-subtle px-5 py-3 text-xs leading-5 surface-muted-text">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">
          Source provenance
        </summary>
        <dl className="mt-2 space-y-2">
          {matrix.sources.map((source) => (
            <div key={source.id} className="surface-row px-3 py-2">
              <dt className="font-medium text-foreground">{source.label}</dt>
              <dd className="mt-1 break-words">{source.provenanceSummary}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}

function groundingLabel(grounding: ClaimSourceGroundingV1) {
  if (grounding === "supported") return "Supported";
  if (grounding === "missing_evidence") return "Evidence gap";
  return "Inference";
}

function sourceKindLabel(kind: SourceBindingKind) {
  return kind === "local_file"
    ? "File"
    : kind.replaceAll("_", " ").replace(/^./, (character) => character.toUpperCase());
}
