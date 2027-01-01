"use client";
import { CheckCircle2, FileUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatWeekRange } from "../domain/ppc-dashboard-state";
import type { WeeklyImportHistoryEntry } from "../domain/weekly-csv-import";
import s from "./manual-weekly-metrics.module.css";
import w from "./weekly-import-dialog.module.css";

export type WeeklyImportProgress = { percent: number; label: string };
/** `notice`: a caveat about the imported numbers themselves (for example ad sales Amazon has not finished crediting). */
export type WeeklyImportOutcome = { products: number; missing: number; warning: string; notice?: string };

const norm = (text: string) => text.replace(/^﻿/, "").toLowerCase().replace(/[^a-z0-9,]/g, "").split(",");
const SLOTS = [
  { key: "ppc", title: "PPC Report", hint: "Amazon bulk file (.xlsx), or Scale Insights Products export (ProductStats.csv).", columns: ["asin", "spent", "sales"], accept: ".csv,text/csv,.xlsx", pick: "Choose file" },
  { key: "business", title: "Business Report", hint: "Amazon Business Report by Child ASIN.", columns: ["childasin", "orderedproductsales"], accept: ".csv,text/csv", pick: "Choose CSV" },
  { key: "sb", title: "SB Report", hint: "Optional. Amazon Sponsored Brands Purchased product report, with the bulk file, to add SB spend and sales per product.", columns: [], accept: ".csv,text/csv,.xlsx", pick: "Choose file" },
] as const;

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function WeeklyImportDialog({ weekStart: initialWeekStart, weekOptions, history, sponsoredBrandsWeeks = [], onImport, onClose }: {
  weekStart: string;
  /** Week starts the files can be applied to, newest first. */
  weekOptions: string[];
  history: WeeklyImportHistoryEntry[];
  /** Week starts whose saved ad numbers include Sponsored Brands from an SB Report. */
  sponsoredBrandsWeeks?: string[];
  onImport: (files: File[], weekStart: string, progress: (step: WeeklyImportProgress) => void, sbReport?: File | null) => Promise<WeeklyImportOutcome>;
  onClose: () => void;
}) {
  const [ppcFile, setPpcFile] = useState<File | null>(null);
  const [businessFile, setBusinessFile] = useState<File | null>(null);
  const [sbFile, setSbFile] = useState<File | null>(null);
  const files = [ppcFile, businessFile].filter((file): file is File => !!file);
  const [weekStart, setWeekStart] = useState(initialWeekStart);
  const [importedWeek, setImportedWeek] = useState(initialWeekStart);
  const [progress, setProgress] = useState<WeeklyImportProgress | null>(null);
  const [outcome, setOutcome] = useState<WeeklyImportOutcome | null>(null);
  const [error, setError] = useState("");
  const busy = progress != null && progress.percent < 100 && !error;
  // A PPC Report replaces all saved ad numbers, so without the SB Report the Sponsored Brands part is lost.
  const dropsSponsoredBrands = !!ppcFile && !sbFile && sponsoredBrandsWeeks.includes(weekStart);
  const dialog = useRef<HTMLDivElement>(null);
  const previousImport = history.find(entry => entry.weekStart === weekStart);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; dialog.current?.querySelector<HTMLElement>("select,input,button")?.focus(); return () => previous?.focus(); }, []);

  const run = async () => {
    setError(""); setOutcome(null); setProgress({ percent: 0, label: "Starting…" });
    try {
      const result = await onImport(files, weekStart, setProgress, sbFile);
      setImportedWeek(weekStart);
      setOutcome(result);
      setPpcFile(null); setBusinessFile(null); setSbFile(null);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "The files could not be imported.");
    }
  };

  return <div className={s.backdrop} onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={dialog} className={s.dialog} role="dialog" aria-modal="true" aria-labelledby="weekly-import-heading" onKeyDown={event => {
      if (event.key === "Escape" && !busy) onClose();
      if (event.key !== "Tab") return;
      const items = Array.from(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),select:not(:disabled)") ?? []);
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
      <header><h2 id="weekly-import-heading">Import week from CSV</h2><button type="button" onClick={onClose} disabled={busy} aria-label="Close import">×</button></header>
      <label className={w.week}><span>Apply to week</span>
        <select value={weekStart} disabled={busy} onChange={event => { setWeekStart(event.target.value); setOutcome(null); setError(""); setProgress(null); }}>
          {[...new Set([weekStart, ...weekOptions])].sort((a, b) => b.localeCompare(a)).map(option => <option key={option} value={option}>{formatWeekRange(option)}</option>)}
        </select></label>
      <p>Upload the PPC Report (Amazon bulk file or Scale Insights export), the Business Report, or both, exported for exactly <strong>{formatWeekRange(weekStart)}</strong>. A file you leave out keeps its saved numbers. No Scale Insights requests are used.</p>
      {previousImport ? <p className={w.notice} role="note">Already imported {when(previousImport.importedAt)} by {previousImport.by} ({previousImport.files.join(" + ")}). Importing again replaces those numbers; it does not add to them.</p> : null}
      <div className={w.slots}>
        {SLOTS.map(slot => {
          const file = { ppc: ppcFile, business: businessFile, sb: sbFile }[slot.key];
          const setFile = { ppc: setPpcFile, business: setBusinessFile, sb: setSbFile }[slot.key];
          return <section key={slot.key} className={w.slot} aria-label={slot.title}>
            <h3>{slot.title}</h3>
            <small>{slot.hint}</small>
            <label className={w.picker} data-chosen={file ? "true" : undefined}><FileUp aria-hidden="true" /><span>{file ? file.name : slot.pick}</span>
              <input className="sr-only" type="file" accept={slot.accept} aria-label={`Choose ${slot.title} CSV`} disabled={busy} onChange={async event => {
                const chosen = event.target.files?.[0] ?? null;
                event.target.value = "";
                setOutcome(null); setError(""); setProgress(null);
                if (!chosen) return;
                // A bulk workbook is too large to check here; it is validated when Import runs.
                if (slot.key === "sb" || slot.key === "ppc" && /\.xlsx$/i.test(chosen.name)) { setFile(chosen); return; }
                const header = norm((await chosen.text()).split(/\r?\n/, 1)[0] ?? "");
                if (!(slot.columns as readonly string[]).every(column => header.includes(column))) { setError(`${chosen.name} is not a ${slot.title} export. ${slot.hint}`); return; }
                setFile(chosen);
              }} /></label>
            {file ? <button type="button" className={w.clear} disabled={busy} onClick={() => setFile(null)} aria-label={`Remove ${slot.title} file`}>Remove</button> : null}
          </section>;
        })}
      </div>
      {dropsSponsoredBrands ? <p className={w.notice} role="alert"><strong>This will remove Sponsored Brands numbers.</strong> The numbers saved for {formatWeekRange(weekStart)} include an SB Report. Importing this PPC Report without one removes that Sponsored Brands spend and sales. To keep them, use the Amazon bulk file and add the SB Report for the same week.</p> : null}
      {progress ? <div className={w.progress}>
        <div role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} className={w.track}><span style={{ width: `${progress.percent}%` }} data-state={error ? "error" : progress.percent === 100 ? "done" : "running"} /></div>
        <small aria-live="polite">{error ? "Import stopped." : progress.label}</small>
      </div> : null}
      {error ? <p className={w.error} role="alert">{error}</p> : null}
      {outcome ? <p className={w.done} role="status"><CheckCircle2 aria-hidden="true" />Completed: {outcome.products} products updated for {formatWeekRange(importedWeek)}.{outcome.missing ? ` ${outcome.missing} not in the files kept their data.` : ""}{outcome.warning ? ` ${outcome.warning}` : ""}</p> : null}
      {outcome?.notice ? <p className={w.notice}>{outcome.notice}</p> : null}
      <footer><button type="button" onClick={onClose} disabled={busy}>{outcome ? "Done" : "Cancel"}</button><button type="button" onClick={() => void run()} disabled={busy || !files.length}>{busy ? "Importing…" : "Import"}</button></footer>
      <section className={w.history} aria-labelledby="weekly-import-history">
        <h3 id="weekly-import-history">Upload history</h3>
        {!history.length ? <p>No uploads yet.</p> : <div className={w.historyScroll}><table>
          <thead><tr><th scope="col">Uploaded</th><th scope="col">Week</th><th scope="col">Products</th><th scope="col">By</th><th scope="col">Files</th></tr></thead>
          <tbody>{history.map(entry => <tr key={entry.id}><td>{when(entry.importedAt)}</td><td>{formatWeekRange(entry.weekStart)}</td><td>{entry.products}</td><td>{entry.by}</td><td>{entry.files.join(", ")}</td></tr>)}</tbody>
        </table></div>}
      </section>
    </div>
  </div>;
}
