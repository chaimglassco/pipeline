import { termKey } from "./negate-bulk";
import type { AuditAd } from "@/features/dashboard/domain/ppc-audit";

/** What is typed in the budget calculator; one left out was not typed. Percents are whole numbers: 10 is 10%. */
export type BudgetInputs = Partial<
  Record<
    | "price"
    | "cost"
    | "fees"
    | "conversion"
    | "targetAcos"
    | "days"
    | "testDays"
    | "perDay"
    | "extra",
    number
  >
>;
/** Orders a keyword should have had by the end of its test. With none by then, there is under a 5% chance that it converts as expected. */
export const TEST_ORDERS = 3;
export const TEST_DAYS = 14;
/** Clicks at the product's own conversion rate that are mixed into a campaign's results: a few clicks alone say little. */
export const MIXED_CLICKS = 20;
/** Room for a campaign on target to spend more than it did. */
export const GROWTH = 1.5;

/** What is left of an order before ads. */
export const profitOf = ({ price = NaN, cost = NaN, fees = NaN }: BudgetInputs) =>
  price - cost - fees;
export const breakEvenAcos = (typed: BudgetInputs) => (profitOf(typed) / typed.price!) * 100;
/** Clicks that test a keyword fairly, at a conversion rate of 0 to 1. The 1e-9 is for a whole number that the maths holds as 30.000000001. */
export const testClicks = (conversion: number) => Math.ceil(TEST_ORDERS / conversion - 1e-9);
export const steadyConversion = (result: Result, average: number) =>
  (result.orders + MIXED_CLICKS * average) / (result.clicks + MIXED_CLICKS);

export type Result = { clicks: number; spend: number; sales: number; orders: number };
export type TermResult = Result & { term: string };
/** A product in a bulk file: `total` is its own ads, `terms` the searches of their ad groups. `mixed` counts those ad groups that advertise other SKUs too: their searches can not be told apart. */
export type ProductResults = {
  total: Result;
  terms: TermResult[];
  adGroups: number;
  mixed: number;
};

export const addUp = (results: Iterable<Result>) => {
  const sum: Result = { clicks: 0, spend: 0, sales: 0, orders: 0 };
  for (const { clicks, spend, sales, orders } of results) {
    sum.clicks += clicks;
    sum.spend += spend;
    sum.sales += sales;
    sum.orders += orders;
  }
  return sum;
};

/** A SKU that a bulk file has Sponsored Products ads for, with their results. */
export type ReportProduct = Result & { sku: string; asin: string };
/** What a bulk file says about every product, small enough to keep: any of them can be worked out later without the file. */
export type Report = {
  name: string;
  /** The days it covers. */
  days?: number;
  products: ReportProduct[];
  /** Ad groups that advertise the same SKUs are taken together. `skus` are in lower case. */
  groups: { skus: string[]; adGroups: number; terms: TermResult[] }[];
};

const addTerm = (terms: Map<string, TermResult>, term: string, result: Result) => {
  const known = terms.get(term);
  terms.set(term, { term, ...addUp(known ? [known, result] : [result]) });
};

export function readReport(ads: AuditAd[], name: string): Report {
  const groupKey = (ad: AuditAd) => `${ad.campaignId}|${ad.adGroupId || ad.adGroup}`;
  const products = new Map<string, ReportProduct>(),
    skusOf = new Map<string, Set<string>>();
  for (const ad of ads) {
    if (ad.entity !== "productad" || !ad.sku || !/^sponsored ?products$/i.test(ad.type.trim()))
      continue;
    const sku = ad.sku.trim(),
      key = sku.toLowerCase(),
      known = products.get(key);
    products.set(key, {
      sku,
      asin: known?.asin || ad.asin.trim(),
      ...addUp(known ? [known, ad] : [ad]),
    });
    skusOf.set(groupKey(ad), (skusOf.get(groupKey(ad)) ?? new Set()).add(key));
  }
  const groups = new Map<
      string,
      { skus: string[]; adGroups: number; terms: Map<string, TermResult> }
    >(),
    groupOf = new Map<string, Map<string, TermResult>>();
  for (const [adGroup, own] of skusOf) {
    const skus = [...own].sort(),
      key = skus.join("\n");
    const group = groups.get(key) ?? { skus, adGroups: 0, terms: new Map() };
    group.adGroups += 1;
    groups.set(key, group);
    groupOf.set(adGroup, group.terms);
  }
  for (const ad of ads) {
    // Placement rows repeat a search term's totals.
    if (!ad.query || ad.placement || !ad.clicks) continue;
    const terms = groupOf.get(groupKey(ad));
    if (terms) addTerm(terms, termKey(ad.query), ad);
  }
  return {
    name,
    days: daysInName(name),
    products: [...products.values()],
    groups: [...groups.values()].map((group) => ({ ...group, terms: [...group.terms.values()] })),
  };
}

/** The results of these SKUs or ASINs together; nothing when the file has no ads for any of them. */
export function productResults(report: Report, wanted: string[]): ProductResults | undefined {
  const names = new Set(wanted.map((name) => name.trim().toLowerCase()));
  const products = report.products.filter(
    ({ sku, asin }) => names.has(sku.toLowerCase()) || names.has(asin.toLowerCase()),
  );
  if (!products.length) return undefined;
  const skus = new Set(products.map(({ sku }) => sku.toLowerCase()));
  const terms = new Map<string, TermResult>();
  let adGroups = 0,
    mixed = 0;
  for (const group of report.groups) {
    if (!group.skus.some((sku) => skus.has(sku))) continue;
    adGroups += group.adGroups;
    if (!group.skus.every((sku) => skus.has(sku))) mixed += group.adGroups;
    for (const result of group.terms) addTerm(terms, result.term, result);
  }
  return { total: addUp(products), terms: [...terms.values()], adGroups, mixed };
}

/** The days a bulk file covers, from the dates Amazon puts in its name: bulk-…-20261109-20261208-….xlsx. */
export function daysInName(fileName: string) {
  const found = /-(\d{4})(\d\d)(\d\d)-(\d{4})(\d\d)(\d\d)-/.exec(fileName);
  if (!found) return undefined;
  const [, y1, m1, d1, y2, m2, d2] = found.map(Number);
  const days = (Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000 + 1;
  return days > 0 ? days : undefined;
}

/**
 * Adds up the searches a campaign's targets can show for, each once: for exact the keyword itself, for phrase also longer searches that hold it, for broad also those with its words in any order.
 * An automatic campaign has no keywords to look up, so it has no results.
 */
export function resultFinder(terms: TermResult[]) {
  const withWord = new Map<string, TermResult[]>();
  for (const result of terms)
    for (const word of new Set(result.term.split(" ")))
      withWord.set(word, [...(withWord.get(word) ?? []), result]);
  return (targets: string[], matches: string[]) => {
    const found = new Set<TermResult>();
    for (const target of matches.includes("AUTO") ? [] : targets) {
      // A product target is found by its ASIN, alone or in an expression.
      const key = termKey(
        matches.includes("PT") ? (/b0[a-z0-9]{8}/i.exec(target)?.[0] ?? "") : target,
      );
      const words = key.split(" ");
      const fewest = words
        .map((word) => withWord.get(word) ?? [])
        .reduce((a, b) => (b.length < a.length ? b : a));
      for (const result of fewest) {
        const holds = (text: string) => ` ${result.term} `.includes(` ${text} `);
        if (
          result.term === key ||
          (matches.includes("phrase") && holds(key)) ||
          (matches.includes("broad") && words.every(holds))
        )
          found.add(result);
      }
    }
    return addUp(found);
  };
}

/** What every campaign of the product is worked out with. */
export type BudgetBasis = {
  /** The most ads may cost per order. */
  perOrder: number;
  /** Of the product, 0 to 1. */
  conversion: number;
  testDays: number;
  /** The marketplace's lowest amounts. */
  minBid: number;
  minBudget: number;
  /** What to add on top of the calculated budget: 0.1 is 10% more. */
  extra?: number;
  /** The report's days and the ACOS to stay under (0 to 1), for a product with results. */
  days?: number;
  targetAcos?: number;
};
/** test: not enough clicks yet to judge it. grow: on target. lower: over target. stop: enough clicks and no order. */
export type Verdict = "test" | "grow" | "lower" | "stop";

/**
 * The highest bid and the daily budget of one campaign. `bids` are those of its targets; one over the highest is lowered to it, none is raised.
 * `raise` is what placement and audience bids can multiply a bid by, so a click stays payable at its dearest.
 */
export function suggestBudget(
  { bids, raise }: { bids: number[]; raise: number },
  {
    perOrder,
    conversion,
    testDays,
    minBid,
    minBudget,
    extra = 0,
    days = 1,
    targetAcos = 0,
  }: BudgetBasis,
  result?: Result,
) {
  // Japan's amounts are whole yen.
  const parts = minBudget >= 100 ? 1 : 100;
  const steady = result ? steadyConversion(result, conversion) : conversion;
  const topClick = perOrder * steady;
  const topBid = Math.max(minBid, Math.floor((topClick / raise) * parts + 1e-9) / parts);
  const lowered = bids.map((bid) => Math.min(bid, topBid));
  const highest = lowered.reduce((top, bid) => Math.max(top, bid), 0);
  const clicks = testClicks(conversion);
  let verdict: Verdict = "test",
    spend = (lowered.reduce((sum, bid) => sum + bid, 0) * raise * clicks) / testDays;
  if (result && result.clicks >= clicks) {
    verdict = !result.orders
      ? "stop"
      : result.spend <= result.sales * targetAcos
        ? "grow"
        : "lower";
    spend = (result.clicks / days) * highest * raise * (verdict === "grow" ? GROWTH : 1);
  }
  const roundUp = (amount: number) => Math.ceil(amount * parts - 1e-9) / parts;
  return {
    verdict,
    topBid,
    // Amazon takes no budget under its lowest, and a bid over the budget could never win a click.
    budget: roundUp(Math.max(minBudget, highest, roundUp(spend)) * (1 + extra)),
  };
}
