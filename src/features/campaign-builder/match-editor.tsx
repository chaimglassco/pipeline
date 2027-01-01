"use client";

import { useState } from "react";
import { campaignsWith, MATCH_SET_NAMES, type MatchSet } from "./campaign-bulk";
import { ApplyButton, EditorPopup, useTicks } from "./editor-popup";
import s from "./campaign-builder.module.css";

/** One keyword of the popup. `key` is what its own match sets are kept under, `shared` the ones it gets without its own. */
export type MatchKeyword = { key: string; text: string; product: string; shared: MatchSet[] };

const count = (n: number) => n.toLocaleString();
/** Most keywords the popup lists at once; its search box reaches the rest. */
const SHOWN = 200;

/** A tick box per match type: each one ticked is a campaign a keyword gets. */
export function MatchSetBoxes({
  sets,
  onChange,
}: {
  sets: MatchSet[];
  onChange: (sets: MatchSet[]) => void;
}) {
  return (
    <div className={s.checks} role="group" aria-label="Match types" tabIndex={-1}>
      {MATCH_SET_NAMES.map((set) => (
        <label key={set}>
          <input
            type="checkbox"
            checked={sets.includes(set)}
            onChange={(e) =>
              onChange(
                MATCH_SET_NAMES.filter((name) =>
                  name === set ? e.target.checked : sets.includes(name),
                ),
              )
            }
          />
          {set}
        </label>
      ))}
    </div>
  );
}

/** Popup over the builder that picks the match sets of single keywords; one left on "Same as the form" gets those of the form. The row above the list sets every keyword shown or ticked at once. */
export function MatchEditor({
  keywords,
  nameOf,
  own,
  onChange,
  onClose,
}: {
  keywords: MatchKeyword[];
  /** A product's name as shown. */
  nameOf: (product: string) => string;
  own: Record<string, MatchSet[]>;
  onChange: (own: Record<string, MatchSet[]>) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [sets, setSets] = useState<MatchSet[]>([]);
  const [note, setNote] = useState("");
  const found = keywords.filter((k) => k.text.toLowerCase().includes(search.trim().toLowerCase()));
  const severalProducts = new Set(keywords.map((k) => k.product)).size > 1;
  const ticks = useTicks();
  const picked = found.filter((k) => ticks.picks(k.key));
  /** Gives these keywords match sets of their own; with none, they go back to the shared ones. */
  const setOwn = (shown: MatchKeyword[], to: MatchSet[]) => {
    const next = { ...own };
    for (const { key } of shown)
      if (to.length) next[key] = to;
      else delete next[key];
    onChange(next);
  };
  return (
    <EditorPopup
      title="Match types per keyword"
      hint="Each match type makes its own campaign. A keyword on “Same as the form” uses the boxes in the form. Apply changes every keyword shown, or only the ticked ones."
      className={s.campaignsDialog}
      onReset={keywords.some((k) => own[k.key]) ? () => setOwn(keywords, []) : undefined}
      onClose={onClose}
    >
      <div className={s.body}>
        {keywords.length > 10 ? (
          <input
            type="search"
            aria-label="Find a keyword"
            placeholder="Find a keyword…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setNote("");
            }}
          />
        ) : null}
        <div className={s.stickyApply}>
          <div className={s.adjust} role="group" aria-label="Change the keywords shown">
            Set to
            <MatchSetBoxes sets={sets} onChange={setSets} />
            <ApplyButton
              n={picked.length}
              ticked={ticks.any}
              ready={picked.length > 0 && sets.length > 0}
              needs="Tick at least one match type beside Set to first."
              onApply={() => {
                setOwn(picked, sets);
                setNote(
                  `${count(picked.length)} ${picked.length === 1 ? "keyword" : "keywords"} changed.`,
                );
              }}
            />
          </div>
          {note ? <small role="status">{note}</small> : null}
        </div>
        <table className={`${s.bidList} ${s.campaignList} ${s.matchList}`}>
          <thead>
            <tr>
              <th scope="col">
                {ticks.box(
                  found.map((k) => k.key),
                  `Tick all ${count(found.length)} keywords shown`,
                  "Keyword",
                )}
              </th>
              <th scope="col">Match types</th>
            </tr>
          </thead>
          <tbody>
            {found.slice(0, SHOWN).map((k) => {
              const mine = own[k.key] ?? [];
              return (
                <tr key={k.key}>
                  <td>
                    {ticks.box(
                      [k.key],
                      `Tick ${k.text}`,
                      <>
                        {k.text}
                        {severalProducts ? (
                          <small className={s.bidProduct}>{nameOf(k.product)}</small>
                        ) : null}
                      </>,
                    )}
                  </td>
                  <td data-label="Match types">
                    <select
                      aria-label={`Match types for ${k.text}`}
                      value={mine.join(" + ")}
                      onChange={(e) =>
                        setOwn(
                          [k],
                          e.target.value ? (e.target.value.split(" + ") as MatchSet[]) : [],
                        )
                      }
                    >
                      <option value="">Same as the form: {campaignsWith(k.shared)}</option>
                      {MATCH_SET_NAMES.map((set) => (
                        <option key={set} value={set}>
                          {campaignsWith([set])}
                        </option>
                      ))}
                      {/* Several at once are picked in the row above the list. */}
                      {mine.length > 1 ? (
                        <option value={mine.join(" + ")}>{campaignsWith(mine)}</option>
                      ) : null}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {found.length > SHOWN ? (
          <small>
            Showing {SHOWN} of {count(found.length)} keywords. Use the search box to find the
            others.
          </small>
        ) : !found.length ? (
          <small>No keyword matches.</small>
        ) : null}
      </div>
    </EditorPopup>
  );
}
