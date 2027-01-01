import { describe, expect, it } from "vitest";
import { adSalesSettledOn, bulkAdsToProductStatsCsv, importWeeklyPerformanceCsv, isSbPurchasedProductReport, parseWeeklyImportHistory, sbAdsByAsin, withWeeklyImportHistoryEntry, savedWeekFiles, withoutWeeklyReport } from "./weekly-csv-import";
import type { AuditAd } from "./ppc-audit";

const ads = { name: "ProductStats.csv", text: `Type,ASIN,Title,SKU,ShortName,Impressions,Clicks,Orders,Units,Sales,Conversion %,Spent,Cost Per Click,Clickthrough Rate %,ACOS %,ROAS
Products,B0FKD2VVCY,"Whiting Powder, 16 oz",Whiting,,10600,109,30,30,535.70,27.52,73.32,0.67,1.03,13.69,7.31
Display,B0FKD2VVCY,"Whiting Powder, 16 oz",Whiting,,1027,3,,,,,3.64,1.21,0.29,,
Products,B0OTHER001,Not ours,X,,5,1,,,,,0.10,0.10,1,,
Products,B0ADSONLY1,Ads only,Y,,50,2,,,,,1.10,0.55,4,,` };
const business = { name: "BusinessReport.csv", text: `﻿(Parent) ASIN,(Child) ASIN,Title,Sessions - Total,Units Ordered,Ordered Product Sales,Total Order Items
B0HMP4HMKH,B0FKD2VVCY,"Whiting Powder, 16 oz",208,62,"$1,036.39",62
B0SALESONL,B0SALESONL,Organic only,40,3,$59.97,3` };

describe("weekly CSV import", () => {
  it("adds ad-type rows per ASIN, joins Business Report totals, and imports only catalog ASINs", () => {
    const { snapshots, missing } = importWeeklyPerformanceCsv([business, ads], ["B0FKD2VVCY", "b0adsonly1", "B0SALESONL", "B0NOTHERE1"], "2026-11-11");
    expect(missing).toEqual(["B0NOTHERE1"]);
    expect(snapshots.map(s => s.asin)).toEqual(["B0FKD2VVCY", "B0ADSONLY1", "B0SALESONL"]);
    expect(snapshots[0]).toMatchObject({ startDate: "2026-11-11", endDate: "2026-11-17", metricsRevision: 4 });
    expect(snapshots[0].metrics).toMatchObject({ spend: 76.96, ppcSales: 535.7, ppcOrders: 30, ppcClicks: 112, ppcImpressions: 11627, totalSales: 1036.39, totalOrders: 62, totalUnits: 62, totalSessions: 208, acos: 14.37 });
    expect(snapshots[1].metrics).toMatchObject({ spend: 1.1, totalSales: 0 });
    expect(snapshots[2].metrics).toMatchObject({ spend: 0, totalSales: 59.97, totalOrders: 3 });
  });

  it("imports one export alone and keeps the other side's saved numbers", () => {
    const [saved] = importWeeklyPerformanceCsv([business, ads], ["B0FKD2VVCY"], "2026-11-11").snapshots;
    const adsOnly = importWeeklyPerformanceCsv([{ ...ads, text: ads.text.replace("73.32", "10.00") }], ["B0FKD2VVCY"], "2026-11-11", () => saved).snapshots[0];
    expect(adsOnly.metrics).toMatchObject({ spend: 13.64, ppcSales: 535.7, totalSales: 1036.39, totalSessions: 208 });
    expect(adsOnly.freshness.salesDataAsOf).toBe("Imported BusinessReport.csv");
    const salesOnly = importWeeklyPerformanceCsv([business], ["B0FKD2VVCY", "B0ADSONLY1"], "2026-11-11", () => saved);
    expect(salesOnly.missing).toEqual(["B0ADSONLY1"]);
    expect(salesOnly.snapshots[0].metrics).toMatchObject({ spend: 76.96, totalSales: 1036.39 });
    expect(importWeeklyPerformanceCsv([business], ["B0FKD2VVCY"], "2026-11-11").snapshots[0].metrics).toMatchObject({ spend: 0, totalSales: 1036.39 });
  });

  it("requires at least one export and rejects malformed numbers", () => {
    expect(() => importWeeklyPerformanceCsv([{ name: "other.csv", text: "a,b\n1,2" }], ["B0FKD2VVCY"], "2026-11-11")).toThrow("Upload the Scale Insights Products export");
    const broken = { ...ads, text: ads.text.replace("73.32", "abc") };
    expect(() => importWeeklyPerformanceCsv([broken, business], ["B0FKD2VVCY"], "2026-11-11")).toThrow("ProductStats.csv, row 2: invalid spent.");
  });
});

describe("weekly import history", () => {
  it("keeps the newest 50 valid entries and drops malformed ones", () => {
    const entry = (index: number) => ({ id: `id-${index}`, importedAt: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString(), weekStart: "2026-11-11", files: ["a.csv"], products: 3, missing: 0, by: "Ana" });
    let history = {};
    for (let index = 0; index < 55; index += 1) history = withWeeklyImportHistoryEntry(history, entry(index));
    expect(Object.keys(history)).toHaveLength(50);
    expect(Object.keys(history)[0]).toBe("id-54");
    const parsed = parseWeeklyImportHistory(JSON.stringify({ version: 1, entries: { ...history, bad: { id: "bad", importedAt: "nope" } } }));
    expect(Object.keys(parsed)).toHaveLength(50);
  });
});

describe("bulk file as the PPC report", () => {
  it("sums product-ad rows per ASIN and ignores campaign, keyword and Sponsored Brands rows", () => {
    const ad = (entity: string, type: string, asin: string, spend: number, units?: number): AuditAd => ({ entity, type, campaign: "C, with comma", campaignId: "1", adGroup: "", asin, sku: "", target: "", query: "", match: "", placement: "", strategy: "", state: "enabled", bid: 0, spend, sales: spend * 10, orders: 1, clicks: 2, impressions: 100, ...(units == null ? {} : { units }) });
    const text = bulkAdsToProductStatsCsv([ad("productad", "Sponsored Products", "B0FKD2VVCY", 1.11, 2), ad("productad", "Sponsored Display", "B0FKD2VVCY", 2.22), ad("campaign", "Sponsored Products", "", 99), ad("keyword", "Sponsored Brands", "", 99), ad("productad", "Sponsored Products", "B000000002", 5, 1)]);
    const { snapshots, missing } = importWeeklyPerformanceCsv([{ name: "bulk.xlsx", text }], ["B0FKD2VVCY", "B000000009"], "2026-12-02");
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].metrics).toMatchObject({ spend: 3.33, ppcSales: 33.3, ppcOrders: 2, ppcUnits: 2, ppcClicks: 4, ppcImpressions: 200 });
    expect(missing).toEqual(["B000000009"]);
  });
});

it("settles a week's ad sales 8 days after it ends: 7 for Amazon's click window, 1 for reporting delay", () => {
  // Week of Wed Dec 2 to Tue Dec 8: a Dec 8 click can still earn a sale through Dec 15.
  expect(adSalesSettledOn("2026-12-02")).toBe("2026-12-16");
});

describe("Sponsored Brands split per product", () => {
  const header = ["Product", "Entity", "Campaign ID", "Ad ID", "Campaign Name", "Creative ASINs", "Impressions", "Clicks", "Spend", "Sales", "Orders", "Units"];
  const sbRow = (entity: string, id: string, asins = "", spend = "") => ["Sponsored Brands", entity, id, "", `C${id}`, asins, spend && "1000", spend && "40", spend, spend && "90", spend && "3", spend && "3"];
  const bulk = [{ name: "SB Multi Ad Group Campaigns", rows: [header, sbRow("Campaign", "1", "", "10"), sbRow("Ad", "1", "B000000001,B000000002"), sbRow("Campaign", "2", "", "6"), sbRow("Ad", "2", "B000000001, B000000003"), sbRow("Campaign", "3", "", "2")] },
    // A migrated campaign repeated in the older sheet counts once.
    { name: "Sponsored Brands Campaigns", rows: [header.filter(column => column !== "Ad ID"), ["Sponsored Brands", "Campaign", "1", "C1", "B000000009", "1000", "40", "10", "90", "3", "3"]] }];
  const report = [["Date", "Campaign Name", "Purchased ASIN", "14 Day New-to-brand Sales", "14 Day Total Sales", "14 Day Total Orders (#)", "14 Day Total Units (#)"],
    ["Dec 09, 2026", "C1", "B000000001", "60", "60.00", "2", "2"], ["Dec 10, 2026", "C1", "B000000002", "0", "20", "1", "1"], ["Dec 10, 2026", "C1", "B000000004", "0", "20", "1", "1"]];

  it("credits sales as Amazon did and shares spend by sales, evenly when a campaign had none", () => {
    expect(isSbPurchasedProductReport(report)).toBe(true);
    const { lines, notes } = sbAdsByAsin(bulk, report, "sb.xlsx");
    expect(Object.fromEntries(lines.map(line => [line.split(",")[1], line.split(",").slice(2).map(Number)]))).toEqual({
      // impressions, clicks, orders, units, sales, spend
      B000000001: [600 + 500, 24 + 20, 2, 2, 60, 6 + 3], B000000002: [200, 8, 1, 1, 20, 2], B000000004: [200, 8, 1, 1, 20, 2], B000000003: [500, 20, 0, 0, 0, 3],
    });
    expect(notes.join(" ")).toContain("$2.00 of SB spend is left out");
  });

  it("refuses a report that is not a Purchased product report", () => {
    expect(() => sbAdsByAsin(bulk, [["Campaign Name", "Spend"]], "x.csv")).toThrow("not a Sponsored Brands Purchased product report");
  });
});

describe("saved week files", () => {
  const snapshot = (asin: string, adsDataAsOf: string, salesDataAsOf: string, metrics = {}) => ({ metricsRevision: 4 as const, asin, country: "US" as const, startDate: "2026-08-26", endDate: "2026-09-01", currency: "USD",
    metrics: { spend: 10, ppcSales: 20, ppcOrders: 1, totalSales: 50, totalOrders: 2, ...metrics }, freshness: { adsDataAsOf, salesDataAsOf, salesDataThrough: "2026-09-01" }, warnings: [] }) as unknown as Parameters<typeof savedWeekFiles>[0][number];
  const upload = (id: string, importedAt: string, files: string[]) => ({ id, importedAt, weekStart: "2026-08-26", files, products: 1, missing: 0, by: "Ana" });

  it("names the newest file in use, not uploads that were replaced or only logged", () => {
    const history = [upload("1", "2026-09-02T00:00:00.000Z", ["old.xlsx"]), upload("2", "2026-09-03T00:00:00.000Z", ["new.xlsx + sb.csv"]), upload("3", "2026-09-04T00:00:00.000Z", ["gone.xlsx"])];
    expect(savedWeekFiles([snapshot("B012345671", "Imported old.xlsx", ""), snapshot("B012345672", "Imported new.xlsx + sb.csv", "")], history, "2026-08-26")).toEqual({
      ppc: { name: "new.xlsx", products: 2, importedAt: "2026-09-03T00:00:00.000Z", by: "Ana" },
      sb: { name: "sb.csv", products: 2, importedAt: "2026-09-03T00:00:00.000Z", by: "Ana" },
    });
    expect(savedWeekFiles([snapshot("B012345671", "2026-09-02", "2026-09-02")], history, "2026-08-26")).toEqual({});
  });

  it("leaves Scale Insights numbers alone and keeps a product that still has sales from them", () => {
    const result = withoutWeeklyReport([snapshot("B012345671", "2026-09-02", "2026-09-02"), snapshot("B012345672", "Imported a.xlsx", "2026-09-02"), snapshot("B012345673", "Imported a.xlsx", "", { totalSales: 0, totalOrders: 0 })], "2026-08-26", "ppc");
    expect(result.updated.map(item => [item.asin, item.metrics.spend, item.metrics.totalSales])).toEqual([["B012345672", 0, 50]]);
    expect(result.removed.map(item => item.asin)).toEqual(["B012345673"]);
  });
});
