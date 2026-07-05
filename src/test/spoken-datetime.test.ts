import { describe, expect, it } from "vitest";
import { formatLocalDateTime, resolveSpokenDateRange, resolveSpokenDateTime } from "@/lib/spoken-datetime";

// Wednesday 2026-07-01 08:30 local time.
const NOW = new Date(2026, 6, 1, 8, 30, 0, 0);

describe("spoken datetime resolution", () => {
  it("resolves 'tomorrow at 10' to a concrete local time", () => {
    expect(resolveSpokenDateTime("create a reminder tomorrow at 10", NOW)?.value).toBe("2026-07-02 10:00");
  });

  it("resolves meridiem times", () => {
    expect(resolveSpokenDateTime("remind me tomorrow at 4pm", NOW)?.value).toBe("2026-07-02 16:00");
    expect(resolveSpokenDateTime("tomorrow at 12 am", NOW)?.value).toBe("2026-07-02 00:00");
  });

  it("treats bare small hours as daytime", () => {
    // "at 3" spoken in a work context means 15:00, not 03:00.
    expect(resolveSpokenDateTime("schedule a meeting tomorrow at 3", NOW)?.value).toBe("2026-07-02 15:00");
  });

  it("resolves dayparts", () => {
    expect(resolveSpokenDateTime("tomorrow morning", NOW)?.value).toBe("2026-07-02 09:00");
    expect(resolveSpokenDateTime("friday afternoon", NOW)?.value).toBe("2026-07-03 15:00");
  });

  it("resolves weekday names to the next occurrence", () => {
    // NOW is Wednesday; Friday is +2 days.
    expect(resolveSpokenDateTime("on friday at 9am", NOW)?.value).toBe("2026-07-03 09:00");
    // Same weekday rolls a full week ahead.
    expect(resolveSpokenDateTime("on wednesday at 9am", NOW)?.value).toBe("2026-07-08 09:00");
  });

  it("resolves relative offsets", () => {
    expect(resolveSpokenDateTime("in 2 hours", NOW)?.value).toBe("2026-07-01 10:30");
    expect(resolveSpokenDateTime("in 45 minutes", NOW)?.value).toBe("2026-07-01 09:15");
    expect(resolveSpokenDateTime("in 3 days at 5pm", NOW)?.value).toBe("2026-07-04 17:00");
  });

  it("defaults bare day references to mid-morning", () => {
    expect(resolveSpokenDateTime("tomorrow", NOW)?.value).toBe("2026-07-02 10:00");
  });

  it("returns null when no date signal exists", () => {
    expect(resolveSpokenDateTime("add a reminder to call jacob", NOW)).toBeNull();
  });

  it("rolls a passed pure-time reference to the next day", () => {
    const evening = new Date(2026, 6, 1, 22, 0, 0, 0);
    expect(resolveSpokenDateTime("at 9am", evening)?.value).toBe("2026-07-02 09:00");
  });

  it("produces one-hour ranges for events", () => {
    const range = resolveSpokenDateRange("schedule a meeting tomorrow at 10", NOW);
    expect(range?.startAt).toBe("2026-07-02 10:00");
    expect(range?.endAt).toBe("2026-07-02 11:00");
  });

  it("formats local datetimes with zero padding", () => {
    expect(formatLocalDateTime(new Date(2026, 0, 5, 7, 5))).toBe("2026-01-05 07:05");
  });
});
