import { checkAdrs } from "../shared/adr.ts";
import { randomUUID } from "node:crypto";
import type { Snapshot } from "../shared/model.ts";
import { compare, type Contents } from "../shared/diff.ts";

export { compare };

/** A round's documents and wireframes while the agent writes them. */
export type Draft = Contents;

/** The largest wireframe the worksheet keeps, in characters of HTML. */
export const MAX_WIREFRAME_CHARS = 250_000;

/** A round's starting draft: a copy of the snapshot it builds on, or nothing. */
export function draftFrom(base: Snapshot | undefined): Draft {
  return base
    ? structuredClone({ requirements: base.requirements, architecture: base.architecture, wireframes: base.wireframes })
    : { requirements: [], architecture: [], wireframes: [] };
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

function items(d: Draft) {
  return [...d.requirements, ...d.architecture, ...d.wireframes];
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
  const problem = checkAdrs(draft.architecture);
  if (problem) problems.push(problem);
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

export interface SnapshotInfo {
  roundId: string;
  branchId: string;
  /** The snapshot the round started from, then for a merge the head merged in. */
  parents: string[];
  number: number;
  summary: string;
  theme?: string;
  small?: boolean;
  smallLabel?: string;
}

export function takeSnapshot(base: Snapshot | undefined, draft: Draft, info: SnapshotInfo): Snapshot {
  const { changes, removed } = compare(base, draft);
  const { small, smallLabel, theme, ...rest } = info;
  return {
    id: randomUUID(),
    ...rest,
    createdAt: new Date().toISOString(),
    ...(small ? { small, smallLabel } : {}),
    ...(theme ? { theme } : {}),
    requirements: structuredClone(draft.requirements),
    architecture: structuredClone(draft.architecture),
    wireframes: structuredClone(draft.wireframes),
    changes,
    removed,
  };
}
