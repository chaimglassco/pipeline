"use client";
import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { withPpcBasePath } from "@/lib/glassco-apps";
import { getPipelineAuthorizationHeader } from "@/lib/pipeline-session";
import { importAuditReport } from "../data/audit-import-client";
import type { DiscoveryCatalogProduct } from "../domain/product-discovery";
import { parseAuditCsv } from "../domain/ppc-audit";
import { byClicks, discoverFromBulk, discoverFromSearchQueries, ideaFromTerms, IDEA_VERDICTS, type IdeaTerm, type IdeaVerdict, type ProductIdea } from "../domain/product-discovery-ideas";
import styles from "./account-campaign-compare.module.css";
import ws from "./ppc-performance-workspace.module.css";
import w from "./weekly-import-dialog.module.css";

/** `kind` is missing on results saved before search query reports existed; those are bulk files. */
type Result = { kind?: "bulk" | "sqp"; ranAt: string; fileName: string; start: string; end: string; searchTerms: number; ideas: ProductIdea[]; unsorted: IdeaTerm[]; catalog: string[] };
const STORAGE_KEY = "glassco.ppcBulkDiscovery.v2"; // v1 search terms had no "found via" portfolios
const SHOWN = 1000;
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
  const [tab, setTab] = useState<"ideas" | "terms">("ideas");
  const [verdict, setVerdict] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"" | "clicks" | "spend" | "size">("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const queryInput = useRef<HTMLInputElement>(null);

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

  const readQueryReport = async (file: File) => {
    setError(null);
    setBusy(`Reading ${file.name}…`); setPercent(30);
    try {
      const rows = parseAuditCsv(await file.text());
      setBusy("Looking for product ideas…"); setPercent(80);
      await new Promise(resolve => setTimeout(resolve, 0)); // lets the status paint before the comparison runs
      const found = discoverFromSearchQueries(rows, known);
      if (!found.searchTerms) throw new Error("This report has no search queries.");
      setPercent(100);
      keep({ kind: "sqp", ranAt: new Date().toISOString(), fileName: file.name, start: found.start, end: found.end, searchTerms: found.searchTerms, ideas: found.ideas, unsorted: found.unsorted, catalog: found.catalog });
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
      keep({ ...result, ideas: [...result.ideas, ...found].sort(byClicks), unsorted: result.unsorted.slice(AI_BATCH) });
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "AI sorting failed. Please retry.");
    } finally { setBusy(null); }
  };

  // Every search in one list, like the Search terms sheet: idea by idea, then the searches no idea covers yet.
  const termRows = result ? [...result.ideas.flatMap(idea => idea.terms.map(term => ({ ...term, idea: idea.name, verdict: idea.verdict as string }))), ...result.unsorted.map(term => ({ ...term, idea: "", verdict: "" }))] : [];
  const ideaTerms = termRows.length - (result?.unsorted.length ?? 0);
  // One filter bar drives both tabs: verdict, text search, and sort ("size" is search-term count for ideas, impressions for searches).
  const needle = search.trim().toLowerCase();
  const sqp = result?.kind === "sqp";
  const shown = <Row extends { verdict: string; clicks: number; spend: number; volume?: number }>(rows: Row[], text: (row: Row) => string, size: (row: Row) => number) => {
    const kept = rows.filter(row => (!verdict || (verdict === "none" ? !row.verdict : row.verdict === verdict)) && (!needle || text(row).toLowerCase().includes(needle)));
    // A search query report has no ad spend, so its second sort option is search volume.
    const value = (row: Row) => sort === "size" ? size(row) : sort === "spend" ? sqp ? row.volume ?? 0 : row.spend : row.clicks;
    return sort ? [...kept].sort((a, b) => value(b) - value(a)) : kept;
  };
  const shownIdeas = shown(result?.ideas ?? [], idea => `${idea.name} ${idea.terms.map(term => term.term).join(" ")}`, idea => idea.terms.length);
  const shownTerms = shown(termRows, row => `${row.term} ${row.idea} ${(row.foundVia ?? []).join(" ")}`, row => row.impressions);
  return <section className={`${styles.compareCard} ${ws.card}`} aria-labelledby="product-discovery-upload-heading">
    <div className={ws.cardTitle}>
      <h3 id="product-discovery-upload-heading"><Upload aria-hidden="true" />Product Discovery</h3>
      <div style={{ display: "flex", gap: 8 }}>
        {result ? <button type="button" className={ws.secondaryButton} disabled={!!busy} onClick={() => {
          if (!window.confirm(`Remove ${result.fileName} and its product ideas? AI-sorted ideas are lost; upload the file again to rebuild the rest.`)) return;
          setResult(null); setError(null);
          try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* nothing saved to remove */ }
        }}>Remove file</button> : null}
        <button type="button" className={ws.secondaryButton} disabled={!!busy} onClick={() => input.current?.click()}>Upload bulk file</button>
        <button type="button" className={ws.secondaryButton} disabled={!!busy} onClick={() => queryInput.current?.click()}>Upload search query report</button>
      </div>
      <input ref={queryInput} type="file" accept=".csv" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void readQueryReport(file); }} />
      <input ref={input} type="file" accept=".xlsx,.csv" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void readFile(file); }} />
    </div>
    <p>Upload one report at a time; a new upload replaces the one shown. <strong>Bulk file:</strong> an Amazon Ads bulk file with search term data (30 to 60 days works best). Searches that got ad clicks but no order become product ideas. <strong>Search query report:</strong> Brand Analytics Search Query Performance, Brand View CSV. Searches our brand showed up for but sold nothing on become product ideas. Files are read in this browser and are not uploaded to the server.</p>
    {error ? <p role="alert" className={w.error}>{error}</p> : null}
    {busy ? <div className={w.progress}>
      <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className={w.track}><span style={{ width: `${percent}%` }} data-state="running" /></div>
      <small aria-live="polite">{percent}% · {busy}</small>
    </div> : null}
    {result ? <>
      <p>{result.fileName}{result.start ? ` · ${result.start} – ${result.end}` : ""} · {count.format(result.searchTerms)} searches read · {sqp ? "Search query report" : `${count.format(result.catalog.length)} products we sell`} · {count.format(result.ideas.length)} ideas from {count.format(ideaTerms)} searches · read {new Date(result.ranAt).toLocaleString()}</p>
      <div className={ws.discoveryTabs} role="tablist" aria-label="Product Discovery views">
        <button type="button" role="tab" aria-selected={tab === "ideas"} onClick={() => setTab("ideas")}>Product ideas <span>{count.format(result.ideas.length)}</span></button>
        <button type="button" role="tab" aria-selected={tab === "terms"} onClick={() => setTab("terms")}>Search terms <span>{count.format(termRows.length)}</span></button>
      </div>
      <div className={ws.discoveryFilters}>
        <label>Verdict<select value={verdict} onChange={event => setVerdict(event.target.value)}><option value="">All verdicts</option>{IDEA_VERDICTS.map(option => <option key={option} value={option}>{option}</option>)}<option value="none">Not sorted yet</option></select></label>
        <label>Search<input type="search" value={search} placeholder="Idea or search term" onChange={event => setSearch(event.target.value)} /></label>
        <label>Sort by<select value={sort} onChange={event => setSort(event.target.value as typeof sort)}><option value="">Default order</option><option value="clicks">Most clicks</option><option value="spend">{sqp ? "Most search volume" : "Most ad spend"}</option><option value="size">{tab === "ideas" ? "Most search terms" : "Most impressions"}</option></select></label>
        {verdict || search || sort ? <button type="button" className={ws.secondaryButton} onClick={() => { setVerdict(""); setSearch(""); setSort(""); }}>Clear</button> : null}
        <small role="status">Showing {count.format(tab === "ideas" ? shownIdeas.length : shownTerms.length)} of {count.format(tab === "ideas" ? result.ideas.length : termRows.length)}</small>
      </div>
      {tab === "ideas" ? !shownIdeas.length ? <p>{result.ideas.length ? "No product ideas match these filters." : "No product ideas were found in this file."}</p> : <div className={ws.discoveryTableWrap}>
        <table aria-label="Product ideas" className={ws.discoveryTable}>
          <thead><tr><th scope="col">Product idea</th><th scope="col">Verdict</th>{sqp ? <th scope="col" data-number>Search volume</th> : null}<th scope="col" data-number>{sqp ? "Brand clicks" : "Clicks"}</th>{sqp ? null : <th scope="col" data-number>Ad spend</th>}<th scope="col" data-number>Search terms</th><th scope="col">Top searches</th></tr></thead>
          <tbody>{shownIdeas.map(idea => <tr key={`${idea.source}:${idea.name}`}>
            <th scope="row">{idea.name}{idea.source === "ai" ? " (AI)" : ""}</th>
            <td><span className={ws.discoveryVerdict} data-verdict={idea.verdict === "Not sold" ? "new" : idea.verdict.startsWith("Check") ? "check" : "variant"}>{idea.verdict}</span></td>
            {sqp ? <td data-number>{count.format(idea.volume ?? 0)}</td> : null}<td data-number>{count.format(idea.clicks)}</td>{sqp ? null : <td data-number>{money.format(idea.spend)}</td>}<td data-number>{count.format(idea.terms.length)}</td>
            <td>{idea.terms.slice(0, 3).map(term => term.term).join(", ")}</td>
          </tr>)}</tbody>
        </table>
      </div> : <>
        {result.unsorted.length ? <p>{count.format(result.unsorted.length)} searches match no idea yet. <button type="button" className={ws.secondaryButton} disabled={!!busy} onClick={() => void sortWithAi()}>Sort the top {count.format(Math.min(AI_BATCH, result.unsorted.length))} with AI</button> This sends those search terms and our product names to the AI model.</p> : null}
        <div className={ws.discoveryTableWrap}>
          <table aria-label="Search terms" className={ws.discoveryTable}>
            <thead><tr><th scope="col">Search term</th><th scope="col">Product idea</th><th scope="col">Verdict</th>{sqp ? <th scope="col" data-number>Search volume</th> : null}<th scope="col" data-number>{sqp ? "Brand clicks" : "Clicks"}</th><th scope="col" data-number>{sqp ? "Brand impressions" : "Impressions"}</th>{sqp ? <><th scope="col" data-number>Market purchases</th><th scope="col" data-number>Median price</th></> : <><th scope="col" data-number>Ad spend</th><th scope="col">Found via (portfolio)</th></>}</tr></thead>
            <tbody>{shownTerms.slice(0, SHOWN).map(row => <tr key={`${row.idea}:${row.term}`}>
              <th scope="row">{row.term}</th><td>{row.idea || "Not sorted yet"}</td><td>{row.verdict || "—"}</td>
              {sqp ? <td data-number>{count.format(row.volume ?? 0)}</td> : null}<td data-number>{count.format(row.clicks)}</td><td data-number>{count.format(row.impressions)}</td>
              {sqp ? <><td data-number>{count.format(row.marketPurchases ?? 0)}</td><td data-number>{row.price ? money.format(row.price) : "—"}</td></> : <><td data-number>{money.format(row.spend)}</td><td>{(row.foundVia ?? []).join("; ")}</td></>}
            </tr>)}</tbody>
          </table>
        </div>
        {shownTerms.length > SHOWN ? <p>Showing the first {count.format(SHOWN)} of {count.format(shownTerms.length)} searches.</p> : null}
      </>}
    </> : null}
  </section>;
}
