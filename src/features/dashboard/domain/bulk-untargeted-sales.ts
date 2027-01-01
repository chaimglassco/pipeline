import type { AuditAd } from "./ppc-audit";
import type { UntargetedOpportunityType } from "./untargeted-sales-opportunities";

/** One converting search term (or product ASIN) without an active exact target, for one advertised product. */
export type BulkUntargetedRow = { asin: string; term: string; type: UntargetedOpportunityType; impressions: number; clicks: number; spend: number; sales: number; orders: number };
/** What one week's Amazon bulk file says about untargeted sales. `shared`: converting terms per product that could belong to another product in the same ad group. */
export type BulkUntargetedWeek = { weekStart: string; endDate: string; file: string; dataAsOf: string; rows: BulkUntargetedRow[]; shared: { asin: string; terms: number }[] };
export type BulkUntargetedStore = Record<string, BulkUntargetedWeek>;

export const PPC_BULK_UNTARGETED_KEY = "glassco.ppcBulkUntargeted.v1";
const WEEK_LIMIT = 26;

const normalizedTerm = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
const isAsin = (term: string) => /^(b0[a-z0-9]{8}|\d{9}[\dx])$/i.test(term.trim());
const enabled = (state: string | undefined) => !state || /^enabled$/i.test(state.trim());
const sponsoredProducts = (ad: AuditAd) => /products/i.test(ad.type);
const adGroupKey = (ad: AuditAd) => `${ad.campaignId}|${ad.adGroupId || normalizedTerm(ad.adGroup)}`;
const cents = (value: number) => Math.round(value * 100) / 100;

/**
 * Converting Sponsored Products search terms per advertised product that no active exact keyword (or product target) covers.
 * The search term report names no product, so a term counts for a product only when that product took every click in the ad group;
 * terms of ad groups where several products were clicked are counted in `shared` instead of being credited to one by guess.
 * Null when the file has no Sponsored Products search term rows, which is not the same as "nothing untargeted".
 */
export function untargetedSalesFromBulk(ads: AuditAd[], asins: string[]): Pick<BulkUntargetedWeek, "rows" | "shared"> | null {
  const sp = ads.filter(sponsoredProducts);
  const searchTerms = sp.filter(ad => ad.query);
  if (!searchTerms.length) return null;
  const wanted = new Set(asins.map(asin => asin.trim().toUpperCase()));

  const adGroupState = new Map(sp.filter(ad => ad.entity === "adgroup").map(ad => [adGroupKey(ad), ad.state]));
  const active = (ad: AuditAd) => enabled(ad.state) && enabled(ad.campaignState) && enabled(adGroupState.get(adGroupKey(ad)));
  const advertised = new Map<string, { all: Set<string>; clicked: Set<string>; live: Set<string> }>();
  for (const ad of sp) {
    if (ad.entity !== "productad" || !ad.asin) continue;
    const group = advertised.get(adGroupKey(ad)) ?? { all: new Set(), clicked: new Set(), live: new Set() };
    group.all.add(ad.asin);
    if (ad.clicks > 0) group.clicked.add(ad.asin);
    if (active(ad)) group.live.add(ad.asin);
    advertised.set(adGroupKey(ad), group);
  }

  // What each product already targets exactly. A term an exact keyword served is covered too: Amazon matches close variants.
  const covered = new Set<string>();
  for (const ad of sp) {
    if (!active(ad) || /negative/i.test(ad.entity)) continue;
    const product = /^asin(?:-expanded)?\s*=\s*"([a-z0-9]{10})"$/i.exec(ad.target.trim())?.[1];
    const exact = normalizedTerm(ad.match) === "exact";
    const terms = [product, exact ? ad.target : "", exact ? ad.query : ""].filter((term): term is string => !!term).map(normalizedTerm);
    for (const asin of terms.length ? advertised.get(adGroupKey(ad))?.live ?? [] : []) for (const term of terms) covered.add(`${asin}|${term}`);
  }

  const rows = new Map<string, BulkUntargetedRow>();
  const shared = new Map<string, Set<string>>();
  for (const ad of searchTerms) {
    const group = advertised.get(adGroupKey(ad));
    if (!group) continue;
    const owners = group.clicked.size ? group.clicked : group.all;
    const term = normalizedTerm(ad.query);
    if (owners.size !== 1) {
      if (ad.orders > 0) for (const asin of owners) if (wanted.has(asin) && !covered.has(`${asin}|${term}`)) shared.set(asin, (shared.get(asin) ?? new Set()).add(term));
      continue;
    }
    const [asin] = owners, key = `${asin}|${term}`;
    if (!wanted.has(asin) || covered.has(key)) continue;
    const row = rows.get(key) ?? { asin, term: isAsin(term) ? term.toUpperCase() : term, type: isAsin(term) ? "Product ASIN" : "Search term", impressions: 0, clicks: 0, spend: 0, sales: 0, orders: 0 };
    rows.set(key, { ...row, impressions: row.impressions + ad.impressions, clicks: row.clicks + ad.clicks, spend: cents(row.spend + ad.spend), sales: cents(row.sales + ad.sales), orders: row.orders + ad.orders });
  }
  return {
    rows: [...rows.values()].filter(row => row.orders > 0).sort((a, b) => a.asin.localeCompare(b.asin) || b.sales - a.sales || a.term.localeCompare(b.term)),
    shared: [...shared].map(([asin, terms]) => ({ asin, terms: terms.size })).sort((a, b) => a.asin.localeCompare(b.asin)),
  };
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isoDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const amount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const count = (value: unknown): value is number => amount(value) && Number.isInteger(value);
const asinText = (value: unknown): value is string => typeof value === "string" && /^[A-Z0-9]{10}$/.test(value);

function parseWeek(key: string, value: unknown): BulkUntargetedWeek | null {
  if (!record(value) || value.weekStart !== key || !isoDate(value.weekStart) || !isoDate(value.endDate) || typeof value.file !== "string"
    || typeof value.dataAsOf !== "string" || Number.isNaN(Date.parse(value.dataAsOf)) || !Array.isArray(value.rows) || !Array.isArray(value.shared)) return null;
  const rows: BulkUntargetedRow[] = [];
  for (const row of value.rows) {
    if (!record(row) || !asinText(row.asin) || typeof row.term !== "string" || !row.term || (row.type !== "Search term" && row.type !== "Product ASIN")
      || !count(row.impressions) || !count(row.clicks) || !amount(row.spend) || !amount(row.sales) || !count(row.orders)) return null;
    rows.push({ asin: row.asin, term: row.term, type: row.type, impressions: row.impressions, clicks: row.clicks, spend: row.spend, sales: row.sales, orders: row.orders });
  }
  const shared: BulkUntargetedWeek["shared"] = [];
  for (const item of value.shared) {
    if (!record(item) || !asinText(item.asin) || !count(item.terms)) return null;
    shared.push({ asin: item.asin, terms: item.terms });
  }
  return { weekStart: value.weekStart, endDate: value.endDate, file: value.file, dataAsOf: value.dataAsOf, rows, shared };
}

export function parseBulkUntargetedStore(raw: string | null): BulkUntargetedStore {
  try {
    const value: unknown = JSON.parse(raw || "null");
    if (!record(value) || value.version !== 1 || !record(value.entries)) return {};
    return Object.fromEntries(Object.entries(value.entries).flatMap(([key, entry]) => { const week = parseWeek(key, entry); return week ? [[key, week]] : []; }));
  } catch { return {}; }
}

/** Replaces one week and keeps the newest WEEK_LIMIT weeks. */
export function withBulkUntargetedWeek(store: BulkUntargetedStore, week: BulkUntargetedWeek): BulkUntargetedStore {
  const weeks = Object.values({ ...store, [week.weekStart]: week }).sort((a, b) => b.weekStart.localeCompare(a.weekStart)).slice(0, WEEK_LIMIT);
  return Object.fromEntries(weeks.map(item => [item.weekStart, item]));
}
