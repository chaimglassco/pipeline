import { describe, expect, it } from "vitest";
import { parseBulkUntargetedStore, untargetedSalesFromBulk, withBulkUntargetedWeek, type BulkUntargetedWeek } from "./bulk-untargeted-sales";
import type { AuditAd } from "./ppc-audit";

const A = "B012345678", B = "B012345679";
const ad = (values: Partial<AuditAd>): AuditAd => ({ entity: "", type: "Sponsored Products", campaign: "C", campaignId: "1", adGroupId: "10", adGroup: "G", asin: "", sku: "", target: "", query: "", match: "", placement: "", strategy: "", state: "enabled", campaignState: "enabled", bid: 0, spend: 0, sales: 0, orders: 0, clicks: 0, impressions: 0, ...values });
const product = (asin: string, values: Partial<AuditAd> = {}) => ad({ entity: "productad", asin, clicks: 10, ...values });
const term = (query: string, values: Partial<AuditAd> = {}) => ad({ entity: "searchterm", query, match: "Broad", target: "came", impressions: 100, clicks: 5, spend: 2.1, sales: 20.2, orders: 1, ...values });
const terms = (ads: AuditAd[], asins = [A, B]) => untargetedSalesFromBulk(ads, asins)!.rows.map(row => `${row.asin} ${row.term}`);

describe("untargetedSalesFromBulk", () => {
  it("adds up a term across campaigns and keeps only terms that sold", () => {
    const result = untargetedSalesFromBulk([product(A), product(A, { campaignId: "2" }), term("Zinc  Came"), term("zinc came", { campaignId: "2", orders: 0, sales: 0, spend: 0.2 }), term("no sale", { orders: 0, sales: 0 }), term("b0abcdef12"), term("glasspaint", { sales: 5 })], [A])!;
    expect(result.rows).toEqual([
      { asin: A, term: "B0ABCDEF12", type: "Product ASIN", impressions: 100, clicks: 5, spend: 2.1, sales: 20.2, orders: 1 },
      { asin: A, term: "zinc came", type: "Search term", impressions: 200, clicks: 10, spend: 2.3, sales: 20.2, orders: 1 },
      // Ten letters is a word, not an ASIN.
      { asin: A, term: "glasspaint", type: "Search term", impressions: 100, clicks: 5, spend: 2.1, sales: 5, orders: 1 },
    ]);
  });
  it("leaves out terms the same product already targets exactly, in any of its live ad groups", () => {
    const exact = (values: Partial<AuditAd> = {}) => ad({ entity: "keyword", match: "Exact", target: "Zinc Came", campaignId: "2", ...values });
    const base = [product(A), term("zinc came")];
    expect(terms(base)).toEqual([`${A} zinc came`]);
    expect(terms([...base, product(A, { campaignId: "2" }), exact()])).toEqual([]);
    // Another product's keyword, a phrase keyword, a negative and a paused keyword, ad group, campaign or ad do not cover it.
    expect(terms([...base, product(B, { campaignId: "2" }), exact()])).toHaveLength(1);
    for (const other of [{ match: "Phrase" }, { entity: "negativekeyword", match: "Negative Exact" }, { state: "paused" }, { campaignState: "paused" }]) expect(terms([...base, product(A, { campaignId: "2" }), exact(other)])).toHaveLength(1);
    expect(terms([...base, product(A, { campaignId: "2" }), ad({ entity: "adgroup", campaignId: "2", state: "paused" }), exact()])).toHaveLength(1);
    expect(terms([...base, product(A, { campaignId: "2", state: "paused" }), exact()])).toHaveLength(1);
    // An exact keyword that served the term as a close variant covers it.
    expect(terms([product(A), term("zinc cames", { match: "Exact", target: "zinc came" })])).toEqual([]);
  });
  it("leaves out product ASINs that are already product targets", () => {
    const base = [product(A), term("b0abcdef12", { target: "substitutes", match: "" })];
    expect(terms(base)).toEqual([`${A} B0ABCDEF12`]);
    for (const target of ['asin="B0ABCDEF12"', 'asin-expanded="B0ABCDEF12"']) expect(terms([...base, ad({ entity: "producttargeting", target })])).toEqual([]);
  });
  it("credits a term only when one product took every click, and counts the rest as shared", () => {
    expect(terms([product(A), product(B, { clicks: 0 }), term("zinc came")])).toEqual([`${A} zinc came`]);
    expect(untargetedSalesFromBulk([product(A), product(B), term("zinc came"), term("no sale", { orders: 0 })], [A, B])).toEqual({ rows: [], shared: [{ asin: A, terms: 1 }, { asin: B, terms: 1 }] });
    expect(terms([product(A), term("zinc came")], [B])).toEqual([]);
  });
  it("reports a file without Sponsored Products search terms as unknown, not as empty", () => {
    expect(untargetedSalesFromBulk([product(A), term("zinc came", { type: "Sponsored Brands" })], [A])).toBeNull();
  });
});

it("replaces a week, keeps the others and drops damaged weeks", () => {
  const week = (weekStart: string, file = "a.xlsx"): BulkUntargetedWeek => ({ weekStart, endDate: weekStart, file, dataAsOf: "2026-09-09T10:00:00.000Z", rows: [{ asin: A, term: "zinc came", type: "Search term", impressions: 1, clicks: 1, spend: 1, sales: 2, orders: 1 }], shared: [{ asin: B, terms: 2 }] });
  const store = withBulkUntargetedWeek(withBulkUntargetedWeek(withBulkUntargetedWeek({}, week("2026-08-19")), week("2026-08-26")), week("2026-08-26", "b.xlsx"));
  expect(Object.values(store).map(item => [item.weekStart, item.file])).toEqual([["2026-08-26", "b.xlsx"], ["2026-08-19", "a.xlsx"]]);
  expect(parseBulkUntargetedStore(JSON.stringify({ version: 1, entries: store }))).toEqual(store);
  expect(Object.keys(parseBulkUntargetedStore(JSON.stringify({ version: 1, entries: { ...store, "2026-08-12": { ...week("2026-08-12"), rows: [{ asin: A }] } } })))).toHaveLength(2);
  expect(parseBulkUntargetedStore("not json")).toEqual({});
});
