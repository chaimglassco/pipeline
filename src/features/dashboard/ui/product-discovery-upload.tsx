"use client";
import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { withPpcBasePath } from "@/lib/glassco-apps";
import { getPipelineAuthorizationHeader } from "@/lib/pipeline-session";
import { importAuditReport } from "../data/audit-import-client";
import type { DiscoveryCatalogProduct } from "../domain/product-discovery";
import { discoverFromBulk, ideaFromTerms, type IdeaTerm, type IdeaVerdict, type ProductIdea } from "../domain/product-discovery-ideas";
import styles from "./account-campaign-compare.module.css";
import ws from "./ppc-performance-workspace.module.css";
import w from "./weekly-import-dialog.module.css";

type Result = { ranAt: string; fileName: string; start: string; end: string; searchTerms: number; ideas: ProductIdea[]; unsorted: IdeaTerm[]; catalog: string[] };
const STORAGE_KEY = "glassco.ppcBulkDiscovery.v1";
const SHOWN = 200;
const AI_BATCH = 400; // matches the limit of /api/dashboard/product-discovery/ideas
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const count = new Intl.NumberFormat("en-US");

function savedResult(): Result | null {
  // shortcut: last upload is kept per browser only, like the Scale Insights scan below.
  try { const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null"); return Array.isArray(value?.ideas) && Array.isArray(value?.unsorted) ? value : null; } catch { return null; }
}

/** Product ideas from an uploaded Amazon bulk file: fixed rules first, then optional AI sorting of what is left. */
export function ProductDiscoveryUpload({ known }: { known: DiscoveryCatalogProduct[] }) {
  const [result, setResult] = useState<Result | null>(() => typeof window === "undefined" ? null : savedResult());
  const [busy, setBusy] = useState<string | null>(null);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const keep = (next: Result) => {
    setResult(next);
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* still shown for this visit */ }
  };

  const readFile = async (file: File) => {
    setError(null);
    setBusy(`Reading ${file.name}…`); setPercent(5);
    try {
      // The reader reports steps, not a percentage, so each step moves the bar toward 75%.
      const imported = await importAuditReport({ kind: "ppc", file, today: new Date().toISOString().slice(0, 10) }, undefined, message => { setBusy(message); setPercent(current => Math.min(75, current + 12)); });
      if (imported.kind !== "ppc") return;
      setBusy("Looking for product ideas…"); setPercent(85);
      await new Promise(resolve => setTimeout(resolve, 0)); // lets the status paint before the comparison runs
      const found = discoverFromBulk(imported.ads, known);
      if (!found.searchTerms) throw new Error("This file has no shopper search terms. In Amazon Ads bulk operations, include search term data and export again.");
      setPercent(100);
      keep({ ranAt: new Date().toISOString(), fileName: file.name, start: imported.period?.start ?? "", end: imported.period?.end ?? "", searchTerms: found.searchTerms, ideas: found.ideas, unsorted: found.unsorted, catalog: found.catalog });
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "Could not read this report.");
    } finally { setBusy(null); }
  };

  const sortWithAi = async () => {
    if (!result) return;
    setError(null);
    setBusy("Sorting searches with AI…"); setPercent(50);
    const batch = result.unsorted.slice(0, AI_BATCH);
    try {
      const response = await fetch(withPpcBasePath("/api/dashboard/product-discovery/ideas"), { method: "POST", headers: { ...getPipelineAuthorizationHeader(), "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ terms: batch.map(term => term.term), catalog: result.catalog }) });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.ideas)) throw new Error(data.error || "AI sorting failed. Please retry.");
      const byTerm = new Map(batch.map(term => [term.term, term]));
      const found = (data.ideas as { name: string; verdict: IdeaVerdict; terms: string[] }[]).map(idea => ideaFromTerms(idea.name, idea.verdict, "ai", idea.terms.flatMap(term => byTerm.get(term) ?? []))).filter(idea => idea.terms.length);
      // Searches the AI left out of every idea are ones we already sell or too vague, so the whole batch leaves the pile.
      keep({ ...result, ideas: [...result.ideas, ...found].sort((a, b) => b.clicks - a.clicks || b.spend - a.spend), unsorted: result.unsorted.slice(AI_BATCH) });
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "AI sorting failed. Please retry.");
    } finally { setBusy(null); }
  };

  const ideaTerms = result?.ideas.reduce((sum, idea) => sum + idea.terms.length, 0) ?? 0;
  return <section className={`${styles.compareCard} ${ws.card}`} aria-labelledby="product-discovery-upload-heading">
    <div className={ws.cardTitle}>
      <h3 id="product-discovery-upload-heading"><Upload aria-hidden="true" />Product Discovery</h3>
      <button type="button" className={ws.secondaryButton} disabled={!!busy} onClick={() => input.current?.click()}>{result ? "Upload another file" : "Upload bulk file"}</button>
      <input ref={input} type="file" accept=".xlsx,.csv" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void readFile(file); }} />
    </div>
    <p>Upload an Amazon Ads bulk file that includes search term data (30 to 60 days works best). Searches that got ad clicks but no order are grouped into product ideas we do not sell yet. What we sell is read from the Product Ad rows of the same file. The file is read in this browser and is not uploaded to the server.</p>
    {error ? <p role="alert" className={w.error}>{error}</p> : null}
    {busy ? <div className={w.progress}>
      <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className={w.track}><span style={{ width: `${percent}%` }} data-state="running" /></div>
      <small aria-live="polite">{percent}% · {busy}</small>
    </div> : null}
    {result ? <>
      <p>{result.fileName}{result.start ? ` · ${result.start} – ${result.end}` : ""} · {count.format(result.searchTerms)} searches read · {count.format(result.catalog.length)} products we sell · {count.format(result.ideas.length)} ideas from {count.format(ideaTerms)} searches · read {new Date(result.ranAt).toLocaleString()}</p>
      {!result.ideas.length ? <p>No product ideas were found in this file.</p> : <div style={{ overflowX: "auto" }}>
        <table aria-label="Product ideas from the bulk file" className={ws.weeklyTable}>
          <thead><tr>{["Product idea", "Verdict", "Clicks", "Ad spend", "Searches"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{result.ideas.map(idea => <tr key={`${idea.source}:${idea.name}`}>
            <th scope="row"><details><summary>{idea.name}{idea.source === "ai" ? " (AI)" : ""}</summary><ul>{idea.terms.map(term => <li key={term.term}>{term.term} · {count.format(term.clicks)} clicks · {money.format(term.spend)}</li>)}</ul></details></th>
            <td>{idea.verdict}</td><td>{count.format(idea.clicks)}</td><td>{money.format(idea.spend)}</td><td>{count.format(idea.terms.length)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {result.unsorted.length ? <p>{count.format(result.unsorted.length)} more searches match no idea yet. <button type="button" className={ws.secondaryButton} disabled={!!busy} onClick={() => void sortWithAi()}>Sort the top {count.format(Math.min(AI_BATCH, result.unsorted.length))} with AI</button> This sends those search terms and our product names to the AI model.</p> : null}
      {result.unsorted.length ? <div style={{ overflowX: "auto" }}>
        <table aria-label="Searches with no idea yet" className={ws.weeklyTable}>
          <thead><tr>{["Search term", "Clicks", "Impressions", "Ad spend"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{result.unsorted.slice(0, SHOWN).map(term => <tr key={term.term}><th scope="row">{term.term}</th><td>{count.format(term.clicks)}</td><td>{count.format(term.impressions)}</td><td>{money.format(term.spend)}</td></tr>)}</tbody>
        </table>
        {result.unsorted.length > SHOWN ? <p>Showing the top {SHOWN} of {count.format(result.unsorted.length)} searches.</p> : null}
      </div> : null}
    </> : null}
  </section>;
}
