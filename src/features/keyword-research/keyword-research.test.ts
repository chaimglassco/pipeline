import { describe, expect, it } from "vitest";
import type { AuditAd } from "@/features/dashboard/domain/ppc-audit";
import { addKeywords, clearSource, EMPTY_KEYWORD_LISTS, keywordAcos, keywordsFromBulk, keywordsToCsv, moveTagged, parseKeywords, parseSavedKeywordLists, returnAll, returnKeyword, tagKeyword } from "./keyword-research";

describe("keyword tagging", () => {
  it("keeps keywords with every must-contain word and lets an exclude word win", () => {
    expect(tagKeyword("Lead Came for stained glass", ["lead", "came"], [])).toBe("KEEP");
    expect(tagKeyword("lead free solder", ["lead", "came"], [])).toBe("");
    expect(tagKeyword("lead came kit", ["lead"], ["kit"])).toBe("EXCLUDE");
    expect(tagKeyword("zinc came", [" ", ""], ["  "])).toBe(""); // blank boxes tag nothing
  });

  it("keeps keywords with any must-contain word when matching is OR", () => {
    expect(tagKeyword("zinc came", ["lead", "zinc"], [])).toBe("");
    expect(tagKeyword("zinc came", ["lead", "zinc"], [], "any")).toBe("KEEP");
    expect(tagKeyword("brass rod", ["lead", "zinc"], [], "any")).toBe("");
    expect(tagKeyword("zinc came kit", ["lead", "zinc"], ["kit"], "any")).toBe("EXCLUDE");
  });
});

describe("reading keywords", () => {
  it("reads a Helium 10 CSV by header name and skips repeated phrases", () => {
    const csv = 'Keyword Phrase,Cerebro IQ Score,Search Volume,CPR\r\n"lead came, 3/16",12,"1,250",8\r\nzinc came,5,-,-\r\nZinc  Came,5,90,3\r\n';
    expect(parseKeywords(csv)).toEqual([{ phrase: "lead came, 3/16", volume: 1250, cpr: 8 }, { phrase: "zinc came", volume: null, cpr: null }]);
  });

  it("reads a Brand Analytics search query report, skipping its first info line", () => {
    const csv = 'Brand=["Glassco"],Reporting Range=["Weekly"],Select week=["Week 48 | 2026-11-22 - 2026-11-28 2026"]\r\n"Search Query","Search Query Score","Search Query Volume","Impressions: Total Count"\r\n"glass cutter","2","8178","900"\r\n"horseshoe nails","9","436","53"\r\n';
    expect(parseKeywords(csv)).toEqual([{ phrase: "glass cutter", volume: null, cpr: null, sqpVolume: 8178 }, { phrase: "horseshoe nails", volume: null, cpr: null, sqpVolume: 436 }]);
    // The same keyword from H10 and SQP becomes one row with both volumes, whichever file comes first.
    const h10 = parseKeywords("Keyword Phrase,Search Volume,CPR\nGlass Cutter,20646,60");
    const both = { phrase: "Glass Cutter", volume: 20646, cpr: 60, sqpVolume: 8178 };
    expect(addKeywords(addKeywords(EMPTY_KEYWORD_LISTS, h10), parseKeywords(csv)).pending[0]).toEqual(both);
    expect(addKeywords(addKeywords(EMPTY_KEYWORD_LISTS, parseKeywords(csv)), h10).pending[0]).toEqual({ ...both, phrase: "glass cutter" });
    expect(keywordsToCsv([both])).toBe("Keyword Phrase,H10 SV,SQP SV,CPR\r\nGlass Cutter,20646,8178,60");
    expect(parseSavedKeywordLists(JSON.stringify({ version: 1, pending: [both], bank: [], removed: [] })).pending[0]).toEqual(both);
  });

  it("reads shopper searches from a bulk file with their ad results added up, most-clicked first", () => {
    const ad = (query: string, clicks: number, placement = "") => ({ query, clicks, placement, impressions: clicks * 10, spend: 0.1, sales: clicks > 3 ? 20 : 0, orders: clicks > 3 ? 1 : 0 }) as AuditAd;
    const found = keywordsFromBulk([ad("zinc came", 2), ad("Lead  Came", 3), ad("lead came", 4), ad("lead came", 9, "Top of search"), ad("b0dysbw3x5", 50), ad("", 5)]);
    expect(found).toEqual([
      { phrase: "lead came", volume: null, cpr: null, ads: { impressions: 70, clicks: 7, spend: 0.2, sales: 20, orders: 1 } },
      { phrase: "zinc came", volume: null, cpr: null, ads: { impressions: 20, clicks: 2, spend: 0.1, sales: 0, orders: 0 } },
    ]);
    expect(keywordAcos(found[0].ads!)).toBe(1);
    expect(keywordAcos(found[1].ads!)).toBeNull();
    expect(keywordsToCsv(found)).toBe("Keyword Phrase,H10 SV,SQP SV,CPR,Impressions,Clicks,Spend,Sales,Orders,ACOS %\r\nlead came,,,,70,7,0.2,20,1,1.00\r\nzinc came,,,,20,2,0.1,0,0,");
    const saved = parseSavedKeywordLists(JSON.stringify({ version: 1, pending: [], removed: [], bank: found }));
    expect(returnAll(saved, "bank").pending[0].ads).toEqual(found[0].ads); // ad results survive saving and moving back
    // Re-uploading fills ad results into keywords that were loaded without them.
    const old = { pending: [{ phrase: "lead came", volume: null, cpr: null }], bank: [], removed: [{ phrase: "zinc came", volume: 5, cpr: null }] };
    const refreshed = addKeywords(old, found);
    expect(refreshed.pending).toEqual([found[0]]);
    expect(refreshed.removed[0]).toEqual({ phrase: "zinc came", volume: 5, cpr: null, ads: found[1].ads });
  });

  it("reads rows pasted from Excel, with or without a header row", () => {
    expect(parseKeywords("lead came\t900\t8\nzinc came\t120\t3")).toEqual([{ phrase: "lead came", volume: 900, cpr: 8 }, { phrase: "zinc came", volume: 120, cpr: 3 }]);
    expect(parseKeywords("Keyword Phrase\tSearch Volume\tCPR\nlead came\t900\t8")).toEqual([{ phrase: "lead came", volume: 900, cpr: 8 }]);
  });
});

describe("sorting keywords into piles", () => {
  const lists = addKeywords(EMPTY_KEYWORD_LISTS, parseKeywords("lead came\t900\t8\nlead came kit\t50\t2\nzinc came\t120\t3"));

  it("moves KEEP rows to the bank and EXCLUDE rows to removed, leaving the rest", () => {
    const kept = moveTagged(lists, ["lead"], ["kit"], "KEEP");
    expect(kept.bank.map(k => k.phrase)).toEqual(["lead came"]);
    const removed = moveTagged(kept, ["lead"], ["kit"], "EXCLUDE");
    expect(removed.removed.map(k => k.phrase)).toEqual(["lead came kit"]);
    expect(removed.pending.map(k => k.phrase)).toEqual(["zinc came"]);
  });

  it("does not add a keyword that is already in any list", () => {
    const kept = moveTagged(lists, ["zinc"], [], "KEEP");
    expect(addKeywords(kept, parseKeywords("zinc came\t120\t3\nbrass came\t40\t1")).pending.map(k => k.phrase)).toEqual(["lead came", "lead came kit", "brass came"]);
  });

  it("returns a keyword to the pending list", () => {
    const back = returnKeyword(moveTagged(lists, ["zinc"], [], "KEEP"), "bank", "zinc came");
    expect(back.bank).toEqual([]);
    expect(back.pending[0].phrase).toBe("zinc came");
  });

  it("sends the whole bank back for another round", () => {
    const again = returnAll(moveTagged(lists, ["lead"], [], "KEEP"), "bank");
    expect(again.bank).toEqual([]);
    expect(again.pending.map(k => k.phrase)).toEqual(["lead came", "lead came kit", "zinc came"]);
  });

  it("clears one report: its numbers go, and keywords only that report had are deleted", () => {
    const h10 = parseKeywords("Keyword Phrase,Search Volume,CPR\nglass cutter,20646,60\nlead came,519,9\nodd one,-,-");
    const sqp = parseKeywords('"Search Query","Search Query Volume"\n"glass cutter","8178"\n"horseshoe nails","436"');
    const all = addKeywords(addKeywords(EMPTY_KEYWORD_LISTS, h10, "h10"), sqp, "sqp");
    expect(all.pending.map(k => [k.phrase, k.from])).toEqual([["glass cutter", ["h10", "sqp"]], ["lead came", ["h10"]], ["odd one", ["h10"]], ["horseshoe nails", ["sqp"]]]);
    const moved = moveTagged(all, ["glass"], [], "KEEP"); // the shared keyword sits in the bank
    const noSqp = clearSource(moved, "sqp");
    expect(noSqp.pending.map(k => k.phrase)).toEqual(["lead came", "odd one"]);
    expect(noSqp.bank).toEqual([{ phrase: "glass cutter", volume: 20646, cpr: 60, from: ["h10"] }]);
    const noH10 = clearSource(moved, "h10");
    expect(noH10.pending.map(k => k.phrase)).toEqual(["horseshoe nails"]);
    expect(noH10.bank).toEqual([{ phrase: "glass cutter", volume: null, cpr: null, sqpVolume: 8178, from: ["sqp"] }]);
    // Keywords saved before reports were tracked are judged by the numbers they carry.
    const legacy = { pending: [{ phrase: "a", volume: 5, cpr: null }, { phrase: "b", volume: null, cpr: null, sqpVolume: 3 }], bank: [], removed: [] };
    expect(clearSource(legacy, "sqp").pending.map(k => k.phrase)).toEqual(["a"]);
    expect(parseSavedKeywordLists(JSON.stringify({ version: 1, ...all })).pending[0].from).toEqual(["h10", "sqp"]);
  });

  it("exports safe CSV and restores saved lists", () => {
    expect(keywordsToCsv([{ phrase: 'a, "b"', volume: 5, cpr: null }, { phrase: "=cmd", volume: null, cpr: 1 }])).toBe('Keyword Phrase,H10 SV,SQP SV,CPR\r\n"a, ""b""",5,,\r\n"\'=cmd",,,1');
    expect(parseSavedKeywordLists(JSON.stringify({ version: 1, ...lists })).pending).toHaveLength(3);
    expect(parseSavedKeywordLists("not json")).toEqual(EMPTY_KEYWORD_LISTS);
  });
});
