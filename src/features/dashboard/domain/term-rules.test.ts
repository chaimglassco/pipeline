import { beforeEach, describe, expect, it } from "vitest";
import { describeTermRule, matchesTermRule, parseTermRule, readTermRules, saveTermRules, type TermRule } from "./term-rules";

const rule = (name: string, values: Record<string, string>) => parseTermRule({ id: "1", name, values });
const totals = (change = {}) => ({ spend: 20, sales: 0, orders: 0, acos: null, clicks: 10, impressions: 500, ...change });

describe("search term rules", () => {
  beforeEach(() => localStorage.clear());

  it("needs every limit, and leaves out terms without a value for a limited metric", () => {
    const waste = rule("Waste", { "spend min": "20", "orders max": "0" }) as TermRule;
    expect(waste.limits).toEqual({ spend: { min: 20 }, orders: { max: 0 } });
    expect(matchesTermRule(totals(), waste)).toBe(true);
    expect(matchesTermRule(totals({ orders: 1 }), waste)).toBe(false);
    expect(matchesTermRule(totals({ spend: 19.99 }), waste)).toBe(false);
    const low = rule("Low ACOS", { "acos max": "25" }) as TermRule;
    expect(matchesTermRule(totals(), low)).toBe(false);
    expect(matchesTermRule(totals({ sales: 80, acos: 25 }), low)).toBe(true);
  });

  it("describes the filled limits", () => {
    expect(describeTermRule({ id: "1", name: "", values: { "spend min": "20", "orders max": "0", "acos min": "10", "acos max": "25", "clicks min": "3", "clicks max": "3" } })).toBe("Spend ($) ≥ 20 · Orders ≤ 0 · ACOS (%) 10–25 · Clicks = 3");
  });

  it("says what to fix", () => {
    expect(rule(" ", { "spend min": "1" })).toMatch(/name/);
    expect(rule("A", {})).toMatch(/at least one/);
    expect(rule("A", { "spend min": "x" })).toMatch(/Spend \(\$\) must be a number/);
    expect(rule("A", { "clicks min": "5", "clicks max": "2" })).toMatch(/above its maximum/);
  });

  it("drops damaged saved rules and a picked rule that is gone", () => {
    const good = rule("A", { "orders min": "2" }) as TermRule;
    saveTermRules({ rules: [good, { id: "2", name: "B" } as TermRule], picked: "2" });
    expect(readTermRules()).toEqual({ rules: [good], picked: "" });
    localStorage.setItem("glassco.ppcTermRules.v1", "{");
    expect(readTermRules()).toEqual({ rules: [], picked: "" });
  });
});
