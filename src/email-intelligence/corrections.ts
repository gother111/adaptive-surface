import type { InboxLaneId } from "@/email-intelligence";

export type EmailDashboardCorrectionKind =
  | "importance_up"
  | "importance_down"
  | "wrong_project"
  | "wrong_reason"
  | "not_relevant"
  | "missing_item"
  | "confirm_assessment"
  | "do_not_generalize"
  | "forget_preference";

export interface EmailDashboardCorrectionV1 {
  schema: "seemless.email_correction.v1";
  correctionId: string;
  dashboardId: string;
  dashboardRevision: number;
  threadId: string | null;
  kind: EmailDashboardCorrectionKind;
  targetLaneId: InboxLaneId | null;
  projectId: string | null;
  explanation: string | null;
  generalization: "instance_only" | "suggest_rule" | "confirmed_rule";
  confirmedRule: boolean;
  createdAtMs: number;
}

export interface CreateEmailDashboardCorrectionInput {
  correctionId: string;
  dashboardId: string;
  dashboardRevision: number;
  threadId: string | null;
  kind: EmailDashboardCorrectionKind;
  targetLaneId?: InboxLaneId | null;
  projectId?: string | null;
  explanation?: string | null;
  createdAtMs?: number;
}

export function createEmailDashboardCorrection(
  input: CreateEmailDashboardCorrectionInput,
): EmailDashboardCorrectionV1 {
  return {
    schema: "seemless.email_correction.v1",
    correctionId: input.correctionId,
    dashboardId: input.dashboardId,
    dashboardRevision: input.dashboardRevision,
    threadId: input.threadId,
    kind: input.kind,
    targetLaneId: input.targetLaneId ?? null,
    projectId: input.projectId ?? null,
    explanation: input.explanation ?? null,
    generalization: "instance_only",
    confirmedRule: false,
    createdAtMs: input.createdAtMs ?? Date.now(),
  };
}

export function appendEmailDashboardCorrection(
  corrections: EmailDashboardCorrectionV1[],
  correction: EmailDashboardCorrectionV1,
): EmailDashboardCorrectionV1[] {
  return [
    ...corrections.filter((item) => item.correctionId !== correction.correctionId),
    correction,
  ].sort((left, right) => left.createdAtMs - right.createdAtMs);
}

export function removeEmailDashboardCorrection(
  corrections: EmailDashboardCorrectionV1[],
  correctionId: string,
): EmailDashboardCorrectionV1[] {
  return corrections.filter((correction) => correction.correctionId !== correctionId);
}

const STORAGE_KEY = "seemless.email-corrections.v1";

export function loadEmailDashboardCorrections(storage: Pick<Storage, "getItem">): EmailDashboardCorrectionV1[] {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isEmailDashboardCorrectionV1);
  } catch {
    return [];
  }
}

export function persistEmailDashboardCorrections(
  storage: Pick<Storage, "setItem">,
  corrections: EmailDashboardCorrectionV1[],
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(corrections));
}

function isEmailDashboardCorrectionV1(value: unknown): value is EmailDashboardCorrectionV1 {
  if (!value || typeof value !== "object") return false;
  const correction = value as Partial<EmailDashboardCorrectionV1>;
  return correction.schema === "seemless.email_correction.v1"
    && typeof correction.correctionId === "string"
    && typeof correction.dashboardId === "string"
    && typeof correction.dashboardRevision === "number"
    && (typeof correction.threadId === "string" || correction.threadId === null)
    && typeof correction.kind === "string"
    && typeof correction.createdAtMs === "number"
    && correction.generalization === "instance_only"
    && correction.confirmedRule === false;
}
