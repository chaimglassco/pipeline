"use client";

import { useId, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { addUp, type ReportProduct } from "./budget-math";
import s from "./campaign-builder.module.css";

const count = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;
/** Most products listed at once; the search box reaches the rest. */
const SHOWN = 50;

/** Dropdown with a search box for one product of a bulk file: a SKU, or an ASIN that is sold under several SKUs. The most clicked ones come first. */
export function ProductPicker({
  products,
  picked,
  onPick,
}: {
  products: ReportProduct[];
  picked: string;
  onPick: (skuOrAsin: string) => void;
}) {
  const options = useMemo(() => {
    const byAsin = new Map<string, ReportProduct[]>();
    for (const product of products)
      if (product.asin) byAsin.set(product.asin, [...(byAsin.get(product.asin) ?? []), product]);
    return [
      ...[...byAsin].flatMap(([asin, own]) =>
        own.length > 1
          ? [{ value: asin, detail: `All its ${own.length} SKUs`, ...addUp(own) }]
          : [],
      ),
      ...products.map(({ sku, asin, ...result }) => ({ value: sku, detail: asin, ...result })),
    ]
      .sort((a, b) => b.clicks - a.clicks)
      .map(({ value, detail, clicks, orders }) => ({
        value,
        detail,
        result: clicks ? `${count(clicks, "click")}, ${count(orders, "order")}` : "No clicks",
      }));
  }, [products]);
  return (
    <SkuPicker
      title="ASIN or SKU"
      options={options}
      picked={picked || "Pick a product…"}
      onPick={onPick}
    />
  );
}

/** Dropdown with a search box for a list of SKUs or ASINs. */
export function SkuPicker({
  title,
  of = "ASIN or SKU",
  options,
  picked,
  onPick,
}: {
  /** Shown above the button. Without it, the button's own text names it. */
  title?: string;
  /** What it lists, in the search box. */
  of?: string;
  /** `detail` goes under the value and is searched too, `result` at the right. */
  options: { value: string; detail: string; result?: string }[];
  /** What the button says while the list is closed. */
  picked: string;
  onPick: (skuOrAsin: string) => void;
}) {
  const label = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  // The option the arrow keys are on.
  const [at, setAt] = useState(0);
  const wanted = search.trim().toLowerCase();
  const found = options.filter(({ value, detail }) =>
    `${value} ${detail}`.toLowerCase().includes(wanted),
  );
  const shown = found.slice(0, SHOWN);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const pick = (value: string) => {
    onPick(value);
    close();
  };
  return (
    <div
      className={s.productPicker}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        // Closes the list only, not the popup it is in.
        e.preventDefault();
        close();
      }}
    >
      {title ? <span id={label}>{title}</span> : null}
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={title ? `${label} ${label}-picked` : undefined}
        onClick={() => {
          setSearch("");
          setAt(0);
          setOpen(!open);
        }}
      >
        <span id={`${label}-picked`}>{picked}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className={s.productList} tabIndex={-1}>
          <input
            autoFocus
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${label}-list`}
            aria-activedescendant={shown.length ? `${label}-${at}` : undefined}
            aria-label={`Find ${of}`}
            placeholder={`Search ${of}…`}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setAt(0);
            }}
            onKeyDown={(e) => {
              const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
              if (step) {
                const next = Math.min(Math.max(at + step, 0), shown.length - 1);
                setAt(Math.max(next, 0));
                document.getElementById(`${label}-${next}`)?.scrollIntoView({ block: "nearest" });
              } else if (e.key === "Enter" && shown[at]) pick(shown[at].value);
              else return;
              e.preventDefault();
            }}
          />
          <ul id={`${label}-list`} role="listbox" aria-label={of}>
            {shown.map(({ value, detail, result }, i) => (
              <li
                key={`${value} ${detail}`}
                id={`${label}-${i}`}
                role="option"
                aria-selected={i === at}
                onMouseMove={() => setAt(i)}
                onClick={() => pick(value)}
              >
                <span>
                  <strong>{value}</strong>
                  <small>{detail}</small>
                </span>
                {result ? <small>{result}</small> : null}
              </li>
            ))}
          </ul>
          {shown.length ? null : <small>No {of} matches.</small>}
          {found.length > SHOWN ? (
            <small>
              Showing {SHOWN} of {found.length.toLocaleString()}. Search to find the others.
            </small>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
