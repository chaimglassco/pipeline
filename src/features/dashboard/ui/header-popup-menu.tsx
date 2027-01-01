"use client";
import { EllipsisVertical } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import ws from "./ppc-performance-workspace.module.css";

/** The header's Goals, Action items and Summary buttons. Where the header is too narrow for them (see the stylesheet) they fold into a three-dot menu. */
export function HeaderPopupMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => { document.removeEventListener("pointerdown", closeOutside); window.removeEventListener("keydown", closeOnEscape); };
  }, [open]);

  return <div ref={root} className={ws.headerPopupMenu}>
    <button ref={trigger} type="button" className={ws.headerPopupTrigger} aria-label="Goals, action items and summary" title="Goals, action items and summary" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(value => !value)}><EllipsisVertical aria-hidden="true" /></button>
    <div id={listId} className={ws.headerPopupButtons} data-open={open} onClick={() => setOpen(false)}>{children}</div>
  </div>;
}
