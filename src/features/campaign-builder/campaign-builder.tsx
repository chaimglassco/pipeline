"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Ban,
  Calculator,
  ChevronDown,
  CircleCheck,
  Download,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  fitsNegativePhrase,
  isAsin,
  pauseAdGroupNegatives,
  SP_BULK_HEADER,
  SP_BULK_SHEET,
  type NegativeLevel,
  type NegativeMatch,
} from "./negate-bulk";
import { BudgetCalculator } from "./budget-calculator";
import type { BudgetInputs } from "./budget-math";
import { downloadBulk } from "./bulk-download";
import {
  campaignsWith,
  MATCH_SET_NAMES,
  MATCH_SETS,
  matchName,
  AUDIENCES,
  bidKey,
  campaignBulkRows,
  BIDDING_STRATEGIES,
  BUDGET,
  campaignKey,
  CAMPAIGN_SETTINGS_KEY,
  datesProblem,
  DEFAULT_CAMPAIGN_SETTINGS,
  isProductTarget,
  MARKETPLACES,
  marketplaceDate,
  marketplaceOf,
  openTag,
  parseSkus,
  PLACEMENT_BIDS,
  planCampaigns,
  usedNames,
  planNegatives,
  STRATEGY,
  takesNegative,
  targetProblem,
  targetText,
  withMatchSets,
  withProductNames,
  withOwn,
  type CampaignSettings,
  type CampaignTarget,
  type KeywordMatchType,
  type LeftOut,
  type MatchSet,
  type NewNegative,
  type OwnSettings,
  type PlannedCampaign,
} from "./campaign-bulk";
import s from "./campaign-builder.module.css";
import { ApplyButton, EditorPopup, useTicks } from "./editor-popup";
import { MatchEditor, MatchSetBoxes, type MatchKeyword } from "./match-editor";
import { NameField } from "./name-field";
import { importAuditReport } from "@/features/dashboard/data/audit-import-client";
import { forgetAssets, hasAssets, NO_SB_ASSETS, readAssets } from "./account-assets";
import { CampaignDetails } from "./campaign-details";
import { CampaignReview, type ReviewProduct } from "./campaign-review";
import { SkuPicker } from "./product-picker";
import { BulkFileLoader, LeftOutList, PickField, SplitSkus } from "./step-form";
import { useStageTop } from "./use-stage-top";

/** The most rows of one bulk file. */
const MAX_ROWS = 500_000;
const MATCH_TYPES: KeywordMatchType[] = ["exact", "phrase", "broad"];
const STRUCTURES = [
  ["single", "One keyword per campaign"],
  ["grouped", "Several keywords per campaign"],
] as const;
/** The match types in these match sets. */
const matchesIn = (sets: MatchSet[]) =>
  MATCH_TYPES.filter((match) => sets.some((set) => MATCH_SETS[set].includes(match)));
const count = (n: number) => n.toLocaleString();
/** Most keywords the bid popup lists at once; its search box reaches the rest. */
const BIDS_SHOWN = 200;
/** Most campaign names the preview lists, in a box that scrolls. */
const PREVIEW_SHOWN = 500;
/** The highest percent Amazon adds to a bid for a placement or an audience. */
const MAX_PERCENT = 900;
const goodPercent = (p: number) => Number.isInteger(p) && p >= 0 && p <= MAX_PERCENT;
const percentProblem = (name: string, percents: Record<string, number>) =>
  Object.values(percents).every(goodPercent)
    ? ""
    : `${name} bid must be a whole number from 0 to ${MAX_PERCENT}.`;
const NO_NOTE = { place: "", added: "", left: "" };
/** One bid of the popup: a keyword in one match type, `fallback` being the bid it has without its own. `start` is its CPC in the report. `product`, when given, is the only product it counts for, by its SKUs. */
type BidKeyword = {
  key: string;
  text: string;
  match: KeywordMatchType | "PT";
  fallback: number;
  start?: number | null;
  /** The bid the keyword came with, now its `fallback`. */
  given?: number;
  product?: string;
};
const matchLabel = (match: PlannedCampaign["matches"][number]) =>
  match === "PT" ? "Product" : match[0].toUpperCase() + match.slice(1);

const NEGATIVE_MATCHES = [
  ["negativeExact", "Negative exact", "Exact"],
  ["negativePhrase", "Negative phrase", "Phrase"],
] as const;

/** Popup that sets the daily budget, bidding strategy, or placement or audience bids of single campaigns; an empty box keeps the shared setting. The row above the list sets one of them for every campaign shown or ticked at once. */
function CampaignEditor({
  title,
  fields,
  campaigns,
  settingsOf,
  own,
  minBudget,
  onCalculate,
  onChange,
  onClose,
}: {
  title: string;
  /** The boxes each campaign gets: the key in `OwnSettings`, and its name. */
  fields: (readonly [id: string, label: string])[];
  campaigns: PlannedCampaign[];
  /** The shared settings a campaign is made with. */
  settingsOf: (c: PlannedCampaign) => CampaignSettings;
  own: OwnSettings;
  /** The lowest daily budget the marketplace takes. */
  minBudget: number;
  /** Opens the budget calculator over this popup. */
  onCalculate?: () => void;
  onChange: (own: OwnSettings) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const matchOf = (c: PlannedCampaign) => matchName(c.matches);
  const [match, setMatch] = useState("");
  /** What the row above the list sets; empty for all placements at once. */
  const [field, setField] = useState(fields[0][0]);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const named = campaigns.filter((c) => c.name.toLowerCase().includes(search.trim().toLowerCase()));
  const ofMatch = (name: string) => named.filter((c) => !name || matchOf(c) === name);
  const found = ofMatch(match);
  const ticks = useTicks();
  const picked = found.filter((c) => ticks.picks(campaignKey(c)));
  /** Sets these fields of these campaigns; a value that is no number empties them. */
  const setOwn = (shown: PlannedCampaign[], ids: string[], value: number) => {
    const next = { ...own };
    for (const c of shown) {
      const key = campaignKey(c),
        mine = { ...next[key] };
      for (const id of ids)
        if (Number.isFinite(value)) mine[id] = value;
        else delete mine[id];
      if (Object.keys(mine).length) next[key] = mine;
      else delete next[key];
    }
    onChange(next);
  };
  const isBudget = (id: string) => id === BUDGET,
    isStrategy = (id: string) => id === STRATEGY;
  const columnOf = (id: string, label: string) =>
    isBudget(id) || isStrategy(id) ? label : `${label} %`;
  const changeTo = (id: string, label: string) =>
    isStrategy(id)
      ? `Set ${label.toLowerCase()} to`
      : isBudget(id)
        ? `Set ${label.toLowerCase()} to $`
        : `Set “${label}” to %`;
  const strategies = BIDDING_STRATEGIES.map((name, i) => (
    <option key={name} value={i}>
      {name}
    </option>
  ));
  const size = amount.trim() ? Number(amount) : NaN,
    ready =
      picked.length > 0 &&
      (isStrategy(field)
        ? Number.isFinite(size)
        : isBudget(field)
          ? size >= minBudget
          : goodPercent(size));
  function applyChange() {
    setOwn(picked, field ? [field] : fields.map(([id]) => id), size);
    setNote(`${count(picked.length)} ${picked.length === 1 ? "campaign" : "campaigns"} changed.`);
  }
  return (
    <EditorPopup
      title={title}
      hint={`${
        isStrategy(fields[0][0])
          ? "A campaign left on Shared uses the strategy of the form."
          : isBudget(fields[0][0])
            ? "A budget you don't change follows the one for all campaigns. Empty its box to go back to that."
            : `A percent you don't change follows the one for all campaigns. It is added to the bid, 0 to ${MAX_PERCENT}; type 0 for no increase.`
      } Apply changes every campaign shown, or only the ticked ones.`}
      className={isBudget(fields[0][0]) ? s.bidsDialog : s.campaignsDialog}
      onReset={
        // Only these fields and campaigns: the rest is not in this popup.
        campaigns.some((c) => fields.some(([id]) => id in (own[campaignKey(c)] ?? {})))
          ? () =>
              setOwn(
                campaigns,
                fields.map(([id]) => id),
                NaN,
              )
          : undefined
      }
      onClose={onClose}
    >
      <div className={s.body}>
        {campaigns.length > 10 || onCalculate ? (
          <div className={s.findRow}>
            <input
              type="search"
              aria-label="Find a campaign"
              placeholder="Find a campaign…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setNote("");
              }}
            />
            {onCalculate ? (
              <button type="button" className={s.calculate} onClick={onCalculate}>
                <Calculator size={14} aria-hidden="true" />
                Budget calculator
              </button>
            ) : null}
          </div>
        ) : null}
        <div className={s.stickyApply}>
          <div className={s.adjust} role="group" aria-label="Change the campaigns shown">
            {campaigns.some((c) => c.matches[0] !== "AUTO") ? (
              <select
                aria-label="Show the campaigns of one match type"
                value={match}
                onChange={(e) => {
                  setMatch(e.target.value);
                  setNote("");
                }}
              >
                <option value="">All match types ({count(named.length)})</option>
                {/* Only a harvest has product targets, beside its keywords. */}
                {(campaigns.some((c) => matchOf(c) === "PT")
                  ? [...MATCH_SET_NAMES, "PT"]
                  : MATCH_SET_NAMES
                ).map((name) => (
                  <option
                    key={name}
                    value={name}
                    disabled={!campaigns.some((c) => matchOf(c) === name)}
                  >
                    {name === "PT" ? "Product" : name} ({count(ofMatch(name).length)})
                  </option>
                ))}
              </select>
            ) : null}
            {fields.length > 1 ? (
              <select
                aria-label="What to change"
                value={field}
                onChange={(e) => {
                  setField(e.target.value);
                  setNote("");
                }}
              >
                {fields[0][0] === PLACEMENT_BIDS[0][0] ? (
                  <option value="">Set all placements to %</option>
                ) : null}
                {fields.map(([id, label]) => (
                  <option key={id} value={id}>
                    {changeTo(id, label)}
                  </option>
                ))}
              </select>
            ) : (
              changeTo(...fields[0])
            )}
            {isStrategy(field) ? (
              <select
                aria-label="Strategy"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              >
                <option value="">Pick one…</option>
                {strategies}
              </select>
            ) : (
              <input
                type="number"
                min="0"
                step="1"
                inputMode="decimal"
                aria-label="Amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && ready) applyChange();
                }}
              />
            )}
            <ApplyButton
              n={picked.length}
              ticked={ticks.any}
              ready={ready}
              needs={
                isStrategy(field)
                  ? "Pick a strategy first."
                  : isBudget(field)
                    ? `Type a budget of ${minBudget} or more first.`
                    : `Type a percent from 0 to ${MAX_PERCENT} first.`
              }
              onApply={applyChange}
            />
          </div>
          {note ? <small role="status">{note}</small> : null}
        </div>
        <table className={`${s.bidList} ${s.campaignList}`}>
          <thead>
            <tr>
              <th scope="col">
                {ticks.box(
                  found.map(campaignKey),
                  `Tick all ${count(found.length)} campaigns shown`,
                  "Campaign",
                )}
              </th>
              {fields.map(([id, label]) => (
                <th key={id} scope="col">
                  {columnOf(id, label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {found.slice(0, BIDS_SHOWN).map((c) => {
              const shared = settingsOf(c),
                mine = own[campaignKey(c)] ?? {};
              return (
                <tr key={c.name}>
                  <td>{ticks.box([campaignKey(c)], `Tick ${c.name}`, c.name)}</td>
                  {fields.map(([id, label]) => (
                    <td key={id} data-label={columnOf(id, label)}>
                      {isStrategy(id) ? (
                        <select
                          aria-label={`${label} for ${c.name}`}
                          value={mine[id] ?? ""}
                          onChange={(e) =>
                            setOwn([c], [id], e.target.value ? Number(e.target.value) : NaN)
                          }
                        >
                          <option value="">Shared: {shared.strategy}</option>
                          {strategies}
                        </select>
                      ) : (
                        <input
                          type="number"
                          min={isBudget(id) ? minBudget : 0}
                          max={isBudget(id) ? undefined : MAX_PERCENT}
                          step="1"
                          inputMode="decimal"
                          aria-label={`${label} for ${c.name}`}
                          placeholder={String(
                            (isBudget(id)
                              ? shared.dailyBudget
                              : (shared.placements[id] ?? shared.audiences[id])) || 0,
                          )}
                          value={mine[id] ?? ""}
                          onChange={(e) => setOwn([c], [id], e.target.valueAsNumber)}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {found.length > BIDS_SHOWN ? (
          <small>
            Showing {BIDS_SHOWN} of {count(found.length)} campaigns. Use the search box to find the
            others.
          </small>
        ) : !found.length ? (
          <small>No campaign matches.</small>
        ) : null}
      </div>
    </EditorPopup>
  );
}

/** Popup over the builder that sets a bid for single keywords; an empty box keeps the default bid. The row above the list changes the bids of every keyword shown or ticked at once. */
function BidEditor({
  keywords,
  nameOf,
  startProduct,
  bids,
  minBid,
  onChange,
  onClose,
}: {
  keywords: BidKeyword[];
  /** A product's name as shown. */
  nameOf: (product: string) => string;
  /** The product shown first, "" for all of them. */
  startProduct: string;
  bids: Record<string, number>;
  /** The lowest bid the marketplace takes. */
  minBid: number;
  onChange: (bids: Record<string, number>) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  // Keywords of several products: a list picks the product shown, "" for all of them.
  const products = [...new Set(keywords.flatMap((k) => k.product || []))];
  const [product, setProduct] = useState(startProduct);
  const matches = [...new Set(keywords.map((k) => k.match))];
  const [match, setMatch] = useState("");
  // Change for every keyword shown: set one bid, or move each up or down by an amount or a percent of its own bid or of its start. One list picks all three parts, kept as "mode unit base".
  // A list with CPC (terms from a report) changes bids from the CPC only; one without it changes them from the bid.
  const showStart = keywords.some((k) => k.start != null);
  const startColumn = showStart;
  const [change, setChange] = useState(showStart ? "up percent start" : "up percent bid"),
    [mode, unit, base] = change.split(" ");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const searched = keywords.filter(
    (k) =>
      (!product || k.product === product) &&
      k.text.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const found = match ? searched.filter((k) => k.match === match) : searched;
  // The keywords that are not made in the match type picked: without a word on them, they look lost.
  const idOf = (k: BidKeyword) => `${k.product ?? ""}\n${k.text}`;
  const made = new Set(found.map(idOf));
  const without =
    match && match !== "PT"
      ? [
          ...new Map(
            searched
              .filter((k) => k.match !== "PT" && !made.has(idOf(k)))
              .map((k) => [idOf(k), k.text]),
          ).values(),
        ]
      : [];
  const setBid = (key: string, bid: number) => {
    const next = { ...bids };
    if (Number.isFinite(bid)) next[key] = bid;
    else delete next[key];
    onChange(next);
  };
  const ticks = useTicks();
  const picked = found.filter((k) => ticks.picks(k.key));
  const usable = base === "start" ? picked.filter((k) => k.start != null) : picked;
  const size = Number(amount),
    ready =
      usable.length > 0 &&
      (mode === "use" ||
        (amount.trim() !== "" &&
          Number.isFinite(size) &&
          (mode === "set" ? size >= minBid : size > 0)));
  function applyChange() {
    const next = { ...bids };
    let changed = 0,
      noStart = 0,
      floored = 0;
    for (const k of picked) {
      const from = mode === "set" ? 0 : base === "start" ? k.start : (bids[k.key] ?? k.fallback);
      if (from == null || !Number.isFinite(from)) {
        noStart++;
        continue;
      }
      const raw =
        mode === "set"
          ? size
          : mode === "use"
            ? from
            : from + (mode === "up" ? 1 : -1) * (unit === "percent" ? (from * size) / 100 : size);
      // Amazon takes no bid under the marketplace's lowest, so a change that goes lower stops there.
      if (raw < minBid) floored++;
      // + 1e-9: a half cent that the maths holds as 57.4999… still rounds up, like a calculator.
      next[k.key] = Math.max(minBid, Math.round(raw * 100 + 1e-9) / 100);
      changed++;
    }
    onChange(next);
    setNote(
      `${count(changed)} bids changed.${noStart ? ` ${count(noStart)} with no ${base === "start" ? "CPC" : "bid"} to start from kept theirs.` : ""}${floored ? ` ${count(floored)} set to the ${minBid} minimum.` : ""}`,
    );
  }
  return (
    <EditorPopup
      title="Keyword bids"
      hint={`A bid you don't change follows the bid of its match type. Empty its box to go back to that. A bid counts for one match type of its keyword. Apply changes every bid shown, or only the ticked ones.`}
      className={s.bidsDialog}
      onReset={Object.keys(bids).length ? () => onChange({}) : undefined}
      onClose={onClose}
    >
      <div className={s.body}>
        {products.length > 1 ? (
          <select
            aria-label="Show the keywords of one product"
            value={product}
            onChange={(e) => {
              setProduct(e.target.value);
              setNote("");
            }}
          >
            <option value="">All products ({count(keywords.length)})</option>
            {products.map((name) => (
              <option key={name} value={name}>
                {nameOf(name)} ({count(keywords.filter((k) => k.product === name).length)})
              </option>
            ))}
          </select>
        ) : null}
        {keywords.length > 10 || undefined ? (
          <div className={s.findRow}>
            <input
              type="search"
              aria-label="Find a keyword"
              placeholder="Find a keyword…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        ) : null}

        <div className={s.stickyApply}>
          <div className={s.adjust} role="group" aria-label="Change the bids of the keywords shown">
            <select
              aria-label="Show the keywords of one match type"
              value={match}
              onChange={(e) => {
                setMatch(e.target.value);
                setNote("");
              }}
            >
              <option value="">All match types</option>
              {matches.map((name) => (
                <option key={name} value={name}>
                  {matchLabel(name)}
                </option>
              ))}
            </select>
            <select
              aria-label="How to change the bids"
              value={change}
              onChange={(e) => setChange(e.target.value)}
            >
              {showStart ? (
                <>
                  <option value="up percent start">CPC plus %</option>
                  <option value="up amount start">CPC plus $</option>
                  <option value="down percent start">CPC minus %</option>
                  <option value="down amount start">CPC minus $</option>
                </>
              ) : null}
              {!showStart ? (
                <>
                  <option value="up percent bid">Increase by %</option>
                  <option value="up amount bid">Increase by $</option>
                  <option value="down percent bid">Decrease by %</option>
                  <option value="down amount bid">Decrease by $</option>
                </>
              ) : null}
              <option value="set amount bid">Set to $</option>
            </select>
            {mode === "use" ? null : (
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                aria-label="Amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && ready) applyChange();
                }}
              />
            )}
            <ApplyButton
              n={usable.length}
              ticked={ticks.any}
              ready={ready}
              needs={
                mode === "set"
                  ? `Type a bid of ${minBid} or more first.`
                  : "Type a number above 0 first."
              }
              onApply={applyChange}
            />
          </div>
          {note ? <small role="status">{note}</small> : null}
        </div>
        {without.length ? (
          <small role="status">
            <strong>
              {`${without.length === 1 ? "1 keyword has" : `${count(without.length)} keywords have`} no ${matchLabel(match as BidKeyword["match"])} campaign: ${without.slice(0, 3).join(", ")}${without.length > 3 ? ` and ${count(without.length - 3)} more` : ""}.`}
            </strong>{" "}
            To add one, use Choose per keyword in the form.
          </small>
        ) : null}
        <table className={s.bidList}>
          <thead>
            <tr>
              <th scope="col">
                {ticks.box(
                  found.map((k) => k.key),
                  `Tick all ${count(found.length)} bids shown`,
                  "Keyword",
                )}
              </th>
              <th scope="col" className={s.bidMatch}>
                Match type
              </th>
              {startColumn ? (
                <th scope="col" className={s.num}>
                  CPC
                </th>
              ) : null}
              <th scope="col">Bid</th>
            </tr>
          </thead>
          <tbody>
            {found.slice(0, BIDS_SHOWN).map((k) => (
              <tr key={k.key}>
                <td>
                  {ticks.box(
                    [k.key],
                    `Tick ${k.text}, ${matchLabel(k.match)}`,
                    <>
                      {k.text}
                      {products.length > 1 && !product ? (
                        <small className={s.bidProduct}>{nameOf(k.product ?? "")}</small>
                      ) : null}
                    </>,
                  )}
                </td>
                <td className={s.bidMatch}>{matchLabel(k.match)}</td>
                {startColumn ? (
                  <td className={s.num}>{k.start != null ? k.start.toFixed(2) : "—"}</td>
                ) : null}
                <td>
                  <input
                    type="number"
                    min={minBid}
                    step="0.01"
                    inputMode="decimal"
                    aria-label={`Bid for ${k.text}, ${matchLabel(k.match)}${products.length > 1 ? `, ${nameOf(k.product ?? "")}` : ""}`}
                    placeholder={Number.isFinite(k.fallback) ? String(k.fallback) : ""}
                    value={bids[k.key] ?? ""}
                    onChange={(e) => setBid(k.key, e.target.valueAsNumber)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {found.length > BIDS_SHOWN ? (
          <small>
            Showing {BIDS_SHOWN} of {count(found.length)} keywords. Use the search box to find the
            others.
          </small>
        ) : !found.length ? (
          <small>No keyword matches.</small>
        ) : null}
      </div>
    </EditorPopup>
  );
}

/**
 * Popup that turns keywords into Sponsored Products campaigns (one per keyword, or all keywords together), one step at a time, and downloads them as an Amazon bulk file. Nothing is sent to Amazon.
 * `sku` and `productName` start those boxes filled.
 */
export function CampaignBuilder({
  targets,
  sku = "",
  productName = "",
  onClose,
}: {
  targets: CampaignTarget[];
  sku?: string;
  productName?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState<CampaignSettings>(startSettings);
  function startSettings(): CampaignSettings {
    let saved: Partial<CampaignSettings> = {};
    try {
      saved = JSON.parse(
        localStorage.getItem(CAMPAIGN_SETTINGS_KEY) || "{}",
      ) as Partial<CampaignSettings>;
    } catch {
      /* Start from the defaults. */
    }
    const merged = { ...DEFAULT_CAMPAIGN_SETTINGS, ...withProductNames(withMatchSets(saved)) };
    // Never taken from the last download: Amazon rejects a start date in the past, and remembered SKUs, a remembered product name, portfolio, end date, negatives or paused state would go into the next campaigns without being seen.
    return {
      ...merged,
      // One left at 0 was only listed.
      audiences: Object.fromEntries(
        Object.entries(merged.audiences).filter(([, percent]) => percent > 0),
      ),
      startDate: marketplaceDate(merged.marketplace),
      endDate: "",
      paused: false,
      negatives: "",
      negativeAsins: "",
      sku,
      productName,
      portfolioId: "",
    };
  }
  // What the last bulk file imported or loaded here holds: the SKUs, portfolios and audiences to pick from.
  const [assets, setAssets] = useState(readAssets);
  const [assetNote, setAssetNote] = useState("");
  const [error, setError] = useState("");
  // While the bulk file is made, which takes a while for thousands of campaigns.
  const [making, setMaking] = useState(false);
  // Bids typed for single keywords (keyed by the keyword in lower case), and whether their popup is open.
  const [typedBids, setBids] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState(false);
  // The match sets picked for single keywords, by `matchKey`, and whether their popup is open.
  const [ownSets, setOwnSets] = useState<Record<string, MatchSet[]>>({});
  const [matching, setMatching] = useState(false);
  const matchKey = (t: CampaignTarget) => ["", targetText(t.keyword).toLowerCase()].join("\n");
  // The budgets, strategies, placement bids and audience bids of single campaigns, and which of them their popup is open for.
  const [ownSettings, setOwnSettings] = useState<OwnSettings>({});
  const [editingOwn, setEditingOwn] = useState<{
    title: string;
    fields: (readonly [id: string, label: string])[];
  } | null>(null);
  const [calculating, setCalculating] = useState(false);
  // What is typed in the budget calculator, by product: still there when it is opened again.
  const [calculator, setCalculator] = useState<Record<string, BudgetInputs>>({});
  const [audienceId, setAudienceId] = useState("");
  const [pickedStage, setStage] = useState(0);
  useStageTop(dialog, pickedStage);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const set = (change: Partial<CampaignSettings>) => setSettings({ ...settings, ...change });
  // The negatives added for the new campaigns, the new campaigns unticked for the next ones, by `campaignKey`, and the negative whose campaigns are listed.
  const [newNegated, setNewNegated] = useState<NewNegative[]>([]);
  const [unticked, setUnticked] = useState<string[]>([]);
  // Which tab of the new campaigns' negatives is open.
  const [negativeKind, setNegativeKind] = useState<"keywords" | "products">("keywords");
  const [openNegative, setOpenNegative] = useState("");
  // While negatives are added: how many campaigns are done. After it: what was added, shown where it was typed.
  const [negating, setNegating] = useState<{ done: number; total: number } | null>(null);
  const [negatedNote, setNegatedNote] = useState(NO_NOTE);
  // Not taken from the last download: a negative left paused by an old choice would block nothing without being seen.
  const [pauseNegatives, setPauseNegatives] = useState(false);
  // The campaign whose setup is shown.
  const [details, setDetails] = useState<{
    product: ReviewProduct;
    campaign: PlannedCampaign;
  } | null>(null);
  // The same for the negatives added for the new campaigns, and the match type of the new campaigns listed for the next ones.
  const [addedMatch, setAddedMatch] = useState<NegativeMatch | "">("");
  const [newMatch, setNewMatch] = useState("");
  async function loadAssets(file: File) {
    try {
      const report = await importAuditReport({
        kind: "ppc",
        file,
        today: marketplaceDate("OTHER"),
      });
      const found = report.kind === "ppc" ? report.assets : undefined;
      if (!found?.skus.length && !found?.portfolios.length)
        throw new Error(
          `No Sponsored Products ads or portfolios found in ${file.name}. Download a bulk file from Amazon with Sponsored Products ticked.`,
        );
      setAssets(found);
      setAssetNote(
        `Read from ${file.name}: ${count(found.skus.length)} SKUs, ${count(found.portfolios.length)} portfolios, ${count(found.audiences.length)} audiences, ${count(found.campaigns.length)} campaign names.`,
      );
    } catch (e) {
      setAssetNote(e instanceof Error ? e.message : `Could not read ${file.name}.`);
    }
  }

  const grouped = settings.structure === "grouped";
  const typedSkus = parseSkus(settings.sku, assets.skus);
  // A typed ASIN stands for its SKU in the last bulk file read: a seller's ad takes only a SKU.
  const skuOf = (typed: string) =>
    (isAsin(typed) &&
      !assets.skus.some(([sku]) => sku === typed) &&
      assets.skus.find(([, asin]) => asin === typed.toUpperCase())?.[0]) ||
    typed;
  const skus = [...new Set(typedSkus.map(skuOf))];
  const per = grouped && (settings.perCampaign ?? 0) >= 1 ? Math.floor(settings.perCampaign!) : 0;
  // A target can carry the SKU it was advertised with.
  const ownSkus = targets.some((t) => t.sku.trim());
  // With the names of the last bulk file read, so no two campaigns get the same name.
  const names = usedNames(assets.campaigns);
  const typedSettings = { ...settings, sku: skus.join("\n") };
  // No SKU at all yet: the campaigns are planned without one, to be set up already.
  const draft = !skus.length && !ownSkus;
  // The ASIN on a SKU's own ad is always the child: Amazon does not advertise a parent.
  const asinOf = (sku: string) =>
    assets.skus.find(([known]) => known === sku)?.[1] ||
    targets.find((target) => target.sku === sku)?.asin ||
    "";
  // {asin} in a name goes with {sku}: the first typed SKU, or the keyword's own.
  const asins = new Map(assets.skus);
  const typedAsin = skus.length ? asinOf(skus[0]) : "";
  const plan: { campaigns: PlannedCampaign[]; skipped: LeftOut[] } = planCampaigns(
    targets.map((t) => ({
      ...t,
      asin: skus.length ? typedAsin : asins.get(t.sku.trim()) || t.asin,
      matchSets: ownSets[matchKey(t)],
    })),
    typedSettings,
    names,
    draft,
  );
  const shown = settings;
  const setShown = set;
  // Each keyword once per match type it is made in, as the bid popup lists it.
  const keywords = [
    ...new Map(
      targets
        .filter((t) => !targetProblem(targetText(t.keyword)))
        .flatMap((t) => {
          const text = targetText(t.keyword),
            setup = settings;
          const sets = ownSets[matchKey(t)] ?? setup.matchSets;
          return (isProductTarget(text) ? ["PT" as const] : matchesIn(sets)).map(
            (match): [string, BidKeyword] => {
              const key = bidKey(text, match),
                fallback = t.bid ?? (match === "PT" ? null : setup.matchBids[match]) ?? setup.bid;
              return [
                key,
                {
                  key,
                  text,
                  match,
                  fallback,
                  given: t.bid,
                  start: t.cpc ?? t.suggestedBid,
                },
              ];
            },
          );
        }),
    ).values(),
  ];
  // The keywords whose match sets can be picked: all but product targets, which have no match type.
  const matchKeywords = [
    ...new Map(
      targets.flatMap((t): [string, MatchKeyword][] => {
        const text = targetText(t.keyword),
          key = matchKey(t),
          product = "";
        return !isProductTarget(text) && !targetProblem(text)
          ? [[key, { key, text, product, shared: settings.matchSets }]]
          : [];
      }),
    ).values(),
  ];
  const withOwnSets = matchKeywords.filter((k) => ownSets[k.key]);
  // The match types in the form count only while a keyword uses them: not once every one has its own.
  const boxesUsed = !withOwnSets.length || withOwnSets.length < matchKeywords.length;
  /** The match types the keywords are made in, for the bids they need. */
  const matchesOf = matchesIn([
    ...(boxesUsed ? settings.matchSets : []),
    ...withOwnSets.flatMap((k) => ownSets[k.key]),
  ]);
  const shownMatchKeywords = matchKeywords;
  const ownShown = shownMatchKeywords.filter((k) => ownSets[k.key]),
    shownOwn = ownShown.length;
  // The same list, not an equal one: with every SKU shown, a SKU with match types of its own does not use these.
  const usingBoxes = shownMatchKeywords.filter(
    (k) => !ownSets[k.key] && k.shared === shown.matchSets,
  );
  const allOwn = shownOwn > 0 && shownOwn === shownMatchKeywords.length;
  /** A planned name, with words for what is still to be typed in the Products stage. */
  const withToType = (name: string) =>
    name.replace(/\{(sku|product)\}/gi, (tag) =>
      skus.length > 1 || /product/i.test(tag) ? "(product name)" : "(your SKU)",
    );
  /** A keyword that uses the boxes and the full names of its campaigns; a made-up one while there are no keywords. */
  const boxesExample = () => {
    const campaignOf = (campaigns: PlannedCampaign[], text: string, set: MatchSet) =>
      campaigns.find(
        (c) =>
          matchName(c.matches) === set &&
          c.adGroups.some((g) => g.targets.some((t) => t.toLowerCase() === text.toLowerCase())),
      );
    const keyword = usingBoxes.find((k) =>
      shown.matchSets.some((set) => campaignOf(plan.campaigns, k.text, set)),
    );
    const text = keyword?.text ?? (shownMatchKeywords.length ? "" : "your keyword");
    const campaigns = keyword
      ? plan.campaigns
      : planCampaigns(
          text ? [{ keyword: text, sku: "", asin: "" }] : [],
          { ...shown, sku: typedSettings.sku },
          new Map(),
          true,
        ).campaigns;
    return {
      text,
      names: shown.matchSets.flatMap((set) => {
        const found = campaignOf(campaigns, text, set);
        return found ? [withToType(found.name)] : [];
      }),
    };
  };
  // Without the bids of keywords taken out since: they would still count for the highest bid.
  const ownTyped = Object.fromEntries(
    keywords.flatMap((k) => (k.key in typedBids ? [[k.key, typedBids[k.key]]] : [])),
  ) as Record<string, number>;
  // With the bids the keywords came with.
  const bids: Record<string, number> = {
    ...Object.fromEntries(keywords.flatMap((k) => (k.given == null ? [] : [[k.key, k.given]]))),
    ...ownTyped,
  };
  const ownBids = Object.keys(bids).length;
  const shownKeywords = keywords;
  const shownBids = shownKeywords.filter((k) => k.key in bids).length;
  const campaignName = grouped ? settings.groupCampaignName : settings.campaignName;
  const adGroupName = grouped ? settings.groupAdGroupName : settings.adGroupName;
  // The marketplace's lowest bid and daily budget, and its date today.
  const [, , , minBid, minBudget] = marketplaceOf(settings.marketplace);
  const today = marketplaceDate(settings.marketplace);
  const negatives = planNegatives(shown);
  // The box the typed negatives are in, so a message shows only there.
  const notePlace = negativeKind;
  /** Runs `step` for each campaign, and shows how far it is: in 20 parts at most, over about half a second, so it can be seen. */
  async function eachCampaign(total: number, step: (index: number) => void) {
    const size = Math.ceil(total / 20);
    for (let index = 0; index < total; index++) {
      step(index);
      if ((index + 1) % size && index + 1 < total) continue;
      setNegating({ done: index + 1, total });
      await new Promise((resolve) => setTimeout(resolve, 500 / Math.ceil(total / size)));
    }
    setNegating(null);
  }
  const negativesText = (n: number) => `${count(n)} ${n === 1 ? "negative" : "negatives"} added`;
  const campaignsText = (n: number) => `${count(n)} ${n === 1 ? "campaign" : "campaigns"}`;
  // The negatives added that a new campaign still takes.
  const usedNegated = newNegated.filter((n) => plan.campaigns.some((c) => takesNegative(c, n)));
  /** The bid of each target in a campaign, by the key it is kept under: `bidKey`, or the group of an automatic one. */
  const bidsOf = (c: PlannedCampaign) => {
    return c.adGroups.flatMap((g) =>
      g.targets.flatMap((target) =>
        c.matches.map((match): [key: string, bid: number] => {
          // These campaigns are never automatic.
          if (match === "AUTO") return [target, settings.bid];
          const key = bidKey(target, match, c.product);
          return [
            key,
            bids[key] ?? (match === "PT" ? undefined : settings.matchBids[match]) ?? settings.bid,
          ];
        }),
      ),
    );
  };
  const totalBudget = plan.campaigns.reduce(
    (n, c) => n + withOwn(c, settings, ownSettings).dailyBudget,
    0,
  );
  const highest = (found: number[]) =>
    found.reduce((top, bid) => (Number.isFinite(bid) ? Math.max(top, bid) : top), 0);
  // The highest bid shared by the keywords of a setup, and the highest in the file, so one typed without its decimal point is caught before it spends.
  const topBidOf = (setup: CampaignSettings) =>
    highest([setup.bid, ...matchesOf.map((match) => setup.matchBids[match])]);
  const topBid = highest([topBidOf(settings), ...Object.values(bids)]);
  // Until its SKU is typed, a draft shows {sku}.
  const unfilled =
    !draft &&
    plan.campaigns[0] &&
    openTag(plan.campaigns[0].name, plan.campaigns[0].adGroups[0].name);
  // What stops the download, by the stage of the stepped form that fixes it.
  const nameProblem =
    !/\S/.test(campaignName) || !/\S/.test(adGroupName)
      ? "Type a campaign name and an ad group name."
      : unfilled
        ? `${unfilled} has no value here. Take it out of the name.`
        : "";
  const renamed = plan.campaigns.filter((c) => c.renamed).length;
  /** What is wrong with the setup, or with the first single campaign that has something of its own. */
  const firstProblem = (
    ofSetup: (setup: CampaignSettings) => string,
    ofCampaign?: (setup: CampaignSettings, c: PlannedCampaign) => string,
  ) =>
    ofSetup(settings) ||
    // Without bids or settings of their own, the campaigns hold nothing but the setup just checked.
    (ofCampaign && (ownBids || Object.keys(ownSettings).length)
      ? plan.campaigns.reduce((before, c) => {
          const found = before ? "" : ofCampaign(withOwn(c, settings, ownSettings), c);
          return before || (found && `${c.name}: ${found}`);
        }, "")
      : "");
  const targetingProblem = firstProblem((setup) =>
    !setup.matchSets.length && boxesUsed ? "Pick at least one match type." : "",
  );
  const bidsProblem = firstProblem((setup) =>
    matchesOf.some((match) => match in setup.matchBids && !(setup.matchBids[match] >= minBid))
      ? `Every match type bid must be at least ${minBid}.`
      : !(setup.bid >= minBid)
        ? `The default bid must be at least ${minBid}.`
        : keywords.some((k) => bids[k.key] < minBid)
          ? `Every keyword bid must be at least ${minBid}.`
          : "",
  );
  const badBudget = ({ dailyBudget }: CampaignSettings) =>
    dailyBudget >= minBudget ? "" : `Daily budget must be at least ${minBudget}.`;
  const budgetProblem = firstProblem(badBudget, badBudget);
  const budgetOver = ({ dailyBudget }: CampaignSettings, topBid: number) =>
    topBid > dailyBudget
      ? `A bid of ${topBid} is more than the daily budget of ${dailyBudget}. Check for a missing decimal point.`
      : "";
  const overBudgetProblem = firstProblem(
    (setup) => budgetOver(setup, topBidOf(setup)),
    (setup, c) => budgetOver(setup, highest(bidsOf(c).map(([, bid]) => bid))),
  );
  const badPlacements = (setup: CampaignSettings) =>
      percentProblem("A placement", setup.placements),
    badAudiences = (setup: CampaignSettings) => percentProblem("An audience", setup.audiences);
  const placementProblem = firstProblem(badPlacements, badPlacements);
  const audienceProblem = firstProblem(badAudiences, badAudiences);
  const negativesProblem = (
    [
      [settings.negatives, "keywords"],
      [settings.negativeAsins, "products"],
    ] as const
  )
    .filter(([text]) => text.trim())
    .map(
      ([, kind]) =>
        `In the Negate ${kind} tab, press Negate to add the ${kind} you typed, or clear the box.`,
    )
    .concat("")[0];
  const dateProblem = datesProblem(settings, today);
  // Each negative is a row in every campaign that takes it, so a long list for many campaigns multiplies. A file over Amazon's size is also more than a browser can make.
  const rowsAbout = usedNegated.reduce(
    (n, { matches, campaigns }) =>
      n + Math.max(1, matches.length) * (campaigns?.size ?? plan.campaigns.length),
    plan.campaigns.reduce(
      (n, c) => n + 2 + c.skus.length + c.adGroups.reduce((m, g) => m + g.targets.length, 0),
      0,
    ),
  );
  const sizeProblem =
    rowsAbout > MAX_ROWS
      ? `This file would have about ${count(rowsAbout)} rows, and one upload takes ${count(MAX_ROWS)}. ${usedNegated.length ? "Take out negatives, or" : "Use fewer keywords, or"} make it as two files.`
      : "";
  const portfolioProblem =
    settings.portfolioId.trim() && !/^\d+$/.test(settings.portfolioId.trim())
      ? "Portfolio ID must be numbers only."
      : "";
  // Asked for whenever the SKUs are typed here. SKUs that come with the keywords are of several products, so no one name fits them.
  const needsProduct = skus.length > 0 || !ownSkus;
  // Keywords that are still to come can bring their own SKU, from a file.
  const skuProblem =
    draft && targets.length
      ? `Type the SKU to advertise, in the Products step.`
      : needsProduct && !settings.productName.trim()
        ? `Type a product name, in the Products step.`
        : "";
  const problem =
    nameProblem ||
    dateProblem ||
    portfolioProblem ||
    budgetProblem ||
    placementProblem ||
    audienceProblem ||
    skuProblem ||
    targetingProblem ||
    bidsProblem ||
    overBudgetProblem ||
    negativesProblem ||
    sizeProblem ||
    (plan.campaigns.length ? "" : `No campaign can be made from these keywords and names.`);

  const onForm: ReviewProduct = {
    id: "form",
    name: settings.productName.trim(),
    campaigns: plan.campaigns,
    settingsOf: (c) => withOwn(c, settings, ownSettings),
    rowsOf: (campaigns) => {
      // A form left open past midnight: Amazon rejects a start date in the past.
      const now = marketplaceDate(settings.marketplace),
        startDate = settings.startDate < now ? now : settings.startDate;
      const rows = campaignBulkRows(
        campaigns,
        { ...settings, startDate },
        bids,
        newNegated,
        ownSettings,
      );
      return pauseNegatives ? pauseAdGroupNegatives(rows) : rows;
    },
  };
  async function download() {
    setError("");
    setMaking(true);
    try {
      await downloadBulk(SP_BULK_SHEET, SP_BULK_HEADER, onForm.rowsOf(plan.campaigns));
      try {
        localStorage.setItem(CAMPAIGN_SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        /* Kept for this session only. */
      }
    } catch {
      setError("The bulk file could not be made. Try again.");
    } finally {
      setMaking(false);
    }
  }

  // The campaigns of the product shown.
  const newCampaigns = plan.campaigns;
  const canCalculate = new Set(newCampaigns.map((c) => c.skus.join("\n"))).size === 1;
  /** The button that opens the popup with these fields per campaign, and how many campaigns have one of their own. */
  const perCampaign = (
    button: string,
    what: string,
    fields: (readonly [id: string, label: string])[],
  ) => {
    const n = newCampaigns.filter((c) => {
      const mine = ownSettings[campaignKey(c)];
      return mine && fields.some(([id]) => id in mine);
    }).length;
    return (
      <div className={s.ownBids}>
        <button
          type="button"
          disabled={!newCampaigns.length}
          onClick={() =>
            setEditingOwn({
              title: `${what[0].toUpperCase()}${what.slice(1)} per campaign`,
              fields,
            })
          }
        >
          {button}
        </button>
        <small>
          {!newCampaigns.length
            ? `Your campaigns are listed here once you have added keywords.`
            : n
              ? `${count(n)} of ${count(newCampaigns.length)} campaigns have their own ${what}. The rest use the ${what} above.`
              : `Every campaign uses the ${what} above.`}
        </small>
      </div>
    );
  };
  const amount = (
    label: string,
    value: number,
    change: (n: number) => void,
    min: string,
    step: string,
  ) => (
    <label key={label}>
      {label}
      <input
        type="number"
        min={min}
        step={step}
        inputMode="decimal"
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  );
  const structureFields = () => (
    <div className={s.card}>
      <fieldset>
        <legend>Structure</legend>
        <div className={s.checks}>
          {STRUCTURES.map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name="campaign-structure"
                checked={settings.structure === value}
                onChange={() => set({ structure: value })}
              />
              {label}
            </label>
          ))}
          {grouped ? (
            <label className={s.perCampaign}>
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                aria-label="Keywords per campaign"
                placeholder="All"
                value={settings.perCampaign ?? ""}
                onChange={(e) =>
                  set({
                    perCampaign: Number.isFinite(e.target.valueAsNumber)
                      ? e.target.valueAsNumber
                      : null,
                  })
                }
              />
              keywords each
            </label>
          ) : null}
        </div>
        {grouped ? <small>Leave empty for all keywords in one campaign.</small> : null}
      </fieldset>
    </div>
  );
  const unknownSkus = assets.skus.length
    ? skus.filter((sku) => !assets.skus.some(([known]) => known === sku))
    : [];
  const bulkLoader = (
    <BulkFileLoader
      loaded={hasAssets(assets)}
      reads="SKUs, portfolios and audiences"
      note={
        assetNote ||
        (hasAssets(assets)
          ? `${count(assets.skus.length)} SKUs and ${count(assets.portfolios.length)} portfolios ready to pick.`
          : "")
      }
      onLoad={(file) => void loadAssets(file)}
      onRemove={() => {
        forgetAssets();
        setAssets(NO_SB_ASSETS);
        setAssetNote("Bulk file removed. What you already picked stays.");
      }}
    />
  );
  const productFields = () => (
    <>
      <div className={s.card}>
        <p>Load an Amazon bulk file to pick your SKUs from a list instead of typing them.</p>
        {bulkLoader}
      </div>
      <div className={s.card}>
        {needsProduct ? (
          <label>
            Product name (required)
            <input
              required
              placeholder="Like: Copper Foil Tape"
              value={settings.productName}
              onChange={(e) => set({ productName: e.target.value })}
            />
            <small>
              {skus.length > 1 && /\{sku\}/i.test(campaignName)
                ? `You added ${count(skus.length)} SKUs, so your campaigns are named after the product, not after ${skus[0]}.`
                : /\{product\}/i.test(campaignName)
                  ? "Goes in your campaign names, where the {product} tag is."
                  : "To show it in your campaign names, add the {product} tag under Campaign name."}
            </small>
          </label>
        ) : null}
        <label>
          SKUs or ASINs to advertise
          <textarea
            rows={2}
            value={settings.sku}
            onChange={(e) => set({ sku: e.target.value })}
            placeholder={"SKU-1\nSKU-2"}
          />
          <small>
            One per line or comma separated. Every campaign advertises all of them.
            {ownSkus ? " Leave empty to advertise each keyword's own SKU." : ""}
          </small>
          <SplitSkus text={settings.sku} known={assets.skus} />
          {typedSkus
            .filter((typed) => skuOf(typed) !== typed)
            .map((typed) => (
              <small key={typed} role="status">
                {typed.toUpperCase()} is advertised as {skuOf(typed)}, its SKU in your bulk file.
              </small>
            ))}
          {skus.some((sku) => isAsin(sku) && !assets.skus.some(([known]) => known === sku)) ? (
            <small role="status">
              Amazon takes only a SKU here. To type an ASIN, first load a bulk file in which it is
              advertised.
            </small>
          ) : null}
        </label>
        {assets.skus.length ? (
          <SkuPicker
            picked="Add a SKU from your bulk file…"
            options={assets.skus
              .filter(([sku]) => !skus.includes(sku))
              .map(([value, detail]) => ({ value, detail }))}
            onPick={(sku) => set({ sku: [settings.sku.trim(), sku].filter(Boolean).join("\n") })}
          />
        ) : null}
        {unknownSkus.length ? (
          <small role="status">
            Not in the loaded bulk file: {unknownSkus.join(", ")}. Check the spelling, unless the
            SKU was never advertised.
          </small>
        ) : null}
      </div>
    </>
  );
  // The tags the plan fills in for this kind of campaign. SKUs that came with the keywords have no product name to type.
  const productTag = ["{product}"];
  const nameTags = [
    ...(grouped ? [] : ["{keyword}"]),
    "{match}",
    "{sku}",
    ...productTag,
    "{asin}",
    ...(grouped ? ["{n}"] : []),
  ];
  const firstCampaign = plan.campaigns[0];
  const namePreview = (name?: string) =>
    name ? (
      <div className={s.preview}>
        <p>
          <strong>Preview:</strong> {withToType(name)}
        </p>
      </div>
    ) : null;
  const noAsin =
    firstCampaign?.skus[0] &&
    /\{asin\}/i.test(`${campaignName} ${adGroupName}`) &&
    !asinOf(firstCampaign.skus[0]);
  const nameFields = () => (
    <>
      <div className={s.card}>
        <strong>Names</strong>
        <NameField
          label="Campaign name"
          value={campaignName}
          tags={["SP", ...nameTags]}
          onChange={(name) =>
            set({
              ownNames: true,
              ...(grouped ? { groupCampaignName: name } : { campaignName: name }),
            })
          }
        />
        {namePreview(firstCampaign?.name)}
        {!firstCampaign && plan.skipped.length ? (
          <small role="status">
            <strong>
              No preview: a name is empty or too long. Amazon allows 128 characters in a campaign
              name.
            </strong>
          </small>
        ) : null}
        <small>
          Click a tag to add it, or a green one to remove it. Drag the green ones to change the
          order. Each campaign fills the tags with its own values.
          {per
            ? " {n} is the campaign's number (1, 2, 3) when your keywords fill more than one. Without {n}, it goes at the end."
            : ""}
        </small>
        {/* What was typed is in the box; this says why the campaigns can be named otherwise. */}
        <small role="status">
          {renamed
            ? `${count(renamed)} ${renamed === 1 ? "campaign has a name that is" : "campaigns have a name that is"} already used, so a number was added at the end, like (2).`
            : "A name that is already used gets a number at the end, like (2)."}
          {assets.campaigns.length
            ? ""
            : " Load a bulk file to check the names you already have on Amazon too."}
        </small>
        <NameField
          label="Ad group name"
          value={adGroupName}
          tags={nameTags}
          onChange={(name) => set(grouped ? { groupAdGroupName: name } : { adGroupName: name })}
        />
        {namePreview(firstCampaign?.adGroups[0].name)}
        {noAsin ? (
          <small role="status">
            <strong>
              {`{asin} is empty: no ASIN found for ${firstCampaign.skus[0]}. Load a bulk file that has this SKU, or take the tag out.`}
            </strong>
          </small>
        ) : null}
      </div>
      <div className={s.card}>
        <strong>Settings</strong>
        <label>
          Portfolio ID
          <PickField
            value={settings.portfolioId}
            options={assets.portfolios}
            onChange={(value) => set({ portfolioId: value })}
            empty="No portfolio"
            inputMode="numeric"
            placeholder="No portfolio"
          />
        </label>
        <small>
          <strong>Portfolio missing? Upload a bulk file first so it shows up here.</strong>
        </small>
        {bulkLoader}
        <div className={s.row}>
          <label>
            Start date
            <input
              type="date"
              min={today}
              value={settings.startDate}
              onChange={(e) => set({ startDate: e.target.value })}
            />
          </label>
          <label>
            End date (optional)
            <input
              type="date"
              min={settings.startDate}
              value={settings.endDate}
              onChange={(e) => set({ endDate: e.target.value })}
            />
          </label>
        </div>
        <label>
          Country
          <select
            value={settings.marketplace}
            onChange={(e) => {
              const now = marketplaceDate(e.target.value);
              // A start date that is already past in the new marketplace moves to its today.
              set({
                marketplace: e.target.value,
                startDate: settings.startDate < now ? now : settings.startDate,
              });
            }}
          >
            {MARKETPLACES.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <small>
            Sets the lowest bid and budget, and the day that counts as today for the start date.
            {settings.marketplace === "OTHER"
              ? " Other uses your computer's date; Amazon checks the lowest amounts when you upload."
              : ""}
          </small>
        </label>
      </div>
    </>
  );
  const bidFields = () => (
    <div className={s.card}>
      <strong>Bids</strong>
      <div className={`${s.across} ${s.bidBoxes}`}>
        {amount("Default bid", shown.bid, (n) => setShown({ bid: n }), String(minBid), "0.01")}
        {matchesOf.map((match) =>
          amount(
            `${match[0].toUpperCase() + match.slice(1)} bid`,
            shown.matchBids[match] ?? NaN,
            (n) => {
              const rest = { ...shown.matchBids };
              delete rest[match];
              setShown({ matchBids: Number.isFinite(n) ? { ...rest, [match]: n } : rest });
            },
            String(minBid),
            "0.01",
          ),
        )}
      </div>
      <>
        <small>A match type bid left empty uses the default bid.</small>
        <div className={s.ownBids}>
          <button type="button" disabled={!keywords.length} onClick={() => setEditing(true)}>
            Set a bid per keyword
          </button>
          <small>
            {shownBids
              ? shownBids === shownKeywords.length
                ? "Every keyword has a bid of its own."
                : `${count(shownBids)} of ${count(shownKeywords.length)} keyword bids are set. The rest use the bids above.`
              : `Every keyword uses the bids above.`}
          </small>
        </div>
      </>
    </div>
  );
  const targetingFields = () => {
    const example = boxesExample();
    return (
      <>
        <>
          {structureFields()}

          <div className={s.card}>
            <fieldset disabled={allOwn}>
              <legend>Match types</legend>
              <MatchSetBoxes
                sets={shown.matchSets}
                onChange={(matchSets) => setShown({ matchSets })}
              />
              <small>Each match type you tick gets its own campaign.</small>
            </fieldset>
            {!allOwn && example.names.length ? (
              <div className={s.preview} role="status">
                <p>
                  <strong>Result:</strong>{" "}
                  {shownOwn
                    ? `${count(usingBoxes.length)} of ${count(shownMatchKeywords.length)} keywords ${usingBoxes.length === 1 ? (grouped ? "goes in" : "gets") : grouped ? "go in" : "each get"}`
                    : `each keyword ${grouped ? "goes in" : "gets"}`}{" "}
                  {campaignsText(shown.matchSets.length)}
                  {grouped ? `. “${example.text}” goes in:` : ""}
                </p>
                <ul>
                  {example.names.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {shownOwn ? (
              <div className={s.preview} role="status">
                <p>
                  <strong>
                    {allOwn
                      ? "These boxes are not used."
                      : `${count(shownOwn)} ${shownOwn === 1 ? "keyword does" : "keywords do"} not use these boxes.`}
                  </strong>{" "}
                  {allOwn
                    ? "Every keyword has its"
                    : shownOwn === 1
                      ? "It has its"
                      : "They have their"}{" "}
                  own choice, set in Choose per keyword:
                </p>
                <ul>
                  {ownShown.slice(0, 5).map((k) => (
                    <li key={k.key}>
                      {k.text}: {campaignsWith(ownSets[k.key])}
                    </li>
                  ))}
                  {shownOwn > 5 ? <li>and {count(shownOwn - 5)} more</li> : null}
                </ul>
                <button
                  type="button"
                  onClick={(e) => {
                    const next = { ...ownSets };
                    for (const { key } of shownMatchKeywords) delete next[key];
                    setOwnSets(next);
                    // This button goes with its box, so the keyboard moves on to the match types.
                    e.currentTarget
                      .closest(`.${s.card}`)
                      ?.querySelector<HTMLElement>("[role=group]")
                      ?.focus();
                  }}
                >
                  Use these boxes for all
                </button>
              </div>
            ) : null}
            <div className={s.ownBids}>
              <button
                type="button"
                disabled={!shownMatchKeywords.length}
                onClick={() => setMatching(true)}
              >
                Choose per keyword
              </button>
              <small>
                {shownOwn
                  ? "Change what each keyword gets."
                  : "Want some keywords to be different?"}
              </small>
            </div>
          </div>
        </>
        {bidFields()}
      </>
    );
  };
  const strategyFields = () => (
    <div className={s.card}>
      <label>
        Bidding strategy
        <select value={shown.strategy} onChange={(e) => setShown({ strategy: e.target.value })}>
          {BIDDING_STRATEGIES.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      {perCampaign("Set a bidding strategy per campaign", "bidding strategy", [
        [STRATEGY, "Bidding strategy"],
      ])}
    </div>
  );
  const budgetFields = () => (
    <div className={s.card}>
      <strong>Budget</strong>
      <div className={s.across}>
        {amount(
          "Daily budget",
          shown.dailyBudget,
          (n) => setShown({ dailyBudget: n }),
          String(minBudget),
          "1",
        )}
      </div>
      <small>What each campaign can spend in a day.</small>
      {perCampaign("Set a budget per campaign", "daily budget", [[BUDGET, "Daily budget"]])}
      <div className={s.ownBids}>
        <button type="button" disabled={!canCalculate} onClick={() => setCalculating(true)}>
          Budget calculator
        </button>
        <small>
          {canCalculate || !newCampaigns.length
            ? "Not sure how much? It works out each budget from your price and costs, or from your ad results."
            : `It works for one product at a time, since each has its own price and costs.`}
        </small>
      </div>
    </div>
  );
  const placementFields = () => (
    <div className={s.card}>
      <fieldset>
        <legend>Placement bids</legend>
        <div className={s.across}>
          {PLACEMENT_BIDS.map(([id, label]) =>
            amount(
              `${label} %`,
              shown.placements[id] ?? NaN,
              (n) => {
                const rest = { ...shown.placements };
                delete rest[id];
                setShown({ placements: Number.isFinite(n) ? { ...rest, [id]: n } : rest });
              },
              "0",
              "1",
            ),
          )}
        </div>
        <small>
          Percent added to the bid when the ad can show in that placement, 0 to 900. Left empty, the
          placement gets no increase.
        </small>
        {perCampaign("Set placement bids per campaign", "placement bids", [...PLACEMENT_BIDS])}
      </fieldset>
    </div>
  );
  // Amazon's own audiences, then those of the last bulk file read and those added by ID.
  const audiences = new Map<string, string>(AUDIENCES);
  for (const [id, name] of [
    ...assets.audiences,
    ...Object.keys(settings.audiences).map((id) => [id, ""]),
  ])
    if (!audiences.has(id)) audiences.set(id, name || `Audience ${id}`);
  /** 0 keeps an added audience listed. */
  const setAudience = (id: string, percent: number) =>
    setShown({
      audiences: { ...shown.audiences, [id]: Number.isFinite(percent) ? percent : 0 },
    });
  const audienceFields = () => (
    <>
      <div className={s.card}>
        <fieldset>
          <legend>Audience bids</legend>
          <div className={s.across}>
            {[...audiences].map(([id, name]) =>
              amount(`${name} %`, shown.audiences[id] || NaN, (n) => setAudience(id, n), "0", "1"),
            )}
          </div>
          <small>
            Percent added to the bid when the shopper is in that audience, 0 to {MAX_PERCENT}. It
            counts together with a placement bid. Left empty, the audience gets no increase; your
            ads still show to everyone.
          </small>
          {settings.marketplace !== "US" &&
          Object.values(shown.audiences).filter((percent) => percent > 0).length > 1 ? (
            <small>Outside the US, Amazon may take only one audience per campaign.</small>
          ) : null}
          {perCampaign("Set audience bids per campaign", "audience bids", [...audiences])}
        </fieldset>
      </div>
      <div className={s.card}>
        <strong>Another audience</strong>
        <div className={s.adjust}>
          <input
            type="text"
            inputMode="numeric"
            aria-label="Audience ID"
            placeholder="Audience ID"
            style={{ width: 190 }}
            value={audienceId}
            onChange={(e) => setAudienceId(e.target.value)}
          />
          <button
            type="button"
            // Amazon's audience IDs have 18 or 19 digits.
            disabled={!/^\d{18,19}$/.test(audienceId.trim()) || audiences.has(audienceId.trim())}
            onClick={() => {
              setAudience(audienceId.trim(), 0);
              setAudienceId("");
            }}
          >
            Add audience
          </button>
        </div>
        <small>
          To list an audience by name, add it to one campaign in the Ads console, then load an
          Amazon bulk file with that campaign. Its ID, 18 or 19 digits, is in the Audience ID column
          of that file.
        </small>
      </div>
    </>
  );
  // The negatives typed for the new campaigns.
  const byProduct = negativeKind === "products";
  // Amazon blocks products only in product targeting and automatic campaigns, and keywords only in keyword and automatic ones.
  const ableNew = newCampaigns.filter((c) =>
    byProduct
      ? c.matches.some((match) => match === "PT" || match === "AUTO")
      : !c.matches.includes("PT"),
  );
  const newMatches = MATCH_SET_NAMES.filter((name) =>
    ableNew.some((c) => matchName(c.matches) === name),
  );
  const onlyMatch = newMatches.find((name) => name === newMatch);
  const listedCampaigns = onlyMatch
    ? ableNew.filter((c) => matchName(c.matches) === onlyMatch)
    : ableNew;
  // As in the popups, a ticked campaign that is not listed keeps its tick and is left alone.
  const tickedNew = listedCampaigns.filter((c) => !unticked.includes(campaignKey(c)));
  /** Ticks or unticks new campaigns for the next negatives. */
  const tickNew = (campaigns: PlannedCampaign[], on: boolean) => {
    const keys = campaigns.map(campaignKey);
    setUnticked([...unticked.filter((key) => !keys.includes(key)), ...(on ? [] : keys)]);
  };
  /** Adds what is typed to the ticked new campaigns. What none of them can take stays in the box. */
  async function addNewNegatives() {
    if (negating) return;
    const keys = tickedNew.map(campaignKey),
      product = "",
      campaigns = tickedNew.length === ableNew.length ? null : new Set(keys);
    const typed = (byProduct ? negatives.asins : negatives.keywords).map((text): NewNegative => {
      const level = byProduct ? "adGroup" : shown.negativeLevel,
        matches = byProduct
          ? []
          : shown.negativeMatches.filter(
              (match) => match === "negativeExact" || fitsNegativePhrase(text),
            );
      // The same negative for the same campaigns is listed once.
      const id = JSON.stringify([
        "",
        text.toLowerCase(),
        level,
        matches,
        campaigns && [...campaigns],
      ]);
      return { id, product, text, matches, level, campaigns };
    });
    const taken = new Map<string, NewNegative>();
    let reached = 0;
    await eachCampaign(tickedNew.length, (index) => {
      const found = typed.filter((n) => takesNegative(tickedNew[index], n));
      for (const n of found) taken.set(n.id, n);
      if (found.length) reached++;
    });
    const left = [
      ...typed.filter((n) => !taken.has(n.id)).map((n) => n.text),
      ...(byProduct ? [] : negatives.skipped),
      ...negatives.misplaced[negativeKind],
    ];
    setNewNegated([...newNegated.filter((n) => !taken.has(n.id)), ...taken.values()]);
    setShown({ [byProduct ? "negativeAsins" : "negatives"]: left.join("\n") });
    setNegatedNote({
      place: notePlace,
      added: taken.size
        ? `${negativesText(taken.size)} to ${campaignsText(reached)}. ${taken.size === 1 ? "It goes" : "They go"} in the bulk file you download.${
            reached < tickedNew.length
              ? ` ${campaignsText(tickedNew.length - reached)} ticked ${tickedNew.length - reached === 1 ? "takes" : "take"} none: a campaign never blocks its own ${byProduct ? "product" : "keyword"}.`
              : ""
          }`
        : "",
      left: left.length
        ? `${count(left.length)} left in the box: ${byProduct ? "not an ASIN" : "too long for Amazon, an ASIN"}, or no ticked campaign can take ${left.length === 1 ? "it" : "them"}.`
        : "",
    });
  }
  /** The button that adds typed negatives, with how far it is, then what was added. `missing` says what it still needs. */
  const negateBar = (typed: boolean, missing: string, add: () => Promise<void>) => (
    <div className={s.negateBar}>
      <button type="button" disabled={!typed || Boolean(missing)} onClick={() => void add()}>
        <Ban size={14} aria-hidden="true" />
        {negating ? "Negating…" : "Negate"}
      </button>
      {negating ? (
        <>
          <progress value={negating.done} max={negating.total} aria-label="Campaigns done" />
          <small>
            {count(negating.done)} of {campaignsText(negating.total)}
          </small>
        </>
      ) : typed && missing ? (
        <small>{missing}</small>
      ) : null}
      <div role="status">
        {!negating && negatedNote.place === notePlace ? (
          <>
            {negatedNote.added ? (
              <p>
                <CircleCheck size={15} aria-hidden="true" />
                {negatedNote.added}
              </p>
            ) : null}
            {negatedNote.left ? (
              <p className={s.negatedLeft}>
                <TriangleAlert size={15} aria-hidden="true" />
                {negatedNote.left}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
  const addedNew = newNegated.filter((n) => n.product === "");
  const listedNew = addedNew.filter((n) => isAsin(n.text) === byProduct);
  const shownNew =
    addedMatch && !byProduct ? listedNew.filter((n) => n.matches.includes(addedMatch)) : listedNew;
  const levelChoice = (
    name: string,
    note: string,
    level: NegativeLevel | "",
    onChange: (level: NegativeLevel) => void,
  ) => (
    <fieldset>
      <legend>Negation level</legend>
      <div className={s.checks}>
        {(["campaign", "adGroup"] as const).map((id) => (
          <label key={id}>
            <input type="radio" name={name} checked={level === id} onChange={() => onChange(id)} />
            {id === "campaign" ? "Campaign level" : "Ad group level"}
          </label>
        ))}
      </div>
      <small>{note}</small>
    </fieldset>
  );
  /** The two match tick boxes for typed negatives. */
  const matchTicks = (ticked: NegativeMatch[], onChange: (ticked: NegativeMatch[]) => void) => (
    <fieldset>
      <legend>Negative keyword match</legend>
      <div className={s.checks}>
        {NEGATIVE_MATCHES.map(([id, label]) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={ticked.includes(id)}
              onChange={(e) =>
                onChange(
                  NEGATIVE_MATCHES.map(([match]) => match).filter((match) =>
                    match === id ? e.target.checked : ticked.includes(match),
                  ),
                )
              }
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
  const negativeCount = usedNegated.length;
  const pausableCount = usedNegated.filter((n) => n.level === "adGroup").length;
  const pausedCount = pauseNegatives ? pausableCount : 0;
  const negativeFields = () => (
    <>
      <div className={s.card}>
        <>
          <div role="group" aria-label="What to negate" className={s.kinds}>
            {(["keywords", "products"] as const).map((kind) => {
              const added = addedNew.filter((n) => isAsin(n.text) === (kind === "products")).length;
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={negativeKind === kind}
                  onClick={() => setNegativeKind(kind)}
                >
                  Negate {kind}
                  {added ? ` (${count(added)})` : ""}
                </button>
              );
            })}
          </div>
          {byProduct ? null : (
            <>
              {matchTicks(shown.negativeMatches, (negativeMatches) =>
                setShown({ negativeMatches }),
              )}
              {levelChoice(
                "negative-level",
                "Campaign level puts them once in each campaign, ad group level in each of its ad groups.",
                shown.negativeLevel,
                (negativeLevel) => setShown({ negativeLevel }),
              )}
            </>
          )}
          {newCampaigns.length && !ableNew.length ? (
            <p className={s.warn} role="status">
              {byProduct
                ? "Your new campaigns target keywords. Amazon can block a product only in automatic or product targeting campaigns, so no product can be added here."
                : "Your new campaigns target products. Amazon can block a keyword only in keyword or automatic campaigns, so no keyword can be added here."}
            </p>
          ) : null}
          {ableNew.length ? (
            <details className={s.negatedIn} open>
              <summary>
                Apply to {count(tickedNew.length)} of {count(ableNew.length)} new{" "}
                {ableNew.length === 1 ? "campaign" : "campaigns"}
                {listedCampaigns.length < ableNew.length ? ` (${onlyMatch} only)` : ""}
                <span className={s.collapse}>
                  <span>Show list</span>
                  <span>Hide list</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </span>
              </summary>
              {ableNew.length > 1 ? (
                <div>
                  <label>
                    <input
                      type="checkbox"
                      checked={tickedNew.length === listedCampaigns.length}
                      onChange={(e) => tickNew(listedCampaigns, e.target.checked)}
                    />
                    Select all
                  </label>
                  {newMatches.length > 1 ? (
                    <select
                      aria-label="Show the new campaigns of one match type"
                      value={onlyMatch ?? ""}
                      onChange={(e) => setNewMatch(e.target.value)}
                    >
                      <option value="">All match types ({count(ableNew.length)})</option>
                      {newMatches.map((name) => (
                        <option key={name} value={name}>
                          {name} (
                          {count(ableNew.filter((c) => matchName(c.matches) === name).length)})
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
              ) : null}
              <ul>
                {listedCampaigns.slice(0, PREVIEW_SHOWN).map((c) => (
                  <li key={c.name}>
                    <label>
                      <input
                        type="checkbox"
                        checked={tickedNew.includes(c)}
                        onChange={(e) => tickNew([c], e.target.checked)}
                      />
                      {c.name}
                    </label>
                  </li>
                ))}
                {listedCampaigns.length > PREVIEW_SHOWN ? (
                  <li>
                    and {count(listedCampaigns.length - PREVIEW_SHOWN)} more, which only Select all
                    changes
                  </li>
                ) : null}
              </ul>
            </details>
          ) : null}
          {/* A box that holds something is always shown, or it could not be cleared. */}
          {byProduct ? (
            ableNew.length || shown.negativeAsins.trim() ? (
              <label>
                Products to negate (optional)
                <textarea
                  rows={3}
                  placeholder="B0XXXXXXXX"
                  value={shown.negativeAsins}
                  readOnly={Boolean(negating)}
                  onChange={(e) => {
                    setShown({ negativeAsins: e.target.value });
                    setNegatedNote(NO_NOTE);
                  }}
                />
                <small>
                  One ASIN per line or comma separated, always at ad group level. Your ads stop
                  showing on the pages of these products. {count(negatives.asins.length)} typed.
                  {negatives.misplaced.products.length
                    ? ` ${count(negatives.misplaced.products.length)} not an ASIN: it starts with B0 and has 10 letters and numbers.`
                    : ""}
                </small>
              </label>
            ) : null
          ) : ableNew.length || shown.negatives.trim() ? (
            <label>
              Keywords to negate (optional)
              <textarea
                rows={3}
                placeholder="cheap"
                value={shown.negatives}
                readOnly={Boolean(negating)}
                onChange={(e) => {
                  setShown({ negatives: e.target.value });
                  setNegatedNote(NO_NOTE);
                }}
              />
              <small>
                One per line.{" "}
                {
                  "Paste your exact keywords here to keep them out of phrase and broad: an exact campaign never blocks its own keyword. "
                }
                {count(negatives.keywords.length)} typed.
                {negatives.skipped.length
                  ? ` ${count(negatives.skipped.length)} cannot be added: over 80 characters or ${shown.negativeMatches.includes("negativeExact") ? 10 : 4} words.`
                  : ""}
                {negatives.exactOnly
                  ? ` ${count(negatives.exactOnly)} ${negatives.exactOnly === 1 ? "goes" : "go"} as exact only: a negative phrase takes 4 words at most.`
                  : ""}
                {negatives.misplaced.keywords.length
                  ? ` ${count(negatives.misplaced.keywords.length)} ${negatives.misplaced.keywords.length === 1 ? "is an ASIN: add it" : "are ASINs: add them"} in the Negate products tab.`
                  : ""}
              </small>
            </label>
          ) : null}
          {ableNew.length
            ? negateBar(
                Boolean((byProduct ? shown.negativeAsins : shown.negatives).trim()),
                byProduct
                  ? !negatives.asins.length
                    ? "Type an ASIN, such as B0XXXXXXXX."
                    : tickedNew.length
                      ? ""
                      : "Tick at least one campaign."
                  : !negatives.keywords.length
                    ? "Type a keyword that Amazon takes."
                    : !shown.negativeMatches.length
                      ? "Tick Negative exact or Negative phrase."
                      : tickedNew.length
                        ? ""
                        : "Tick at least one campaign.",
                addNewNegatives,
              )
            : null}
          {listedNew.length ? (
            <div className={`${s.negated} ${s.newNegated}`}>
              <div className={s.negatedHead}>
                <strong>
                  {byProduct ? "Products" : "Keywords"} negated in the new campaigns (
                  {count(listedNew.length)})
                </strong>
                {byProduct ? null : (
                  <select
                    aria-label="Show the negated keywords of one match"
                    value={addedMatch}
                    onChange={(e) => setAddedMatch(e.target.value as NegativeMatch | "")}
                  >
                    <option value="">All matches ({count(listedNew.length)})</option>
                    {NEGATIVE_MATCHES.map(([match, label]) => (
                      <option key={match} value={match}>
                        {label} ({count(listedNew.filter((n) => n.matches.includes(match)).length)})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {shownNew.length ? null : <p>No keyword listed has this match.</p>}
              <div className={s.negatedScroll} hidden={!shownNew.length}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{byProduct ? "ASIN" : "Keyword"}</th>
                      <th scope="col">Negated in</th>
                      <th scope="col">Match</th>
                      <th scope="col">Level</th>
                      <th scope="col">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownNew.map((n) => {
                      const taking = newCampaigns.filter((c) => takesNegative(c, n));
                      return (
                        <Fragment key={n.id}>
                          <tr>
                            <th scope="row" title={n.text}>
                              {n.text}
                            </th>
                            <td>
                              {taking.length ? (
                                <button
                                  type="button"
                                  className={s.skuLink}
                                  aria-expanded={openNegative === n.id}
                                  title="Show the campaigns"
                                  onClick={() => setOpenNegative(openNegative === n.id ? "" : n.id)}
                                >
                                  {count(taking.length)} of {campaignsText(newCampaigns.length)}
                                </button>
                              ) : (
                                "No campaign now"
                              )}
                            </td>
                            <td>
                              {n.matches.length
                                ? NEGATIVE_MATCHES.filter(([match]) => n.matches.includes(match))
                                    .map(([, , short]) => short)
                                    .join(", ")
                                : "ASIN"}
                            </td>
                            <td>{n.level === "campaign" ? "Campaign" : "Ad group"}</td>
                            <td>
                              <button
                                type="button"
                                className={s.negatedRemove}
                                aria-label={`Do not negate ${n.text}`}
                                title="Remove"
                                onClick={() => {
                                  setNewNegated(newNegated.filter((other) => other !== n));
                                  setNegatedNote(NO_NOTE);
                                }}
                              >
                                <X size={14} aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                          {openNegative === n.id && taking.length ? (
                            <tr>
                              <td colSpan={5}>
                                <ul>
                                  {taking.slice(0, PREVIEW_SHOWN).map((c) => (
                                    <li key={c.name}>{c.name}</li>
                                  ))}
                                  {taking.length > PREVIEW_SHOWN ? (
                                    <li>and {count(taking.length - PREVIEW_SHOWN)} more</li>
                                  ) : null}
                                </ul>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </>
      </div>
      {negativeCount ? (
        <div className={s.card}>
          <div className={s.checks}>
            <label>
              <input
                type="checkbox"
                checked={pausedCount > 0}
                disabled={!pausableCount}
                onChange={(e) => setPauseNegatives(e.target.checked)}
              />
              Create the ad group negatives paused, to switch on in the Ads console
            </label>
          </div>
          <small>
            A paused negative blocks nothing until you enable it.{" "}
            {pausableCount < negativeCount
              ? `Amazon cannot create a campaign level negative paused: ${count(negativeCount - pausableCount)} here will block right after the upload. Pick Ad group level to pause ${negativeCount - pausableCount === 1 ? "it" : "them"}.`
              : ""}
          </small>
        </div>
      ) : null}
    </>
  );
  const finishFields = () => (
    <>
      <div className={s.card}>
        <div className={s.checks}>
          <label>
            <input
              type="checkbox"
              checked={settings.paused}
              onChange={(e) => set({ paused: e.target.checked })}
            />
            Create the campaigns paused, to switch on in the Ads console
          </label>
        </div>
      </div>

      {negativeCount ? (
        <div className={`${s.preview} ${s.card}`} role="status">
          <p>
            <strong>Negatives:</strong>{" "}
            {[
              pausedCount ? `${count(pausedCount)} created paused` : "",
              negativeCount > pausedCount
                ? `${count(negativeCount - pausedCount)} switched on right after the upload`
                : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      ) : null}
      <div className={`${s.preview} ${s.card}`}>
        <p role="status">
          <strong>{campaignsText(plan.campaigns.length)}</strong> from{" "}
          {`${count(targets.length)} ${targets.length === 1 ? "keyword" : "keywords"}`}
          {skus.length > 1 ? ` · ${count(skus.length)} SKUs in each` : ""}
          {plan.campaigns.length > 1 && totalBudget >= 1
            ? ` · ${count(totalBudget)} daily budget in total`
            : ""}
          {topBid ? ` · highest bid ${topBid}` : ""}
          {usedNegated.length
            ? ` · ${count(usedNegated.length)} ${usedNegated.length === 1 ? "negative" : "negatives"} added`
            : ""}
          {settings.paused ? " · created paused" : ""}
        </p>
        <LeftOutList what="keyword" leftOut={plan.skipped} />
        {plan.campaigns.length ? (
          <CampaignReview
            products={[onForm]}
            asins={assets.skus}
            onOpen={(product, campaign) => setDetails({ product, campaign })}
          />
        ) : null}
      </div>
    </>
  );
  // `body` is a function, so only the stage on screen is drawn: the long lists of campaigns in the others would slow down typing.
  // The products can each have their own setup: the picker goes on every stage that is part of it, under what they share.
  type Stage = { name: string; problem: string; body: () => ReactNode };
  const stages: Stage[] = [
    // First, as it decides which campaigns there are: what the later stages set per campaign is for those.
    {
      name: "Targeting",
      problem: targetingProblem || bidsProblem,
      body: targetingFields,
    },
    // Before every stage that lists the campaigns, so their names show the SKU.
    { name: "Products", problem: skuProblem, body: productFields },
    {
      name: "Campaign",
      problem:
        nameProblem ||
        dateProblem ||
        portfolioProblem ||
        budgetProblem ||
        // Said here and not with the bids: there the budget could not be raised.
        overBudgetProblem,
      body: () => (
        <>
          {nameFields()}

          {budgetFields()}
        </>
      ),
    },
    {
      name: "Bidding strategy",
      problem: "",
      body: () => <>{strategyFields()}</>,
    },
    {
      name: "Placement bids",
      problem: placementProblem,
      body: () => <>{placementFields()}</>,
    },
    {
      name: "Audience bids",
      problem: audienceProblem,
      body: () => <>{audienceFields()}</>,
    },
    { name: "Negatives", problem: negativesProblem, body: negativeFields },
    { name: "Finish", problem: "", body: finishFields },
  ];

  // Fewer stages are left once the last keyword is removed.
  const stage = Math.min(pickedStage, stages.length - 1);
  const last = stage === stages.length - 1;
  // The first thing in the way up to this stage; on the last one, whatever still stops the download.
  const blocking =
    stages.slice(0, stage + 1).find((st) => st.problem)?.problem || (last ? problem || "" : "");
  // A click outside does not close the popup: what is filled in would be lost.
  return (
    <>
      <dialog
        ref={dialog}
        className={s.dialog}
        aria-label="Create campaigns"
        // Escape would throw away what is filled in; the buttons close it.
        onCancel={(e) => {
          if (e.target === e.currentTarget) e.preventDefault();
        }}
        onClose={onClose}
      >
        <header className={s.head}>
          <div>
            <strong>Create campaigns</strong>
            <small>
              Sponsored Products ·{" "}
              {plan.campaigns.length ? `${campaignsText(plan.campaigns.length)} · ` : ""}
              {!grouped
                ? "one keyword per campaign"
                : per
                  ? `${count(per)} keywords per campaign`
                  : "all keywords of a product together"}
            </small>
          </div>
          <button
            type="button"
            className={s.close}
            aria-label="Close"
            title="Close"
            onClick={() => dialog.current?.close()}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className={`${s.body} ${s.cards}`}>
          {stages.length > 1 ? (
            <ol className={s.stages} aria-label="Steps">
              {stages.map((st, i) => (
                <li key={st.name}>
                  <button
                    type="button"
                    aria-current={i === stage ? "step" : undefined}
                    disabled={stages.slice(0, i).some((earlier) => earlier.problem)}
                    onClick={() => setStage(i)}
                  >
                    {i + 1}. {st.name}
                  </button>
                </li>
              ))}
            </ol>
          ) : null}
          <div className={s.fields} aria-busy={Boolean(negating)}>
            {stages[stage].body()}
          </div>
          {blocking || error ? (
            <p className={s.alert} role="alert">
              {blocking || error}
            </p>
          ) : null}
        </div>
        <footer className={s.foot}>
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          {stage ? (
            <button type="button" onClick={() => setStage(stage - 1)}>
              Back
            </button>
          ) : null}
          {last ? (
            <button
              type="button"
              className={s.primary}
              disabled={!!blocking || making}
              onClick={() => void download()}
            >
              <Download size={14} aria-hidden="true" />
              {making ? "Making the file…" : "Download bulk file"}
            </button>
          ) : (
            <button
              type="button"
              className={s.primary}
              disabled={!!blocking}
              onClick={() => setStage(stage + 1)}
            >
              Next
            </button>
          )}
        </footer>
      </dialog>
      {editing ? (
        <BidEditor
          keywords={keywords}
          nameOf={(key) => key}
          startProduct=""
          bids={ownTyped}
          minBid={minBid}
          onChange={setBids}
          onClose={() => setEditing(false)}
        />
      ) : null}
      {matching ? (
        <MatchEditor
          keywords={shownMatchKeywords}
          nameOf={(key) => key}
          own={ownSets}
          onChange={setOwnSets}
          onClose={() => setMatching(false)}
        />
      ) : null}
      {editingOwn ? (
        <CampaignEditor
          // Another popup is a new one: the last can still be here, closed, when its close event is late.
          key={editingOwn.title}
          {...editingOwn}
          campaigns={newCampaigns}
          settingsOf={() => settings}
          own={ownSettings}
          minBudget={minBudget}
          onCalculate={
            canCalculate && editingOwn.fields[0][0] === BUDGET
              ? () => setCalculating(true)
              : undefined
          }
          onChange={setOwnSettings}
          onClose={() => setEditingOwn(null)}
        />
      ) : null}
      {calculating ? (
        <BudgetCalculator
          campaigns={newCampaigns}
          typed={calculator}
          onTyped={setCalculator}
          bidsOf={bidsOf}
          settingsOf={(c) => withOwn(c, settings, ownSettings)}
          selling={targets.some((t) => t.cpc != null)}
          minBid={minBid}
          minBudget={minBudget}
          onApply={(budgets, lowered) => {
            const next = { ...ownSettings };
            for (const [key, budget] of budgets) next[key] = { ...next[key], [BUDGET]: budget };
            setOwnSettings(next);
            setBids({ ...ownTyped, ...lowered });
          }}
          onClose={() => setCalculating(false)}
        />
      ) : null}
      {details ? (
        <CampaignDetails
          key={details.campaign.name}
          {...details}
          asins={assets.skus}
          portfolios={assets.portfolios}
          audiences={assets.audiences}
          onClose={() => setDetails(null)}
        />
      ) : null}
    </>
  );
}
