"use client";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { getPipelineAuthorizationHeader } from "@/lib/pipeline-session";
import { withPpcBasePath } from "@/lib/glassco-apps";
import { termSeries, termTotals, type TermHistory, type TermHistoryKind, type TermHistoryRow, type TermMetric } from "../domain/term-history";
import ws from "./ppc-performance-workspace.module.css";
import s from "./term-history-panel.module.css";

const METRICS: { key: TermMetric; label: string }[] = [{ key: "spend", label: "Spend" }, { key: "sales", label: "Sales" }, { key: "orders", label: "Orders" }, { key: "acos", label: "ACOS" }];
const FILTERS: Record<TermHistoryKind, string[]> = { str: ["All", "Search terms", "ASINs"], targets: ["All", "Keywords", "ASINs", "Auto & other"] };
function rowGroup(kind: TermHistoryKind, row: TermHistoryRow) {
  if (/^b0[a-z0-9]{8}$/i.test(row.name)) return "ASINs";
  if (kind === "str") return "Search terms";
  return /^(exact|phrase|broad)\b/i.test(row.detail) ? "Keywords" : "Auto & other";
}
type LoadState = { history?: TermHistory; error?: string; authorizationUrl?: string };

// Reopening a panel on the same day reuses the loaded rows instead of spending more Scale Insights requests.
const loaded = new Map<string, TermHistory>();

const shortDate = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const sliceLabel = (slice: TermHistory["slices"][number]) => `${shortDate(slice.startDate)} – ${shortDate(slice.endDate)}`;
function format(metric: TermMetric, value: number | null, currency: string) {
  if (value == null) return "—";
  if (metric === "orders") return value.toLocaleString("en-US");
  if (metric === "acos") return `${value.toFixed(1)}%`;
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
}

function vercelUrl(value: unknown) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && (url.hostname === "vercel.com" || url.hostname.endsWith(".vercel.com")) ? url.toString() : undefined;
  } catch { return undefined; }
}

const WIDTH = 880, HEIGHT = 210, LEFT = 64, RIGHT = 860, TOP = 14, BOTTOM = 174;

function HistoryChart({ row, metric, days, history }: { row: TermHistoryRow; metric: TermMetric; days: 30 | 60; history: TermHistory }) {
  const [active, setActive] = useState<number | null>(null);
  const values = termSeries(row, metric, days);
  const slices = history.slices.slice(-values.length);
  const peak = Math.max(...values.map(value => value ?? 0));
  const top = metric === "orders" ? Math.max(2, Math.ceil(peak / 2) * 2) : peak || 1;
  const label = METRICS.find(item => item.key === metric)!.label;
  const x = (index: number) => LEFT + 24 + index * (RIGHT - LEFT - 48) / (values.length - 1);
  const y = (value: number) => BOTTOM - value / top * (BOTTOM - TOP);
  const step = (RIGHT - LEFT - 48) / (values.length - 1);
  // The line breaks where ACOS has no value (no sales in those days).
  const path = values.map((value, index) => value == null ? "" : `${index === 0 || values[index - 1] == null ? "M" : "L"}${x(index)} ${y(value)}`).join("");
  return <div className={s.chart} onMouseLeave={() => setActive(null)}>
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={`${label} history for ${row.name}, last ${days} days`}>
      {[0, top / 2, top].map(tick => <g key={tick}><line x1={LEFT} x2={RIGHT} y1={y(tick)} y2={y(tick)} className={s.grid} /><text x={LEFT - 8} y={y(tick) + 4} textAnchor="end">{format(metric, tick, history.currency)}</text></g>)}
      {active != null ? <line x1={x(active)} x2={x(active)} y1={TOP} y2={BOTTOM} className={s.guide} /> : null}
      <path d={path} className={s.line} />
      {values.map((value, index) => <g key={slices[index].startDate}>
        {value == null ? null : <circle cx={x(index)} cy={y(value)} r={active === index ? 6 : 4} className={s.dot} />}
        {(values.length - 1 - index) % (days / 30) === 0 ? <text x={x(index)} y={BOTTOM + 22} textAnchor="middle">{sliceLabel(slices[index])}</text> : null}
        <rect x={x(index) - step / 2} y={0} width={step} height={HEIGHT} className={s.hit} role="img" tabIndex={0} aria-label={`${sliceLabel(slices[index])}: ${label} ${value == null ? "none, no sales" : format(metric, value, history.currency)}`} onMouseEnter={() => setActive(index)} onFocus={() => setActive(index)} onBlur={() => setActive(null)} />
      </g>)}
    </svg>
    {active != null ? <div className={s.tooltip} data-side={active >= values.length / 2 ? "left" : "right"} style={{ left: `${x(active) / WIDTH * 100}%` }} aria-hidden="true">
      <strong>{sliceLabel(slices[active])}</strong>
      <dl>{METRICS.map(item => <div key={item.key} data-active={item.key === metric}><dt>{item.label}</dt><dd>{format(item.key, termSeries(row, item.key, days)[active], history.currency)}</dd></div>)}</dl>
    </div> : null}
  </div>;
}

function RangeButtons({ days, onChange }: { days: 30 | 60; onChange: (days: 30 | 60) => void }) {
  return <div className={s.range} role="group" aria-label="Date range">{([30, 60] as const).map(option => <button key={option} type="button" aria-pressed={days === option} onClick={() => onChange(option)}>{option} Days</button>)}</div>;
}

function TermHistoryDialog({ row, days, history, onDays, onClose }: { row: TermHistoryRow; days: 30 | 60; history: TermHistory; onDays: (days: 30 | 60) => void; onClose: () => void }) {
  const [metric, setMetric] = useState<TermMetric>("spend");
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
        <div><h3>{row.name}</h3><p>{row.detail ? `${row.detail} · ` : ""}{shortDate(history.slices.at(days / -5)!.startDate)} – {shortDate(history.slices.at(-1)!.endDate)}</p></div>
        <RangeButtons days={days} onChange={onDays} />
      </header>
      <div className={s.tiles} role="group" aria-label="Metric">{METRICS.map(({ key, label }) => <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}><span>{label}</span><strong>{format(key, totals[key], history.currency)}</strong></button>)}</div>
      <HistoryChart row={row} metric={metric} days={days} history={history} />
    </div>
  </div>;
}

export function TermHistoryPanel({ kind, asin, productName, today, onClose }: { kind: TermHistoryKind; asin: string; productName: string; today: string; onClose: () => void }) {
  const title = kind === "str" ? "Search Terms" : "Targets";
  const noun = kind === "str" ? "Search term" : "Target";
  const cacheKey = `${kind}:${asin}:${today}`;
  const [state, setState] = useState<LoadState>({ history: loaded.get(cacheKey) });
  const [attempt, setAttempt] = useState(0);
  const [days, setDays] = useState<30 | 60>(30);
  const [open, setOpen] = useState<{ id: string; metric: TermMetric } | null>(null);

  const [filter, setFilter] = useState("All");
  const [sort, setSort] = useState<{ key: TermMetric; descending: boolean }>({ key: "spend", descending: true });
  const [detailId, setDetailId] = useState<string | null>(null);

  useEffect(() => {
    if (loaded.has(cacheKey)) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(withPpcBasePath(`/api/dashboard/term-history?${new URLSearchParams({ asin, kind })}`), { headers: getPipelineAuthorizationHeader(), cache: "no-store", signal: controller.signal });
        const body = await response.json().catch(() => null) as { history?: TermHistory; error?: string; authorizationUrl?: string } | null;
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(body?.history?.rows)) { setState({ error: body?.error || `${title} could not be loaded.`, authorizationUrl: vercelUrl(body?.authorizationUrl) }); return; }
        loaded.set(cacheKey, body.history);
        setState({ history: body.history });
      } catch {
        if (!controller.signal.aborted) setState({ error: `${title} could not be loaded. Check your connection and try again.` });
      }
    })();
    return () => controller.abort();
  }, [asin, attempt, cacheKey, kind, title]);

  const { history } = state;
  const rows = (history?.rows ?? []).map(row => ({ row, totals: termTotals(row, days) }))
    .filter(({ row, totals }) => (totals.spend || totals.sales || totals.orders) && (filter === "All" || rowGroup(kind, row) === filter))
    .toSorted((a, b) => {
      const first = a.totals[sort.key], second = b.totals[sort.key];
      // Rows without an ACOS (no sales) stay last in both directions.
      if (first == null || second == null) return Number(first == null) - Number(second == null) || b.totals.spend! - a.totals.spend!;
      return (sort.descending ? second - first : first - second) || b.totals.spend! - a.totals.spend! || a.row.name.localeCompare(b.row.name);
    });
  const detail = history?.rows.find(row => row.id === detailId);

  return <><div className={ws.planningPopupBackdrop} role="dialog" aria-modal="true" aria-label={title} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`${ws.planningPopupPanel} ${ws.planningPopupWide}`}>
      <button type="button" className={ws.planningPopupClose} aria-label={`Close ${title}`} autoFocus onClick={onClose}><X aria-hidden="true" /></button>
      <header className={s.header}>
        <div><h3>{title}</h3><p>{productName}{history ? ` · ${shortDate(history.slices.at(days / -5)!.startDate)} – ${shortDate(history.slices.at(-1)!.endDate)} · ${rows.length} ${rows.length === 1 ? "row" : "rows"}` : ""}</p></div>
        <div className={s.controls}>
          <div className={s.range} role="group" aria-label="Show">{FILTERS[kind].map(option => <button key={option} type="button" aria-pressed={filter === option} onClick={() => setFilter(option)}>{option}</button>)}</div>
          <RangeButtons days={days} onChange={setDays} />
        </div>
      </header>
      {history ? <p className={s.note}>Click a {noun.toLowerCase()} for its full history, or a number for that metric only. History runs in 5-day steps. Sales from the last 7 days can still grow.{kind === "targets" ? " Scale Insights reports each target for its whole campaign, so a campaign shared with other products includes their numbers." : ""}</p> : null}
      {state.error ? <div className={s.message} role="alert"><span>{state.error}</span>{state.authorizationUrl ? <a href={state.authorizationUrl}>Connect Scale Insights</a> : <button type="button" className={ws.secondaryButton} onClick={() => { setState({}); setAttempt(value => value + 1); }}>Try again</button>}</div>
        : !history ? <p className={s.message} role="status">Loading 60 days from Scale Insights. This can take up to a minute…</p>
        : !rows.length ? <p className={s.message} role="status">No {filter === "All" ? title.toLowerCase() : `rows under “${filter}”`} with activity in the last {days} days.</p>
        : <table className={s.table} aria-label={`${title} performance, last ${days} days`}>
          <thead><tr><th scope="col">{noun}</th>{METRICS.map(({ key, label }) => {
            const active = sort.key === key;
            return <th key={key} scope="col" aria-sort={active ? sort.descending ? "descending" : "ascending" : undefined}><button type="button" title={active && sort.descending ? "Sort lowest to highest" : "Sort highest to lowest"} onClick={() => setSort({ key, descending: !(active && sort.descending) })}>{active ? sort.descending ? <ArrowDown aria-hidden="true" /> : <ArrowUp aria-hidden="true" /> : null}{label}</button></th>;
          })}</tr></thead>
          <tbody>{rows.map(({ row, totals }) => <Fragment key={row.id}>
            <tr><th scope="row"><button type="button" aria-haspopup="dialog" title="Show performance history" onClick={() => setDetailId(row.id)}>{row.name}</button>{row.detail ? <small>{row.detail}</small> : null}</th>{METRICS.map(({ key, label }) => {
              const selected = open?.id === row.id && open.metric === key;
              return <td key={key}><button type="button" aria-expanded={selected} aria-label={`${label} ${format(key, totals[key], history.currency)}, show history for ${row.name}`} onClick={() => setOpen(selected ? null : { id: row.id, metric: key })}>{format(key, totals[key], history.currency)}</button></td>;
            })}</tr>
            {open?.id === row.id ? <tr><td colSpan={5} className={s.chartCell}><strong>{METRICS.find(item => item.key === open.metric)!.label} history</strong><HistoryChart row={row} metric={open.metric} days={days} history={history} /></td></tr> : null}
          </Fragment>)}</tbody>
        </table>}
    </div>
  </div>
  {detail && history ? <TermHistoryDialog row={detail} days={days} history={history} onDays={setDays} onClose={() => setDetailId(null)} /> : null}
  </>;
}
