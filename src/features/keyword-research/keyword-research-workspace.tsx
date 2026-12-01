"use client";
import { useEffect, useRef, useState } from "react";
import { addKeywords, EMPTY_KEYWORD_LISTS, keywordsToCsv, moveTagged, parseKeywords, parseSavedKeywordLists, returnKeyword, tagKeyword, type KeywordLists, type KeywordMatch, type KeywordTag } from "./keyword-research";
import s from "./keyword-research.module.css";

// shortcut: lists are kept per browser only; move to shared storage when the team needs one shared keyword bank.
const STORAGE_KEY = "glassco.keywordResearch.v1";
const SHOWN = 500;
const count = new Intl.NumberFormat("en-US");
type Tab = "pending" | "bank" | "removed";
const TAB_LABELS: Record<Tab, string> = { pending: "Keywords to sort", bank: "Keyword Bank", removed: "Removed Keywords" };

// Filter boxes grow on their own: filling the last box adds an empty one, so there is no limit on words.
const withWord = (list: string[], index: number, word: string) => { const next = list.map((item, at) => at === index ? word : item); return next.at(-1) ? [...next, ""] : next; };

/** The Excel "Keyword Bank Search Engine": type words, see which keywords they tag, then move them to a pile. */
export function KeywordResearchWorkspace() {
  const [lists, setLists] = useState<KeywordLists>(EMPTY_KEYWORD_LISTS);
  const [loaded, setLoaded] = useState(false);
  const [mustHave, setMustHave] = useState(["", ""]);
  const [exclude, setExclude] = useState<string[]>([]);
  const [excludeDraft, setExcludeDraft] = useState("");
  const [match, setMatch] = useState<KeywordMatch>("all");
  const [tab, setTab] = useState<Tab>("pending");
  const [view, setView] = useState<"all" | KeywordTag>("all");
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Saved lists are read after mount so the server and first browser render match.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time load from browser storage
    setLists(parseSavedKeywordLists(window.localStorage.getItem(STORAGE_KEY)));
    setLoaded(true);
  }, []);

  const save = (next: KeywordLists) => {
    setLists(next);
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, ...next })); } catch { setNotice({ text: "This browser could not save the lists. They will be lost when you close the page.", error: true }); }
  };

  const add = (text: string, source: string) => {
    try {
      const incoming = parseKeywords(text);
      if (!incoming.length) { setNotice({ text: `No keywords found in ${source}.`, error: true }); return false; }
      const next = addKeywords(lists, incoming);
      const added = next.pending.length - lists.pending.length;
      save(next);
      setNotice({ text: `Added ${count.format(added)} keywords from ${source}.${incoming.length > added ? ` ${count.format(incoming.length - added)} were already in a list and were skipped.` : ""}` });
      setTab("pending");
      return true;
    } catch (cause) {
      setNotice({ text: cause instanceof Error && cause.message ? cause.message : `Could not read ${source}.`, error: true });
      return false;
    }
  };

  // Enter (or a comma) turns the typed text into exclude words; words already listed are not added twice.
  const addExclude = (text: string) => {
    const typed = text.split(",").map(word => word.trim().toLowerCase()).filter(Boolean);
    setExclude(current => [...current, ...typed.filter((word, index) => !current.includes(word) && typed.indexOf(word) === index)]);
    setExcludeDraft("");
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
    ? lists.pending.map((keyword, index) => ({ ...keyword, tag: tags[index] })).filter(row => view === "all" || row.tag === view)
    : lists[tab].map(keyword => ({ ...keyword, tag: "" as KeywordTag }));

  const download = () => {
    const url = URL.createObjectURL(new Blob([keywordsToCsv(lists[tab])], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url; link.download = `${TAB_LABELS[tab].toLowerCase().replace(/ /g, "-")}.csv`; link.click();
    URL.revokeObjectURL(url);
  };

  return <div className={s.page}>
    <section className={s.card} aria-labelledby="keyword-research-heading">
      <div className={s.titleRow}>
        <h1 id="keyword-research-heading">Keyword Research</h1>
        <div className={s.actions}>
          <button type="button" className={s.button} onClick={() => fileInput.current?.click()}>Upload Helium 10 CSV</button>
          <button type="button" className={s.button} aria-expanded={pasting} onClick={() => setPasting(open => !open)}>Paste keywords</button>
          <button type="button" className={s.button} disabled={!lists.pending.length && !lists.bank.length && !lists.removed.length} onClick={() => {
            if (!window.confirm("Clear all three lists? Keywords to sort, Keyword Bank and Removed Keywords are deleted. This cannot be undone.")) return;
            save(EMPTY_KEYWORD_LISTS); setNotice({ text: "All lists cleared." });
          }}>Clear all</button>
        </div>
        <input ref={fileInput} type="file" accept=".csv,text/csv" hidden aria-label="Helium 10 CSV file" onChange={async event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) add(await file.text(), file.name); }} />
      </div>
      <p>Add a Helium 10 keyword list (Keyword Phrase, Search Volume, CPR). Type words below to tag keywords, then move the tagged ones to the Keyword Bank or to Removed Keywords. Lists are saved in this browser.</p>
      {pasting ? <>
        <textarea className={s.paste} aria-label="Pasted keywords" placeholder={"Paste rows copied from Excel: keyword phrase, search volume, CPR"} value={pasted} onChange={event => setPasted(event.target.value)} />
        <div className={s.actions}><button type="button" className={s.button} disabled={!pasted.trim()} onClick={() => { if (add(pasted, "the pasted rows")) { setPasted(""); setPasting(false); } }}>Add pasted keywords</button></div>
      </> : null}
      {notice ? <p role={notice.error ? "alert" : "status"} className={notice.error ? s.error : undefined}>{notice.text}</p> : null}
    </section>

    <div className={s.layout}>
    <aside className={`${s.card} ${s.filter}`} aria-labelledby="keyword-filter-heading">
      <div className={s.titleRow}>
        <h2 id="keyword-filter-heading">Search bar filter</h2>
        {mustHave.some(Boolean) || exclude.length || excludeDraft ? <button type="button" className={s.link} onClick={() => { setMustHave(["", ""]); setExclude([]); setExcludeDraft(""); }}>Clear words</button> : null}
      </div>
      <fieldset className={s.group}>
        <legend>Must contain</legend>
        <div className={s.match} role="radiogroup" aria-label="Must contain matching">
          <label><input type="radio" name="keyword-match" checked={match === "all"} onChange={() => setMatch("all")} />AND: all words</label>
          <label><input type="radio" name="keyword-match" checked={match === "any"} onChange={() => setMatch("any")} />OR: any word</label>
        </div>
        {mustHave.map((word, index) => <input key={index} type="text" aria-label={`Must contain ${index + 1}`} value={word} placeholder={index ? match === "any" ? "or this word" : "and also this word" : "e.g. lead came"} onChange={event => setMustHave(current => withWord(current, index, event.target.value))} />)}
      </fieldset>
      <fieldset className={s.group}>
        <legend>Exclude (any of these)</legend>
        {/* The word list grows to a fixed height, then scrolls, so the Keep and Remove buttons stay in view. */}
        {exclude.length ? <ul className={s.chips} aria-label="Exclude words">{exclude.map(word => <li key={word}>{word}<button type="button" aria-label={`Stop excluding ${word}`} onClick={() => setExclude(current => current.filter(item => item !== word))}>×</button></li>)}</ul> : null}
        <input type="text" aria-label="Exclude word" value={excludeDraft} placeholder="Type a word, press Enter" onChange={event => event.target.value.includes(",") ? addExclude(event.target.value) : setExcludeDraft(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); addExclude(excludeDraft); }
          if (event.key === "Backspace" && !excludeDraft) setExclude(current => current.slice(0, -1));
        }} />
      </fieldset>
      <button type="button" className={`${s.button} ${s.keep}`} disabled={!keepCount} onClick={() => move("KEEP")}>Keep {count.format(keepCount)} → Keyword Bank</button>
      <button type="button" className={`${s.button} ${s.remove}`} disabled={!excludeCount} onClick={() => move("EXCLUDE")}>Remove {count.format(excludeCount)} → Removed Keywords</button>
      <p>KEEP: contains {match === "any" ? "at least one" : "every"} must-contain word. EXCLUDE: contains any exclude word. EXCLUDE wins. Press Enter to add an exclude word. Matching ignores capital letters and also matches inside longer words.</p>
    </aside>

    <section className={s.card} aria-label="Keyword lists">
      <div className={s.tabs} role="tablist" aria-label="Keyword lists">
        {(Object.keys(TAB_LABELS) as Tab[]).map(name => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>{TAB_LABELS[name]} <span>{count.format(lists[name].length)}</span></button>)}
      </div>
      <div className={s.toolbar}>
        {tab === "pending"
          ? <label className={s.field}>Show<select className={s.view} value={view} onChange={event => setView(event.target.value as typeof view)}><option value="all">All keywords</option><option value="KEEP">Tagged KEEP</option><option value="EXCLUDE">Tagged EXCLUDE</option><option value="">Not tagged</option></select></label>
          : <span />}
        <button type="button" className={s.button} disabled={!lists[tab].length} onClick={download}>Download CSV</button>
      </div>
      {!rows.length ? <p>{!loaded ? "Loading…" : tab === "pending" ? lists.pending.length ? "No keywords match this view." : "No keywords to sort. Upload a Helium 10 CSV or paste keywords." : `${TAB_LABELS[tab]} is empty.`}</p> : <div className={s.tableWrap}>
        <table className={s.table} aria-label={TAB_LABELS[tab]}>
          <thead><tr><th scope="col">Keyword Phrase</th><th scope="col" data-number>Search Volume</th><th scope="col" data-number>CPR</th><th scope="col">{tab === "pending" ? "Tag" : "Undo"}</th></tr></thead>
          <tbody>{rows.slice(0, SHOWN).map(row => <tr key={row.phrase} data-tag={row.tag || undefined}>
            <th scope="row">{row.phrase}</th>
            <td data-number>{row.volume == null ? "—" : count.format(row.volume)}</td>
            <td data-number>{row.cpr == null ? "—" : count.format(row.cpr)}</td>
            <td>{tab === "pending" ? row.tag ? <span className={s.tag} data-tag={row.tag}>{row.tag}</span> : null : <button type="button" className={s.link} aria-label={`Return ${row.phrase} to keywords to sort`} onClick={() => save(returnKeyword(lists, tab, row.phrase))}>Return</button>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {rows.length > SHOWN ? <p>Showing the first {count.format(SHOWN)} of {count.format(rows.length)} keywords.</p> : null}
    </section>
    </div>
  </div>;
}
