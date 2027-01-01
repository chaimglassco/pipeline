"use client";

import { useRef, useState, type InputHTMLAttributes } from "react";
import s from "./campaign-builder.module.css";
import { parseSkus, type LeftOut } from "./campaign-bulk";

/** Says how a line with commas is read under a box of typed SKUs: a comma can also be a part of the SKU. */
export function SplitSkus({ text, known }: { text: string; known: [string, string][] }) {
  const split = text.split("\n").filter((line) => parseSkus(line, known).length > 1);
  return split.map((line, i) => (
    <small key={i} role="status">
      Read as {parseSkus(line, known).length} SKUs: {parseSkus(line, known).join(" · ")}. If the
      comma is part of the SKU, load a bulk file that has it.
    </small>
  ));
}

/** Most of what is left out that is listed at once. */
const LEFT_OUT_SHOWN = 100;
/** Names what is left out of the campaigns, and why. */
export function LeftOutList({ what, leftOut }: { what: string; leftOut: LeftOut[] }) {
  if (!leftOut.length) return null;
  return (
    <div role="status" className={s.leftOut}>
      <strong>
        {leftOut.length.toLocaleString()} {what}
        {leftOut.length === 1 ? "" : "s"} left out of your campaigns:
      </strong>
      <ul>
        {leftOut.slice(0, LEFT_OUT_SHOWN).map(({ text, why }, i) => (
          <li key={i}>
            <b>{text}</b>: {why}
          </li>
        ))}
        {leftOut.length > LEFT_OUT_SHOWN ? (
          <li>and {(leftOut.length - LEFT_OUT_SHOWN).toLocaleString()} more</li>
        ) : null}
      </ul>
    </div>
  );
}

/** The button that loads an Amazon bulk file to pick from. Once one is `loaded`, it is replaced or removed here. */
export function BulkFileLoader({
  loaded,
  reads,
  note,
  onLoad,
  onRemove,
}: {
  loaded: boolean;
  /** What the file is read for, said to screen readers. */
  reads: string;
  note: string;
  onLoad: (file: File) => void;
  onRemove: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={s.checks} style={{ alignItems: "center" }}>
      <button type="button" onClick={() => input.current?.click()}>
        {loaded ? "Replace bulk file" : "Load a bulk file"}
      </button>
      {loaded ? (
        <button type="button" className={s.remove} onClick={onRemove}>
          Remove bulk file
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept=".xlsx"
        hidden
        aria-label={`Load an Amazon bulk file to read ${reads}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared so the same file can be picked again.
          e.target.value = "";
          if (file) onLoad(file);
        }}
      />
      <span role="status">{note}</span>
    </div>
  );
}

const TYPE_IT = "__type__";
/** A box picked from `options` (each a value and a name to know it by) when there are any, and typed when there are none. "Type it instead", or a value that is not among the options, shows the text box. */
export function PickField({
  value,
  options,
  onChange,
  empty = "Pick from your bulk file…",
  ...input
}: {
  value: string;
  options: [value: string, name: string][];
  onChange: (value: string) => void;
  /** What the list shows while nothing is picked. */
  empty?: string;
} & Pick<InputHTMLAttributes<HTMLInputElement>, "placeholder" | "inputMode" | "maxLength">) {
  const [typing, setTyping] = useState(false);
  if (!options.length || typing || (value && !options.some(([v]) => v === value)))
    return (
      <>
        <input value={value} onChange={(e) => onChange(e.target.value)} {...input} />
        {options.length ? (
          <button
            type="button"
            style={{ justifySelf: "start" }}
            onClick={() => {
              setTyping(false);
              onChange("");
            }}
          >
            Pick from the bulk file
          </button>
        ) : null}
      </>
    );
  return (
    <select
      value={value}
      onChange={(e) => (e.target.value === TYPE_IT ? setTyping(true) : onChange(e.target.value))}
    >
      <option value="">{empty}</option>
      {options.map(([v, name]) => (
        <option key={v} value={v}>
          {name || v}
        </option>
      ))}
      <option value={TYPE_IT}>Type it instead…</option>
    </select>
  );
}
