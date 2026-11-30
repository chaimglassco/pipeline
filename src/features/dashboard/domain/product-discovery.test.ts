import { describe, expect, it } from "vitest";
import { discoverProductTerms, isCoveredByCatalog } from "./product-discovery";

const catalog = [
  { name: "Round U - 3/16 - 2 Pack", sku: "Glassco 3/16 Round U lead came 2 Pack", tag: "Lead Came" },
  { name: "Plastic Fids Set", sku: "PF-01", tag: "Complementary" },
  { name: "Whiting", sku: "W-16" },
];
const row = (term: string, orders: number, clicks = 10) => ({ term, sales: orders * 20, orders, spend: 5, impressions: 100, clicks });

describe("product discovery", () => {
  it("treats a term as covered when it names a tag or product we sell, or fits inside one product's tag, name and SKU", () => {
    expect(isCoveredByCatalog("lead came 3/16", catalog)).toBe(true);
    expect(isCoveredByCatalog("lead came for stained glass", catalog)).toBe(true);
    expect(isCoveredByCatalog("lead came 1/4 h channel", catalog)).toBe(true);
    expect(isCoveredByCatalog("plastic fid", catalog)).toBe(true);
    expect(isCoveredByCatalog("plastic fids for stained glass", catalog)).toBe(true);
    expect(isCoveredByCatalog("whiting powder", catalog)).toBe(true);
    expect(isCoveredByCatalog("glassco round", catalog)).toBe(true);
    expect(isCoveredByCatalog("zinc came", catalog)).toBe(false);
    expect(isCoveredByCatalog("3/16 round brass rod", catalog)).toBe(false);
    expect(isCoveredByCatalog("complementary colors", catalog)).toBe(true); // shortcut: a one-word tag hides any term containing it; rename the tag if that hides real ideas
  });

  it("drops terms we already sell (any order, or covered by the catalog) and ASIN targets, and ranks by clicks", () => {
    const result = discoverProductTerms([
      { productName: "Lead Came", terms: [row("lead came 3/16", 0), row("lead came for stained glass", 38), row("Zinc  Came", 0, 12), row("b0dysbw3x5", 0), row("lead came 1/4 h channel", 0, 40), row("copper foil", 0, 5), row("soldering iron", 0, 0)] },
      { productName: "Plastic Fids", terms: [row("zinc came", 0, 8), row("copper foil", 1)] },
    ], catalog);
    expect(result.map(candidate => candidate.term)).toEqual(["zinc came", "soldering iron"]); // zero-click terms stay
    expect(result[0]).toMatchObject({ clicks: 20, orders: 0, foundVia: ["Lead Came", "Plastic Fids"] });
  });
});
