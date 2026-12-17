import type { TermMetric } from "./term-history";

/** A saved filter on search term performance. Every limit must be met, over the date range on screen. It applies to all products. */
export type TermRule = { id: string; name: string; limits: Partial<Record<TermMetric, { min?: number; max?: number }>> };
export type TermRules = { rules: TermRule[]; /** Rule in use, or "" for none. */ picked: string };
export const RULE_METRICS: { key: TermMetric; label: string }[] = [
  { key: "spend", label: "Spend ($)" }, { key: "sales", label: "Sales ($)" }, { key: "orders", label: "Orders" },
  { key: "acos", label: "ACOS (%)" }, { key: "clicks", label: "Clicks" }, { key: "impressions", label: "Impressions" },
];

/** A term without a value for a limited metric does not pass: no sales means no ACOS. */
export function matchesTermRule(totals: Record<TermMetric, number | null>, rule: TermRule) {
  return RULE_METRICS.every(({ key }) => {
    const limit = rule.limits[key], value = totals[key];
    return !limit || value != null && value >= (limit.min ?? -Infinity) && value <= (limit.max ?? Infinity);
  });
}

/** Text boxes of one rule, keyed "spend min", "spend max"… */
export type TermRuleText = { id: string; name: string; values: Record<string, string> };
export const termRuleText = ({ id, name, limits }: TermRule): TermRuleText => ({ id, name, values: Object.fromEntries(RULE_METRICS.flatMap(({ key }) => (["min", "max"] as const).map(end => [`${key} ${end}`, limits[key]?.[end]?.toString() ?? ""]))) });
/** The filled limits in one line, e.g. "Spend ($) ≥ 20 · Orders ≤ 0". */
export const describeTermRule = ({ values }: TermRuleText) => RULE_METRICS.flatMap(({ key, label }) => {
  const [min, max] = ["min", "max"].map(end => (values[`${key} ${end}`] ?? "").trim());
  return min && max ? [min === max ? `${label} = ${min}` : `${label} ${min}–${max}`] : min ? [`${label} ≥ ${min}`] : max ? [`${label} ≤ ${max}`] : [];
}).join(" · ");
/** The rule, or what to fix. */
export function parseTermRule({ id, name, values }: TermRuleText): TermRule | string {
  if (!name.trim()) return "Give every rule a name.";
  const limits: TermRule["limits"] = {};
  for (const { key, label } of RULE_METRICS) {
    const limit: { min?: number; max?: number } = {};
    for (const end of ["min", "max"] as const) {
      const typed = (values[`${key} ${end}`] ?? "").trim();
      if (!typed) continue;
      limit[end] = Number(typed);
      if (!(limit[end]! >= 0 && limit[end]! < Infinity)) return `${name.trim()}: ${label} must be a number of 0 or more.`;
    }
    if (limit.min! > limit.max!) return `${name.trim()}: the ${label} minimum is above its maximum.`;
    if (Object.keys(limit).length) limits[key] = limit;
  }
  return Object.keys(limits).length ? { id, name: name.trim(), limits } : `${name.trim()}: fill at least one minimum or maximum.`;
}

// shortcut: kept in this browser only, move to the shared dashboard stores when the team needs the same rules.
const RULES_KEY = "glassco.ppcTermRules.v1";
export function readTermRules(): TermRules {
  try {
    const saved = JSON.parse(localStorage.getItem(RULES_KEY) || "null") as Partial<TermRules> | null;
    const rules = (Array.isArray(saved?.rules) ? saved.rules : []).filter(rule => typeof rule?.id === "string" && typeof rule.name === "string" && rule.limits && typeof parseTermRule(termRuleText(rule)) === "object");
    return { rules, picked: rules.find(rule => rule.id === saved?.picked)?.id ?? "" };
  } catch { return { rules: [], picked: "" }; }
}
export function saveTermRules(value: TermRules): TermRules {
  try { localStorage.setItem(RULES_KEY, JSON.stringify(value)); } catch { /* Kept until the panel closes. */ }
  return value;
}
