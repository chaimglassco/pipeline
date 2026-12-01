export type DiscoveryTermRow = { term: string; sales: number; orders: number; spend: number; impressions: number; clicks: number };
export type DiscoveryCandidate = DiscoveryTermRow & { foundVia: string[] };

const STOP_WORDS = new Set(["and", "for", "the", "with", "pack", "pcs", "set", "inch", "inches"]);

// Product Discovery compares thousands of searches against the same product names, so each text is split once.
const tokenCache = new Map<string, string[]>();
function tokens(text: string) {
  let cached = tokenCache.get(text);
  if (!cached) {
    cached = text.toLowerCase().split(/[^a-z0-9/.]+/).map(token => token.replace(/^[./]+|[./]+$/g, "").replace(/(?<=[a-z]{3})s$/, ""))
      .filter(token => token.length > 1 && !STOP_WORDS.has(token));
    tokenCache.set(text, cached);
  }
  return cached;
}

export type DiscoveryCatalogProduct = { name: string; sku?: string; tag?: string };

/**
 * A term is one we already sell when it names a product line (all words of a tag, e.g. "lead came for stained glass"),
 * names a product (all words of its name), or every word in it appears in one product's tag, name and SKU.
 */
export function isCoveredByCatalog(term: string, catalog: DiscoveryCatalogProduct[]) {
  const words = tokens(term);
  const termWords = new Set(words);
  const named = (phrase: string) => {
    // Sizes and counts ("3/16", "2") do not identify a product on their own, so only real words count.
    const phraseWords = tokens(phrase).filter(word => /^[a-z]+$/.test(word));
    return phraseWords.length >= 2 && phraseWords.every(word => termWords.has(word)) || phraseWords.length === 1 && tokens(phrase).length === 1 && termWords.has(phraseWords[0]);
  };
  return catalog.some(product => {
    if (named(product.tag ?? "") || named(product.name)) return true;
    const productWords = new Set(tokens(`${product.tag ?? ""} ${product.name} ${product.sku ?? ""}`));
    return words.length > 0 && words.every(word => productWords.has(word));
  });
}

/**
 * Merges search terms found across our ASINs and keeps the ones no product we sell already covers:
 * a term that produced any order for any of our products is one we already sell. Most-clicked first.
 */
export function discoverProductTerms(found: { productName: string; terms: DiscoveryTermRow[] }[], catalog: DiscoveryCatalogProduct[]): DiscoveryCandidate[] {
  const merged = new Map<string, DiscoveryCandidate>();
  for (const { productName, terms } of found) {
    for (const row of terms) {
      const key = row.term.trim().replace(/\s+/g, " ").toLowerCase();
      if (!key || /^b0[a-z0-9]{8}$/.test(key) || /^asin=/.test(key)) continue; // product-targeting rows, not shopper searches
      const current = merged.get(key);
      if (!current) { merged.set(key, { ...row, term: key, foundVia: [productName] }); continue; }
      current.sales += row.sales; current.orders += row.orders; current.spend += row.spend; current.impressions += row.impressions; current.clicks += row.clicks;
      if (!current.foundVia.includes(productName)) current.foundVia.push(productName);
    }
  }
  return [...merged.values()]
    .filter(candidate => candidate.orders === 0 && !isCoveredByCatalog(candidate.term, catalog))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || b.spend - a.spend);
}
