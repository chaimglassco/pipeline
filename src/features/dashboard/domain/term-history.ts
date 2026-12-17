import { addDaysIso } from "./ppc-dashboard-state";

export type TermHistoryKind = "str" | "targets";
export type TermMetric = "spend" | "sales" | "orders" | "acos";
/** One search term or target. spend, sales and orders hold one value per slice, oldest first. */
export type TermHistoryRow = { id: string; name: string; detail: string; spend: number[]; sales: number[]; orders: number[] };
export type TermHistory = { slices: { startDate: string; endDate: string }[]; rows: TermHistoryRow[]; currency: string; dataAsOf: string };

const SLICE_DAYS = 5;
export const TERM_HISTORY_SLICES = 60 / SLICE_DAYS;

/** The 60 days ending on endDate, cut into 5-day slices. Scale Insights only returns totals per range, so the slices are the history. */
export function termHistorySlices(endDate: string) {
  return Array.from({ length: TERM_HISTORY_SLICES }, (_, index) => {
    const sliceEnd = addDaysIso(endDate, -SLICE_DAYS * (TERM_HISTORY_SLICES - 1 - index));
    return { startDate: addDaysIso(sliceEnd, 1 - SLICE_DAYS), endDate: sliceEnd };
  });
}

/** Totals over the newest `days` days. ACOS is null without sales. */
export function termTotals(row: TermHistoryRow, days: 30 | 60): Record<TermMetric, number | null> {
  const sum = (values: number[]) => values.slice(-days / SLICE_DAYS).reduce((total, value) => total + value, 0);
  const spend = sum(row.spend), sales = sum(row.sales);
  return { spend, sales, orders: sum(row.orders), acos: sales > 0 ? spend / sales * 100 : null };
}

/** One value per slice over the newest `days` days. */
export function termSeries(row: TermHistoryRow, metric: TermMetric, days: 30 | 60): (number | null)[] {
  const values = metric === "acos" ? row.spend.map((spend, index) => row.sales[index] > 0 ? spend / row.sales[index] * 100 : null) : row[metric];
  return values.slice(-days / SLICE_DAYS);
}
