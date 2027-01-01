"use client";

import { useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { joinName, moveNamePart, removeNamePart, splitName } from "./name-parts";
import s from "./name-field.module.css";

/**
 * A name template's text box, with its parts below it to drag into another order or click away, then the tags not in it yet.
 * A click puts a tag where the cursor was, or at the end, with " | " between it and its neighbours.
 */
export function NameField({
  label,
  value,
  tags,
  onChange,
}: {
  label: string;
  value: string;
  tags: string[];
  onChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // A browser may report the cursor of an untouched box at the start; until the box is used, tags go at the end.
  const used = useRef(false);
  const row = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  // Where a part was pressed, until the pointer moves away from there: let go before that, it was a click.
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const name = splitName(value);
  const { parts } = name;
  const has = (tag: string) => parts.some((part) => part.toLowerCase() === tag.toLowerCase());
  const move = (from: number, to: number) => onChange(joinName(moveNamePart(name, from, to)));
  const remove = (at: number) => onChange(joinName(removeNamePart(name, at)));
  const insert = (tag: string) => {
    const box = used.current ? input.current : null;
    const start = box?.selectionStart ?? value.length;
    const end = box?.selectionEnd ?? value.length;
    let before = value.slice(0, start);
    let after = value.slice(end);
    // a separator already typed there, of any kind, is kept instead
    if (/\|$/.test(before)) before += " ";
    else if (/\S/.test(before) && !/[|\-_/:,]\s*$/.test(before)) before = `${before.trimEnd()} | `;
    if (/^\|/.test(after)) after = ` ${after}`;
    else if (/\S/.test(after) && !/^\s*[|\-_/:,]/.test(after)) after = ` | ${after.trimStart()}`;
    onChange(before + tag + after);
    const place = before.length + tag.length;
    // after React has put the new text in the box
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(place, place);
    });
  };
  return (
    <div className={s.field}>
      <label>
        {label}
        <input
          ref={input}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => {
            used.current = true;
          }}
        />
      </label>
      <div
        ref={row}
        className={s.tags}
        role="group"
        aria-label={`Parts of the ${label.toLowerCase()}`}
        onPointerMove={(e) => {
          if (dragging == null) return;
          if (
            pressed.current &&
            Math.hypot(e.clientX - pressed.current.x, e.clientY - pressed.current.y) > 4
          )
            pressed.current = null;
          const over = document
            .elementFromPoint(e.clientX, e.clientY)
            ?.closest<HTMLElement>("[data-part]");
          if (!over || !row.current?.contains(over)) return;
          const to = Number(over.dataset.part);
          const { left, width } = over.getBoundingClientRect();
          const middle = left + width / 2;
          // Past the middle of the other part only, or two parts of different widths would keep swapping.
          if (to === dragging || (to > dragging ? e.clientX < middle : e.clientX > middle)) return;
          move(dragging, to);
          setDragging(to);
        }}
        onPointerUp={() => {
          if (dragging != null && pressed.current) remove(dragging);
          setDragging(null);
        }}
        onPointerCancel={() => setDragging(null)}
      >
        {parts.map((part, index) => (
          <button
            // by its text, so a part keeps the focus when the arrow keys move it
            key={`${part} ${parts.slice(0, index).filter((other) => other === part).length}`}
            type="button"
            data-part={index}
            data-dragging={dragging === index || undefined}
            className={s.part}
            title="Click to remove, drag to change the order"
            aria-label={`${part}, part ${index + 1} of ${parts.length}. Enter removes it, left and right arrow keys move it.`}
            onPointerDown={(e) => {
              if (e.button) return;
              setDragging(index);
              pressed.current = { x: e.clientX, y: e.clientY };
              // the row, not the part: a part is moved in the page while it is dragged
              row.current?.setPointerCapture(e.pointerId);
            }}
            onClick={(e) => {
              // From the keyboard only: a pointer is dealt with when it lets go.
              if (e.detail) return;
              remove(index);
              input.current?.focus();
            }}
            onKeyDown={(e) => {
              const to = index + (e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0);
              if (to === index || !parts[to]) return;
              e.preventDefault();
              move(index, to);
            }}
          >
            <GripVertical aria-hidden="true" />
            {part}
          </button>
        ))}
        {tags
          .filter((tag) => !has(tag))
          .map((tag) => (
            <button key={tag} type="button" title={`Add ${tag}`} onClick={() => insert(tag)}>
              {tag}
            </button>
          ))}
      </div>
    </div>
  );
}
