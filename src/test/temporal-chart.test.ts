import { describe, expect, it } from "vitest";
import { readOrderedTemporalChartProps } from "@/surface-compiler";

function chart(series: Array<{ label: string; value: number }>) {
  return {
    title: "Observed values",
    series: series.map((entry, index) => ({ id: `period:${index + 1}`, ...entry })),
  };
}

describe("ordered temporal chart data", () => {
  it.each([
    ["ISO dates", ["2026-07-14", "2026-07-15", "2026-07-16"]],
    ["ISO instants", ["2026-07-14T09:00:00Z", "2026-07-14T10:00:00Z"]],
    ["weekdays", ["Mon", "Tuesday", "Wed"]],
    ["months", ["Jan", "February", "Mar"]],
    ["quarters", ["Q1", "q2", "Q3"]],
  ])("accepts a strictly ordered %s sequence", (_label, labels) => {
    const result = readOrderedTemporalChartProps(chart(
      labels.map((label, index) => ({ label, value: index - 1 })),
    ));

    expect(result?.series.map((entry) => entry.label)).toEqual(labels);
  });

  it.each([
    ["descending dates", ["2026-07-16", "2026-07-15"]],
    ["invalid calendar date", ["2026-02-28", "2026-02-30"]],
    ["repeated labels", ["Mon", "Mon"]],
    ["mixed families", ["Mon", "2026-07-15"]],
    ["arbitrary categories", ["Plan A", "Plan B"]],
  ])("rejects %s", (_label, labels) => {
    expect(readOrderedTemporalChartProps(chart(
      labels.map((label, index) => ({ label, value: index })),
    ))).toBeNull();
  });

  it("rejects malformed, non-finite, singleton, and oversized series", () => {
    expect(readOrderedTemporalChartProps({ title: "Observed values", series: [
      { id: "period:mon", label: "Mon", value: Number.NaN },
      { id: "period:tue", label: "Tue", value: 2 },
    ] })).toBeNull();
    expect(readOrderedTemporalChartProps(chart([{ label: "Mon", value: 1 }]))).toBeNull();
    expect(readOrderedTemporalChartProps(chart(Array.from({ length: 19 }, (_, index) => ({
      label: `2026-07-${String(index + 1).padStart(2, "0")}`,
      value: index,
    }))))).toBeNull();
  });

  it("requires unique producer-owned semantic ids", () => {
    expect(readOrderedTemporalChartProps({ title: "Observed values", series: [
      { label: "Mon", value: 1 },
      { label: "Tue", value: 2 },
    ] })).toBeNull();
    expect(readOrderedTemporalChartProps({ title: "Observed values", series: [
      { id: "period:same", label: "Mon", value: 1 },
      { id: "period:same", label: "Tue", value: 2 },
    ] })).toBeNull();
    expect(readOrderedTemporalChartProps({ title: "Observed values", series: [
      { id: "INVALID ID", label: "Mon", value: 1 },
      { id: "period:tue", label: "Tue", value: 2 },
    ] })).toBeNull();
  });
});
