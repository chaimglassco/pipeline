"use client";

import { useMemo } from "react";
import { SP_BULK_HEADER } from "./negate-bulk";
import { AUDIENCES, AUTO_GROUPS, PLACEMENT_BIDS, type PlannedCampaign } from "./campaign-bulk";
import type { ReviewProduct } from "./campaign-review";
import { EditorPopup } from "./editor-popup";
import s from "./campaign-builder.module.css";

const count = (n: number) => n.toLocaleString();
/** Most rows listed per ad group, and of the negatives. */
const SHOWN = 500;
const COLUMNS = new Map(SP_BULK_HEADER.map((column, at) => [column, at]));
const nameIn = (
  list: readonly (readonly [id: string, name: string, ...rest: unknown[]])[],
  id: string,
) => list.find(([known]) => known === id)?.[1] ?? id;
/** "20261224" as a date people read. */
const day = (text: string) =>
  new Date(+text.slice(0, 4), +text.slice(4, 6) - 1, +text.slice(6)).toLocaleDateString(undefined, {
    dateStyle: "medium",
  });
const MATCHES: Record<string, string> = {
  exact: "Exact",
  phrase: "Phrase",
  broad: "Broad",
  negativeExact: "Negative exact",
  negativePhrase: "Negative phrase",
};

/** Popup with the whole setup of one new campaign, read from the rows it gets in the bulk file, so it shows what is really uploaded. */
export function CampaignDetails({
  product,
  campaign,
  asins,
  portfolios,
  audiences,
  onClose,
}: {
  product: ReviewProduct;
  campaign: PlannedCampaign;
  asins: [sku: string, asin: string][];
  portfolios: [id: string, name: string][];
  audiences: [id: string, name: string][];
  onClose: () => void;
}) {
  const rows = useMemo(
    () =>
      product
        .rowsOf([campaign])
        .map((row) => (column: string) => row[COLUMNS.get(column) ?? -1] ?? ""),
    [product, campaign],
  );
  const of = (...entities: string[]) => rows.filter((get) => entities.includes(get("Entity")));
  const [main] = of("Campaign");
  const raised = of("Bidding Adjustment");
  const auto = main("Targeting Type") === "AUTO";
  const kind = campaign.matches.includes("PT") ? "Product" : "Keyword";
  const portfolio = main("Portfolio ID");
  const asinOf = new Map(asins);
  const negatives = of(
    "Negative Keyword",
    "Negative Product Targeting",
    "Campaign Negative Keyword",
  );
  const list = (items: string[]) =>
    items.length ? items.map((item) => <span key={item}>{item}</span>) : "None";
  const facts: [name: string, value: React.ReactNode][] = [
    ["Product", product.name],
    ["Daily budget", main("Daily Budget")],
    ["Bidding strategy", main("Bidding Strategy")],
    [
      "Placement bids",
      list(
        raised
          .filter((get) => get("Placement"))
          .map((get) => `${nameIn(PLACEMENT_BIDS, get("Placement"))} +${get("Percentage")}%`),
      ),
    ],
    [
      "Audience bids",
      list(
        raised
          .filter((get) => get("Audience ID"))
          .map(
            (get) =>
              `${nameIn([...AUDIENCES, ...audiences], get("Audience ID"))} +${get("Shopper Cohort Percentage")}%`,
          ),
      ),
    ],
    [
      campaign.skus.length === 1 ? "SKU" : "SKUs",
      list(campaign.skus.map((sku) => [sku, asinOf.get(sku)].filter(Boolean).join(" · "))),
    ],
    ["Targeting", auto ? "Automatic" : "Manual"],
    ["Starts", day(main("Start Date"))],
    ["Ends", main("End Date") ? day(main("End Date")) : "No end date"],
    ["Portfolio", portfolio ? nameIn(portfolios, portfolio) : "None"],
    ["Status", main("State") === "paused" ? "Created paused" : "Switched on"],
  ];
  const more = (n: number) =>
    n > SHOWN ? (
      <small>
        Showing {count(SHOWN)} of {count(n)}. The bulk file has them all.
      </small>
    ) : null;
  return (
    <EditorPopup
      title={campaign.name}
      hint="How this campaign is set up in the bulk file"
      className={s.campaignsDialog}
      onReset={null}
      onClose={onClose}
    >
      <div className={`${s.body} ${s.setup}`}>
        <dl>
          {facts
            .filter(([, value]) => value)
            .map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
        {of("Ad Group").map((group) => {
          const targets = of("Keyword", "Product Targeting").filter(
            (get) => get("Ad Group ID") === group("Ad Group ID"),
          );
          return (
            <section key={group("Ad Group ID")}>
              <h3>
                {auto ? "Targeting groups" : `${kind} targets (${count(targets.length)})`}{" "}
                <small>
                  Ad group: {group("Ad Group Name")} · default bid {group("Ad Group Default Bid")}
                </small>
              </h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{auto ? "Group" : kind}</th>
                    <th scope="col">{auto ? "Status" : "Match type"}</th>
                    <th scope="col">Bid</th>
                  </tr>
                </thead>
                <tbody>
                  {targets.slice(0, SHOWN).map((get) => {
                    const expression = get("Product Targeting Expression");
                    return (
                      <tr key={`${get("Keyword Text") || expression}\n${get("Match Type")}`}>
                        <td>
                          {auto
                            ? nameIn(AUTO_GROUPS, expression)
                            : get("Keyword Text") || expression}
                        </td>
                        <td>
                          {auto
                            ? get("State") === "enabled"
                              ? "On"
                              : "Off"
                            : (MATCHES[get("Match Type")] ?? "Product")}
                        </td>
                        <td>{get("Bid")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {more(targets.length)}
            </section>
          );
        })}
        <section>
          <h3>{negatives.length ? `Negatives (${count(negatives.length)})` : "No negatives"}</h3>
          {negatives.length ? (
            <table>
              <thead>
                <tr>
                  <th scope="col">Negative</th>
                  <th scope="col">Type</th>
                  <th scope="col">Blocked in</th>
                </tr>
              </thead>
              <tbody>
                {negatives.slice(0, SHOWN).map((get, i) => (
                  <tr key={i}>
                    <td>{get("Keyword Text") || get("Product Targeting Expression")}</td>
                    <td>{MATCHES[get("Match Type")] ?? "Product"}</td>
                    <td>
                      {get("Ad Group ID") ? "Ad group" : "Campaign"}
                      {get("State") === "paused" ? ", created paused" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {more(negatives.length)}
        </section>
      </div>
    </EditorPopup>
  );
}
