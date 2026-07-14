import {
  resolveSpokenDateTime,
  resolveSpokenDateWindow,
  type ResolvedDateWindow,
} from "@/lib/spoken-datetime";
import {
  PROJECT_CATCHUP_SCHEMA_VERSION,
  type ActionProposalV1,
  type ProjectCatchUpExecutionContextV1,
  type ProjectCatchUpMode,
  type ProjectCatchUpRequestV1,
  type ProjectCatchUpSection,
} from "@/project-catchup/contracts";
import {
  createProjectCatchUpSurfaceIds,
  normalizeProjectTopicKey,
} from "@/project-catchup/surface-ids";

const REQUESTED_SECTIONS: ProjectCatchUpSection[] = [
  "changes",
  "conflicts",
  "decisions",
  "missing_evidence",
  "next_action",
];

const PROJECT_CATCHUP_START_RE =
  /^(?:please\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:catch\s+me\s+up\s+(?:on|about)|what\s+changed\s+(?:on|in|with|for))\s+(.+)$/i;

const TOPIC_BOUNDARY_RE =
  /(?:[,;]|\b(?:from|since|during)\s+(?:today|yesterday|this\s+week|last\s+week|this\s+morning|this\s+afternoon|this\s+evening)\b|\b(?:today|yesterday|this\s+week|last\s+week)\b|\b(?:and\s+then|then)\b|\b(?:and\s+)?(?:draft|write|compose|remind)\b|\b(?:identify|show|tell|explain)\b|\bwhat\s+(?:changed|needs|requires)\b)/i;

const GENERIC_TOPICS = new Set([
  "all",
  "all my work",
  "calendar",
  "documents",
  "email",
  "emails",
  "everything",
  "files",
  "gmail",
  "google calendar",
  "google drive",
  "inbox",
  "mail",
  "my work",
  "recent changes",
  "the project",
  "work",
]);

export function parseProjectCatchUpIntent(
  utterance: string,
  now: Date = new Date(),
  mode: ProjectCatchUpMode = "demo",
): ProjectCatchUpRequestV1 | null {
  const catchUpMatch = utterance.trim().match(PROJECT_CATCHUP_START_RE);
  if (!catchUpMatch?.[1]) {
    return null;
  }

  const resolvedWindow = resolveProjectCatchUpTimeWindow(utterance, now);
  const topicLabel = extractExplicitProjectTopic(catchUpMatch[1], resolvedWindow.matched);
  if (!topicLabel) {
    return null;
  }

  const topicKey = normalizeProjectTopicKey(topicLabel);
  const surfaceIds = createProjectCatchUpSurfaceIds(topicLabel);
  const startMs = resolvedWindow.start;
  const endMs = resolvedWindow.end;

  const actionProposals = extractActionProposals(utterance, topicLabel, surfaceIds, now);
  const executionContext: ProjectCatchUpExecutionContextV1 = mode === "demo"
    ? { mode: "demo", synthetic: true }
    : { mode: "live", synthetic: false };

  return {
    schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
    requestId: `${surfaceIds.brief}:request:${startMs}:${endMs}`,
    ...executionContext,
    rawUtterance: utterance,
    topic: {
      label: topicLabel,
      key: topicKey,
    },
    timeWindow: {
      kind: resolvedWindow.kind,
      startMs,
      endMs,
      label: resolvedWindow.label,
    },
    requestedSections: [...REQUESTED_SECTIONS],
    actionProposals,
    surfaceIds,
  };
}

function extractExplicitProjectTopic(candidateText: string, matchedTime: string): string | null {
  const candidate = removeMatchedTime(candidateText.trim(), matchedTime);
  const boundaryIndex = candidate.search(TOPIC_BOUNDARY_RE);
  const topic = (boundaryIndex >= 0 ? candidate.slice(0, boundaryIndex) : candidate)
    .replace(/[?.!]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const normalizedTopic = topic.toLowerCase();
  const unownedTopic = normalizedTopic.replace(/^(?:my|the)\s+/, "");

  if (
    !topic ||
    topic.length < 3 ||
    topic.length > 120 ||
    GENERIC_TOPICS.has(normalizedTopic) ||
    GENERIC_TOPICS.has(unownedTopic)
  ) {
    return null;
  }

  return topic;
}

function resolveProjectCatchUpTimeWindow(utterance: string, now: Date): ResolvedDateWindow {
  const resolved = resolveSpokenDateWindow(utterance, now);

  if (!resolved || /\bsince\s+yesterday\b/i.test(utterance)) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
    return {
      kind: "relative",
      start: start.getTime(),
      end: now.getTime(),
      label: "yesterday",
      matched: /\bsince\s+yesterday\b/i.test(utterance) ? "since yesterday" : "",
    };
  }

  if (resolved.label === "today") {
    return { ...resolved, end: now.getTime() };
  }

  return resolved;
}

function removeMatchedTime(candidate: string, matchedTime: string): string {
  if (!matchedTime) {
    return candidate;
  }

  const matchedIncludesPreposition = /^(?:from|since|during|in)\b/i.test(matchedTime);
  const optionalPreposition = matchedIncludesPreposition
    ? ""
    : "(?:(?:from|since|during|in)\\s+)?";
  const pattern = new RegExp(
    `\\b${optionalPreposition}${escapeRegExp(matchedTime)}\\b`,
    "i",
  );

  return candidate.replace(pattern, " ").replace(/\s+/g, " ").trim();
}

function extractActionProposals(
  utterance: string,
  topicLabel: string,
  surfaceIds: ReturnType<typeof createProjectCatchUpSurfaceIds>,
  now: Date,
): ActionProposalV1[] {
  const candidates: Array<{ index: number; proposal: ActionProposalV1 }> = [];
  const draftMatch = utterance.match(/\b(?:draft|write|compose)\s+(?:the\s+|a\s+)?(?:reply|response|email|message)\b/i);

  if (draftMatch && typeof draftMatch.index === "number") {
    candidates.push({
      index: draftMatch.index,
      proposal: {
        schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
        id: `${surfaceIds.reply}:proposal`,
        kind: "draft_reply",
        label: `Draft a response for ${topicLabel}`,
        sourceText: draftMatch[0],
        status: "proposed",
        requiresApproval: false,
        payload: {
          purpose: "project_response",
        },
      },
    });
  }

  const reminderMatch = utterance.match(/\b(?:remind\s+me\b[^,;]*|(?:add|create|set)\s+(?:a\s+)?reminder\b[^,;]*)/i);
  if (reminderMatch && typeof reminderMatch.index === "number") {
    const resolved = resolveSpokenDateTime(reminderMatch[0], now);
    candidates.push({
      index: reminderMatch.index,
      proposal: {
        schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
        id: `${surfaceIds.approval}:reminder-proposal`,
        kind: "create_reminder",
        label: `Follow up on ${topicLabel}`,
        sourceText: reminderMatch[0],
        status: "proposed",
        requiresApproval: true,
        payload: {
          title: `Follow up on ${topicLabel}`,
          dueAt: resolved?.value ?? null,
          timingText: resolved?.matched ?? null,
        },
      },
    });
  }

  return candidates
    .sort((left, right) => left.index - right.index)
    .map((candidate) => candidate.proposal);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
