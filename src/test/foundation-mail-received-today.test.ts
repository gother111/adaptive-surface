import { describe, expect, it } from "vitest";
import { routeFoundationCommand } from "@/local-context/work-command-router";

const NOW = new Date(2026, 6, 11, 14, 30, 0, 0);
const TODAY_START_SECONDS = Math.floor(
  new Date(2026, 6, 11, 0, 0, 0, 0).getTime() / 1_000,
);
const TODAY_END_SECONDS = Math.floor(
  new Date(2026, 6, 12, 0, 0, 0, 0).getTime() / 1_000,
);
const YESTERDAY_START_SECONDS = Math.floor(
  new Date(2026, 6, 10, 0, 0, 0, 0).getTime() / 1_000,
);

describe("received-today Mail topic routing", () => {
  it("preserves the job-search topic and today window for the exact user request", () => {
    expect(
      routeFoundationCommand(
        "Any emails regarding my job applications today?",
        NOW,
      ),
    ).toMatchObject({
      kind: "search_mail",
      surfaceKind: "email_list",
      adapter: "scan_mail_page",
      requiresApproval: false,
      payload: {
        topic: "job_search",
        sinceReceivedAtSeconds: TODAY_START_SECONDS,
        beforeReceivedAtSeconds: TODAY_END_SECONDS,
        windowLabel: "today",
        mailboxRoles: ["inbox", "junk", "trash", "archive", "other"],
        excludeSent: true,
        reasonCode: "mail_topic_received_window",
      },
    });
  });

  it.each([
    "Did I get any job application emails today?",
    "Anything from recruiters in my emails today?",
    "Any interview emails today?",
  ])("routes a natural paraphrase without requiring a literal subject keyword: %s", (utterance) => {
    expect(routeFoundationCommand(utterance, NOW)).toMatchObject({
      kind: "search_mail",
      payload: {
        topic: "job_search",
        sinceReceivedAtSeconds: TODAY_START_SECONDS,
        beforeReceivedAtSeconds: TODAY_END_SECONDS,
        windowLabel: "today",
        excludeSent: true,
      },
    });
  });

  it("routes the same semantic search over an exact yesterday window", () => {
    expect(
      routeFoundationCommand(
        "Any emails regarding my job applications yesterday?",
        NOW,
      ),
    ).toMatchObject({
      kind: "search_mail",
      surfaceKind: "email_list",
      adapter: "scan_mail_page",
      requiresApproval: false,
      payload: {
        topic: "job_search",
        sinceReceivedAtSeconds: YESTERDAY_START_SECONDS,
        beforeReceivedAtSeconds: TODAY_START_SECONDS,
        windowLabel: "yesterday",
        mailboxRoles: ["inbox", "junk", "trash", "archive", "other"],
        excludeSent: true,
        reasonCode: "mail_topic_received_window",
      },
    });
  });

  it("names an unsupported Mail window instead of falling into the generic error", () => {
    expect(
      routeFoundationCommand("Search my mails for Samas last week", NOW),
    ).toMatchObject({
      kind: "unsupported_local_context",
      adapter: "mail_intent_guard",
      payload: {
        matchedScope: "last week",
        reasonCode: "mail_search_unsupported_time_scope",
      },
    });
  });
});
