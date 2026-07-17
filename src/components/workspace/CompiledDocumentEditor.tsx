import { Mail } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import { readEditableWorkspaceEmailDraftSurface } from "@/workspace/email-draft-state";
import type { SurfaceInstance } from "@/workspace/types";

export interface CompiledDocumentEditorModel {
  surfaceId: string;
  planRevision: number;
  contentRevision: number;
  to: string;
  subject: string;
  body: string;
  tone: "warm" | "direct" | "formal";
  editedFields: Array<"to" | "subject" | "body">;
  statusLabel: string | null;
  statusDetail: string | null;
  safetyChecklist: string[];
}

export function selectCompiledDocumentEditor(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): CompiledDocumentEditorModel | null {
  if (
    surface.role !== "primary"
    || surface.zone !== "main"
    || surface.status !== "active"
    || plan.focalObjectId !== surface.id
    || plan.cognitiveGrammar !== "compose"
    || plan.workflow.objectType !== "message"
    || plan.workflow.lifecycleOperation !== "revise"
    || plan.representation.kind !== "document_editor"
    || plan.approval.required
  ) {
    return null;
  }
  const focalEntity = plan.entities.find((entity) => entity.id === surface.id);
  if (!focalEntity || focalEntity.kind !== "email_draft") return null;
  const props = readEditableWorkspaceEmailDraftSurface(surface);
  if (props === null) return null;

  return {
    surfaceId: surface.id,
    planRevision: plan.revision,
    contentRevision: props.contentRevision,
    to: props.to,
    subject: props.subject,
    body: props.body,
    tone: props.tone,
    editedFields: [...props.editedFields],
    statusLabel: props.statusLabel ?? null,
    statusDetail: props.statusDetail ?? null,
    safetyChecklist: [...(props.safetyChecklist ?? [])],
  };
}

export function CompiledDocumentEditor({
  model,
}: {
  model: CompiledDocumentEditorModel;
}) {
  const updateField = useSurfaceStore((state) => state.updateWorkspaceEmailDraftField);
  const titleId = `${model.surfaceId}-document-editor-title`;
  const toId = `${model.surfaceId}-document-editor-to`;
  const subjectId = `${model.surfaceId}-document-editor-subject`;
  const bodyId = `${model.surfaceId}-document-editor-body`;
  const statusId = `${model.surfaceId}-document-editor-status`;
  const describedBy = model.statusLabel || model.statusDetail ? statusId : undefined;

  return (
    <section
      aria-labelledby={titleId}
      data-surface-id={model.surfaceId}
      data-compiler-representation="document_editor"
      data-workspace-representation-renderer="compiled_document_editor"
      data-plan-revision={model.planRevision}
      data-content-revision={model.contentRevision}
      className="surface-panel flex h-full min-h-[420px] flex-col overflow-hidden sm:min-h-[520px]"
    >
      <header className="border-b border-border-subtle px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id={titleId} className="flex items-center gap-2 text-sm font-semibold">
            <Mail aria-hidden="true" className="size-4 text-primary" />
            Email draft
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{model.tone}</Badge>
            {model.statusLabel ? <Badge variant="outline">{model.statusLabel}</Badge> : null}
          </div>
        </div>

        <div className="mt-4 grid gap-3 text-sm">
          <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-3">
            <Label htmlFor={toId} className="text-muted-foreground">To</Label>
            <Input
              id={toId}
              name="email-draft-to"
              aria-describedby={describedBy}
              data-field-edited={model.editedFields.includes("to") ? "true" : "false"}
              value={model.to}
              onChange={(event) => updateField(model.surfaceId, "to", event.target.value)}
            />
          </div>
          <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-3">
            <Label htmlFor={subjectId} className="text-muted-foreground">Subject</Label>
            <Input
              id={subjectId}
              name="email-draft-subject"
              aria-describedby={describedBy}
              data-field-edited={model.editedFields.includes("subject") ? "true" : "false"}
              value={model.subject}
              onChange={(event) => updateField(model.surfaceId, "subject", event.target.value)}
            />
          </div>
        </div>

        {describedBy ? (
          <div
            id={statusId}
            role="status"
            className="mt-4 rounded-md border border-primary/20 bg-primary/10 px-3 py-2 text-xs text-primary"
          >
            <p>{model.statusDetail ?? model.statusLabel}</p>
            {model.safetyChecklist.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-primary/90">
                {model.safetyChecklist.map((item) => <li key={item}>{item}</li>)}
              </ul>
            ) : null}
          </div>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-5">
        <Label htmlFor={bodyId} className="sr-only">Email body</Label>
        <textarea
          id={bodyId}
          name="email-draft-body"
          aria-describedby={describedBy}
          data-field-edited={model.editedFields.includes("body") ? "true" : "false"}
          value={model.body}
          onChange={(event) => updateField(model.surfaceId, "body", event.target.value)}
          className="surface-subpanel min-h-full w-full resize-y p-5 text-[15px] leading-7 text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
      </div>
    </section>
  );
}
