"use client";
import { ManualWeeklyMetrics } from "./manual-weekly-metrics";
import { manualForAsin, resolveWeeklyPerformance, saveManualPerformance, resumeAutomaticPerformance } from "../domain/manual-weekly-performance";
import { PpcAuditWorkspace } from "./ppc-audit-workspace";
import { KeywordResearchWorkspace } from "@/features/keyword-research/keyword-research-workspace";
import { importAuditReport } from "../data/audit-import-client";
import { readAuditFile } from "../data/ppc-audit-files";
import { ProductDiscovery } from "./product-discovery";
import { adSalesSettledOn, bulkAdsToProductStatsCsv, importWeeklyPerformanceCsv, isSbPurchasedProductReport, sbAdsByAsin, parseWeeklyImportHistory, PPC_WEEKLY_IMPORT_HISTORY_KEY, savedWeekFiles, weeksWithSponsoredBrands, withoutWeeklyReport, withWeeklyImportHistoryEntry, type WeeklyImportHistoryEntry } from "../domain/weekly-csv-import";
import { WeeklyImportDialog, type WeeklyImportOutcome, type WeeklyImportProgress } from "./weekly-import-dialog";
import { HeaderPopupMenu } from "./header-popup-menu";
import { TermHistoryPanel } from "./term-history-panel";

import Image from "next/image";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BarChart3, Bold, CalendarDays, Check, CheckCircle2, Clock3,
  Crosshair, FileText, Flag, GitCompareArrows, Italic, KeyRound, LayoutDashboard, Underline, List, ListOrdered, Megaphone, Package, Plus, RefreshCw, Search, Table2, Target, Trash2, X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { withPpcBasePath } from "@/lib/glassco-apps";
import { getPipelineAuthorizationHeader, readStoredPipelineSession } from "@/lib/pipeline-session";
import {
  PPC_DASHBOARD_STORAGE_KEY, addDaysIso, addMonthsIso, calculateWeeklyPerformance, createWeeklyPpcReport, currency, latestWeeklyBudget, withInheritedWeeklyBudget,
  formatReportingMonthRange, formatWeekRange, formatWeeklyGoalTarget, formatWeeklyGoalValue, getIsoWeekNumber, getSelectedMonthWeekStarts, getSummaryTopics, summaryTopicsNotes, parsePpcDashboardStore, percentage, reportKey,
  startOfWeekIso, withCalculatedPerformance, type ActionItem, type DashboardProduct, type GoalOutcome,
  WEEKLY_GOAL_OPTIONS, weeklyGoalActualValue, weeklyGoalLabel, weeklyGoalUnit, type GoalDataState, type SummaryTopic, type WeeklyGoal, type WeeklyGoalMetric, type WeeklyPpcReport,
} from "../domain/ppc-dashboard-state";
import {
  PPC_DASHBOARD_CATALOG_STORAGE_KEY, createDashboardTagId, emptyDashboardCatalog, mergeDashboardProducts, orderDashboardProductsByTag,
  parseDashboardCatalogStore, reorderVisibleProducts, type DashboardCatalogProduct, type DashboardCatalogStore, type ManagedDashboardProduct,
} from "../domain/ppc-dashboard-catalog";
import { CopyIdentifierButton, ProductPortfolioPanel, type ProductFormValue } from "./product-portfolio-panel";
import { UntargetedSalesOpportunities } from "./untargeted-sales-opportunities";
import { PerformanceOverviewDashboard } from "./performance-overview-dashboard";
import { AccountCampaignCompare } from "./account-campaign-compare";
import { WeeklyPerformanceTable, type WeeklyTableColumn } from "./weekly-performance-table";
import { dashboardStorage, type SharedSaveStatus } from "../state/shared-dashboard-client";
import { ACCOUNT_CAMPAIGN_SNAPSHOT_STORAGE_KEY } from "../domain/account-campaign-compare";
import { parseUntargetedOpportunityCache, PPC_UNTARGETED_OPPORTUNITIES_CACHE_KEY } from "../domain/untargeted-sales-opportunities";
import { parseBulkUntargetedStore, PPC_BULK_UNTARGETED_KEY, untargetedSalesFromBulk, withBulkUntargetedWeek, type BulkUntargetedWeek } from "../domain/bulk-untargeted-sales";
import type { ScaleInsightsWeeklyPerformance } from "../data/scale-insights-performance";
import { PPC_PERFORMANCE_CACHE_KEY, parsePerformanceCache, parsePerformanceSnapshot, performanceCacheKey, performanceSnapshotNeedsMetricsUpgrade, type PerformanceCache } from "../domain/ppc-performance-cache";
import { PPC_WORKSPACE_SELECTION_KEY, includeCurrentReportingMonth, parsePpcWorkspaceSelection, serializePpcWorkspaceSelection } from "../domain/ppc-workspace-selection";
import { getScaleInsightsAnalysisHref, PPC_ANALYSIS_COLUMNS } from "../domain/ppc-analysis-navigation";
import styles from "./ppc-performance-dashboard.module.css";
import periods from "./ppc-reporting-periods.module.css";
import ws from "./ppc-performance-workspace.module.css";

type PerformanceLoadState = {
  key: string;
  status: "idle" | "loading" | "authorization" | "ready" | "error";
  message: string;
  warnings: string[];
  authorizationUrl?: string;
};

const BUDGET_HISTORY_PAGE_SIZE = 5;
const PERFORMANCE_BACKFILL_CONCURRENCY = 2;
const MISSING_PPC_CLICKS_WARNING = "Scale Insights did not include PPC Clicks for this reporting period; PPC Conversion Rate is unavailable.";
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function numericValue(value: string) {
  const parsed = Number(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function roundedMetricValue(value: number) {
  return Number.isFinite(value) ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.round(Math.max(0, value))) : "0";
}

function withSearchTermPpcClicks(snapshot: ScaleInsightsWeeklyPerformance | undefined, ppcClicks: number | undefined) {
  if (!snapshot || snapshot.metrics.ppcClicks != null || ppcClicks == null) return snapshot;
  return {
    ...snapshot,
    metrics: calculateWeeklyPerformance({ ...snapshot.metrics, ppcClicks }),
    warnings: snapshot.warnings.filter(warning => warning !== MISSING_PPC_CLICKS_WARNING),
  };
}

/** Fetches one product-week from Scale Insights; returns the consent URL when the user must connect first. */
async function fetchWeeklyPerformance(asin: string, weekStart: string, signal?: AbortSignal): Promise<{ performance: ScaleInsightsWeeklyPerformance } | { authorizationUrl: string }> {
  const query = new URLSearchParams({ asin, country: "US", weekStart });
  const response = await fetch(withPpcBasePath(`/api/dashboard/performance?${query}`), { headers: getPipelineAuthorizationHeader(), cache: "no-store", signal });
  const value: unknown = await response.json();
  if (response.status === 409 && value && typeof value === "object") {
    const candidate = value as { authorizationRequired?: unknown; authorizationUrl?: unknown };
    if (candidate.authorizationRequired === true && typeof candidate.authorizationUrl === "string") {
      const authorizationUrl = new URL(candidate.authorizationUrl);
      if (authorizationUrl.protocol === "https:" && (authorizationUrl.hostname === "vercel.com" || authorizationUrl.hostname.endsWith(".vercel.com"))) return { authorizationUrl: authorizationUrl.toString() };
    }
  }
  if (!response.ok || !value || typeof value !== "object") {
    throw new Error(value && typeof value === "object" && typeof (value as { error?: unknown }).error === "string" ? String((value as { error: string }).error) : "Scale Insights performance is unavailable.");
  }
  const performance = parsePerformanceSnapshot((value as { performance?: unknown }).performance);
  if (!performance?.metrics || performance.asin !== asin.toUpperCase() || performance.startDate !== weekStart) throw new Error("Scale Insights returned an invalid performance response.");
  return { performance };
}

function formatPeriodCardRange(weekStart: string) {
  const start = new Date(`${weekStart}T12:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
  const startMonth = month.format(start);
  const endMonth = month.format(end);
  const startDay = start.getUTCDate();
  const endDay = end.getUTCDate();
  const startYear = start.getUTCFullYear();
  const endYear = end.getUTCFullYear();
  if (startYear !== endYear) return `${startMonth} ${startDay}, ${startYear} – ${endMonth} ${endDay}, ${endYear}`;
  if (startMonth === endMonth) return `${startMonth} ${startDay} – ${endDay}, ${endYear}`;
  return `${startMonth} ${startDay} – ${endMonth} ${endDay}, ${endYear}`;
}

function dailyLimitFromWeekly(weeklyLimit: number) {
  return Math.round((weeklyLimit / 7) * 100) / 100;
}

function preciseCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value || 0);
}

function WeeklyGoalRow({ goal, report, dataState, onUpdate, onTargetChanged, onResolve, onRemove }: { goal: WeeklyGoal; report: WeeklyPpcReport; dataState: GoalDataState | null; onUpdate: (patch: Partial<WeeklyGoal>) => void; onTargetChanged: (from: string) => void; onResolve: (status: GoalOutcome) => void; onRemove: () => void }) {
  const [targetEditing, setTargetEditing] = useState(false);
  const targetAtFocus = useRef(goal.target);
  const isCustomGoal = goal.custom === true || (!goal.metric && goal.title !== "Choose goal");
  const label = goal.metric ? weeklyGoalLabel(goal.metric) : goal.title || "Choose goal";
  const actualState = goal.metric ? dataState : null;
  const actualValue = weeklyGoalActualValue(goal, report);
  const actual = actualState ? formatWeeklyGoalValue(goal, actualValue) : "";
  const targetValue = numericValue(goal.target);
  const goalProgress = targetValue > 0 && actualValue != null
    ? Math.min(100, Math.round((actualValue / targetValue) * 100))
    : 0;
  const selectMetric = (selection: string) => {
    if (selection === "custom") {
      onUpdate({ metric: undefined, title: "Custom goal", unit: undefined, custom: true, target: "", actual: "" });
      return;
    }
    const metric = selection as WeeklyGoalMetric;
    onUpdate({ metric, title: weeklyGoalLabel(metric), unit: weeklyGoalUnit(metric), custom: undefined, target: "", actual: "" });
  };

  return <div className={ws.goalRow}>
    <div className={ws.goalDefinition}>
      <CheckCircle2 aria-hidden="true" /><label><span className={ws.srOnly}>Goal</span><select aria-label={`Goal metric ${goal.id}`} value={goal.metric ?? (isCustomGoal ? "custom" : "")} onChange={event => selectMetric(event.target.value)}><option value="" disabled>Choose goal</option><option value="custom">Custom Goal</option>{WEEKLY_GOAL_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      {goal.metric === "organicOrders" ? <label>Measure<select aria-label="Organic Order measurement" value={weeklyGoalUnit(goal.metric, goal.unit)} onChange={event => onUpdate({ unit: event.target.value as "number" | "percentage", target: "", actual: "" })}><option value="number">Number</option><option value="percentage">Percentage</option></select></label> : null}
      {isCustomGoal ? <label className={ws.customGoalName}>Goal text<input aria-label="Custom goal text" value={goal.title === "Custom goal" ? "" : goal.title} placeholder="Write your goal…" onChange={event => onUpdate({ title: event.target.value || "Custom goal" })} /></label> : null}
    </div>
    <div className={ws.goalProgress}><span><i style={{ width: `${goalProgress}%` }} /></span><div className={ws.goalInlineValues}><label><span>Target</span><input aria-label={`${label} target`} inputMode="decimal" value={targetEditing ? goal.target.replace(/[^0-9.-]/g, "") : formatWeeklyGoalTarget(goal)} placeholder="—" onFocus={() => { targetAtFocus.current = goal.target; setTargetEditing(true); }} onBlur={() => { setTargetEditing(false); if (goal.target !== targetAtFocus.current) onTargetChanged(targetAtFocus.current); }} onChange={event => onUpdate({ target: event.target.value })} /></label><label><span>Actual</span><input aria-label={`${label} actual`} aria-readonly="true" readOnly value={actual} placeholder="—" /></label></div></div>
    <div className={ws.goalFooter}><small className={`${ws.goalDataState} ${actualState === "Final" ? ws.goalActualFinal : actualState === "Partial" ? ws.goalActualPartial : ws.goalActualWaiting}`}>{actualState ?? (goal.metric ? "Waiting" : isCustomGoal ? "Manual goal" : "Select goal")}</small><div className={ws.goalOutcomeActions}><button type="button" aria-label={`Mark ${label} achieved`} title="Mark achieved" onClick={() => onResolve("Achieved")}><CheckCircle2 aria-hidden="true" /></button><button type="button" aria-label={`Mark ${label} missed`} title="Mark missed" onClick={() => onResolve("Missed")}><X aria-hidden="true" /></button><button type="button" aria-label={`Remove ${label}`} onClick={onRemove}><Trash2 aria-hidden="true" /></button></div></div>
  </div>;
}


function resizeSummaryTextarea(textarea: HTMLTextAreaElement) {
  textarea.style.height = "auto";
  textarea.style.height = `${Math.max(100, textarea.scrollHeight)}px`;
}

function SummaryTopicComposer({ topics, onChange }: { topics: SummaryTopic[]; onChange: (topics: SummaryTopic[]) => void }) {
  const label = "Performance documentation";
  const textareaRefs = useRef(new Map<string, HTMLTextAreaElement>());
  useLayoutEffect(() => {
    textareaRefs.current.forEach(resizeSummaryTextarea);
  }, [topics]);
  const updateTopic = (id: string, patch: Partial<SummaryTopic>) => onChange(topics.map(topic => topic.id === id ? { ...topic, ...patch } : topic));
  const moveTopic = (index: number, offset: number) => {
    const next = [...topics];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    onChange(next);
  };
  const applyFormat = (format: "bold" | "italic" | "underline" | "bullet" | "numbered", topicId: string) => {
    const topic = topics.find(candidate => candidate.id === topicId);
    if (!topic) return;
    const textarea = textareaRefs.current.get(topic.id);
    if (!textarea) return;
    const value = topic.body;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end);
    let replacement = selected;
    let selectionStart = start;
    let selectionEnd = end;

    if (format === "bold" || format === "italic" || format === "underline") {
      const marker = format === "bold" ? "**" : format === "underline" ? "<u>" : "_";
      const content = selected || `${format} text`;
      replacement = `${marker}${content}${format === "underline" ? "</u>" : marker}`;
      selectionStart = start + marker.length;
      selectionEnd = selectionStart + content.length;
    } else {
      if (!selected) {
        replacement = format === "bullet" ? "• " : "1. ";
      } else {
        replacement = selected.split("\n").map((line, index) => `${format === "bullet" ? "•" : `${index + 1}.`} ${line.replace(/^\s*(?:[-•]|\d+\.)\s*/, "")}`).join("\n");
      }
      selectionStart = start + replacement.length;
      selectionEnd = start + replacement.length;
    }

    updateTopic(topic.id, { body: `${value.slice(0, start)}${replacement}${value.slice(end)}` });
    window.requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(selectionStart, selectionEnd);
    });
  };

  const continueList = (event: ReactKeyboardEvent<HTMLTextAreaElement>, topic: SummaryTopic) => {
    if (event.key !== "Enter" || !event.shiftKey) return;
    const textarea = event.currentTarget;
    const value = topic.body;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    const currentLine = value.slice(lineStart, start);
    const bullet = currentLine.match(/^(\s*)•\s?/);
    const numbered = currentLine.match(/^(\s*)(\d+)\.\s?/);
    if (!bullet && !numbered) return;

    event.preventDefault();
    const continuation = bullet ? `\n${bullet[1]}• ` : `\n${numbered?.[1] ?? ""}${Number(numbered?.[2] ?? 0) + 1}. `;
    const nextCursor = start + continuation.length;
    updateTopic(topic.id, { body: `${value.slice(0, start)}${continuation}${value.slice(end)}` });
    window.requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(nextCursor, nextCursor);
    });
  };

  return <div className={ws.textAreaLabel}><span className={ws.textAreaHeader}><span>{label}</span><span className={ws.formatToolbar}>
    <button type="button" aria-label="Add summary topic" disabled={topics.length >= 100} onClick={() => {
      const id = crypto.randomUUID();
      onChange([...topics, { id, title: "New Topic", body: "" }]);
      window.requestAnimationFrame(() => textareaRefs.current.get(id)?.focus());
    }}><Plus aria-hidden="true" /></button>
  </span></span><div className={ws.summaryTopics}>{topics.map((topic, index) => <section key={topic.id} className={`${ws.summaryTopic} ${topic.id === "summary-default-good" || topic.title.trim().toLowerCase() === "good" ? ws.summaryTopicGood : topic.id === "summary-default-bad" || topic.title.trim().toLowerCase() === "bad" ? ws.summaryTopicBad : ""}`} aria-label={`Summary topic ${topic.title || "Untitled Topic"}`}>
    <div className={ws.summaryTopicHeader}><input aria-label={`Topic title ${index + 1}`} maxLength={200} value={topic.title} placeholder="Topic title" onChange={event => updateTopic(topic.id, { title: event.target.value })} /><span className={ws.topicFormatToolbar} role="toolbar" aria-label={`${topic.title || "Untitled Topic"} formatting`} onMouseDown={event => event.preventDefault()}>
      <button type="button" aria-label={`Bold ${topic.title || "Untitled Topic"}`} onClick={() => applyFormat("bold", topic.id)}><Bold aria-hidden="true" /></button>
      <button type="button" aria-label={`Italic ${topic.title || "Untitled Topic"}`} onClick={() => applyFormat("italic", topic.id)}><Italic aria-hidden="true" /></button>
      <button type="button" aria-label={`Underline ${topic.title || "Untitled Topic"}`} onClick={() => applyFormat("underline", topic.id)}><Underline aria-hidden="true" /></button>
      <button type="button" aria-label={`Bulleted list ${topic.title || "Untitled Topic"}`} onClick={() => applyFormat("bullet", topic.id)}><List aria-hidden="true" /></button>
      <button type="button" aria-label={`Numbered list ${topic.title || "Untitled Topic"}`} onClick={() => applyFormat("numbered", topic.id)}><ListOrdered aria-hidden="true" /></button>
    </span><div className={ws.summaryTopicActions}>
      <button type="button" aria-label={`Move ${topic.title || "Untitled Topic"} up`} disabled={index === 0} onClick={() => moveTopic(index, -1)}><ArrowUp aria-hidden="true" /></button>
      <button type="button" aria-label={`Move ${topic.title || "Untitled Topic"} down`} disabled={index === topics.length - 1} onClick={() => moveTopic(index, 1)}><ArrowDown aria-hidden="true" /></button>
      <button type="button" aria-label={`Remove topic ${topic.title || "Untitled Topic"}`} onClick={() => onChange(topics.filter(candidate => candidate.id !== topic.id))}><X aria-hidden="true" /></button>
    </div></div><textarea ref={element => { if (element) textareaRefs.current.set(topic.id, element); else textareaRefs.current.delete(topic.id); }} className={ws.notesArea} aria-label={`${topic.title || "Untitled Topic"} documentation`} value={topic.body} onChange={event => { resizeSummaryTextarea(event.currentTarget); updateTopic(topic.id, { body: event.target.value }); }} onKeyDown={event => continueList(event, topic)} placeholder="Add discussion notes…" />
  </section>)}{!topics.length ? <p>No topics yet. Use + to add a topic.</p> : null}</div></div>;
}

function summaryTopicsFromText(text: string): SummaryTopic[] {
  const source = text.trim();
  if (!source) return [];
  const headings = [...source.matchAll(/^##\s+(.+)\r?$/gm)];
  if (!headings.length) return [{ id: "previous-summary-general", title: "General Summary", body: source }];
  return headings.map((heading, index) => ({
    id: `previous-summary-${index}`,
    title: heading[1].trim(),
    body: source.slice((heading.index ?? 0) + heading[0].length, headings[index + 1]?.index ?? source.length).trim(),
  }));
}

function SummaryColumns({ children }: { children: ReactNode }) {
  const columnsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = columnsRef.current;
    if (!root) return;
    const panels = Array.from(root.children) as HTMLElement[];
    const topics = panels.map(panel => Array.from(panel.querySelectorAll<HTMLElement>(`.${ws.summaryTopic}`)));
    const align = () => {
      topics.flat().forEach(topic => { topic.style.minHeight = ""; });
      if (panels.length !== 2 || panels[0].offsetTop !== panels[1].offsetTop) return;
      for (let index = 0; index < Math.min(topics[0].length, topics[1].length); index += 1) {
        const pair = [topics[0][index], topics[1][index]];
        const height = Math.max(...pair.map(topic => topic.getBoundingClientRect().height));
        pair.forEach(topic => { topic.style.minHeight = `${height}px`; });
      }
    };
    align();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(align);
    observer.observe(root);
    topics.flat().forEach(topic => {
      const body = topic.querySelector("textarea, p");
      if (body) observer.observe(body);
    });
    return () => observer.disconnect();
  }, [children]);
  return <div ref={columnsRef} className={`${ws.twoColumn} ${ws.summaryColumns}`}>{children}</div>;
}

function ReadOnlySummaryTopics({ topics }: { topics: SummaryTopic[] }) {
  return <div className={ws.readOnlySummary}><span>Performance Documentation</span><div className={ws.summaryTopics}>
    {topics.map(topic => <section key={topic.id} className={`${ws.summaryTopic} ${topic.title.trim().toLowerCase() === "good" ? ws.summaryTopicGood : topic.title.trim().toLowerCase() === "bad" ? ws.summaryTopicBad : ""}`} aria-label={`Previous summary topic ${topic.title || "Untitled Topic"}`}>
      <div className={ws.summaryTopicHeader}><strong>{topic.title || "Untitled Topic"}</strong></div>
      <p className={ws.readOnlyTopicBody}>{topic.body || "No discussion notes."}</p>
    </section>)}
    {!topics.length ? <p className={ws.emptyPreviousSummary}>No previous week documentation yet.</p> : null}
  </div></div>;
}

function statusTone(status: string) {
  if (status === "Completed" || status === "Achieved" || status === "On Track") return styles.success;
  if (status === "Needs Review" || status === "At Risk") return styles.warning;
  if (status === "Missed") return styles.danger;
  return styles.info;
}

const DASHBOARD_VIEWS = ["dashboard", "products", "compare", "audit", "discovery", "keywords"] as const;
type DashboardView = typeof DASHBOARD_VIEWS[number];
const VIEW_KEY = "glassco.ppcDashboardView.v1";

export function PpcPerformanceDashboard({ initialToday, remoteSync, sharedSaveStatus, canEdit = true, workspaceActions }: { initialToday: string; remoteSync?: { version: number; keys: readonly string[] }; sharedSaveStatus?: SharedSaveStatus; canEdit?: boolean; workspaceActions?: ReactNode }) {
  const initialWeekStart = startOfWeekIso(initialToday);
  const initialMonthKey = initialToday.slice(0, 7);
  const [pipelineProducts, setPipelineProducts] = useState<DashboardProduct[]>([]);
  const [activeView, setActiveView] = useState<DashboardView>("products");
  // Reopen the tab you were on after a refresh (this device only). Restored after mount so server and first render match.
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (!active) return; try { const saved = localStorage.getItem(VIEW_KEY); if (saved && (DASHBOARD_VIEWS as readonly string[]).includes(saved)) setActiveView(saved as DashboardView); } catch { /* Storage is optional. */ } });
    return () => { active = false; };
  }, []);
  const chooseView = (view: DashboardView) => { setActiveView(view); try { localStorage.setItem(VIEW_KEY, view); } catch { /* Storage is optional. */ } };
  const [catalog, setCatalog] = useState<DashboardCatalogStore>(emptyDashboardCatalog);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState("");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedWeekStart, setSelectedWeekStart] = useState(initialWeekStart);
  const [selectedMonths, setSelectedMonths] = useState<string[]>([initialMonthKey]);
  const [draftSelectedMonths, setDraftSelectedMonths] = useState<string[]>([initialMonthKey]);
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [periodsCollapsed, setPeriodsCollapsed] = useState(false);
  const [manualEditorOpen,setManualEditorOpen]=useState(false);
  const [goalHistoryOpen, setGoalHistoryOpen] = useState(false);
  const [planningPopup, setPlanningPopup] = useState<"" | "goals" | "actions" | "summary" | "str" | "targets" | "untargeted" | "campaigns">("");
  const [budgetHistoryView, setBudgetHistoryView] = useState({ key: "", page: 1 });
  const [monthPickerYear, setMonthPickerYear] = useState(Number(initialToday.slice(0, 4)));
  const currentWeekStart = initialWeekStart;
  const [reports, setReports] = useState<Record<string, WeeklyPpcReport>>({});
  const [saveNotice, setSaveNotice] = useState("");
  const [performanceLoad, setPerformanceLoad] = useState<PerformanceLoadState>({ key: "", status: "idle", message: "", warnings: [] });
  const [performanceRefresh, setPerformanceRefresh] = useState(0);
  const [opportunityPpcClicks, setOpportunityPpcClicks] = useState<Record<string, number>>({});
  const [performanceCache, setPerformanceCache] = useState<PerformanceCache>({});
  const cacheRef = useRef<PerformanceCache>({});
  const [importOpen, setImportOpen] = useState(false);
  const [importHistory, setImportHistory] = useState<WeeklyImportHistoryEntry[]>([]);
  const [refreshAll, setRefreshAll] = useState<{ done: number; total: number; failed: number; message: string; finished?: boolean } | null>(null);
  const refreshRequest = useRef("");
  const budgetEditStartRef = useRef<{ key: string; value: number } | null>(null);
  const [cacheReady, setCacheReady] = useState(false);
  const [selectionReady, setSelectionReady] = useState(false);


  const loadProducts = useCallback(async (signal?: AbortSignal) => {
    setProductsLoading(true);
    setProductsError("");
    let nextProducts: DashboardProduct[] = [];
    let loaded = false;
    try {
      const response = await fetch(withPpcBasePath("/api/dashboard/products"), { headers: getPipelineAuthorizationHeader(), cache: "no-store", signal });
      const value: unknown = await response.json();
      if (!response.ok || !value || typeof value !== "object") throw new Error("Could not load Pipeline products.");
      const candidates = (value as { products?: unknown }).products;
      nextProducts = Array.isArray(candidates) ? candidates as DashboardProduct[] : [];
      setPipelineProducts(nextProducts);
      loaded = true;
    } catch (error) {
      if ((error as Error).name !== "AbortError") setProductsError(error instanceof Error ? error.message : "Could not load Pipeline products.");
    } finally {
      const storedCatalog = parseDashboardCatalogStore(dashboardStorage().getItem(PPC_DASHBOARD_CATALOG_STORAGE_KEY));
      const orderedProducts = orderDashboardProductsByTag(mergeDashboardProducts(nextProducts, storedCatalog), storedCatalog.tags);
      setSelectedProductId(current => (orderedProducts.some(product => product.id === current) || (!loaded && Boolean(current))) ? current : orderedProducts[0]?.id || "");
      setProductsLoading(false);
    }
  }, []);

  useEffect(() => {
    const storageTimer = window.setTimeout(() => {
      let savedSelection: string | null = null;
      try { savedSelection = window.localStorage.getItem(PPC_WORKSPACE_SELECTION_KEY); } catch { /* A blocked preference store must not prevent shared reports from loading. */ }
      const selection = parsePpcWorkspaceSelection(savedSelection, currentWeekStart);
      if (selection) {
        setSelectedProductId(selection.productId);
        setSelectedWeekStart(selection.weekStart);
        setSelectedMonths(includeCurrentReportingMonth(selection.selectedMonths,currentWeekStart));
        setDraftSelectedMonths(includeCurrentReportingMonth(selection.selectedMonths,currentWeekStart));
      }
      setSelectionReady(true);
      const storedCatalog = parseDashboardCatalogStore(dashboardStorage().getItem(PPC_DASHBOARD_CATALOG_STORAGE_KEY));
      setReports(parsePpcDashboardStore(dashboardStorage().getItem(PPC_DASHBOARD_STORAGE_KEY)).reports);
      setCatalog(storedCatalog);
      cacheRef.current = parsePerformanceCache(dashboardStorage().getItem(PPC_PERFORMANCE_CACHE_KEY));
      // Saved search term reports still supply PPC clicks for weeks whose own numbers lack them.
      setOpportunityPpcClicks(Object.fromEntries(Object.values(parseUntargetedOpportunityCache(dashboardStorage().getItem(PPC_UNTARGETED_OPPORTUNITIES_CACHE_KEY)))
        .flatMap(saved => saved.ppcClicks == null ? [] : [[performanceCacheKey(saved.asin, saved.period.startDate), saved.ppcClicks]])));
      setPerformanceCache(cacheRef.current);
      setCacheReady(true);
    }, 0);
    const controller = new AbortController();
    const productTimer = window.setTimeout(() => void loadProducts(controller.signal), 0);
    return () => { window.clearTimeout(storageTimer); window.clearTimeout(productTimer); controller.abort(); };
  }, [loadProducts, currentWeekStart]);

  useEffect(() => {
    if (!remoteSync?.version) return;
    const timer = window.setTimeout(() => {
      const keys = new Set(remoteSync.keys);
      if (keys.has(PPC_DASHBOARD_STORAGE_KEY)) setReports(parsePpcDashboardStore(dashboardStorage().getItem(PPC_DASHBOARD_STORAGE_KEY)).reports);
      if (keys.has(PPC_DASHBOARD_CATALOG_STORAGE_KEY)) {
        const nextCatalog = parseDashboardCatalogStore(dashboardStorage().getItem(PPC_DASHBOARD_CATALOG_STORAGE_KEY));
        const orderedProducts = orderDashboardProductsByTag(mergeDashboardProducts(pipelineProducts, nextCatalog), nextCatalog.tags);
        setCatalog(nextCatalog);
        setSelectedProductId(current => orderedProducts.some(product => product.id === current) ? current : orderedProducts[0]?.id ?? "");
      }
      if (keys.has(PPC_PERFORMANCE_CACHE_KEY)) {
        cacheRef.current = parsePerformanceCache(dashboardStorage().getItem(PPC_PERFORMANCE_CACHE_KEY));
        setPerformanceCache(cacheRef.current);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pipelineProducts, remoteSync]);

  useEffect(() => {
    if (!monthPickerOpen && !goalHistoryOpen && !planningPopup) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Goal History opens on top of the Goals popup, so Escape closes it first.
      if (!monthPickerOpen && !goalHistoryOpen) setPlanningPopup("");
      setMonthPickerOpen(false);
      setGoalHistoryOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [goalHistoryOpen, monthPickerOpen, planningPopup]);

  const products = useMemo(() => orderDashboardProductsByTag(mergeDashboardProducts(pipelineProducts, catalog), catalog.tags), [catalog, pipelineProducts]);
  const weekStarts = useMemo(() => getSelectedMonthWeekStarts(selectedMonths, currentWeekStart), [currentWeekStart, selectedMonths]);
  const reportingMonthLabel = useMemo(() => formatReportingMonthRange(weekStarts), [weekStarts]);
  const activeWeekStart = weekStarts.includes(selectedWeekStart) ? selectedWeekStart : weekStarts[0] ?? selectedWeekStart;
  useEffect(() => {
    if (!selectionReady || !selectedProductId) return;
    try {
      window.localStorage.setItem(PPC_WORKSPACE_SELECTION_KEY, serializePpcWorkspaceSelection({
        productId: selectedProductId, weekStart: activeWeekStart, selectedMonths,
      }));
    } catch { /* The shared report remains authoritative even if this view preference cannot be saved. */ }
  }, [selectionReady, selectedProductId, activeWeekStart, selectedMonths]);
  const performanceWeekStarts = useMemo(() => Array.from({ length: 6 }, (_, index) => addDaysIso(activeWeekStart, (index - 5) * 7)), [activeWeekStart]);
  const selectedProduct = products.find(product => product.id === selectedProductId) ?? null;
  const selectedKey = selectedProductId && activeWeekStart ? reportKey(selectedProductId, activeWeekStart) : "";
  const selectedAsin = selectedProduct?.asin?.trim() || "";
  const snapshotKey = performanceCacheKey(selectedAsin, activeWeekStart);
  const cachedPerformance = withSearchTermPpcClicks(performanceCache[snapshotKey], opportunityPpcClicks[snapshotKey]);
  const manualMode=manualForAsin(reports[selectedKey],selectedAsin);
  // A week that has already ended counts as final, whether its numbers were entered manually or synced before the week was over.
  const weekEnded = (weekStart: string) => addDaysIso(weekStart, 6) < initialToday;
  const manualDataState = (manualReport: WeeklyPpcReport, weekStart: string): GoalDataState => weekEnded(weekStart) ? "Final" : manualReport.manualPerformance!.dataState;
  const goalDataState: GoalDataState | null = manualMode ? manualDataState(reports[selectedKey], activeWeekStart) : cachedPerformance
    ? weekEnded(activeWeekStart) || cachedPerformance.endDate >= addDaysIso(activeWeekStart, 6) ? "Final" : "Partial"
    : null;
  const previousWeekStart = addDaysIso(activeWeekStart, -7);
  const previousDraft = selectedProductId && activeWeekStart ? reports[reportKey(selectedProductId, previousWeekStart)] ?? null : null;
  const previousSnapshotKey = performanceCacheKey(selectedAsin, previousWeekStart);
  const previousSnapshot = withSearchTermPpcClicks(performanceCache[previousSnapshotKey], opportunityPpcClicks[previousSnapshotKey]);
  const previousReport = resolveWeeklyPerformance(previousDraft ?? (previousSnapshot && selectedProductId ? createWeeklyPpcReport(selectedProductId,previousWeekStart) : null),previousSnapshot,selectedAsin);
  const inheritedWeeklyBudget = selectedProductId ? latestWeeklyBudget(reports, selectedProductId, activeWeekStart) : undefined;
  const savedReport = selectedKey
    ? reports[selectedKey]
      ? withInheritedWeeklyBudget(reports[selectedKey], inheritedWeeklyBudget)
      : createWeeklyPpcReport(selectedProductId, activeWeekStart, previousReport, inheritedWeeklyBudget)
    : null;
  const report = resolveWeeklyPerformance(savedReport,cachedPerformance,selectedAsin);
  const saveMessage = saveNotice ? saveNotice
    : !canEdit ? "View-only access"
    : sharedSaveStatus?.error ? sharedSaveStatus.error
    : sharedSaveStatus?.recoveryError ? sharedSaveStatus.recoveryError
    : sharedSaveStatus?.pending ? "Saving online…"
    : report?.updatedAt ? sharedSaveStatus ? "Saved online" : "Saved locally" : "Changes save automatically";
  const performanceColumns: WeeklyTableColumn[] = performanceWeekStarts.map(weekStart => {
    const cacheKey = performanceCacheKey(selectedAsin, weekStart);
    const snapshot = withSearchTermPpcClicks(performanceCache[cacheKey], opportunityPpcClicks[cacheKey]);
    const storedReport = selectedProductId ? reports[reportKey(selectedProductId, weekStart)] ?? null : null;
    const columnReport = weekStart===activeWeekStart ? report : resolveWeeklyPerformance(storedReport ?? (snapshot && selectedProductId ? createWeeklyPpcReport(selectedProductId,weekStart) : null),snapshot,selectedAsin);
    return { weekStart, report: columnReport, source: manualForAsin(columnReport,selectedAsin) ? "Manual" : undefined, dataState: manualForAsin(columnReport,selectedAsin) ? manualDataState(columnReport!, weekStart) : snapshot ? weekEnded(weekStart) || snapshot.endDate >= addDaysIso(weekStart,6) ? "Final" : "Partial" : null };
  });
  const previousSummaryText = report?.previousWeekResult || previousReport?.previousWeekResult || previousReport?.notes || "";
  const previousSummaryTopics = previousReport?.summaryTopics ?? summaryTopicsFromText(previousSummaryText);
  // Budget changes are saved per week; show this week's together with every earlier week's, newest first.
  const productBudgetHistory = useMemo(() => {
    if (!report) return [];
    const earlier = Object.values(reports).filter(candidate => candidate.productId === report.productId && candidate.weekStart < report.weekStart);
    const changes = [report, ...earlier].flatMap(candidate => candidate.budgetHistory.map(change => ({ ...change, weekStart: candidate.weekStart })));
    return changes.filter((change, index) => changes.findIndex(other => other.id === change.id) === index).sort((first, second) => second.changedAt.localeCompare(first.changedAt));
  }, [report, reports]);
  const budgetHistoryPageCount = Math.max(1, Math.ceil(productBudgetHistory.length / BUDGET_HISTORY_PAGE_SIZE));
  const budgetHistoryPage = budgetHistoryView.key === selectedKey ? Math.min(budgetHistoryView.page, budgetHistoryPageCount) : 1;
  const visibleBudgetHistory = productBudgetHistory.slice((budgetHistoryPage - 1) * BUDGET_HISTORY_PAGE_SIZE, budgetHistoryPage * BUDGET_HISTORY_PAGE_SIZE);
  const productGoalHistory = useMemo(() => Object.values(reports)
    .filter(candidate => candidate.productId === selectedProductId)
    .flatMap(candidate => candidate.goalHistory.map(goal => ({ ...goal, weekStart: candidate.weekStart })))
    .sort((first, second) => second.resolvedAt.localeCompare(first.resolvedAt)), [reports, selectedProductId]);
  const productGoalChanges = useMemo(() => Object.values(reports)
    .filter(candidate => candidate.productId === selectedProductId)
    .flatMap(candidate => (candidate.goalChanges ?? []).map(change => ({ ...change, weekStart: candidate.weekStart })))
    .sort((first, second) => second.changedAt.localeCompare(first.changedAt)), [reports, selectedProductId]);
  const basePerformanceLoad: PerformanceLoadState = !selectedKey
    ? { key: "", status: "idle", message: "", warnings: [] }
    : !selectedAsin
      ? { key: selectedKey, status: "idle", message: "Add an ASIN to retrieve Scale Insights performance.", warnings: [] }
      : performanceLoad.key === snapshotKey
        ? performanceLoad
        : cachedPerformance
          ? { key: snapshotKey, status: "ready", message: `Saved Scale Insights data through ${cachedPerformance.freshness.salesDataThrough || cachedPerformance.endDate}. Refresh to update.`, warnings: cachedPerformance.warnings }
        : { key: selectedKey, status: "idle", message: "No numbers saved for this week. Import the week's files to fill it.", warnings: [] };
  const displayedPerformanceLoad: PerformanceLoadState = manualMode ? {key:snapshotKey,status:"ready",message:`Manual metrics · ${goalDataState}`,warnings:[]} : cachedPerformance?.metrics.ppcClicks != null
    ? { ...basePerformanceLoad, warnings: basePerformanceLoad.warnings.filter(warning => warning !== MISSING_PPC_CLICKS_WARNING) }
    : basePerformanceLoad;
  const weeklyTableRef = useRef<HTMLElement>(null);
  const tableShownFor = useRef("");
  const tableReady = activeView === "products" && !!report;
  // Opening a product's performance (or returning to the tab) lands on the Six-Week Metrics table, once per visit.
  useEffect(() => {
    if (!tableReady) { tableShownFor.current = ""; return; }
    if (!selectedProductId || tableShownFor.current === selectedProductId) return;
    tableShownFor.current = selectedProductId;
    weeklyTableRef.current?.scrollIntoView?.({ block: "start" });
  }, [tableReady, selectedProductId]);
  const importedMetricsLocked = true; // Source metrics are saved atomically through the manual-entry dialog.
  const budgetUsage = report ? percentage(report.spend, report.weeklyBudget) : 0;
  const budgetBalance = report ? report.weeklyBudget - report.spend : 0;
  const isOverspent = budgetBalance < 0;
  const activeWeekEnd = addDaysIso(activeWeekStart, 6);
  const elapsedBudgetDays = initialToday < activeWeekStart ? 0 : initialToday > activeWeekEnd ? 7
    : Math.min(7, Math.max(1, Math.round((Date.parse(`${initialToday}T00:00:00Z`) - Date.parse(`${activeWeekStart}T00:00:00Z`)) / 86_400_000) + 1));
  const dailySpendAverage = elapsedBudgetDays && report ? report.spend / elapsedBudgetDays : 0;

  /** Saves product-weeks to the shared performance cache in one write; returns a warning when browser storage failed. */
  const savePerformanceSnapshot = (...performances: ScaleInsightsWeeklyPerformance[]) => {
    const nextCache = { ...cacheRef.current, ...Object.fromEntries(performances.map(performance => [performanceCacheKey(performance.asin, performance.startDate), performance])) };
    cacheRef.current = nextCache;
    setPerformanceCache(nextCache);
    try {
      dashboardStorage().setItem(PPC_PERFORMANCE_CACHE_KEY, JSON.stringify({ version: 1, entries: nextCache }));
      return "";
    } catch { return "This browser could not save these metrics. They will be lost when you close or reload the page."; }
  };

  // Fills every product's selected week from exported CSVs, using no Scale Insights requests.
  const importWeek = async (files: File[], weekStart: string, progress: (step: WeeklyImportProgress) => void, sbReport?: File | null): Promise<WeeklyImportOutcome> => {
    const step = async (percent: number, label: string) => { progress({ percent, label }); await new Promise(resolve => setTimeout(resolve, 0)); };
    const texts: { name: string; text: string }[] = [];
    let notice = "";
    // Sponsored Brands needs the bulk file's SB campaigns and the SB report's per-product sales together.
    let sbRows: string[][] | undefined;
    const importNotes: string[] = [];
    let untargeted: BulkUntargetedWeek | undefined;
    if (sbReport) {
      await step(5, `Reading ${sbReport.name}…`);
      sbRows = (await readAuditFile(sbReport)).map(sheet => sheet.rows).find(isSbPurchasedProductReport);
      if (!sbRows) throw new Error(`${sbReport.name} is not a Sponsored Brands Purchased product report. In Amazon Ads, run the Sponsored Brands "Purchased product" report for the chosen week.`);
      if (!files.some(file => /\.xlsx$/i.test(file.name))) throw new Error("The SB Report needs the Amazon bulk file for the same week in PPC Report: SB spend comes from it.");
    }
    for (const [index, file] of files.entries()) {
      await step(Math.round(10 + 40 * index / files.length), `Reading ${file.name}…`);
      if (!/\.xlsx$/i.test(file.name)) { texts.push({ name: file.name, text: await file.text() }); continue; }
      // Amazon bulk file: one total per row for its whole date range, so the range has to be the chosen week.
      const bulk = await importAuditReport({ kind: "ppc", file, today: initialToday });
      if (bulk.kind !== "ppc") throw new Error(`${file.name} is not an Amazon bulk file.`);
      // A renamed file carries no dates; then the chosen week is trusted.
      if (bulk.period && (bulk.period.start !== weekStart || bulk.period.end > addDaysIso(weekStart, 6))) throw new Error(`${file.name} covers ${bulk.period.start} to ${bulk.period.end}, but the chosen week is ${weekStart} to ${addDaysIso(weekStart, 6)}. Export the bulk file for exactly that week, or pick the matching week above.`);
      const untargetedRows = untargetedSalesFromBulk(bulk.ads, products.map(product => product.asin).filter(Boolean));
      if (untargetedRows) untargeted = { weekStart, endDate: bulk.period?.end ?? addDaysIso(weekStart, 6), file: file.name, dataAsOf: bulk.generatedAt ?? new Date().toISOString(), ...untargetedRows };
      else importNotes.push("This bulk file has no Sponsored Products search terms, so Untargeted was not updated. Include search term data when you export it.");
      let csv = bulkAdsToProductStatsCsv(bulk.ads);
      if (sbRows && sbReport) {
        await step(Math.round(10 + 40 * index / files.length), "Splitting Sponsored Brands per product…");
        const sb = sbAdsByAsin(await readAuditFile(file), sbRows, sbReport.name);
        csv = [csv, ...sb.lines].join("\n");
        importNotes.push(...sb.notes);
      }
      texts.push({ name: sbReport && sbRows ? `${file.name} + ${sbReport.name}` : file.name, text: csv });
      // The file is a snapshot, usually taken before Amazon has finished crediting the week's ad sales.
      // Say so, with the file's age, so a gap to the Ads console is expected instead of looking like an import error.
      // Sponsored Brands keeps crediting sales for 14 days.
      const settled = adSalesSettledOn(weekStart, sbRows ? 14 : 7);
      const generated = bulk.generatedAt && bulk.generatedAt.slice(0, 10) >= weekStart && Date.parse(bulk.generatedAt) <= Date.now() + 86_400_000 ? bulk.generatedAt : "";
      if ((generated ? generated.slice(0, 10) : initialToday) < settled) {
        const settledLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${settled}T00:00:00Z`));
        const asOf = generated ? ` This file holds Amazon's numbers as of ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(generated))}, so the Ads console may already show more.` : "";
        notice = `PPC sales and orders for this week are not final yet. Amazon keeps adding ad sales for 7 days after a click (14 for Sponsored Brands and Display), so the week settles on ${settledLabel}.${asOf} Import a fresh bulk file on or after ${settledLabel} for final numbers.`;
      }
    }
    await step(60, "Matching ASINs to products…");
    const { snapshots, missing } = importWeeklyPerformanceCsv(texts, products.map(product => product.asin).filter(Boolean), weekStart, asin => cacheRef.current[performanceCacheKey(asin, weekStart)]);
    await step(80, `Saving ${snapshots.length} products…`);
    let warning = savePerformanceSnapshot(...snapshots);
    if (untargeted) try {
      const weeks = withBulkUntargetedWeek(parseBulkUntargetedStore(dashboardStorage().getItem(PPC_BULK_UNTARGETED_KEY)), untargeted);
      dashboardStorage().setItem(PPC_BULK_UNTARGETED_KEY, JSON.stringify({ version: 1, entries: weeks }));
    } catch { warning = [warning, "The Untargeted report could not be saved."].filter(Boolean).join(" "); }
    const history = withWeeklyImportHistoryEntry(parseWeeklyImportHistory(dashboardStorage().getItem(PPC_WEEKLY_IMPORT_HISTORY_KEY)), {
      id: crypto.randomUUID(), importedAt: new Date().toISOString(), weekStart, files: texts.map(file => file.name),
      products: snapshots.length, missing: missing.length, by: readStoredPipelineSession()?.name || "Unknown user",
    });
    dashboardStorage().setItem(PPC_WEEKLY_IMPORT_HISTORY_KEY, JSON.stringify({ version: 1, entries: history }));
    setImportHistory(Object.values(history));
    progress({ percent: 100, label: "Completed" });
    return { products: snapshots.length, missing: missing.length, warning, notice: [...importNotes, notice].filter(Boolean).join(" ") };
  };
  // Takes one uploaded report's numbers out of a week. Other reports, other weeks and manually entered numbers stay.
  const deleteWeekReport = (weekStart: string, report: "ppc" | "business") => {
    const history = parseWeeklyImportHistory(dashboardStorage().getItem(PPC_WEEKLY_IMPORT_HISTORY_KEY));
    const saved = savedWeekFiles(Object.values(cacheRef.current), Object.values(history), weekStart);
    const names = (report === "ppc" ? [saved.ppc, saved.sb] : [saved.business]).flatMap(file => file ? [file.name] : []);
    const { updated, removed } = withoutWeeklyReport(Object.values(cacheRef.current), weekStart, report);
    const next = { ...cacheRef.current };
    for (const snapshot of updated) next[performanceCacheKey(snapshot.asin, weekStart)] = snapshot;
    for (const snapshot of removed) delete next[performanceCacheKey(snapshot.asin, weekStart)];
    // Saved first: if storage refuses, the numbers on screen stay as they were.
    dashboardStorage().setItem(PPC_PERFORMANCE_CACHE_KEY, JSON.stringify({ version: 1, entries: next }));
    cacheRef.current = next;
    setPerformanceCache(next);
    if (report === "ppc") {
      const weeks = parseBulkUntargetedStore(dashboardStorage().getItem(PPC_BULK_UNTARGETED_KEY));
      if (weeks[weekStart]) {
        delete weeks[weekStart];
        dashboardStorage().setItem(PPC_BULK_UNTARGETED_KEY, JSON.stringify({ version: 1, entries: weeks }));
      }
    }
    // The history keeps a line for the deletion, so the team can see who removed the numbers.
    const entries = withWeeklyImportHistoryEntry(history, {
      id: crypto.randomUUID(), importedAt: new Date().toISOString(), weekStart, files: names.map(name => `Deleted: ${name}`),
      products: updated.length + removed.length, missing: 0, by: readStoredPipelineSession()?.name || "Unknown user",
    });
    dashboardStorage().setItem(PPC_WEEKLY_IMPORT_HISTORY_KEY, JSON.stringify({ version: 1, entries }));
    setImportHistory(Object.values(entries));
  };
  const openImport = () => {
    setImportHistory(Object.values(parseWeeklyImportHistory(dashboardStorage().getItem(PPC_WEEKLY_IMPORT_HISTORY_KEY))).sort((a, b) => b.importedAt.localeCompare(a.importedAt)));
    setImportOpen(true);
  };

  // Prefetches every product's selected week (plus any missing visible weeks) so switching products is instant.
  const refreshAllProducts = async () => {
    const asins = [...new Set(products.map(product => product.asin.trim().toUpperCase()).filter(asin => /^[A-Z0-9]{10}$/.test(asin)))];
    const weeks = [...new Set([activeWeekStart, ...performanceWeekStarts, ...weekStarts])];
    const jobs = asins.flatMap(asin => weeks.filter(weekStart => weekStart === activeWeekStart || performanceSnapshotNeedsMetricsUpgrade(cacheRef.current[performanceCacheKey(asin, weekStart)])).map(weekStart => ({ asin, weekStart })));
    let next = 0, done = 0, failed = 0, failedInRow = 0, stopMessage = "";
    setRefreshAll({ done, total: jobs.length, failed, message: "" });
    const worker = async () => {
      while (!stopMessage) {
        const job = jobs[next++];
        if (!job) return;
        try {
          const result = await fetchWeeklyPerformance(job.asin, job.weekStart);
          if ("authorizationUrl" in result) { stopMessage = "Connect Scale Insights first, then refresh again."; return; }
          savePerformanceSnapshot(result.performance);
          failedInRow = 0;
        } catch {
          failed += 1;
          // Repeated failures usually mean the Scale Insights request limit was reached; stop instead of burning more requests.
          if (++failedInRow >= 3) stopMessage = "Stopped after repeated Scale Insights errors (often the request limit). Saved products are still updated.";
        }
        done += 1;
        setRefreshAll({ done, total: jobs.length, failed, message: "" });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PERFORMANCE_BACKFILL_CONCURRENCY, jobs.length) }, worker));
    setRefreshAll({ done, total: jobs.length, failed, message: stopMessage || (failed ? `${failed} product-weeks could not be refreshed.` : `All ${asins.length} products refreshed.`), finished: true });
  };

  useEffect(() => {
    if (!cacheReady || !selectedKey || !selectedAsin || manualMode) return;
    const controller = new AbortController();
    const requestTimer = window.setTimeout(() => {
      const forceActiveRefresh = refreshRequest.current === snapshotKey;
      if (forceActiveRefresh) refreshRequest.current = "";

      const activeCached = cacheRef.current[snapshotKey];
      // A week with no saved numbers stays empty until it is imported; only saved weeks in an old format are refreshed without being asked.
      const activeCacheNeedsUpgrade = !!activeCached && performanceSnapshotNeedsMetricsUpgrade(activeCached);
      if (activeCached && !forceActiveRefresh && !activeCacheNeedsUpgrade) {
        setPerformanceLoad({ key: snapshotKey, status: "ready", message: `Saved Scale Insights data through ${activeCached.freshness.salesDataThrough || activeCached.endDate}. Refresh to update.`, warnings: activeCached.warnings });
      } else if (!activeCached && !forceActiveRefresh) {
        setPerformanceLoad({ key: snapshotKey, status: "idle", message: "No numbers saved for this week. Import the week's files to fill it.", warnings: [] });
      } else {
        setPerformanceLoad({ key: snapshotKey, status: "loading", message: activeCacheNeedsUpgrade ? "Updating saved weeks with traffic metrics…" : "Retrieving Scale Insights performance…", warnings: [] });
      }

      const orderedWeeks = [...new Set([activeWeekStart, ...performanceWeekStarts, ...weekStarts])];
      const pendingWeeks = orderedWeeks.filter(weekStart => {
        const key = performanceCacheKey(selectedAsin, weekStart);
        const snapshot = cacheRef.current[key];
        return (weekStart === activeWeekStart && forceActiveRefresh) || (!!snapshot && performanceSnapshotNeedsMetricsUpgrade(snapshot));
      });
      let nextWeekIndex = 0;

      const fetchNextWeek = async () => {
        while (!controller.signal.aborted) {
          const weekStart = pendingWeeks[nextWeekIndex];
          nextWeekIndex += 1;
          if (!weekStart) return;
          const isActiveWeek = weekStart === activeWeekStart;

          try {
            const result = await fetchWeeklyPerformance(selectedAsin, weekStart, controller.signal);
            if (controller.signal.aborted) return;
            if ("authorizationUrl" in result) {
              if (isActiveWeek) {
                setPerformanceLoad({
                  key: snapshotKey,
                  status: "authorization",
                  message: "Connect Scale Insights once to retrieve weekly performance.",
                  warnings: [],
                  authorizationUrl: result.authorizationUrl,
                });
              }
              continue;
            }
            const { performance } = result;

            if (isActiveWeek) {
              setReports(current => {
                const currentReport = current[selectedKey] ?? createWeeklyPpcReport(
                  selectedProductId,
                  activeWeekStart,
                  current[reportKey(selectedProductId, addDaysIso(activeWeekStart, -7))],
                  latestWeeklyBudget(current, selectedProductId, activeWeekStart),
                );
                if(manualForAsin(currentReport,selectedAsin))return current;
                return { ...current, [selectedKey]: withCalculatedPerformance({ ...currentReport, ...performance.metrics, ppcClicks: performance.metrics.ppcClicks }) };
              });
            }

            const storageWarning = savePerformanceSnapshot(performance);

            if (isActiveWeek) {
              const through = performance.freshness.salesDataThrough || performance.endDate;
              setPerformanceLoad({ key: snapshotKey, status: "ready", message: `Scale Insights synced through ${through}.`, warnings: [...performance.warnings, ...(storageWarning ? [storageWarning] : [])] });
            }
          } catch (error) {
            if (isActiveWeek && !controller.signal.aborted && (error as Error).name !== "AbortError") {
              setPerformanceLoad({ key: snapshotKey, status: "error", message: error instanceof Error ? error.message : "Scale Insights performance is unavailable.", warnings: cacheRef.current[snapshotKey] ? ["Refresh failed. Previously saved metrics are still displayed."] : [] });
            }
          }
        }
      };

      if (pendingWeeks.length) {
        const workerCount = Math.min(PERFORMANCE_BACKFILL_CONCURRENCY, pendingWeeks.length);
        void Promise.all(Array.from({ length: workerCount }, () => fetchNextWeek()));
      }
    }, 0);
    return () => { window.clearTimeout(requestTimer); controller.abort(); };
  }, [activeWeekStart, cacheReady, manualMode, performanceRefresh, performanceWeekStarts, selectedAsin, selectedKey, selectedProductId, snapshotKey, weekStarts]);

  const replaceReport = (nextReport: WeeklyPpcReport) => {
    if (!selectedKey) return;
    if (!canEdit) { setSaveNotice("View-only access. Changes were not saved."); return; }
    const savedReport = { ...nextReport, updatedAt: new Date().toISOString() };
    try {
      const storedReports = parsePpcDashboardStore(dashboardStorage().getItem(PPC_DASHBOARD_STORAGE_KEY)).reports;
      dashboardStorage().setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({
        version: 1, reports: { ...storedReports, [selectedKey]: savedReport },
      }));
      setReports(parsePpcDashboardStore(dashboardStorage().getItem(PPC_DASHBOARD_STORAGE_KEY)).reports);
      setSaveNotice("");
    } catch {
      setReports(current => ({ ...current, [selectedKey]: savedReport }));
      setSaveNotice("Could not queue this edit online. Keep this tab open and try again.");
    }
  };
  const patchReport = (patch: Partial<WeeklyPpcReport>) => { if (report) replaceReport(withCalculatedPerformance({ ...report, ...patch })); };
  const selectProduct = (productId: string) => { setManualEditorOpen(false); setSelectedProductId(productId); setSaveNotice(""); };
  const selectWeek = (weekStart: string) => { setManualEditorOpen(false); setSelectedWeekStart(weekStart); setSaveNotice(""); };
  const commitSelectedMonths = (monthKeys: string[]) => {
    const nextMonths = [...new Set(monthKeys)].sort();
    const nextWeekStarts = getSelectedMonthWeekStarts(nextMonths, currentWeekStart);
    setSelectedMonths(nextMonths);
    setSelectedWeekStart(current => nextWeekStarts.includes(current) ? current : nextWeekStarts[0] ?? current);
  };
  const shiftReportingMonths = (months: number) => commitSelectedMonths(selectedMonths.map(monthKey => addMonthsIso(`${monthKey}-01`, months).slice(0, 7)));
  const openMonthPicker = () => {
    setMonthPickerYear(Number(selectedMonths.at(-1)?.slice(0, 4) || initialToday.slice(0, 4)));
    setDraftSelectedMonths(selectedMonths);
    setMonthPickerOpen(true);
  };
  const toggleDraftMonth = (monthIndex: number) => {
    const monthKey = `${monthPickerYear}-${String(monthIndex + 1).padStart(2, "0")}`;
    setDraftSelectedMonths(current => current.includes(monthKey) ? current.filter(candidate => candidate !== monthKey) : [...current, monthKey].sort());
  };
  const selectPickerYear = () => setDraftSelectedMonths(current => [...new Set([
    ...current,
    ...MONTH_NAMES.map((_, monthIndex) => `${monthPickerYear}-${String(monthIndex + 1).padStart(2, "0")}`),
  ])].sort());
  const applySelectedMonths = () => {
    if (!draftSelectedMonths.length) return;
    commitSelectedMonths(draftSelectedMonths);
    setMonthPickerOpen(false);
  };

  const finishBudgetEdit = (rawValue: string) => {
    if (!report || !selectedKey) return;
    const to = numericValue(rawValue);
    const from = budgetEditStartRef.current?.key === selectedKey ? budgetEditStartRef.current.value : report.weeklyBudget;
    budgetEditStartRef.current = null;
    if (from === to) return;
    const suffix = crypto.randomUUID();
    patchReport({
      weeklyBudget: to,
      dailyBudget: dailyLimitFromWeekly(to),
      budgetHistory: [{ id: `budget-change-${suffix}`, changedAt: new Date().toISOString(), from, to }, ...report.budgetHistory].slice(0, 100),
    });
    setBudgetHistoryView({ key: selectedKey, page: 1 });
  };

  const persistCatalog = (nextCatalog: DashboardCatalogStore) => {
    try {
      dashboardStorage().setItem(PPC_DASHBOARD_CATALOG_STORAGE_KEY, JSON.stringify(nextCatalog));
      setCatalog(nextCatalog);
      return "";
    } catch {
      return "This browser could not save the product catalog. Remove a large image or free browser storage and try again.";
    }
  };
  const createTag = (name: string) => {
    const existing = catalog.tags.find(tag => tag.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (existing) return { id: existing.id, error: "" };
    const suffix = typeof crypto.randomUUID === "function" ? crypto.randomUUID().slice(0, 8) : String(Date.now());
    const tag = { id: createDashboardTagId(name, suffix), name: name.trim().slice(0, 40) };
    const error = persistCatalog({ ...catalog, tags: [...catalog.tags, tag] });
    return { id: error ? "" : tag.id, error };
  };
  const saveProduct = (value: ProductFormValue) => {
    if (!value.id) {
      const suffix = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const product: DashboardCatalogProduct = { id: `dashboard-${suffix}`, source: "dashboard", stageId: "dashboard", status: "Active", name: value.name, asin: value.asin, sku: value.sku, tagId: value.tagId, imageDataUrl: value.imageDataUrl };
      const error = persistCatalog({ ...catalog, customProducts: [product, ...catalog.customProducts], productOrderIds: [product.id, ...products.map(existing => existing.id)] });
      if (error) return error;
      selectProduct(product.id);
      return "";
    }
    if (value.source === "dashboard") {
      return persistCatalog({ ...catalog, customProducts: catalog.customProducts.map(product => product.id === value.id ? { ...product, name: value.name, asin: value.asin, sku: value.sku, tagId: value.tagId, imageDataUrl: value.imageDataUrl } : product) });
    }
    return persistCatalog({ ...catalog, productOverrides: { ...catalog.productOverrides, [value.id]: { name: value.name, asin: value.asin, sku: value.sku, tagId: value.tagId, imageDataUrl: value.imageDataUrl } } });
  };
  const deleteProduct = (product: ManagedDashboardProduct) => {
    const nextCatalog = product.source === "dashboard"
      ? { ...catalog, customProducts: catalog.customProducts.filter(candidate => candidate.id !== product.id) }
      : { ...catalog, hiddenPipelineProductIds: [...new Set([...catalog.hiddenPipelineProductIds, product.id])] };
    persistCatalog(nextCatalog);
    if (selectedProductId === product.id) selectProduct(products.find(candidate => candidate.id !== product.id)?.id ?? "");
  };
  const reorderProducts = (sourceId: string, targetId: string, visibleIds: string[]) => persistCatalog({
    ...catalog,
    productOrderIds: reorderVisibleProducts(products.map(product => product.id), visibleIds, sourceId, targetId),
  });

  const updateGoal = (goalId: string, patch: Partial<WeeklyGoal>) => {
    if (report) patchReport({ goals: report.goals.map(goal => goal.id === goalId ? { ...goal, ...patch } : goal) });
  };
  // Target edits and removals are logged so the Goals panel can show how goals changed over time.
  const goalChangeEntry = (goal: WeeklyGoal, kind: "target" | "removed", from: string) => ({
    id: `goal-change-${crypto.randomUUID()}`, changedAt: new Date().toISOString(), goal: goal.metric ? weeklyGoalLabel(goal.metric) : goal.title, kind,
    from: formatWeeklyGoalTarget({ ...goal, target: from }), to: kind === "removed" ? "" : formatWeeklyGoalTarget(goal),
  });
  const logGoalTargetChange = (goalId: string, from: string) => {
    const goal = report?.goals.find(candidate => candidate.id === goalId);
    if (report && goal) patchReport({ goalChanges: [goalChangeEntry(goal, "target", from), ...(report.goalChanges ?? [])].slice(0, 100) });
  };
  const addGoal = () => {
    if (!report) return;
    patchReport({ goals: [...report.goals, { id: `goal-${crypto.randomUUID()}`, title: "Choose goal", target: "", actual: "", status: "On Track" }] });
  };
  const resolveGoal = (goalId: string, status: GoalOutcome) => {
    if (!report) return;
    const goal = report.goals.find(candidate => candidate.id === goalId);
    if (!goal) return;
    const actual = goalDataState ? formatWeeklyGoalValue(goal, weeklyGoalActualValue(goal, report)) : "";
    patchReport({
      goals: report.goals.filter(candidate => candidate.id !== goalId),
      goalHistory: [{ ...goal, actual, status, resolvedAt: new Date().toISOString(), ...(goalDataState ? { dataState: goalDataState } : {}) }, ...report.goalHistory].slice(0, 100),
    });
  };
  const removeGoal = (goalId: string) => {
    if (!report) return;
    const goal = report.goals.find(candidate => candidate.id === goalId);
    // An untouched "Choose goal" row was never a goal, so removing it is not logged.
    const logged = goal && (goal.metric || goal.custom) ? [goalChangeEntry(goal, "removed", goal.target)] : [];
    patchReport({ goals: report.goals.filter(candidate => candidate.id !== goalId), deletedGoalIds: [...new Set([...(report.deletedGoalIds ?? []), goalId])], ...(logged.length ? { goalChanges: [...logged, ...(report.goalChanges ?? [])].slice(0, 100) } : {}) });
  };
  const updateAction = (actionId: string, patch: Partial<ActionItem>) => {
    if (report) patchReport({ actions: report.actions.map(action => action.id === actionId ? { ...action, ...patch } : action) });
  };
  const addAction = () => {
    if (!report) return;
    patchReport({ actions: [...report.actions, { id: `action-${crypto.randomUUID()}`, title: "New action item", priority: "Medium", dueDate: "", done: false }] });
  };
  const removeAction = (actionId: string) => { if (report) patchReport({ actions: report.actions.filter(action => action.id !== actionId) }); };

  const periodReportFor = (weekStart: string) => {
    const periodDraft = selectedProductId ? reports[reportKey(selectedProductId, weekStart)] : null;
    const periodSnapshot = performanceCache[performanceCacheKey(selectedAsin, weekStart)];
    return resolveWeeklyPerformance(periodDraft ?? (periodSnapshot && selectedProductId ? createWeeklyPpcReport(selectedProductId,weekStart) : null),periodSnapshot,selectedAsin);
  };
  const periodStatusFor = (weekStart: string) => {
    const periodSnapshot = performanceCache[performanceCacheKey(selectedAsin, weekStart)];
    const periodReport = periodReportFor(weekStart);
    return manualForAsin(periodReport,selectedAsin) ? manualDataState(periodReport!, weekStart) === "Final" ? "Completed" : "Partial" : periodSnapshot
      ? weekEnded(weekStart) || periodSnapshot.endDate >= addDaysIso(weekStart, 6) ? "Completed" : "Partial"
      : weekStart === currentWeekStart ? "Partial" : "Draft";
  };
  // Shown in the Goals slide panel and in the Goal History dialog.
  const goalHistoryList = <div className={styles.goalHistoryList}>{productGoalHistory.length ? productGoalHistory.map(goal => <article key={`${goal.weekStart}:${goal.id}:${goal.resolvedAt}`}><div><strong>{goal.metric ? weeklyGoalLabel(goal.metric) : goal.title}</strong><small>{formatWeekRange(goal.weekStart)} · Target {formatWeeklyGoalTarget(goal) || "—"} · Actual {goal.actual || "—"}{goal.dataState ? ` · ${goal.dataState}` : ""}</small><small>Recorded {new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(goal.resolvedAt))}</small></div><span className={statusTone(goal.status)}>{goal.status}</span></article>) : <p className={styles.goalHistoryEmpty}>No achieved or missed goals yet.</p>}</div>;
  return <section className={`${styles.dashboard} ${activeView === "products" && periodsCollapsed ? styles.periodsCollapsed : ""}`} aria-label="Weekly PPC Performance Notes">
    <div className={styles.viewToolbar}><nav className={styles.viewTabs} aria-label="PPC workspace views" role="tablist">
      <button type="button" role="tab" aria-selected={activeView === "dashboard"} className={activeView === "dashboard" ? styles.activeViewTab : ""} onClick={() => chooseView("dashboard")}><LayoutDashboard aria-hidden="true" />Dashboard</button>
      <button type="button" role="tab" aria-selected={activeView === "products"} className={activeView === "products" ? styles.activeViewTab : ""} onClick={() => chooseView("products")}><Package aria-hidden="true" />Products<span>{products.length}</span></button>
      <button type="button" role="tab" aria-selected={activeView === "compare"} className={activeView === "compare" ? styles.activeViewTab : ""} onClick={() => chooseView("compare")}><GitCompareArrows aria-hidden="true" />Compare</button>
      <button type="button" role="tab" aria-selected={activeView === "audit"} className={activeView === "audit" ? styles.activeViewTab : ""} onClick={() => chooseView("audit")}><BarChart3 aria-hidden="true" />Audit</button>
      <button type="button" role="tab" aria-selected={activeView === "discovery"} className={activeView === "discovery" ? styles.activeViewTab : ""} onClick={() => chooseView("discovery")}><Search aria-hidden="true" />Product Discovery</button>
      <button type="button" role="tab" aria-selected={activeView === "keywords"} className={activeView === "keywords" ? styles.activeViewTab : ""} onClick={() => chooseView("keywords")}><KeyRound aria-hidden="true" />Keyword Research</button>
    </nav>{workspaceActions}</div>

    {activeView === "keywords" ? <div className={styles.keywordView}><KeywordResearchWorkspace /></div> : activeView === "discovery" ? <ProductDiscovery products={products} tags={catalog.tags} /> : activeView === "audit" ? <PpcAuditWorkspace todayIso={initialToday} catalog={products.map(product => ({ asin: product.asin || "", sku: product.sku || "", name: product.name }))} /> : activeView === "dashboard" ? <PerformanceOverviewDashboard products={products} reports={reports} currentWeekStart={currentWeekStart} todayIso={initialToday} /> : activeView === "compare" ? <AccountCampaignCompare key={`account-${remoteSync?.keys.includes(ACCOUNT_CAMPAIGN_SNAPSHOT_STORAGE_KEY) ? remoteSync.version : 0}`} todayIso={initialToday} /> : <>
    <ProductPortfolioPanel products={products} tags={catalog.tags} loading={productsLoading} error={productsError} selectedProductId={selectedProductId} onSelectProduct={selectProduct} onRetry={() => void loadProducts()} onCreateTag={createTag} onSaveProduct={saveProduct} onDeleteProduct={deleteProduct} onReorderProducts={reorderProducts} onRefreshAll={() => void refreshAllProducts()} onOpenImport={openImport} refreshAllStatus={refreshAll ? { busy: !refreshAll.finished, text: refreshAll.finished ? refreshAll.message : `Refreshing ${refreshAll.done} of ${refreshAll.total} product-weeks…` } : undefined} />

    <aside className={`${periods.periodsPanel} ${periodsCollapsed ? periods.collapsedPanel : ""}`} aria-label="Reporting period selector">
      <button type="button" className={periods.collapseToggle} aria-label={periodsCollapsed ? "Show reporting periods" : "Hide reporting periods"} title={periodsCollapsed ? "Show reporting periods" : "Hide reporting periods"} aria-expanded={!periodsCollapsed} aria-controls="reporting-periods-content" onClick={() => setPeriodsCollapsed(value => !value)}>{periodsCollapsed ? <ArrowRight aria-hidden="true" /> : <ArrowLeft aria-hidden="true" />}<span>{periodsCollapsed ? "Weeks" : "Hide weeks"}</span></button>
      <div id="reporting-periods-content" className={periods.panelContents} hidden={periodsCollapsed}>
      <div className={periods.panelHeader}>
        <div className={periods.headingRow}><h2 id="periods-heading">Reporting Periods</h2><button type="button" onClick={()=>{const months=includeCurrentReportingMonth(selectedMonths,currentWeekStart);setSelectedMonths(months);selectWeek(currentWeekStart);}}>Current week</button><button type="button" className={periods.calendarPickerButton} aria-label={`Choose reporting months, ${reportingMonthLabel}`} onClick={openMonthPicker}><CalendarDays aria-hidden="true" /></button></div>
        <div className={periods.monthPicker} role="group" aria-label="Month navigation"><button type="button" aria-label="Previous selected month range" onClick={() => shiftReportingMonths(-1)}><ArrowLeft aria-hidden="true" /></button><strong>{reportingMonthLabel}</strong><button type="button" aria-label="Next selected month range" onClick={() => shiftReportingMonths(1)}><ArrowRight aria-hidden="true" /></button></div>
      </div>
      <div className={periods.periodList} aria-label="Reporting periods">{weekStarts.map(weekStart => {
        const periodReport = periodReportFor(weekStart);
        const periodStatus = periodStatusFor(weekStart);
        const previousPeriodReport = periodReportFor(addDaysIso(weekStart, -7));
        // Tints a sales tile green or red when it rose or fell versus the week before; partial weeks are not compared yet.
        const trend = (key: "ppcSales" | "totalSales") => {
          const now = periodReport?.[key], before = previousPeriodReport?.[key];
          return periodStatus !== "Completed" || now == null || before == null || now === before ? undefined : now > before ? "up" : "down";
        };
        const isCurrent = weekStart === currentWeekStart;
        const isSelected = weekStart === activeWeekStart;
        return <button type="button" key={weekStart} aria-label={`${formatWeekRange(weekStart)} reporting period`} aria-pressed={isSelected} className={`${periods.periodCard} ${isSelected ? periods.selectedPeriod : ""}`} onClick={() => selectWeek(weekStart)}>
          {isCurrent ? <span className={periods.currentBadge}>Current</span> : null}
          <span className={periods.periodTop}><span className={periods.periodIdentity}><strong>{formatPeriodCardRange(weekStart)}</strong><span className={periods.periodMeta}>{isCurrent ? <><small>Week {getIsoWeekNumber(weekStart)}</small><i aria-hidden="true" /><span><Clock3 aria-hidden="true" />In Review</span></> : <small>Week {getIsoWeekNumber(weekStart)}</small>}</span></span><span data-status={periodStatus} className={`${periods.statusChip} ${periodStatus === "Partial" ? periods.partialStatus : ""}`}>{manualForAsin(periodReport,selectedAsin) ? "Manual · " : ""}{periodStatus}</span></span>
          <span className={periods.periodStats}><span><small>Spend</small><strong>{currency(periodReport?.spend ?? 0)}</strong></span><span data-trend={trend("ppcSales")}><small>PPC Sales</small><strong>{currency(periodReport?.ppcSales ?? 0)}</strong></span><span data-trend={trend("totalSales")}><small title="Total Sales">T-Sales</small><strong>{periodReport?.totalSales == null ? "—" : currency(periodReport.totalSales)}</strong></span><span><small>Orders</small><strong>{periodReport?.ppcOrders ?? 0}</strong></span><span><small>ACoS</small><strong>{Math.round(periodReport?.acos ?? 0)}%</strong></span></span>
        </button>;
      })}</div>
      </div>
    </aside>

    <main className={ws.workspace}>
      {!selectedProduct || !report ? <div className={ws.workspaceEmpty}><BarChart3 aria-hidden="true" /><h2>Select a product</h2><p>Choose a Pipeline product to start its weekly PPC documentation.</p></div> : <>
        <header className={ws.workspaceHeader}>
            <div className={ws.headerProductIdentity}>
              <span className={ws.workspaceProductImage}>{selectedProduct.imageDataUrl ? <Image src={selectedProduct.imageDataUrl} alt={`${selectedProduct.name} product image`} width={80} height={80} unoptimized /> : <Package aria-hidden="true" />}</span>
            </div>
            <section className={`${ws.card} ${ws.budgetCard} ${ws.budgetStrip} ${ws.headerBudget}`} aria-label="Budget Utilization">
              <div className={ws.budgetStripMain}>
                <div className={ws.budgetAmounts}><label><span className={ws.moneyInput}><i>$</i><input aria-label="Actual spend" aria-readonly={importedMetricsLocked || undefined} readOnly={importedMetricsLocked} inputMode="numeric" style={{ width: `${Math.max(1, roundedMetricValue(report.spend).length)}ch` }} value={roundedMetricValue(report.spend)} placeholder="0" onChange={event => patchReport({ spend: numericValue(event.target.value) })} /></span></label><span>/</span><label><span className={ws.moneyInput}><i>$</i><input aria-label="Weekly limit" inputMode="decimal" style={{ width: `${Math.max(1, roundedMetricValue(report.weeklyBudget).length)}ch` }} value={report.weeklyBudget ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(report.weeklyBudget) : ""} placeholder="0" onFocus={() => { budgetEditStartRef.current = { key: selectedKey, value: report.weeklyBudget }; }} onChange={event => { const weeklyBudget = numericValue(event.target.value); patchReport({ weeklyBudget, dailyBudget: dailyLimitFromWeekly(weeklyBudget) }); }} onBlur={event => finishBudgetEdit(event.currentTarget.value)} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /></span><small>cap</small></label><strong>{budgetUsage}%</strong></div>
                <div className={ws.budgetMiniMetric}><small>{isOverspent ? "Overspent" : "Remaining"}</small><strong>{preciseCurrency(Math.abs(budgetBalance))}</strong></div>
                <div className={ws.budgetMiniMetric}><small>Daily Avg</small><strong>{preciseCurrency(dailySpendAverage)} / day</strong></div>
                <div className={ws.budgetMiniMetric}><small>Daily Budget</small><strong>{preciseCurrency(dailyLimitFromWeekly(report.weeklyBudget))} / day</strong></div>
              </div>
              <details className={`${ws.budgetHistory} ${ws.budgetStripHistory}`}><summary>Budget History</summary>
                <div className={ws.budgetHistoryPop}>
                <table aria-label="Budget change history"><thead><tr><th>Date of Change</th><th>Week</th><th>From</th><th>To</th></tr></thead><tbody>{visibleBudgetHistory.length ? visibleBudgetHistory.map(change => <tr key={change.id}><td>{new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(change.changedAt))}</td><td>{formatPeriodCardRange(change.weekStart)}</td><td>{preciseCurrency(change.from)}</td><td>{preciseCurrency(change.to)}</td></tr>) : <tr><td colSpan={4}>No budget changes recorded yet.</td></tr>}</tbody></table>
                {budgetHistoryPageCount > 1 ? <nav className={ws.budgetHistoryPagination} aria-label="Budget history pages"><button type="button" aria-label="Previous budget history page" disabled={budgetHistoryPage === 1} onClick={() => setBudgetHistoryView({ key: selectedKey, page: budgetHistoryPage - 1 })}><ArrowLeft aria-hidden="true" /></button>{Array.from({ length: budgetHistoryPageCount }, (_, index) => index + 1).map(page => <button type="button" key={page} aria-label={`Budget history page ${page}`} aria-current={page === budgetHistoryPage ? "page" : undefined} onClick={() => setBudgetHistoryView({ key: selectedKey, page })}>{page}</button>)}<button type="button" aria-label="Next budget history page" disabled={budgetHistoryPage === budgetHistoryPageCount} onClick={() => setBudgetHistoryView({ key: selectedKey, page: budgetHistoryPage + 1 })}><ArrowRight aria-hidden="true" /></button></nav> : null}
                </div>
              </details>
            </section>
          <div className={ws.headerLinks}>
          {selectedAsin ? <nav className={ws.asinNavigation} aria-label={`Scale Insights analysis for ASIN ${selectedAsin}`}>{PPC_ANALYSIS_COLUMNS.map(column => <div key={column.key} className={ws.asinNavigationColumn} role="group" aria-label={column.label}>{column.sections.map(section => <a key={section.slug} href={getScaleInsightsAnalysisHref(selectedAsin, section.slug, activeWeekStart, addDaysIso(activeWeekStart, 6))} target="_blank" rel="noopener noreferrer">{section.label}</a>)}</div>)}</nav> : null}
          <p className={ws.headerIdentifiers}>
            <span>ASIN: {selectedProduct.asin ? <><a href={`https://www.amazon.com/dp/${encodeURIComponent(selectedProduct.asin)}`} target="_blank" rel="noopener noreferrer" aria-label={`Open selected product ASIN ${selectedProduct.asin} on Amazon`}>{selectedProduct.asin}</a><CopyIdentifierButton key={selectedProduct.asin} value={selectedProduct.asin} kind="ASIN" /></> : "N/A"}</span>
            <span>SKU: {selectedProduct.sku ? <><a href={`https://sellercentral.amazon.com/myinventory/inventory?searchField=sku&searchTerm=${encodeURIComponent(selectedProduct.sku)}`} target="_blank" rel="noopener noreferrer" title={selectedProduct.sku} aria-label={`Open selected product SKU ${selectedProduct.sku} in Seller Central`}>{selectedProduct.sku}</a><CopyIdentifierButton key={selectedProduct.sku} value={selectedProduct.sku} kind="SKU" /></> : "N/A"}</span>
          </p>
          </div>
          <HeaderPopupMenu>
            <button type="button" className={ws.secondaryButton} aria-haspopup="dialog" onClick={() => setPlanningPopup("goals")}><Flag aria-hidden="true" />Goals<span>{report.goals.length}</span></button>
            <button type="button" className={ws.secondaryButton} aria-haspopup="dialog" onClick={() => setPlanningPopup("actions")}><ListOrdered aria-hidden="true" />Action items<span>{report.actions.length}</span></button>
            <button type="button" className={ws.secondaryButton} aria-haspopup="dialog" onClick={() => setPlanningPopup("summary")}><FileText aria-hidden="true" />Summary</button>
          </HeaderPopupMenu>
          <div className={ws.saveArea}><button type="button" className={ws.secondaryButton} disabled={!canEdit} onClick={()=>setManualEditorOpen(true)}>{manualMode ? "Edit manual metrics" : "Enter metrics"}</button><button type="button" className={ws.secondaryButton} aria-label="Refresh Data" disabled={(!manualMode && displayedPerformanceLoad.status === "loading") || !selectedAsin} onClick={() => { refreshRequest.current = snapshotKey; setPerformanceRefresh(value => value + 1); }}><RefreshCw aria-hidden="true" />Refresh Data</button><small className={saveNotice || sharedSaveStatus?.error || sharedSaveStatus?.recoveryError ? ws.unsaved : ws.saved}>{saveMessage}</small></div>
        </header>

        <div className={ws.workspaceScroll}><div className={ws.workspaceCanvas}>
          <div className={ws.planningStack}>


            <div className={ws.planningGrid}>
              <div className={planningPopup === "goals" ? ws.planningPopupBackdrop : ws.planningPopupHidden} role="dialog" aria-modal="true" aria-label="Strategic Goals" onMouseDown={event => { if (event.target === event.currentTarget) setPlanningPopup(""); }}><div className={ws.planningPopupPanel}><button type="button" className={ws.planningPopupClose} aria-label="Close Strategic Goals" onClick={() => setPlanningPopup("")}><X aria-hidden="true" /></button>
              <section className={`${ws.card} ${ws.goalCard}`} aria-label="Weekly Goals"><div className={ws.cardTitle}><div className={ws.sectionTitleGroup}><div className={ws.titleWithCount}><h3><Flag />Strategic Goals</h3><span>{report.goals.length} Active</span></div><div className={ws.goalHeaderActions}><button type="button" onClick={() => setGoalHistoryOpen(true)}>Goal History</button><button type="button" onClick={addGoal}><Plus />Add Goal</button></div></div></div><div className={ws.goalList}>{report.goals.map(goal => <WeeklyGoalRow key={goal.id} goal={goal} report={report} dataState={goalDataState} onUpdate={patch => updateGoal(goal.id, patch)} onTargetChanged={from => logGoalTargetChange(goal.id, from)} onResolve={status => resolveGoal(goal.id, status)} onRemove={() => removeGoal(goal.id)} />)}</div></section>
              <section className={ws.goalHistorySection} aria-labelledby="goal-history-panel-heading"><h4 id="goal-history-panel-heading">Goal history</h4><p>Goals you marked achieved or missed, newest first.</p>{goalHistoryList}
              <h4 id="goal-changes-heading">Change log</h4><p>Target edits and removed goals, newest first.</p>
              <ul className={ws.goalChangeList} aria-labelledby="goal-changes-heading">{productGoalChanges.length ? productGoalChanges.map(change => <li key={`${change.weekStart}:${change.id}`}><strong>{change.goal}</strong><span>{change.kind === "removed" ? `Removed${change.from ? ` (target was ${change.from})` : ""}` : `Target ${change.from || "—"} → ${change.to || "—"}`}</span><small>{formatWeekRange(change.weekStart)} · {new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(change.changedAt))}</small></li>) : <li>No goal edits recorded yet.</li>}</ul></section>
              </div></div>

              <div className={planningPopup === "actions" ? ws.planningPopupBackdrop : ws.planningPopupHidden} role="dialog" aria-modal="true" aria-label="Action Items" onMouseDown={event => { if (event.target === event.currentTarget) setPlanningPopup(""); }}><div className={ws.planningPopupPanel}><button type="button" className={ws.planningPopupClose} aria-label="Close Action Items" onClick={() => setPlanningPopup("")}><X aria-hidden="true" /></button>
              <section className={`${ws.card} ${ws.actionCard}`} aria-labelledby="actions-heading"><div className={ws.cardTitle}><div className={ws.sectionTitleGroup}><div className={ws.titleWithCount}><h3 id="actions-heading">Action Items</h3><span>{report.actions.length} {report.actions.length === 1 ? "Task" : "Tasks"}</span></div><button className={ws.actionAddButton} type="button" aria-label="Add Action Item" title="Add action item" disabled={!canEdit} onClick={addAction}><Plus aria-hidden="true" />Add Item</button></div></div><div className={ws.actionList}>{report.actions.map(action => <div className={ws.actionRow} key={action.id}><button type="button" className={action.done ? ws.actionDone : ""} aria-label={action.done ? `Mark ${action.title} incomplete` : `Mark ${action.title} complete`} disabled={!canEdit} onClick={() => updateAction(action.id, { done: !action.done })}>{action.done ? <Check /> : null}</button><input aria-label="Action item" value={action.title} readOnly={!canEdit} onChange={event => updateAction(action.id, { title: event.target.value })} /><button type="button" aria-label={`Remove ${action.title}`} title="Delete action item" disabled={!canEdit} onClick={() => removeAction(action.id)}><Trash2 aria-hidden="true" /></button></div>)}</div></section>
              </div></div>
            </div>
          </div>

          {/* Sync status shows only when it needs action: an error or a Scale Insights connection link. */}
          {/* Visible only for an error or a missing connection. Otherwise the sync status and its warnings stay available to screen readers, since the status card is no longer shown. */}
          {(visible => <div className={visible ? ws.performanceSync : "sr-only"}><span role="status" className={displayedPerformanceLoad.status === "error" ? ws.performanceError : ""}><i />{displayedPerformanceLoad.message}</span>{displayedPerformanceLoad.authorizationUrl ? <a href={displayedPerformanceLoad.authorizationUrl}>Connect Scale Insights</a> : null}{visible ? null : displayedPerformanceLoad.warnings.map(warning => <span key={warning}>{warning}</span>)}</div>)(displayedPerformanceLoad.status === "error" || !!displayedPerformanceLoad.authorizationUrl)}

          <section ref={weeklyTableRef} className={`${ws.card} ${ws.performanceCard} ${ws.weeklyTableCard}`} aria-labelledby="weekly-table-heading">
            <div className={ws.performanceHeading}><h3 id="weekly-table-heading"><Table2 />Six-Week Metrics</h3>{selectedAsin ? <div className={ws.performanceHeadingButtons}><button type="button" className={ws.secondaryButton} aria-haspopup="dialog" onClick={() => setPlanningPopup("str")}><Search aria-hidden="true" />STR</button><button type="button" className={ws.secondaryButton} aria-haspopup="dialog" onClick={() => setPlanningPopup("targets")}><Target aria-hidden="true" />Targets</button><button type="button" className={ws.secondaryButton} aria-haspopup="dialog" onClick={() => setPlanningPopup("untargeted")}><Crosshair aria-hidden="true" />Untargeted</button><button type="button" className={ws.secondaryButton} aria-haspopup="dialog" onClick={() => setPlanningPopup("campaigns")}><Megaphone aria-hidden="true" />Campaigns</button></div> : null}</div>
            <WeeklyPerformanceTable columns={performanceColumns} selectedWeekStart={activeWeekStart} importedLocked={importedMetricsLocked} onChange={patchReport} />
          </section>

          {planningPopup === "untargeted" ? <div className={ws.planningPopupBackdrop} role="dialog" aria-modal="true" aria-label="Untargeted Sales Opportunities" onMouseDown={event => { if (event.target === event.currentTarget) setPlanningPopup(""); }}><div className={`${ws.planningPopupPanel} ${ws.planningPopupWide}`}><button type="button" autoFocus className={ws.planningPopupClose} aria-label="Close Untargeted Sales Opportunities" onClick={() => setPlanningPopup("")}><X aria-hidden="true" /></button>
            <UntargetedSalesOpportunities asin={selectedAsin} weekStart={activeWeekStart} sku={selectedProduct?.sku} productName={selectedProduct?.name} onImport={() => { setPlanningPopup(""); openImport(); }} />
          </div></div> : null}
          {planningPopup === "str" || planningPopup === "targets" || planningPopup === "campaigns" ? <TermHistoryPanel key={`${planningPopup}:${selectedAsin}`} kind={planningPopup} asin={selectedAsin} sku={selectedProduct.sku} productName={selectedProduct.name} today={initialToday} onClose={() => setPlanningPopup("")} /> : null}

          <div className={planningPopup === "summary" ? ws.planningPopupBackdrop : ws.planningPopupHidden} role="dialog" aria-modal="true" aria-label="Weekly Summary" onMouseDown={event => { if (event.target === event.currentTarget) setPlanningPopup(""); }}><div className={`${ws.planningPopupPanel} ${ws.planningPopupWide}`}><button type="button" className={ws.planningPopupClose} aria-label="Close Weekly Summary" onClick={() => setPlanningPopup("")}><X aria-hidden="true" /></button>
          <SummaryColumns>
            <section className={`${ws.card} ${ws.summaryCard}`} aria-labelledby="previous-heading"><div className={ws.cardTitle}><h3 id="previous-heading"><CheckCircle2 />Previous Week Summary</h3></div><ReadOnlySummaryTopics topics={previousSummaryTopics} /></section>
            <section className={`${ws.card} ${ws.summaryCard} ${ws.currentSummaryCard}`} aria-labelledby="notes-heading"><div className={ws.cardTitle}><h3 id="notes-heading"><FileText />Current Week Summary</h3></div><SummaryTopicComposer key={selectedKey} topics={getSummaryTopics(report)} onChange={summaryTopics => patchReport({ summaryTopics, notes: summaryTopicsNotes(summaryTopics) })} /><footer className={ws.summaryFooter}><span className={saveNotice || sharedSaveStatus?.error || sharedSaveStatus?.recoveryError ? ws.unsaved : ws.autoSaved}>{saveMessage}</span><span>Last edited: {report.updatedAt ? new Date(report.updatedAt).toLocaleString() : "—"}</span></footer></section>
          </SummaryColumns>
          </div></div>


        </div></div>
      </>}
    </main>
    </>}


    {importOpen ? <WeeklyImportDialog weekStart={activeWeekStart} weekOptions={Array.from({ length: 12 }, (_, index) => addDaysIso(currentWeekStart, index * -7))} history={importHistory} sponsoredBrandsWeeks={weeksWithSponsoredBrands(Object.values(performanceCache))} savedFiles={weekStart => savedWeekFiles(Object.values(performanceCache), importHistory, weekStart)} untargetedWeeks={Object.keys(parseBulkUntargetedStore(dashboardStorage().getItem(PPC_BULK_UNTARGETED_KEY)))} onDelete={deleteWeekReport} onImport={importWeek} onClose={() => setImportOpen(false)} /> : null}
    {manualEditorOpen && report && selectedProduct ? <ManualWeeklyMetrics key={selectedKey} report={report} productName={selectedProduct.name} onClose={()=>setManualEditorOpen(false)} onSave={(metrics,dataState)=>{replaceReport(saveManualPerformance(report,selectedAsin,metrics,dataState,new Date().toISOString()));setManualEditorOpen(false);}} onResume={manualMode?()=>{replaceReport(resumeAutomaticPerformance(report,cachedPerformance));setManualEditorOpen(false);refreshRequest.current=snapshotKey;setPerformanceRefresh(v=>v+1);}:undefined} /> : null}
    {monthPickerOpen ? <div className={styles.monthDialogBackdrop} onMouseDown={event => { if (event.target === event.currentTarget) setMonthPickerOpen(false); }}>
      <section className={styles.monthDialog} role="dialog" aria-modal="true" aria-labelledby="month-dialog-heading">
        <header><div><span className={styles.eyebrow}>REPORTING PERIOD</span><h2 id="month-dialog-heading">Choose months</h2><p>Select every month you want to display. Boundary weeks are included.</p></div><button type="button" aria-label="Close month picker" onClick={() => setMonthPickerOpen(false)}><X aria-hidden="true" /></button></header>
        <div className={styles.monthDialogYear}><button type="button" aria-label="Previous year" onClick={() => setMonthPickerYear(year => year - 1)}><ArrowLeft aria-hidden="true" /></button><strong>{monthPickerYear}</strong><button type="button" aria-label="Next year" onClick={() => setMonthPickerYear(year => year + 1)}><ArrowRight aria-hidden="true" /></button></div>
        <div className={styles.monthGrid}>{MONTH_NAMES.map((monthName, monthIndex) => {
          const monthValue = `${monthPickerYear}-${String(monthIndex + 1).padStart(2, "0")}`;
          const isSelectedMonth = draftSelectedMonths.includes(monthValue);
          const isCurrentMonth = initialToday.startsWith(monthValue);
          return <button type="button" key={monthName} className={`${styles.monthOption} ${isSelectedMonth ? styles.monthOptionSelected : ""} ${isCurrentMonth ? styles.monthOptionCurrent : ""}`} aria-label={`${monthName} ${monthPickerYear}`} aria-pressed={isSelectedMonth} aria-current={isCurrentMonth ? "date" : undefined} onClick={() => toggleDraftMonth(monthIndex)}><span>{monthName}</span>{isCurrentMonth ? <small>Current</small> : null}</button>;
        })}</div>
        <footer className={styles.monthDialogFooter}><span>{draftSelectedMonths.length} month{draftSelectedMonths.length === 1 ? "" : "s"} selected</span><div><button type="button" onClick={() => setDraftSelectedMonths([])}>Clear</button><button type="button" onClick={selectPickerYear}>Select {monthPickerYear}</button><button type="button" className={styles.applyMonths} disabled={!draftSelectedMonths.length} onClick={applySelectedMonths}>Apply months</button></div></footer>
      </section>
    </div> : null}
    {goalHistoryOpen ? <div className={styles.monthDialogBackdrop} onMouseDown={event => { if (event.target === event.currentTarget) setGoalHistoryOpen(false); }}>
      <section className={styles.goalHistoryDialog} role="dialog" aria-modal="true" aria-labelledby="goal-history-heading">
        <header><div><span className={styles.eyebrow}>WEEKLY GOALS</span><h2 id="goal-history-heading">Goal History</h2><p>Achieved and missed goals for {selectedProduct?.name ?? "this product"}.</p></div><button type="button" aria-label="Close goal history" onClick={() => setGoalHistoryOpen(false)}><X aria-hidden="true" /></button></header>
        {goalHistoryList}
      </section>
    </div> : null}
  </section>;
}
