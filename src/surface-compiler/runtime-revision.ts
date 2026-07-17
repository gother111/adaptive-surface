import type { ObjectiveFrame } from "@/objectives/objective-types";
import {
  readWorkflowDependencyMapV1,
  type WorkflowDependencyMapV1,
} from "@/control-plane/workflow-dependency-map";
import type { WorkspaceSession } from "@/workspace/types";
import type { DensityMode, SurfaceCompilerInputV1 } from "./contracts";
import { deriveWorkspaceCompilerReasoningState } from "./reasoning-state";
import { readWorkspaceSurfaceSemanticMetadata } from "./workspace-semantic-metadata";

export interface SurfaceCompilerRevisionState {
  workspaceGeneration: number;
  fingerprint: string;
  revision: number;
}

export interface WorkspaceCompilerFingerprintOptions {
  densityPreference: DensityMode | null;
  familiarity: SurfaceCompilerInputV1["familiarity"];
  reducedMotion: boolean;
  routingConfidence?: number | null;
  workflowDependencyMap?: WorkflowDependencyMapV1 | null;
}

/**
 * Fingerprints only the allowlisted semantic inputs that can affect a compiled
 * plan. Arbitrary surface props and recent-context payloads stay out; the
 * bounded reasoning-state projection is included explicitly.
 */
export function createWorkspaceCompilerFingerprint(
  session: WorkspaceSession,
  objective: ObjectiveFrame | null,
  options: WorkspaceCompilerFingerprintOptions,
) {
  const knownSurfaceIds = new Set(session.surfaces.map((surface) => surface.id));
  const workflowDependencyMap = readWorkflowDependencyMapV1(
    options.workflowDependencyMap,
  );
  return JSON.stringify({
    workspace: {
      id: session.id,
      active: session.active,
      primarySurfaceId: session.primarySurfaceId,
      currentGoal: session.currentGoal,
      mode: session.mode,
      latestUtteranceId: session.transcriptHistory[0]?.id ?? null,
    },
    surfaces: session.surfaces.map((surface) => ({
      id: surface.id,
      kind: surface.kind,
      role: surface.role,
      zone: surface.zone,
      status: surface.status,
      createdAt: surface.createdAt,
      updatedAt: surface.updatedAt,
      semanticMetadata: (() => {
        const result = readWorkspaceSurfaceSemanticMetadata(surface.props, knownSurfaceIds);
        return result.status === "valid" ? result.metadata : null;
      })(),
    })),
    objective: objective
      ? {
          id: objective.id,
          kind: objective.kind,
          status: objective.status,
          title: objective.title,
          userGoal: objective.userGoal,
          primarySurfaceId: objective.primarySurfaceId ?? null,
          activeObjectIds: objective.activeObjectIds,
          requiredContext: objective.requiredContext.map((requirement) => ({
            id: requirement.id,
            source: requirement.source,
            reason: requirement.reason,
            status: requirement.status,
          })),
          plannedActions: objective.plannedActions.map((action) => ({
            id: action.id,
            capabilityId: action.capabilityId,
            label: action.label,
            requiresApproval: action.requiresApproval,
          })),
          completedActionIds: objective.completedActions.map((action) => action.id),
          updatedAt: objective.updatedAt,
        }
      : null,
    reasoningState: deriveWorkspaceCompilerReasoningState(session, objective),
    densityPreference: options.densityPreference,
    familiarity: options.familiarity,
    reducedMotion: options.reducedMotion,
    routingConfidence: normalizeRoutingConfidence(options.routingConfidence),
    workflowDependencyMap,
  });
}

function normalizeRoutingConfidence(value: number | null | undefined) {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= 0
    && value <= 1
    ? value
    : null;
}

export function advanceSurfaceCompilerRevision(
  current: SurfaceCompilerRevisionState,
  workspaceGeneration: number,
  fingerprint: string,
): SurfaceCompilerRevisionState {
  if (
    current.workspaceGeneration === workspaceGeneration &&
    current.fingerprint === fingerprint
  ) {
    return current;
  }

  return {
    workspaceGeneration,
    fingerprint,
    revision: current.revision + 1,
  };
}
