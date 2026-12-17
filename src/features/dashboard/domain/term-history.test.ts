import { expect, it } from "vitest";
import { termHistorySlices, termTrend, type TermHistory } from "./term-history";

/** previous and last are daily sales for the 7 days each; older days are high so they must be ignored. */
function recent(previous: number, last: number, dailyOrders = 1): TermHistory {
  const days = (older: number, before: number, after: number) => [...Array(16).fill(older), ...Array(7).fill(before), ...Array(7).fill(after)];
  return { slices: termHistorySlices("2026-12-15", "recent"), currency: "USD", dataAsOf: "", rows: [{ id: "a", name: "a", detail: "", spend: days(1, 1, 1), sales: days(999, previous, last), orders: days(9, dailyOrders, 0), clicks: days(1, 1, 1), impressions: null }] };
}

it.each([
  [10, 12, 20, "up"], [10, 11.9, 19, "flat"], [10, 8, -20, "down"], [10, 8.1, -19, "flat"], [10, 0, -100, "down"], [0, 10, Infinity, "up"], [0, 0, null, "flat"],
])("compares the last 7 days with the 7 before: %s to %s a day", (previous, last, change, direction) => {
  expect(termTrend(recent(previous, last), "a")).toMatchObject({ change, direction });
});

it("calls no trend with fewer than 3 orders or no daily rows", () => {
  expect(termTrend(recent(10, 0, 2 / 7), "a")).toMatchObject({ change: null, direction: "flat" });
  expect(termTrend(recent(10, 0), "missing")).toMatchObject({ change: null, direction: "flat", sales: Array(14).fill(0) });
});
