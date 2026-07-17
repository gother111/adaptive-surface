import type {
  SurfaceKind,
  SurfaceRole,
  SurfaceStatus,
  SurfaceZone,
  WorkspaceSession,
} from "@/workspace/types";
import type { ObjectiveKind, ContextRequirement } from "@/objectives/objective-types";
import type { WorkflowObjectType } from "@/surface-compiler/contracts";

export const CONTEXT_CAPSULE_VERSION = 1 as const;

export type CognitiveOperation =
  | "orient"
  | "investigate"
  | "compare"
  | "compose"
  | "sequence"
  | "spatialize"
  | "monitor"
  | "commit";

export interface ContextCapsuleSurfaceV1 {
  id: string;
  kind: SurfaceKind;
  role: SurfaceRole;
  zone: SurfaceZone;
  status: SurfaceStatus;
  createdAt: number;
  updatedAt: number;
}

export interface ContextCapsuleWorkspaceV1 {
  sessionId: string;
  active: boolean;
  primarySurfaceId: string | null;
  currentGoal: string | null;
  mode: WorkspaceSession["mode"];
  surfaces: ContextCapsuleSurfaceV1[];
}

export interface ContextActionReferenceV1 {
  id: string;
  label: string;
}

export interface CompletedActionReferenceV1 extends ContextActionReferenceV1 {
  completedAt: number | null;
}

export interface SourceReferenceV1 {
  id: string;
  label: string;
}

export type ReversibleHistoryStatus = "available" | "used" | "expired" | "unavailable";

export const DURABLE_CONTEXT_CAPSULE_CRITERION_KINDS = [
  "cost",
  "time",
  "risk",
  "feasibility",
  "quality",
  "status",
  "dependency",
  "evidence",
  "stakeholder_input",
  "other",
] as const;

export type DurableContextCapsuleCriterionKind =
  (typeof DURABLE_CONTEXT_CAPSULE_CRITERION_KINDS)[number];

export type DurableContextCapsuleSourceKind = ContextRequirement["source"];

export interface DurableContextCapsuleTaskIdentityV1 {
  workflowObjectKind: WorkflowObjectType;
  objectiveKind: ObjectiveKind;
  /** Bounded visible item count. A true `hasMore` means the source count exceeded this value. */
  itemCount: number;
  hasMore: boolean;
  criterionKinds: DurableContextCapsuleCriterionKind[];
  sourceKinds: DurableContextCapsuleSourceKind[];
  resumeMode: "orientation_requires_refresh";
}

export interface ReversibleHistoryEntryV1 {
  id: string;
  actionId: string;
  label: string;
  completedAt: number;
  rollbackId: string | null;
  status: ReversibleHistoryStatus;
}

export interface ContextCapsuleSemanticStateV1 {
  operation: CognitiveOperation;
  planId: string | null;
  presentationId: string | null;
  focusedSemanticId: string | null;
  selectedSemanticIds: string[];
}

export interface ContextCapsuleContinuityV1 {
  scopeLabels: string[];
  filterLabels: string[];
  assumptionLabels: string[];
  unresolvedLabels: string[];
  lastCompletedAction: CompletedActionReferenceV1 | null;
  nextIntendedAction: ContextActionReferenceV1 | null;
  sourceReferences: SourceReferenceV1[];
  pendingApprovalIds: string[];
  reversibleHistory: ReversibleHistoryEntryV1[];
}

/**
 * JSON-safe, privacy-minimized continuity data. Deliberately excludes surface
 * props, transcripts, arbitrary recent context, and source content.
 */
export interface ContextCapsuleV1 {
  version: typeof CONTEXT_CAPSULE_VERSION;
  id: string;
  capturedAt: number;
  /** Required on durable projections; absent from exact same-launch captures. */
  taskIdentity?: DurableContextCapsuleTaskIdentityV1;
  workspace: ContextCapsuleWorkspaceV1;
  semantic: ContextCapsuleSemanticStateV1;
  continuity: ContextCapsuleContinuityV1;
}

export interface CaptureContextCapsuleOptions {
  capturedAt: number;
  capsuleId?: string;
  operation?: CognitiveOperation;
  semanticPlanId?: string | null;
  presentationId?: string | null;
  focusedSemanticId?: string | null;
  selectedSemanticIds?: readonly string[];
  scopeLabels?: readonly string[];
  filterLabels?: readonly string[];
  assumptionLabels?: readonly string[];
  unresolvedLabels?: readonly string[];
  lastCompletedAction?: CompletedActionReferenceV1 | null;
  nextIntendedAction?: ContextActionReferenceV1 | null;
  sourceReferences?: readonly SourceReferenceV1[];
  pendingApprovalIds?: readonly string[];
  reversibleHistory?: readonly ReversibleHistoryEntryV1[];
}

export interface BuildResumeBriefOptions {
  sinceThen?: string | null;
  next?: string | null;
}

export interface ContextResumeBriefV1 {
  version: typeof CONTEXT_CAPSULE_VERSION;
  youWere: `You were: ${string}`;
  sinceThen: `Since then: ${string}`;
  next: `Next: ${string}`;
}
