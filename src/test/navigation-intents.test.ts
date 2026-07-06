import { describe, expect, it } from "vitest";
import { matchNavigationIntent } from "@/local-context/navigation-intents";

describe("navigation intents", () => {
  it("routes settings phrases", () => {
    expect(matchNavigationIntent("open settings")).toBe("settings");
    expect(matchNavigationIntent("Settings")).toBe("settings");
    expect(matchNavigationIntent("go to settings")).toBe("settings");
    expect(matchNavigationIntent("  show settings  ")).toBe("settings");
  });

  it("routes context map phrases", () => {
    expect(matchNavigationIntent("open context map")).toBe("context-map");
    expect(matchNavigationIntent("set up my context")).toBe("context-map");
    expect(matchNavigationIntent("setup my context")).toBe("context-map");
    expect(matchNavigationIntent("show my sources")).toBe("context-map");
    expect(matchNavigationIntent("show sources")).toBe("context-map");
  });

  it("never claims work commands", () => {
    expect(matchNavigationIntent("what's on my calendar today")).toBeNull();
    expect(matchNavigationIntent("show recent emails")).toBeNull();
    expect(matchNavigationIntent("find my files from this week")).toBeNull();
    expect(matchNavigationIntent("change the settings of my reminder")).toBeNull();
    expect(matchNavigationIntent("what changed since yesterday")).toBeNull();
    expect(matchNavigationIntent("")).toBeNull();
  });
});
