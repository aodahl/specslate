import { readPreference } from "./preferences.ts";
import { useCallback, useState } from "react";
import type { Snapshot, Worksheet } from "../../shared/model.ts";

/**
 * Showing what changed: which snapshot a round is compared with, whether
 * changes are shown for each document and wireframe, and marking the
 * changed elements of a wireframe.
 */

/** The snapshot a round's documents are compared with: the one before its own snapshot, or the one its draft started from. */
export function baseSnapshot(ws: Worksheet, roundId: string): Snapshot | undefined {
  const round = ws.rounds.find((r) => r.id === roundId);
  const own = ws.snapshots.find((s) => s.id === round?.snapshotId);
  const baseId = own ? own.parents[0] : round?.baseSnapshotId;
  return ws.snapshots.find((s) => s.id === baseId);
}

/**
 * Whether changes are shown, per document or wireframe key, remembered for
 * the worksheet. They are shown unless hidden.
 */
export function useShowChanges(worksheetId: string): [(key: string) => boolean, (key: string, show: boolean) => void] {
  const storageKey = `specslate.hiddenChanges.${worksheetId}`;
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(readPreference(storageKey) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const shown = useCallback((key: string) => !hidden.has(key), [hidden]);
  const set = useCallback(
    (key: string, show: boolean) =>
      setHidden((prev) => {
        const next = new Set(prev);
        if (show) next.delete(key);
        else next.add(key);
        try {
          localStorage.setItem(storageKey, JSON.stringify([...next]));
        } catch {
          // Not remembered, but still switched.
        }
        return next;
      }),
    [storageKey],
  );
  return [shown, set];
}

export interface WireframeChanges {
  /** The new page, with its changed elements marked and the marks' styles added. */
  html: string;
  added: number;
  changed: number;
  /** Elements taken out; each is shown faded where it was. */
  removed: number;
  /** The page's styles or scripts changed, which marks can't point at. */
  stylesChanged: boolean;
}

/** Elements whose own changes aren't compared: their text is code. */
const CODE = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);
/** Elements an outline doesn't show on: their nearest element that shows one is marked instead. */
const UNOUTLINED = new Set(["OPTION", "OPTGROUP", "BR", "WBR", "SOURCE", "TRACK", "COL", "COLGROUP", "HEAD", "TITLE", "META", "LINK"]);

function elements(el: Element): Element[] {
  return [...el.children].filter((c) => !CODE.has(c.tagName));
}

/** The text directly inside an element, not in its children, with spaces evened out. */
function ownText(el: Element): string {
  return [...el.childNodes]
    .filter((n) => n.nodeType === 3)
    .map((n) => n.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function attrs(el: Element): string {
  return [...el.attributes]
    .map((a) => `${a.name}=${a.value}`)
    .sort()
    .join("\u0000");
}

/** Pairs two element lists in order: equal ones first, then the same tag in the gaps between them. */
function match(a: Element[], b: Element[]): [number, number][] {
  const lcs = (eq: (x: Element, y: Element) => boolean, ai: number[], bi: number[]): [number, number][] => {
    const n = ai.length;
    const m = bi.length;
    if (!n || !m || n * m > 250_000) return [];
    const t = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i]![j] = eq(a[ai[i]!]!, b[bi[j]!]!) ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
    const out: [number, number][] = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (eq(a[ai[i]!]!, b[bi[j]!]!)) out.push([ai[i++]!, bi[j++]!]);
      else if (t[i + 1]![j]! >= t[i]![j + 1]!) i++;
      else j++;
    }
    return out;
  };
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);
  const exact = lcs((x, y) => x.outerHTML === y.outerHTML, range(0, a.length), range(0, b.length));
  // In each gap between equal elements, pair elements of the same tag (and id, when they have one).
  const out: [number, number][] = [];
  let pa = 0;
  let pb = 0;
  for (const [x, y] of [...exact, [a.length, b.length] as [number, number]]) {
    out.push(...lcs((p, q) => p.tagName === q.tagName && p.id === q.id, range(pa, x), range(pb, y)));
    if (x < a.length) out.push([x, y]);
    pa = x + 1;
    pb = y + 1;
  }
  return out;
}

/**
 * The new version of a wireframe with what changed since the old one marked:
 * added elements, changed elements (attributes or their own text), and
 * removed elements, shown faded where they were. It compares the page as written; what its scripts
 * draw later isn't marked.
 */
export function markWireframeChanges(before: string, after: string): WireframeChanges {
  const parser = new DOMParser();
  const old = parser.parseFromString(before, "text/html");
  const now = parser.parseFromString(after, "text/html");
  let added = 0;
  let changed = 0;
  let removed = 0;

  const markable = (el: Element): Element => {
    let e: Element = el;
    while ((UNOUTLINED.has(e.tagName) || (e instanceof SVGElement && e.tagName.toLowerCase() !== "svg")) && e.parentElement) e = e.parentElement;
    return e;
  };
  const mark = (el: Element, kind: "added" | "changed") => {
    const target = markable(el);
    const was = target.getAttribute("data-specslate-change");
    // An added element stays "added"; anything else that changes inside a marked element keeps the outer mark.
    if (was === "added") return;
    target.setAttribute("data-specslate-change", kind);
    if (!target.hasAttribute("title")) target.setAttribute("title", kind === "added" ? "Added in this version" : "Changed in this version");
  };

  /** A copy of a removed element that can't be used or clash with the page: no ids, handlers or form names. */
  const ghost = (el: Element): Element => {
    const copy = now.importNode(el, true) as Element;
    for (const e of [copy, ...copy.querySelectorAll("*")]) {
      for (const a of [...e.attributes]) if (a.name === "id" || a.name === "name" || a.name === "for" || a.name.startsWith("on")) e.removeAttribute(a.name);
      if (CODE.has(e.tagName)) e.remove();
    }
    copy.setAttribute("data-specslate-removed", "");
    copy.setAttribute("aria-hidden", "true");
    copy.setAttribute("inert", "");
    copy.setAttribute("title", "Removed in this version");
    return copy;
  };

  const walk = (o: Element, n: Element) => {
    if (attrs(o) !== attrs(n) || ownText(o) !== ownText(n)) {
      mark(n, "changed");
      changed++;
    }
    const oc = elements(o);
    const nc = elements(n);
    const pairs = match(oc, nc);
    const matchedOld = new Set(pairs.map(([x]) => x));
    const matchedNew = new Set(pairs.map(([, y]) => y));
    for (const [x, y] of pairs) if (oc[x]!.outerHTML !== nc[y]!.outerHTML) walk(oc[x]!, nc[y]!);
    nc.forEach((c, i) => {
      if (!matchedNew.has(i)) {
        mark(c, "added");
        added++;
      }
    });
    // A removed element comes back where it was, faded and outlined, like deleted text in a shared document.
    oc.forEach((c, x) => {
      if (matchedOld.has(x)) return;
      removed++;
      const next = pairs.filter(([px]) => px > x).sort((p, q) => p[0] - q[0])[0];
      n.insertBefore(ghost(c), next ? nc[next[1]]! : null);
    });
  };
  walk(old.body, now.body);

  const code = (d: Document) => [...d.querySelectorAll("style, script")].map((e) => e.textContent).join("\u0000");
  const stylesChanged = code(old) !== code(now);

  const style = now.createElement("style");
  style.id = "specslate-changes";
  style.textContent = `
[data-specslate-change="added"] { outline: 2px solid #1f8a4c !important; outline-offset: 2px !important; box-shadow: 0 0 0 6px rgba(31, 138, 76, 0.16) !important; }
[data-specslate-change="changed"] { outline: 2px solid #c27a12 !important; outline-offset: 2px !important; box-shadow: 0 0 0 6px rgba(194, 122, 18, 0.16) !important; }
[data-specslate-removed] { outline: 2px dashed #c0392b !important; outline-offset: 2px !important; opacity: 0.45 !important; text-decoration: line-through !important; text-decoration-color: #c0392b !important; pointer-events: none !important; }
[data-specslate-removed] * { text-decoration: inherit !important; }
body[data-specslate-change] { outline-offset: -4px !important; }`;
  now.head.appendChild(style);
  return { html: sandboxHtml(now), added, changed, removed, stylesChanged };
}

/** Preserve the served wireframe's network restrictions for inline previews. */
function sandboxHtml(now: Document) {
  const csp = now.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";
  now.head.prepend(csp);

  return `<!DOCTYPE html>\n${now.documentElement.outerHTML}`;
}

/** Older phone mockups pair a fixed phone with a separate guide. Reflow only
 * that layout, leaving the saved HTML and desktop dimensions untouched. */
export function phonePreview(html: string): string | undefined {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc.querySelector("body > .side + .stage > .phone")) return;
  const style = doc.createElement("style");
  style.textContent = `
@media (max-width: 760px) {
  html, body { height: auto; overflow: visible; }
  body { display: flex; flex-direction: column; }
  body > .side, body > .stage { width: 100%; min-width: 0; height: auto; flex: none; overflow: visible; }
  body > .stage { order: -1; }
  body > .stage > .phone {
    box-sizing: border-box; width: 100%; min-width: 0; height: auto;
    min-height: 100vh; border: 0; border-radius: 0; overflow: visible;
  }
  body > .stage > .phone > * { min-width: 0; flex-shrink: 0; }
  body > .stage > .phone > .list { flex: auto; overflow: visible; }
}`;
  doc.head.appendChild(style);
  return sandboxHtml(doc);
}
