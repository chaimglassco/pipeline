import { describe, expect, it } from "vitest";
import type { AuditAd } from "./ppc-audit";
import { discoverFromBulk, discoverFromSearchQueries, ideaFromTerms } from "./product-discovery-ideas";

const ad = (values: Partial<AuditAd>): AuditAd => ({ entity: "searchterm", type: "Sponsored Products", campaign: "Campaign", campaignId: "1", adGroup: "", asin: "", sku: "", target: "", query: "", match: "", placement: "", strategy: "", state: "enabled", bid: 0, spend: 1, sales: 0, orders: 0, clicks: 1, impressions: 10, ...values });
const productAd = (sku: string) => ad({ entity: "productad", sku, spend: 0, clicks: 0, impressions: 0 });

describe("product ideas from a bulk file", () => {
  const found = discoverFromBulk([
    productAd("Glassco 1/8 U Channel 2Ft ea 12 Pack"), productAd("Whiting Powder 16 oz"), productAd("Whiting Powder 16 oz"),
    ad({ query: "Faux  Stained Glass Leading", clicks: 4, spend: 2 }), ad({ query: "faux stained glass leading", campaignId: "2", portfolio: "Lead Came", clicks: 3, spend: 1 }),
    ad({ query: "lead strips for stained glass", clicks: 2 }),
    ad({ query: "zinc came 1/4", clicks: 5 }), ad({ query: "1/8 u zinc came" }), ad({ query: "1/8 h zinc came" }),
    ad({ query: "gel flux for stained glass", orders: 1, sales: 12 }),
    ad({ query: "b0dysbw3x5", clicks: 9 }), ad({ query: "whiting powder" }), ad({ query: "bucky barnes plush", clicks: 2 }),
    ad({ query: "zinc came 1/4", placement: "Top of search", clicks: 5 }),
  ]);

  it("reads what we sell from the Product Ad rows, once per SKU", () => {
    expect(found.catalog).toEqual(["Glassco 1/8 U Channel 2Ft ea 12 Pack", "Whiting Powder 16 oz"]);
  });

  it("groups zero-order searches into ideas, merged across campaigns and ranked by clicks", () => {
    expect(found.ideas.map(idea => [idea.name, idea.clicks, idea.terms.map(term => term.term)])).toEqual([
      ["Faux / self-adhesive lead strip", 9, ["faux stained glass leading", "lead strips for stained glass"]],
      ["Zinc came: H channel and sizes beyond 1/8 U", 6, ["zinc came 1/4", "1/8 h zinc came"]],
    ]);
    expect(found.ideas[0]).toMatchObject({ verdict: "Not sold", source: "rule", spend: 4 });
    expect(found.ideas[0].terms[0].foundVia).toEqual(["Campaign", "Lead Came"]); // portfolio when the row has one, else campaign
  });

  it("drops searches with an order, ASIN targets, the zinc size we sell and searches the catalog covers", () => {
    const everything = [...found.ideas.flatMap(idea => idea.terms), ...found.unsorted].map(term => term.term);
    for (const term of ["gel flux for stained glass", "b0dysbw3x5", "1/8 u zinc came", "whiting powder"]) expect(everything).not.toContain(term);
  });

  it("leaves searches no rule or product covers in the unsorted pile", () => {
    expect(found.unsorted.map(term => term.term)).toEqual(["bucky barnes plush"]);
    expect(found.searchTerms).toBe(8);
  });

  it("adds up an idea's terms", () => {
    expect(ideaFromTerms("Idea", "Not sold", "ai", [{ term: "a", clicks: 1, impressions: 5, spend: 0.5, foundVia: [] }, { term: "b", clicks: 3, impressions: 9, spend: 1, foundVia: [] }])).toMatchObject({ clicks: 4, spend: 1.5, terms: [{ term: "b" }, { term: "a" }] });
  });
});

describe("product ideas from a search query report", () => {
  const rows = [
    ['Brand=["Glassco"]', 'Reporting Range=["Weekly"]', 'Select week=["Week 48 | 2026-11-22 - 2026-11-28 2026"]'],
    ["Search Query", "Search Query Volume", "Impressions: Brand Count", "Clicks: Brand Count", "Purchases: Total Count", "Purchases: Brand Count", "Purchases: Price (Median)"],
    ["horseshoe nails", "436", "53", "0", "21", "0", "9.99"],
    ["Glass Etching Cream", "1494", "147", "1", "151", "0", "19.99"],
    ["whiting", "477", "300", "20", "35", "3", "12.99"],
    ["lead came for stained glass", "900", "500", "30", "10", "0", ""],
    ["hobbies", "21805", "217", "1", "85", "0", "9.99"],
  ];
  const found = discoverFromSearchQueries(rows, [{ name: "Round U - 3/16 - 2 Pack", tag: "Lead Came" }]);

  it("reads the week and ranks ideas by search volume", () => {
    expect(found).toMatchObject({ start: "2026-11-22", end: "2026-11-28", searchTerms: 5 });
    expect(found.ideas.map(idea => [idea.name, idea.volume])).toEqual([["Glass etching", 1494], ["Horseshoe nails / layout pins", 436]]);
    expect(found.ideas[0].terms[0]).toMatchObject({ term: "glass etching cream", clicks: 1, impressions: 147, marketPurchases: 151, price: 19.99, spend: 0 });
  });

  it("drops queries our brand sold on or the catalog covers, and leaves the rest unsorted", () => {
    expect(found.unsorted.map(term => term.term)).toEqual(["hobbies"]);
  });

  it("rejects other CSVs", () => {
    expect(() => discoverFromSearchQueries([["a", "b"], ["1", "2"]])).toThrow("not a Search Query Performance report");
  });
});
