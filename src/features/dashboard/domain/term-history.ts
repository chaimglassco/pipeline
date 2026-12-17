import { addDaysIso, startOfWeekIso } from "./ppc-dashboard-state";

export type TermHistoryKind = "str" | "targets" | "campaigns";
export type TermMetric = "spend" | "sales" | "orders" | "acos" | "impressions" | "clicks";
/** totals: the last 90 days as three 30-day ranges. recent / earlier / oldest: each day of the newest, middle and oldest 30 days. */
export type TermHistoryPart = "totals" | "recent" | "earlier" | "oldest";
export type TermDays = 30 | 60 | 90;
/** One search term or target, with one value per slice, oldest first. impressions is null when Scale Insights does not report them (product and auto targets). Targets carry their match or target type in detail, and their campaign with its Amazon Ads page. */
export type TermHistoryRow = { id: string; name: string; detail: string; campaign?: string; campaignUrl?: string | null; spend: number[]; sales: number[]; orders: number[]; clicks: number[]; impressions: number[] | null; sources?: TermSource[] };
/** An ad group a search term came from, with one value per slice. Only in the "totals" part. `keyword`: matched by a Sponsored Brands keyword. */
export type TermSource = { adType: string; campaignId: string; campaign: string; adGroupId: string; adGroup: string; keyword: boolean; spend: number[]; orders: number[]; clicks: number[] };
export type TermHistory = { slices: { startDate: string; endDate: string }[]; rows: TermHistoryRow[]; currency: string; dataAsOf: string; targeting?: TermTargeting };
/** How the product already targets each search term, by lowercase term: match types, or "product" for a targeted ASIN. Empty when it does not; terms that could not be checked are left out. */
export type TermTargeting = Record<string, string[]>;
export type TermPoint = { startDate: string; endDate: string } & Record<TermMetric, number | null>;

export function termHistorySlices(endDate: string, part: TermHistoryPart) {
  if (part === "totals") return [89, 59, 29].map(back => ({ startDate: addDaysIso(endDate, -back), endDate: addDaysIso(endDate, 29 - back) }));
  const first = addDaysIso(endDate, { recent: -29, earlier: -59, oldest: -89 }[part]);
  return Array.from({ length: 30 }, (_, index) => { const day = addDaysIso(first, index); return { startDate: day, endDate: day }; });
}

type Sums = { spend: number; sales: number; orders: number; clicks: number; impressions: number | null };
function metrics({ spend, sales, orders, clicks, impressions }: Sums): Record<TermMetric, number | null> {
  return { spend, sales, orders, clicks, impressions, acos: sales > 0 ? spend / sales * 100 : null };
}

/** Totals over the newest `days` days, from the "totals" part. ACOS is null without sales. */
export function termTotals(row: TermHistoryRow, days: TermDays) {
  const sum = (values: number[]) => values.slice(-days / 30).reduce((total, value) => total + value, 0);
  return metrics({ spend: sum(row.spend), sales: sum(row.sales), orders: sum(row.orders), clicks: sum(row.clicks), impressions: row.impressions && sum(row.impressions) });
}

/** The ad groups a term was active in over the newest `days` days, highest spend first. */
export function termSources(row: TermHistoryRow, days: TermDays) {
  const sum = (values: number[]) => values.slice(-days / 30).reduce((total, value) => total + value, 0);
  return (row.sources ?? []).map(source => ({ ...source, spend: sum(source.spend), orders: sum(source.orders), clicks: sum(source.clicks) }))
    .filter(source => source.spend || source.orders || source.clicks).sort((a, b) => b.spend - a.spend);
}

export type TermTrend = { sales: number[]; last: number; previous: number; change: number | null; direction: "up" | "down" | "flat" };
/** Sales of the newest 7 days against the 7 before, from the "recent" part. change is a whole percent: null below 3 orders in the 14 days, Infinity when sales started from zero. */
export function termTrend(recent: TermHistory, id: string): TermTrend {
  const row = recent.rows.find(candidate => candidate.id === id);
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const sales = row?.sales.slice(-14) ?? Array<number>(14).fill(0);
  const previous = sum(sales.slice(0, 7)), last = sum(sales.slice(7));
  const change = sum(row?.orders.slice(-14) ?? []) < 3 || !(previous || last) ? null : previous ? Math.round((last / previous - 1) * 100) : Infinity;
  return { sales, last, previous, change, direction: change == null || Math.abs(change) < 20 ? "flat" : change > 0 ? "up" : "down" };
}

/** Chart points for one row from its daily parts, oldest part first. Weekly uses the app's reporting weeks; the first and last can be shorter. */
export function termPoints(parts: TermHistory[], id: string, grain: "daily" | "weekly"): TermPoint[] {
  const groups = new Map<string, { startDate: string; endDate: string } & Sums>();
  const noImpressions = parts.some(part => part.rows.some(row => row.id === id && !row.impressions));
  for (const part of parts) {
    const row = part.rows.find(candidate => candidate.id === id);
    part.slices.forEach(({ startDate, endDate }, index) => {
      const key = grain === "weekly" ? startOfWeekIso(startDate) : startDate;
      const group = groups.get(key) ?? { startDate, endDate, spend: 0, sales: 0, orders: 0, clicks: 0, impressions: noImpressions ? null : 0 };
      groups.set(key, { startDate: group.startDate, endDate, spend: group.spend + (row?.spend[index] ?? 0), sales: group.sales + (row?.sales[index] ?? 0), orders: group.orders + (row?.orders[index] ?? 0), clicks: group.clicks + (row?.clicks[index] ?? 0), impressions: group.impressions == null ? null : group.impressions + (row?.impressions?.[index] ?? 0) });
    });
  }
  return [...groups.values()].map(({ startDate, endDate, ...sums }) => ({ startDate, endDate, ...metrics(sums) }));
}
