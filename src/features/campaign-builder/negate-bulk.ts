/** Sheet name and header row of Amazon's bulk upload template (AdvertisingBulksheetTemplate-seller.xlsx); Amazon reads both exactly. */
export const SP_BULK_SHEET = "Sponsored Products Campaigns";
export const SP_BULK_HEADER = [
  "Product",
  "Entity",
  "Operation",
  "Campaign ID",
  "Ad Group ID",
  "Portfolio ID",
  "Ad ID",
  "Keyword ID",
  "Product Targeting ID",
  "Campaign Name",
  "Ad Group Name",
  "Start Date",
  "End Date",
  "Targeting Type",
  "State",
  "Daily Budget",
  "SKU",
  "Ad Group Default Bid",
  "Bid",
  "Keyword Text",
  "Native Language Keyword",
  "Native Language Locale",
  "Match Type",
  "Bidding Strategy",
  "Placement",
  "Percentage",
  "Product Targeting Expression",
  "Audience ID",
  "Shopper Cohort Percentage",
  "Shopper Cohort Type",
  "Sites",
  "Off-Amazon ad serving",
  "Video Asset ID",
  "Video Headline",
  "Video Description",
  "Video Optimized Text",
];
export type NegativeMatch = "negativeExact" | "negativePhrase";
export type NegativeLevel = "campaign" | "adGroup";

/** A keyword the way Amazon saves it: `5/64" lead came` is kept as `5 64 lead came`. Two apostrophes are an inch mark too. */
export const keywordText = (text: string) =>
  text.replace(/(?:''|[^\p{L}\p{M}\p{N}.'&+-])+/gu, " ").trim();
/** What a keyword and a search are compared by: Amazon ignores case and every mark between the words. */
export const termKey = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

const ASIN = /^b0[a-z0-9]{8}$/i;
export const isAsin = (term: string) => ASIN.test(term.trim());
/** Amazon's limit for a negative phrase; a negative exact takes 10 words. */
export const fitsNegativePhrase = (term: string) => keywordText(term).split(" ").length <= 4;

const ENTITY_AT = SP_BULK_HEADER.indexOf("Entity");
const STATE_AT = SP_BULK_HEADER.indexOf("State");
/** The same upload rows with every ad group negative created paused, so it blocks nothing until it is enabled. Amazon creates a campaign negative only as enabled, so those are left as they are. */
export const pauseAdGroupNegatives = (rows: string[][]) =>
  rows.map((row) =>
    /^Negative (Keyword|Product Targeting)$/.test(row[ENTITY_AT])
      ? row.with(STATE_AT, "paused")
      : row,
  );
