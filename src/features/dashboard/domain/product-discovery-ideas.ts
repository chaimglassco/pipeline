import type { AuditAd } from "./ppc-audit";
import { isCoveredByCatalog, type DiscoveryCatalogProduct } from "./product-discovery";

export const IDEA_VERDICTS = ["Not sold", "Size or type we don't carry", "Check: we resell something close"] as const;
export type IdeaVerdict = typeof IDEA_VERDICTS[number];
/** `foundVia` lists the portfolios (or campaigns, when a row has no portfolio) whose ads showed for the search. */
export type IdeaTerm = { term: string; clicks: number; impressions: number; spend: number; foundVia: string[] };
export type ProductIdea = { name: string; verdict: IdeaVerdict; source: "rule" | "ai"; clicks: number; spend: number; terms: IdeaTerm[] };
export type BulkDiscovery = { ideas: ProductIdea[]; unsorted: IdeaTerm[]; catalog: string[]; searchTerms: number };

const NOT: IdeaVerdict = "Not sold", VARIANT: IdeaVerdict = "Size or type we don't carry", CHECK: IdeaVerdict = "Check: we resell something close";

type IdeaRule = { name: string; verdict: IdeaVerdict; match: RegExp; except?: RegExp };

/**
 * Product ideas we have already spotted in shopper searches. The first rule that matches a search wins, so
 * keep specific ideas above broad ones. When we start selling one of these, delete its rule (or change its
 * `except`) so the idea stops being reported. Searches no rule matches go to the unsorted pile for AI sorting.
 */
export const IDEA_RULES: IdeaRule[] = [
  { name: "Faux / self-adhesive lead strip", verdict: NOT, match: /faux|self.?adhesive|adhesive lead|lead (glass |window )?tape|lead strip|leading strip|lead line|stick on glass|liquid lead|gallery glass lead|vitrail|leaded glass strips|flat lead strips|plomo adhesivo|self stick/ },
  { name: "Glass paint / glass stain", verdict: NOT, match: /gallery glass|glass paint|glass stain$|glass stain |stained glass paint|effect paint|textured paint/ },
  // We sell zinc only as the 1/8 U channel, so 1/8 searches that do not ask for H are already covered.
  { name: "Zinc came: H channel and sizes beyond 1/8 U", verdict: VARIANT, match: /zinc|zink|cinc for/, except: /^(?!.*\bh\b).*(1\/8|eighth)/ },
  { name: "Brass / copper came", verdict: NOT, match: /brass|copper came|channel copper|windows copper/ },
  { name: "Lead-free came", verdict: NOT, match: /lead.?free.*came|came.*lead.?free/ },
  { name: "Round U lead came in 5/32, 7/32, 3/32", verdict: VARIANT, match: /(5.32|7.32|3.32).*\bu\b|\bu\b.*(5.32|7.32|3.32)|5\/32 (hobby )?came/ },
  { name: "Lead sheet / wire / rod", verdict: NOT, match: /lead sheet|sheet lead|lead wire|lead rod|lead roll|lead tube|tube lead/ },
  { name: "Glazing points", verdict: NOT, match: /glazing point|glazier|point driver|push point/ },
  { name: "Horseshoe nails / layout pins", verdict: NOT, match: /horse ?shoe|\bpins?\b|tacks?\b|tacking/, except: /plush|candle/ },
  { name: "Flux / flux remover", verdict: NOT, match: /flux/ },
  { name: "Patina", verdict: NOT, match: /patina|blackening chemical/ },
  { name: "Wheeled glass / tile nippers", verdict: NOT, match: /glass nipper|tile nipper|wheeled|mosaic tool/ },
  { name: "Fiber paper for fusing", verdict: NOT, match: /fiber paper|fibre paper/ },
  { name: "Glass wax / cerium polish / scratch remover", verdict: CHECK, match: /\bwax\b|cerium|scratch|polishing kit/ },
  { name: "Stained glass starter / tool kits", verdict: CHECK, match: /\bkits?\b|tool set|cutting set/ },
  { name: "Frames for finished panels", verdict: NOT, match: /frame|framing/ },
  { name: "Stained glass sheets", verdict: CHECK, match: /glass sheet|sheet glass|stained glass sheet|glass for (making )?stained glass|clear sheets|stained glass 12 ?x ?12|12in x12|opalescent stained glass|white stained glass|black stained glass/ },
  { name: "Pliers / glass cutters / grinder / soldering iron", verdict: CHECK, match: /plier|glass cutter|straight line cutter|cutting system|cutting tools?$|grinder|soldering|circle cutter|strip cutter/ },
  { name: "Larger squares / T-squares", verdict: VARIANT, match: /t.square|square 24|24.*square|framing square|combination square|straight ?edge/ },
  { name: "Homasote in larger sizes", verdict: VARIANT, match: /(homasote|homesite|hemasote).*(4x8|large|14x14|1 inch|36|48)/ },
  { name: "Glue / sealant / cement", verdict: NOT, match: /glue|sealant|sealer|cement|filler/ },
  { name: "Glass etching", verdict: NOT, match: /\betch/ },
  { name: "Patterns / templates", verdict: NOT, match: /pattern|template|stencil/ },
];

const cleanTerm = (term: string) => term.trim().replace(/\s+/g, " ").toLowerCase();
const isAsinTarget = (term: string) => /^b0[a-z0-9]{8}$/.test(term) || /^asin=/.test(term);
const byClicks = (a: { clicks: number; spend: number }, b: { clicks: number; spend: number }) => b.clicks - a.clicks || b.spend - a.spend;

/** Builds an idea from its search terms: totals added up, most-clicked term first. */
export function ideaFromTerms(name: string, verdict: IdeaVerdict, source: ProductIdea["source"], terms: IdeaTerm[]): ProductIdea {
  const sorted = [...terms].sort(byClicks);
  return { name, verdict, source, terms: sorted, clicks: sorted.reduce((sum, term) => sum + term.clicks, 0), spend: sorted.reduce((sum, term) => sum + term.spend, 0) };
}

/**
 * Finds new-product ideas in an Amazon bulk file: shopper searches that got ad clicks but no order. A search
 * with any order is one we already satisfy. What we sell is every SKU with a Product Ad row in the same file,
 * plus `known` products (dashboard names, tags and SKUs).
 */
export function discoverFromBulk(ads: AuditAd[], known: DiscoveryCatalogProduct[] = []): BulkDiscovery {
  const catalog = [...new Set(ads.filter(ad => ad.entity === "productad" && ad.sku).map(ad => ad.sku.trim()))];
  const merged = new Map<string, IdeaTerm & { orders: number }>();
  for (const ad of ads) {
    const term = cleanTerm(ad.query);
    // Placement rows repeat a search term's totals split by placement, so they are not counted again.
    if (!term || ad.placement || isAsinTarget(term)) continue;
    const via = ad.portfolio || ad.campaign;
    const current = merged.get(term);
    if (!current) { merged.set(term, { term, clicks: ad.clicks, impressions: ad.impressions, spend: ad.spend, orders: ad.orders, foundVia: [via] }); continue; }
    current.clicks += ad.clicks; current.impressions += ad.impressions; current.spend += ad.spend; current.orders += ad.orders;
    if (!current.foundVia.includes(via)) current.foundVia.push(via);
  }
  const catalogProducts = [...catalog.map(name => ({ name })), ...known];
  const grouped = new Map<IdeaRule, IdeaTerm[]>();
  const unsorted: IdeaTerm[] = [];
  for (const { orders, ...term } of merged.values()) {
    if (orders > 0) continue;
    const rule = IDEA_RULES.find(candidate => candidate.match.test(term.term));
    if (rule) { if (!rule.except?.test(term.term)) grouped.set(rule, [...(grouped.get(rule) ?? []), term]); continue; }
    if (!isCoveredByCatalog(term.term, catalogProducts)) unsorted.push(term);
  }
  return {
    ideas: [...grouped].map(([rule, terms]) => ideaFromTerms(rule.name, rule.verdict, "rule", terms)).sort(byClicks),
    unsorted: unsorted.sort(byClicks),
    catalog,
    searchTerms: merged.size,
  };
}
