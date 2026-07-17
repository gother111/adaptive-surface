import {
  WORKSPACE_EMAIL_DRAFT_SURFACE_ID,
  isWorkspaceEmailDraftFieldValue,
  readWorkspaceEmailDraftSurfacePropsV1,
  type WorkspaceEmailDraftFieldV1,
} from "@/workspace/email-draft-contract";
import type { SurfaceInstance, WorkspacePatch, WorkspaceSession } from "@/workspace/types";
import { applyWorkspacePatches } from "@/workspace/workspace-reducer";

export function createWorkspaceEmailDraftFieldPatch(
  surface: SurfaceInstance,
  field: WorkspaceEmailDraftFieldV1,
  value: string,
): WorkspacePatch | null {
  const props = readEditableWorkspaceEmailDraftSurface(surface);
  if (
    props === null
    || !isWorkspaceEmailDraftFieldValue(field, value)
    || props[field] === value
    || props.contentRevision >= Number.MAX_SAFE_INTEGER
  ) {
    return null;
  }

  const editedFields = props.editedFields.includes(field)
    ? props.editedFields
    : [...props.editedFields, field];

  return {
    type: "UPDATE_SURFACE",
    surfaceId: surface.id,
    props: {
      [field]: value,
      contentRevision: props.contentRevision + 1,
      editedFields,
      ...(props.statusLabel === "Drafting locally…"
        ? { statusLabel: undefined, statusDetail: undefined }
        : {}),
    },
  };
}

export function applyWorkspaceEmailDraftGenerationBody(
  session: WorkspaceSession,
  surfaceId: string,
  expectedContentRevision: number,
  body: string,
  streaming: boolean,
): WorkspaceSession {
  const surface = session.surfaces.find((candidate) => candidate.id === surfaceId);
  if (!surface || !Number.isSafeInteger(expectedContentRevision)) return session;
  const props = readEditableWorkspaceEmailDraftSurface(surface);
  if (
    props === null
    || props.contentRevision !== expectedContentRevision
    || !isWorkspaceEmailDraftFieldValue("body", body)
  ) {
    return session;
  }

  return applyWorkspacePatches(session, [{
    type: "UPDATE_SURFACE",
    surfaceId,
    props: streaming
      ? { body, statusLabel: "Drafting locally…", statusDetail: undefined }
      : { body, statusLabel: undefined, statusDetail: undefined },
  }]);
}

export function readEditableWorkspaceEmailDraftSurface(surface: SurfaceInstance) {
  if (
    surface.id !== WORKSPACE_EMAIL_DRAFT_SURFACE_ID
    || surface.kind !== "email_draft"
    || surface.role !== "primary"
    || surface.zone !== "main"
    || surface.status !== "active"
  ) {
    return null;
  }
  const props = readWorkspaceEmailDraftSurfacePropsV1(surface.props);
  return props?.approval === undefined ? props : null;
}
