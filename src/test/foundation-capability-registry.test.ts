import { describe, expect, it } from "vitest";
import { localCapabilityRegistry, mergeCapabilityDiagnostics } from "@/local-context/capability-registry";
import type { CapabilityDiagnostic } from "@/types/context";
import { routeFoundationCommand } from "@/local-context/work-command-router";

describe("foundation capability registry", () => {
  it("contains Apple, local files, and scaffolded Google capabilities", () => {
    expect(Object.keys(localCapabilityRegistry)).toEqual([
      "apple.mail",
      "apple.calendar",
      "apple.reminders",
      "apple.notes",
      "apple.contacts",
      "local.files",
      "gmail",
      "google.calendar",
      "google.drive",
    ]);
    expect(localCapabilityRegistry.gmail.status).toBe("needs-configuration");
    expect(localCapabilityRegistry["google.calendar"].status).toBe("needs-configuration");
    expect(localCapabilityRegistry["local.files"].status).toBe("available");
  });

  it("maps runtime diagnostics onto typed registry statuses", () => {
    const diagnostics: CapabilityDiagnostic[] = [
      {
        id: "apple.mail",
        label: "Apple Mail",
        provider: "Mail AppleScript adapter",
        status: "needs-permission",
        supportedOperations: ["read", "list"],
        lastCheckedAt: 123,
        lastError: "Not authorized",
        permissionInstructions: "Allow Automation.",
        testCommandExamples: ["show recent emails"],
        works: [],
        doesNotWork: ["permission check failed"],
      },
    ];
    const merged = mergeCapabilityDiagnostics(diagnostics);
    expect(merged.find((capability) => capability.id === "apple.mail")?.lastError).toBe("Not authorized");
    expect(merged.find((capability) => capability.id === "google.drive")?.status).toBe("needs-configuration");
  });

  it("keeps the advertised Apple Mail search operation tied to a realized route", () => {
    expect(localCapabilityRegistry["apple.mail"].supportedOperations).toContain("search");
    expect(routeFoundationCommand("find email about Samas")).toMatchObject({
      kind: "search_mail",
      adapter: "scan_mail_page",
      requiresApproval: false,
      payload: { query: "Samas" },
    });
  });
});
