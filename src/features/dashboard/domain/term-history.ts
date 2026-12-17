import { addDaysIso, startOfWeekIso } from "./ppc-dashboard-state";

export type TermHistoryKind = "str" | "targets";
export type TermMetric = "spend" | "sales" | "orders" | "acos";
/** totals: the older and newer 30 days as two ranges. recent / earlier: each day of the newer / older 30 days. */
export type TermHistoryPart = "totals" | "recent" | "earlier";
/** One search term or target. spend, sales and orders hold one value per slice, oldest first. */
export type TermHistoryRow = { id: string; name: string; detail: string; spend: number[]; sales: number[]; orders: number[] };
export type TermHistory = { slices: { startDate: string; endDate: string }[]; rows: TermHistoryRow[]; currency: string; dataAsOf: string };
export type TermPoint = { startDate: string; endDate: string } & Record<TermMetric, number | null>;

export function termHistorySlices(endDate: string, part: TermHistoryPart) {
  if (part === "totals") return [{ startDate: addDaysIso(endDate, -59), endDate: addDaysIso(endDate, -30) }, { startDate: addDaysIso(endDate, -29), endDate }];
  const first = addDaysIso(endDate, part === "recent" ? -29 : -59);
  return Array.from({ length: 30 }, (_, index) => { const day = addDaysIso(first, index); return { startDate: day, endDate: day }; });
}

function metrics(spend: number, sales: number, orders: number): Record<TermMetric, number | null> {
  return { spend, sales, orders, acos: sales > 0 ? spend / sales * 100 : null };
}

/** Totals over the newest `days` days, from the "totals" part. ACOS is null without sales. */
export function termTotals(row: TermHistoryRow, days: 30 | 60) {
  const sum = (values: number[]) => values.slice(-days / 30).reduce((total, value) => total + value, 0);
  return metrics(sum(row.spend), sum(row.sales), sum(row.orders));
}

/** Chart points for one row from its daily parts, oldest part first. Weekly uses the app's reporting weeks; the first and last can be shorter. */
export function termPoints(parts: TermHistory[], id: string, grain: "daily" | "weekly"): TermPoint[] {
  const groups = new Map<string, { startDate: string; endDate: string; spend: number; sales: number; orders: number }>();
  for (const part of parts) {
    const row = part.rows.find(candidate => candidate.id === id);
    part.slices.forEach(({ startDate, endDate }, index) => {
      const key = grain === "weekly" ? startOfWeekIso(startDate) : startDate;
      const group = groups.get(key) ?? { startDate, endDate, spend: 0, sales: 0, orders: 0 };
      groups.set(key, { startDate: group.startDate, endDate, spend: group.spend + (row?.spend[index] ?? 0), sales: group.sales + (row?.sales[index] ?? 0), orders: group.orders + (row?.orders[index] ?? 0) });
    });
  }
  return [...groups.values()].map(({ startDate, endDate, spend, sales, orders }) => ({ startDate, endDate, ...metrics(spend, sales, orders) }));
}
