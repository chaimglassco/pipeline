import {
  fitsNegativePhrase,
  keywordText,
  SP_BULK_HEADER,
  termKey,
  type NegativeLevel,
  type NegativeMatch,
} from "./negate-bulk";
import { localDate } from "./bulk-download";
import { joinName, removeNamePart, splitName } from "./name-parts";

/** A keyword (or ASIN) to target and the SKU its campaign advertises. `cpc` is its cost per click in the report, when known. */
/**
 * `skus`, when given, are the products the keyword's campaign advertises, in place of the one `sku`.
 * `portfolio`, when given, is the name of the portfolio the keyword was found in: the form offers it first.
 */
export type CampaignTarget = {
  keyword: string;
  sku: string;
  skus?: string[];
  portfolio?: string;
  asin?: string;
  cpc?: number | null;
  /** Helium 10's suggested bid, for a keyword with no report behind it. */
  suggestedBid?: number;
  /** The bid it starts with in place of its match type's, until another is typed. */
  bid?: number;
  /** The campaign a harvested search term was found in: negatives can be typed for it. */
  campaign?: { id: string; name: string };
  /** What this keyword gets a campaign for, in place of the settings' `matchSets`. */
  matchSets?: MatchSet[];
};
export type KeywordMatchType = "exact" | "phrase" | "broad";
/** What a keyword can get a campaign for: one match type, or several together in one campaign and ad group, named as `matchName` does. */
export type MatchSet = "Exact" | "Phrase" | "Broad" | "BPE" | "BP" | "BE" | "PE";
export const MATCH_SETS: Record<MatchSet, KeywordMatchType[]> = {
  Exact: ["exact"],
  Phrase: ["phrase"],
  Broad: ["broad"],
  BPE: ["exact", "phrase", "broad"],
  BP: ["phrase", "broad"],
  BE: ["exact", "broad"],
  PE: ["exact", "phrase"],
};
/** The ones offered: the combinations are out for now, at the user's request. Forms can still have them saved, so read those through `singleSets`. */
export const MATCH_SET_NAMES: MatchSet[] = ["Exact", "Phrase", "Broad"];
/** What a keyword gets, such as "3 campaigns (Exact, Phrase, Broad)": a list of match types alone reads as one campaign that mixes them. */
export const campaignsWith = (sets: MatchSet[]) =>
  sets.length
    ? `${sets.length} ${sets.length === 1 ? "campaign" : "campaigns"} (${sets.join(", ")})`
    : "no match type ticked";
/** Match sets with each combination as its single match types. */
export const singleSets = (sets: MatchSet[]) =>
  MATCH_SET_NAMES.filter((name) =>
    sets.some((set) => MATCH_SETS[set].includes(MATCH_SETS[name][0])),
  );
/** The targeting groups of an automatic campaign: the name the bulk file uses, and the Ads console's. */
export const AUTO_GROUPS = [
  ["close-match", "Close match"],
  ["loose-match", "Loose match"],
  ["substitutes", "Substitutes"],
  ["complements", "Complements"],
] as const;
/** The placements a campaign can raise its bids for: the name the bulk file uses, and the Ads console's. */
export const PLACEMENT_BIDS = [
  ["Placement Top", "Top of search"],
  ["Placement Rest Of Search", "Rest of search"],
  ["Placement Product Page", "Product pages"],
] as const;
/** The audiences of Amazon a campaign can raise its bids for, by ID, named as its bulk file names them. */
export const AUDIENCES = [
  ["430778787414928818", "Purchased brand's product"],
  ["412978094962770620", "High interest based on shopping history"],
] as const;
export const BIDDING_STRATEGIES = [
  "Dynamic bids - down only",
  "Dynamic bids - up and down",
  "Fixed bid",
];
/**
 * Amazon marketplaces: the time zone Amazon reads a campaign's dates in, then its lowest bid and lowest daily budget.
 * shortcut: the lowest amounts are confirmed for these currencies only; "Other" uses the computer's date and leaves the amounts to Amazon's upload check, add a marketplace once its amounts are confirmed.
 */
export const MARKETPLACES = [
  ["US", "United States", "America/Los_Angeles", 0.02, 1],
  ["CA", "Canada", "America/Los_Angeles", 0.02, 1],
  ["UK", "United Kingdom", "Europe/London", 0.02, 1],
  ["EU", "Germany, France, Italy, Spain", "Europe/Berlin", 0.02, 1],
  ["JP", "Japan", "Asia/Tokyo", 2, 100],
  ["OTHER", "Other", "", 0.01, 0.01],
] as const;
export const marketplaceOf = (id: string) =>
  MARKETPLACES.find(([marketplace]) => marketplace === id) ?? MARKETPLACES[0];
/** Today's date in the marketplace, as yyyy-mm-dd: Amazon rejects a start date that is in the past there, whatever the computer's date is. */
export const marketplaceDate = (id: string) => {
  const zone = marketplaceOf(id)[2];
  // en-CA writes a date as yyyy-mm-dd.
  return zone
    ? new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date())
    : localDate();
};
/**
 * `structure`: "single" makes one campaign per keyword, "grouped" puts the keywords of a product together, `perCampaign` at a time (null: all in one campaign). Each structure keeps its own name templates.
 * Names are templates: {keyword} (single only), {match}, {sku}, {product}, {asin} and {n} (the campaign's number, see `takeName`) are filled per campaign.
 * `matchSets` is what each keyword gets a campaign for; {match} is its name, such as Exact or BPE.
 * `sku` is the typed list of SKUs (one per line or comma separated); when filled, every campaign advertises all of them instead of each target's own SKU.
 * `productName` is {product} in names, and {sku} too where a campaign advertises several typed SKUs, so the name is not just the first of them.
 * `startDate` and `endDate` (optional) are YYYY-MM-DD. `portfolioId` (optional) is the Amazon portfolio every campaign is created in.
 * `negatives` is the text in the negatives box, one per line, with the matches and level picked for it. It reaches no campaign until it is made into `NewNegative`s.
 */
export type CampaignSettings = {
  structure: "single" | "grouped";
  perCampaign: number | null;
  campaignName: string;
  /** A campaign name was set by hand since {product} is in the starting ones. */
  ownNames?: boolean;
  adGroupName: string;
  groupCampaignName: string;
  groupAdGroupName: string;
  autoCampaignName: string;
  autoAdGroupName: string;
  /** Automatic campaigns: the targeting groups that run, whether each gets a campaign of its own, and the bids typed per group (the rest use `bid`). */
  autoGroups: string[];
  autoSplit: boolean;
  autoBids: Record<string, number>;
  /** Percent added to the bid per placement (0 to 900), by the bulk file's placement name; a placement left out gets no adjustment. */
  placements: Record<string, number>;
  /** Percent added to the bid per audience (0 to 900), by the audience's ID; one left out or at 0 gets no adjustment. */
  audiences: Record<string, number>;
  matchSets: MatchSet[];
  /** The bids typed per match type; a match type left out uses `bid`. */
  matchBids: Record<string, number>;
  marketplace: string;
  dailyBudget: number;
  bid: number;
  strategy: string;
  startDate: string;
  endDate: string;
  /** Campaigns are created paused, to be switched on in the Ads console. */
  paused: boolean;
  /** Negative keywords as typed, one per line. */
  negatives: string;
  /** Products to block, as typed. */
  negativeAsins: string;
  negativeMatches: NegativeMatch[];
  /** Where the typed negative keywords go: each ad group, or once in the campaign. ASINs always go in the ad groups. */
  negativeLevel: NegativeLevel;
  sku: string;
  productName: string;
  portfolioId: string;
};
/** Where the last settings used are saved, so the next build starts from them. Compare settings edits the names in it. */
export const CAMPAIGN_SETTINGS_KEY = "glassco.campaignForm.v1";
export const DEFAULT_CAMPAIGN_SETTINGS: CampaignSettings = {
  structure: "single",
  perCampaign: null,
  campaignName: "SP | {product} | {sku} | {keyword} | {match}",
  adGroupName: "{keyword} | {match}",
  groupCampaignName: "SP | {product} | {sku} | {match}",
  groupAdGroupName: "{match}",
  autoCampaignName: "SP | {product} | {sku} | Auto",
  autoAdGroupName: "Auto",
  autoGroups: AUTO_GROUPS.map(([id]) => id),
  autoSplit: false,
  autoBids: {},
  placements: {},
  audiences: {},
  matchSets: ["Exact"],
  matchBids: {},
  marketplace: "US",
  dailyBudget: 10,
  bid: 0.75,
  strategy: BIDDING_STRATEGIES[0],
  startDate: "",
  endDate: "",
  paused: false,
  negatives: "",
  negativeAsins: "",
  negativeMatches: ["negativeExact"],
  negativeLevel: "adGroup",
  sku: "",
  productName: "",
  portfolioId: "",
};
/** Saved settings whose campaign names are still the starting ones from before {product} get those of now. Names set since then (`ownNames`) stay. */
export function withProductNames<T extends Partial<CampaignSettings>>(saved: T): T {
  if (saved.ownNames) return saved;
  const untouched = (["campaignName", "groupCampaignName", "autoCampaignName"] as const).filter(
    (name) => saved[name] === DEFAULT_CAMPAIGN_SETTINGS[name].replace("{product} | ", ""),
  );
  return {
    ...saved,
    ...Object.fromEntries(untouched.map((name) => [name, DEFAULT_CAMPAIGN_SETTINGS[name]])),
  };
}
/** `targets` are keywords, each made in every one of `matches`, or ASINs and whole targeting expressions when that is "PT"; an "AUTO" campaign has none. Every ad group advertises every SKU. `product`, when given, is the product its keywords' own bids are kept under, by `bidKey`. */
export type PlannedCampaign = {
  name: string;
  product?: string;
  /** Holds the keywords of a product together, not one keyword. */
  grouped?: boolean;
  /** Its name was already used, so it got a number at the end. */
  renamed?: boolean;
  matches: (KeywordMatchType | "PT" | "AUTO")[];
  skus: string[];
  adGroups: { name: string; targets: string[] }[];
  /** Which campaign of its product it is, when no single target tells: its number, or "all" for the targeting groups together. */
  slot?: string;
};

/** {match} in a campaign's name: its match type, or the initials of several, such as BPE. */
export const matchName = (matches: PlannedCampaign["matches"]) =>
  matches.length > 1
    ? ["broad", "phrase", "exact"]
        .filter((match) => matches.some((m) => m === match))
        .map((match) => match[0].toUpperCase())
        .join("")
    : matches[0][0].toUpperCase() + matches[0].slice(1);

/** Saved settings with their match types as single match sets, also those saved as a list of match types before there were sets. */
export function withMatchSets<T extends Partial<CampaignSettings>>(
  saved: T & { matchTypes?: KeywordMatchType[]; combineMatches?: boolean },
): T {
  const { matchTypes, ...rest } = saved;
  delete rest.combineMatches;
  const sets = matchTypes
    ? matchTypes.map((type) => matchName([type]) as MatchSet)
    : saved.matchSets;
  return { ...rest, ...(sets ? { matchSets: singleSets(sets) } : {}) } as unknown as T;
}

/** Names a planned campaign by its one target or its `slot`, so it stays the same one when the name templates or its other keywords change. A keyword's own campaign is not the one that starts with it in the other structure. */
export const campaignKey = (c: PlannedCampaign) =>
  JSON.stringify([
    c.product ?? c.skus,
    [...c.matches].sort(),
    c.slot ?? c.adGroups[0].targets[0],
    !!c.grouped,
  ]);

export const BUDGET = "Daily Budget";
export const STRATEGY = "Bidding Strategy";
/** What single campaigns have of their own, by `campaignKey` and then: `BUDGET`, `STRATEGY` (its place in `BIDDING_STRATEGIES`), a placement's bulk file name or an audience's ID. */
export type OwnSettings = Record<string, Record<string, number>>;
/** `settings` with what the campaign has of its own in place of the shared ones. */
export const withOwn = (c: PlannedCampaign, settings: CampaignSettings, own: OwnSettings) => {
  const {
    [BUDGET]: dailyBudget = settings.dailyBudget,
    [STRATEGY]: strategy,
    ...percents
  } = own[campaignKey(c)] ?? {};
  const placements = { ...settings.placements },
    audiences = { ...settings.audiences };
  for (const [id, percent] of Object.entries(percents))
    (PLACEMENT_BIDS.some(([placement]) => placement === id) ? placements : audiences)[id] = percent;
  return {
    ...settings,
    dailyBudget,
    strategy: BIDDING_STRATEGIES[strategy] ?? settings.strategy,
    placements,
    audiences,
  };
};

/** A keyword or ASIN to block in new campaigns: the ones in `campaigns`, by `campaignKey`, or when null every campaign of `product`, also those made later. An ASIN has no matches and is always at ad group level. */
export type NewNegative = {
  id: string;
  product: string;
  text: string;
  matches: NegativeMatch[];
  level: NegativeLevel;
  campaigns: Set<string> | null;
};
const isFor = (c: PlannedCampaign, n: NewNegative) =>
  // A backup from before it could hold sets gives back an empty object: which campaigns they were is lost.
  n.campaigns
    ? n.campaigns instanceof Set && n.campaigns.has(campaignKey(c))
    : n.product === (c.product ?? "");
/**
 * The matches a campaign takes a negative in ("" for an ASIN) where `targets` are its own. Keywords go in keyword and automatic campaigns, ASINs in product targeting and automatic ones.
 * Left out: what would block the campaign's own target, so a keyword in a campaign with exact, or a negative phrase that is all or a part of a keyword.
 */
function negativeMatchesIn(c: PlannedCampaign, targets: string[], n: NewNegative) {
  const words = ` ${termKey(n.text)} `,
    within = targets.map((target) => ` ${termKey(target)} `).filter((t) => t.includes(words)),
    own = within.includes(words),
    pt = c.matches.includes("PT");
  if (ASIN.test(n.text)) return (pt || c.matches.includes("AUTO")) && !own ? [""] : [];
  return pt
    ? []
    : n.matches.filter((match) =>
        match === "negativePhrase" ? !within.length : !(own && c.matches.includes("exact")),
      );
}
/** Whether a campaign gets a negative in the file. */
export const takesNegative = (c: PlannedCampaign, n: NewNegative) =>
  isFor(c, n) &&
  (n.level === "campaign"
    ? [c.adGroups.flatMap((g) => g.targets)]
    : c.adGroups.map((g) => g.targets)
  ).some((targets) => negativeMatchesIn(c, targets, n).length > 0);

/** Amazon's cap on keywords (and on product targets) in one ad group. */
const AD_GROUP_LIMIT = 1000;
const BAD_NAME = "its campaign or ad group name is empty or too long";
const ASIN = /^b0[a-z0-9]{8}$/i;
/** A product target typed whole, as the bulk file takes it: asin="B0…", asin-expanded="B0…" (the product and those like it) or category="123" with its refinements, such as price<50. */
const EXPRESSION =
  /^((asin|asin-expanded)="[a-z0-9]{10}"|category="\d+"( [a-z-]+[=<>]("[^"]*"|[^\s"]+))*)$/i;
/** Meant as an expression, also when something in it is wrong. No keyword has a = after its first word. */
const EXPRESSION_START = /^[a-z-]+\s*=/i;
/** An ASIN or a whole targeting expression: it gets a product targeting campaign, which has no match type. */
export const isProductTarget = (text: string) => ASIN.test(text) || EXPRESSION_START.test(text);
/** A typed or harvested target as the file takes it: an ASIN in capitals (also one typed as asin="B0…"), an expression, a keyword as Amazon saves it. */
export const targetText = (typed: string) => {
  const text = typed.trim();
  if (!EXPRESSION_START.test(text)) return ASIN.test(text) ? text.toUpperCase() : keywordText(text);
  const expression = text
    .replace(/[“”„]/g, '"')
    .replace(/\s+/g, " ")
    .replace(
      /^(\S+?)="([^"]*)"/,
      (_, what: string, id: string) => `${what.toLowerCase()}="${id.toUpperCase()}"`,
    );
  const asin = expression.match(/^asin="(.*)"$/)?.[1];
  return asin && ASIN.test(asin) ? asin : expression;
};
/** What is left out of the campaigns, and why. */
export type LeftOut = { text: string; why: string };
/** Why Amazon takes no target with this `targetText`; "" when it does. */
export const targetProblem = (text: string) =>
  isProductTarget(text)
    ? ASIN.test(text) || EXPRESSION.test(text)
      ? ""
      : 'not a product target Amazon takes, such as asin="B0XXXXXXXX"'
    : !/[\p{L}\p{N}]/u.test(text)
      ? "no letters or numbers in it"
      : text.length > 80
        ? "over 80 characters"
        : text.split(" ").length > 10
          ? "over 10 words"
          : "";
/** Names one target's own bid: in campaigns of one match type and, when `skus` is given, of that product only. */
export const bidKey = (keyword: string, match: PlannedCampaign["matches"][number], skus = "") =>
  [skus, keyword.toLowerCase(), match].join("\n");
const lines = (text: string) => [
  ...new Set(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  ),
];
/** SKUs typed one per line or comma separated. A line that is one of the `known` SKUs is kept whole: a SKU can have commas in it. */
export const parseSkus = (text: string, known: readonly (readonly [sku: string, ...unknown[]])[]) =>
  lines(
    lines(text)
      .map((line) => (known.some(([sku]) => sku === line) ? line : line.replace(/,/g, "\n")))
      .join("\n"),
  );
/** The SKUs of settings whose typed ones went through `parseSkus`: one per line. */
export const skusOf = ({ sku }: { sku: string }) => lines(sku);

/** A tag such as {keyword} that is still in these names: it has no value there, and Amazon would take it as text. */
export const openTag = (...names: string[]) =>
  names.join(" ").match(/\{(keyword|match|sku|product|asin|n|group|format|brand|target)\}/i)?.[0];
/** What is wrong with a campaign's dates, "" when nothing is. */
export const datesProblem = (
  { startDate, endDate = "" }: { startDate: string; endDate?: string },
  today: string,
) =>
  !startDate
    ? "Pick a start date."
    : startDate < today
      ? "Start date cannot be in the past."
      : endDate && endDate <= startDate
        ? "End date must be after the start date."
        : "";

/** Campaign names already used, in lower case, each with the last number given to it. */
export type UsedNames = Map<string, number>;
export const usedNames = (names: string[]): UsedNames =>
  new Map(names.map((name) => [name.toLowerCase(), 1]));
/**
 * The name for a campaign, and its number, with no other campaign having that name: {n} in `text` is the first number from `from` on that is free.
 * Text without {n} stays as it is the first time, then gets (2), (3) and so on at the end.
 */
export function takeName(text: string, used: UsedNames, from = 1) {
  const named = (n: number) =>
    /\{n\}/i.test(text) ? text.replace(/\{n\}/gi, String(n)) : n > 1 ? `${text} (${n})` : text;
  // The last number given is kept, so thousands of campaigns of one name do not each count from 1.
  let n = Math.max(from, (used.get(text.toLowerCase()) ?? 0) + 1);
  while (used.has(named(n).toLowerCase())) n++;
  used.set(named(n).toLowerCase(), 1);
  used.set(text.toLowerCase(), n);
  return { name: named(n), n };
}

/**
 * What {sku} and {product} stand for in a name; one with no value yet stays as typed. SKUs that came with the keywords (not `typed`) have no product name, so they stand for both.
 * Several typed SKUs go by the product name.
 */
const skuTokens = (skus: string[], typed: boolean, productName: string) => {
  const product = productName.trim() || undefined;
  return {
    sku: typed && skus.length > 1 ? product : skus[0],
    product: typed ? product : skus[0],
  };
};
/** A name with both {product} and {sku}, less the one that says nothing: {product} for SKUs that came with the keywords (it would be the SKU again), {sku} for several typed SKUs (it would be only the first). */
const withoutRepeat = (template: string, skus: string[], typed: boolean) => {
  const extra = !typed ? "{product}" : skus.length > 1 ? "{sku}" : "";
  if (!extra || !/\{product\}/i.test(template) || !/\{sku\}/i.test(template)) return template;
  let name = splitName(template);
  for (let at; (at = name.parts.findIndex((part) => part.toLowerCase() === extra)) >= 0;)
    name = removeNamePart(name, at);
  return joinName(name);
};

/**
 * Single: one campaign per keyword and match set. Grouped: the keywords that advertise the same SKUs and get the same match set, `perCampaign` at a time in list order, get one campaign, split into ad groups of 1,000.
 * Campaigns of one split are told apart by {n}; a campaign name without it gets the number at the end.
 * Keywords that are ASINs or targeting expressions go to product targeting campaigns ("PT") instead. A keyword repeated for the same SKUs is planned once, since Amazon rejects the repeat.
 * `names` are the campaign names already used; pass the same ones to plan several products for one file. A name used before gets a number.
 * `draft` also plans keywords with no SKU yet, so their campaigns can be set up before one is typed. They keep their `campaignKey` once it is.
 * Skipped: a keyword with no SKU or with a `targetProblem`, or a name that is empty or over Amazon's limit (campaign 128, ad group 255 less room for an ad group number).
 */
export function planCampaigns(
  targets: CampaignTarget[],
  settings: CampaignSettings,
  names: UsedNames = new Map(),
  draft = false,
) {
  const typed = skusOf(settings),
    // In a draft they are still to be typed.
    typedHere = typed.length > 0 || draft,
    grouped = settings.structure === "grouped";
  // Targets that share campaigns: a keyword alone (single), or every target of one SKU set and kind (grouped), by match set.
  const buckets = new Map<
    string,
    { skus: string[]; asin: string; sets: Map<string, string[]>; seen: Set<string> }
  >();
  const skipped: LeftOut[] = [];
  for (const target of targets) {
    const keyword = targetText(target.keyword),
      skus = typed.length
        ? typed
        : target.skus?.length
          ? target.skus
          : target.sku.trim()
            ? [target.sku.trim()]
            : [];
    const pt = isProductTarget(keyword);
    const why = targetProblem(keyword) || (!skus.length && !draft ? "no SKU" : "");
    if (why) {
      skipped.push({ text: target.keyword.trim(), why });
      continue;
    }
    const key = JSON.stringify([skus, pt, grouped ? "" : keyword.toLowerCase()]);
    const bucket = buckets.get(key) ?? {
      skus,
      asin: target.asin || "",
      sets: new Map<string, string[]>(),
      seen: new Set<string>(),
    };
    buckets.set(key, bucket);
    if (bucket.seen.has(keyword.toLowerCase())) continue;
    bucket.seen.add(keyword.toLowerCase());
    for (const set of pt ? ["PT"] : (target.matchSets ?? settings.matchSets))
      if (bucket.sets.has(set)) bucket.sets.get(set)!.push(keyword);
      else bucket.sets.set(set, [keyword]);
  }
  const campaigns: PlannedCampaign[] = [];
  const size =
    grouped && (settings.perCampaign ?? 0) >= 1 ? Math.floor(settings.perCampaign!) : Infinity;
  for (const bucket of buckets.values()) {
    // What each match set gets, in one order whichever keyword came first.
    const lists = (["PT", ...MATCH_SET_NAMES] as const).flatMap((set) => {
      const all = bucket.sets.get(set);
      const matches: PlannedCampaign["matches"] = set === "PT" ? ["PT"] : MATCH_SETS[set];
      return all ? [{ matches, all }] : [];
    });
    const longest = Math.max(0, ...lists.map(({ all }) => all.length));
    const failed = new Set<string>();
    for (let start = 0, n = 1; start < longest; start += size, n++) {
      for (const { matches, all } of lists) {
        const targets = all.slice(start, start + size),
          numbered = all.length > size;
        if (!targets.length) continue;
        const tokens: Record<string, string | undefined> = {
          keyword: grouped ? undefined : targets[0],
          match: matchName(matches),
          asin: bucket.asin,
        };
        // A token with no value here ({keyword} in a grouped campaign) stays as typed, so it shows in the preview.
        const fill = (template: string) => {
          const values: typeof tokens = {
            ...tokens,
            ...skuTokens(bucket.skus, typedHere, settings.productName),
          };
          return withoutRepeat(template, bucket.skus, typedHere)
            .replace(
              /\{(keyword|match|sku|product|asin)\}/gi,
              (whole, token: string) => values[token.toLowerCase()] ?? whole,
            )
            .trim();
        };
        const template = grouped ? settings.groupCampaignName : settings.campaignName;
        const hasNumber = /\{n\}/i.test(template);
        const text = fill(numbered && !hasNumber ? `${template} {n}` : template);
        const { name, n: number } = takeName(text, names, n);
        const adGroup = fill(grouped ? settings.groupAdGroupName : settings.adGroupName).replace(
          /\{n\}/gi,
          String(number),
        );
        if (!text || name.length > 128 || !adGroup || adGroup.length > 250) {
          for (const target of targets) failed.add(target);
          continue;
        }
        const adGroups: PlannedCampaign["adGroups"] = [];
        // A keyword counts once per match type.
        const limit = Math.floor(AD_GROUP_LIMIT / matches.length);
        for (let i = 0; i < targets.length; i += limit)
          adGroups.push({
            name: i ? `${adGroup} ${i / limit + 1}` : adGroup,
            targets: targets.slice(i, i + limit),
          });
        campaigns.push({
          name,
          // The same SKUs in every campaign tell none apart.
          product: typed.length || !bucket.skus.length ? "" : undefined,
          grouped,
          renamed: !numbered && !hasNumber && number > 1,
          matches,
          skus: bucket.skus,
          adGroups,
          slot: grouped ? `#${n}` : undefined,
        });
      }
    }
    for (const text of failed) skipped.push({ text, why: BAD_NAME });
  }
  return { campaigns, skipped };
}

/**
 * The negatives typed: keywords in `settings.negatives`, products in `settings.negativeAsins`. One typed twice counts once.
 * `misplaced` is what each box can not take: ASINs among the keywords, and anything else among the products.
 * `skipped` are the keywords over Amazon's 80 characters or its words limit (4 for negative phrase, 10 for negative exact).
 * `exactOnly` counts the keywords that are too long for the phrase that is ticked with exact: they go as exact alone.
 */
export function planNegatives(settings: CampaignSettings) {
  const keywords: string[] = [],
    asins: string[] = [],
    skipped: string[] = [],
    misplaced = { keywords: [] as string[], products: [] as string[] },
    seen = new Set<string>();
  const phrase = settings.negativeMatches.includes("negativePhrase"),
    phraseAlone = phrase && settings.negativeMatches.length === 1;
  let exactOnly = 0;
  for (const line of settings.negatives.split(/\r?\n/)) {
    // Copied from Excel, a line holds the columns after it too.
    const text = keywordText(line.split("\t")[0]);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    if (ASIN.test(text)) misplaced.keywords.push(text);
    else if (
      text.length > 80 ||
      text.split(" ").length > 10 ||
      (phraseAlone && !fitsNegativePhrase(text))
    )
      skipped.push(text);
    else {
      keywords.push(text);
      if (phrase && !fitsNegativePhrase(text)) exactOnly++;
    }
  }
  for (const text of new Set(settings.negativeAsins.toUpperCase().split(/[\s,;]+/)))
    if (text) (ASIN.test(text) ? asins : misplaced.products).push(text);
  return { keywords, asins, skipped, misplaced, exactOnly };
}

/**
 * Upload rows that create each campaign with its ad groups, one product ad per SKU, and its targets. On Create, Amazon links the rows by the name typed in the ID columns.
 * `bids` holds the keywords with a bid of their own, by `bidKey`; every other target gets `settings.bid`.
 * An automatic campaign gets a row for each of Amazon's four targeting groups: enabled for the groups it runs, paused for the rest, so a left-out group spends nothing.
 * Each of `negatives` goes in every ad group of its campaigns that can hold it, or at campaign level once in the campaign.
 * `own` holds what single campaigns have of their own.
 */
export function campaignBulkRows(
  campaigns: PlannedCampaign[],
  settings: CampaignSettings,
  bids: Record<string, number> = {},
  negatives: NewNegative[] = [],
  own: OwnSettings = {},
) {
  const row = (values: Record<string, string>) =>
    SP_BULK_HEADER.map((column) => values[column] ?? "");
  // Amazon takes two decimals and whole yen; a bid typed or changed by a percent can have more.
  const money = (amount: number) =>
    String(Number(amount.toFixed(settings.marketplace === "JP" ? 0 : 2)));
  const percentText = (percent: number) => String(Math.round(percent));
  return campaigns.flatMap((c) => {
    const mine = negatives.filter((n) => isFor(c, n));
    const { dailyBudget, strategy, placements, audiences } = withOwn(c, settings, own);
    const auto = c.matches.includes("AUTO"),
      pt = c.matches.includes("PT");
    // A keyword bids what its match type was given, when it was given one; so does the ad group when it holds one match type.
    const bidOf = (match: string) => settings.matchBids[match] ?? settings.bid;
    /** The negatives of one level for where `targets` are its own. Added twice, a negative still gets one row: Amazon rejects the repeat. */
    const negativeRows = (place: Record<string, string>, level: NegativeLevel, targets: string[]) =>
      [
        ...new Map(
          mine
            .filter((n) => n.level === level)
            .flatMap((n) =>
              negativeMatchesIn(c, targets, n).map((match) => [
                `${match} ${n.text.toLowerCase()}`,
                match
                  ? { ...place, "Keyword Text": n.text, "Match Type": match }
                  : {
                      ...place,
                      Entity: "Negative Product Targeting",
                      "Product Targeting Expression": `asin="${n.text}"`,
                    },
              ]),
            ) as [string, Record<string, string>][],
        ).values(),
      ].map(row);
    const base = {
      Product: "Sponsored Products",
      Operation: "Create",
      "Campaign ID": c.name,
      State: "enabled",
    };
    const adjustment = {
      Product: base.Product,
      Entity: "Bidding Adjustment",
      Operation: base.Operation,
      "Campaign ID": c.name,
      [STRATEGY]: strategy,
    };
    return [
      row({
        ...base,
        Entity: "Campaign",
        "Portfolio ID": settings.portfolioId.trim(),
        "Campaign Name": c.name,
        "Start Date": settings.startDate.replace(/-/g, ""),
        "End Date": settings.endDate.replace(/-/g, ""),
        "Targeting Type": auto ? "AUTO" : "MANUAL",
        State: settings.paused ? "paused" : "enabled",
        [BUDGET]: money(dailyBudget),
        [STRATEGY]: strategy,
      }),
      ...PLACEMENT_BIDS.filter(([id]) => placements[id] > 0).map(([id]) =>
        row({ ...adjustment, Placement: id, Percentage: percentText(placements[id]) }),
      ),
      ...Object.entries(audiences)
        .filter(([, percent]) => percent > 0)
        .map(([id, percent]) =>
          row({
            ...adjustment,
            "Audience ID": id,
            "Shopper Cohort Percentage": percentText(percent),
            "Shopper Cohort Type": "Audience Segment",
          }),
        ),
      ...c.adGroups.flatMap((g) => {
        const group = { ...base, "Ad Group ID": g.name };
        return [
          row({
            ...group,
            Entity: "Ad Group",
            "Ad Group Name": g.name,
            "Ad Group Default Bid": money(
              c.matches.length > 1 ? settings.bid : bidOf(c.matches[0]),
            ),
          }),
          ...c.skus.map((sku) => row({ ...group, Entity: "Product Ad", SKU: sku })),
          ...(auto ? AUTO_GROUPS : []).map(([id]) =>
            row({
              ...group,
              Entity: "Product Targeting",
              State: g.targets.includes(id) ? "enabled" : "paused",
              Bid: money(settings.autoBids[id] ?? settings.bid),
              "Product Targeting Expression": id,
            }),
          ),
          ...(auto
            ? []
            : g.targets.flatMap((target) => c.matches.map((match) => [target, match] as const))
          ).map(([target, match]) => {
            const ownBid = money(bids[bidKey(target, match, c.product)] ?? bidOf(match));
            return row(
              pt
                ? {
                    ...group,
                    Entity: "Product Targeting",
                    Bid: ownBid,
                    "Product Targeting Expression": EXPRESSION.test(target)
                      ? target
                      : `asin="${target}"`,
                  }
                : {
                    ...group,
                    Entity: "Keyword",
                    Bid: ownBid,
                    "Keyword Text": target,
                    "Match Type": match,
                  },
            );
          }),
          ...negativeRows({ ...group, Entity: "Negative Keyword" }, "adGroup", g.targets),
        ];
      }),
      ...negativeRows(
        { ...base, Entity: "Campaign Negative Keyword" },
        "campaign",
        c.adGroups.flatMap((g) => g.targets),
      ),
    ];
  });
}
