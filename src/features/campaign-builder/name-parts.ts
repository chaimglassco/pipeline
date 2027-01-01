/** A name template cut into its parts. `gaps[i]` is the separator before `parts[i]`, `end` what follows the last part, so the pieces make the same text again. */
export type NameParts = { parts: string[]; gaps: string[]; end: string };

/** Each {tag} is a part of its own, and so is any other text between separators: |, or - _ / : , with a space on both sides or beside a tag. */
export function splitName(value: string): NameParts {
  const parts: string[] = [];
  const gaps: string[] = [];
  let gap = "";
  const add = (part: string) => {
    parts.push(part);
    gaps.push(gap);
    gap = "";
  };
  for (const piece of value.split(/(\{\w+\}|\s*\|\s*|\s+[-_/:,]\s+)/)) {
    if (/^\{\w+\}$/.test(piece)) add(piece);
    else if (/^[\s|\-_/:,]*$/.test(piece)) gap += piece;
    else {
      const [, before, text, after] = /^([\s\-_/:,]*)([^]*?)([\s\-_/:,]*)$/.exec(piece)!;
      gap += before;
      add(text);
      gap = after;
    }
  }
  return { parts, gaps, end: gap };
}

export const joinName = ({ parts, gaps, end }: NameParts) =>
  parts.map((part, index) => gaps[index] + part).join("") + end;

/** The separators stay where they are and the parts move between them. Parts with none between them get " | ", or two could run together. */
export function moveNamePart({ parts, gaps, end }: NameParts, from: number, to: number): NameParts {
  const moved = parts.toSpliced(from, 1).toSpliced(to, 0, parts[from]);
  return {
    parts: moved,
    gaps: gaps.map((gap, index) => (index && !/\S/.test(gap) ? " | " : gap)),
    end,
  };
}

/** Of the separators around the part, the one after it stays, or the one before when that is blank; the first part takes the one after it along. */
export function removeNamePart({ parts, gaps, end }: NameParts, at: number): NameParts {
  const drop = at && /\S/.test(gaps[at + 1] ?? "") ? at : at + 1;
  return { parts: parts.toSpliced(at, 1), gaps: gaps.toSpliced(drop, 1), end };
}
