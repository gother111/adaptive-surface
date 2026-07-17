import type { IntentDetection } from "@/intent/types";
import type { SurfaceConfig } from "@/types/surface";
import type {
  FoundationSurfaceProps,
  SurfaceInstance,
  WorkspaceSession,
} from "@/workspace/types";

export const VOICE_DRAFT_WORKSPACE_SURFACE_ID = "voice-draft-workspace-skeleton";

const MAX_VISIBLE_PARTIAL_LENGTH = 480;

/**
 * Builds a presentation-only workspace projection for an in-progress voice
 * interpretation. It performs no recognition, persistence, source read, or
 * action dispatch and never mutates the authoritative workspace session.
 */
export function createVoiceDraftWorkspaceSession(
  session: WorkspaceSession,
  draft: SurfaceConfig,
  intent: IntentDetection,
  partialTranscript: string,
): WorkspaceSession {
  const existingSurfaces = session.surfaces.filter(
    (surface) => surface.id !== VOICE_DRAFT_WORKSPACE_SURFACE_ID,
  );
  const hasExistingWork = existingSurfaces.some(
    (surface) => surface.status !== "hidden" && surface.role !== "debug",
  );
  const partial = boundedPartial(partialTranscript);
  const skeleton: SurfaceInstance = {
    id: VOICE_DRAFT_WORKSPACE_SURFACE_ID,
    kind: "document",
    role: hasExistingWork ? "supporting" : "primary",
    zone: hasExistingWork ? "rightRail" : "main",
    status: "active",
    createdAt: 0,
    updatedAt: Math.max(1, partialTranscript.length),
    props: {
      title: draft.title,
      status: "loading",
      command: "Live voice interpretation",
      adapter: "voice_workspace_projection_v1",
      summary: `Understood: ${draft.title}`,
      body: partial || "Listening for the first words.",
      detail: {
        operation: cognitiveOperationLabel(intent),
        interpretation: intent.title,
        correction: intent.slots.correction ? "Updating the current interpretation" : "No correction detected",
      },
      suggestedNextAction: "Keep speaking or correct this interpretation. No action will run from a partial transcript.",
    } satisfies FoundationSurfaceProps,
  };

  return {
    ...session,
    active: true,
    primarySurfaceId: hasExistingWork
      ? session.primarySurfaceId
      : VOICE_DRAFT_WORKSPACE_SURFACE_ID,
    surfaces: [...existingSurfaces, skeleton],
    currentGoal: hasExistingWork
      ? session.currentGoal
      : draft.title,
    mode: hasExistingWork ? session.mode : workspaceMode(intent),
    recentContext: {
      ...session.recentContext,
      surfaceContinuity: {
        operation: cognitiveOperationLabel(intent),
        latestChange: "Voice interpretation is updating in place",
        morphReason: null,
        changedSurfaceIds: [VOICE_DRAFT_WORKSPACE_SURFACE_ID],
      },
    },
  };
}

function boundedPartial(value: string) {
  const trimmed = value.trim();
  if (trimmed.length <= MAX_VISIBLE_PARTIAL_LENGTH) return trimmed;
  return `${trimmed.slice(0, MAX_VISIBLE_PARTIAL_LENGTH - 1)}…`;
}

function cognitiveOperationLabel(intent: IntentDetection) {
  switch (intent.surfaceKind) {
    case "research":
      return "Investigate";
    case "comparison":
      return "Compare";
    case "decision":
    case "approval":
      return "Commit";
    case "catch_up":
    case "brief":
    case "summary":
      return "Orient";
    case "canvas":
      return "Spatialize";
    default:
      return "Compose";
  }
}

function workspaceMode(intent: IntentDetection): WorkspaceSession["mode"] {
  if (intent.surfaceKind === "research") return "researching";
  if (["comparison", "decision", "approval", "catch_up", "brief"].includes(intent.surfaceKind)) {
    return "reviewing";
  }
  return "composing";
}
