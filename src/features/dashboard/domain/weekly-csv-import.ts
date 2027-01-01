import type { ScaleInsightsWeeklyPerformance } from "../data/scale-insights-performance";
import { parseAuditCsv, type AuditAd, type AuditSheet } from "./ppc-audit";
import { addDaysIso } from "./ppc-dashboard-state";
import { PPC_PERFORMANCE_METRICS_REVISION, parsePerformanceSnapshot } from "./ppc-performance-cache";

type ImportFile = { name: string; text: string };
type Totals = Record<string, number>;

const norm = (value: string) => value.replace(/^﻿/, "").toLowerCase().replace(/[^a-z0-9]/g, "");

function table(file: ImportFile) {
  const [header = [], ...rows] = parseAuditCsv(file.text);
  const columns = header.map(norm);
  return { columns, rows, name: file.name };
}

function reader(columns: string[], row: string[], fileName: string, rowNumber: number) {
  return (column: string, integer = false) => {
    const index = columns.indexOf(column);
    const text = (index < 0 ? "" : row[index] ?? "").trim().replace(/[$,%\s]/g, "");
    if (!text) return 0;
    const value = Number(text);
    if (!Number.isFinite(value) || value < 0 || (integer && !Number.isInteger(value))) throw new Error(`${fileName}, row ${rowNumber}: invalid ${column}.`);
    return value;
  };
}

const AD_KEYS = ["spend", "ppcSales", "ppcOrders", "ppcUnits", "ppcClicks", "ppcImpressions"] as const;
const SALES_KEYS = ["totalSales", "totalOrders", "totalUnits", "totalSessions"] as const;

/**
 * Builds weekly performance snapshots from a Scale Insights "Products" ad export (ProductStats.csv)
 * and/or an Amazon Business Report "by Child ASIN" export for the same week. Only `asins` are imported.
 * With one file, the other side's numbers come from `existing` (the saved snapshot for that ASIN and week).
 */
export function importWeeklyPerformanceCsv(files: ImportFile[], asins: string[], weekStart: string, existing: (asin: string) => ScaleInsightsWeeklyPerformance | undefined = () => undefined) {
  const tables = files.map(table);
  const ads = tables.find(t => ["type", "asin", "spent", "sales", "orders"].every(c => t.columns.includes(c)));
  const business = tables.find(t => ["childasin", "orderedproductsales", "totalorderitems"].every(c => t.columns.includes(c)));
  if (!ads && !business) throw new Error("Upload the Scale Insights Products export (ProductStats.csv), the Amazon Business Report by Child ASIN, or both.");

  const wanted = new Set(asins.map(asin => asin.trim().toUpperCase()));
  const adTotals = new Map<string, Totals>();
  ads?.rows.forEach((row, index) => {
    const asin = (row[ads.columns.indexOf("asin")] ?? "").trim().toUpperCase();
    if (!wanted.has(asin)) return;
    const get = reader(ads.columns, row, ads.name, index + 2);
    // One row per ad type (Products, Display, …); add them per ASIN.
    const sum = adTotals.get(asin) ?? { spend: 0, ppcSales: 0, ppcOrders: 0, ppcUnits: 0, ppcClicks: 0, ppcImpressions: 0 };
    sum.spend += get("spent"); sum.ppcSales += get("sales"); sum.ppcOrders += get("orders", true); sum.ppcUnits += get("units", true); sum.ppcClicks += get("clicks", true); sum.ppcImpressions += get("impressions", true);
    // Money sums pick up float noise (0.1 + 0.2); keep cents.
    sum.spend = Math.round(sum.spend * 100) / 100; sum.ppcSales = Math.round(sum.ppcSales * 100) / 100;
    adTotals.set(asin, sum);
  });
  const salesTotals = new Map<string, Totals>();
  business?.rows.forEach((row, index) => {
    const asin = (row[business.columns.indexOf("childasin")] ?? "").trim().toUpperCase();
    if (!wanted.has(asin)) return;
    if (salesTotals.has(asin)) throw new Error(`${business.name} lists ${asin} twice.`);
    const get = reader(business.columns, row, business.name, index + 2);
    salesTotals.set(asin, { totalSales: get("orderedproductsales"), totalOrders: get("totalorderitems", true), totalUnits: get("unitsordered", true), totalSessions: get("sessionstotal", true) });
  });

  const endDate = addDaysIso(weekStart, 6);
  const snapshots: ScaleInsightsWeeklyPerformance[] = [];
  const missing: string[] = [];
  for (const asin of wanted) {
    const ad = adTotals.get(asin), sales = salesTotals.get(asin);
    // An ASIN in neither file keeps whatever data it already had.
    if (!ad && !sales) { missing.push(asin); continue; }
    // A side whose file was not uploaded keeps its saved numbers; a side whose file was uploaded is replaced (zero if the ASIN is absent).
    const saved = existing(asin);
    const keep = (keys: readonly string[]) => Object.fromEntries(keys.map(key => [key, (saved?.metrics as Record<string, number | undefined> | undefined)?.[key] ?? 0]));
    const names = [ads?.name, business?.name].filter(Boolean).join(" and ");
    const snapshot = parsePerformanceSnapshot({
      metricsRevision: PPC_PERFORMANCE_METRICS_REVISION, asin, country: "US", startDate: weekStart, endDate, currency: "USD",
      metrics: { ...keep(AD_KEYS), ...keep(SALES_KEYS), ...(ads ? { spend: 0, ppcSales: 0, ppcOrders: 0, ppcUnits: 0, ppcClicks: 0, ppcImpressions: 0, ...ad } : {}), ...(business ? { totalSales: 0, totalOrders: 0, totalUnits: 0, totalSessions: 0, ...sales } : {}) },
      freshness: {
        adsDataAsOf: ads ? `Imported ${ads.name}` : saved?.freshness.adsDataAsOf ?? "",
        salesDataAsOf: business ? `Imported ${business.name}` : saved?.freshness.salesDataAsOf ?? "",
        salesDataThrough: business ? endDate : saved?.freshness.salesDataThrough ?? endDate,
      },
      warnings: [`Imported from ${names}.`],
    });
    if (!snapshot) throw new Error(`Imported data for ${asin} is invalid.`);
    snapshots.push(snapshot);
  }
  return { snapshots, missing };
}

/**
 * Week starts whose saved ad numbers include an SB Report split. The import records its ad source as "bulk.xlsx + sb-report",
 * which a later Business Report import keeps and a later ad import replaces.
 */
export const weeksWithSponsoredBrands = (snapshots: ScaleInsightsWeeklyPerformance[]) =>
  [...new Set(snapshots.filter(snapshot => /^Imported .+\.xlsx \+ ./i.test(snapshot.freshness.adsDataAsOf)).map(snapshot => snapshot.startDate))];

export const PPC_WEEKLY_IMPORT_HISTORY_KEY = "glassco.ppcWeeklyImportHistory.v1";
export type WeeklyImportHistoryEntry = { id: string; importedAt: string; weekStart: string; files: string[]; products: number; missing: number; by: string };
export type WeeklyImportHistory = Record<string, WeeklyImportHistoryEntry>;
const HISTORY_LIMIT = 50;

export function parseWeeklyImportHistory(raw: string | null): WeeklyImportHistory {
  try {
    const value: unknown = JSON.parse(raw || "null");
    if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 1) return {};
    const entries = (value as { entries?: unknown }).entries;
    if (!entries || typeof entries !== "object") return {};
    return Object.fromEntries(Object.entries(entries).flatMap(([key, candidate]) => {
      const entry = candidate as Partial<WeeklyImportHistoryEntry> | null;
      const valid = entry && entry.id === key && typeof entry.importedAt === "string" && !Number.isNaN(Date.parse(entry.importedAt))
        && typeof entry.weekStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.weekStart)
        && Array.isArray(entry.files) && entry.files.every(file => typeof file === "string")
        && Number.isInteger(entry.products) && Number.isInteger(entry.missing) && typeof entry.by === "string";
      return valid ? [[key, { id: entry.id!, importedAt: entry.importedAt!, weekStart: entry.weekStart!, files: entry.files!.slice(0, 5), products: entry.products!, missing: entry.missing!, by: entry.by! }]] : [];
    }));
  } catch {
    return {};
  }
}

/** Adds an entry and keeps the newest HISTORY_LIMIT imports. */
export function withWeeklyImportHistoryEntry(history: WeeklyImportHistory, entry: WeeklyImportHistoryEntry): WeeklyImportHistory {
  const entries = [...Object.values(history), entry].sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, HISTORY_LIMIT);
  return Object.fromEntries(entries.map(item => [item.id, item]));
}

/**
 * Rewrites an Amazon bulk file's Product Ad rows (Sponsored Products and Sponsored Display) as the Products-export CSV that
 * importWeeklyPerformanceCsv reads, so both sources share one import path. Sponsored Brands rows carry no ASIN and are left out.
 */
export function bulkAdsToProductStatsCsv(ads: AuditAd[]) {
  return ["Type,ASIN,Impressions,Clicks,Orders,Units,Sales,Spent", ...ads.filter(ad => ad.entity === "productad" && ad.asin)
    .map(ad => [ad.type.replace(/[",\r\n]/g, " "), ad.asin, ad.impressions, ad.clicks, ad.orders, ad.units ?? 0, ad.sales, ad.spend].join(","))].join("\n");
}

type SbMetrics = { spend: number; sales: number; orders: number; units: number; clicks: number; impressions: number };
const cents = (value: number) => Math.round(value * 100) / 100;
/** The ASIN column of an SB "Purchased product" report (the newer "Converted product" template names it differently). */
const purchasedAsinColumn = (columns: string[]) => columns.find(column => /^(purchased|converted)(product)?(asin|id)?$/.test(column) || /(purchased|converted).*asin|asin.*(purchased|converted)/.test(column)) ?? "";
/** True when a sheet's header is an SB Purchased / Converted product report. */
export const isSbPurchasedProductReport = (rows: string[][]) => !!purchasedAsinColumn((rows[0] ?? []).map(norm));

/**
 * Sponsored Brands numbers per ASIN, as Products-export CSV lines, from a bulk file's SB sheets and an SB Purchased product report
 * for the same week (ported from Sandbox). Sales, orders and units are what Amazon attributed to each ASIN in each campaign; the
 * campaign's spend, clicks and impressions are split by that ASIN's share of the campaign's sales. A campaign without sales in the
 * report (the report only lists purchases) is split evenly across the ASINs its ads feature, so no spend is counted twice.
 */
export function sbAdsByAsin(sheets: AuditSheet[], reportRows: string[][], name: string) {
  const [reportHeader = [], ...body] = reportRows;
  const columns = reportHeader.map(norm);
  // Totals only: the halo and new-to-brand columns are parts of them.
  const pick = (pattern: RegExp) => columns.find(column => pattern.test(column) && !/newtobrand|ntb|halo/.test(column)) ?? "";
  const asinColumn = purchasedAsinColumn(columns), salesColumn = pick(/sales/), ordersColumn = pick(/orders|purchases/), unitsColumn = pick(/units/);
  if (!asinColumn || !salesColumn) throw new Error(`${name} is not a Sponsored Brands Purchased product report. It needs a Purchased (or Converted) product ASIN column and a Sales column.`);
  // The Converted product template covers every ad product; only Sponsored Brands rows count.
  const adProductColumn = columns.find(column => ["adproduct", "adtype", "programtype", "campaigntype"].includes(column)) ?? "";
  const campaignColumn = columns.includes("campaignid") ? "campaignid" : columns.includes("campaignname") ? "campaignname" : "";
  // Campaign IDs can be exported as ="123" so Excel keeps every digit.
  const campaignKey = (value: string) => campaignColumn === "campaignid" ? value.replace(/\D/g, "") : norm(value);
  const attributed = new Map<string, Map<string, { sales: number; orders: number; units: number }>>();
  body.forEach((row, index) => {
    const at = (column: string) => (row[columns.indexOf(column)] ?? "").trim();
    const asin = at(asinColumn).toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(asin) || (adProductColumn && !/brand/i.test(at(adProductColumn)))) return;
    const get = reader(columns, row, name, index + 2);
    const key = campaignColumn ? campaignKey(at(campaignColumn)) : "*";
    const perAsin = attributed.get(key) ?? new Map();
    const sum = perAsin.get(asin) ?? { sales: 0, orders: 0, units: 0 };
    perAsin.set(asin, { sales: cents(sum.sales + get(salesColumn)), orders: sum.orders + get(ordersColumn, true), units: sum.units + get(unitsColumn, true) });
    attributed.set(key, perAsin);
  });

  // SB campaigns of the bulk file with their numbers and featured ASINs. Sheets are recognised by contents, not names.
  // Amazon repeats migrated campaigns in the older sheet; the multi-ad-group sheet is read first, so each campaign counts once.
  const kindOf = ({ rows: [header = [], first = []] }: AuditSheet) => {
    const cols = header.map(norm);
    return cols.includes("entity") && cols.includes("spend") && norm(first[cols.indexOf("product")] ?? "") === "sponsoredbrands" ? cols.includes("adid") ? 0 : 1 : -1;
  };
  const campaigns = new Map<string, { name: string; metrics: SbMetrics | null; asins: Set<string> }>();
  for (const kind of [0, 1]) {
    const seenBefore = new Set(campaigns.keys());
    for (const sheet of sheets.filter(found => kindOf(found) === kind)) {
      const [header = [], ...rows] = sheet.rows, cols = header.map(norm);
      rows.forEach((row, index) => {
        const text = (column: string) => (row[cols.indexOf(column)] ?? "").trim();
        const id = text("campaignid");
        if (!id || seenBefore.has(id)) return;
        const campaign = campaigns.get(id) ?? { name: "", metrics: null, asins: new Set<string>() };
        if (norm(text("entity")) === "campaign") {
          const get = reader(cols, row, sheet.name, index + 2);
          campaign.name = text("campaignname");
          campaign.metrics = { spend: get("spend"), sales: get("sales"), orders: get("orders", true), units: get("units", true), clicks: get("clicks", true), impressions: get("impressions", true) };
        }
        for (const asin of `${text("creativeasins")},${text("landingpageasins")}`.toUpperCase().split(/[\s,]+/)) if (/^[A-Z0-9]{10}$/.test(asin)) campaign.asins.add(asin);
        campaigns.set(id, campaign);
      });
    }
  }
  const sb = [...campaigns].flatMap(([id, { name: campaignName, metrics, asins }]) => metrics ? [{ key: campaignColumn === "campaignid" ? id : norm(campaignName), metrics, asins: [...asins] }] : []);
  // A report without campaigns is matched against all SB campaigns together.
  const groups = campaignColumn ? sb : [{ key: "*", asins: [...new Set(sb.flatMap(campaign => campaign.asins))], metrics: sb.reduce((total, { metrics }) => {
    for (const key of Object.keys(total) as (keyof SbMetrics)[]) total[key] += metrics[key];
    return total;
  }, { spend: 0, sales: 0, orders: 0, units: 0, clicks: 0, impressions: 0 }) }];

  const byAsin = new Map<string, SbMetrics>();
  let unassigned = 0;
  for (const { key, metrics, asins } of groups) {
    const perAsin = attributed.get(key) ?? new Map();
    const totalSales = [...perAsin.values()].reduce((total, value) => total + value.sales, 0);
    const share = (asin: string) => totalSales > 0 ? (perAsin.get(asin)?.sales ?? 0) / totalSales : asins.includes(asin) ? 1 / asins.length : 0;
    const shared = new Set([...asins, ...perAsin.keys()]);
    if (!shared.size) { unassigned = cents(unassigned + metrics.spend); continue; }
    for (const asin of shared) {
      const value = perAsin.get(asin), part = share(asin), sum = byAsin.get(asin) ?? { spend: 0, sales: 0, orders: 0, units: 0, clicks: 0, impressions: 0 };
      byAsin.set(asin, { spend: cents(sum.spend + metrics.spend * part), sales: cents(sum.sales + (value?.sales ?? 0)), orders: sum.orders + (value?.orders ?? 0), units: sum.units + (value?.units ?? 0), clicks: sum.clicks + Math.round(metrics.clicks * part), impressions: sum.impressions + Math.round(metrics.impressions * part) });
    }
  }
  const lines = [...byAsin].map(([asin, m]) => ["Sponsored Brands", asin, m.impressions, m.clicks, m.orders, m.units, m.sales, m.spend].join(","));
  const notes = [`Sponsored Brands split per product from ${name}: sales, orders and units as Amazon credited them; spend, clicks and impressions shared by sales.`];
  if (!sb.length) notes.push("The bulk file has no Sponsored Brands campaigns with numbers.");
  if (unassigned) notes.push(`$${unassigned.toFixed(2)} of SB spend is left out: its campaigns name no product and had no sales.`);
  return { lines, notes };
}

/**
 * First day a week's ad sales stop changing. Amazon credits a Sponsored Products sale to the day of the click for up to 7 days after it,
 * so the last day of the week keeps collecting sales for a week; one more day covers Amazon's reporting delay.
 * An export made before this day understates the week's ad sales and orders.
 */
export const adSalesSettledOn = (weekStart: string, attributionDays = 7) => addDaysIso(weekStart, 6 + attributionDays + 1);

/** One uploaded file whose numbers a week is using now. `importedAt` and `by` are empty when the upload is no longer in the history. */
export type SavedWeekFile = { name: string; products: number; importedAt: string; by: string };
export type SavedWeekFiles = { ppc?: SavedWeekFile; business?: SavedWeekFile; sb?: SavedWeekFile };
const importedName = (source: string) => /^Imported (.+)$/.exec(source)?.[1] ?? "";

/**
 * The uploaded files behind a week's saved numbers, read from the numbers themselves: the history also lists uploads that were replaced since.
 * Products missing from a newer file keep an older one's numbers; the newest upload is named, and `products` counts every imported product.
 */
export function savedWeekFiles(snapshots: ScaleInsightsWeeklyPerformance[], history: WeeklyImportHistoryEntry[], weekStart: string): SavedWeekFiles {
  const week = snapshots.filter(snapshot => snapshot.startDate === weekStart);
  const newest = (names: string[]): SavedWeekFile | undefined => {
    const used = names.filter(Boolean);
    if (!used.length) return undefined;
    const upload = history.filter(entry => entry.weekStart === weekStart && entry.files.some(file => used.includes(file))).sort((a, b) => b.importedAt.localeCompare(a.importedAt))[0];
    return { name: upload?.files.find(file => used.includes(file)) ?? used[0]!, products: used.length, importedAt: upload?.importedAt ?? "", by: upload?.by ?? "" };
  };
  const ads = newest(week.map(snapshot => importedName(snapshot.freshness.adsDataAsOf)));
  const business = newest(week.map(snapshot => importedName(snapshot.freshness.salesDataAsOf)));
  // The ad source of a bulk file imported with an SB Report is "bulk.xlsx + sb-report".
  const [, bulkName, sbName] = /^(.+?\.xlsx) \+ (.+)$/i.exec(ads?.name ?? "") ?? [];
  return {
    ...(ads ? { ppc: { ...ads, name: bulkName ?? ads.name } } : {}),
    ...(business ? { business } : {}),
    ...(ads && sbName ? { sb: { ...ads, name: sbName } } : {}),
  };
}

/**
 * Removes one uploaded report's numbers from a week's snapshots. The other report's numbers stay; a snapshot left with nothing is listed in `removed`.
 * Only numbers that came from an upload are touched, so a week filled from Scale Insights is left alone. Sponsored Brands is part of the ad numbers and goes with them.
 */
export function withoutWeeklyReport(snapshots: ScaleInsightsWeeklyPerformance[], weekStart: string, report: "ppc" | "business") {
  const updated: ScaleInsightsWeeklyPerformance[] = [], removed: ScaleInsightsWeeklyPerformance[] = [];
  const [dropKeys, keepKeys, dropSource, keepSource] = report === "ppc"
    ? [AD_KEYS, SALES_KEYS, "adsDataAsOf", "salesDataAsOf"] as const : [SALES_KEYS, AD_KEYS, "salesDataAsOf", "adsDataAsOf"] as const;
  for (const snapshot of snapshots) {
    if (snapshot.startDate !== weekStart || !importedName(snapshot.freshness[dropSource])) continue;
    const metrics = snapshot.metrics as Record<string, number | null | undefined>;
    if (!snapshot.freshness[keepSource] && !keepKeys.some(key => metrics[key])) { removed.push(snapshot); continue; }
    const kept = importedName(snapshot.freshness[keepSource]);
    const next = parsePerformanceSnapshot({
      ...snapshot,
      metrics: { ...metrics, ...Object.fromEntries(dropKeys.map(key => [key, 0])) },
      freshness: { ...snapshot.freshness, [dropSource]: "" },
      warnings: kept ? [`Imported from ${kept}.`] : [],
    });
    if (!next) throw new Error(`The saved numbers for ${snapshot.asin} could not be updated. Nothing was deleted.`);
    updated.push(next);
  }
  return { updated, removed };
}
