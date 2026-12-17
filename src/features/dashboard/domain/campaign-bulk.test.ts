import { describe, expect, it } from "vitest";
import { campaignBulkRows, DEFAULT_CAMPAIGN_SETTINGS, planCampaigns, SP_BULK_HEADER, type CampaignSettings } from "./campaign-bulk";

const settings = (change: Partial<CampaignSettings> = {}): CampaignSettings => ({ ...DEFAULT_CAMPAIGN_SETTINGS, sku: "GC-01", startDate: "2026-12-20", ...change });
const targets = ["hobby came", "Hobby Came", "b00hcmgoqs"].map(keyword => ({ keyword, sku: "", asin: "B012345678" }));
const records = (rows: string[][]) => rows.map(row => Object.fromEntries(SP_BULK_HEADER.map((column, index) => [column, row[index]]).filter(([, value]) => value)));

describe("campaign bulk file", () => {
  it("creates one campaign per search term, with ASINs as product targets and repeats left out", () => {
    const { campaigns, skipped } = planCampaigns(targets, settings());
    expect(skipped).toBe(0);
    expect(campaigns.map(campaign => campaign.name)).toEqual(["SP | GC-01 | hobby came | Exact", "SP | GC-01 | B00HCMGOQS | PT"]);
    const rows = records(campaignBulkRows(campaigns, settings(), { "hobby came": 1.2 }));
    expect(rows.map(row => row.Entity)).toEqual(["Campaign", "Ad Group", "Product Ad", "Keyword", "Campaign", "Ad Group", "Product Ad", "Product Targeting"]);
    expect(rows[0]).toEqual({ Product: "Sponsored Products", Entity: "Campaign", Operation: "Create", "Campaign ID": campaigns[0].name, "Campaign Name": campaigns[0].name, "Start Date": "20261220", "Targeting Type": "MANUAL", State: "enabled", "Daily Budget": "10", "Bidding Strategy": "Dynamic bids - down only" });
    expect(rows[2]).toMatchObject({ SKU: "GC-01", "Campaign ID": campaigns[0].name, "Ad Group ID": "hobby came | Exact" });
    expect(rows[3]).toMatchObject({ "Keyword Text": "hobby came", "Match Type": "exact", Bid: "1.2" });
    expect(rows[7]).toMatchObject({ "Product Targeting Expression": 'asin="B00HCMGOQS"', Bid: "0.75" });
  });

  it("groups keywords per match type, splits them and counts the ones Amazon would reject", () => {
    const list = ["a", "b", "c", "x".repeat(81)].map(keyword => ({ keyword, sku: "" }));
    const { campaigns, skipped } = planCampaigns(list, settings({ structure: "grouped", perCampaign: 2, matchTypes: ["exact", "phrase"] }));
    expect(skipped).toBe(1);
    expect(campaigns.map(({ name, adGroups }) => [name, adGroups[0].targets])).toEqual([["SP | GC-01 | Exact 1", ["a", "b"]], ["SP | GC-01 | Phrase 1", ["a", "b"]], ["SP | GC-01 | Exact 2", ["c"]], ["SP | GC-01 | Phrase 2", ["c"]]]);
  });
});
