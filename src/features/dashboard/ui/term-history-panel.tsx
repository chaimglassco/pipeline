"use client";
import { ArrowDown, ArrowUp, CircleCheck, CircleX, ExternalLink, Settings, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { getPipelineAuthorizationHeader } from "@/lib/pipeline-session";
import { withPpcBasePath } from "@/lib/glassco-apps";
import { termPoints, termSources, termTotals, termTrend, type TermDays, type TermHistory, type TermHistoryKind, type TermHistoryPart, type TermHistoryRow, type TermMetric, type TermPoint, type TermTrend } from "../domain/term-history";
import { matchesTermRule, readTermRules, saveTermRules } from "../domain/term-rules";
import { createdTargets, saveCreatedTargets } from "../data/created-targets";
import { CampaignBuilder } from "./campaign-builder";
import { NegateDialog } from "./negate-dialog";
import { CopyIdentifierButton } from "./product-portfolio-panel";
import { TermRulesDialog } from "./term-rules-dialog";
import ws from "./ppc-performance-workspace.module.css";
import s from "./term-history-panel.module.css";

// Colors stay with their metric. Checked as a set for color-blind separation.
const METRICS: { key: TermMetric; label: string; color: string }[] = [
  { key: "spend", label: "Spend", color: "#257de0" },
  { key: "sales", label: "Sales", color: "#00b894" },
  { key: "orders", label: "Orders", color: "#f2a600" },
  { key: "acos", label: "ACOS", color: "#ec4647" },
  { key: "impressions", label: "Impressions", color: "#0f4a96" },
  { key: "clicks", label: "Clicks", color: "#8a1f5c" },
];
const TARGETED_FILTERS = ["All", "Targeted", "Not targeted"] as const;
const MAX_METRICS = 3;
const TABLE_METRICS = METRICS.slice(0, 4);
const FILTERS: Record<TermHistoryKind, string[]> = { str: ["All", "Search terms", "ASINs"], targets: ["All", "Keywords", "ASINs", "Auto & other"], campaigns: ["All", "Sponsored Products", "Sponsored Brands", "Sponsored Display"] };
function rowGroup(kind: TermHistoryKind, row: TermHistoryRow) {
  if (kind === "campaigns") return row.detail;
  if (/^b0[a-z0-9]{8}$/i.test(row.name)) return "ASINs";
  if (kind === "str") return "Search terms";
  return /^(exact|phrase|broad)\b/i.test(row.detail) ? "Keywords" : "Auto & other";
}
/** ASINs open their product page, everything else an Amazon search, without the + of broad match modifiers. Auto and category targets are not something a shopper can search. */
function amazonUrl(kind: TermHistoryKind, row: TermHistoryRow) {
  // A campaign opens in Amazon Ads.
  if (kind === "campaigns") return row.campaignUrl ?? null;
  const group = rowGroup(kind, row);
  if (group === "Auto & other") return null;
  return group === "ASINs" ? `https://www.amazon.com/dp/${row.name.toUpperCase()}` : `https://www.amazon.com/s?${new URLSearchParams({ k: kind === "targets" ? row.name.replace(/\+/g, " ").trim() : row.name })}`;
}
function RowDetail({ row: { detail, campaign, campaignUrl } }: { row: TermHistoryRow }) {
  return <>{detail}{detail && campaign ? " · " : ""}{campaign && campaignUrl ? <a className={s.campaignLink} href={campaignUrl} target="_blank" rel="noopener noreferrer" title="Open campaign in Amazon Ads">{campaign}</a> : campaign}</>;
}
type Grain = "daily" | "weekly";
type Part = TermHistoryPart | "targeting";
type Scope = { kind: TermHistoryKind; asin: string; today: string };
type LoadState = { key: string; parts?: TermHistory[]; error?: string; authorizationUrl?: string };

// Each part is requested once per day: reopening a panel or chart reuses it instead of spending more Scale Insights requests.
const requests = new Map<string, Promise<TermHistory>>();

const shortDate = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const pointLabel = ({ startDate, endDate }: { startDate: string; endDate: string }) => startDate === endDate ? shortDate(startDate) : `${shortDate(startDate)} – ${shortDate(endDate)}`;
function format(metric: TermMetric, value: number | null, currency: string) {
  if (value == null) return "—";
  if (metric === "orders" || metric === "clicks" || metric === "impressions") return value.toLocaleString("en-US");
  if (metric === "acos") return `${value.toFixed(1)}%`;
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
}

function vercelUrl(value: unknown) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && (url.hostname === "vercel.com" || url.hostname.endsWith(".vercel.com")) ? url.toString() : undefined;
  } catch { return undefined; }
}

async function requestPart({ kind, asin }: Scope, part: Part): Promise<TermHistory> {
  const response = await fetch(withPpcBasePath(`/api/dashboard/term-history?${new URLSearchParams({ asin, kind, part })}`), { headers: getPipelineAuthorizationHeader(), cache: "no-store" });
  const body = await response.json().catch(() => null) as { history?: TermHistory; error?: string; authorizationUrl?: string } | null;
  if (!response.ok || !Array.isArray(body?.history?.rows)) throw Object.assign(new Error(body?.error || "Scale Insights data could not be loaded."), { authorizationUrl: vercelUrl(body?.authorizationUrl) });
  return body.history;
}

function loadPart(scope: Scope, part: Part) {
  const key = [scope.kind, scope.asin, scope.today, part].join(":");
  const request = requests.get(key) ?? requestPart(scope, part);
  requests.set(key, request);
  request.catch(() => requests.delete(key));
  return request;
}

/** `parts` is a comma list, oldest first. Nothing loads while it is empty. */
function useTermHistory({ kind, asin, today }: Scope, parts: string) {
  const [attempt, setAttempt] = useState(0);
  const key = [kind, asin, today, parts, attempt].join(":");
  const [state, setState] = useState<LoadState>({ key });
  useEffect(() => {
    if (!parts) return;
    let current = true;
    Promise.all(parts.split(",").map(part => loadPart({ kind, asin, today }, part as Part)))
      .then(loaded => { if (current) setState({ key, parts: loaded }); })
      .catch((error: Error & { authorizationUrl?: string }) => { if (current) setState({ key, error: error.message, authorizationUrl: error.authorizationUrl }); });
    return () => { current = false; };
  }, [asin, key, kind, parts, today]);
  return { ...(state.key === key ? state : { key } as LoadState), retry: () => setAttempt(value => value + 1) };
}

function LoadError({ state }: { state: ReturnType<typeof useTermHistory> }) {
  return <div className={s.message} role="alert"><span>{state.error}</span>{state.authorizationUrl ? <a href={state.authorizationUrl}>Connect Scale Insights</a> : <button type="button" className={ws.secondaryButton} onClick={state.retry}>Try again</button>}</div>;
}

const WIDTH = 880, HEIGHT = 270, LEFT = 64, TOP = 34, BOTTOM = 234;

/** Smooth line through every point that never rises above or dips below its neighbours (monotone cubic), so zero days stay at zero. */
function smoothPath(points: [number, number][]) {
  if (!points.length) return "";
  const slope = points.slice(1).map(([x, y], index) => (y - points[index][1]) / (x - points[index][0]));
  const tangent = points.map((_, index) => {
    const before = slope[index - 1] ?? 0, after = slope[index] ?? 0;
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  });
  return points.reduce((path, [x, y], index) => {
    if (!index) return `M${x} ${y}`;
    const [px, py] = points[index - 1], third = (x - px) / 3;
    return `${path}C${px + third} ${py + tangent[index - 1] * third} ${x - third} ${y - tangent[index] * third} ${x} ${y}`;
  }, "");
}

function HistoryChart({ scope, row, metrics, days, grain }: { scope: Scope; row: TermHistoryRow; metrics: TermMetric[]; days: TermDays; grain: Grain }) {
  const state = useTermHistory(scope, ["oldest", "earlier", "recent"].slice(-days / 30).join(","));
  if (state.error) return <LoadError state={state} />;
  if (!state.parts) return <p className={s.chartLoading} role="status">Loading daily numbers from Scale Insights. The first chart can take up to a minute; the next ones open at once…</p>;
  return <HistoryPlot key={`${days}:${grain}`} name={row.name} points={termPoints(state.parts, row.id, grain)} metrics={metrics} days={days} grain={grain} currency={state.parts[0].currency} />;
}

/** All metrics on one chart, each scaled to its own highest point. One or two metrics also get a number axis; more would not fit a shared one. */
function HistoryPlot({ name, points, metrics, days, grain, currency }: { name: string; points: TermPoint[]; metrics: TermMetric[]; days: TermDays; grain: Grain; currency: string }) {
  const [active, setActive] = useState<number | null>(null);
  const right = metrics.length === 2 ? 816 : 860;
  // About six date labels fit for days, about five for weeks.
  const labelEvery = grain === "daily" ? days / 6 : days / 30;
  const step = (right - LEFT - 48) / (points.length - 1);
  const x = (index: number) => LEFT + 24 + index * step;
  const lines = METRICS.filter(item => metrics.includes(item.key)).map(item => {
    const values = points.map(point => point[item.key]);
    const peak = Math.max(...values.map(value => value ?? 0));
    const top = item.key === "spend" || item.key === "sales" || item.key === "acos" ? peak || 1 : Math.max(2, Math.ceil(peak / 2) * 2);
    const y = (value: number) => BOTTOM - value / top * (BOTTOM - TOP);
    // The line breaks where ACOS has no value (no sales in those days).
    const runs: [number, number][][] = [[]];
    values.forEach((value, index) => { if (value == null) runs.push([]); else runs.at(-1)!.push([x(index), y(value)]); });
    const dots = values.flatMap((value, index) => value != null && (grain === "weekly" || index === active || (values[index - 1] ?? null) == null && (values[index + 1] ?? null) == null) ? [{ index, y: y(value) }] : []);
    return { ...item, top, y, values, path: runs.map(smoothPath).join(""), dots };
  });
  return <div className={s.chart} onMouseLeave={() => setActive(null)}>
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={`${grain === "daily" ? "Daily" : "Weekly"} ${lines.map(item => item.label).join(" and ")} history for ${name}, last ${days} days`}>
      {[0, .5, 1].map(share => <line key={share} x1={LEFT} x2={right} y1={BOTTOM - share * (BOTTOM - TOP)} y2={BOTTOM - share * (BOTTOM - TOP)} className={s.grid} />)}
      {lines.length < 3 ? lines.map(({ key, label, color, top, y }, side) => {
        const at = side ? right + 8 : LEFT - 8, anchor = side ? "start" : "end";
        return <g key={key}>
          <circle cx={side ? right - 6 : LEFT + 6} cy={12} r={4} fill={color} /><text x={side ? right - 16 : LEFT + 16} y={16} textAnchor={side ? "end" : "start"}>{label}</text>
          {[0, top / 2, top].map(tick => <text key={tick} x={at} y={y(tick) + 4} textAnchor={anchor}>{format(key, tick, currency)}</text>)}
        </g>;
      }) : null}
      {active != null ? <line x1={x(active)} x2={x(active)} y1={TOP} y2={BOTTOM} className={s.guide} /> : null}
      {lines.filter(item => item.key === "impressions").map(({ key, color, values, y }) => <g key={key} data-bars={key}>{values.map((value, index) => value ? <rect key={points[index].startDate} x={x(index) - Math.min(step * .32, 24)} width={Math.min(step * .64, 48)} y={y(value)} height={BOTTOM - y(value)} rx={Math.min(3, (BOTTOM - y(value)) / 2)} fill={color} fillOpacity={index === active ? .5 : .28} /> : null)}</g>)}
      {lines.filter(item => item.key !== "impressions").map(({ key, color, path, dots }) => <g key={key}>
        <path d={path} stroke={color} className={s.line} />
        {dots.map(dot => <circle key={dot.index} cx={x(dot.index)} cy={dot.y} r={dot.index === active ? 6 : 4} fill={color} className={s.dot} />)}
      </g>)}
      {points.map((point, index) => <g key={point.startDate}>
        {(points.length - 1 - index) % labelEvery === 0 ? <text x={x(index)} y={BOTTOM + 22} textAnchor="middle">{pointLabel(point)}</text> : null}
        <rect x={x(index) - step / 2} y={0} width={step} height={HEIGHT} className={s.hit} role="img" tabIndex={0} aria-label={`${pointLabel(point)}: ${lines.map(({ key, label }) => `${label} ${point[key] == null ? "none, no sales" : format(key, point[key], currency)}`).join(", ")}`} onMouseEnter={() => setActive(index)} onFocus={() => setActive(index)} onBlur={() => setActive(null)} />
      </g>)}
    </svg>
    {active != null ? <div className={s.tooltip} data-side={active >= points.length / 2 ? "left" : "right"} style={{ left: `${x(active) / WIDTH * 100}%` }} aria-hidden="true">
      <strong>{pointLabel(points[active])}</strong>
      <dl>{METRICS.map(item => <div key={item.key} data-active={metrics.includes(item.key)}><dt><i style={metrics.includes(item.key) ? { background: item.color } : undefined} />{item.label}</dt><dd>{format(item.key, points[active][item.key], currency)}</dd></div>)}</dl>
    </div> : null}
  </div>;
}

/** Check: the product already targets this search term or ASIN itself. X: it only came in through another keyword or target. */
function TargetedMark({ types, created }: { types?: string[]; created?: string }) {
  if (created && !types?.length) {
    const label = `Campaign file made ${shortDate(created)}. Turns green when Scale Insights reports it`;
    return <span className={s.targeted} data-targeted="created" role="img" aria-label={label} title={label}><CircleCheck aria-hidden="true" /></span>;
  }
  const label = !Array.isArray(types) ? "" : !types.length ? "Not targeted" : types.includes("product") ? "Targeted as a product" : `Targeted as ${types.join(", ")}`;
  return <span className={s.targeted} data-targeted={Boolean(types?.length)} {...(label ? { role: "img", "aria-label": label, title: label } : { "aria-hidden": true })}>{!label ? null : types?.length ? <CircleCheck aria-hidden="true" /> : <CircleX aria-hidden="true" />}</span>;
}

function FilterSelect<T extends string | number>({ label, value, options, disabled, onChange }: { label: string; value: T; options: (readonly [value: T, text: string])[]; disabled?: boolean; onChange: (value: T) => void }) {
  return <select className={s.filter} data-active={value !== options[0][0]} aria-label={label} value={value} disabled={disabled} onChange={event => onChange(options[event.target.selectedIndex][0])}>{options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}</select>;
}

/** 14 daily sales bars; the older 7 days are paler than the newest 7 they are compared with. */
function TrendCell({ trend, currency }: { trend: TermTrend; currency: string }) {
  const { sales, last, previous, change, direction } = trend, peak = Math.max(...sales);
  const text = change == null ? "—" : change === Infinity ? "New" : `${change > 0 ? "+" : change < 0 ? "−" : ""}${Math.abs(change)}%`;
  const summary = `Sales last 7 days ${format("sales", last, currency)}, previous 7 days ${format("sales", previous, currency)}${change == null ? ". Too few orders to call a trend" : ""}`;
  return <div className={s.trend} data-direction={direction} title={summary}>
    <svg viewBox="0 0 83 24" role="img" aria-label={summary}>{sales.map((value, index) => {
      const height = value > 0 ? Math.max(2, value / peak * 24) : 1;
      return <rect key={index} x={index * 6} y={24 - height} width={5} height={height} rx={Math.min(1, height / 2)} opacity={index < 7 ? .45 : 1} />;
    })}</svg>
    <span>{text}</span>
  </div>;
}

function RangeButtons({ days, onChange }: { days: TermDays; onChange: (days: TermDays) => void }) {
  return <div className={s.range} role="group" aria-label="Date range">{([30, 60, 90] as const).map(option => <button key={option} type="button" aria-pressed={days === option} onClick={() => onChange(option)}>{option} Days</button>)}</div>;
}

function GrainButtons({ grain, onChange }: { grain: Grain; onChange: (grain: Grain) => void }) {
  return <div className={s.range} role="group" aria-label="Chart steps">{(["daily", "weekly"] as const).map(option => <button key={option} type="button" aria-pressed={grain === option} onClick={() => onChange(option)}>{option === "daily" ? "Daily" : "Weekly"}</button>)}</div>;
}

function TermHistoryDialog({ scope, row, days, grain, history, onDays, onGrain, onClose }: { scope: Scope; row: TermHistoryRow; days: TermDays; grain: Grain; history: TermHistory; onGrain: (grain: Grain) => void; onDays: (days: TermDays) => void; onClose: () => void }) {
  const [metrics, setMetrics] = useState<TermMetric[]>(["spend", "sales"]);
  // One to three metrics: the last one cannot be removed, and a fourth replaces the one picked first.
  const toggle = (key: TermMetric) => setMetrics(current => !current.includes(key) ? [...current, key].slice(-MAX_METRICS) : current.length > 1 ? current.filter(item => item !== key) : current);
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  const totals = termTotals(row, days);

  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    // Capture phase, so Escape closes this pop-up and not the panel under it.
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopImmediatePropagation(); close.current(); } };
    window.addEventListener("keydown", closeOnEscape, true);
    return () => { window.removeEventListener("keydown", closeOnEscape, true); opener?.focus(); };
  }, []);

  return <div className={s.dialogBackdrop} role="dialog" aria-modal="true" aria-label={`Performance history for ${row.name}`} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={s.dialog}>
      <button ref={closeButton} type="button" className={ws.planningPopupClose} aria-label="Close performance history" onClick={onClose}><X aria-hidden="true" /></button>
      <header className={s.header}>
        <div><h3>{row.name}</h3><p><RowDetail row={row} />{row.detail || row.campaign ? " · " : ""}{shortDate(history.slices.at(days / -30)!.startDate)} – {shortDate(history.slices.at(-1)!.endDate)}</p></div>
        <div className={s.controls}><GrainButtons grain={grain} onChange={onGrain} /><RangeButtons days={days} onChange={onDays} /></div>
      </header>
      <p className={s.compareHint}>Pick up to {MAX_METRICS} metrics; a fourth replaces the first one you picked.{metrics.length > 1 ? " Each metric has its own scale: compare the shape, and point at a date for exact numbers." : ""}</p>
      <div className={s.tiles} role="group" aria-label="Metrics to compare">{METRICS.map(({ key, label, color }) => <button key={key} type="button" aria-pressed={metrics.includes(key)} disabled={key === "impressions" && totals.impressions == null} title={key === "impressions" && totals.impressions == null ? "Scale Insights does not report impressions for product and auto targets" : undefined} onClick={() => toggle(key)}><span><i style={{ background: color }} />{label}</span><strong>{format(key, totals[key], history.currency)}</strong></button>)}</div>
      <HistoryChart scope={scope} row={row} metrics={metrics} days={days} grain={grain} />
    </div>
  </div>;
}

export function TermHistoryPanel({ kind, asin, sku, productName, today, onClose }: { kind: TermHistoryKind; asin: string; sku: string; productName: string; today: string; onClose: () => void }) {
  const title = { str: "Search Terms", targets: "Targets", campaigns: "Campaigns" }[kind];
  const noun = { str: "Search term", targets: "Target", campaigns: "Campaign" }[kind];
  const scope = { kind, asin, today };
  const state = useTermHistory(scope, "totals");
  const [grain, setGrain] = useState<Grain>("daily");
  const [days, setDays] = useState<TermDays>(30);
  const [open, setOpen] = useState<{ id: string; metric: TermMetric } | null>(null);

  const [filter, setFilter] = useState("All");
  const [targetedFilter, setTargetedFilter] = useState<typeof TARGETED_FILTERS[number]>("All");
  const [sort, setSort] = useState<{ key: TermMetric | "trend"; descending: boolean }>({ key: "spend", descending: true });
  const [detailId, setDetailId] = useState<string | null>(null);
  // Search terms ticked for new campaigns. A filter never unticks them.
  const [picked, setPicked] = useState<string[]>([]);
  const [building, setBuilding] = useState(false);
  const [negating, setNegating] = useState(false);
  // Performance rules and the one in use are the same for every product.
  const [saved, setSaved] = useState(readTermRules);
  const [editingRules, setEditingRules] = useState(false);
  const rule = kind === "str" ? saved.rules.find(item => item.id === saved.picked) : undefined;
  const activeFilters = [filter, targetedFilter, rule?.name ?? "All"].filter(option => option !== "All");
  const [created, setCreated] = useState(() => kind === "str" ? createdTargets(asin) : {});
  function markCreated(terms: string[], skus: string[]) {
    // A file for another product's SKU does not target these terms for this product.
    if (sku && !skus.includes(sku)) return;
    setCreated(saveCreatedTargets(asin, { ...created, ...Object.fromEntries(terms.map(term => [term, today])) }));
  }

  const history = state.parts?.[0];
  // Daily sales take longer, so they load after the table is up and fill in the trend column.
  const daily = useTermHistory(scope, history ? "recent" : "");
  const recent = daily.parts?.[0];
  const targeting = useTermHistory(scope, history && kind === "str" ? "targeting" : "");
  const targeted = targeting.parts?.[0].targeting;
  const rows = (history?.rows ?? []).map(row => ({ row, totals: termTotals(row, days), trend: recent && termTrend(recent, row.id) }))
    .filter(({ row, totals }) => (totals.spend || totals.sales || totals.orders) && (filter === "All" || rowGroup(kind, row) === filter) && (!rule || matchesTermRule(totals, rule))
      // Terms that could not be checked show under All only.
      && (targetedFilter === "All" || (Array.isArray(targeted?.[row.id]) || created[row.id]) && (targeted?.[row.id]?.length || created[row.id] ? "Targeted" : "Not targeted") === targetedFilter))
    .toSorted((a, b) => {
      const [first, second] = [a, b].map(item => sort.key === "trend" ? item.trend?.change : item.totals[sort.key]);
      // Rows without an ACOS (no sales) or a trend (few orders) stay last in both directions.
      if (first == null || second == null) return Number(first == null) - Number(second == null) || b.totals.spend! - a.totals.spend!;
      return (sort.descending ? second - first : first - second) || b.totals.spend! - a.totals.spend! || a.row.name.localeCompare(b.row.name);
    });
  const detail = history?.rows.find(row => row.id === detailId);
  const shownIds = rows.map(({ row }) => row.id);
  const shownPicked = shownIds.filter(id => picked.includes(id)).length, hiddenPicked = picked.length - shownPicked;
  // Ticked terms whose mark comes only from a downloaded file: it can be taken off when the file was never uploaded.
  const pickedCreated = picked.filter(id => created[id] && !targeted?.[id]?.length);
  const pickedRows = (history?.rows ?? []).filter(row => picked.includes(row.id));
  const pickedTargets = pickedRows.map(row => {
    const { spend, clicks } = termTotals(row, days);
    return { keyword: row.name, asin, sku, cpc: clicks ? spend! / clicks : null };
  });

  return <><div className={ws.planningPopupBackdrop} role="dialog" aria-modal="true" aria-label={title} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`${ws.planningPopupPanel} ${ws.planningPopupWide}`}>
      <button type="button" className={ws.planningPopupClose} aria-label={`Close ${title}`} autoFocus onClick={onClose}><X aria-hidden="true" /></button>
      <header className={s.header}>
        <div><h3>{title}</h3><p>{productName}{history ? ` · ${shortDate(history.slices.at(days / -30)!.startDate)} – ${shortDate(history.slices.at(-1)!.endDate)} · ${rows.length} ${rows.length === 1 ? "row" : "rows"}` : ""}</p></div>
        <div className={s.controls}>
          <FilterSelect label="Show" value={filter} options={FILTERS[kind].map(option => [option, option === "All" ? "All types" : option])} onChange={setFilter} />
          {kind === "str" ? <FilterSelect label="Targeting" value={targetedFilter} disabled={!targeted} options={TARGETED_FILTERS.map(option => [option, option === "All" ? "Any targeting" : option])} onChange={setTargetedFilter} /> : null}
          <FilterSelect label="Date range" value={days} options={([30, 60, 90] as const).map(option => [option, `Last ${option} days`])} onChange={setDays} />
          {kind === "str" ? <><FilterSelect label="Search term rule" value={saved.picked} disabled={!saved.rules.length} options={[["", saved.rules.length ? "No rule" : "No rules yet"], ...saved.rules.map(item => [item.id, item.name] as const)]} onChange={picked => setSaved(saveTermRules({ ...saved, picked }))} />
            <button type="button" className={s.gear} aria-haspopup="dialog" aria-label="Search term rules" title="Search term rules" onClick={() => setEditingRules(true)}><Settings aria-hidden="true" /></button></> : null}
        </div>
      </header>
      {history ? <p className={s.note}>Click a {noun.toLowerCase()} for its full history, or a number for that metric only. Sales from the last 7 days can still grow. Sales trend compares the last 7 days with the 7 before: blue is up 20% or more, red is down 20% or more, gray is steady or under 3 orders.{kind === "str" ? " A check means this product already targets the term or ASIN itself, an X means it does not; point at the mark for the match type. A blue check means you made a campaign file for it here and Scale Insights has not reported it yet. Tick search terms to create campaigns for them or negate them." : ""}{kind === "targets" ? " Scale Insights reports each target for its whole campaign, so a campaign shared with other products includes their numbers." : ""}{kind === "campaigns" ? " Sponsored Products and Display numbers are this product's own ad. Sponsored Brands numbers are the whole ad group, which can include other products. The link opens the campaign in Amazon Ads." : ""}</p> : null}
      {daily.error ? <LoadError state={daily} /> : null}
      {targeting.error ? <LoadError state={targeting} /> : null}
      {state.error ? <LoadError state={state} />
        : !history ? <p className={s.message} role="status">Loading from Scale Insights…</p>
        : !rows.length ? <p className={s.message} role="status">No {activeFilters.length ? `rows under “${activeFilters.join("” and “")}”` : title.toLowerCase()} with activity in the last {days} days.</p>
        : <table className={s.table} aria-label={`${title} performance, last ${days} days`}>
          <thead><tr><th scope="col">{kind === "str" ? <input type="checkbox" className={s.pick} aria-label="Select all search terms shown" checked={shownPicked === rows.length} ref={box => { if (box) box.indeterminate = shownPicked > 0 && shownPicked < rows.length; }} onChange={event => setPicked(event.target.checked ? [...new Set([...picked, ...shownIds])] : picked.filter(id => !shownIds.includes(id)))} /> : null}{noun}</th>{[{ key: "trend" as const, label: "Sales trend" }, ...TABLE_METRICS].map(({ key, label }) => {
            const active = sort.key === key;
            return <th key={key} scope="col" aria-sort={active ? sort.descending ? "descending" : "ascending" : undefined}><button type="button" disabled={key === "trend" && !recent} title={key === "trend" ? active && !sort.descending ? "Sort biggest gains first" : "Sort biggest drops first" : active && sort.descending ? "Sort lowest to highest" : "Sort highest to lowest"} onClick={() => setSort({ key, descending: active ? !sort.descending : key !== "trend" })}>{active ? sort.descending ? <ArrowDown aria-hidden="true" /> : <ArrowUp aria-hidden="true" /> : null}{label}</button></th>;
          })}</tr></thead>
          <tbody>{rows.map(({ row, totals, trend }) => { const url = amazonUrl(kind, row); return <Fragment key={row.id}>
            <tr><th scope="row">{kind === "str" ? <><input type="checkbox" className={s.pick} aria-label={`Select ${row.name}`} checked={picked.includes(row.id)} onChange={event => setPicked(event.target.checked ? [...picked, row.id] : picked.filter(id => id !== row.id))} /><TargetedMark types={targeted?.[row.id]} created={created[row.id]} /></> : null}<button type="button" aria-haspopup="dialog" title="Show performance history" onClick={() => setDetailId(row.id)}>{row.name}</button>{kind === "campaigns" ? null : <CopyIdentifierButton value={row.name} kind={noun.toLowerCase()} className={s.amazonLink} />}{url ? <a className={s.amazonLink} href={url} target="_blank" rel="noopener noreferrer" title="Open on Amazon" aria-label={`Open ${row.name} on Amazon`}><ExternalLink aria-hidden="true" /></a> : null}{row.detail || row.campaign ? <small><RowDetail row={row} /></small> : null}</th><td>{trend ? <TrendCell trend={trend} currency={history.currency} /> : <span className={s.trendLoading}>{daily.error ? "—" : "Loading…"}</span>}</td>{TABLE_METRICS.map(({ key, label }) => {
              const selected = open?.id === row.id && open.metric === key;
              return <td key={key}><button type="button" aria-expanded={selected} aria-label={`${label} ${format(key, totals[key], history.currency)}, show history for ${row.name}`} onClick={() => setOpen(selected ? null : { id: row.id, metric: key })}>{format(key, totals[key], history.currency)}</button></td>;
            })}</tr>
            {open?.id === row.id ? <tr><td colSpan={6} className={s.chartCell}><div className={s.chartHeading}><strong>{METRICS.find(item => item.key === open.metric)!.label} history</strong><GrainButtons grain={grain} onChange={setGrain} /></div><HistoryChart scope={scope} row={row} metrics={[open.metric]} days={days} grain={grain} /></td></tr> : null}
          </Fragment>; })}</tbody>
        </table>}
      {picked.length ? <div className={s.pickBar}>
        <span role="status"><strong>{picked.length} selected</strong>{hiddenPicked ? ` · ${hiddenPicked} not shown here` : ""}</span>
        {pickedCreated.length ? <button type="button" className={ws.secondaryButton} title="Use this when the campaign file was not uploaded to Amazon" onClick={() => setCreated(saveCreatedTargets(asin, Object.fromEntries(Object.entries(created).filter(([term]) => !pickedCreated.includes(term)))))}>Remove blue check</button> : null}
        <button type="button" className={ws.secondaryButton} onClick={() => setPicked([])}>Clear</button>
        <button type="button" className={ws.secondaryButton} aria-haspopup="dialog" onClick={() => setNegating(true)}>Negate</button>
        <button type="button" className={ws.primaryButton} aria-haspopup="dialog" onClick={() => setBuilding(true)}>Create campaign</button>
      </div> : null}
    </div>
  </div>
  {/* Escape closes the form only, not the panel under it. */}
  <div onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
    {building ? <CampaignBuilder targets={pickedTargets} onDownload={markCreated} onClose={() => setBuilding(false)} /> : null}
    {negating && history ? <NegateDialog days={days} money={value => format("spend", value, history.currency)} missing={pickedRows.filter(row => !termSources(row, days).length).map(row => row.name)} onClose={() => setNegating(false)}
      rows={pickedRows.flatMap(row => termSources(row, days).map(source => ({ ...source, term: row.name, id: [row.id, source.adType, source.campaignId, source.adGroupId, source.keyword].join("|") })))} /> : null}
    {editingRules ? <TermRulesDialog rules={saved.rules} onClose={() => setEditingRules(false)} onSave={rules => {
      // A new rule is used right away.
      const added = rules.findLast(item => !saved.rules.some(old => old.id === item.id));
      setSaved(saveTermRules({ rules, picked: added?.id ?? rules.find(item => item.id === saved.picked)?.id ?? "" }));
      setEditingRules(false);
    }} /> : null}
  </div>
  {detail && history ? <TermHistoryDialog scope={scope} row={detail} days={days} grain={grain} history={history} onDays={setDays} onGrain={setGrain} onClose={() => setDetailId(null)} /> : null}
  </>;
}
