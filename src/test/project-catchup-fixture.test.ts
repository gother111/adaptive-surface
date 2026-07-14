import { describe, expect, it } from "vitest";
import {
  FICTIONAL_DEMO_EVIDENCE,
  FICTIONAL_DEMO_REQUEST,
} from "@/project-catchup/fixtures/fictional-demo-project";
import type { ProjectCatchUpSourceKind } from "@/project-catchup/contracts";

const SOURCE_KINDS: ProjectCatchUpSourceKind[] = ["mail", "calendar", "file", "browser"];

describe("fictional Project Catch-up fixture", () => {
  it("is explicitly synthetic and survives a JSON round trip", () => {
    expect(FICTIONAL_DEMO_REQUEST).toMatchObject({ mode: "demo", synthetic: true });
    expect(FICTIONAL_DEMO_EVIDENCE).toMatchObject({
      mode: "demo",
      synthetic: true,
      scenarioLabel: "Fictional demonstration data. No user context was read.",
    });
    expect(JSON.parse(JSON.stringify(FICTIONAL_DEMO_EVIDENCE))).toEqual(FICTIONAL_DEMO_EVIDENCE);
  });

  it("covers every planned source kind exactly once", () => {
    expect(FICTIONAL_DEMO_EVIDENCE.coverage.map((entry) => entry.kind)).toEqual(SOURCE_KINDS);

    for (const coverage of FICTIONAL_DEMO_EVIDENCE.coverage) {
      const items = FICTIONAL_DEMO_EVIDENCE.items.filter((item) => item.kind === coverage.kind);
      expect(coverage.status).toBe("available");
      expect(coverage.itemCount).toBe(items.length);
      expect(items.length).toBeGreaterThan(0);
    }
  });

  it("uses unique evidence ids and plants a structured contradiction", () => {
    const ids = FICTIONAL_DEMO_EVIDENCE.items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(FICTIONAL_DEMO_EVIDENCE.items.every((item) => item.synthetic)).toBe(true);

    const launchDateFacts = FICTIONAL_DEMO_EVIDENCE.items
      .flatMap((item) => item.facts)
      .filter((fact) => fact.key === "target_launch_date");
    expect(launchDateFacts).toHaveLength(2);
    expect(new Set(launchDateFacts.map((fact) => fact.normalizedValue)).size).toBe(2);
  });

  it("contains no owner path, real account, or prior placeholder project", () => {
    const serialized = JSON.stringify(FICTIONAL_DEMO_EVIDENCE);
    expect(serialized).not.toMatch(/\/Users\//);
    expect(serialized).not.toMatch(/file:\/\/\/Users\//);
    expect(serialized).not.toMatch(/Project Aurora/i);

    const emailActors = FICTIONAL_DEMO_EVIDENCE.items
      .map((item) => item.actor)
      .filter((actor): actor is string => Boolean(actor?.includes("@")));
    expect(emailActors.every((actor) => actor.endsWith("@example.test"))).toBe(true);

    const webUris = FICTIONAL_DEMO_EVIDENCE.items
      .filter((item) => item.kind === "browser")
      .map((item) => item.uri);
    expect(webUris.every((uri) => uri?.startsWith("https://vendor.example.test/"))).toBe(true);
  });
});
