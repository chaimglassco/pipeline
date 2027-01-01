"use client";

import { useState, type ReactNode } from "react";
import {
  breakEvenAcos,
  GROWTH,
  MIXED_CLICKS,
  profitOf,
  steadyConversion,
  TEST_ORDERS,
  testClicks,
  type BudgetInputs,
  type Result,
} from "./budget-math";
import s from "./campaign-builder.module.css";
import { EditorPopup } from "./editor-popup";

type Numbers = Required<Pick<BudgetInputs, "conversion" | "testDays" | "targetAcos">> &
  BudgetInputs & { total?: Result };
const NEW_EXAMPLE = {
  price: 25,
  cost: 6,
  fees: 8,
  conversion: 10,
  testDays: 14,
  perDay: 50,
  targetAcos: 44,
};
const SELLING_EXAMPLE = {
  conversion: 10,
  testDays: 14,
  targetAcos: 30,
  total: { clicks: 400, orders: 40, sales: 1000, spend: 350 },
};
const money = (n: number) => `$${n.toFixed(2)}`;
const percent = (n: number) => `${Number(n.toFixed(1))}%`;

/** One rule: what it finds, its formula, the formula with numbers in it, and why. */
const rule = (name: string, formula: string, example: string, why: string) => (
  <li key={name}>
    <strong>{name}</strong>
    <p className={s.formula}>{formula}</p>
    <p>{example}</p>
    <small>{why}</small>
  </li>
);

/** Popup that teaches how the budget calculator gets its amounts, with the numbers typed in it (`own`) or, until those are complete, made-up ones. */
export function BudgetRules({
  selling,
  own,
  onClose,
}: {
  selling: boolean;
  own?: Numbers;
  onClose: () => void;
}) {
  const [showSelling, setShowSelling] = useState(selling);
  // What is typed fits the case it is typed for only.
  const mine = showSelling === selling ? own : undefined;
  let rules: ReactNode;
  if (showSelling) {
    const {
      conversion,
      testDays,
      targetAcos,
      total = SELLING_EXAMPLE.total,
    } = mine ?? SELLING_EXAMPLE;
    const rate = conversion / 100,
      perOrder = total.sales / total.orders,
      clicks = testClicks(rate);
    const few = { clicks: 10, orders: 3, spend: 0, sales: 0 },
      steady = steadyConversion(few, rate);
    const top = (perOrder * targetAcos * steady) / 100;
    rules = (
      <>
        {rule(
          "Your product's averages",
          "Conversion rate = orders ÷ clicks. Sales per order = sales ÷ orders",
          `${total.orders} ÷ ${total.clicks} = ${percent(conversion)}. ${money(total.sales)} ÷ ${total.orders} = ${money(perOrder)}.`,
          "They come from your own ads in the bulk file.",
        )}
        {rule(
          "A fair conversion rate for each campaign",
          `(its orders + ${MIXED_CLICKS} × your average) ÷ (its clicks + ${MIXED_CLICKS})`,
          `A keyword with 3 orders from 10 clicks looks like 30%. Its fair rate is (3 + ${MIXED_CLICKS} × ${percent(conversion)}) ÷ (10 + ${MIXED_CLICKS}) = ${percent(steady * 100)}.`,
          "A few clicks can be luck. The more clicks a keyword has, the more its own results count.",
        )}
        {rule(
          "The highest cost per click",
          "Sales per order × target ACOS × fair conversion rate",
          `${money(perOrder)} × ${percent(targetAcos)} × ${percent(steady * 100)} = ${money(top)}`,
          "Pay more than this per click and the campaign goes over your target ACOS.",
        )}
        {rule(
          "Enough clicks to judge",
          `${TEST_ORDERS} ÷ your average conversion rate`,
          `${TEST_ORDERS} ÷ ${percent(conversion)} = ${clicks} clicks`,
          `By then a normal keyword should have about ${TEST_ORDERS} orders.`,
        )}
        <li>
          <strong>The daily budget</strong>
          <p className={s.formula}>Clicks per day × bid</p>
          <table className={s.bidList}>
            <thead>
              <tr>
                <th scope="col">What the report shows</th>
                <th scope="col">Budget</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["ACOS on or under target", `Clicks per day × bid × ${GROWTH}: room to sell more`],
                ["ACOS over target", "Clicks per day × bid, with the bid lowered first"],
                [
                  `Under ${clicks} clicks`,
                  `Test budget: ${clicks} clicks × bid ÷ ${testDays} days`,
                ],
                [`${clicks} clicks or more, no orders`, "None: leave it out"],
              ].map(([result, budget]) => (
                <tr key={result}>
                  <td>{result}</td>
                  <td>{budget}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <small>
            Example: 300 clicks in 30 days is 10 a day. At a $0.60 bid that is $6.00, or $9.00 when
            it is on target.
          </small>
        </li>
      </>
    );
  } else {
    const { price = 0, cost = 0, fees = 0, conversion, testDays, perDay } = mine ?? NEW_EXAMPLE;
    const profit = profitOf({ price, cost, fees }),
      rate = conversion / 100,
      top = profit * rate,
      clicks = testClicks(rate),
      test = clicks * top;
    rules = (
      <>
        {rule(
          "Profit per order, before ads",
          "Selling price − product cost − Amazon fees",
          `${money(price)} − ${money(cost)} − ${money(fees)} = ${money(profit)}`,
          "This is the most ads can cost per order before you lose money.",
        )}
        {rule(
          "Break-even ACOS",
          "Profit per order ÷ selling price",
          `${money(profit)} ÷ ${money(price)} = ${percent(breakEvenAcos({ price, cost, fees }))}`,
          "Under this ACOS you earn. Over it, each ad sale loses money.",
        )}
        {rule(
          "The highest cost per click",
          "Profit per order × conversion rate",
          `${money(profit)} × ${percent(conversion)} = ${money(top)}`,
          `At ${percent(conversion)}, one order takes about ${Number((1 / rate).toFixed(1))} clicks. At this price per click, they use up all the profit of that order.`,
        )}
        {rule(
          "Clicks to test one keyword",
          `${TEST_ORDERS} ÷ conversion rate`,
          `${TEST_ORDERS} ÷ ${percent(conversion)} = ${clicks} clicks`,
          `By then a good keyword should have about ${TEST_ORDERS} orders. The chance that it has none is only ${percent((1 - rate) ** clicks * 100)}, so you can stop it.`,
        )}
        {rule(
          "The daily budget",
          "Clicks to test × bid ÷ days to test",
          `${clicks} × ${money(top)} = ${money(test)} to test one keyword. ${money(test)} ÷ ${testDays} days = ${money(test / testDays)} a day.`,
          "This uses the highest bid. With a lower bid the test costs less. A campaign with several keywords gets this for each keyword and match type.",
        )}
        {perDay
          ? rule(
              "Keywords you can afford to test",
              "Most to spend per day ÷ daily budget per keyword",
              `${money(perDay)} ÷ ${money(test / testDays)} = about ${Math.floor((perDay * testDays) / test + 1e-9)} keywords at a time`,
              "Testing a few keywords well teaches you more than giving many keywords too few clicks.",
            )
          : null}
      </>
    );
  }
  return (
    <EditorPopup
      title="How the budget is calculated"
      hint={mine ? "With the numbers you typed." : "With example numbers."}
      className={s.bidsDialog}
      onReset={null}
      onClose={onClose}
    >
      <div className={`${s.body} ${s.rules}`}>
        <div className={s.kinds} role="group" aria-label="Kind of product">
          {[false, true].map((sells) => (
            <button
              key={String(sells)}
              type="button"
              aria-pressed={showSelling === sells}
              onClick={() => setShowSelling(sells)}
            >
              {sells ? "Already selling" : "New product"}
            </button>
          ))}
        </div>
        <dl>
          <dt>ACOS</dt>
          <dd>Ad spend ÷ ad sales. $3 of ads for a $10 sale is 30%.</dd>
          <dt>Conversion rate</dt>
          <dd>Orders ÷ clicks. 1 order from 10 clicks is 10%.</dd>
          <dt>Bid</dt>
          <dd>The most you offer for one click. The budget is the most you spend in a day.</dd>
        </dl>
        <ol>{rules}</ol>
        <div>
          <strong>Good to know</strong>
          <ul>
            <li>The bid decides if you earn. The budget only decides how much you spend.</li>
            <li>Bids over the highest bid are lowered. Lower bids are never raised.</li>
            <li>Budgets under Amazon’s minimum, $1 in the US, are raised to that minimum.</li>
            <li>
              “Increase budgets by” adds a percent on top: $9.33 with 10% more is $10.27. The
              campaign can then buy more clicks. The bid, and what a click may cost, stay the same.
            </li>
            <li>
              Placement and audience bids make a click cost more, so they are counted in. Set them
              first, or use the calculator again after.
            </li>
            <li>
              With “Dynamic bids - up and down”, Amazon can raise a bid to as much as double. That
              is not counted in.
            </li>
            <li>
              Amazon can spend up to double the budget on one day, and evens it out over the month.
            </li>
            <li>It is an estimate. After the test, use your real results in “Already selling”.</li>
          </ul>
        </div>
      </div>
    </EditorPopup>
  );
}
