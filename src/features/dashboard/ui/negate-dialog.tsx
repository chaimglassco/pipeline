"use client";
import { Download, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { negativeBulkSheets, type Negative, type NegativeMatch } from "../domain/negate-bulk";
import b from "./campaign-builder.module.css";
import s from "./negate-dialog.module.css";

/** A term in one ad group, with its numbers over the date range on screen. */
export type NegateRow = Negative & { id: string; campaign: string; adGroup: string; spend: number; orders: number };

/** Popup that adds search terms as negatives in the ad groups they came from, as an Amazon bulk file. */
export function NegateDialog({ rows, days, missing, money, onClose }: { rows: NegateRow[]; days: number; /** Terms with no ad group in this range. */ missing: string[]; money: (value: number) => string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [match, setMatch] = useState<NegativeMatch>("negativeExact");
  const [off, setOff] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const chosen = rows.filter(row => !off.includes(row.id)), bulk = negativeBulkSheets(chosen, match), withOrders = chosen.filter(row => row.orders > 0).length;

  async function download() {
    setError("");
    try {
      const { Workbook } = await import("exceljs");
      const workbook = new Workbook();
      for (const sheet of bulk.sheets) workbook.addWorksheet(sheet.name).addRows([sheet.header, ...sheet.rows.map(row => row.map(value => value || null))]); // null leaves a cell truly empty, as in Amazon's template
      const url = URL.createObjectURL(new Blob([await workbook.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a"); link.href = url; link.download = "amazon-negatives-bulk.xlsx"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError("The bulk file could not be made. Try again."); }
  }

  return <dialog ref={dialog} className={`${b.dialog} ${s.wide}`} aria-label="Negate search terms" onClose={onClose}>
    <header className={b.head}><div><strong>Negate search terms</strong><small>Each term is blocked in the ad groups it came from in the last {days} days. This affects every product in those ad groups.</small></div><button type="button" className={b.close} aria-label="Close" title="Close" onClick={() => dialog.current?.close()}><X size={16} aria-hidden="true" /></button></header>
    <div className={b.body}>
      <label>Match type<select value={match} onChange={event => setMatch(event.target.value as NegativeMatch)}><option value="negativeExact">Negative exact</option><option value="negativePhrase">Negative phrase</option></select><small>{match === "negativeExact" ? "Blocks only this search term." : "Also blocks longer searches that contain this term."} ASINs go in as negative product targets.</small></label>
      <table className={s.list}><thead><tr><th scope="col"><input type="checkbox" aria-label="Select all ad groups" checked={rows.length > 0 && !off.length} ref={box => { if (box) box.indeterminate = off.length > 0 && chosen.length > 0; }} onChange={event => setOff(event.target.checked ? [] : rows.map(row => row.id))} /></th><th scope="col">Search term</th><th scope="col">Campaign and ad group</th><th scope="col">Spend</th><th scope="col">Orders</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}><td><input type="checkbox" aria-label={`Negate ${row.term} in ${row.campaign}, ${row.adGroup}`} checked={!off.includes(row.id)} onChange={event => setOff(event.target.checked ? off.filter(id => id !== row.id) : [...off, row.id])} /></td><td>{row.term}</td><td>{row.campaign}{row.adGroup && row.adGroup !== row.campaign ? <small>{row.adGroup}</small> : null}</td><td>{money(row.spend)}</td><td data-orders={row.orders > 0}>{row.orders}</td></tr>)}</tbody></table>
      <div className={b.preview} role="status"><p><strong>{bulk.count} {bulk.count === 1 ? "negative" : "negatives"}</strong> ready{bulk.sheets.length > 1 ? ` (${bulk.sheets.map(sheet => `${sheet.rows.length} ${sheet.name.startsWith("SB") ? "Sponsored Brands" : "Sponsored Products"}`).join(", ")})` : ""}{bulk.skipped ? ` · ${bulk.skipped} left out (no campaign ID, or over 80 characters)` : ""}{missing.length ? ` · No ad group in this date range: ${missing.join(", ")}` : ""}</p></div>
      {withOrders ? <p className={b.alert} role="alert">{withOrders} of these had orders. Untick them to keep those sales.</p> : null}
    </div>
    <footer className={b.foot}>{error ? <p className={b.alert} role="alert">{error}</p> : null}<button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button type="button" className={b.primary} disabled={!bulk.count} onClick={() => void download()}><Download size={14} aria-hidden="true" />Download bulk file</button></footer>
  </dialog>;
}
