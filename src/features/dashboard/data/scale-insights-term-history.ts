import { ScaleInsightsDataError, unwrapScaleInsightsPayload, type ScaleInsightsToolCaller } from "./scale-insights-performance";
import { amazonCampaignUrl } from "../domain/ppc-audit";
import { opportunityTermKey } from "../domain/opportunity-history";
import { parseExactTargetCoverage } from "./scale-insights-untargeted-opportunities";
import { termHistorySlices, type TermHistory, type TermHistoryKind, type TermHistoryPart, type TermHistoryRow, type TermTargeting } from "../domain/term-history";

const TOOLS: Record<TermHistoryKind, string[]> = {
  str: ["get_search_term_performance"],
  targets: ["get_keyword_performance", "get_target_performance"],
  campaigns: ["get_product_ads_performance"],
};
const PRODUCT_ADS = "get_product_ads_performance";
const AD_TYPES: Record<string, string> = { SP: "Sponsored Products", SB: "Sponsored Brands", SD: "Sponsored Display" };
const PARALLEL_CALLS = 6;
const ASIN = /^b0[a-z0-9]{8}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

function amount(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(text(value).replace(/[^\d.-]/g, "") || NaN);
  if (!Number.isFinite(parsed)) throw new ScaleInsightsDataError("invalid_response", "Scale Insights returned a row without readable numbers.");
  return parsed;
}

/** Search terms merge across campaigns. Keywords and targets stay one row each, by their Amazon ID. */
function describe(kind: TermHistoryKind, metrics: Record<string, unknown>) {
  if (kind === "campaigns") {
    const adType = text(metrics.ad_type), id = String(metrics.campaign_id ?? "");
    return { id, name: text(metrics.campaign_name) || id, detail: AD_TYPES[adType] ?? adType, campaignUrl: amazonCampaignUrl(adType, id) };
  }
  if (kind === "str") {
    const name = text(metrics.SearchTerm);
    return { id: name.toLowerCase(), name, detail: "" };
  }
  const name = text(metrics.Keyword) || text(metrics.TargetText);
  const type = text(metrics.MatchType) || text(metrics.TargetType);
  const campaign = text(metrics.CampaignName);
  return { id: text(metrics.KeywordId) || text(metrics.TargetId) || `${name}|${type}|${campaign}`, name, detail: type, campaign, campaignUrl: amazonCampaignUrl(text(metrics.AdType), text(metrics.CampaignId)) };
}

type Range = { startDate: string; endDate: string };
/** Every row of one report, with the report details of its first page. */
async function loadReport(tool: string, { asin, country }: { asin: string; country: string }, { startDate, endDate }: Range, callTool: ScaleInsightsToolCaller) {
  const rows: Record<string, unknown>[] = [];
  let currency = "", dataAsOf = "";
  for (let page = 1, more = true; more; page += 1) {
    // The product ads report pages by page_size (at most 100) and returns rows and meta, not opps and oppMeta.
    const productAds = tool === PRODUCT_ADS;
    const payload = unwrapScaleInsightsPayload(await callTool(tool, {
      asin_list: [asin], country, start_date: startDate, end_date: endDate, page, ...productAds ? { page_size: 100, sort_by: "spend" } : { mode: "raw", sort_by: "cost", count: 500 },
    }));
    if (productAds && Array.isArray(payload.rows) && isRecord(payload.meta)) {
      rows.push(...payload.rows.filter(isRecord).map(row => ({ ...row, Spend: row.spend, Sales: row.sales, Orders: row.orders, Clicks: row.clicks, Impressions: row.impressions })));
      more = payload.meta.has_next_page === true && payload.rows.length > 0;
      continue;
    }
    // A quota or error reply has no row list. Failing here keeps missing data from showing as zeros.
    if (!Array.isArray(payload.opps) || !isRecord(payload.oppMeta)) throw new ScaleInsightsDataError("invalid_response", "Scale Insights did not return the report. Its request limit may be used up; try again later.");
    rows.push(...payload.opps.map(item => isRecord(item) && isRecord(item.metrics) ? item.metrics : {}));
    if (isRecord(payload.agg)) currency ||= text(payload.agg.Currency);
    dataAsOf ||= text(payload.oppMeta.data_as_of);
    more = payload.oppMeta.has_next_page === true && payload.opps.length > 0;
  }
  return { rows, currency, dataAsOf };
}

/**
 * Which search terms of the last 90 days the product already targets itself. The keyword report leaves out keywords
 * without impressions, so exact keywords are also looked up directly (at most 100 terms per call).
 */
export async function loadTermTargeting(params: { asin: string; country: string; endDate: string }, callTool: ScaleInsightsToolCaller): Promise<TermTargeting> {
  const range = { startDate: termHistorySlices(params.endDate, "totals")[0].startDate, endDate: params.endDate };
  const [searches, keywords, targets] = await Promise.all(["get_search_term_performance", ...TOOLS.targets].map(tool => loadReport(tool, params, range, callTool)));
  const found = new Map<string, Set<string>>();
  const add = (name: string, type: string) => { const key = name.replace(/\+/g, " ").trim().replace(/\s+/g, " ").toLowerCase(); found.set(key, (found.get(key) ?? new Set()).add(type)); };
  keywords.rows.forEach(row => add(text(row.Keyword), text(row.MatchType).toLowerCase() || "keyword"));
  targets.rows.forEach(row => { if (ASIN.test(text(row.TargetText))) add(text(row.TargetText), "product"); });

  const terms = [...new Set(searches.rows.map(row => text(row.SearchTerm).toLowerCase()).filter(Boolean))];
  const queries = terms.filter(term => !ASIN.test(term));
  const batches = Array.from({ length: Math.ceil(queries.length / 100) }, (_, index) => queries.slice(index * 100, index * 100 + 100));
  const exact = new Map((await Promise.all(batches.map(async batch => [...parseExactTargetCoverage(
    await callTool("get_ppc_exact_coverage", { asin_list: [params.asin], country: params.country, start_date: range.startDate, end_date: range.endDate, query_list: batch }),
    { ...params, ...range, dataState: "Final" }, batch,
  )]))).flat());

  if (queries.length && !exact.size) throw new ScaleInsightsDataError("invalid_response", "Scale Insights could not check which search terms are targeted. Try again later.");

  return Object.fromEntries(terms.flatMap(term => {
    const types = new Set(found.get(term.replace(/\s+/g, " ")));
    const state = ASIN.test(term) ? "untargeted" : exact.get(opportunityTermKey("Search term", term));
    if (state === "targeted") types.add("exact");
    return types.size || state ? [[term, [...types].sort()]] : [];
  }));
}

export async function loadTermHistory(params: { asin: string; country: string; kind: TermHistoryKind; part: TermHistoryPart; endDate: string }, callTool: ScaleInsightsToolCaller): Promise<TermHistory> {
  const slices = termHistorySlices(params.endDate, params.part);
  const rows = new Map<string, TermHistoryRow>();
  let currency = "USD", dataAsOf = "";

  const loadSlice = async (tool: string, index: number) => {
    const report = await loadReport(tool, params, slices[index], callTool);
    for (const metrics of report.rows) {
      const { id, name, ...description } = describe(params.kind, metrics);
      if (!name) continue;
      const spend = amount(metrics.Spend), sales = amount(metrics.Sales), orders = amount(metrics.Orders), clicks = amount(metrics.Clicks);
      const impressions = metrics.Impressions == null ? null : amount(metrics.Impressions);
      if (!spend && !sales && !orders && !clicks && !impressions) continue;
      let row = rows.get(id);
      if (!row) rows.set(id, row = { id, name, ...description, spend: slices.map(() => 0), sales: slices.map(() => 0), orders: slices.map(() => 0), clicks: slices.map(() => 0), impressions: slices.map(() => 0) });
      row.spend[index] += spend; row.sales[index] += sales; row.orders[index] += orders; row.clicks[index] += clicks;
      if (params.kind === "str" && params.part === "totals") {
        const adType = text(metrics.AdType), campaignId = text(metrics.CampaignId), adGroupId = text(metrics.AdGroupId), keyword = adType === "SB" && Boolean(text(metrics.KeywordId));
        let source = (row.sources ??= []).find(item => item.adType === adType && item.campaignId === campaignId && item.adGroupId === adGroupId && item.keyword === keyword);
        if (!source) row.sources.push(source = { adType, campaignId, campaign: text(metrics.CampaignName), adGroupId, adGroup: text(metrics.AdGroupName), keyword, spend: slices.map(() => 0), orders: slices.map(() => 0), clicks: slices.map(() => 0) });
        source.spend[index] += spend; source.orders[index] += orders; source.clicks[index] += clicks;
      }
      if (impressions == null) row.impressions = null;
      else if (row.impressions) row.impressions[index] += impressions;
    }
    currency = report.currency || currency;
    dataAsOf ||= report.dataAsOf;
  };

  const queue = TOOLS[params.kind].flatMap(tool => slices.map((_, index) => ({ tool, index })));
  await Promise.all(Array.from({ length: PARALLEL_CALLS }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) await loadSlice(job.tool, job.index);
  }));
  return { slices, rows: [...rows.values()], currency, dataAsOf };
}
