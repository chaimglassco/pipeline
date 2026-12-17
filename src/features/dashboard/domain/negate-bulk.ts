import { SP_BULK_HEADER, SP_BULK_SHEET } from "./campaign-bulk";

// shortcut: every Sponsored Brands campaign is taken as multi-ad-group (all 32 were in Dec 2026), add Amazon's older "Sponsored Brands Campaigns" sheet if one with a read-only ad group shows up.
const SB_BULK_SHEET = "SB Multi Ad Group Campaigns";
const SB_BULK_HEADER = ["Product", "Entity", "Operation", "Campaign ID", "Portfolio ID", "Ad Group ID", "Ad ID", "Keyword ID", "Product Targeting ID", "Campaign Name", "Ad Group Name", "Ad Name", "Start Date", "End Date", "State", "Brand Entity ID", "Budget Type", "Budget", "Bid Optimization", "Product Location", "Bid", "Placement", "Percentage", "Audience ID", "Shopper Cohort Percentage", "Shopper Cohort Type", "Keyword Text", "Match Type", "Native Language Keyword", "Native Language Locale", "Product Targeting Expression", "Landing Page URL", "Landing Page ASINs", "Landing Page Type", "Brand Name", "Consent To Translate", "Brand Logo Asset ID", "Brand Logo Crop", "Custom Images", "Creative Headline", "Creative ASINs", "Video Asset IDs", "Subpages", "Product Exclusions", "Ad Title", "Sites"];
export type NegativeMatch = "negativeExact" | "negativePhrase";
/** A search term and the ad group it is blocked in. `keyword`: a Sponsored Brands keyword matched it. */
export type Negative = { term: string; adType: string; campaignId: string; adGroupId: string; keyword: boolean };

/**
 * Upload rows that add each term as an ad-group negative, one sheet per Amazon template sheet that has rows.
 * An ASIN becomes negative product targeting, except where a Sponsored Brands keyword matched it: a keyword ad group takes it as a negative keyword.
 * Skipped (and counted): other ad types, missing IDs and terms over Amazon's 80 characters.
 */
export function negativeBulkSheets(negatives: Negative[], match: NegativeMatch) {
  const sheets = [{ name: SP_BULK_SHEET, product: "Sponsored Products", header: SP_BULK_HEADER, rows: [] as string[][] }, { name: SB_BULK_SHEET, product: "Sponsored Brands", header: SB_BULK_HEADER, rows: [] as string[][] }];
  let skipped = 0;
  for (const { term, adType, campaignId, adGroupId, keyword } of negatives) {
    const sheet = sheets[["SP", "SB"].indexOf(adType)];
    if (!sheet || !/^\d+$/.test(campaignId) || !/^\d+$/.test(adGroupId) || !term || term.length > 80) { skipped++; continue; }
    const asin = /^b0[a-z0-9]{8}$/i.test(term) && !keyword;
    const values: Record<string, string> = {
      Product: sheet.product, Entity: asin ? "Negative Product Targeting" : "Negative Keyword", Operation: "Create", "Campaign ID": campaignId, "Ad Group ID": adGroupId, State: "enabled",
      ...(asin ? { "Product Targeting Expression": `asin="${term.toUpperCase()}"` } : { "Keyword Text": term, "Match Type": match }),
    };
    sheet.rows.push(sheet.header.map(column => values[column] ?? ""));
  }
  const filled = sheets.filter(sheet => sheet.rows.length);
  return { sheets: filled, count: filled.reduce((sum, sheet) => sum + sheet.rows.length, 0), skipped };
}
