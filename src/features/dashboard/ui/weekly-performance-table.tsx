"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { addDaysIso, type GoalDataState, type WeeklyPpcReport } from "../domain/ppc-dashboard-state";
import ws from "./ppc-performance-workspace.module.css";

type WeeklyTableMetric =
  | "ppcImpressions"
  | "ppcClicks"
  | "cpc"
  | "spend"
  | "ppcSales"
  | "ppcOrders"
  | "ppcUnits"
  | "organicSales"
  | "organicOrders"
  | "organicUnits"
  | "totalSales"
  | "totalOrders"
  | "totalUnits"
  | "acos"
  | "tacos";

type WeeklyTableMetricDefinition = {
  key: WeeklyTableMetric;
  label: string;
  kind: "number" | "currency" | "percentage";
  group: "total" | "sales" | "orders" | "efficiency" | "traffic";
};

const WEEKLY_TABLE_METRICS: readonly WeeklyTableMetricDefinition[] = [
  { key: "totalSales", label: "Total Sales", kind: "currency", group: "total" },
  { key: "totalOrders", label: "Total Orders", kind: "number", group: "total" },
  { key: "totalUnits", label: "Total Units", kind: "number", group: "total" },
  { key: "spend", label: "Spend", kind: "currency", group: "sales" },
  { key: "ppcSales", label: "PPC Sales", kind: "currency", group: "sales" },
  { key: "organicSales", label: "Organic Sales", kind: "currency", group: "sales" },
  { key: "ppcOrders", label: "PPC Orders", kind: "number", group: "orders" },
  { key: "organicOrders", label: "Organic Orders", kind: "number", group: "orders" },
  { key: "acos", label: "ACOS", kind: "percentage", group: "efficiency" },
  { key: "tacos", label: "TACOS", kind: "percentage", group: "efficiency" },
  { key: "ppcImpressions", label: "Impressions", kind: "number", group: "traffic" },
  { key: "ppcClicks", label: "Clicks", kind: "number", group: "traffic" },
  { key: "cpc", label: "CPC", kind: "currency", group: "traffic" },
];

const WEEKLY_GROUP_LABELS: Record<WeeklyTableMetricDefinition["group"], string> = {
  total: "TOTAL",
  sales: "SALES",
  orders: "ORDERS",
  efficiency: "EFFICIENCY",
  traffic: "TRAFFIC",
};

const EDITABLE_METRICS = new Set<WeeklyTableMetric>([
  "ppcImpressions",
  "ppcClicks",
  "ppcUnits",
  "spend",
  "ppcSales",
  "ppcOrders",
]);

export type WeeklyTableColumn = {
  weekStart: string;
  report: WeeklyPpcReport | null;
  dataState: GoalDataState | null;
  source?: "Manual";
};

function numericValue(value: string) {
  const parsed = Number(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function metricValue(report: WeeklyPpcReport | null, key: WeeklyTableMetric) {
  return report?.[key] as number | undefined;
}

function formatMetric(value: number | undefined, kind: WeeklyTableMetricDefinition["kind"]) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (kind === "currency") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);
  }
  if (kind === "percentage") {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value)}%`;
  }
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.round(value));
}

function tableDateParts(weekStart: string) {
  const start = new Date(`${weekStart}T12:00:00Z`);
  const end = new Date(`${addDaysIso(weekStart, 6)}T12:00:00Z`);
  const format = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
  return { start: format.format(start), end: format.format(end) };
}

export function WeeklyPerformanceTable({
  columns,
  selectedWeekStart,
  importedLocked,
  onChange,
}: {
  columns: WeeklyTableColumn[];
  selectedWeekStart: string;
  importedLocked: boolean;
  onChange: (patch: Partial<WeeklyPpcReport>) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const topScrollRef = useRef<HTMLDivElement>(null);
  const [scrollWidth, setScrollWidth] = useState(0);
  const latestWeekStart = columns.at(-1)?.weekStart;
  // Columns run oldest to newest; open scrolled to the newest week.
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    if (topScrollRef.current && scrollRef.current) topScrollRef.current.scrollLeft = scrollRef.current.scrollLeft;
  }, [latestWeekStart, scrollWidth]);
  // The table sits in a sideways-scrolling box, where CSS sticky cannot follow the page; so the date header is shifted down by however far the table's top has scrolled out of view.
  useEffect(() => {
    const wrap = scrollRef.current;
    const head = wrap?.querySelector("thead");
    let scroller = wrap?.parentElement ?? null;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const bar = topScrollRef.current;
    if (!wrap || !head || !scroller || !bar) return;
    const page = scroller;
    const update = () => {
      // The scrollbar above the table is sticky; the header sits right under wherever it currently is.
      const hidden = bar.getBoundingClientRect().bottom - wrap.getBoundingClientRect().top;
      const limit = wrap.offsetHeight - head.offsetHeight * 2; // stop before the header leaves the table
      wrap.style.setProperty("--head-shift", `${Math.max(0, Math.min(hidden, limit))}px`);
    };
    update();
    page.addEventListener("scroll", update, { passive: true });
    return () => page.removeEventListener("scroll", update);
  }, []);
  // The horizontal scrollbar sits above the table so it can be reached without scrolling to the bottom.
  useEffect(() => {
    const table = scrollRef.current;
    if (!table) return;
    const measure = () => setScrollWidth(table.scrollWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    if (table.firstElementChild) observer.observe(table.firstElementChild);
    return () => observer.disconnect();
  }, []);
  const syncScroll = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
  };
  const cellInput = (
    definition: WeeklyTableMetricDefinition,
    column: WeeklyTableColumn,
    value: number | undefined,
  ) => {
    const isSelected = column.weekStart === selectedWeekStart;
    const editable = isSelected && !importedLocked && EDITABLE_METRICS.has(definition.key);
    if (!editable || value == null) {
      const missingUnits = value == null && (definition.key === "ppcUnits" || definition.key === "organicUnits");
      return (
        <span className={value == null ? ws.weeklyUnavailable : undefined}
          title={missingUnits ? "Scale Insights API has not supplied the exact PPC/Organic Units split for this week." : undefined}>
          {missingUnits ? "Unavailable" : formatMetric(value, definition.kind)}
        </span>
      );
    }
    return (
      <input
        aria-label={definition.label}
        inputMode="decimal"
        value={definition.kind === "currency" ? value.toFixed(2) : String(Math.round(value))}
        onChange={event => onChange({ [definition.key]: numericValue(event.target.value) })}
      />
    );
  };

  return (
    <div className={ws.weeklyTableScroller}>
    <div ref={topScrollRef} className={ws.weeklyTableTopScroll} aria-hidden="true" onScroll={() => syncScroll(topScrollRef.current, scrollRef.current)}>
      <div style={{ width: scrollWidth }} />
    </div>
    <div ref={scrollRef} className={ws.weeklyTableWrap} onScroll={() => syncScroll(scrollRef.current, topScrollRef.current)}>
      <table className={ws.weeklyTable} aria-label="Six-week performance">
        <thead>
          <tr>
            <th scope="col">Metric</th>
            {columns.map(column => {
              const dates = tableDateParts(column.weekStart);
              const selected = column.weekStart === selectedWeekStart;
              return (
                <th
                  key={column.weekStart}
                  scope="col"
                  className={selected ? ws.weeklySelectedColumn : undefined}
                  aria-label={`${dates.start} to ${dates.end}${selected ? ", selected week" : ""}`}
                >
                  <span>{dates.start}</span>
                  <span>{dates.end}</span>
                  <small>{column.source ? `${column.source} · ` : ""}{selected ? "Selected · " : ""}{column.dataState ?? "Saved"}</small>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {WEEKLY_TABLE_METRICS.map((definition, index) => {
            const previousGroup = WEEKLY_TABLE_METRICS[index - 1]?.group;
            const startsGroup = previousGroup !== definition.group;
            return (
              <Fragment key={definition.key}>
                {startsGroup ? (
                  <tr className={ws.weeklyGroupHeader} aria-label={`${WEEKLY_GROUP_LABELS[definition.group]} section`}>
                    <td colSpan={columns.length + 1}><span>{WEEKLY_GROUP_LABELS[definition.group]}</span></td>
                  </tr>
                ) : null}
                <tr>
                  <th scope="row">{definition.label}</th>
                  {columns.map(column => {
                    const value = metricValue(column.report, definition.key);
                    return (
                      <td
                        key={column.weekStart}
                        className={column.weekStart === selectedWeekStart ? ws.weeklySelectedColumn : undefined}
                      >
                        {cellInput(definition, column, value)}
                      </td>
                    );
                  })}
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
    </div>
  );
}
