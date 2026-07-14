import {
  PROJECT_CATCHUP_SCHEMA_VERSION,
  type EvidencePackageV1,
  type ProjectCatchUpRequestV1,
} from "@/project-catchup/contracts";
import {
  createProjectCatchUpSurfaceIds,
  normalizeProjectTopicKey,
} from "@/project-catchup/surface-ids";

export const FICTIONAL_DEMO_NOW_MS = Date.parse("2026-07-14T10:00:00.000Z");
export const FICTIONAL_DEMO_TOPIC = "Demo Project";
export const FICTIONAL_DEMO_TOPIC_KEY = normalizeProjectTopicKey(FICTIONAL_DEMO_TOPIC);

const surfaceIds = createProjectCatchUpSurfaceIds(FICTIONAL_DEMO_TOPIC);
const requestId = `${surfaceIds.brief}:request:${Date.parse("2026-07-14T00:00:00.000Z")}:${FICTIONAL_DEMO_NOW_MS}`;

export const FICTIONAL_DEMO_REQUEST: ProjectCatchUpRequestV1 = {
  schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
  requestId,
  mode: "demo",
  synthetic: true,
  rawUtterance: "Catch me up on Demo Project from today, identify what changed and what needs my decision, then draft the response.",
  topic: {
    label: FICTIONAL_DEMO_TOPIC,
    key: FICTIONAL_DEMO_TOPIC_KEY,
  },
  timeWindow: {
    kind: "relative",
    startMs: Date.parse("2026-07-14T00:00:00.000Z"),
    endMs: FICTIONAL_DEMO_NOW_MS,
    label: "today",
  },
  requestedSections: ["changes", "conflicts", "decisions", "missing_evidence", "next_action"],
  actionProposals: [
    {
      schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
      id: `${surfaceIds.reply}:proposal`,
      kind: "draft_reply",
      label: `Draft a response for ${FICTIONAL_DEMO_TOPIC}`,
      sourceText: "draft the response",
      status: "proposed",
      requiresApproval: false,
      payload: {
        purpose: "project_response",
      },
    },
  ],
  surfaceIds,
};

export const FICTIONAL_DEMO_EVIDENCE: EvidencePackageV1 = {
  schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
  requestId,
  mode: "demo",
  synthetic: true,
  scenarioLabel: "Fictional demonstration data. No user context was read.",
  topic: FICTIONAL_DEMO_REQUEST.topic,
  timeWindow: FICTIONAL_DEMO_REQUEST.timeWindow,
  collectedAtMs: FICTIONAL_DEMO_NOW_MS,
  coverage: [
    { kind: "mail", status: "available", itemCount: 2, detail: "Synthetic mail fixture" },
    { kind: "calendar", status: "available", itemCount: 1, detail: "Synthetic calendar fixture" },
    { kind: "file", status: "available", itemCount: 1, detail: "Synthetic file fixture" },
    { kind: "browser", status: "available", itemCount: 1, detail: "Synthetic browser fixture" },
  ],
  items: [
    {
      schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
      id: "evidence:demo-project:mail:launch-date",
      sourceId: "fixture:mail:launch-date",
      kind: "mail",
      synthetic: true,
      title: "Launch date confirmation requested",
      actor: "release-lead@example.test",
      timestampMs: Date.parse("2026-07-14T07:20:00.000Z"),
      excerpt: "Please confirm whether the launch remains Friday, July 17. A decision is needed today.",
      uri: "fixture://demo-project/mail/launch-date",
      facts: [
        {
          id: "fact:mail:target-launch-date",
          key: "target_launch_date",
          value: "Friday, July 17, 2026",
          normalizedValue: "2026-07-17",
          valueType: "date",
        },
      ],
      signals: ["changed", "decision_requested", "reply_expected"],
    },
    {
      schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
      id: "evidence:demo-project:mail:legal-review",
      sourceId: "fixture:mail:legal-review",
      kind: "mail",
      synthetic: true,
      title: "Legal review still pending",
      actor: "operations@example.test",
      timestampMs: Date.parse("2026-07-14T08:10:00.000Z"),
      excerpt: "Legal was asked to confirm the final wording, but no response has arrived yet.",
      uri: "fixture://demo-project/mail/legal-review",
      facts: [
        {
          id: "fact:mail:legal-status",
          key: "legal_review_status",
          value: "Pending response",
          normalizedValue: "pending",
          valueType: "status",
        },
      ],
      signals: ["unresolved", "reply_expected"],
    },
    {
      schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
      id: "evidence:demo-project:calendar:readiness-review",
      sourceId: "fixture:calendar:readiness-review",
      kind: "calendar",
      synthetic: true,
      title: "Launch readiness review",
      actor: "Demo team",
      timestampMs: Date.parse("2026-07-14T09:00:00.000Z"),
      excerpt: "Decision owner must confirm the launch date and final market scope during the review.",
      uri: "fixture://demo-project/calendar/readiness-review",
      facts: [
        {
          id: "fact:calendar:decision-status",
          key: "launch_date_decision",
          value: "Decision required",
          normalizedValue: "required",
          valueType: "status",
        },
      ],
      signals: ["decision_requested"],
    },
    {
      schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
      id: "evidence:demo-project:file:launch-plan",
      sourceId: "fixture:file:launch-plan",
      kind: "file",
      synthetic: true,
      title: "Launch plan.md",
      actor: "Demo planning team",
      timestampMs: Date.parse("2026-07-14T06:45:00.000Z"),
      excerpt: "Current plan lists Monday, July 20 as the target launch date.",
      uri: "fixture://demo-project/files/launch-plan.md",
      facts: [
        {
          id: "fact:file:target-launch-date",
          key: "target_launch_date",
          value: "Monday, July 20, 2026",
          normalizedValue: "2026-07-20",
          valueType: "date",
        },
      ],
      signals: ["changed"],
    },
    {
      schemaVersion: PROJECT_CATCHUP_SCHEMA_VERSION,
      id: "evidence:demo-project:browser:vendor-status",
      sourceId: "fixture:browser:vendor-status",
      kind: "browser",
      synthetic: true,
      title: "Vendor delivery status",
      actor: "vendor.example.test",
      timestampMs: Date.parse("2026-07-14T08:40:00.000Z"),
      excerpt: "The final launch assets are expected to be ready on Thursday, July 16.",
      uri: "https://vendor.example.test/demo-project/status",
      facts: [
        {
          id: "fact:browser:asset-delivery-date",
          key: "asset_delivery_date",
          value: "Thursday, July 16, 2026",
          normalizedValue: "2026-07-16",
          valueType: "date",
        },
      ],
      signals: ["changed"],
    },
  ],
  warnings: ["All records in this scenario are synthetic and exist only for deterministic judge mode."],
};
