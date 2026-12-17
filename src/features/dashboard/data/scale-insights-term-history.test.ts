import { expect, it, vi } from "vitest";
import { termHistorySlices, termPoints, termSources, termTotals } from "../domain/term-history";
import { loadTermHistory, loadTermTargeting } from "./scale-insights-term-history";

const reply = (opps: unknown[], hasNext = false) => ({ structuredContent: { agg: { Currency: "USD" }, oppMeta: { has_next_page: hasNext, data_as_of: "now" }, opps } }) as never;
const term = (SearchTerm: string, Spend: string, Sales: string, Orders: string, CampaignName = "A") => ({ metrics: { SearchTerm, Spend, Sales, Orders, CampaignName, Clicks: Spend === "$0.00" ? "0" : "3", Impressions: Spend === "$0.00" ? "0" : "1,200" } });
const params = { asin: "B012345678", country: "US", endDate: "2026-12-15" };

it("merges a search term across campaigns and pages, and totals 30, 60 and 90 days", async () => {
  const callTool = vi.fn(async (_tool: string, args: Record<string, unknown>) => {
    if (args.end_date === "2026-12-15") return args.page === 1
      ? reply([term("whiting", "$5.00", "$1,020.00", "2"), term("unused", "$0.00", "$0.00", "0")], true)
      : reply([term("Whiting", "$5.20", "$0.00", "0", "B")]);
    if (args.end_date === "2026-11-15") return reply([term("whiting", "$10.00", "$0.00", "0")]);
    if (args.end_date === "2026-10-16") return reply([term("whiting", "$1.00", "$0.00", "0"), term("old", "$3.00", "$0.00", "0")]);
    return reply([]);
  });
  const history = await loadTermHistory({ ...params, kind: "str", part: "totals" }, callTool);
  expect(callTool).toHaveBeenCalledTimes(4);
  expect(history.slices).toEqual([{ startDate: "2026-09-17", endDate: "2026-10-16" }, { startDate: "2026-10-17", endDate: "2026-11-15" }, { startDate: "2026-11-16", endDate: "2026-12-15" }]);
  expect(history.rows.map(row => row.name)).toEqual(expect.arrayContaining(["whiting", "old"]));
  const whiting = history.rows.find(row => row.id === "whiting")!;
  expect(history.rows).toHaveLength(2);
  expect(termTotals(whiting, 30)).toEqual({ spend: 10.2, sales: 1020, orders: 2, acos: expect.closeTo(1), clicks: 6, impressions: 2400 });
  expect(termTotals(whiting, 60).spend).toBeCloseTo(20.2);
  expect(termTotals(whiting, 90).spend).toBeCloseTo(21.2);
  expect(termHistorySlices("2026-12-15", "oldest").map(slice => slice.startDate)).toEqual(expect.arrayContaining(["2026-09-17", "2026-10-16"]));
});

it("keeps the ad groups a search term came from, per date range", async () => {
  const from = (SearchTerm: string, AdGroupId: string, Spend: string, more = {}) => ({ metrics: { ...term(SearchTerm, Spend, "$0.00", "0").metrics, AdType: "SP", CampaignId: "1", AdGroupId, AdGroupName: `G${AdGroupId}`, ...more } });
  const history = await loadTermHistory({ ...params, kind: "str", part: "totals" }, async (_tool, args) => reply(args.end_date === "2026-12-15"
    ? [from("came", "7", "$1.00", { TargetId: "1" }), from("Came", "7", "$2.00", { KeywordId: "2" }), from("came", "8", "$5.00", { AdType: "SB", KeywordId: "3" })]
    : args.end_date === "2026-11-15" ? [from("came", "9", "$4.00")] : []));
  const list = (days: 30 | 60) => termSources(history.rows[0], days).map(source => [source.adType, source.adGroupId, source.spend, source.keyword]);
  expect(list(30)).toEqual([["SB", "8", 5, true], ["SP", "7", 3, false]]);
  expect(list(60)).toEqual([["SB", "8", 5, true], ["SP", "9", 4, false], ["SP", "7", 3, false]]);
});

it("lists the campaigns that advertise the product, from the product ads report", async () => {
  const ad = (campaign_id: number, ad_type: string, spend: number) => ({ campaign_id, campaign_name: `C${campaign_id}`, ad_type, ad_group_id: spend, spend, sales: 10, orders: 1, clicks: 4, impressions: 100 });
  const callTool = vi.fn(async (_tool: string, args: Record<string, unknown>) => ({ structuredContent: args.page === 1
    ? { meta: { has_next_page: true }, rows: [ad(7, "SP", 2), ad(8, "SD", 1)] }
    : { meta: { has_next_page: false }, rows: args.end_date === "2026-12-15" ? [ad(7, "SP", 3)] : [] } }) as never);
  const history = await loadTermHistory({ ...params, kind: "campaigns", part: "totals" }, callTool);
  expect(callTool).toHaveBeenCalledWith("get_product_ads_performance", expect.objectContaining({ asin_list: [params.asin], page_size: 100, page: 2 }));
  expect(history.rows.map(row => [row.name, row.detail, row.campaignUrl, termTotals(row, 30).spend, termTotals(row, 30).impressions])).toEqual([
    ["C7", "Sponsored Products", "https://advertising.amazon.com/cm/sp/campaigns/7/ad-groups", 5, 200], ["C8", "Sponsored Display", "https://advertising.amazon.com/cm/sd/campaigns/8/ad-groups", 1, 100],
  ]);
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

const coverage = (exact: string[], skip: string[] = []) => (args: Record<string, unknown>) => ({ structuredContent: {
  Country: "US", StartDate: args.start_date, EndDate: args.end_date, AsinList: args.asin_list, AsinTruncated: false, QueryTruncated: false,
  Results: (args.query_list as string[]).filter(Query => !skip.includes(Query)).map(Query => ({ Query, HasExactMatch: exact.includes(Query) })),
} }) as never;

it("marks search terms the product targets itself, including exact keywords without impressions", async () => {
  const reports: Record<string, unknown[]> = {
    get_search_term_performance: ["Whiting  Powder", "u came", "idle exact", "not mine", "unchecked", "b00hcmgoqs", "b095wv5yz4"].map(SearchTerm => ({ metrics: { SearchTerm } })),
    get_keyword_performance: [{ metrics: { Keyword: "whiting powder", MatchType: "phrase" } }, { metrics: { Keyword: "whiting powder", MatchType: "broad" } }, { metrics: { Keyword: "+u+came", MatchType: "broad" } }],
    get_target_performance: [{ metrics: { TargetText: "B00HCMGOQS" } }, { metrics: { TargetText: "loose-match" } }],
  };
  const targeting = await loadTermTargeting(params, async (tool, args) => reports[tool] ? reply(reports[tool]) : coverage(["idle exact"], ["unchecked"])(args));
  expect(targeting).toEqual({ "whiting  powder": ["broad", "phrase"], "u came": ["broad"], "idle exact": ["exact"], "not mine": [], b00hcmgoqs: ["product"], b095wv5yz4: [] });
});

it("looks up exact keywords 100 at a time and fails when the lookup returns nothing", async () => {
  const terms = reply(Array.from({ length: 150 }, (_, index) => ({ metrics: { SearchTerm: `term ${index}` } })));
  const lookup = vi.fn(coverage([]));
  const load = (check: (args: Record<string, unknown>) => never) => loadTermTargeting(params, async (tool, args) => tool === "get_ppc_exact_coverage" ? check(args) : tool === "get_search_term_performance" ? terms : reply([]));
  expect(Object.keys(await load(lookup))).toHaveLength(150);
  expect(lookup.mock.calls.map(([args]) => (args.query_list as string[]).length)).toEqual([100, 50]);
  await expect(load(() => ({ structuredContent: {} }) as never)).rejects.toThrow(/could not check/);
});

it("fails instead of showing zeros when a slice has no report", async () => {
  await expect(loadTermHistory({ ...params, kind: "str", part: "totals" }, async () => ({ structuredContent: { mcpUsageWarning: {} } }) as never)).rejects.toThrow(/did not return the report/);
});
