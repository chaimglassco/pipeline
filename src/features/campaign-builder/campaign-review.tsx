"use client";

import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import {
  BIDDING_STRATEGIES,
  MATCH_SET_NAMES,
  matchName,
  PLACEMENT_BIDS,
  type CampaignSettings,
  type PlannedCampaign,
} from "./campaign-bulk";
import { SkuPicker } from "./product-picker";
import s from "./campaign-builder.module.css";

const count = (n: number) => n.toLocaleString();
/** Most campaigns listed at once; the filters reach the rest. */
const SHOWN = 500;
const ALL_SKUS = "All SKUs";
/** One product of the bulk file: its new campaigns, the settings each really gets, and the rows it gets in the file. */
export type ReviewProduct = {
  id: string;
  name: string;
  campaigns: PlannedCampaign[];
  settingsOf: (c: PlannedCampaign) => CampaignSettings;
  rowsOf: (campaigns: PlannedCampaign[]) => string[][];
};
const NO_FILTERS = { match: "", strategy: "", placement: "", sku: "", keyword: "" };

/** The new campaigns to check before the download: totals of the whole file or of one product in it, and a list with each campaign's settings; `onOpen` gets the one clicked. The filters change only what is shown, never the file. */
export function CampaignReview({
  products,
  asins,
  onOpen,
}: {
  products: ReviewProduct[];
  /** The SKUs of the loaded bulk file with their ASINs. */
  asins: [sku: string, asin: string][];
  onOpen: (product: ReviewProduct, campaign: PlannedCampaign) => void;
}) {
  const [pickedId, setPickedId] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const filter = (change: Partial<typeof NO_FILTERS>) => setFilters({ ...filters, ...change });
  const picked = products.find(({ id }) => id === pickedId);
  const all = useMemo(
    () =>
      products.flatMap((product) =>
        product.campaigns.map((campaign) => {
          const { dailyBudget, strategy, placements } = product.settingsOf(campaign);
          return {
            product,
            campaign,
            dailyBudget,
            strategy,
            match: matchName(campaign.matches),
            placements: PLACEMENT_BIDS.filter(([id]) => placements[id] > 0).map(([id, name]) => ({
              id: id as string,
              text: `${name} +${placements[id]}%`,
            })),
            targets: campaign.adGroups.flatMap((group) => group.targets),
          };
        }),
      ),
    [products],
  );
  type Row = (typeof all)[number];
  const rows = useMemo(
    () => (picked ? all.filter(({ product }) => product === picked) : all),
    [all, picked],
  );
  const auto = rows.every((row) => row.match === "AUTO");
  const skus = useMemo(() => {
    const known = new Map(asins),
      used = new Map<string, number>();
    for (const { campaign } of rows)
      for (const sku of campaign.skus) used.set(sku, (used.get(sku) ?? 0) + 1);
    return [
      { value: ALL_SKUS, detail: "" },
      ...[...used].map(([value, n]) => ({
        value,
        detail: known.get(value) ?? "",
        result: `${count(n)} ${n === 1 ? "campaign" : "campaigns"}`,
      })),
    ];
  }, [rows, asins]);
  const has = (row: Row, placement: string) =>
    placement === "none"
      ? !row.placements.length
      : row.placements.some(({ id }) => id === placement);
  const wanted = filters.keyword.trim().toLowerCase();
  const found = rows.filter(
    (row) =>
      (!filters.match || row.match === filters.match) &&
      (!filters.strategy || row.strategy === filters.strategy) &&
      (!filters.placement || has(row, filters.placement)) &&
      (!filters.sku || row.campaign.skus.includes(filters.sku)) &&
      (!wanted || row.targets.some((target) => target.toLowerCase().includes(wanted))),
  );
  // Automatic campaigns are only told apart from others.
  const matches = [...MATCH_SET_NAMES, "PT", ...(auto ? [] : ["AUTO"])].filter((name) =>
    rows.some((r) => r.match === name),
  );
  const totals: [name: string, total: number][] = [
    ["Campaigns", rows.length],
    ...matches.map((name): [string, number] => [
      name === "PT"
        ? "Product targets"
        : name === "AUTO"
          ? "Automatic campaigns"
          : `${name} keywords`,
      rows.reduce(
        (n, row) => n + (row.match !== name ? 0 : name === "AUTO" ? 1 : row.targets.length),
        0,
      ),
    ]),
    ["With placement bids", rows.filter((row) => row.placements.length).length],
  ];
  const select = (
    label: string,
    key: "match" | "strategy" | "placement",
    all: string,
    options: [value: string, name: string, n: number][],
  ) => (
    <label>
      {label}
      <select value={filters[key]} onChange={(e) => filter({ [key]: e.target.value })}>
        <option value="">
          {all} ({count(rows.length)})
        </option>
        {options.map(([value, name, n]) => (
          <option key={value} value={value} disabled={!n}>
            {name} ({count(n)})
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      {products.length > 1 ? (
        <label className={s.reviewProduct}>
          Product
          <select
            value={picked?.id ?? ""}
            onChange={(e) => {
              setPickedId(e.target.value);
              setFilters(NO_FILTERS);
            }}
          >
            <option value="">
              All {count(products.length)} products ({count(all.length)} campaigns)
            </option>
            {products.map(({ id, name, campaigns }) => (
              <option key={id} value={id}>
                {name} ({count(campaigns.length)} campaigns)
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <dl className={s.totals}>
        {totals.map(([name, total]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{count(total)}</dd>
          </div>
        ))}
      </dl>
      <div className={s.reviewFilters} role="group" aria-label="Filter the campaigns listed">
        {auto
          ? null
          : select(
              "Match type",
              "match",
              "All match types",
              matches.map((name) => [
                name,
                name === "PT" ? "Product" : name === "AUTO" ? "Automatic" : name,
                rows.filter((row) => row.match === name).length,
              ]),
            )}
        {select(
          "Bidding strategy",
          "strategy",
          "All strategies",
          BIDDING_STRATEGIES.map((name) => [
            name,
            name,
            rows.filter((row) => row.strategy === name).length,
          ]),
        )}
        {select(
          "Placement bid",
          "placement",
          "With or without",
          [...PLACEMENT_BIDS, ["none", "No placement bid"] as const].map(([id, name]) => [
            id,
            name,
            rows.filter((row) => has(row, id)).length,
          ]),
        )}
        {auto ? null : (
          <label>
            Keyword
            <input
              type="search"
              placeholder="Find a keyword…"
              value={filters.keyword}
              onChange={(e) => filter({ keyword: e.target.value })}
            />
          </label>
        )}
        <SkuPicker
          title="SKU"
          picked={filters.sku || ALL_SKUS}
          options={skus}
          onPick={(sku) => filter({ sku: sku === ALL_SKUS ? "" : sku })}
        />
      </div>
      {Object.values(filters).some(Boolean) ? (
        <p className={s.reviewFound}>
          <span role="status">
            Showing {count(found.length)} of {count(rows.length)} campaigns. The bulk file still has
            all {count(all.length)}.
          </span>
          <button type="button" onClick={() => setFilters(NO_FILTERS)}>
            Clear filters
          </button>
        </p>
      ) : null}
      {found.length ? (
        <ul className={s.reviewList}>
          {found.slice(0, SHOWN).map((row) => (
            <li key={row.campaign.name}>
              <button type="button" onClick={() => onOpen(row.product, row.campaign)}>
                <span>
                  {row.campaign.name}
                  <small>
                    {[
                      row.campaign.grouped && row.match !== "AUTO"
                        ? `${count(row.targets.length)} ${row.match === "PT" ? "ASINs" : "keywords"}${row.campaign.adGroups.length > 1 ? ` in ${row.campaign.adGroups.length} ad groups` : ""}`
                        : "",
                      `Budget ${row.dailyBudget}`,
                      row.strategy,
                      ...row.placements.map(({ text }) => text),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                <span className={s.viewSetup}>
                  View setup
                  <ChevronRight size={14} aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
          {found.length > SHOWN ? <li>and {count(found.length - SHOWN)} more</li> : null}
        </ul>
      ) : null}
    </>
  );
}
