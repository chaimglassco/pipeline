"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import s from "./campaign-builder.module.css";

/** Popup over the builder with a box per keyword or campaign: its head, the `children`, and a foot that can reset everything typed (`onReset`, left out when there is nothing to reset, null when it is not that kind of popup). `action` is the main button of a popup that does more than Done. */
export function EditorPopup({
  title,
  hint,
  className,
  onReset,
  action,
  onClose,
  children,
}: {
  title: string;
  hint: string;
  className: string;
  onReset?: (() => void) | null;
  action?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`${s.dialog} ${className}`}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialog.current?.close();
      }}
    >
      <header className={s.head}>
        <div>
          <strong>{title}</strong>
          <small>{hint}</small>
        </div>
        <button
          type="button"
          className={s.close}
          aria-label="Close"
          title="Close"
          onClick={() => dialog.current?.close()}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      {children}
      <footer className={s.foot}>
        {onReset === null ? null : (
          <button type="button" disabled={!onReset} onClick={onReset}>
            Reset all
          </button>
        )}
        <button
          type="button"
          className={action ? undefined : s.primary}
          onClick={() => dialog.current?.close()}
        >
          {action ? "Close" : "Done"}
        </button>
        {action}
      </footer>
    </dialog>
  );
}

/** Tick boxes for the list of a popup: with any ticked, the row above the list changes only those. A ticked one that a filter hides is left alone until it is shown again. */
export function useTicks() {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  return {
    any: ticked.size > 0,
    picks: (key: string) => !ticked.size || ticked.has(key),
    /** One box that ticks all of these, in front of `text`. */
    box: (keys: string[], label: string, text: ReactNode) => {
      const on = keys.filter((key) => ticked.has(key)).length;
      return (
        <label className={s.tick}>
          <input
            type="checkbox"
            aria-label={label}
            checked={on > 0 && on === keys.length}
            ref={(box) => {
              if (box) box.indeterminate = on > 0 && on < keys.length;
            }}
            onChange={(e) => {
              const next = new Set(ticked);
              for (const key of keys)
                if (e.target.checked) next.add(key);
                else next.delete(key);
              setTicked(next);
            }}
          />
          <span>{text}</span>
        </label>
      );
    },
  };
}

/** Apply, after the box it reads. Something ticked is enough to press it: with nothing usable in that box yet, it says what is missing and goes there. */
export function ApplyButton({
  n,
  ticked,
  ready,
  needs,
  onApply,
}: {
  /** How many rows it changes. */
  n: number;
  ticked: boolean;
  ready: boolean;
  needs: string;
  onApply: () => void;
}) {
  const [missing, setMissing] = useState(false);
  return (
    <>
      <button
        type="button"
        className={s.apply}
        disabled={!ready && !(ticked && n)}
        onClick={(e) => {
          setMissing(!ready);
          if (ready) onApply();
          else (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
        }}
      >
        Apply to {n.toLocaleString()}
      </button>
      {missing && !ready ? (
        <small className={s.needs} role="alert">
          {needs}
        </small>
      ) : null}
    </>
  );
}
