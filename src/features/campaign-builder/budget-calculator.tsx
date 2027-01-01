"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { RESULT_UNSAVED, useSavedResult } from "./saved";
import { localDate } from "./bulk-download";
import { campaignKey, type CampaignSettings, type PlannedCampaign } from "./campaign-bulk";
import {
  breakEvenAcos,
  productResults,
  profitOf,
  readReport,
  resultFinder,
  suggestBudget,
  TEST_DAYS,
  testClicks,
  type BudgetInputs,
  type Report,
} from "./budget-math";
import { BudgetRules } from "./budget-rules";
import s from "./campaign-builder.module.css";
import { EditorPopup, useTicks } from "./editor-popup";
import { importAuditReport } from "@/features/dashboard/data/audit-import-client";
import { ProductPicker } from "./product-picker";
import { BulkFileLoader } from "./step-form";

const count = (n: number) => n.toLocaleString();
const money = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const percent = (n: number) => `${Number(n.toFixed(1))}%`;
/** Most campaigns listed at once; the search box reaches the rest. */
const SHOWN = 200;
const VERDICTS = {
  test: "Too few clicks to judge",
  grow: "On target",
  lower: "Over target",
  stop: "No orders: leave it out",
};

/**
 * Popup that works out a daily budget and a highest bid for each campaign of one product: from its price and costs when it is new, from its results in a bulk file when it already sells.
 * What is typed is kept per product, by its SKUs. The bulk file is kept for all of them.
 */
export function BudgetCalculator({
  campaigns,
  typed: allTyped,
  onTyped,
  bidsOf,
  settingsOf,
  selling,
  minBid,
  minBudget,
  onApply,
  onClose,
}: {
  /** They all advertise the same SKUs. */
  campaigns: PlannedCampaign[];
  /** What was typed for each product, by its SKUs. */
  typed: Record<string, BudgetInputs>;
  onTyped: (typed: Record<string, BudgetInputs>) => void;
  bidsOf: (c: PlannedCampaign) => [key: string, bid: number][];
  /** The settings a campaign is made with, its own ones included. */
  settingsOf: (c: PlannedCampaign) => CampaignSettings;
  /** Whether its keywords come from a report, so the product has results. */
  selling: boolean;
  minBid: number;
  minBudget: number;
  /** `budgets` by `campaignKey`; `lowered` has only the bids that were over the highest one. */
  onApply: (budgets: [key: string, budget: number][], lowered: Record<string, number>) => void;
  onClose: () => void;
}) {
  const skus = campaigns[0]?.skus ?? [];
  const product = skus.join("\n");
  const [report, setReport, unsaved] = useSavedResult<Report>("budget-report", (kept) =>
    Array.isArray(kept?.groups),
  );
  // The SKU or ASIN whose results are used, when it is not the product that is advertised.
  const [allPicked, setAllPicked] = useState<Record<string, string>>({});
  const [hasResults, setHasResults] = useState(selling);
  const typed: BudgetInputs = { ...allTyped[product], days: report?.days };
  const picked = allPicked[product];
  const results = useMemo(
    () =>
      hasResults && report
        ? productResults(report, picked ? [picked] : product.split("\n"))
        : undefined,
    [hasResults, report, picked, product],
  );
  const type = (change: BudgetInputs) => {
    if (!("days" in change))
      onTyped({ ...allTyped, [product]: { ...allTyped[product], ...change } });
    else if (report) setReport({ ...report, days: change.days });
    // What was applied is not what the list shows now.
    setNote("");
  };
  const [fileNote, setFileNote] = useState("");
  const [explaining, setExplaining] = useState(false);
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");
  const ticks = useTicks();

  async function load(file: File) {
    setFileNote(`Reading ${file.name}…`);
    try {
      const loaded = await importAuditReport({ kind: "ppc", file, today: localDate() });
      const read = readReport(loaded.kind === "ppc" ? loaded.ads : [], file.name);
      if (!read.products.length)
        throw new Error(
          `${file.name} has no Sponsored Products ads. Download a bulk file with Sponsored Products ticked.`,
        );
      setReport(read);
      setNote("");
      setFileNote("");
    } catch (e) {
      setFileNote(e instanceof Error ? e.message : `Could not read ${file.name}.`);
    }
  }

  const profit = profitOf(typed),
    breakEven = breakEvenAcos(typed);
  const testDays = typed.testDays ?? TEST_DAYS,
    extra = Math.max(0, typed.extra ?? 0);
  const total = results?.total;
  const targetAcos = typed.targetAcos ?? (breakEven > 0 ? breakEven : NaN);
  const conversion =
    hasResults && total ? total.orders / total.clicks : (typed.conversion ?? NaN) / 100;
  const perOrder = hasResults && total ? ((total.sales / total.orders) * targetAcos) / 100 : profit;
  // A price that leaves nothing for ads is a mistake to fix; the others are only not filled in yet.
  const loss =
    profit <= 0 && (!hasResults || typed.targetAcos == null)
      ? `Each sale leaves ${money(profit)} before ads, so any ad spend loses money. Check the price, cost and fees.`
      : "";
  const missing =
    loss ||
    (hasResults
      ? !report
        ? "Load your bulk file to read this product's ad results."
        : !total
          ? `The file has no ads for ${picked || skus.join(", ")}. Pick the ASIN or SKU to calculate with.`
          : !total.orders
            ? "This product has no ad orders in the file yet. Pick another one, or use New product instead."
            : !(typed.days! >= 1)
              ? "Type how many days the report covers."
              : !(targetAcos > 0)
                ? "Type a target ACOS, or the price, cost and fees to stop at break-even."
                : ""
      : !Number.isFinite(profit)
        ? "Type the selling price, product cost and Amazon fees."
        : !(conversion > 0 && conversion <= 1)
          ? "Type the conversion rate you expect, up to 100."
          : "") ||
    (testDays >= 1 ? "" : "Days to test must be 1 or more.");

  const find = useMemo(() => (results ? resultFinder(results.terms) : undefined), [results]);
  const looked = useMemo(
    () =>
      campaigns.map((c) => ({
        c,
        result: find?.(
          c.adGroups.flatMap((g) => g.targets),
          c.matches,
        ),
      })),
    [campaigns, find],
  );
  const rows = looked.map(({ c, result }) => {
    const bids = bidsOf(c);
    if (missing) return { c, key: campaignKey(c), bids, result, raise: 1 };
    const { placements, audiences } = settingsOf(c);
    const most = (percents: Record<string, number>) =>
      1 + Math.max(0, ...Object.values(percents).filter(Number.isFinite)) / 100;
    const raise = most(placements) * most(audiences);
    const amounts = suggestBudget(
      { bids: bids.map(([, bid]) => bid), raise },
      {
        perOrder,
        conversion,
        testDays,
        minBid,
        minBudget,
        extra: extra / 100,
        days: typed.days,
        targetAcos: targetAcos / 100,
      },
      result,
    );
    return { c, key: campaignKey(c), bids, result, raise, amounts };
  });
  const shown = rows.filter(({ c }) => c.name.toLowerCase().includes(search.trim().toLowerCase()));
  const usable = (list: typeof rows) =>
    list.flatMap((row) =>
      row.amounts && row.amounts.verdict !== "stop" ? [{ ...row, amounts: row.amounts }] : [],
    );
  const tickedRows = ticks.any ? shown.filter(({ key }) => ticks.picks(key)) : [];
  const usableTicked = usable(tickedRows);
  const run = usable(rows);
  const perDay = run.reduce((sum, { amounts }) => sum + amounts.budget, 0);
  // How many of them, from the top of the list, the most to spend per day pays for.
  let affordable = -1;
  for (let i = 0, spent = 0; i < run.length && affordable < 0; i++) {
    spent += run[i].amounts.budget;
    if (spent > (typed.perDay ?? Infinity) + 1e-9) affordable = i;
  }

  // The button that was pressed before it could work, to say what it still needs.
  const [pressed, setPressed] = useState<"ticked" | "all" | null>(null);
  const needs =
    pressed &&
    (missing ||
      ((pressed === "all" ? run : usableTicked).length
        ? ""
        : "These campaigns are ones to leave out, so there is no budget to set."));
  const inputs = useRef<HTMLDivElement>(null);
  function apply(which: "ticked" | "all") {
    const chosen = which === "all" ? run : usableTicked;
    setPressed(missing || !chosen.length ? which : null);
    if (missing) {
      inputs.current?.scrollIntoView({ block: "nearest" });
      // A price that loses money is typed already: there is no empty box to go to.
      if (!loss)
        [...(inputs.current?.querySelectorAll<HTMLInputElement>('input[type="number"]') ?? [])]
          .find((input) => !input.value)
          ?.focus();
    }
    if (missing || !chosen.length) return setNote("");
    const lowered: Record<string, number> = {};
    for (const { bids, amounts } of chosen)
      for (const [key, bid] of bids)
        // Automatic campaigns share the bids of their groups: the lowest of what they need.
        if (bid > amounts.topBid) lowered[key] = Math.min(lowered[key] ?? Infinity, amounts.topBid);
    onApply(
      chosen.map(({ key, amounts }) => [key, amounts.budget]),
      lowered,
    );
    const bids = Object.keys(lowered).length;
    setNote(
      `${count(chosen.length)} ${chosen.length === 1 ? "budget" : "budgets"} set${bids ? `, ${count(bids)} ${bids === 1 ? "bid" : "bids"} lowered` : ""}. If you change placement or audience bids later, use the calculator again.`,
    );
  }

  /** A short number box with its unit in it: $ in front of the number, % after it. */
  const box = (
    field: keyof BudgetInputs,
    label: string,
    unit: "$" | "%" | "" = "",
    placeholder?: string,
  ) => (
    <label key={field}>
      {label}
      <span className={s.unitBox}>
        {unit ? <span className={unit === "%" ? s.unitAfter : undefined}>{unit}</span> : null}
        <input
          type="number"
          min="0"
          step={unit ? "0.01" : "1"}
          inputMode="decimal"
          placeholder={placeholder}
          value={typed[field] ?? ""}
          onChange={(e) =>
            type({
              [field]: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : undefined,
            })
          }
        />
      </span>
    </label>
  );
  const group = (title: string, hint: ReactNode, boxes: ReactNode) => (
    <div className={s.inputGroup} role="group" aria-label={title}>
      <strong>{title}</strong>
      <div className={s.shortBoxes}>{boxes}</div>
      <small>{hint}</small>
    </div>
  );
  return (
    <>
      <EditorPopup
        title="Budget calculator"
        hint="Works out a daily budget and the highest bid for each campaign. Nothing changes until you press Apply."
        className={s.campaignsDialog}
        onReset={null}
        onClose={onClose}
      >
        <div className={s.body}>
          <div className={s.adjust}>
            <div className={s.kinds} role="group" aria-label="Kind of product">
              {[false, true].map((sells) => (
                <button
                  key={String(sells)}
                  type="button"
                  aria-pressed={hasResults === sells}
                  onClick={() => {
                    setHasResults(sells);
                    setNote("");
                  }}
                >
                  {sells ? "Already selling, with ad results" : "New product, no ad results yet"}
                </button>
              ))}
            </div>
            <button type="button" className={s.calculate} onClick={() => setExplaining(true)}>
              <CircleHelp size={14} aria-hidden="true" />
              How is this calculated?
            </button>
          </div>
          <div ref={inputs} className={s.inputGroups}>
            {hasResults
              ? group(
                  "Ad results",
                  <span role="status">
                    {fileNote ||
                      (unsaved
                        ? RESULT_UNSAVED
                        : report
                          ? `${count(report.products.length)} SKUs with ads in ${report.name}.${picked ? ` Your new campaigns advertise ${skus.join(", ")}.` : ""}`
                          : "Use a report of about 30 days.")}
                  </span>,
                  <>
                    <BulkFileLoader
                      loaded={!!report}
                      reads="ad results"
                      note=""
                      onLoad={(file) => void load(file)}
                      onRemove={() => {
                        setReport(null);
                        setNote("");
                        setFileNote("");
                      }}
                    />
                    {report ? (
                      <>
                        <ProductPicker
                          products={report.products}
                          picked={picked || (total ? skus.join(", ") : "")}
                          onPick={(name) => {
                            // Its own product is what it starts with.
                            setAllPicked({ ...allPicked, [product]: name === product ? "" : name });
                            setNote("");
                          }}
                        />
                        {box("days", "Days in report")}
                      </>
                    ) : null}
                  </>,
                )
              : null}
            {hasResults
              ? group(
                  "Your goal",
                  "Type a target ACOS, or leave it empty and type the other three to stop at break-even.",
                  <>
                    {box(
                      "targetAcos",
                      "Target ACOS",
                      "%",
                      breakEven > 0 ? percent(breakEven).slice(0, -1) : "",
                    )}
                    <span className={s.or}>or</span>
                    {box("price", "Selling price", "$")}
                    {box("cost", "Product cost", "$")}
                    {box("fees", "Amazon fees", "$")}
                  </>,
                )
              : group(
                  "Your product, per unit",
                  "Product cost includes shipping to Amazon. Amazon fees are the referral fee plus the FBA fee. For the conversion rate, use that of a similar product you sell, or lower.",
                  <>
                    {box("price", "Selling price", "$")}
                    {box("cost", "Product cost", "$")}
                    {box("fees", "Amazon fees", "$")}
                    {box("conversion", "Conversion rate", "%")}
                  </>,
                )}
            {group(
              "Your test",
              "Days to test each keyword, and the most to spend per day on all campaigns.",
              <>
                {box("testDays", "Days to test", "", String(TEST_DAYS))}
                {box("perDay", "Most per day", "$", "Optional")}
              </>,
            )}
          </div>
          {missing ? (
            <p className={loss ? s.alert : s.missing} role="status">
              {missing}
              {loss ? "" : " Then the budgets show in the list."}
            </p>
          ) : (
            <div className={s.preview} role="status">
              <p>
                {hasResults && total
                  ? `In ${count(typed.days!)} days: ${count(total.clicks)} clicks, ${count(total.orders)} orders (${percent(conversion * 100)} conversion rate), ${money(total.sales / total.orders)} per order, ${percent((total.spend / total.sales) * 100)} ACOS. `
                  : `Profit per order before ads: ${money(profit)}. Break-even ACOS: ${percent(breakEven)}. `}
                A click can cost up to <strong>{money(perOrder * conversion)}</strong>
                {hasResults ? " on average" : ""}. Testing one keyword takes{" "}
                <strong>{count(testClicks(conversion))} clicks</strong>.
              </p>
              <p>
                <strong>
                  {count(run.length)} {run.length === 1 ? "campaign" : "campaigns"}: {money(perDay)}{" "}
                  a day in total.
                </strong>
                {extra ? ` This includes your ${percent(extra)} increase.` : ""}
                {affordable >= 0
                  ? ` Your ${money(typed.perDay!)} a day covers the first ${count(affordable)}. Start with those and leave the other keywords out for now.`
                  : ""}
              </p>
              {rows.some(({ raise }) => raise > 1) ? (
                <p>
                  Your placement and audience bids can raise what a click costs, so the highest bid
                  is lower than that.
                </p>
              ) : null}
              {results?.mixed ? (
                <p>
                  {count(results.mixed)} of its {count(results.adGroups)} ad groups also advertise
                  other SKUs, so the results of a search can include those products.
                </p>
              ) : null}
            </div>
          )}
          <div className={s.stickyApply}>
            <div className={s.adjust} role="group" aria-label="Use these budgets">
              {campaigns.length > 10 ? (
                <input
                  type="search"
                  className={s.findCampaign}
                  aria-label="Find a campaign"
                  placeholder="Find a campaign…"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setNote("");
                  }}
                />
              ) : null}
              {box("extra", "Increase budgets by", "%", "0")}
              <button
                type="button"
                className={s.apply}
                disabled={!tickedRows.length}
                onClick={() => apply("ticked")}
              >
                Apply to {count(usableTicked.length || tickedRows.length)}
              </button>
              <button type="button" className={s.applyAll} onClick={() => apply("all")}>
                Apply all {count(run.length || rows.length)}
              </button>
              {needs ? (
                <small className={s.needs} role="alert">
                  {needs}
                </small>
              ) : null}
            </div>
            <small role="status">
              {note || "Apply sets these budgets, and lowers bids over the highest bid."}
            </small>
          </div>
          <table className={`${s.bidList} ${s.campaignList} ${s.calculated}`}>
            <thead>
              <tr>
                <th scope="col">
                  {ticks.box(
                    shown.map(({ key }) => key),
                    `Tick all ${count(shown.length)} campaigns shown`,
                    "Campaign",
                  )}
                </th>
                {results ? (
                  <th scope="col" className={s.verdict}>
                    In the report
                  </th>
                ) : null}
                <th scope="col" className={s.num}>
                  Highest bid
                </th>
                <th scope="col" className={s.num}>
                  Daily budget
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, SHOWN).map(({ c, key, bids, result, amounts }) => {
                const bid = Math.max(...bids.map(([, bid]) => bid));
                const stop = amounts?.verdict === "stop";
                return (
                  <tr key={key}>
                    <td>{ticks.box([key], `Tick ${c.name}`, c.name)}</td>
                    {results ? (
                      <td data-label="In the report" className={s.verdict}>
                        {amounts
                          ? result?.clicks
                            ? VERDICTS[amounts.verdict]
                            : c.matches.includes("AUTO")
                              ? "Automatic: test budget"
                              : "No clicks yet"
                          : "—"}
                        {result?.clicks ? (
                          <small>
                            {count(result.clicks)} {result.clicks === 1 ? "click" : "clicks"},{" "}
                            {count(result.orders)} {result.orders === 1 ? "order" : "orders"}
                            {result.sales
                              ? `, ${percent((result.spend / result.sales) * 100)} ACOS`
                              : ""}
                          </small>
                        ) : null}
                      </td>
                    ) : null}
                    <td data-label="Highest bid" className={s.num}>
                      {amounts && !stop ? money(amounts.topBid) : "—"}
                      {amounts && !stop && bid > amounts.topBid ? (
                        <small>now {money(bid)}</small>
                      ) : null}
                    </td>
                    <td data-label="Daily budget" className={s.num}>
                      <strong>{amounts && !stop ? money(amounts.budget) : "—"}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {shown.length > SHOWN ? (
            <small>
              Showing {SHOWN} of {count(shown.length)} campaigns. Use the search box to find the
              others.
            </small>
          ) : !shown.length ? (
            <small>No campaign matches.</small>
          ) : null}
        </div>
      </EditorPopup>
      {explaining ? (
        <BudgetRules
          selling={hasResults}
          own={
            missing
              ? undefined
              : { ...typed, testDays, targetAcos, conversion: conversion * 100, total }
          }
          onClose={() => setExplaining(false)}
        />
      ) : null}
    </>
  );
}
