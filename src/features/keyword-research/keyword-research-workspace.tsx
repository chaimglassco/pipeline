"use client";
import { useEffect, useRef, useState } from "react";
import { importAuditReport } from "@/features/dashboard/data/audit-import-client";
import { addKeywords, EMPTY_KEYWORD_LISTS, keywordAcos, keywordsFromBulk, keywordsToCsv, moveTagged, parseKeywords, parseSavedKeywordLists, returnAll, returnByWord, returnKeyword, tagKeyword, type Keyword, type KeywordLists, type KeywordMatch, type KeywordTag } from "./keyword-research";
import s from "./keyword-research.module.css";

// shortcut: lists are kept per browser only; move to shared storage when the team needs one shared keyword bank.
const STORAGE_KEY = "glassco.keywordResearch.v1";
const SHOWN = 500;
const count = new Intl.NumberFormat("en-US");
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
type Tab = "pending" | "bank" | "removed";
type Source = "h10" | "sqp" | "bulk";
const TAG_ORDER: Record<KeywordTag, number> = { KEEP: 0, EXCLUDE: 1, "": 2 };
const TAB_LABELS: Record<Tab, string> = { pending: "Keywords to sort", bank: "Keyword Bank", removed: "Removed Keywords" };

/**
 * One field for a list of filter words: Enter (or a comma) adds the typed text, × or Backspace removes a word.
 * The word list grows to a fixed height, then scrolls, so the Keep and Remove buttons stay in view.
 */
function WordField({ label, kind, words, onChange, placeholder }: { label: string; kind: "keep" | "exclude"; words: string[]; onChange: (words: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState("");
  const add = (text: string) => {
    const typed = text.split(",").map(word => word.trim().toLowerCase()).filter(Boolean);
    onChange([...words, ...typed.filter((word, index) => !words.includes(word) && typed.indexOf(word) === index)]);
    setDraft("");
  };
  return <>
    {words.length ? <ul className={s.chips} data-kind={kind} aria-label={`${label} words`}>{words.map(word => <li key={word}>{word}<button type="button" aria-label={`Remove ${word} from ${label.toLowerCase()}`} onClick={() => onChange(words.filter(item => item !== word))}>×</button></li>)}</ul> : null}
    <input type="text" aria-label={`${label} word`} value={draft} placeholder={placeholder} onChange={event => event.target.value.includes(",") ? add(event.target.value) : setDraft(event.target.value)} onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); add(draft); }
      if (event.key === "Backspace" && !draft && words.length) onChange(words.slice(0, -1));
    }} />
  </>;
}

/** The Excel "Keyword Bank Search Engine": type words, see which keywords they tag, then move them to a pile. */
export function KeywordResearchWorkspace() {
  const [lists, setLists] = useState<KeywordLists>(EMPTY_KEYWORD_LISTS);
  const [loaded, setLoaded] = useState(false);
  const [mustHave, setMustHave] = useState<string[]>([]);
  const [exclude, setExclude] = useState<string[]>([]);
  const [match, setMatch] = useState<KeywordMatch>("all");
  const [tab, setTab] = useState<Tab>("pending");
  // Which kinds of file the current lists came from; their upload buttons are highlighted.
  const [sources, setSources] = useState<Source[]>([]);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const bulkInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);

  // Saved lists are read after mount so the server and first browser render match.
  useEffect(() => {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time load from browser storage
    setLists(parseSavedKeywordLists(raw));
    try { const saved = JSON.parse(raw || "null")?.sources; if (Array.isArray(saved)) setSources(saved.filter((item): item is Source => ["h10", "sqp", "bulk"].includes(item))); } catch { /* no saved sources */ }
    setLoaded(true);
  }, []);

  const save = (next: KeywordLists, nextSources: Source[] = sources) => {
    setLists(next); setSources(nextSources);
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, sources: nextSources, ...next })); } catch { setNotice({ text: "This browser could not save the lists. They will be lost when you close the page.", error: true }); }
  };

  const addList = (incoming: Keyword[], source: string, kind: Source) => {
    if (!incoming.length) { setNotice({ text: `No keywords found in ${source}.`, error: true }); return false; }
    const next = addKeywords(lists, incoming);
    const added = next.pending.length - lists.pending.length;
    save(next, sources.includes(kind) ? sources : [...sources, kind]);
    setNotice({ text: `Added ${count.format(added)} keywords from ${source}.${incoming.length > added ? ` ${count.format(incoming.length - added)} were already in a list${incoming.some(keyword => keyword.ads) ? "; their ad results were updated" : " and were skipped"}.` : ""}` });
    setTab("pending");
    return true;
  };
  const failed = (cause: unknown, source: string) => { setNotice({ text: cause instanceof Error && cause.message ? cause.message : `Could not read ${source}.`, error: true }); return false; };
  // Helium 10 exports and Brand Analytics search query reports are both read by column name; only the latter has a "Search Query" column.
  const add = (text: string, source: string) => { try { return addList(parseKeywords(text), source, /(^|[\n,])"?Search Query"?,/i.test(text) ? "sqp" : "h10"); } catch (cause) { return failed(cause, source); } };
  const addBulk = async (file: File) => {
    setReading(true); setNotice({ text: `Reading ${file.name}…` });
    try {
      const imported = await importAuditReport({ kind: "ppc", file, today: new Date().toISOString().slice(0, 10) }, undefined, text => setNotice({ text }));
      if (imported.kind === "ppc") addList(keywordsFromBulk(imported.ads), file.name, "bulk");
    } catch (cause) { failed(cause, file.name); } finally { setReading(false); }
  };

  // Removing a filter word also undoes its moves: keywords it sent to a pile come back to the sort list.
  const changeWords = (from: "bank" | "removed", current: string[], set: (words: string[]) => void) => (next: string[]) => {
    set(next);
    const restored = current.filter(word => !next.includes(word)).reduce((result, word) => returnByWord(result, from, word), lists);
    if (restored === lists) return;
    save(restored);
    setNotice({ text: `Returned ${count.format(restored.pending.length - lists.pending.length)} keywords from ${from === "bank" ? "Keyword Bank" : "Removed Keywords"} to Keywords to sort.` });
  };
  const tags = lists.pending.map(keyword => tagKeyword(keyword.phrase, mustHave, exclude, match));
  const keepCount = tags.filter(tag => tag === "KEEP").length;
  const excludeCount = tags.filter(tag => tag === "EXCLUDE").length;
  const move = (tag: "KEEP" | "EXCLUDE") => {
    const moved = tag === "KEEP" ? keepCount : excludeCount;
    save(moveTagged(lists, mustHave, exclude, tag, match));
    setNotice({ text: `Moved ${count.format(moved)} keywords to ${tag === "KEEP" ? "Keyword Bank" : "Removed Keywords"}.` });
  };

  const rows = tab === "pending"
    // Keywords the filter words match come first (KEEP, then EXCLUDE), each group by search volume, highest first.
    ? lists.pending.map((keyword, index) => ({ ...keyword, tag: tags[index] })).sort((a, b) => TAG_ORDER[a.tag] - TAG_ORDER[b.tag] || (b.volume ?? -1) - (a.volume ?? -1) || (b.ads?.clicks ?? -1) - (a.ads?.clicks ?? -1))
    : lists[tab].map(keyword => ({ ...keyword, tag: "" as KeywordTag }));

  // Columns follow the data: search volume and CPR for Helium 10 and search query reports, ad results for bulk files.
  const showAds = rows.some(row => row.ads);
  const showVolume = !showAds || rows.some(row => row.volume != null || row.cpr != null);
  const download = () => {
    const url = URL.createObjectURL(new Blob([keywordsToCsv(lists[tab])], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url; link.download = `${TAB_LABELS[tab].toLowerCase().replace(/ /g, "-")}.csv`; link.click();
    URL.revokeObjectURL(url);
  };

  return <div className={s.page}>
    <h1 id="keyword-research-heading" className="sr-only">Keyword Research</h1>
    <div className={s.layout}>
    <aside className={`${s.card} ${s.filter}`} aria-labelledby="keyword-filter-heading">
      <div className={s.titleRow}>
        <h2 id="keyword-filter-heading">Search bar filter</h2>
        {mustHave.length || exclude.length ? <button type="button" className={s.link} onClick={() => { setMustHave([]); setExclude([]); }}>Clear words</button> : null}
      </div>
      <fieldset className={s.group}>
        <legend>Must contain</legend>
        <div className={s.match} role="radiogroup" aria-label="Must contain matching">
          <label><input type="radio" name="keyword-match" checked={match === "all"} onChange={() => setMatch("all")} />AND: all words</label>
          <label><input type="radio" name="keyword-match" checked={match === "any"} onChange={() => setMatch("any")} />OR: any word</label>
        </div>
        <WordField label="Must contain" kind="keep" words={mustHave} onChange={changeWords("bank", mustHave, setMustHave)} placeholder="Type a word, press Enter" />
      </fieldset>
      <fieldset className={s.group}>
        <legend>Exclude (any of these)</legend>
        <WordField label="Exclude" kind="exclude" words={exclude} onChange={changeWords("removed", exclude, setExclude)} placeholder="Type a word, press Enter" />
      </fieldset>
      <button type="button" className={`${s.button} ${s.keep}`} disabled={!keepCount} onClick={() => move("KEEP")}>Keep {count.format(keepCount)} → Keyword Bank</button>
      <button type="button" className={`${s.button} ${s.remove}`} disabled={!excludeCount} onClick={() => move("EXCLUDE")}>Remove {count.format(excludeCount)} → Removed Keywords</button>
      <p>KEEP: contains {match === "any" ? "at least one" : "every"} must-contain word. EXCLUDE: contains any exclude word. EXCLUDE wins. Press Enter to add a word. Removing a word (×) also returns the keywords it moved; Clear words does not. Matching ignores capital letters and also matches inside longer words.</p>
    </aside>

    <section className={s.card} aria-label="Keyword lists">
      <div className={s.tabRow}>
        <div className={s.tabs} role="tablist" aria-label="Keyword lists">
          {(Object.keys(TAB_LABELS) as Tab[]).map(name => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>{TAB_LABELS[name]} <span>{count.format(lists[name].length)}</span></button>)}
        </div>
        <div className={s.actions}>
          <button type="button" className={s.button} data-loaded={sources.includes("h10") || undefined} disabled={reading} title="Upload a Helium 10 CSV" onClick={() => fileInput.current?.click()}>H10</button>
          <button type="button" className={s.button} data-loaded={sources.includes("sqp") || undefined} disabled={reading} title="Upload a Brand Analytics search query report (CSV)" onClick={() => fileInput.current?.click()}>SQP</button>
          <button type="button" className={s.button} data-loaded={sources.includes("bulk") || undefined} disabled={reading} title="Upload an Amazon Ads bulk file; its search term report is read" onClick={() => bulkInput.current?.click()}>{reading ? "Reading…" : "STR"}</button>
          <button type="button" className={s.button} disabled={!lists.pending.length && !lists.bank.length && !lists.removed.length} onClick={() => {
            if (!window.confirm("Clear all three lists? Keywords to sort, Keyword Bank and Removed Keywords are deleted. This cannot be undone.")) return;
            save(EMPTY_KEYWORD_LISTS, []); setNotice({ text: "All lists cleared." });
          }}>Clear all</button>
        </div>
        <input ref={fileInput} type="file" accept=".csv,text/csv" hidden aria-label="Helium 10 or search query report CSV file" onChange={async event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) add(await file.text(), file.name); }} />
        <input ref={bulkInput} type="file" accept=".xlsx,.csv" hidden aria-label="Amazon Ads bulk file" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void addBulk(file); }} />
      </div>
      {notice ? <p role={notice.error ? "alert" : "status"} className={notice.error ? s.error : undefined}>{notice.text}</p> : null}
      <div className={s.toolbar}>
        {tab === "pending"
          ? <button type="button" className={s.button} disabled={!lists.pending.length} onClick={() => {
              const cleared = lists.pending.length;
              if (!window.confirm(`Clear ${count.format(cleared)} keywords from Keywords to sort? Keyword Bank and Removed Keywords are kept. This cannot be undone.`)) return;
              save({ ...lists, pending: [] });
              setNotice({ text: `Cleared ${count.format(cleared)} keywords from Keywords to sort.` });
            }}>Clear this list</button>
          : <button type="button" className={s.button} disabled={!lists[tab].length} onClick={() => {
              const moved = lists[tab].length;
              save(returnAll(lists, tab)); setTab("pending");
              setNotice({ text: `Moved ${count.format(moved)} keywords from ${TAB_LABELS[tab]} back to Keywords to sort.` });
            }}>Move all back to Keywords to sort</button>}
        <button type="button" className={s.button} disabled={!lists[tab].length} onClick={download}>Download CSV</button>
      </div>
      {!rows.length ? <p>{!loaded ? "Loading…" : tab === "pending" ? "No keywords to sort. Upload a Helium 10 CSV (H10), a Brand Analytics search query report (SQP) or an Amazon Ads bulk file with search terms (STR). Lists are saved in this browser." : `${TAB_LABELS[tab]} is empty.`}</p> : <div className={s.tableWrap}>
        <table className={s.table} aria-label={TAB_LABELS[tab]}>
          <thead><tr><th scope="col">Keyword Phrase</th>{showVolume ? <><th scope="col" data-number>Search Volume</th><th scope="col" data-number>CPR</th></> : null}{showAds ? <><th scope="col" data-number>Impressions</th><th scope="col" data-number>Clicks</th><th scope="col" data-number>Spend</th><th scope="col" data-number>Sales</th><th scope="col" data-number>Orders</th><th scope="col" data-number>ACOS</th></> : null}<th scope="col">{tab === "pending" ? "Tag" : "Undo"}</th></tr></thead>
          <tbody>{rows.slice(0, SHOWN).map(row => <tr key={row.phrase} data-tag={row.tag || undefined}>
            <th scope="row"><span className={s.phrase}>
              <a className={s.amazon} href={`https://www.amazon.com/s?k=${encodeURIComponent(row.phrase)}`} target="_blank" rel="noopener noreferrer" aria-label={`Search Amazon for ${row.phrase}`} title="Search on Amazon">
{/* The letter is drawn in CSS so it is not part of the keyword text when rows are copied. */}
                <svg viewBox="3 14.5 19 6" width="16" height="5" aria-hidden="true"><path d="M4 17.5c5 3 11 3 16 0" fill="none" stroke="#f90" strokeWidth="2" strokeLinecap="round" /><path d="M17.5 15.6l2.9 1.6-1.4 2.8" fill="none" stroke="#f90" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </a>{row.phrase}</span></th>
            {showVolume ? <><td data-number>{row.volume == null ? "—" : count.format(row.volume)}</td><td data-number>{row.cpr == null ? "—" : count.format(row.cpr)}</td></> : null}
            {showAds ? row.ads ? <><td data-number>{count.format(row.ads.impressions)}</td><td data-number>{count.format(row.ads.clicks)}</td><td data-number>{money.format(row.ads.spend)}</td><td data-number>{money.format(row.ads.sales)}</td><td data-number>{count.format(row.ads.orders)}</td><td data-number>{keywordAcos(row.ads) == null ? "—" : `${keywordAcos(row.ads)!.toFixed(1)}%`}</td></> : <td colSpan={6} data-number>—</td> : null}
            <td>{tab === "pending" ? row.tag ? <span className={s.tag} data-tag={row.tag}>{row.tag}</span> : null : <button type="button" className={s.link} aria-label={`Return ${row.phrase} to keywords to sort`} onClick={() => save(returnKeyword(lists, tab, row.phrase))}>Return</button>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {rows.length > SHOWN ? <p>Showing the first {count.format(SHOWN)} of {count.format(rows.length)} keywords.</p> : null}
    </section>
    </div>
  </div>;
}
