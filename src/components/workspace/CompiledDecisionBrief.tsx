import {
  readDecisionBriefSurfaceProps,
  type CompiledSurfacePlanV1,
  type DecisionBriefSurfaceV1,
} from "@/surface-compiler";
import type { SurfaceInstance } from "@/workspace/types";

export interface CompiledDecisionBriefModel extends DecisionBriefSurfaceV1 {
  planRevision: number;
}

export function selectCompiledDecisionBrief(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): CompiledDecisionBriefModel | null {
  if (
    surface.status !== "active"
    || surface.kind !== "document"
    || surface.role !== "primary"
    || surface.zone !== "main"
    || plan.focalObjectId !== surface.id
    || plan.cognitiveGrammar !== "orient"
    || plan.representation.kind !== "decision_brief"
    || plan.approval.required
    || surface.props.status !== "available"
    || surface.props.adapter !== "deterministic-brief-builder"
    || surface.props.didOpenExternalApp !== false
  ) {
    return null;
  }
  const brief = readDecisionBriefSurfaceProps(surface.props);
  if (brief === null || brief.surfaceId !== surface.id) return null;
  return { ...brief, planRevision: plan.revision };
}

export function CompiledDecisionBrief({ model }: { model: CompiledDecisionBriefModel }) {
  const claimsById = new Map(model.claims.map((claim) => [claim.id, claim]));
  const sourcesById = new Map(model.sources.map((source) => [source.id, source]));
  const conclusion = model.conclusionClaimId === null
    ? null
    : claimsById.get(model.conclusionClaimId) ?? null;
  const supportSections = model.sections.filter((section) => section.id !== "next_action");

  return (
    <section
      className="surface-panel flex h-full min-h-0 flex-col overflow-y-auto p-5 sm:p-6"
      data-compiled-decision-brief="true"
      data-compiler-representation="decision_brief"
      data-workspace-representation-renderer="compiled_decision_brief"
      data-brief-request-id={model.requestId}
      data-plan-revision={model.planRevision}
      aria-labelledby={`${model.surfaceId}-decision-brief-title`}
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Decision Brief
          </p>
          <h2
            id={`${model.surfaceId}-decision-brief-title`}
            className="mt-1 text-lg font-semibold text-foreground"
          >
            {model.topic.label}
          </h2>
        </div>
        <div className="text-right text-[11px] leading-5 text-muted-foreground">
          <div>{model.synthetic ? "Fictional demonstration data" : "Grounded workspace evidence"}</div>
          <time dateTime={new Date(model.generatedAtMs).toISOString()}>
            {new Date(model.generatedAtMs).toLocaleString()}
          </time>
        </div>
      </header>

      <section
        className="mt-5 rounded-[var(--m3-shape-lg)] border border-primary/25 bg-primary/10 p-5"
        data-decision-brief-conclusion="true"
        data-semantic-id={conclusion?.id ?? "decision-brief:no-conclusion"}
        aria-labelledby={`${model.surfaceId}-decision-brief-conclusion`}
      >
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
          Conclusion
        </p>
        <h3 id={`${model.surfaceId}-decision-brief-conclusion`} className="mt-2 text-base font-semibold">
          {conclusion?.label ?? "No grounded next action is available yet."}
        </h3>
        {conclusion ? (
          <ClaimProvenance
            claim={conclusion}
            sourcesById={sourcesById}
            className="mt-3"
          />
        ) : (
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Review the evidence before choosing a next step.
          </p>
        )}
      </section>

      <div className="mt-5 grid gap-4 lg:grid-cols-2" data-decision-brief-support="true">
        {supportSections.map((section) => {
          const claims = section.claimIds.flatMap((claimId) => {
            const claim = claimsById.get(claimId);
            return claim ? [claim] : [];
          });
          return (
            <section
              key={section.id}
              className="surface-subpanel min-w-0 p-4"
              data-brief-section-id={section.id}
              aria-labelledby={`${model.surfaceId}-brief-section-${section.id}`}
            >
              <h3
                id={`${model.surfaceId}-brief-section-${section.id}`}
                className="text-sm font-semibold"
              >
                {section.label}
              </h3>
              {claims.length === 0 ? (
                <p className="mt-3 text-xs leading-5 text-muted-foreground">No items in this section.</p>
              ) : (
                <div className="mt-3 grid gap-3">
                  {claims.map((claim) => (
                    <article
                      key={claim.id}
                      className="rounded-[var(--m3-shape-md)] border border-border-subtle bg-surface-1 p-3"
                      data-claim-id={claim.id}
                      data-semantic-id={claim.id}
                      data-grounding={claim.grounding}
                    >
                      <p className="text-sm leading-6 text-foreground">{claim.label}</p>
                      <ClaimProvenance claim={claim} sourcesById={sourcesById} className="mt-2" />
                    </article>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}

function ClaimProvenance({
  claim,
  sourcesById,
  className,
}: {
  claim: DecisionBriefSurfaceV1["claims"][number];
  sourcesById: ReadonlyMap<string, DecisionBriefSurfaceV1["sources"][number]>;
  className?: string;
}) {
  const sources = claim.sourceIds.flatMap((sourceId) => {
    const source = sourcesById.get(sourceId);
    return source ? [source] : [];
  });
  return (
    <div className={className} data-claim-provenance="true">
      <p className="text-[11px] font-medium text-muted-foreground">
        Grounding: {claim.grounding.replaceAll("_", " ")}
      </p>
      {sources.length > 0 ? (
        <ul className="mt-1 flex flex-wrap gap-1.5" aria-label={`Sources for ${claim.label}`}>
          {sources.map((source) => (
            <li
              key={source.id}
              className="rounded-full border border-border-subtle bg-surface-2 px-2 py-1 text-[11px] leading-4 text-muted-foreground"
              data-source-id={source.id}
              data-source-kind={source.kind}
            >
              <span className="font-medium text-foreground">{source.label}</span>
              <span aria-hidden="true"> · </span>
              <span>{source.provenanceSummary}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[11px] leading-4 text-muted-foreground">No source is claimed.</p>
      )}
    </div>
  );
}
