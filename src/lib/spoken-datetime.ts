// Deterministic spoken-date resolution for approval-gated create actions.
// Voice commands say "tomorrow at 10", "friday afternoon", "in 2 hours";
// the native EventKit bridge needs concrete "yyyy-MM-dd HH:mm" local times.
// This stays deliberately deterministic (no model involvement): dates that
// reach an actuator must be reproducible and testable.

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

const DAYPART_HOURS: Record<string, number> = {
  morning: 9,
  noon: 12,
  midday: 12,
  afternoon: 15,
  evening: 18,
  tonight: 20,
  night: 20,
};

const DEFAULT_HOUR = 10;
const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
] as const;

export interface ResolvedDateTime {
  /** Local time formatted as "yyyy-MM-dd HH:mm" (the bridge's simple format). */
  value: string;
  /** Which part of the utterance produced the resolution (for receipts/debug). */
  matched: string;
}

export interface ResolvedDateWindow {
  kind: "range" | "relative";
  start: number;
  end: number;
  label: string;
  /** Which part of the utterance produced the resolution (for receipts/debug). */
  matched: string;
}

export function formatLocalDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function timeFromText(text: string): { hour: number; minute: number; matched: string } | null {
  // "at 10", "at 10:30", "at 10 am", "10pm", "at 7.30pm". All candidates are
  // scanned because the leftmost number may be a non-time ("in 3 days at 5pm").
  for (const timeMatch of text.matchAll(/\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b/g)) {
    let hour = Number(timeMatch[1]);
    const minute = timeMatch[2] ? Number(timeMatch[2]) : 0;
    const meridiem = timeMatch[3]?.replace(/\./g, "");

    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      continue;
    }

    // Require an explicit "at", meridiem, or minutes to treat a number as a
    // time (avoids matching the "2" in "remind me in 2 days").
    if (!/\bat\s+\d/.test(timeMatch[0]) && !meridiem && !timeMatch[2]) {
      continue;
    }

    if (meridiem === "pm" && hour < 12) {
      hour += 12;
    } else if (meridiem === "am" && hour === 12) {
      hour = 0;
    } else if (!meridiem && hour >= 1 && hour <= 7) {
      // Spoken bare "at 3" almost always means daytime (15:00), not 03:00.
      hour += 12;
    }

    return { hour, minute, matched: timeMatch[0].trim() };
  }

  for (const [word, hour] of Object.entries(DAYPART_HOURS)) {
    if (new RegExp(`\\b${word}\\b`).test(text)) {
      return { hour, minute: 0, matched: word };
    }
  }

  return null;
}

/**
 * Resolves a spoken date/time phrase to a concrete local "yyyy-MM-dd HH:mm".
 * Returns null when the utterance contains no recognizable date signal —
 * callers should treat that as "no due date" rather than guessing.
 */
export function resolveSpokenDateTime(utterance: string, now: Date = new Date()): ResolvedDateTime | null {
  const text = utterance.toLowerCase().replace(/\s+/g, " ").trim();
  const time = timeFromText(text);

  // "in N minutes/hours/days"
  const relative = text.match(/\bin\s+(\d{1,3})\s+(minute|minutes|hour|hours|day|days)\b/);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2];
    const result = new Date(now.getTime());
    if (unit.startsWith("minute")) {
      result.setMinutes(result.getMinutes() + amount);
    } else if (unit.startsWith("hour")) {
      result.setHours(result.getHours() + amount);
    } else {
      result.setDate(result.getDate() + amount);
      result.setHours(time?.hour ?? DEFAULT_HOUR, time?.minute ?? 0, 0, 0);
    }
    return { value: formatLocalDateTime(result), matched: relative[0] };
  }

  let dayOffset: number | null = null;
  let matched = "";

  if (/\btomorrow\b/.test(text)) {
    dayOffset = 1;
    matched = "tomorrow";
  } else if (/\b(today|tonight)\b/.test(text)) {
    dayOffset = 0;
    matched = text.includes("tonight") ? "tonight" : "today";
  } else {
    for (let index = 0; index < DAY_NAMES.length; index += 1) {
      const dayName = DAY_NAMES[index];
      if (new RegExp(`\\b(?:next\\s+|on\\s+)?${dayName}\\b`).test(text)) {
        const currentDay = now.getDay();
        let offset = (index - currentDay + 7) % 7;
        if (offset === 0) {
          offset = 7; // "friday" spoken on a Friday means next week.
        }
        if (new RegExp(`\\bnext\\s+${dayName}\\b`).test(text) && offset <= 7 && index <= currentDay) {
          // "next monday" said on a Wednesday already resolves to next week
          // via the modulo; only bump when the modulo landed inside this week.
          offset += 0;
        }
        dayOffset = offset;
        matched = dayName;
        break;
      }
    }
  }

  if (dayOffset === null && time === null) {
    return null;
  }

  const result = new Date(now.getTime());
  result.setDate(result.getDate() + (dayOffset ?? 0));
  result.setHours(time?.hour ?? DEFAULT_HOUR, time?.minute ?? 0, 0, 0);

  // A pure time reference that already passed today rolls to tomorrow.
  if (dayOffset === null && result.getTime() <= now.getTime()) {
    result.setDate(result.getDate() + 1);
  }

  const matchedLabel = [matched, time?.matched].filter(Boolean).join(" ");
  return { value: formatLocalDateTime(result), matched: matchedLabel || "time" };
}

/** Resolves a spoken phrase to a start/end pair (default duration one hour). */
export function resolveSpokenDateRange(
  utterance: string,
  now: Date = new Date(),
  durationMinutes = 60,
): { startAt: string; endAt: string } | null {
  const start = resolveSpokenDateTime(utterance, now);
  if (!start) {
    return null;
  }

  const [datePart, timePart] = start.value.split(" ");
  const [year, month, day] = datePart.split("-").map(Number);
  const [hour, minute] = timePart.split(":").map(Number);
  const startDate = new Date(year, month - 1, day, hour, minute, 0, 0);
  const endDate = new Date(startDate.getTime() + durationMinutes * 60_000);

  return { startAt: start.value, endAt: formatLocalDateTime(endDate) };
}

/**
 * Resolves spoken retrieval windows to local epoch-ms ranges. This deliberately
 * lives beside the actuator date parser so retrieval intents and create-action
 * intents share one deterministic date vocabulary.
 */
export function resolveSpokenDateWindow(utterance: string, now: Date = new Date()): ResolvedDateWindow | null {
  const text = utterance.toLowerCase().replace(/[?.!,]/g, " ").replace(/\s+/g, " ").trim();

  const daypart = text.match(/\bthis\s+(morning|afternoon|evening|night)\b/);
  if (daypart) {
    const [startHour, endHour] = daypart[1] === "morning"
      ? [0, 12]
      : daypart[1] === "afternoon"
        ? [12, 18]
        : [18, 24];
    return {
      kind: "relative",
      ...dayRange(now, startHour, endHour),
      label: daypart[0],
      matched: daypart[0],
    };
  }

  if (/\byesterday\b/.test(text)) {
    const yesterday = addDays(now, -1);
    return {
      kind: "relative",
      ...wholeDayRange(yesterday),
      label: "yesterday",
      matched: "yesterday",
    };
  }

  if (/\btoday\b/.test(text)) {
    return {
      kind: "relative",
      ...wholeDayRange(now),
      label: "today",
      matched: "today",
    };
  }

  if (/\blast\s+week\b/.test(text)) {
    const currentWeekStart = startOfWeek(now);
    const lastWeekStart = addDays(currentWeekStart, -7);
    return {
      kind: "relative",
      start: lastWeekStart.getTime(),
      end: currentWeekStart.getTime(),
      label: "last week",
      matched: "last week",
    };
  }

  if (/\bthis\s+week\b/.test(text)) {
    const currentWeekStart = startOfWeek(now);
    return {
      kind: "relative",
      start: currentWeekStart.getTime(),
      end: now.getTime(),
      label: "this week",
      matched: "this week",
    };
  }

  const monthYear = text.match(new RegExp(`\\b(?:in\\s+|from\\s+|during\\s+)?(${MONTH_NAMES.join("|")})\\s+(\\d{4})\\b`));
  if (monthYear) {
    const monthIndex = MONTH_NAMES.indexOf(monthYear[1] as (typeof MONTH_NAMES)[number]);
    const year = Number(monthYear[2]);
    return monthWindow(year, monthIndex, monthYear[0]);
  }

  const month = text.match(new RegExp(`\\b(${MONTH_NAMES.join("|")})\\b`));
  if (month) {
    const monthIndex = MONTH_NAMES.indexOf(month[1] as (typeof MONTH_NAMES)[number]);
    const year = monthIndex > now.getMonth() ? now.getFullYear() - 1 : now.getFullYear();
    return monthWindow(year, monthIndex, month[0]);
  }

  return null;
}

function monthWindow(year: number, monthIndex: number, matched: string): ResolvedDateWindow {
  const start = new Date(year, monthIndex, 1, 0, 0, 0, 0);
  const end = new Date(year, monthIndex + 1, 1, 0, 0, 0, 0);
  const label = `${MONTH_NAMES[monthIndex]} ${year}`;
  return {
    kind: "range",
    start: start.getTime(),
    end: end.getTime(),
    label,
    matched,
  };
}

function wholeDayRange(date: Date) {
  const start = startOfDay(date);
  const end = addDays(start, 1);
  return { start: start.getTime(), end: end.getTime() };
}

function dayRange(date: Date, startHour: number, endHour: number) {
  const start = startOfDay(date);
  start.setHours(startHour, 0, 0, 0);
  const end = startOfDay(date);
  end.setHours(endHour, 0, 0, 0);
  return { start: start.getTime(), end: end.getTime() };
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function startOfWeek(date: Date) {
  const start = startOfDay(date);
  const daysSinceMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - daysSinceMonday);
  return start;
}

function addDays(date: Date, amount: number) {
  const result = new Date(date.getTime());
  result.setDate(result.getDate() + amount);
  return result;
}
