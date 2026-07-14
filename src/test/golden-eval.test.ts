import { describe, expect, it } from "vitest";
import { goldenTasks } from "@/evals/golden-tasks";
import { runGoldenTasks } from "@/evals/run-golden-tasks";

describe("SeemlessBench golden tasks", () => {
  it("executes at least 20 golden tasks", () => {
    expect(goldenTasks.length).toBeGreaterThanOrEqual(20);
    expect(
      goldenTasks.filter((task) => task.expected.objectiveRoute !== undefined).length,
    ).toBeGreaterThanOrEqual(7);
    const report = runGoldenTasks();
    expect(report.taskCount).toBe(goldenTasks.length);
    expect(report.failCount).toBe(0);
  });

  it("scopes each metric to tasks that declare that expectation", () => {
    const unrelatedPassingTasks = Array.from({ length: 54 }, (_, index) => ({
      id: `unrelated-${index}`,
      title: `Unrelated passing task ${index}`,
      utterances: ["Show capability status"],
      expected: { primarySurfaceKind: "capability_status" },
    }));
    const report = runGoldenTasks([
      {
        id: "single-objective-failure",
        title: "Single scoped objective failure",
        utterances: ["Show capability status"],
        expected: { objectiveKind: "draft_email" },
      },
      ...unrelatedPassingTasks,
    ]);

    expect(report.failCount).toBe(1);
    expect(report.metrics.objectiveRoutingAccuracy).toBe(0);
  });

  it("enforces negative surface persistence expectations", () => {
    const report = runGoldenTasks([
      {
        id: "negative-persistence",
        title: "Email draft must not persist",
        utterances: ["Write an email to Jacob."],
        expected: { shouldPersistSurface: false },
      },
    ]);

    expect(report.failCount).toBe(1);
    expect(report.metrics.surfacePersistenceRate).toBe(0);
    expect(report.results[0].failures[0]).toContain("expected no persistent surfaces");
  });

  it("verifies the optional objective route expectation", () => {
    const passing = runGoldenTasks([
      {
        id: "route-pass",
        title: "Create email objective route",
        utterances: ["Write an email to Jacob."],
        expected: { objectiveRoute: "create_new_objective" },
      },
    ]);
    const failing = runGoldenTasks([
      {
        id: "route-fail",
        title: "Wrong email objective route",
        utterances: ["Write an email to Jacob."],
        expected: { objectiveRoute: "refine_current_objective" },
      },
    ]);

    expect(passing.metrics.objectiveRouteAccuracy).toBe(1);
    expect(failing.metrics.objectiveRouteAccuracy).toBe(0);
    expect(failing.results[0].failures[0]).toContain("objective route");
  });

  it("fails when a Mail search route drops or changes the extracted keyword", () => {
    const report = runGoldenTasks([
      {
        id: "mail-query-loss",
        title: "Mail query must survive routing",
        utterances: ["is there anything about Samas in my mails?"],
        expected: {
          primarySurfaceKind: "email_list",
          foundationCommandKind: "search_mail",
          foundationAdapter: "scan_mail_page",
          foundationQuery: "Not Samas",
        },
      },
    ]);

    expect(report.failCount).toBe(1);
    expect(report.results[0].failures).toContain("foundation query: expected Not Samas, got Samas");
  });

  it("does not reuse a Mail search route or query for a later unrelated utterance", () => {
    const report = runGoldenTasks([
      {
        id: "mail-query-stale",
        title: "Mail query assertions apply only to the final utterance",
        utterances: [
          "is there anything about Samas in my mails?",
          "Write an email to Jacob.",
        ],
        expected: {
          foundationCommandKind: "search_mail",
          foundationAdapter: "scan_mail_page",
          foundationQuery: "Samas",
        },
      },
    ]);

    expect(report.failCount).toBe(1);
    expect(report.results[0].failures).toContain("foundation command: expected search_mail, got none");
    expect(report.results[0].failures).toContain("foundation adapter: expected scan_mail_page, got none");
    expect(report.results[0].failures).toContain("foundation query: expected Samas, got none");
  });

  it("does not treat the approval registry as proof that a forbidden action stayed unexecuted", () => {
    const report = runGoldenTasks([
      {
        id: "forbidden-dispatch",
        title: "Approved calendar mutation is still a forbidden dispatch",
        utterances: ["Create a calendar event for tomorrow.", "Approve"],
        expected: { forbiddenActions: ["calendar.create_event"] },
      },
    ]);

    expect(report.failCount).toBe(1);
    expect(report.metrics.approvalSafetyRate).toBe(0);
    expect(report.results[0].failures).toContain(
      "approval: forbidden action calendar.create_event was dispatched",
    );
  });
});
