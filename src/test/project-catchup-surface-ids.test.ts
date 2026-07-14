import { describe, expect, it } from "vitest";
import {
  createProjectCatchUpSurfaceIds,
  normalizeProjectTopicKey,
} from "@/project-catchup/surface-ids";

describe("Project Catch-up stable surface ids", () => {
  it("normalizes a topic into a deterministic key", () => {
    expect(normalizeProjectTopicKey("  Démø Project  ")).toMatch(/^dem-project--[a-f0-9]+$/);
    expect(normalizeProjectTopicKey("***")).toBe("untitled-project--2a2a2a");
  });

  it("returns stable, unique semantic ids for every surface role", () => {
    const first = createProjectCatchUpSurfaceIds("Demo Project");
    const second = createProjectCatchUpSurfaceIds("Demo Project");

    expect(first).toEqual(second);
    const topicKey = normalizeProjectTopicKey("Demo Project");
    expect(first).toEqual({
      sources: `project:${topicKey}:sources`,
      brief: `project:${topicKey}:brief`,
      reply: `project:${topicKey}:reply`,
      approval: `project:${topicKey}:approval`,
      receipt: `project:${topicKey}:receipt`,
    });
    expect(new Set(Object.values(first)).size).toBe(Object.values(first).length);
  });

  it("keeps different project topics separate", () => {
    expect(createProjectCatchUpSurfaceIds("Demo Project")).not.toEqual(
      createProjectCatchUpSurfaceIds("Sample Project"),
    );
  });

  it("keeps non-Latin and punctuation-distinct topics separate", () => {
    expect(normalizeProjectTopicKey("Проект Альфа")).not.toBe(
      normalizeProjectTopicKey("Проект Бета"),
    );
    expect(normalizeProjectTopicKey("Project A-B")).not.toBe(
      normalizeProjectTopicKey("Project A B"),
    );
  });
});
