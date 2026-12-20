import { supersessions } from "./adr.ts";
import type { Adr, ArchitectureDoc, Requirement, RequirementsDoc, Term } from "./model.ts";
import { changesOf, diffWords } from "./textDiff.ts";

/**
 * What changed in a document since the snapshot before, as a reviewer reads
 * it: each change says where it is (an anchor the page can scroll to) and
 * what was replaced, added or deleted, like suggestions in a shared document.
 */

export type SuggestionKind = "replace" | "add" | "delete";

export interface DocChange {
  /** Where the change is: the element the page marks with this anchor. */
  anchor: string;
  /** Where, in words: "REQ-LI-002 user story". */
  where: string;
  kind: SuggestionKind;
  /** The text taken out, if any. */
  removed?: string;
  /** The text put in, if any. */
  added?: string;
}

/** One item of a list in both versions, matched by its id, in the order the new version has them with removed ones where they were. */
export interface Paired<T> {
  id: string;
  before?: T;
  after?: T;
}

export function pair<T>(before: T[] | undefined, after: T[], id: (t: T) => string): Paired<T>[] {
  const now = new Map(after.map((t) => [id(t), t]));
  const was = new Map((before ?? []).map((t) => [id(t), t]));
  const out: Paired<T>[] = after.map((t) => ({ id: id(t), before: was.get(id(t)), after: t }));
  // Each removed item goes after the item that came before it in the old version, or first.
  let prev: string | null = null;
  for (const t of before ?? []) {
    const key = id(t);
    if (now.has(key)) {
      prev = key;
      continue;
    }
    const at: number = prev === null ? 0 : out.findIndex((p) => p.id === prev) + 1;
    out.splice(at, 0, { id: key, before: t });
    prev = key;
  }
  return out;
}

function text(anchor: string, where: string, before: string | undefined, after: string | undefined, out: DocChange[]): void {
  const a = before ?? "";
  const b = after ?? "";
  if (a === b) return;
  if (!a.trim()) return void out.push({ anchor, where, kind: "add", added: b.trim() });
  if (!b.trim()) return void out.push({ anchor, where, kind: "delete", removed: a.trim() });
  for (const c of changesOf(diffWords(a, b))) {
    out.push({ anchor, where, kind: c.removed && c.added ? "replace" : c.added ? "add" : "delete", ...(c.removed && { removed: c.removed }), ...(c.added && { added: c.added }) });
  }
}

function terms(before: Term[], after: Term[], out: DocChange[]): void {
  for (const p of pair(before, after, (t) => t.term)) {
    const anchor = `term:${p.id}`;
    if (!p.before) out.push({ anchor, where: "Terminology", kind: "add", added: `${p.after!.term}: ${p.after!.definition}` });
    else if (!p.after) out.push({ anchor, where: "Terminology", kind: "delete", removed: `${p.before.term}: ${p.before.definition}` });
    else text(anchor, `Term "${p.id}"`, p.before.definition, p.after.definition, out);
  }
}

function requirementText(r: Requirement): string {
  return `${r.id}: ${r.name}`;
}

export function requirementsChanges(before: RequirementsDoc, after: RequirementsDoc): DocChange[] {
  const out: DocChange[] = [];
  text("title", "Title", before.title, after.title, out);
  text("overview", "Overview", before.overview, after.overview, out);
  terms(before.terminology, after.terminology, out);
  for (const p of pair(before.requirements, after.requirements, (r) => r.id)) {
    const anchor = `req:${p.id}`;
    if (!p.before) {
      out.push({ anchor, where: "Requirements", kind: "add", added: requirementText(p.after!) });
      continue;
    }
    if (!p.after) {
      out.push({ anchor, where: "Requirements", kind: "delete", removed: requirementText(p.before) });
      continue;
    }
    text(`${anchor}:name`, `${p.id} name`, p.before.name, p.after.name, out);
    text(`${anchor}:story`, `${p.id} user story`, p.before.userStory, p.after.userStory, out);
    for (const c of pair(p.before.criteria, p.after.criteria, (c) => c.id)) {
      const at = `ac:${c.id}`;
      if (!c.before) out.push({ anchor: at, where: `${p.id} criteria`, kind: "add", added: `${c.id}: ${c.after!.text}` });
      else if (!c.after) out.push({ anchor: at, where: `${p.id} criteria`, kind: "delete", removed: `${c.id}: ${c.before.text}` });
      else text(at, c.id, c.before.text, c.after.text, out);
    }
  }
  return out;
}

function adrText(a: Adr): string {
  return `${a.id}: ${a.title}`;
}

/** The sentence that says what an architecture document belongs to and supports, with titles for keys. */
export function linksSentence(doc: ArchitectureDoc, title: (key: string) => string): string {
  return [doc.parent ? `Part of ${title(doc.parent)}.` : "", doc.supports.length ? `Supports ${doc.supports.map(title).join(", ")}.` : ""].filter(Boolean).join(" ");
}

export function architectureChanges(before: ArchitectureDoc, after: ArchitectureDoc, title: (key: string) => string = (k) => k): DocChange[] {
  const out: DocChange[] = [];
  text("title", "Title", before.title, after.title, out);
  text("summary", "Capability summary", before.capabilitySummary, after.capabilitySummary, out);
  text("links", "Supports", linksSentence(before, title), linksSentence(after, title), out);
  terms(before.terminology, after.terminology, out);
  for (const p of pair(before.adrs, after.adrs, (a) => a.id)) {
    const anchor = `adr:${p.id}`;
    if (!p.before) {
      out.push({ anchor, where: "Decisions", kind: "add", added: adrText(p.after!) });
      continue;
    }
    if (!p.after) {
      out.push({ anchor, where: "Decisions", kind: "delete", removed: adrText(p.before) });
      continue;
    }
    text(`${anchor}:title`, `${p.id} title`, p.before.title, p.after.title, out);
    text(`${anchor}:supersedes`, `${p.id} supersedes`, supersessions(p.before), supersessions(p.after), out);
    text(`${anchor}:decision`, `${p.id} decision`, p.before.decision, p.after.decision, out);
    text(`${anchor}:context`, `${p.id} context`, p.before.context, p.after.context, out);
    text(`${anchor}:consequences`, `${p.id} consequences`, p.before.consequences, p.after.consequences, out);
  }
  return out;
}
