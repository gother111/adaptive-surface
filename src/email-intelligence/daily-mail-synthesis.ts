import { MAIL_COMMAND_CENTER_CATEGORIES } from "@/email-intelligence/mail-command-center-profile";
import { appOwnedActionCopy } from "@/email-intelligence/mail-command-center";
import {
  DAILY_MAIL_SYNTHESIS_MODEL_ID,
  synthesizeDailyMailLocal,
} from "@/lib/model-intent-api";
import type {
  DailyMailSynthesisV1,
  SynthesizeDailyMailRequestV1,
  SynthesizeDailyMailResponseV1,
} from "@/types/model-intent";
import type {
  EmailDashboardCommandCenterV1,
  EmailDashboardSurfacePropsV1,
} from "@/surfaces/email-dashboard/email-dashboard-contract";

const MAX_SYNTHESIS_THREADS = 180;
const MAX_ISOLATED_QWEN_REVIEWS = 1;
// Three 120-character source segments plus the fixed category vocabulary stay
// well below the native prompt ceiling. Each invocation contains one thread so
// untrusted Mail content cannot influence another thread's assignment.
const MAX_SEGMENT_CHARS = 120;

export interface PreparedDailyMailSynthesisV1 {
  request: SynthesizeDailyMailRequestV1;
  evidenceIdBySegmentId: Map<string, string>;
  segmentOwnerById: Map<string, string>;
}

type DailyMailSynthesisInvoker = (
  request: SynthesizeDailyMailRequestV1,
) => Promise<SynthesizeDailyMailResponseV1>;

export interface DailyMailSynthesisOptions {
  shouldContinue?: () => boolean;
}

/**
 * Runs one presentation-only Qwen pass. Counts, scope, coverage, lanes, and
 * deterministic action eligibility remain authoritative in the surface props.
 */
export async function synthesizeDailyMailCommandCenter(
  props: EmailDashboardSurfacePropsV1,
  invoke: DailyMailSynthesisInvoker = synthesizeDailyMailLocal,
  options: DailyMailSynthesisOptions = {},
): Promise<EmailDashboardSurfacePropsV1> {
  if (props.presentation.mode !== "command_center" || !props.presentation.commandCenter) return props;
  if (!props.threads.length) {
    return withSynthesisFailure(props, "fallback", ["No Mail threads required local-model synthesis."], false);
  }
  if (props.threads.length > MAX_SYNTHESIS_THREADS) {
    return withSynthesisFailure(props, "unavailable", [
      `The local synthesis pass supports at most ${MAX_SYNTHESIS_THREADS} threads; deterministic categorization still accounts for every loaded message.`,
    ], false);
  }

  const prepared = prepareDailyMailSynthesis(props);
  const eligibleItems = prepared.request.items.filter((item) => isQwenReviewCandidate(item, props));
  if (!eligibleItems.length) {
    return withSynthesisFailure(
      props,
      "fallback",
      ["No unresolved Mail thread required a local semantic review."],
      false,
    );
  }
  const reviewItems = [...eligibleItems]
    .sort((left, right) => reviewPriority(right, props) - reviewPriority(left, props))
    .slice(0, MAX_ISOLATED_QWEN_REVIEWS);
  const assignments: DailyMailSynthesisV1["threadAssignments"] = [];
  const warnings: string[] = eligibleItems.length > reviewItems.length
    ? [`Qwen reviewed ${reviewItems.length} isolated unresolved thread; deterministic categorization remained authoritative for ${eligibleItems.length - reviewItems.length} additional unresolved threads.`]
    : [];
  let attempted = false;
  let sawInvalidResponse = false;

  for (const [index, item] of reviewItems.entries()) {
    if (options.shouldContinue && !options.shouldContinue()) {
      warnings.push("The isolated Qwen review stopped because the Mail request was revoked.");
      break;
    }
    attempted = true;
    const request: SynthesizeDailyMailRequestV1 = {
      ...prepared.request,
      requestId: `${prepared.request.requestId}:${index + 1}`,
      releaseAfter: true,
      items: [item],
    };
    try {
      const response = await invoke(request);
      warnings.push(...response.warnings);
      if (
        response.schema !== "seemless.daily_mail_synthesis.v1"
        || response.provider !== "ollama"
        || response.requestId !== request.requestId
        || response.model !== DAILY_MAIL_SYNTHESIS_MODEL_ID
        || response.status !== "used"
        || !response.synthesis
      ) {
        sawInvalidResponse ||= response.status === "invalid_request" || response.status === "invalid_response";
        continue;
      }
      assignments.push(validateIsolatedAssignment(response.synthesis, item.threadId, prepared));
      if (options.shouldContinue && !options.shouldContinue()) {
        assignments.pop();
        warnings.push("The isolated Qwen result was discarded because the Mail request was revoked.");
        break;
      }
    } catch (error) {
      sawInvalidResponse = true;
      warnings.push(error instanceof Error ? error.message : "Local daily Mail synthesis failed.");
    }
  }

  if (!assignments.length) {
    return withSynthesisFailure(
      props,
      sawInvalidResponse ? "invalid_response" : "unavailable",
      warnings.length ? warnings : ["No isolated Qwen assignment was available."],
      attempted,
    );
  }
  return applyValidatedDailyMailSynthesis(props, { threadAssignments: assignments }, prepared, warnings);
}

export function prepareDailyMailSynthesis(
  props: EmailDashboardSurfacePropsV1,
): PreparedDailyMailSynthesisV1 {
  const evidenceById = new Map(props.evidence.map((item) => [item.evidenceId, item]));
  const evidenceIdBySegmentId = new Map<string, string>();
  const segmentOwnerById = new Map<string, string>();
  const items: SynthesizeDailyMailRequestV1["items"] = props.threads.map((thread) => {
    const sourceEvidence = thread.evidenceIds
      .map((evidenceId) => evidenceById.get(evidenceId))
      .filter((item): item is EmailDashboardSurfacePropsV1["evidence"][number] => Boolean(item))
      .sort((left, right) => evidencePriority(left.label) - evidencePriority(right.label))
      .slice(0, 3);
    const segments: SynthesizeDailyMailRequestV1["items"][number]["segments"] = [];

    for (const evidence of sourceEvidence) {
      const text = boundedSegmentText(evidence.excerpt ?? evidence.label);
      if (!text) continue;
      const segmentId = evidence.evidenceId;
      segments.push({
        segmentId,
        field: evidence.sourceKind === "header" && evidence.label === "subject"
          ? "subject"
          : evidence.sourceKind === "header" && evidence.label === "sender"
            ? "sender"
            : "evidence",
        text,
      });
      evidenceIdBySegmentId.set(segmentId, evidence.evidenceId);
      segmentOwnerById.set(segmentId, thread.threadId);
    }

    if (!segments.length) {
      throw new Error(`Thread ${thread.threadId} has no bounded evidence for local synthesis.`);
    }

    const actionCandidate = isActionCandidate(thread);
    return {
      threadId: thread.threadId,
      authoritativeLane: thread.laneId,
      assessmentStatus: thread.assessmentStatus,
      actionCandidate,
      themeCandidate: true,
      segments,
    };
  });

  return {
    request: {
      requestId: `daily-mail-synthesis:${props.dashboardId}:${props.revision}`,
      categoryOptions: MAIL_COMMAND_CENTER_CATEGORIES.map((category) => ({
        categoryId: category.categoryId,
        label: category.label,
        description: category.description,
      })),
      items,
    },
    evidenceIdBySegmentId,
    segmentOwnerById,
  };
}

export function applyValidatedDailyMailSynthesis(
  props: EmailDashboardSurfacePropsV1,
  synthesis: Pick<DailyMailSynthesisV1, "threadAssignments">,
  prepared: PreparedDailyMailSynthesisV1,
  warnings: string[] = [],
): EmailDashboardSurfacePropsV1 {
  const commandCenter = props.presentation.commandCenter;
  if (props.presentation.mode !== "command_center" || !commandCenter) {
    throw new Error("Daily Mail synthesis requires command-center props.");
  }
  const threadIds = new Set(props.threads.map((thread) => thread.threadId));
  const categoryIds = new Set(commandCenter.categories.map((category) => category.categoryId));
  const assignedThreadIds = synthesis.threadAssignments.map((assignment) => assignment.threadId);
  if (
    new Set(assignedThreadIds).size !== assignedThreadIds.length
    || assignedThreadIds.some((threadId) => !threadIds.has(threadId))
  ) {
    throw new Error("Local synthesis returned a duplicate or unknown Mail thread assignment.");
  }
  for (const assignment of synthesis.threadAssignments) {
    if (!categoryIds.has(assignment.categoryId)) throw new Error(`Unknown Mail category ${assignment.categoryId}.`);
    validateSegmentRefs(assignment.evidenceRefs, new Set([assignment.threadId]), prepared);
  }

  const assignmentByThread = new Map(synthesis.threadAssignments.map((assignment) => [assignment.threadId, assignment]));
  const threads = props.threads.map((thread) => {
    const assignment = assignmentByThread.get(thread.threadId);
    return assignment
      ? { ...thread, projectId: assignment.categoryId, outcomeKind: assignment.outcome }
      : thread;
  });
  const threadById = new Map(threads.map((thread) => [thread.threadId, thread]));
  const actionGroups = commandCenter.actionGroups.map((group) => {
    const thread = group.threadIds.map((threadId) => threadById.get(threadId)).find(Boolean);
    return thread ? { ...group, ...appOwnedActionCopy(thread) } : group;
  });
  return {
    ...props,
    threads,
    presentation: {
      mode: "command_center",
      commandCenter: {
        ...commandCenter,
        theme: buildAppOwnedTheme(threads, commandCenter),
        // Primary-action membership, order, labels, and suggested actions are
        // app-owned. Model-generated action copy is never rendered.
        actionGroups,
        synthesis: {
          status: "used",
          provider: "ollama",
          model: DAILY_MAIL_SYNTHESIS_MODEL_ID,
          warnings: unique(warnings),
        },
      },
    },
  };
}

function validateIsolatedAssignment(
  synthesis: DailyMailSynthesisV1,
  threadId: string,
  prepared: PreparedDailyMailSynthesisV1,
) {
  if (synthesis.threadAssignments.length !== 1) {
    throw new Error("An isolated Qwen review must return exactly one thread assignment.");
  }
  const assignment = synthesis.threadAssignments[0];
  if (assignment.threadId !== threadId) {
    throw new Error("An isolated Qwen review returned another thread identity.");
  }
  validateSegmentRefs(assignment.evidenceRefs, new Set([threadId]), prepared);
  return assignment;
}

function buildAppOwnedTheme(
  threads: EmailDashboardSurfacePropsV1["threads"],
  commandCenter: EmailDashboardCommandCenterV1,
): EmailDashboardCommandCenterV1["theme"] {
  if (!threads.length) return null;
  const groups = new Map<string, typeof threads>();
  for (const thread of threads) {
    const categoryId = thread.projectId ?? "other";
    groups.set(categoryId, [...(groups.get(categoryId) ?? []), thread]);
  }
  const [categoryId, groupedThreads] = [...groups.entries()].sort((left, right) => {
    if (left[1].length !== right[1].length) return right[1].length - left[1].length;
    return left[0].localeCompare(right[0]);
  })[0] ?? [];
  if (!categoryId || !groupedThreads?.length) return null;
  const category = commandCenter.categories.find((item) => item.categoryId === categoryId);
  return {
    label: `${category?.label ?? "Mail"} activity`,
    threadIds: groupedThreads.slice(0, 4).map((thread) => thread.threadId),
    evidenceIds: unique(groupedThreads.slice(0, 4).flatMap((thread) => thread.evidenceIds.slice(0, 2))),
  };
}

function reviewPriority(
  item: SynthesizeDailyMailRequestV1["items"][number],
  props: EmailDashboardSurfacePropsV1,
) {
  const thread = props.threads.find((candidate) => candidate.threadId === item.threadId);
  if (!thread) return 0;
  const ambiguity = thread.projectId === "other" || thread.outcomeKind === "unsure" ? 10_000 : 0;
  return ambiguity + thread.priorityScore;
}

function isQwenReviewCandidate(
  item: SynthesizeDailyMailRequestV1["items"][number],
  props: EmailDashboardSurfacePropsV1,
) {
  const thread = props.threads.find((candidate) => candidate.threadId === item.threadId);
  return Boolean(thread && (
    thread.projectId === "other"
    || thread.outcomeKind === "unsure"
    || thread.assessmentStatus === "needs_review"
    || thread.assessmentStatus === "unavailable"
  ));
}

function withSynthesisFailure(
  props: EmailDashboardSurfacePropsV1,
  status: EmailDashboardCommandCenterV1["synthesis"]["status"],
  warnings: string[],
  attempted: boolean,
) {
  const commandCenter = props.presentation.commandCenter;
  if (!commandCenter) return props;
  return {
    ...props,
    presentation: {
      mode: "command_center" as const,
      commandCenter: {
        ...commandCenter,
        synthesis: {
          status,
          provider: attempted ? "ollama" as const : null,
          model: attempted ? DAILY_MAIL_SYNTHESIS_MODEL_ID : null,
          warnings: unique([...commandCenter.synthesis.warnings, ...warnings]),
        },
      },
    },
  };
}

function validateSegmentRefs(
  refs: string[],
  allowedThreadIds: Set<string>,
  prepared: PreparedDailyMailSynthesisV1,
) {
  if (!refs.length || new Set(refs).size !== refs.length) {
    throw new Error("Local synthesis evidence references must be non-empty and unique.");
  }
  for (const ref of refs) {
    const owner = prepared.segmentOwnerById.get(ref);
    if (!owner || !allowedThreadIds.has(owner) || !prepared.evidenceIdBySegmentId.has(ref)) {
      throw new Error(`Local synthesis referenced unowned Mail evidence ${ref}.`);
    }
  }
}

function isActionCandidate(thread: EmailDashboardSurfacePropsV1["threads"][number]) {
  return thread.laneId === "attention_now"
    || thread.priorityScore >= 90
    || thread.assessmentStatus === "unavailable";
}

function boundedSegmentText(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_SEGMENT_CHARS);
}

function evidencePriority(label: string) {
  if (label === "subject") return 0;
  if (label === "sender") return 1;
  if (label === "body") return 2;
  return 3;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}
