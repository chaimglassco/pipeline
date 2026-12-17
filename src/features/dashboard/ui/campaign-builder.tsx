"use client";

import { useEffect, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import { BIDDING_STRATEGIES, campaignBulkRows, DEFAULT_CAMPAIGN_SETTINGS, parseSkus, planCampaigns, SP_BULK_HEADER, SP_BULK_SHEET, type CampaignSettings, type CampaignTarget, type KeywordMatchType } from "../domain/campaign-bulk";
import { importAuditReport, savedPortfolios } from "../data/audit-import-client";
import s from "./campaign-builder.module.css";

/** The last settings used, so the next build starts from them. */
const SETTINGS_KEY = "glassco.campaignBuilder.v1";
const MATCH_TYPES: KeywordMatchType[] = ["exact", "phrase", "broad"];
const STRUCTURES = [["single", "One campaign per keyword"], ["grouped", "Several keywords per campaign"]] as const;
const count = (n: number) => n.toLocaleString();
/** Most keywords the bid popup lists at once; its search box reaches the rest. */
const BIDS_SHOWN = 200;
type BidKeyword = { key: string; text: string; cpc?: number | null };
const localDate = () => { const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/** Popup over the builder that sets a bid for single keywords; an empty box keeps the default bid. The row above the list changes the bids of every keyword shown at once. */
function BidEditor({ keywords, bids, defaultBid, onChange, onClose }: { keywords: BidKeyword[]; bids: Record<string, number>; defaultBid: number; onChange: (bids: Record<string, number>) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  // Change for every keyword shown: set one bid, or move each up or down by an amount or a percent of its own bid or of its CPC. One list picks all three parts, kept as "mode unit base".
  // A list with CPC (terms from a report) changes bids from the CPC only; one without it changes them from the bid.
  const showCpc = keywords.some(k => k.cpc != null);
  const [change, setChange] = useState(showCpc ? "up percent cpc" : "up percent bid"), [mode, unit, base] = change.split(" "); const [amount, setAmount] = useState(""); const [note, setNote] = useState("");
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const found = search.trim() ? keywords.filter(k => k.key.includes(search.trim().toLowerCase())) : keywords;
  const fallback = Number.isFinite(defaultBid) ? String(defaultBid) : "";
  const setBid = (key: string, bid: number) => { const next = { ...bids }; if (Number.isFinite(bid)) next[key] = bid; else delete next[key]; onChange(next); };
  const size = Number(amount), ready = found.length > 0 && amount.trim() !== "" && Number.isFinite(size) && (mode === "set" ? size >= 0.02 : size > 0);
  function applyChange() {
    const next = { ...bids }; let changed = 0, noStart = 0, floored = 0;
    for (const k of found) {
      const from = mode === "set" ? 0 : base === "cpc" && showCpc ? k.cpc : bids[k.key] ?? defaultBid;
      if (from == null || !Number.isFinite(from)) { noStart++; continue; }
      const raw = mode === "set" ? size : from + (mode === "up" ? 1 : -1) * (unit === "percent" ? from * size / 100 : size);
      // Amazon takes no bid under 0.02, so a change that goes lower stops there.
      if (raw < 0.02) floored++;
      // + 1e-9: a half cent that the maths holds as 57.4999… still rounds up, like a calculator.
      next[k.key] = Math.max(0.02, Math.round(raw * 100 + 1e-9) / 100); changed++;
    }
    onChange(next);
    setNote(`${count(changed)} bids changed.${noStart ? ` ${count(noStart)} with no ${base === "cpc" && showCpc ? "CPC" : "bid"} to start from kept theirs.` : ""}${floored ? ` ${count(floored)} set to the 0.02 minimum.` : ""}`);
  }
  return <dialog ref={dialog} className={`${s.dialog} ${s.bidsDialog}`} aria-label="Keyword bids" onClose={onClose} onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
    <header className={s.head}><div><strong>Keyword bids</strong><small>An empty box uses the default bid{fallback ? ` (${fallback})` : ""}. A bid applies to every match type of its keyword.</small></div><button type="button" className={s.close} aria-label="Close" title="Close" onClick={() => dialog.current?.close()}><X size={16} aria-hidden="true" /></button></header>
    <div className={s.body}>
      {keywords.length > 10 ? <input type="search" aria-label="Find a keyword" placeholder="Find a keyword…" value={search} onChange={e => setSearch(e.target.value)} /> : null}
      <div className={s.adjust} role="group" aria-label="Change the bids of the keywords shown">
        <select aria-label="How to change the bids" value={change} onChange={e => setChange(e.target.value)}>{showCpc ? <><option value="up percent cpc">CPC plus %</option><option value="up amount cpc">CPC plus $</option><option value="down percent cpc">CPC minus %</option><option value="down amount cpc">CPC minus $</option></> : <><option value="up percent bid">Increase by %</option><option value="up amount bid">Increase by $</option><option value="down percent bid">Decrease by %</option><option value="down amount bid">Decrease by $</option></>}<option value="set amount bid">Set to $</option></select>
        <input type="number" min="0" step="0.01" inputMode="decimal" aria-label="Amount" value={amount} onChange={e => setAmount(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && ready) applyChange(); }} />
        <button type="button" disabled={!ready} onClick={applyChange}>Apply to {count(found.length)}</button>
      </div>
      {note ? <small role="status">{note}</small> : null}
      <table className={s.bidList}><thead><tr><th scope="col">Keyword</th>{showCpc ? <th scope="col" className={s.num}>CPC</th> : null}<th scope="col">Bid</th></tr></thead><tbody>{found.slice(0, BIDS_SHOWN).map(k => <tr key={k.key}><td>{k.text}</td>{showCpc ? <td className={s.num}>{k.cpc != null ? k.cpc.toFixed(2) : "—"}</td> : null}<td><input type="number" min="0.02" step="0.01" inputMode="decimal" aria-label={`Bid for ${k.text}`} placeholder={fallback} value={bids[k.key] ?? ""} onChange={e => setBid(k.key, e.target.valueAsNumber)} /></td></tr>)}</tbody></table>
      {found.length > BIDS_SHOWN ? <small>Showing {BIDS_SHOWN} of {count(found.length)} keywords. Use the search box to find the others.</small> : !found.length ? <small>No keyword matches.</small> : null}
    </div>
    <footer className={s.foot}><button type="button" disabled={!Object.keys(bids).length} onClick={() => onChange({})}>Reset all</button><button type="button" className={s.primary} onClick={() => dialog.current?.close()}>Done</button></footer>
  </dialog>;
}

/** Popup that turns keywords into Sponsored Products campaigns (one per keyword, or all keywords together) and downloads them as an Amazon bulk file. */
/** `onDownload` gets the keywords and ASINs in the file, in lower case, and the SKUs it advertises. */
export function CampaignBuilder({ targets, onDownload, onClose }: { targets: CampaignTarget[]; onDownload: (terms: string[], skus: string[]) => void; onClose: () => void }) {
  const productSku = targets[0]?.sku;
  const dialog = useRef<HTMLDialogElement>(null);
  const portfolioFile = useRef<HTMLInputElement>(null);
  const [settings, setSettings] = useState<CampaignSettings>(() => {
    let saved: Partial<CampaignSettings> = {};
    try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") as Partial<CampaignSettings>; } catch { /* Start from the defaults. */ }
    // Never restored: Amazon rejects a start date in the past, and remembered SKUs or a remembered portfolio would send the next campaigns to the wrong product without being seen.
    return { ...DEFAULT_CAMPAIGN_SETTINGS, ...saved, startDate: localDate(), sku: "", portfolioId: "" };
  });
  const [error, setError] = useState("");
  // Scale Insights reports portfolio IDs without names, so the list comes from Amazon's bulk file.
  const [portfolios, setPortfolios] = useState(savedPortfolios);
  const [portfolioNote, setPortfolioNote] = useState(""); const [loadingPortfolios, setLoadingPortfolios] = useState(false);
  async function loadPortfolios(file: File) {
    setLoadingPortfolios(true); setPortfolioNote("Reading the bulk file…");
    try {
      const result = await importAuditReport({ kind: "ppc", file, today: localDate() });
      const found = result.kind === "ppc" ? result.portfolios ?? [] : [];
      if (!found.length) { setPortfolioNote("This file has no Portfolios sheet. Choose an Amazon bulk file (.xlsx)."); return; }
      setPortfolios(found);
      // A picked portfolio that is no longer in the list must not stay in the file unseen.
      setSettings(current => found.some(p => p.id === current.portfolioId) ? current : { ...current, portfolioId: "" });
      setPortfolioNote(`${count(found.length)} portfolios loaded.`);
    } catch (reason) { setPortfolioNote(reason instanceof Error ? reason.message : "The bulk file could not be read."); }
    finally { setLoadingPortfolios(false); }
  }
  // Bids typed for single keywords (keyed by the keyword in lower case), and whether their popup is open. They last until this popup closes.
  const [bids, setBids] = useState<Record<string, number>>({}); const [editing, setEditing] = useState(false);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const set = (change: Partial<CampaignSettings>) => setSettings({ ...settings, ...change });

  const grouped = settings.structure === "grouped";
  const skus = parseSkus(settings.sku);
  const per = grouped && (settings.perCampaign ?? 0) >= 1 ? Math.floor(settings.perCampaign!) : 0;
  const plan = planCampaigns(targets, settings);
  // Each keyword once, as the bid popup lists it.
  const keywords = [...new Map(targets.filter(t => t.keyword.trim()).map((t): [string, BidKeyword] => [t.keyword.trim().toLowerCase(), { key: t.keyword.trim().toLowerCase(), text: t.keyword.trim(), cpc: t.cpc }])).values()];
  const ownBids = Object.keys(bids).length;
  // Amazon's floors for a US Sponsored Products campaign.
  // The download stays off until every required box is filled. The SKU is always typed, so no campaign goes out on a SKU nobody checked.
  const problem = !skus.length ? "Type the SKU to advertise."
    : !(grouped ? settings.groupCampaignName : settings.campaignName).trim() ? "Type the campaign name."
    : !(grouped ? settings.groupAdGroupName : settings.adGroupName).trim() ? "Type the ad group name."
    : !settings.matchTypes.length ? "Pick at least one match type."
    : !(settings.dailyBudget >= 1) ? "Daily budget must be at least 1."
    : !(settings.bid >= 0.02) ? "Bid must be at least 0.02."
    : Object.values(bids).some(bid => !(bid >= 0.02)) ? "Every keyword bid must be at least 0.02."
    : !settings.startDate ? "Pick the start date."
    : settings.startDate < localDate() ? "Start date cannot be in the past."
    : !plan.campaigns.length ? "No campaign can be made from these keywords and names."
    : "";

  async function download() {
    setError("");
    try {
      const { Workbook } = await import("exceljs");
      const workbook = new Workbook();
      workbook.addWorksheet(SP_BULK_SHEET).addRows([SP_BULK_HEADER, ...campaignBulkRows(plan.campaigns, settings, bids).map(row => row.map(value => value || null))]); // null leaves a cell truly empty, as in Amazon's template
      const url = URL.createObjectURL(new Blob([await workbook.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a"); link.href = url; link.download = "amazon-new-campaigns-bulk.xlsx"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      onDownload([...new Set(plan.campaigns.flatMap(c => c.adGroups.flatMap(g => g.targets.map(target => target.toLowerCase()))))], skus);
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* Kept for this session only. */ }
    } catch { setError("The bulk file could not be made. Try again."); }
  }

  const amount = (label: string, value: number, change: (n: number) => void, min: string, step: string) => <label>{label}<input type="number" min={min} step={step} inputMode="decimal" value={Number.isFinite(value) ? value : ""} onChange={e => change(e.target.valueAsNumber)} /></label>;
  // A click outside closes the popup only while no keyword bid would be lost with it.
  return <><dialog ref={dialog} className={s.dialog} aria-label="Create campaigns" onClose={onClose} onClick={e => { if (e.target === e.currentTarget && !ownBids) dialog.current?.close(); }}>
    <header className={s.head}><div><strong>Create campaigns</strong><small>Sponsored Products · {!grouped ? "one campaign per keyword and match type" : per ? `${count(per)} keywords per campaign and match type` : "one campaign per match type, all keywords inside"}</small></div><button type="button" className={s.close} aria-label="Close" title="Close" onClick={() => dialog.current?.close()}><X size={16} aria-hidden="true" /></button></header>
    <div className={s.body}>
      <fieldset><legend>Structure</legend><div className={s.checks}>{STRUCTURES.map(([value, label]) => <label key={value}><input type="radio" name="campaign-structure" checked={settings.structure === value} onChange={() => set({ structure: value })} />{label}</label>)}</div></fieldset>
      {grouped ? <div className={s.row}><label>Keywords per campaign<input type="number" min="1" step="1" inputMode="numeric" placeholder="All" value={settings.perCampaign ?? ""} onChange={e => set({ perCampaign: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : null })} /><small>Leave empty for all keywords in one campaign.</small></label></div> : null}
      <label>SKUs to advertise (required)<textarea rows={2} required value={settings.sku} onChange={e => set({ sku: e.target.value })} placeholder={"SKU-1\nSKU-2"} /><small>One per line or comma separated. Every campaign advertises all of them; {"{sku}"} in a name is the first one.{productSku ? ` This product's SKU on the dashboard: ${productSku}` : ""}</small></label>
      <label>Campaign name<input value={grouped ? settings.groupCampaignName : settings.campaignName} onChange={e => set(grouped ? { groupCampaignName: e.target.value } : { campaignName: e.target.value })} /><small>{`Filled per campaign: ${grouped ? "" : "{keyword} "}{match} {sku} {asin}${grouped ? " {n}" : ""}`}{per ? " Without {n}, the campaign number goes at the end." : ""}</small></label>
      <label>Ad group name<input value={grouped ? settings.groupAdGroupName : settings.adGroupName} onChange={e => set(grouped ? { groupAdGroupName: e.target.value } : { adGroupName: e.target.value })} /></label>
      <fieldset><legend>Match types</legend><div className={s.checks}>{MATCH_TYPES.map(match => <label key={match}><input type="checkbox" checked={settings.matchTypes.includes(match)} onChange={e => set({ matchTypes: MATCH_TYPES.filter(m => m === match ? e.target.checked : settings.matchTypes.includes(m)) })} />{match[0].toUpperCase() + match.slice(1)}</label>)}</div></fieldset>
      <div className={s.row}>{amount("Daily budget", settings.dailyBudget, n => set({ dailyBudget: n }), "1", "1")}{amount("Bid", settings.bid, n => set({ bid: n }), "0.02", "0.01")}</div>
      <div className={s.ownBids}><button type="button" disabled={!keywords.length} onClick={() => setEditing(true)}>Set a bid per keyword</button><small>{ownBids ? `${count(ownBids)} of ${count(keywords.length)} keywords have their own bid. The rest use the bid above.` : "Every keyword uses the bid above."}</small></div>
      <div className={s.row}><label>Bidding strategy<select value={settings.strategy} onChange={e => set({ strategy: e.target.value })}>{BIDDING_STRATEGIES.map(v => <option key={v}>{v}</option>)}</select></label><label>Start date<input type="date" min={localDate()} value={settings.startDate} onChange={e => set({ startDate: e.target.value })} /></label></div>
      <label>Portfolio<select value={settings.portfolioId} disabled={!portfolios.length} onChange={e => set({ portfolioId: e.target.value })}><option value="">No portfolio</option>{portfolios.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><small>Optional. Every campaign is created in this portfolio.</small></label>
      <div className={s.ownBids}><button type="button" disabled={loadingPortfolios} onClick={() => portfolioFile.current?.click()}>{portfolios.length ? "Update list" : "Load portfolios"}</button><input ref={portfolioFile} type="file" accept=".xlsx" hidden aria-label="Amazon bulk file with portfolios" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void loadPortfolios(file); }} /><small role="status">{portfolioNote || (portfolios.length ? "A new portfolio is missing? Choose a fresh Amazon bulk file." : "Choose any recent Amazon bulk file (.xlsx) once to fill the list.")}</small></div>
      <div className={s.preview} role="status"><p><strong>{count(plan.campaigns.length)} campaigns</strong> from {count(targets.length)} keywords{skus.length > 1 ? ` · ${count(skus.length)} SKUs in each` : ""}{plan.campaigns.length > 1 && settings.dailyBudget >= 1 ? ` · ${count(plan.campaigns.length * settings.dailyBudget)} daily budget in total` : ""}{plan.skipped ? ` · ${count(plan.skipped)} keywords left out (no SKU, over 80 characters, or a campaign name that is too long or repeated)` : ""}</p>{plan.campaigns.length ? <ul>{plan.campaigns.slice(0, 3).map(c => <li key={c.name}>{c.name}{grouped ? ` · ${count(c.adGroups.reduce((n, g) => n + g.targets.length, 0))} ${c.match === "PT" ? "ASINs" : "keywords"}${c.adGroups.length > 1 ? ` in ${c.adGroups.length} ad groups` : ""}` : ""}</li>)}{plan.campaigns.length > 3 ? <li>and {count(plan.campaigns.length - 3)} more</li> : null}</ul> : null}</div>
    </div>
    <footer className={s.foot}>{problem || error ? <p className={s.alert} role="alert">{problem || error}</p> : null}<button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button type="button" className={s.primary} disabled={!!problem} onClick={() => void download()}><Download size={14} aria-hidden="true" />Download bulk file</button></footer>
  </dialog>{editing ? <BidEditor keywords={keywords} bids={bids} defaultBid={settings.bid} onChange={setBids} onClose={() => setEditing(false)} /> : null}</>;
}
