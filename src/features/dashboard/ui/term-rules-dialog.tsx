"use client";
import { Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { parseTermRule, RULE_METRICS, termRuleText, type TermRule, type TermRuleText } from "../domain/term-rules";
import b from "./campaign-builder.module.css";
import s from "./term-rules-dialog.module.css";

const blank = (): TermRuleText => ({ id: crypto.randomUUID(), name: "", values: {} });

/** Opened from the gear on the Search Terms panel: add, change and remove the saved performance rules. */
export function TermRulesDialog({ rules, onSave, onClose }: { rules: TermRule[]; onSave: (rules: TermRule[]) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<TermRuleText[]>(() => rules.length ? rules.map(termRuleText) : [blank()]);
  const [error, setError] = useState("");
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const change = (id: string, next: (item: TermRuleText) => TermRuleText) => { setItems(items.map(item => item.id === id ? next(item) : item)); setError(""); };
  function save(event: FormEvent) {
    event.preventDefault();
    // A rule left fully blank is dropped, not an error.
    const parsed = items.filter(item => item.name.trim() || Object.values(item.values).some(value => value.trim())).map(parseTermRule);
    const problem = parsed.find(rule => typeof rule === "string");
    if (problem) setError(problem as string);
    else onSave(parsed as TermRule[]);
  }
  return <dialog ref={dialog} className={b.dialog} aria-label="Search term rules" onClose={onClose}>
    <form className={s.form} onSubmit={save}>
      <header className={b.head}><div><strong>Search term rules</strong><small>Saved for all products. A search term must meet every limit you fill, over the date range on screen.</small></div><button type="button" className={b.close} aria-label="Close" title="Close" onClick={() => dialog.current?.close()}><X size={16} aria-hidden="true" /></button></header>
      <div className={b.body}>
        {items.map((item, index) => <section key={item.id} className={s.rule} aria-label={`Rule ${index + 1}`}>
          <div className={s.name}><input maxLength={60} aria-label="Rule name" placeholder="Rule name, e.g. Spend but no orders" value={item.name} onChange={event => change(item.id, current => ({ ...current, name: event.target.value }))} /><button type="button" className={b.close} aria-label={`Remove rule ${index + 1}`} title="Remove rule" onClick={() => { setItems(items.filter(other => other.id !== item.id)); setError(""); }}><Trash2 size={14} aria-hidden="true" /></button></div>
          <div className={s.limits}><span /><span>Min</span><span>Max</span>{RULE_METRICS.map(({ key, label }) => <div key={key} role="group" aria-label={label}><span>{label}</span>{["min", "max"].map(end => <input key={end} inputMode="decimal" aria-label={`${label} ${end}`} placeholder="Any" value={item.values[`${key} ${end}`] ?? ""} onChange={event => change(item.id, current => ({ ...current, values: { ...current.values, [`${key} ${end}`]: event.target.value } }))} />)}</div>)}</div>
        </section>)}
        <button type="button" className={s.add} onClick={() => setItems([...items, blank()])}><Plus size={14} aria-hidden="true" />Add rule</button>
      </div>
      <footer className={b.foot}>{error ? <p className={b.alert} role="alert">{error}</p> : null}<button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button type="submit" className={b.primary}>Save rules</button></footer>
    </form>
  </dialog>;
}
