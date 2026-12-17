import { expect, it, vi } from "vitest";
import { termSeries, termTotals } from "../domain/term-history";
import { loadTermHistory } from "./scale-insights-term-history";

const reply = (opps: unknown[], hasNext = false) => ({ structuredContent: { agg: { Currency: "USD" }, oppMeta: { has_next_page: hasNext, data_as_of: "now" }, opps } }) as never;
const term = (SearchTerm: string, Spend: string, Sales: string, Orders: string, CampaignName = "A") => ({ metrics: { SearchTerm, Spend, Sales, Orders, CampaignName } });
const params = { asin: "B012345678", country: "US", endDate: "2026-12-15" };

it("merges a search term across campaigns and pages, and totals 30 and 60 days from the slices", async () => {
  const callTool = vi.fn(async (_tool: string, args: Record<string, unknown>) => {
    if (args.end_date === "2026-12-15") return args.page === 1
      ? reply([term("whiting", "$5.00", "$1,020.00", "2"), term("unused", "$0.00", "$0.00", "0")], true)
      : reply([term("Whiting", "$5.20", "$0.00", "0", "B")]);
    if (args.end_date === "2026-10-21") return reply([term("whiting", "$10.00", "$0.00", "0")]);
    return reply([]);
  });
  const history = await loadTermHistory({ ...params, kind: "str" }, callTool);
  expect(callTool).toHaveBeenCalledTimes(13);
  expect(history.slices[0]).toEqual({ startDate: "2026-10-17", endDate: "2026-10-21" });
  expect(history.slices.at(-1)).toEqual({ startDate: "2026-12-11", endDate: "2026-12-15" });
  expect(history.rows).toHaveLength(1);
  expect(termTotals(history.rows[0], 30)).toEqual({ spend: 10.2, sales: 1020, orders: 2, acos: expect.closeTo(1) });
  expect(termTotals(history.rows[0], 60).spend).toBeCloseTo(20.2);
  expect(termSeries(history.rows[0], "acos", 30)).toEqual([null, null, null, null, null, expect.closeTo(1)]);
});

it("lists keywords and product targets as separate rows by ID", async () => {
  const history = await loadTermHistory({ ...params, kind: "targets" }, async tool => reply([{ metrics: tool === "get_keyword_performance"
    ? { KeywordId: "1", Keyword: "putty", MatchType: "exact", CampaignName: "K", Spend: "$1.00", Sales: "$4.00", Orders: "1" }
    : { TargetId: "2", TargetText: "loose-match", TargetType: "auto", CampaignName: "T", Spend: "$2.00", Sales: "$0.00", Orders: "0" } }]));
  expect(history.rows.map(row => [row.name, row.detail]).sort()).toEqual([["loose-match", "auto · T"], ["putty", "exact · K"]]);
  expect(termTotals(history.rows.find(row => row.id === "2")!, 30)).toEqual({ spend: 12, sales: 0, orders: 0, acos: null });
});

it("fails instead of showing zeros when a slice has no report", async () => {
  await expect(loadTermHistory({ ...params, kind: "str" }, async () => ({ structuredContent: { mcpUsageWarning: {} } }) as never)).rejects.toThrow(/did not return the report/);
});
