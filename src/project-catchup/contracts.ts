export const PROJECT_CATCHUP_SCHEMA_VERSION = 1 as const;

export type ProjectCatchUpMode = "demo" | "live";
export type ProjectCatchUpExecutionContextV1 =
  | { mode: "demo"; synthetic: true }
  | { mode: "live"; synthetic: false };
export type ProjectCatchUpSourceKind = "mail" | "calendar" | "file" | "browser";
export type ProjectCatchUpSection =
  | "changes"
  | "conflicts"
  | "decisions"
  | "missing_evidence"
  | "next_action";

export interface ProjectCatchUpTopicV1 {
  label: string;
  key: string;
}

export interface ProjectCatchUpTimeWindowV1 {
  kind: "range" | "relative";
  startMs: number;
  endMs: number;
  label: string;
}

export interface ProjectCatchUpSurfaceIdsV1 {
  sources: string;
  brief: string;
  reply: string;
  approval: string;
  receipt: string;
}

interface ActionProposalBaseV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  id: string;
  label: string;
  sourceText: string;
  status: "proposed";
}

export interface DraftReplyActionProposalV1 extends ActionProposalBaseV1 {
  kind: "draft_reply";
  requiresApproval: false;
  payload: {
    purpose: "project_response";
  };
}

export interface CreateReminderActionProposalV1 extends ActionProposalBaseV1 {
  kind: "create_reminder";
  requiresApproval: true;
  payload: {
    title: string;
    dueAt: string | null;
    timingText: string | null;
  };
}

export type ActionProposalV1 = DraftReplyActionProposalV1 | CreateReminderActionProposalV1;

interface ProjectCatchUpRequestFieldsV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  requestId: string;
  rawUtterance: string;
  topic: ProjectCatchUpTopicV1;
  timeWindow: ProjectCatchUpTimeWindowV1;
  requestedSections: ProjectCatchUpSection[];
  actionProposals: ActionProposalV1[];
  surfaceIds: ProjectCatchUpSurfaceIdsV1;
}

export type ProjectCatchUpRequestV1 =
  ProjectCatchUpRequestFieldsV1 & ProjectCatchUpExecutionContextV1;

export interface EvidenceFactV1 {
  id: string;
  key: string;
  value: string;
  normalizedValue: string;
  valueType: "text" | "date" | "money" | "status" | "boolean";
}

export type EvidenceSignalV1 =
  | "changed"
  | "decision_requested"
  | "reply_expected"
  | "unresolved";

export interface EvidenceItemV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  id: string;
  sourceId: string;
  kind: ProjectCatchUpSourceKind;
  synthetic: boolean;
  title: string;
  actor: string | null;
  timestampMs: number;
  excerpt: string;
  uri: string | null;
  facts: EvidenceFactV1[];
  signals: EvidenceSignalV1[];
}

export type SourceCoverageStatusV1 =
  | "available"
  | "empty"
  | "not_configured"
  | "permission_denied"
  | "unavailable"
  | "error";

export interface SourceCoverageV1 {
  kind: ProjectCatchUpSourceKind;
  status: SourceCoverageStatusV1;
  itemCount: number;
  detail: string | null;
}

interface EvidencePackageFieldsV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  requestId: string;
  scenarioLabel: string | null;
  topic: ProjectCatchUpTopicV1;
  timeWindow: ProjectCatchUpTimeWindowV1;
  collectedAtMs: number;
  coverage: SourceCoverageV1[];
  items: EvidenceItemV1[];
  warnings: string[];
}

export type EvidencePackageV1 = EvidencePackageFieldsV1 & ProjectCatchUpExecutionContextV1;

export type ClaimGroundingV1 = "supported" | "inference" | "missing_evidence";

export interface GroundedClaimV1 {
  id: string;
  summary: string;
  grounding: ClaimGroundingV1;
  evidenceIds: string[];
}

export interface DecisionBriefV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  requestId: string;
  topic: ProjectCatchUpTopicV1;
  generatedAtMs: number;
  changes: GroundedClaimV1[];
  conflicts: GroundedClaimV1[];
  decisions: GroundedClaimV1[];
  missingEvidence: GroundedClaimV1[];
  nextAction: GroundedClaimV1 | null;
  actionProposals: ActionProposalV1[];
}

export type ProjectCatchUpReplyFieldV1 = "to" | "subject" | "body";
export type ProjectCatchUpApprovalDecisionV1 = "approve" | "deny";

export interface ProjectCatchUpReplyDraftV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  requestId: string;
  actionProposalId: string;
  surfaceId: string;
  revision: number;
  synthetic: true;
  to: string;
  subject: string;
  body: string;
  tone: "warm" | "direct" | "formal";
  evidenceIds: string[];
  editedFields: ProjectCatchUpReplyFieldV1[];
}

export interface ProjectCatchUpReminderPreviewV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  requestId: string;
  id: string;
  actionProposalId: string;
  approvalId: string;
  revision: number;
  previewRevision: string;
  synthetic: true;
  title: string;
  dueAt: string;
  timingText: string;
  requiresApproval: true;
}

export interface ProjectCatchUpReminderApprovalV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  id: string;
  requestId: string;
  actionProposalId: string;
  previewId: string;
  previewRevision: string;
  status: "pending" | "resolved";
  decision: ProjectCatchUpApprovalDecisionV1 | null;
  resolvedAtMs: number | null;
  externalExecutionAllowed: false;
}

export interface ProjectCatchUpJudgeFlowV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  requestId: string;
  stage: "action_preview" | "receipt";
  reply: ProjectCatchUpReplyDraftV1;
  reminderPreview: ProjectCatchUpReminderPreviewV1;
  approval: ProjectCatchUpReminderApprovalV1;
  receipt: DemoReceiptV1 | null;
}

export interface DemoReceiptV1 {
  schemaVersion: typeof PROJECT_CATCHUP_SCHEMA_VERSION;
  id: string;
  requestId: string;
  approvalId: string;
  actionProposalId: string;
  previewId: string;
  previewRevision: string;
  decision: ProjectCatchUpApprovalDecisionV1;
  status: "simulated" | "denied" | "cancelled";
  message: string;
  createdAtMs: number;
  executed: false;
  externalEffects: {
    mail: false;
    calendar: false;
    reminders: false;
    files: false;
    network: false;
  };
}

export interface ProjectCatchUpProvider {
  mode: ProjectCatchUpMode;
  loadEvidence(request: ProjectCatchUpRequestV1): Promise<EvidencePackageV1>;
}

export function findDecisionBriefGroundingIssues(
  brief: DecisionBriefV1,
  evidence: EvidencePackageV1,
): string[] {
  const evidenceIds = new Set(evidence.items.map((item) => item.id));
  const claims = [
    ...brief.changes,
    ...brief.conflicts,
    ...brief.decisions,
    ...brief.missingEvidence,
    ...(brief.nextAction ? [brief.nextAction] : []),
  ];
  const issues: string[] = [];

  if (brief.requestId !== evidence.requestId) {
    issues.push("brief: request id does not match evidence package");
  }
  if (brief.topic.key !== evidence.topic.key) {
    issues.push("brief: topic does not match evidence package");
  }
  if (evidence.mode === "demo" && evidence.items.some((item) => !item.synthetic)) {
    issues.push("evidence: demo packages may contain only synthetic items");
  }

  for (const claim of claims) {
    if (claim.grounding === "supported" && claim.evidenceIds.length === 0) {
      issues.push(`${claim.id}: supported claims require evidence`);
    }

    for (const evidenceId of claim.evidenceIds) {
      if (!evidenceIds.has(evidenceId)) {
        issues.push(`${claim.id}: unknown evidence id ${evidenceId}`);
      }
    }
  }

  return issues;
}
