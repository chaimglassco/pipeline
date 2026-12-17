import { expect, it } from "vitest";
import { negativeBulkSheets } from "./negate-bulk";

it("puts negatives in the sheet of their ad type, with ASINs as negative product targets", () => {
  const place = { campaignId: "11", adGroupId: "22", keyword: false };
  const { sheets, count, skipped } = negativeBulkSheets([
    { ...place, term: "hobby came", adType: "SP" }, { ...place, term: "b00hcmgoqs", adType: "SP" },
    { ...place, term: "lead came", adType: "SB", keyword: true }, { ...place, term: "b00hcmgoqs", adType: "SB", keyword: true },
    { ...place, term: "x", adType: "SD" }, { ...place, term: "x", adType: "SP", adGroupId: "" }, { ...place, term: "x".repeat(81), adType: "SP" },
  ], "negativePhrase");
  expect([count, skipped]).toEqual([4, 3]);
  const records = sheets.map(sheet => [sheet.name, ...sheet.rows.map(row => Object.fromEntries(sheet.header.map((column, index) => [column, row[index]]).filter(([, value]) => value)))]);
  const base = { Operation: "Create", "Campaign ID": "11", "Ad Group ID": "22", State: "enabled" };
  expect(records).toEqual([
    ["Sponsored Products Campaigns", { ...base, Product: "Sponsored Products", Entity: "Negative Keyword", "Keyword Text": "hobby came", "Match Type": "negativePhrase" }, { ...base, Product: "Sponsored Products", Entity: "Negative Product Targeting", "Product Targeting Expression": 'asin="B00HCMGOQS"' }],
    ["SB Multi Ad Group Campaigns", { ...base, Product: "Sponsored Brands", Entity: "Negative Keyword", "Keyword Text": "lead came", "Match Type": "negativePhrase" }, { ...base, Product: "Sponsored Brands", Entity: "Negative Keyword", "Keyword Text": "b00hcmgoqs", "Match Type": "negativePhrase" }],
  ]);
});
