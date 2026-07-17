import type { WorkspaceDisclosureRuntimeModel } from "@/components/workspace/workspace-disclosure-runtime";
import type { SurfaceInstance } from "@/workspace/types";

const MAX_CLAUSES = 3;
const MAX_CLAUSE_LENGTH = 160;
const MAX_ANNOUNCEMENT_LENGTH = 420;

const foundationStatuses = new Set([
  "loading",
  "available",
  "empty",
  "permission_error",
  "adapter_error",
  "needs_approval",
  "needs-configuration",
  "not_implemented",
]);
const blockingFoundationStatuses = new Set([
  "permission_error",
  "adapter_error",
  "needs_approval",
  "needs-configuration",
  "not_implemented",
]);

export type WorkspaceAnnouncementPriority = "high" | "medium" | "low";

export interface WorkspaceAnnouncementCandidate {
  id: string;
  message: string;
  priority: WorkspaceAnnouncementPriority;
  order: number;
}

export type WorkspaceCognitiveAnnouncementCategory =
  | "branch"
  | "relationship"
  | "blocking"
  | "stale"
  | "completed";

export type WorkspaceCognitiveAnnouncementCategoryKeys = Record<
  WorkspaceCognitiveAnnouncementCategory,
  string
>;

interface FoundationAnnouncementSnapshot {
  id: string;
  surfaceLabel: string;
  status: string;
}

export function resolveWorkspacePoliteAnnouncement(input: {
  deltaSummary: string | null;
  disclosure: WorkspaceDisclosureRuntimeModel;
  foundationCandidates: readonly WorkspaceAnnouncementCandidate[];
}) {
  const cognitiveState = resolveWorkspaceCognitiveAnnouncementState(input.disclosure);
  return composeWorkspaceAnnouncement([
    ...cognitiveState.candidates,
    ...(input.deltaSummary ? [{
      id: "workspace:semantic-delta",
      message: input.deltaSummary,
      priority: "medium" as const,
      order: 1,
    }] : []),
    ...input.foundationCandidates,
  ]);
}

export function deriveFoundationAnnouncementCandidates(
  previous: readonly SurfaceInstance[],
  next: readonly SurfaceInstance[],
  presentSurfaceIds: readonly string[] = next.map((surface) => surface.id),
): WorkspaceAnnouncementCandidate[] {
  const previousSnapshots = new Map(previous.flatMap((surface) => {
    const snapshot = readFoundationAnnouncementSnapshot(surface);
    return snapshot ? [[snapshot.id, snapshot] as const] : [];
  }));
  const nextSnapshots = new Map(next.flatMap((surface) => {
    const snapshot = readFoundationAnnouncementSnapshot(surface);
    return snapshot ? [[snapshot.id, snapshot] as const] : [];
  }));
  const nextSurfaceIds = new Set([
    ...next.map((surface) => surface.id),
    ...presentSurfaceIds,
  ]);
  const candidates: WorkspaceAnnouncementCandidate[] = [];

  for (const snapshot of nextSnapshots.values()) {
    const prior = previousSnapshots.get(snapshot.id);
    if (prior && sameFoundationAnnouncementSnapshot(prior, snapshot)) continue;
    candidates.push({
      id: `foundation:${snapshot.id}`,
      message: formatFoundationSnapshot(snapshot),
      priority: blockingFoundationStatuses.has(snapshot.status) ? "high" : "low",
      order: 2 + candidates.length,
    });
  }

  for (const snapshot of previousSnapshots.values()) {
    if (nextSnapshots.has(snapshot.id) || nextSurfaceIds.has(snapshot.id)) continue;
    candidates.push({
      id: `foundation:${snapshot.id}:removed`,
      message: `${snapshot.surfaceLabel} left the workspace.`,
      priority: "low",
      order: 2 + candidates.length,
    });
  }

  return candidates;
}

export function isFoundationAnnouncementSurface(surface: SurfaceInstance) {
  return readFoundationAnnouncementSnapshot(surface) !== null;
}

export function composeWorkspaceAnnouncement(
  candidates: readonly WorkspaceAnnouncementCandidate[],
): string | null {
  const priorityOrder: Record<WorkspaceAnnouncementPriority, number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  const seenMessages = new Set<string>();
  const clauses = candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((left, right) => (
      priorityOrder[left.candidate.priority] - priorityOrder[right.candidate.priority]
      || left.candidate.order - right.candidate.order
      || left.index - right.index
      || left.candidate.id.localeCompare(right.candidate.id)
    ))
    .flatMap(({ candidate }) => {
      const message = boundClause(candidate.message);
      if (message === null) return [];
      const dedupeKey = message.toLocaleLowerCase();
      if (seenMessages.has(dedupeKey)) return [];
      seenMessages.add(dedupeKey);
      return [message];
    })
    .slice(0, MAX_CLAUSES);

  if (clauses.length === 0) return null;
  const announcement = clauses.join(" ");
  return announcement.length <= MAX_ANNOUNCEMENT_LENGTH
    ? announcement
    : `${announcement.slice(0, MAX_ANNOUNCEMENT_LENGTH - 1).trimEnd()}…`;
}

export function resolveWorkspaceCognitiveAnnouncement(model: WorkspaceDisclosureRuntimeModel) {
  const messages = resolveWorkspaceCognitiveAnnouncementState(model).candidates
    .map((candidate) => candidate.message);
  return messages.length > 0 ? messages.join(" ") : null;
}

export function resolveWorkspaceCognitiveTransitionKey(model: WorkspaceDisclosureRuntimeModel) {
  return resolveWorkspaceCognitiveAnnouncementState(model).transitionKey;
}

export function resolveWorkspaceCognitiveAnnouncementState(
  model: WorkspaceDisclosureRuntimeModel,
) {
  const keys: WorkspaceCognitiveAnnouncementCategoryKeys = {
    branch: String(model.adaptations.askBranchChoice),
    relationship: String(model.relationshipFocusUnresolved),
    blocking: JSON.stringify(model.blockingSources
      .map((source) => [source.id, source.status, source.updatedAt])
      .sort(([left], [right]) => String(left).localeCompare(String(right)))),
    stale: JSON.stringify(model.staleSources
      .map((source) => [source.id, source.status, source.updatedAt])
      .sort(([left], [right]) => String(left).localeCompare(String(right)))),
    completed: JSON.stringify(model.completedActions
      .map((action) => [action.id, action.completedAt])
      .sort(([left], [right]) => String(left).localeCompare(String(right)))),
  };
  const definitions: Array<{
    category: WorkspaceCognitiveAnnouncementCategory;
    message: string | null;
  }> = [
    {
      category: "branch",
      message: model.adaptations.askBranchChoice
        ? "Interpretation uncertain. Clarify direction; layout preserved."
        : null,
    },
    {
      category: "relationship",
      message: model.relationshipFocusUnresolved
        ? "Relationship focus unresolved. Select one object or one connected pair."
        : null,
    },
    {
      category: "blocking",
      message: model.blockingSources.length > 0
        ? `${model.blockingSources.length} ${model.blockingSources.length === 1 ? "source needs" : "sources need"} attention.`
        : null,
    },
    {
      category: "stale",
      message: model.staleSources.length > 0
        ? `${model.staleSources.length} stale ${model.staleSources.length === 1 ? "source needs" : "sources need"} review.`
        : null,
    },
    {
      category: "completed",
      message: model.completedActions.length > 0
        ? "A completed action was recorded."
        : null,
    },
  ];
  const candidates = definitions.flatMap(({ category, message }, order) => (
    message === null
      ? []
      : [{
          id: `workspace:cognitive:${category}`,
          message,
          priority: "high" as const,
          order,
          category,
        }]
  ));

  return {
    keys,
    candidates,
    transitionKey: JSON.stringify(keys),
  };
}

function readFoundationAnnouncementSnapshot(
  surface: SurfaceInstance,
): FoundationAnnouncementSnapshot | null {
  if (surface.status !== "active") return null;
  const title = readVisibleText(surface.props.title);
  const status = readVisibleText(surface.props.status);
  const command = readVisibleText(surface.props.command);
  const adapter = readVisibleText(surface.props.adapter);
  if (!title || !status || !command || !adapter || !foundationStatuses.has(status)) return null;
  return {
    id: surface.id,
    surfaceLabel: semanticSurfaceLabel(surface),
    status,
  };
}

function sameFoundationAnnouncementSnapshot(
  left: FoundationAnnouncementSnapshot,
  right: FoundationAnnouncementSnapshot,
) {
  return left.surfaceLabel === right.surfaceLabel
    && left.status === right.status;
}

function formatFoundationSnapshot(snapshot: FoundationAnnouncementSnapshot) {
  const status = snapshot.status
    .replace(/[_-]+/g, " ")
    .replace(/^./, (letter) => letter.toLocaleUpperCase());
  return `${snapshot.surfaceLabel}: ${status}.`;
}

function semanticSurfaceLabel(surface: SurfaceInstance) {
  if (surface.role === "primary" || surface.zone === "main") return "Focus surface";
  if (surface.zone === "leftRail" || surface.zone === "left" || surface.zone === "top_left" || surface.zone === "bottom_left") {
    return "Context surface";
  }
  if (surface.zone === "rightRail" || surface.zone === "right") return "Inspection surface";
  if (surface.zone === "bottomDock" || surface.zone === "bottom") return "Action surface";
  return "Workspace surface";
}

function readVisibleText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function boundClause(value: string) {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (normalized.length > MAX_CLAUSE_LENGTH) {
    return `${normalized.slice(0, MAX_CLAUSE_LENGTH - 1).trimEnd()}…`;
  }
  return /[.!?…]$/.test(normalized) ? normalized : `${normalized}.`;
}
