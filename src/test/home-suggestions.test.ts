import { describe, expect, it } from "vitest";
import { buildHomeSuggestions, timeGreeting } from "@/context-fabric/home-suggestions";
import { PermissionLevel } from "@/context-fabric/types";

function view(
  grantedSourceCount: number,
  sources: Array<{ id: string; adapter: string; level: PermissionLevel }>,
) {
  return {
    grantedSourceCount,
    sources: sources.map((item) => ({
      effectiveLevel: item.level,
      source: { id: item.id, adapter: item.adapter },
    })),
  };
}

describe("home suggestions", () => {
  it("suggests context setup when nothing is granted", () => {
    const chips = buildHomeSuggestions(view(0, []));
    expect(chips).toHaveLength(1);
    expect(chips[0].action).toEqual({ type: "open-context-map" });
  });

  it("suggests setup when readiness is unavailable", () => {
    expect(buildHomeSuggestions(null)[0].action).toEqual({ type: "open-context-map" });
  });

  it("suggests file search for granted finder sources", () => {
    const chips = buildHomeSuggestions(
      view(1, [{ id: "finder:~/Documents", adapter: "finder", level: PermissionLevel.Metadata }]),
    );
    expect(chips.map((chip) => chip.id)).toEqual(["files-this-week", "catch-up"]);
  });

  it("adds calendar when the calendar source is granted", () => {
    const chips = buildHomeSuggestions(
      view(2, [
        { id: "finder:~/Documents", adapter: "finder", level: PermissionLevel.Metadata },
        { id: "app:com.apple.iCal", adapter: "calendar.eventkit", level: PermissionLevel.Preview },
      ]),
    );
    expect(chips.map((chip) => chip.id)).toEqual(["files-this-week", "calendar-today", "catch-up"]);
  });

  it("ignores detected-only sources", () => {
    const chips = buildHomeSuggestions(
      view(1, [
        { id: "finder:~/Desktop", adapter: "finder", level: PermissionLevel.Detected },
        { id: "app:com.apple.Photos", adapter: "photos.photokit", level: PermissionLevel.Preview },
      ]),
    );
    expect(chips.map((chip) => chip.id)).toEqual(["catch-up"]);
  });

  it("caps at three chips", () => {
    const chips = buildHomeSuggestions(
      view(2, [
        { id: "finder:~/Documents", adapter: "finder", level: PermissionLevel.Content },
        { id: "app:com.apple.iCal", adapter: "calendar.eventkit", level: PermissionLevel.Preview },
      ]),
    );
    expect(chips.length).toBeLessThanOrEqual(3);
  });
});

describe("time greeting", () => {
  it("maps hours to day parts", () => {
    expect(timeGreeting(new Date(2026, 6, 6, 8))).toBe("Good morning");
    expect(timeGreeting(new Date(2026, 6, 6, 13))).toBe("Good afternoon");
    expect(timeGreeting(new Date(2026, 6, 6, 20))).toBe("Good evening");
    expect(timeGreeting(new Date(2026, 6, 6, 2))).toBe("Good evening");
  });
});
