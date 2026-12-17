// Search terms a campaign file was made for, by product: { asin: { term in lower case: YYYY-MM-DD } }. They count as targeted until Scale Insights reports the new campaign.
// shortcut: kept in this browser only, move to the shared dashboard stores when the team needs the same marks.
const CREATED_KEY = "glassco.ppcCreatedTargets.v1";
export type CreatedTargets = Record<string, string>;

function readAll(): Record<string, CreatedTargets> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CREATED_KEY) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, CreatedTargets> : {};
  } catch { return {}; }
}

export function createdTargets(asin: string): CreatedTargets { return readAll()[asin] ?? {}; }

/** Replaces the product's list and returns it. */
export function saveCreatedTargets(asin: string, targets: CreatedTargets): CreatedTargets {
  try { localStorage.setItem(CREATED_KEY, JSON.stringify({ ...readAll(), [asin]: targets })); } catch { /* Kept until the panel closes. */ }
  return targets;
}
