"use client";

import { ArrowDown, ArrowUp, Check, ChevronsUpDown, Copy, ExternalLink, FileUp, SquarePlus, Target } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { advertisedSku } from "@/features/campaign-builder/account-assets";
import { CampaignBuilder } from "@/features/campaign-builder/campaign-builder";
import { parseBulkUntargetedStore, PPC_BULK_UNTARGETED_KEY } from "../domain/bulk-untargeted-sales";
import type { UntargetedOpportunityType } from "../domain/untargeted-sales-opportunities";
import { getScaleInsightsSearchTermHref } from "../domain/ppc-analysis-navigation";
import { adSalesSettledOn } from "../domain/weekly-csv-import";
import { dashboardStorage } from "../state/shared-dashboard-client";
import ws from "./ppc-performance-workspace.module.css";
import styles from "./campaign-weekly-comparison.module.css";

const INITIAL_ROW_COUNT = 10;
const COPY_FEEDBACK_MS = 2_000;
const EMPTY_SELECTED_TERMS = new Set<string>();
type SortMetric = "impressions" | "clicks" | "spend" | "sales" | "orders" | "acos";
type SortDirection = "asc" | "desc";

const SORT_LABELS: Record<SortMetric, string> = {
  impressions: "Impressions",
  clicks: "Clicks",
  spend: "Spend",
  sales: "Sales",
  orders: "Orders",
  acos: "ACOS",
};

const formatCurrency = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T12:00:00.000Z`));
}

function numericFilter(value: string) {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function SortableMetricHeader({ metric, total, activeMetric, direction, onSort }: { metric: SortMetric; total: string; activeMetric: SortMetric; direction: SortDirection; onSort: (metric: SortMetric) => void }) {
  const active = metric === activeMetric;
  const nextDirection = active && direction === "desc" ? "lowest to highest" : "highest to lowest";
  const Icon = active ? (direction === "desc" ? ArrowDown : ArrowUp) : ChevronsUpDown;
  return <th scope="col" aria-sort={active ? (direction === "desc" ? "descending" : "ascending") : "none"}>
    <span className={styles.metricColumnHeader}><strong className={styles.metricColumnTotal} aria-label={`Total ${SORT_LABELS[metric]}`}>{total}</strong><button type="button" className={styles.sortButton} aria-label={`Sort ${SORT_LABELS[metric]} ${nextDirection}`} onClick={() => onSort(metric)}>{SORT_LABELS[metric]}<Icon aria-hidden="true" /></button></span>
  </th>;
}

function CopyTermButton({ term }: { term: string }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const resetTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (resetTimer.current != null) window.clearTimeout(resetTimer.current);
  }, []);
  const copyTerm = async () => {
    if (resetTimer.current != null) window.clearTimeout(resetTimer.current);
    try {
      await navigator.clipboard.writeText(term);
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
    resetTimer.current = window.setTimeout(() => {
      setCopyState("idle");
      resetTimer.current = null;
    }, COPY_FEEDBACK_MS);
  };
  const label = copyState === "copied" ? `Copied search term ${term}` : copyState === "error" ? `Copy search term ${term} failed` : `Copy search term ${term}`;
  return <button type="button" className={styles.copyTermButton} aria-label={label} title={copyState === "copied" ? "Copied" : copyState === "error" ? "Copy failed" : "Copy search term"} onClick={copyTerm}>
    {copyState === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
  </button>;
}

function copyTermForScaleInsights(term: string) {
  if (!navigator.clipboard?.writeText) return;
  void navigator.clipboard.writeText(term).catch(() => undefined);
}

/** Untargeted sales for one product and week, from the Amazon bulk file imported for that week. Makes no Scale Insights requests. */
/** A product name short enough to leave room for the keyword in a campaign name, which Amazon caps at 128 characters. */
const campaignProductName = (name: string) => name.trim().length <= 40 ? name.trim() : name.trim().slice(0, 41).replace(/[\s,|-]+\S*$/, "");

export function UntargetedSalesOpportunities({ asin, weekStart, sku = "", productName = "", onImport }: { asin: string; weekStart: string; sku?: string; productName?: string; onImport?: () => void }) {
  const [creating, setCreating] = useState(false);
  const selectionKey = `${asin}:${weekStart}`;
  const saved = dashboardStorage().getItem(PPC_BULK_UNTARGETED_KEY);
  const report = useMemo(() => {
    const week = parseBulkUntargetedStore(saved)[weekStart];
    if (!asin || !week) return null;
    const product = asin.trim().toUpperCase();
    return {
      ...week,
      partial: week.dataAsOf.slice(0, 10) < adSalesSettledOn(weekStart),
      shared: week.shared.find(item => item.asin === product)?.terms ?? 0,
      opportunities: week.rows.filter(row => row.asin === product).map(row => ({ ...row, acos: row.sales > 0 ? row.spend / row.sales * 100 : null })),
    };
  }, [asin, saved, weekStart]);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [showAll, setShowAll] = useState(false);
  const [selection, setSelection] = useState<{ key: string; terms: Set<string> }>(() => ({ key: selectionKey, terms: new Set() }));
  const selectedTerms = selection.key === selectionKey ? selection.terms : EMPTY_SELECTED_TERMS;
  const [typeFilter, setTypeFilter] = useState<"All" | UntargetedOpportunityType>("All");
  const [minimumSales, setMinimumSales] = useState("");
  const [maximumAcos, setMaximumAcos] = useState("");
  const [sort, setSort] = useState<{ metric: SortMetric; direction: SortDirection }>({ metric: "sales", direction: "desc" });
  const filteredRows = useMemo(() => {
    if (!report) return [];
    const minSales = numericFilter(minimumSales) ?? 0;
    const maxAcos = numericFilter(maximumAcos);
    return report.opportunities.filter(row => (typeFilter === "All" || row.type === typeFilter)
      && row.orders >= 1 && row.sales >= minSales
      && (maxAcos == null || (row.acos != null && row.acos <= maxAcos)));
  }, [maximumAcos, minimumSales, report, typeFilter]);
  const sortedRows = useMemo(() => [...filteredRows].sort((first, second) => {
    const firstValue = first[sort.metric];
    const secondValue = second[sort.metric];
    if (firstValue == null && secondValue == null) return first.term.localeCompare(second.term);
    if (firstValue == null) return 1;
    if (secondValue == null) return -1;
    const difference = sort.direction === "desc" ? secondValue - firstValue : firstValue - secondValue;
    return difference || first.term.localeCompare(second.term);
  }), [filteredRows, sort]);
  const totals = useMemo(() => {
    const values = filteredRows.reduce((current, row) => ({
      impressions: current.impressions + row.impressions,
      clicks: current.clicks + row.clicks,
      spend: current.spend + row.spend,
      sales: current.sales + row.sales,
      orders: current.orders + row.orders,
    }), { impressions: 0, clicks: 0, spend: 0, sales: 0, orders: 0 });
    return { ...values, acos: values.sales > 0 ? (values.spend / values.sales) * 100 : null };
  }, [filteredRows]);
  const metricTotals: Record<SortMetric, string> = {
    impressions: new Intl.NumberFormat("en-US").format(totals.impressions),
    clicks: new Intl.NumberFormat("en-US").format(totals.clicks),
    spend: formatCurrency(totals.spend),
    sales: formatCurrency(totals.sales),
    orders: new Intl.NumberFormat("en-US").format(totals.orders),
    acos: totals.acos == null ? "—" : `${Math.round(totals.acos)}%`,
  };
  const visibleRows = showAll ? sortedRows : sortedRows.slice(0, INITIAL_ROW_COUNT);
  const visibleSearchTerms = visibleRows.filter(row => row.type === "Search term").map(row => row.term);
  const allVisibleSearchTermsSelected = visibleSearchTerms.length > 0 && visibleSearchTerms.every(term => selectedTerms.has(term));
  const someVisibleSearchTermsSelected = visibleSearchTerms.some(term => selectedTerms.has(term));
  // Each search term with its cost per click, which the campaign form offers as a starting bid.
  const campaignTargets = (report?.opportunities ?? []).filter(row => row.type === "Search term" && selectedTerms.has(row.term)).map(row => ({ keyword: row.term, sku: "", asin, cpc: row.clicks ? row.spend / row.clicks : null }));

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSearchTermsSelected && !allVisibleSearchTermsSelected;
  }, [allVisibleSearchTermsSelected, someVisibleSearchTermsSelected]);

  const updateSort = (metric: SortMetric) => {
    setSort(current => current.metric === metric
      ? { metric, direction: current.direction === "desc" ? "asc" : "desc" }
      : { metric, direction: "desc" });
    setShowAll(false);
  };
  const toggleTerm = (term: string) => {
    setSelection(current => {
      const next = new Set(current.key === selectionKey ? current.terms : EMPTY_SELECTED_TERMS);
      if (next.has(term)) next.delete(term);
      else next.add(term);
      return { key: selectionKey, terms: next };
    });
  };
  const toggleVisibleSearchTerms = () => {
    setSelection(current => {
      const next = new Set(current.key === selectionKey ? current.terms : EMPTY_SELECTED_TERMS);
      if (allVisibleSearchTermsSelected) visibleSearchTerms.forEach(term => next.delete(term));
      else visibleSearchTerms.forEach(term => next.add(term));
      return { key: selectionKey, terms: next };
    });
  };

  return <section className={`${ws.card} ${styles.comparisonCard}`} aria-labelledby="untargeted-opportunities-heading">
    <header className={styles.comparisonHeader}>
      <div><h3 id="untargeted-opportunities-heading"><Target aria-hidden="true" />Untargeted Sales Opportunities</h3><p>Sponsored Products search terms and product ASINs with at least one order and no active exact target, from the Amazon bulk file.</p></div>
      <div className={styles.headerActions}>{report ? <span className={report.partial ? styles.partialBadge : styles.finalBadge}>{report.partial ? "Partial" : "Final"}</span> : null}
      {onImport ? <button type="button" className={ws.secondaryButton} onClick={onImport}><FileUp aria-hidden="true" />Import bulk file</button> : null}</div>
    </header>

    {!report ? <div className={styles.stateMessage}><span>{asin ? `No bulk file search terms are saved for the week of ${formatDate(weekStart)}. Import that week's Amazon bulk file (.xlsx) to fill this report. Weeks imported before this report used bulk files need importing once more.` : "Add an ASIN to check untargeted sales opportunities."}</span></div> : null}

    {report ? <>
      <div className={styles.opportunityMeta}><span><small>Reporting period</small><strong>{formatDate(report.weekStart)} – {formatDate(report.endDate)}</strong></span><span><small>Matched opportunities</small><strong>{report.opportunities.length}</strong></span><span><small>Bulk file</small><strong>{report.file}</strong></span></div>
      {report.partial || report.shared ? <ul className={styles.warnings}>
        {report.partial ? <li>Amazon was still adding ad sales for this week when the file was made ({formatDate(report.dataAsOf.slice(0, 10))}). Import a fresh one on or after {formatDate(adSalesSettledOn(weekStart))} for final numbers.</li> : null}
        {report.shared ? <li>{report.shared} more converting {report.shared === 1 ? "term is" : "terms are"} left out: {report.shared === 1 ? "its ad group" : "their ad groups"} had clicks on several products, and the bulk file does not say which one sold.</li> : null}
      </ul> : null}
      <div className={styles.opportunityFilters} aria-label="Opportunity criteria">
        <label><span>Type</span><select aria-label="Opportunity type" value={typeFilter} onChange={event => setTypeFilter(event.target.value as "All" | UntargetedOpportunityType)}><option>All</option><option>Search term</option><option>Product ASIN</option></select></label>
        <label><span>Minimum Sales</span><input aria-label="Minimum PPC Sales" type="number" min="0" step="1" placeholder="Any" value={minimumSales} onChange={event => setMinimumSales(event.target.value)} /></label>
        <label><span>Maximum ACOS</span><span className={styles.percentFilter}><input aria-label="Maximum ACOS" type="number" min="0" step="1" placeholder="Any" value={maximumAcos} onChange={event => setMaximumAcos(event.target.value)} /><i>%</i></span></label>
      </div>
      {filteredRows.length ? <div className={styles.baselineTable}>
        <div className={styles.baselineSummary}><strong>{filteredRows.length} match{filteredRows.length === 1 ? "" : "es"}</strong>
        {filteredRows.some(row => row.type === "Search term") ? <div className={styles.bulkCampaignBar}><span role="status" aria-live="polite" aria-label={`${selectedTerms.size} search term${selectedTerms.size === 1 ? "" : "s"} selected`}><strong>{selectedTerms.size}</strong> search term{selectedTerms.size === 1 ? "" : "s"} selected</span>{selectedTerms.size ? <button type="button" className={styles.bulkCampaignButton} aria-haspopup="dialog" onClick={() => setCreating(true)} aria-label={`Create bulk campaigns for ${selectedTerms.size} selected search ${selectedTerms.size === 1 ? "term" : "terms"}`}><SquarePlus aria-hidden="true" />Create Bulk Campaigns</button> : <button type="button" className={styles.bulkCampaignButton} disabled><SquarePlus aria-hidden="true" />Create Bulk Campaigns</button>}</div> : null}</div>
        <div className={styles.tableScroll}><table className={styles.opportunityTable} aria-label="Untargeted sales opportunities"><thead><tr><th className={styles.selectionCell}><input ref={selectAllRef} type="checkbox" aria-label="Select all visible search terms" checked={allVisibleSearchTermsSelected} disabled={!visibleSearchTerms.length} onChange={toggleVisibleSearchTerms} /></th><th>Search Term</th>{(Object.keys(SORT_LABELS) as SortMetric[]).map(metric => <SortableMetricHeader key={metric} metric={metric} total={metricTotals[metric]} activeMetric={sort.metric} direction={sort.direction} onSort={updateSort} />)}<th>Status</th></tr></thead><tbody>{visibleRows.map(row => <tr key={`${row.type}:${row.term}`}>
          <td className={styles.selectionCell}>{row.type === "Search term" ? <input type="checkbox" aria-label={`Select search term ${row.term}`} checked={selectedTerms.has(row.term)} onChange={() => toggleTerm(row.term)} /> : null}</td>
          <th scope="row"><span className={styles.opportunityTerm}>{row.type === "Product ASIN" ? <a className={styles.productAsinLink} href={`https://www.amazon.com/dp/${encodeURIComponent(row.term)}`} target="_blank" rel="noopener noreferrer"><span>{row.term}</span></a> : <span className={styles.campaignName}>{row.term}</span>}<CopyTermButton term={row.term} /><a className={styles.sourceLink} href={getScaleInsightsSearchTermHref(asin, report.weekStart, report.endDate)} target="_blank" rel="noopener noreferrer" aria-label={`Open Scale Insights Search terms for ${row.term}`} title="Open Scale Insights Search terms and copy this value for Instant Search" onClick={() => copyTermForScaleInsights(row.term)}><ExternalLink aria-hidden="true" /></a></span></th>
          <td>{new Intl.NumberFormat("en-US").format(row.impressions)}</td><td>{new Intl.NumberFormat("en-US").format(row.clicks)}</td><td>{formatCurrency(row.spend)}</td><td><strong>{formatCurrency(row.sales)}</strong></td><td>{row.orders}</td><td>{row.acos == null ? "—" : `${Math.round(row.acos)}%`}</td><td><span className={styles.untargetedBadge}>Not targeted</span></td>
        </tr>)}</tbody></table></div>
        {filteredRows.length > INITIAL_ROW_COUNT ? <button type="button" className={styles.showAllButton} onClick={() => setShowAll(value => !value)}>{showAll ? "Show first 10" : `Show all ${filteredRows.length}`}</button> : null}
      </div> : <p className={styles.emptyCategory}>No confirmed untargeted sales opportunities match these criteria.</p>}
    </> : null}
    {/* Escape in the form must not reach the dashboard, which would close this report with it. */}
    {creating ? <div onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
      <CampaignBuilder targets={campaignTargets} sku={advertisedSku(asin, sku)} productName={campaignProductName(productName)} onClose={() => setCreating(false)} />
    </div> : null}
  </section>;
}
