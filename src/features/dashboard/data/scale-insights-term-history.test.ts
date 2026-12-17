import { expect, it, vi } from "vitest";
import { termPoints, termTotals } from "../domain/term-history";
import { loadTermHistory } from "./scale-insights-term-history";

const reply = (opps: unknown[], hasNext = false) => ({ structuredContent: { agg: { Currency: "USD" }, oppMeta: { has_next_page: hasNext, data_as_of: "now" }, opps } }) as never;
const term = (SearchTerm: string, Spend: string, Sales: string, Orders: string, CampaignName = "A") => ({ metrics: { SearchTerm, Spend, Sales, Orders, CampaignName, Clicks: Spend === "$0.00" ? "0" : "3", Impressions: Spend === "$0.00" ? "0" : "1,200" } });
const params = { asin: "B012345678", country: "US", endDate: "2026-12-15" };

it("merges a search term across campaigns and pages, and totals 30 and 60 days", async () => {
  const callTool = vi.fn(async (_tool: string, args: Record<string, unknown>) => {
    if (args.end_date === "2026-12-15") return args.page === 1
      ? reply([term("whiting", "$5.00", "$1,020.00", "2"), term("unused", "$0.00", "$0.00", "0")], true)
      : reply([term("Whiting", "$5.20", "$0.00", "0", "B")]);
    if (args.end_date === "2026-11-15") return reply([term("whiting", "$10.00", "$0.00", "0")]);
    return reply([]);
  });
  const history = await loadTermHistory({ ...params, kind: "str", part: "totals" }, callTool);
  expect(callTool).toHaveBeenCalledTimes(3);
  expect(history.slices).toEqual([{ startDate: "2026-10-17", endDate: "2026-11-15" }, { startDate: "2026-11-16", endDate: "2026-12-15" }]);
  expect(history.rows).toHaveLength(1);
  expect(termTotals(history.rows[0], 30)).toEqual({ spend: 10.2, sales: 1020, orders: 2, acos: expect.closeTo(1), clicks: 6, impressions: 2400 });
  expect(termTotals(history.rows[0], 60).spend).toBeCloseTo(20.2);
});

it("charts each day, and groups days into Wednesday to Tuesday reporting weeks", async () => {
  const callTool = vi.fn(async (_tool: string, args: Record<string, unknown>) => reply(args.start_date === "2026-12-01" ? [] : [term("whiting", "$1.00", "$4.00", "1")]));
  const recent = await loadTermHistory({ ...params, kind: "str", part: "recent" }, callTool);
  const earlier = await loadTermHistory({ ...params, kind: "str", part: "earlier" }, callTool);
  expect(callTool).toHaveBeenCalledTimes(60);
  const daily = termPoints([earlier, recent], "whiting", "daily");
  expect(daily).toHaveLength(60);
  expect([daily[0].startDate, daily[59].startDate]).toEqual(["2026-10-17", "2026-12-15"]);
  expect(daily.find(point => point.startDate === "2026-12-01")).toMatchObject({ spend: 0, acos: null });
  const weekly = termPoints([recent], "whiting", "weekly");
  expect(weekly.map(point => [point.startDate, point.endDate, point.spend])).toEqual([
    ["2026-11-16", "2026-11-17", 2], ["2026-11-18", "2026-11-24", 7], ["2026-11-25", "2026-12-01", 6], ["2026-12-02", "2026-12-08", 7], ["2026-12-09", "2026-12-15", 7],
  ]);
  expect(termPoints([earlier], "missing", "daily")[0].spend).toBe(0);
});

it("lists keywords and product targets as separate rows by ID", async () => {
  const history = await loadTermHistory({ ...params, kind: "targets", part: "totals" }, async tool => reply([{ metrics: tool === "get_keyword_performance"
    ? { KeywordId: "1", Keyword: "putty", MatchType: "exact", CampaignName: "K", AdType: "SP", CampaignId: "454247649860213", Spend: "$1.00", Sales: "$4.00", Orders: "1", Clicks: "2", Impressions: "50" }
    : { TargetId: "2", TargetText: "loose-match", TargetType: "auto", CampaignName: "T", Spend: "$2.00", Sales: "$0.00", Orders: "0", Clicks: "4" } }]));
  expect(history.rows.map(row => [row.name, row.detail, row.campaign, row.campaignUrl]).sort()).toEqual([["loose-match", "auto", "T", null], ["putty", "exact", "K", "https://advertising.amazon.com/cm/sp/campaigns/454247649860213/ad-groups"]]);
  expect(termTotals(history.rows.find(row => row.id === "2")!, 30)).toEqual({ spend: 2, sales: 0, orders: 0, acos: null, clicks: 4, impressions: null });
  expect(termTotals(history.rows.find(row => row.id === "1")!, 60).impressions).toBe(100);
  expect(termPoints([history], "2", "daily")[0]).toMatchObject({ clicks: 4, impressions: null });
});

it("fails instead of showing zeros when a slice has no report", async () => {
  await expect(loadTermHistory({ ...params, kind: "str", part: "totals" }, async () => ({ structuredContent: { mcpUsageWarning: {} } }) as never)).rejects.toThrow(/did not return the report/);
});
