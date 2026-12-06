import { randomUUID } from "node:crypto";
import { ChangeKind, type ArchitectureDoc, type RequirementsDoc, type Snapshot, type Wireframe } from "../shared/model.ts";

export interface Draft {
  requirements: RequirementsDoc[];
  architecture: ArchitectureDoc[];
  wireframes: Wireframe[];
}

/** The largest wireframe the worksheet keeps, in characters of HTML. */
export const MAX_WIREFRAME_CHARS = 250_000;

/** A round's starting draft: a copy of the snapshot it builds on, or nothing. */
export function draftFrom(base: Snapshot | undefined): Draft {
  return base
    ? structuredClone({ requirements: base.requirements, architecture: base.architecture, wireframes: base.wireframes })
    : { requirements: [], architecture: [], wireframes: [] };
}

type Item = RequirementsDoc | ArchitectureDoc | Wireframe;

function items(d: Draft): Item[] {
  return [...d.requirements, ...d.architecture, ...d.wireframes];
}

function content(item: Item): string {
  return JSON.stringify(item);
}

/** How each item of the draft compares with the base snapshot, and which base items it dropped. */
export function compare(base: Snapshot | undefined, draft: Draft): { changes: Record<string, ChangeKind>; removed: string[] } {
  const before = new Map<string, string>();
  if (base) for (const d of items(base)) before.set(d.key, content(d));
  const changes: Record<string, ChangeKind> = {};
  const now = new Set<string>();
  for (const d of items(draft)) {
    now.add(d.key);
    const was = before.get(d.key);
    changes[d.key] = was === undefined ? ChangeKind.Added : was === content(d) ? ChangeKind.Unchanged : ChangeKind.Changed;
  }
  const removed = [...before.keys()].filter((k) => !now.has(k));
  return { changes, removed };
}

/** Why a wireframe's HTML can't be kept, or null when it can. */
export function checkWireframeHtml(html: string): string | null {
  if (html.length > MAX_WIREFRAME_CHARS) return `The HTML is ${html.length} characters; keep it under ${MAX_WIREFRAME_CHARS}.`;
  if (!/<html[\s>]/i.test(html) || !/<\/html>/i.test(html)) return "Send a whole HTML document, from <html> to </html>.";
  // The worksheet shows wireframes with no network access, so anything loaded from elsewhere would be missing.
  const external = html.match(/\b(?:src|href)\s*=\s*["']?(?:https?:)?\/\/[^"'\s>]+/i) ?? html.match(/@import\s+(?:url\()?["']?(?:https?:)?\/\//i);
  if (external) return `The wireframe must be self-contained, with no external resources (found ${external[0].slice(0, 80)}). Inline the CSS and JavaScript, and use system fonts.`;
  return null;
}

/** Why the draft can't become a snapshot yet, or null when it can. */
export function checkDraft(draft: Draft): string | null {
  const problems: string[] = [];
  if (draft.requirements.length === 0 && draft.architecture.length === 0) problems.push("The draft has no documents.");
  const keys = new Set<string>();
  for (const d of items(draft)) {
    if (keys.has(d.key)) problems.push(`Two documents or wireframes share the key "${d.key}".`);
    keys.add(d.key);
  }
  const reqKeys = new Set(draft.requirements.map((r) => r.key));
  const archKeys = new Set(draft.architecture.map((a) => a.key));
  for (const doc of draft.architecture) {
    for (const s of doc.supports) if (!reqKeys.has(s)) problems.push(`Architecture document "${doc.key}" supports "${s}", which is not a requirements document in the draft.`);
    if (doc.parent && !archKeys.has(doc.parent)) problems.push(`Architecture document "${doc.key}" has parent "${doc.parent}", which is not an architecture document in the draft.`);
    if (doc.adrs.length === 0) problems.push(`Architecture document "${doc.key}" has no ADRs.`);
  }
  for (const doc of draft.requirements) {
    if (doc.requirements.length === 0) problems.push(`Requirements document "${doc.key}" has no requirements.`);
    for (const r of doc.requirements) if (r.criteria.length === 0) problems.push(`${r.id} in "${doc.key}" has no acceptance criteria.`);
  }
  for (const wf of draft.wireframes) {
    const doc = draft.requirements.find((d) => d.key === wf.requirementsKey);
    if (!doc) {
      problems.push(`Wireframe "${wf.key}" depicts "${wf.requirementsKey}", which is not a requirements document in the draft.`);
      continue;
    }
    const ids = new Set(doc.requirements.map((r) => r.id));
    const unknown = wf.covers.filter((id) => !ids.has(id));
    if (unknown.length) problems.push(`Wireframe "${wf.key}" covers ${unknown.join(", ")}, which "${doc.key}" doesn't have.`);
  }
  return problems.length ? problems.join("\n") : null;
}

export function takeSnapshot(base: Snapshot | undefined, draft: Draft, roundId: string, number: number, summary: string): Snapshot {
  const { changes, removed } = compare(base, draft);
  return {
    id: randomUUID(),
    number,
    roundId,
    createdAt: new Date().toISOString(),
    summary,
    requirements: structuredClone(draft.requirements),
    architecture: structuredClone(draft.architecture),
    wireframes: structuredClone(draft.wireframes),
    changes,
    removed,
  };
}
