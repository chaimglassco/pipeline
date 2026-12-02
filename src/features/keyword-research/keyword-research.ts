import { parseAuditCsv, type AuditAd } from "@/features/dashboard/domain/ppc-audit";

/** Ad results for a search term, from an Amazon Ads bulk file. */
export type KeywordAds = { impressions: number; clicks: number; spend: number; sales: number; orders: number };
/**
 * `volume` is Helium 10's search volume (a monthly estimate); `sqpVolume` is Brand Analytics' search query volume
 * (a count for the report's week). They are different scales, so they are kept and shown apart.
 */
export type KeywordSource = "h10" | "sqp" | "bulk";
/** `from` lists the reports a keyword was found in, so one report can be cleared without touching the others. */
export type Keyword = { phrase: string; volume: number | null; cpr: number | null; sqpVolume?: number; ads?: KeywordAds; from?: KeywordSource[] };
/** ACOS as a percentage, or null when there are no sales to divide by. */
export const keywordAcos = (ads: KeywordAds) => ads.sales > 0 ? ads.spend / ads.sales * 100 : null;
export type KeywordTag = "KEEP" | "EXCLUDE" | "";
/** `pending` is the pasted Helium 10 list still to sort; `bank` and `removed` are the two piles. */
export type KeywordLists = { pending: Keyword[]; bank: Keyword[]; removed: Keyword[] };
export const EMPTY_KEYWORD_LISTS: KeywordLists = { pending: [], bank: [], removed: [] };

const words = (list: string[]) => list.map(word => word.trim().toLowerCase()).filter(Boolean);
const key = (phrase: string) => phrase.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Tags a keyword the way the Excel template did: EXCLUDE when it contains any exclude word (this wins),
 * KEEP when it contains every must-contain word ("all", the default) or at least one of them ("any"),
 * otherwise untagged. Matching is "contains", ignoring case.
 */
export type KeywordMatch = "all" | "any";
export function tagKeyword(phrase: string, include: string[], exclude: string[], match: KeywordMatch = "all"): KeywordTag {
  const text = phrase.toLowerCase();
  if (words(exclude).some(word => text.includes(word))) return "EXCLUDE";
  const required = words(include);
  const has = (word: string) => text.includes(word);
  return required.length && (match === "any" ? required.some(has) : required.every(has)) ? "KEEP" : "";
}

function number(text: string | undefined) {
  const cleaned = (text ?? "").replace(/[,\s]/g, "");
  return /^\d+(\.\d+)?$/.test(cleaned) ? Number(cleaned) : null; // Helium 10 writes "-" when it has no number
}

/**
 * Reads keywords from a Helium 10 CSV export, a Brand Analytics Search Query Performance CSV (search query and
 * its search volume, kept as `sqpVolume`), or rows pasted out of Excel (tab-separated).
 * With a header row, columns are found by name; without one they are read as phrase, search volume, CPR.
 */
export function parseKeywords(text: string): Keyword[] {
  const rows = text.includes("\t") ? text.split(/\r?\n/).map(line => line.split("\t")) : parseAuditCsv(text);
  const norm = (cell: string) => cell.replace(/^﻿/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const PHRASE_COLUMNS = ["keywordphrase", "keyword", "phrase", "searchterm", "searchquery"];
  const headerAt = rows.findIndex(row => row.some(cell => PHRASE_COLUMNS.includes(norm(cell))));
  const header = headerAt < 0 ? [] : rows[headerAt].map(norm);
  const column = (names: string[], fallback: number) => headerAt < 0 ? fallback : header.findIndex(cell => names.includes(cell));
  const phraseAt = column(PHRASE_COLUMNS, 0);
  const volumeAt = column(["searchvolume", "volume", "searchqueryvolume"], 1);
  const cprAt = column(["cpr", "cerebroproductrank", "cpr8daygiveaways"], 2);
  const fromSqp = header.includes("searchquery");
  const seen = new Set<string>();
  return rows.slice(headerAt + 1).flatMap(row => {
    const phrase = (row[phraseAt] ?? "").trim().replace(/\s+/g, " ");
    if (!phrase || seen.has(key(phrase))) return [];
    seen.add(key(phrase));
    const volume = number(row[volumeAt]);
    return [fromSqp ? { phrase, volume: null, cpr: null, ...(volume == null ? {} : { sqpVolume: volume }) } : { phrase, volume, cpr: number(row[cprAt]) }];
  });
}

/**
 * Keywords from an Amazon Ads bulk file: the shopper searches in its search term sheets with their ad results
 * added up across campaigns, most-clicked first. The bulk file has no search volume or CPR, so those stay empty.
 */
export function keywordsFromBulk(ads: AuditAd[]): Keyword[] {
  const totals = new Map<string, KeywordAds>();
  for (const ad of ads) {
    const phrase = key(ad.query);
    // Placement rows repeat a search term's totals; ASIN rows are product targets, not searches.
    if (!phrase || ad.placement || /^b0[a-z0-9]{8}$/.test(phrase) || /^asin=/.test(phrase)) continue;
    const sum = totals.get(phrase) ?? { impressions: 0, clicks: 0, spend: 0, sales: 0, orders: 0 };
    sum.impressions += ad.impressions; sum.clicks += ad.clicks; sum.spend += ad.spend; sum.sales += ad.sales; sum.orders += ad.orders;
    totals.set(phrase, sum);
  }
  // Money sums pick up float noise (0.1 + 0.2); keep cents.
  const cents = (value: number) => Math.round(value * 100) / 100;
  return [...totals].sort((a, b) => b[1].clicks - a[1].clicks).map(([phrase, sum]) => ({ phrase, volume: null, cpr: null, ads: { ...sum, spend: cents(sum.spend), sales: cents(sum.sales) } }));
}

/** The reports a keyword came from. Keywords saved before reports were tracked are judged by the numbers they carry. */
function sourcesOf(keyword: Keyword): KeywordSource[] {
  if (keyword.from?.length) return keyword.from;
  const guessed: KeywordSource[] = [...(keyword.ads ? ["bulk" as const] : []), ...(keyword.sqpVolume != null ? ["sqp" as const] : []), ...(keyword.volume != null || keyword.cpr != null ? ["h10" as const] : [])];
  return guessed.length ? guessed : ["h10"]; // a Helium 10 row can have neither number ("-")
}

/**
 * Adds new keywords to the pending list, skipping any phrase already in one of the three lists.
 * A keyword already listed takes the numbers it is missing from the incoming file (H10 volume and CPR, SQP volume,
 * ad results), so the three kinds of report build up one row per keyword. Numbers it already has are kept.
 * `source` records which report the keywords came from.
 */
export function addKeywords(lists: KeywordLists, incoming: Keyword[], source?: KeywordSource): KeywordLists {
  const known = new Set([...lists.pending, ...lists.bank, ...lists.removed].map(keyword => key(keyword.phrase)));
  const arriving = new Map(incoming.map(keyword => [key(keyword.phrase), keyword]));
  const from = (keyword: Keyword) => source ? { from: [...new Set([...sourcesOf(keyword), source])] } : keyword.from ? { from: keyword.from } : {};
  const filled = (list: Keyword[]) => list.map(keyword => {
    const more = arriving.get(key(keyword.phrase));
    if (!more) return keyword;
    const sqpVolume = keyword.sqpVolume ?? more.sqpVolume, ads = keyword.ads ?? more.ads;
    return { phrase: keyword.phrase, volume: keyword.volume ?? more.volume, cpr: keyword.cpr ?? more.cpr, ...(sqpVolume == null ? {} : { sqpVolume }), ...(ads ? { ads } : {}), ...from(keyword) };
  });
  const added = incoming.filter(keyword => !known.has(key(keyword.phrase)) && known.add(key(keyword.phrase))).map(keyword => source ? { ...keyword, from: [source] } : keyword);
  return { pending: [...filled(lists.pending), ...added], bank: filled(lists.bank), removed: filled(lists.removed) };
}

/**
 * Clears one report from all three lists: its numbers are removed from every keyword, and keywords that came
 * only from that report are deleted. Keywords also found in another report stay, with the other report's numbers.
 */
export function clearSource(lists: KeywordLists, source: KeywordSource): KeywordLists {
  const strip = (keyword: Keyword): Keyword[] => {
    const from = sourcesOf(keyword).filter(item => item !== source);
    if (!from.length) return [];
    const h10 = source === "h10";
    return [{ phrase: keyword.phrase, volume: h10 ? null : keyword.volume, cpr: h10 ? null : keyword.cpr, ...(source !== "sqp" && keyword.sqpVolume != null ? { sqpVolume: keyword.sqpVolume } : {}), ...(source !== "bulk" && keyword.ads ? { ads: keyword.ads } : {}), from }];
  };
  return { pending: lists.pending.flatMap(strip), bank: lists.bank.flatMap(strip), removed: lists.removed.flatMap(strip) };
}

/** Moves every pending keyword with this tag to its pile: KEEP to the bank, EXCLUDE to removed. */
export function moveTagged(lists: KeywordLists, include: string[], exclude: string[], tag: "KEEP" | "EXCLUDE", match: KeywordMatch = "all"): KeywordLists {
  const tagged = (keyword: Keyword) => tagKeyword(keyword.phrase, include, exclude, match) === tag;
  const moved = lists.pending.filter(tagged);
  const pending = lists.pending.filter(keyword => !tagged(keyword));
  return tag === "KEEP" ? { ...lists, pending, bank: [...lists.bank, ...moved] } : { ...lists, pending, removed: [...lists.removed, ...moved] };
}

/** Undo for one keyword: puts it back at the top of the pending list. */
export function returnKeyword(lists: KeywordLists, from: "bank" | "removed", phrase: string): KeywordLists {
  const found = lists[from].find(keyword => keyword.phrase === phrase);
  return found ? { ...lists, [from]: lists[from].filter(keyword => keyword !== found), pending: [found, ...lists.pending] } : lists;
}

/** Sends a whole pile back to the top of the pending list, for another round of sorting. */
export function returnAll(lists: KeywordLists, from: "bank" | "removed"): KeywordLists {
  return lists[from].length ? { ...lists, [from]: [], pending: [...lists[from], ...lists.pending] } : lists;
}

export function keywordsToCsv(keywords: Keyword[]) {
  const cell = (value: string | number | null) => { const text = value == null ? "" : String(value); return /[",\r\n]/.test(text) || /^[=+\-@]/.test(text) ? `"${text.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"` : text; };
  // Ad columns are added only when the list has bulk-file keywords.
  const withAds = keywords.some(keyword => keyword.ads);
  const adCells = (ads?: KeywordAds) => ads ? [ads.impressions, ads.clicks, ads.spend, ads.sales, ads.orders, keywordAcos(ads)?.toFixed(2) ?? null] : [null, null, null, null, null, null];
  return [`Keyword Phrase,H10 SV,SQP SV,CPR${withAds ? ",Impressions,Clicks,Spend,Sales,Orders,ACOS %" : ""}`,
    ...keywords.map(keyword => [keyword.phrase, keyword.volume, keyword.sqpVolume ?? null, keyword.cpr, ...(withAds ? adCells(keyword.ads) : [])].map(cell).join(","))].join("\r\n");
}

function savedAds(value: unknown): KeywordAds | null {
  const ads = value as Partial<KeywordAds> | null;
  const fields = [ads?.impressions, ads?.clicks, ads?.spend, ads?.sales, ads?.orders];
  return fields.every(field => typeof field === "number" && Number.isFinite(field)) ? { impressions: fields[0]!, clicks: fields[1]!, spend: fields[2]!, sales: fields[3]!, orders: fields[4]! } : null;
}

export function parseSavedKeywordLists(raw: string | null): KeywordLists {
  try {
    const value = JSON.parse(raw || "null");
    const list = (items: unknown): Keyword[] => Array.isArray(items) ? items.flatMap(item => typeof item?.phrase === "string" && item.phrase ? [{ phrase: item.phrase, volume: typeof item.volume === "number" ? item.volume : null, cpr: typeof item.cpr === "number" ? item.cpr : null, ...(typeof item.sqpVolume === "number" ? { sqpVolume: item.sqpVolume } : {}), ...(savedAds(item.ads) ? { ads: savedAds(item.ads)! } : {}), ...(Array.isArray(item.from) ? { from: item.from.filter((source: unknown): source is KeywordSource => source === "h10" || source === "sqp" || source === "bulk") } : {}) }] : []) : [];
    return value?.version === 1 ? { pending: list(value.pending), bank: list(value.bank), removed: list(value.removed) } : EMPTY_KEYWORD_LISTS;
  } catch { return EMPTY_KEYWORD_LISTS; }
}
