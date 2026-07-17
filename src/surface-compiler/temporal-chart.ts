export interface OrderedTemporalChartProps {
  title: string;
  series: Array<{ id: string; label: string; value: number }>;
}

const SEMANTIC_ID = /^[a-z0-9][a-z0-9:._-]{0,127}$/;

const WEEKDAY_ORDER = new Map([
  ["mon", 1], ["monday", 1],
  ["tue", 2], ["tues", 2], ["tuesday", 2],
  ["wed", 3], ["wednesday", 3],
  ["thu", 4], ["thur", 4], ["thurs", 4], ["thursday", 4],
  ["fri", 5], ["friday", 5],
  ["sat", 6], ["saturday", 6],
  ["sun", 7], ["sunday", 7],
]);

const MONTH_ORDER = new Map([
  ["jan", 1], ["january", 1],
  ["feb", 2], ["february", 2],
  ["mar", 3], ["march", 3],
  ["apr", 4], ["april", 4],
  ["may", 5],
  ["jun", 6], ["june", 6],
  ["jul", 7], ["july", 7],
  ["aug", 8], ["august", 8],
  ["sep", 9], ["sept", 9], ["september", 9],
  ["oct", 10], ["october", 10],
  ["nov", 11], ["november", 11],
  ["dec", 12], ["december", 12],
]);

const ISO_TEMPORAL_LABEL = /^\d{4}-\d{2}-\d{2}(?:[Tt][0-2]\d:[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:[Zz]|[+-][0-2]\d:[0-5]\d)?)?$/;
const QUARTER_LABEL = /^q([1-4])$/i;

/**
 * Reads the existing legacy chart contract only when its labels encode an
 * unambiguous, already ordered temporal sequence. This is deliberately narrow:
 * arbitrary categories and mixed label families remain magnitude comparisons.
 */
export function readOrderedTemporalChartProps(
  props: Readonly<Record<string, unknown>>,
): OrderedTemporalChartProps | null {
  if (!isBoundedText(props.title) || !Array.isArray(props.series)) return null;
  if (props.series.length < 2 || props.series.length > 18) return null;

  const series: OrderedTemporalChartProps["series"] = [];
  const ids = new Set<string>();
  for (const entry of props.series) {
    if (
      !isRecord(entry)
      || !isSemanticId(entry.id)
      || ids.has(entry.id)
      || !isBoundedText(entry.label)
    ) return null;
    if (typeof entry.value !== "number" || !Number.isFinite(entry.value)) return null;
    ids.add(entry.id);
    series.push({ id: entry.id, label: entry.label.trim(), value: entry.value });
  }

  if (!isStrictTemporalSequence(series.map((entry) => entry.label))) return null;
  return { title: props.title.trim(), series };
}

function isStrictTemporalSequence(labels: string[]) {
  const normalized = labels.map((label) => label.trim().toLowerCase());

  const isoValues = normalized.map(isoTemporalValue);
  if (isoValues.every(Number.isFinite)) return isStrictlyIncreasing(isoValues);

  const weekdayValues = normalized.map((label) => WEEKDAY_ORDER.get(label));
  if (weekdayValues.every((value): value is number => value !== undefined)) {
    return isStrictlyIncreasing(weekdayValues);
  }

  const monthValues = normalized.map((label) => MONTH_ORDER.get(label));
  if (monthValues.every((value): value is number => value !== undefined)) {
    return isStrictlyIncreasing(monthValues);
  }

  const quarterValues = normalized.map((label) => {
    const match = QUARTER_LABEL.exec(label);
    return match ? Number(match[1]) : Number.NaN;
  });
  return quarterValues.every(Number.isFinite) && isStrictlyIncreasing(quarterValues);
}

function isoTemporalValue(label: string) {
  if (!ISO_TEMPORAL_LABEL.test(label)) return Number.NaN;
  const [yearText, monthText, dayText] = label.slice(0, 10).split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const daysInMonth = month >= 1 && month <= 12
    ? new Date(Date.UTC(year, month, 0)).getUTCDate()
    : 0;
  if (day < 1 || day > daysInMonth) return Number.NaN;
  return Date.parse(label);
}

function isStrictlyIncreasing(values: number[]) {
  return values.every((value, index) => index === 0 || value > values[index - 1]!);
}

function isBoundedText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 240;
}

function isSemanticId(value: unknown): value is string {
  return typeof value === "string" && SEMANTIC_ID.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
