/**
 * Word-level differences between two texts, the way a reviewer reads them:
 * runs of kept, inserted and deleted words, with the spaces between them.
 */

export type DiffOp = "eq" | "ins" | "del";

export interface DiffPart {
  op: DiffOp;
  text: string;
}

/** Words, runs of spaces, and single punctuation marks. */
function tokens(text: string): string[] {
  return text.match(/\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_]/gu) ?? [];
}

/** Past this many token pairs, the texts are compared as a whole: one replacement. */
const MAX_CELLS = 4_000_000;

/** The changes that turn `before` into `after`, in reading order. Equal texts give one "eq" part. */
export function diffWords(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ op: "eq", text: before }] : [];
  const a = tokens(before);
  const b = tokens(after);
  // Common start and end, which most edits leave alone, are kept out of the table.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const midA = a.slice(start, a.length - end);
  const midB = b.slice(start, b.length - end);

  const parts: DiffPart[] = [];
  const push = (op: DiffOp, text: string) => {
    if (!text) return;
    const last = parts.at(-1);
    if (last && last.op === op) last.text += text;
    else parts.push({ op, text });
  };

  push("eq", a.slice(0, start).join(""));
  if (midA.length * midB.length > MAX_CELLS) {
    push("del", midA.join(""));
    push("ins", midB.join(""));
  } else {
    // Longest common subsequence, then walk it from the front.
    const n = midA.length;
    const m = midB.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i]![j] = midA[i] === midB[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        push("eq", midA[i]!);
        i++;
        j++;
      } else if (j < m && (i >= n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) push("ins", midB[j++]!);
      else push("del", midA[i++]!);
    }
  }
  push("eq", a.slice(a.length - end).join(""));
  return tidy(parts);
}

/**
 * Reads better: each change shows its deletions, then its insertions, and a
 * lone space kept between two changes joins them, so "the red car" → "a blue
 * bike" reads as one replacement, not three.
 */
function tidy(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  let del = "";
  let ins = "";
  const flush = () => {
    // A side that is only the folded space shows nothing.
    if (del.trim()) out.push({ op: "del", text: del });
    if (ins.trim()) out.push({ op: "ins", text: ins });
    else if (ins) out.push({ op: "eq", text: ins });
    del = ins = "";
  };
  parts.forEach((p, k) => {
    if (p.op === "del") del += p.text;
    else if (p.op === "ins") ins += p.text;
    else if ((del || ins) && /^\s+$/.test(p.text) && parts[k + 1] && parts[k + 1]!.op !== "eq") {
      del += p.text;
      ins += p.text;
    } else {
      flush();
      const last = out.at(-1);
      if (last?.op === "eq") last.text += p.text;
      else out.push({ ...p });
    }
  });
  flush();
  return out;
}

/** One reviewable change in a text: what was there, and what is there now. */
export interface TextChange {
  removed: string;
  added: string;
}

/** The separate changes in a diff: each run of deletions and insertions between kept text. */
export function changesOf(parts: DiffPart[]): TextChange[] {
  const out: TextChange[] = [];
  let cur: TextChange | null = null;
  for (const p of parts) {
    if (p.op === "eq") {
      cur = null;
      continue;
    }
    if (!cur) out.push((cur = { removed: "", added: "" }));
    if (p.op === "del") cur.removed += p.text;
    else cur.added += p.text;
  }
  return out.map((c) => ({ removed: c.removed.trim(), added: c.added.trim() })).filter((c) => c.removed || c.added);
}
