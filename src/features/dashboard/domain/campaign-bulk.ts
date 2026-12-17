/** Sheet name and header row of Amazon's bulk upload template (AdvertisingBulksheetTemplate-seller.xlsx); Amazon reads both exactly. */
export const SP_BULK_SHEET = "Sponsored Products Campaigns";
export const SP_BULK_HEADER = ["Product", "Entity", "Operation", "Campaign ID", "Ad Group ID", "Portfolio ID", "Ad ID", "Keyword ID", "Product Targeting ID", "Campaign Name", "Ad Group Name", "Start Date", "End Date", "Targeting Type", "State", "Daily Budget", "SKU", "Ad Group Default Bid", "Bid", "Keyword Text", "Native Language Keyword", "Native Language Locale", "Match Type", "Bidding Strategy", "Placement", "Percentage", "Product Targeting Expression", "Audience ID", "Shopper Cohort Percentage", "Shopper Cohort Type", "Sites", "Off-Amazon ad serving", "Video Asset ID", "Video Headline", "Video Description", "Video Optimized Text"];

/** A keyword (or ASIN) to target and the SKU its campaign advertises. `cpc` is its cost per click in the report, when known. */
export type CampaignTarget = { keyword: string; sku: string; asin?: string; cpc?: number | null };
export type KeywordMatchType = "exact" | "phrase" | "broad";
export const BIDDING_STRATEGIES = ["Dynamic bids - down only", "Dynamic bids - up and down", "Fixed bid"];
/**
 * `structure`: "single" makes one campaign per keyword, "grouped" puts the keywords of a product together, `perCampaign` at a time (null: all in one campaign). Each structure keeps its own name templates.
 * Names are templates: {keyword} (single only), {match}, {sku}, {asin} and {n} (grouped only: the campaign's number in the split) are filled per campaign.
 * `sku` is the typed list of SKUs (one per line or comma separated); when filled, every campaign advertises all of them instead of each target's own SKU.
 * `startDate` is YYYY-MM-DD. `portfolioId` (optional) is the Amazon portfolio every campaign is created in.
 */
export type CampaignSettings = { structure: "single" | "grouped"; perCampaign: number | null; campaignName: string; adGroupName: string; groupCampaignName: string; groupAdGroupName: string; matchTypes: KeywordMatchType[]; dailyBudget: number; bid: number; strategy: string; startDate: string; sku: string; portfolioId: string };
export const DEFAULT_CAMPAIGN_SETTINGS: CampaignSettings = { structure: "single", perCampaign: null, campaignName: "SP | {sku} | {keyword} | {match}", adGroupName: "{keyword} | {match}", groupCampaignName: "SP | {sku} | {match}", groupAdGroupName: "{match}", matchTypes: ["exact"], dailyBudget: 10, bid: 0.75, strategy: BIDDING_STRATEGIES[0], startDate: "", sku: "", portfolioId: "" };
/** `targets` are keywords, or ASINs when `match` is "PT". Every ad group advertises every SKU. */
export type PlannedCampaign = { name: string; match: KeywordMatchType | "PT"; skus: string[]; adGroups: { name: string; targets: string[] }[] };

/** Amazon's cap on keywords (and on product targets) in one ad group. */
const AD_GROUP_LIMIT = 1000;
export const parseSkus = (text: string) => [...new Set(text.split(/[\n,]/).map(sku => sku.trim()).filter(Boolean))];

/**
 * Single: one campaign per keyword and match type. Grouped: the keywords that advertise the same SKUs, `perCampaign` at a time in list order, get one campaign per match type, split into ad groups of 1,000.
 * Campaigns of one split are told apart by {n}; a campaign name without it gets the number at the end.
 * Keywords that are ASINs go to product targeting campaigns ("PT") instead. A keyword repeated for the same SKUs is planned once, since Amazon rejects the repeat.
 * Skipped (counted per keyword): no SKU, a keyword over Amazon's 80 characters, or a name that is empty, over Amazon's limit (campaign 128, ad group 255 less room for an ad group number) or already used by another campaign.
 */
export function planCampaigns(targets: CampaignTarget[], settings: CampaignSettings) {
  const typed = parseSkus(settings.sku), grouped = settings.structure === "grouped";
  // Targets that share one campaign per match type: a keyword alone (single), or every target of one SKU set and kind (grouped).
  const buckets = new Map<string, { skus: string[]; asin: string; pt: boolean; targets: string[]; seen: Set<string> }>();
  let skipped = 0;
  for (const target of targets) {
    const text = target.keyword.trim(), skus = typed.length ? typed : target.sku.trim() ? [target.sku.trim()] : [];
    if (!text || text.length > 80 || !skus.length) { skipped++; continue; }
    const pt = /^b0[a-z0-9]{8}$/i.test(text), keyword = pt ? text.toUpperCase() : text;
    const key = JSON.stringify([skus, pt, grouped ? "" : keyword.toLowerCase()]);
    const bucket = buckets.get(key) ?? { skus, asin: target.asin || "", pt, targets: [], seen: new Set<string>() };
    buckets.set(key, bucket);
    if (bucket.seen.has(keyword.toLowerCase())) continue;
    bucket.seen.add(keyword.toLowerCase());
    bucket.targets.push(keyword);
  }
  const campaigns: PlannedCampaign[] = [];
  const names = new Set<string>();
  const size = grouped && (settings.perCampaign ?? 0) >= 1 ? Math.floor(settings.perCampaign!) : Infinity;
  for (const bucket of buckets.values()) {
    const per = Math.min(size, bucket.targets.length), numbered = bucket.targets.length > per;
    for (let start = 0, n = 1; start < bucket.targets.length; start += per, n++) {
      const targets = bucket.targets.slice(start, start + per);
      let failed = false;
      for (const match of bucket.pt ? ["PT" as const] : settings.matchTypes) {
        const tokens: Record<string, string | undefined> = { keyword: grouped ? undefined : targets[0], match: match === "PT" ? "PT" : match[0].toUpperCase() + match.slice(1), sku: bucket.skus[0], asin: bucket.asin, n: grouped ? String(n) : undefined };
        // A token with no value here ({keyword} in a grouped campaign) stays as typed, so it shows in the preview.
        const fill = (template: string) => template.replace(/\{(keyword|match|sku|asin|n)\}/gi, (whole, token: string) => tokens[token.toLowerCase()] ?? whole).trim();
        const template = grouped ? settings.groupCampaignName : settings.campaignName;
        const name = fill(numbered && !/\{n\}/i.test(template) ? `${template} {n}` : template), adGroup = fill(grouped ? settings.groupAdGroupName : settings.adGroupName);
        if (!name || name.length > 128 || !adGroup || adGroup.length > 250 || names.has(name.toLowerCase())) { failed = true; continue; }
        names.add(name.toLowerCase());
        const adGroups: PlannedCampaign["adGroups"] = [];
        for (let i = 0; i < targets.length; i += AD_GROUP_LIMIT) adGroups.push({ name: i ? `${adGroup} ${i / AD_GROUP_LIMIT + 1}` : adGroup, targets: targets.slice(i, i + AD_GROUP_LIMIT) });
        campaigns.push({ name, match, skus: bucket.skus, adGroups });
      }
      if (failed) skipped += targets.length;
    }
  }
  return { campaigns, skipped };
}

/**
 * Upload rows that create each campaign with its ad groups, one product ad per SKU, and its targets. On Create, Amazon links the rows by the name typed in the ID columns.
 * `bids` holds the keywords with a bid of their own, keyed by the keyword in lower case; every other target gets `settings.bid`.
 */
export function campaignBulkRows(campaigns: PlannedCampaign[], settings: CampaignSettings, bids: Record<string, number> = {}) {
  const row = (values: Record<string, string>) => SP_BULK_HEADER.map(column => values[column] ?? "");
  const bid = String(settings.bid);
  return campaigns.flatMap(c => {
    const base = { Product: "Sponsored Products", Operation: "Create", "Campaign ID": c.name, State: "enabled" };
    return [
      row({ ...base, Entity: "Campaign", "Portfolio ID": settings.portfolioId.trim(), "Campaign Name": c.name, "Start Date": settings.startDate.replace(/-/g, ""), "Targeting Type": "MANUAL", "Daily Budget": String(settings.dailyBudget), "Bidding Strategy": settings.strategy }),
      ...c.adGroups.flatMap(g => {
        const group = { ...base, "Ad Group ID": g.name };
        return [
          row({ ...group, Entity: "Ad Group", "Ad Group Name": g.name, "Ad Group Default Bid": bid }),
          ...c.skus.map(sku => row({ ...group, Entity: "Product Ad", SKU: sku })),
          ...g.targets.map(target => {
            const own = String(bids[target.toLowerCase()] ?? settings.bid);
            return row(c.match === "PT"
              ? { ...group, Entity: "Product Targeting", Bid: own, "Product Targeting Expression": `asin="${target}"` }
              : { ...group, Entity: "Keyword", Bid: own, "Keyword Text": target, "Match Type": c.match });
          }),
        ];
      }),
    ];
  });
}
