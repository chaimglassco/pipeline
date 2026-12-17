"use client";
import { X } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { getPipelineAuthorizationHeader } from "@/lib/pipeline-session";
import { withPpcBasePath } from "@/lib/glassco-apps";
import { termSeries, termTotals, type TermHistory, type TermHistoryKind, type TermHistoryRow, type TermMetric } from "../domain/term-history";
import ws from "./ppc-performance-workspace.module.css";
import s from "./term-history-panel.module.css";

const METRICS: { key: TermMetric; label: string }[] = [{ key: "spend", label: "Spend" }, { key: "sales", label: "Sales" }, { key: "orders", label: "Orders" }, { key: "acos", label: "ACOS" }];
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

export function TermHistoryPanel({ kind, asin, productName, today, onClose }: { kind: TermHistoryKind; asin: string; productName: string; today: string; onClose: () => void }) {
  const title = kind === "str" ? "Search Terms" : "Targets";
  const noun = kind === "str" ? "Search term" : "Target";
  const cacheKey = `${kind}:${asin}:${today}`;
  const [state, setState] = useState<LoadState>({ history: loaded.get(cacheKey) });
  const [attempt, setAttempt] = useState(0);
  const [days, setDays] = useState<30 | 60>(30);
  const [open, setOpen] = useState<{ id: string; metric: TermMetric } | null>(null);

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
    .filter(({ totals }) => totals.spend || totals.sales || totals.orders)
    .toSorted((a, b) => b.totals.spend! - a.totals.spend! || b.totals.sales! - a.totals.sales! || a.row.name.localeCompare(b.row.name));

  return <div className={ws.planningPopupBackdrop} role="dialog" aria-modal="true" aria-label={title} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`${ws.planningPopupPanel} ${ws.planningPopupWide}`}>
      <button type="button" className={ws.planningPopupClose} aria-label={`Close ${title}`} autoFocus onClick={onClose}><X aria-hidden="true" /></button>
      <header className={s.header}>
        <div><h3>{title}</h3><p>{productName}{history ? ` · ${shortDate(history.slices.at(days / -5)!.startDate)} – ${shortDate(history.slices.at(-1)!.endDate)} · ${rows.length} ${rows.length === 1 ? "row" : "rows"}` : ""}</p></div>
        <div className={s.range} role="group" aria-label="Date range">{([30, 60] as const).map(option => <button key={option} type="button" aria-pressed={days === option} onClick={() => setDays(option)}>{option} Days</button>)}</div>
      </header>
      {history ? <p className={s.note}>Click any number to see its history in 5-day steps. Sales from the last 7 days can still grow.{kind === "targets" ? " Scale Insights reports each target for its whole campaign, so a campaign shared with other products includes their numbers." : ""}</p> : null}
      {state.error ? <div className={s.message} role="alert"><span>{state.error}</span>{state.authorizationUrl ? <a href={state.authorizationUrl}>Connect Scale Insights</a> : <button type="button" className={ws.secondaryButton} onClick={() => { setState({}); setAttempt(value => value + 1); }}>Try again</button>}</div>
        : !history ? <p className={s.message} role="status">Loading 60 days from Scale Insights. This can take up to a minute…</p>
        : !rows.length ? <p className={s.message} role="status">No {title.toLowerCase()} with activity in the last {days} days.</p>
        : <table className={s.table} aria-label={`${title} performance, last ${days} days`}>
          <thead><tr><th scope="col">{noun}</th>{METRICS.map(metric => <th key={metric.key} scope="col">{metric.label}</th>)}</tr></thead>
          <tbody>{rows.map(({ row, totals }) => <Fragment key={row.id}>
            <tr><th scope="row">{row.name}{row.detail ? <small>{row.detail}</small> : null}</th>{METRICS.map(({ key, label }) => {
              const selected = open?.id === row.id && open.metric === key;
              return <td key={key}><button type="button" aria-expanded={selected} aria-label={`${label} ${format(key, totals[key], history.currency)}, show history for ${row.name}`} onClick={() => setOpen(selected ? null : { id: row.id, metric: key })}>{format(key, totals[key], history.currency)}</button></td>;
            })}</tr>
            {open?.id === row.id ? <tr><td colSpan={5} className={s.chartCell}><strong>{METRICS.find(item => item.key === open.metric)!.label} history</strong><HistoryChart row={row} metric={open.metric} days={days} history={history} /></td></tr> : null}
          </Fragment>)}</tbody>
        </table>}
    </div>
  </div>;
}
