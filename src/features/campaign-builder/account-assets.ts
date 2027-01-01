import type { AuditSheet } from "@/features/dashboard/domain/ppc-audit";

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

/** Where the assets read from the last bulk file loaded are kept in this browser, so every campaign type picks from one load. */
export const ASSETS_KEY = "glassco.sbAssets.v1";
/** Brand assets found in an Amazon bulk download: each list holds what to put in the file, then a name to recognise it by. `skus` are the SKUs its Sponsored Products ads advertise, each with its ASIN. `campaigns` are the names of its campaigns of every type. */
export type SbAssets = {
  brands: [id: string, name: string, usedIn: string][];
  logos: [id: string, crop: string, usedIn: string][];
  videos: [id: string, usedIn: string][];
  stores: [url: string, usedIn: string][];
  portfolios: [id: string, name: string][];
  skus: [sku: string, asin: string][];
  audiences: [id: string, name: string][];
  campaigns: string[];
};
export const NO_SB_ASSETS: SbAssets = {
  brands: [],
  logos: [],
  videos: [],
  stores: [],
  portfolios: [],
  skus: [],
  audiences: [],
  campaigns: [],
};
export const hasAssets = (assets: SbAssets) => Object.values(assets).some((list) => list.length);
/** What the last bulk file read holds, as kept in this browser. */
export function readAssets(): SbAssets {
  try {
    return {
      ...NO_SB_ASSETS,
      ...(JSON.parse(localStorage.getItem(ASSETS_KEY) || "{}") as Partial<SbAssets>),
    };
  } catch {
    return NO_SB_ASSETS;
  }
}
/** Keeps what a bulk file holds in this browser. */
export function saveAssets(assets: SbAssets) {
  try {
    localStorage.setItem(ASSETS_KEY, JSON.stringify(assets));
  } catch {
    /* Storage unavailable: the lists are typed instead. */
  }
}
/** The SKU to advertise for a product: its own when the last bulk file has ads for it, else the one the file has for its ASIN. */
export function advertisedSku(asin: string, sku: string) {
  const { skus } = readAssets(),
    own = sku.trim();
  if (skus.some(([known]) => known === own)) return own;
  return skus.find(([, of]) => of.toUpperCase() === asin.trim().toUpperCase())?.[0] ?? own;
}
/** Takes the last bulk file read out of the browser, for every tool that picks from it. */
export function forgetAssets() {
  try {
    localStorage.removeItem(ASSETS_KEY);
  } catch {
    /* Storage unavailable: nothing was kept. */
  }
}
/** Reads the brands, logos, videos, Store pages, portfolios, advertised SKUs and Sponsored Products audiences and campaign names an account already uses from its bulk download, so they are picked instead of typed. */
export function sbAssets(sheets: AuditSheet[]): SbAssets {
  const table = (name: RegExp) => {
    const [head = [], ...rows] = sheets.find((sheet) => name.test(sheet.name))?.rows ?? [];
    return rows.map((r) => (column: string) => (r[head.indexOf(column)] ?? "").trim());
  };
  const rows = table(/multi.?ad.?group/i);
  const brandOf = new Map<string, string>();
  for (const get of rows)
    if (get("Entity") === "Campaign") brandOf.set(get("Campaign ID"), get("Brand Entity ID"));
  const brands = new Map<string, [string, string]>(),
    logos = new Map<string, [string, string]>(),
    videos = new Map<string, string>(),
    stores = new Map<string, string>();
  for (const get of rows) {
    if (!/ ad$/i.test(get("Entity"))) continue;
    const usedIn = get("Campaign Name (Informational only)");
    const brandId = brandOf.get(get("Campaign ID"));
    if (brandId && get("Brand Name") && !brands.has(brandId))
      brands.set(brandId, [get("Brand Name"), usedIn]);
    if (get("Brand Logo Asset ID") && !logos.has(get("Brand Logo Asset ID")))
      logos.set(get("Brand Logo Asset ID"), [get("Brand Logo Crop"), usedIn]);
    for (const video of get("Video Asset IDs").split(/[\s,]+/))
      if (video && !videos.has(video)) videos.set(video, usedIn);
    if (/store/i.test(get("Landing Page Type")) && get("Landing Page URL"))
      if (!stores.has(get("Landing Page URL"))) stores.set(get("Landing Page URL"), usedIn);
  }
  return {
    brands: [...brands].map(([id, [name, usedIn]]) => [id, name, usedIn]),
    logos: [...logos].map(([id, [crop, usedIn]]) => [id, crop, usedIn]),
    videos: [...videos],
    stores: [...stores],
    portfolios: unique(
      table(/^portfolios$/i).map((get) => `${get("Portfolio ID")}\n${get("Portfolio Name")}`),
    )
      .map((line) => line.split("\n") as [string, string])
      .filter(([id]) => /^\d+$/.test(id)),
    // A Map keeps each SKU once, however many ads advertise it.
    skus: [
      ...new Map(
        table(/^sponsored products campaigns$/i)
          .filter((get) => get("Entity") === "Product Ad" && get("SKU"))
          .map((get) => [get("SKU"), get("ASIN (Informational only)")]),
      ),
    ],
    audiences: [
      ...new Map(
        table(/^sponsored products campaigns$/i)
          .filter((get) => /^\d+$/.test(get("Audience ID")))
          .map((get) => [get("Audience ID"), get("Segment Name (Informational only)")]),
      ),
    ],
    campaigns: unique(
      [/^sponsored products campaigns$/i, /multi.?ad.?group/i, /^sponsored display campaigns$/i]
        .flatMap(table)
        .filter((get) => get("Entity") === "Campaign")
        .map((get) => get("Campaign Name")),
    ),
  };
}
