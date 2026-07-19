import { describe, expect, it } from "vitest";
import {
  applyPack,
  contextPacks,
  createContextPackStats,
  requiredPermissionLevelForSource,
  sourceBelongsToPack,
  type ContextPackId,
} from "@/context-fabric/context-packs";
import { PermissionLevel, type ContextSource } from "@/context-fabric/types";

function source(overrides: Partial<ContextSource>): ContextSource {
  return {
    id: "fixture",
    adapter: "app",
    label: "Fixture",
    kind: "app",
    rootUri: null,
    detectedAt: 1,
    health: "available",
    config: {},
    ...overrides,
  };
}

function recipeSource({
  id,
  label,
  adapter,
  kind,
  recommendedPack,
}: {
  id: string;
  label: string;
  adapter: string;
  kind: string;
  recommendedPack: string;
}) {
  return source({
    id,
    label,
    kind,
    config: {
      connectorRecipe: {
        adapter,
        kind,
        recommendedPack,
        recommendedConnector: "fixture connector",
      },
    },
  });
}

function packIdsFor(item: ContextSource): ContextPackId[] {
  return contextPacks.filter((pack) => pack.matcher(item)).map((pack) => pack.id);
}

function pack(id: ContextPackId) {
  const found = contextPacks.find((item) => item.id === id);
  if (!found) {
    throw new Error(`missing pack ${id}`);
  }
  return found;
}

describe("context packs", () => {
  it("matches detector recipe sources to the correct packs", () => {
    const chrome = recipeSource({
      id: "app:com.google.Chrome",
      label: "Google Chrome",
      adapter: "browser.chrome",
      kind: "browser",
      recommendedPack: "Web Work",
    });
    const documents = recipeSource({
      id: "finder:~/Documents",
      label: "Documents",
      adapter: "files.finder",
      kind: "local",
      recommendedPack: "Essential Local",
    });
    const calendar = recipeSource({
      id: "app:com.apple.iCal",
      label: "Calendar",
      adapter: "calendar.eventkit",
      kind: "app",
      recommendedPack: "Event Memory",
    });
    const notion = recipeSource({
      id: "app:notion.id",
      label: "Notion",
      adapter: "workspace.notion",
      kind: "app",
      recommendedPack: "Current Work",
    });

    expect(packIdsFor(chrome)).toEqual(["web-work-context"]);
    expect(packIdsFor(documents)).toEqual(["essential-local-context"]);
    expect(packIdsFor(calendar)).toEqual(["event-memory"]);
    expect(packIdsFor(notion)).toEqual(["current-work-context"]);
  });

  it("falls back to kind and adapter when connectorRecipe is missing", () => {
    expect(sourceBelongsToPack(source({ adapter: "finder", kind: "local" }), "essential-local-context")).toBe(true);
    expect(sourceBelongsToPack(source({ label: "Safari", kind: "browser" }), "web-work-context")).toBe(true);
    expect(sourceBelongsToPack(source({ label: "Slack", kind: "app" }), "communication-context")).toBe(true);
  });

  it("keeps ordinary file and browser sources at Level 1 Metadata", () => {
    const browser = recipeSource({
      id: "app:com.google.Chrome",
      label: "Google Chrome",
      adapter: "browser.chrome",
      kind: "browser",
      recommendedPack: "Web Work",
    });
    const requests = applyPack(pack("essential-local-context"), [
      recipeSource({
        id: "finder:~/Desktop",
        label: "Desktop",
        adapter: "files.finder",
        kind: "local",
        recommendedPack: "Essential Local",
      }),
      recipeSource({
        id: "finder:~/Downloads",
        label: "Downloads",
        adapter: "files.finder",
        kind: "local",
        recommendedPack: "Essential Local",
      }),
    ]);

    expect(requests).toHaveLength(2);
    expect(requests.every((request) => request.level === PermissionLevel.Metadata)).toBe(true);
    expect(requests.every((request) => request.grantedVia === "onboarding-pack")).toBe(true);
    expect(requests.map((request) => request.scope)).toEqual([
      { pack: "essential-local-context" },
      { pack: "essential-local-context" },
    ]);
    expect(requiredPermissionLevelForSource(browser)).toBe(PermissionLevel.Metadata);
  });

  it("requires explicit Level 2 Preview grants for EventKit Calendar and PhotoKit", () => {
    const calendar = recipeSource({
      id: "app:com.apple.iCal",
      label: "Calendar",
      adapter: "calendar.eventkit",
      kind: "app",
      recommendedPack: "Event Memory",
    });
    const photos = recipeSource({
      id: "app:com.apple.Photos",
      label: "Photos",
      adapter: "photos.photokit",
      kind: "app",
      recommendedPack: "Event Memory",
    });

    expect(requiredPermissionLevelForSource(calendar)).toBe(PermissionLevel.Preview);
    expect(requiredPermissionLevelForSource(photos)).toBe(PermissionLevel.Preview);
    expect(applyPack(pack("event-memory"), [calendar, photos])).toEqual([
      expect.objectContaining({ sourceId: calendar.id, level: PermissionLevel.Preview }),
      expect.objectContaining({ sourceId: photos.id, level: PermissionLevel.Preview }),
    ]);
  });

  it("keeps existing Event Memory Metadata grants eligible for an explicit upgrade", () => {
    const calendar = recipeSource({
      id: "app:com.apple.iCal",
      label: "Calendar",
      adapter: "calendar.eventkit",
      kind: "app",
      recommendedPack: "Event Memory",
    });
    const photos = recipeSource({
      id: "app:com.apple.Photos",
      label: "Photos",
      adapter: "photos.photokit",
      kind: "app",
      recommendedPack: "Event Memory",
    });

    const stats = createContextPackStats(pack("event-memory"), [
      { source: calendar, effectiveLevel: PermissionLevel.Metadata, status: "granted", recommendedNextStep: "" },
      { source: photos, effectiveLevel: PermissionLevel.Preview, status: "granted", recommendedNextStep: "" },
    ]);

    expect(stats).toMatchObject({
      matchedSourceCount: 2,
      grantedSourceCount: 1,
      eligibleSourceCount: 1,
      requiredPermissionLevel: PermissionLevel.Preview,
    });
  });

  it("does not emit grants for the Communication pack", () => {
    const mail = recipeSource({
      id: "app:com.apple.mail",
      label: "Apple Mail",
      adapter: "mail.apple",
      kind: "app",
      recommendedPack: "Communication",
    });

    expect(pack("communication-context").matcher(mail)).toBe(true);
    expect(applyPack(pack("communication-context"), [mail])).toEqual([]);
  });
});
