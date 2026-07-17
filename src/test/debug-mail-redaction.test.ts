import { describe, expect, it } from "vitest";
import { redactAppleMailDebugValue } from "@/components/debug/debug-redaction";

describe("Debug HUD Mail redaction", () => {
  it("keeps dashboard accounting but removes private Mail content", () => {
    const value = {
      surfaces: [{
        id: "mail",
        kind: "email_dashboard",
        props: {
          schema: "seemless.email_dashboard.v1",
          dashboardId: "daily",
          revision: 1,
          status: "complete",
          scope: { accountIds: ["private-account"], mailboxRoles: ["inbox"], localDate: "2026-07-15" },
          coverage: { discovered: 1, analyzed: 1, unavailable: 0, explicitlyExcluded: 0, failed: 0, mailboxes: [{}], accountRoles: [{}], errors: [] },
          presentation: { mode: "command_center", commandCenter: { categories: [{}], actionGroups: [{ label: "Send password" }], duplicateGroups: [], synthesis: { status: "used" } } },
          threads: [{ subject: "Private interview invitation", participants: ["person@example.test"] }],
          evidence: [{ excerpt: "secret body text" }],
          provenance: { source: "apple_mail", writesToMailbox: false },
        },
      }],
    };

    const serialized = JSON.stringify(redactAppleMailDebugValue(value));

    expect(serialized).toContain("privateAppleMailContent");
    expect(serialized).toContain("threadCount");
    expect(serialized).not.toContain("Private interview invitation");
    expect(serialized).not.toContain("person@example.test");
    expect(serialized).not.toContain("secret body text");
    expect(serialized).not.toContain("Send password");
    expect(serialized).not.toContain("private-account");
  });
});
