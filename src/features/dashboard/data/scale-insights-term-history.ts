import { ScaleInsightsDataError, unwrapScaleInsightsPayload, type ScaleInsightsToolCaller } from "./scale-insights-performance";
import { amazonCampaignUrl } from "../domain/ppc-audit";
import { termHistorySlices, type TermHistory, type TermHistoryKind, type TermHistoryPart, type TermHistoryRow } from "../domain/term-history";

const TOOLS: Record<TermHistoryKind, string[]> = {
  str: ["get_search_term_performance"],
  targets: ["get_keyword_performance", "get_target_performance"],
};
const PARALLEL_CALLS = 6;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

function amount(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(text(value).replace(/[^\d.-]/g, "") || NaN);
  if (!Number.isFinite(parsed)) throw new ScaleInsightsDataError("invalid_response", "Scale Insights returned a row without readable numbers.");
  return parsed;
}

/** Search terms merge across campaigns. Keywords and targets stay one row each, by their Amazon ID. */
function describe(kind: TermHistoryKind, metrics: Record<string, unknown>) {
  if (kind === "str") {
    const name = text(metrics.SearchTerm);
    return { id: name.toLowerCase(), name, detail: "" };
  }
  const name = text(metrics.Keyword) || text(metrics.TargetText);
  const type = text(metrics.MatchType) || text(metrics.TargetType);
  const campaign = text(metrics.CampaignName);
  return { id: text(metrics.KeywordId) || text(metrics.TargetId) || `${name}|${type}|${campaign}`, name, detail: type, campaign, campaignUrl: amazonCampaignUrl(text(metrics.AdType), text(metrics.CampaignId)) };
}

export async function loadTermHistory(params: { asin: string; country: string; kind: TermHistoryKind; part: TermHistoryPart; endDate: string }, callTool: ScaleInsightsToolCaller): Promise<TermHistory> {
  const slices = termHistorySlices(params.endDate, params.part);
  const rows = new Map<string, TermHistoryRow>();
  let currency = "USD", dataAsOf = "";

  const loadSlice = async (tool: string, index: number) => {
    for (let page = 1, more = true; more; page += 1) {
      const payload = unwrapScaleInsightsPayload(await callTool(tool, {
        asin_list: [params.asin], country: params.country, start_date: slices[index].startDate, end_date: slices[index].endDate, mode: "raw", sort_by: "cost", count: 500, page,
      }));
      // A quota or error reply has no row list. Failing here keeps missing data from showing as zeros.
      if (!Array.isArray(payload.opps) || !isRecord(payload.oppMeta)) throw new ScaleInsightsDataError("invalid_response", "Scale Insights did not return the report. Its request limit may be used up; try again later.");
      for (const item of payload.opps) {
        const metrics = isRecord(item) && isRecord(item.metrics) ? item.metrics : {};
        const { id, name, ...description } = describe(params.kind, metrics);
        if (!name) continue;
        const spend = amount(metrics.Spend), sales = amount(metrics.Sales), orders = amount(metrics.Orders), clicks = amount(metrics.Clicks);
        const impressions = metrics.Impressions == null ? null : amount(metrics.Impressions);
        if (!spend && !sales && !orders && !clicks && !impressions) continue;
        let row = rows.get(id);
        if (!row) rows.set(id, row = { id, name, ...description, spend: slices.map(() => 0), sales: slices.map(() => 0), orders: slices.map(() => 0), clicks: slices.map(() => 0), impressions: slices.map(() => 0) });
        row.spend[index] += spend; row.sales[index] += sales; row.orders[index] += orders; row.clicks[index] += clicks;
        if (impressions == null) row.impressions = null;
        else if (row.impressions) row.impressions[index] += impressions;
      }
      if (isRecord(payload.agg)) currency = text(payload.agg.Currency) || currency;
      dataAsOf ||= text(payload.oppMeta.data_as_of);
      more = payload.oppMeta.has_next_page === true && payload.opps.length > 0;
    }
  };

  const queue = TOOLS[params.kind].flatMap(tool => slices.map((_, index) => ({ tool, index })));
  await Promise.all(Array.from({ length: PARALLEL_CALLS }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) await loadSlice(job.tool, job.index);
  }));
  return { slices, rows: [...rows.values()], currency, dataAsOf };
}
