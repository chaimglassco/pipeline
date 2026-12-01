import { describe, expect, it } from "vitest";
import type { AuditAd } from "./ppc-audit";
import { discoverFromBulk, ideaFromTerms } from "./product-discovery-ideas";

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
