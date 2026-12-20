import { ChangeKind, type ArchitectureDoc, type RequirementsDoc, type Wireframe } from "./model.ts";

/** A set of documents and wireframes: a snapshot, or a round's draft. */
export interface Contents {
  requirements: RequirementsDoc[];
  architecture: ArchitectureDoc[];
  wireframes: Wireframe[];
}

type Item = RequirementsDoc | ArchitectureDoc | Wireframe;

function items(c: Contents): Item[] {
  return [...c.requirements, ...c.architecture, ...c.wireframes];
}

/** How each item compares with the base, and which base items are gone. */
export function compare(base: Contents | undefined, now: Contents): { changes: Record<string, ChangeKind>; removed: string[] } {
  const before = new Map<string, string>();
  if (base) for (const d of items(base)) before.set(d.key, JSON.stringify(d));
  const changes: Record<string, ChangeKind> = {};
  const seen = new Set<string>();
  for (const d of items(now)) {
    seen.add(d.key);
    const was = before.get(d.key);
    changes[d.key] = was === undefined ? ChangeKind.Added : was === JSON.stringify(d) ? ChangeKind.Unchanged : ChangeKind.Changed;
  }
  return { changes, removed: [...before.keys()].filter((k) => !seen.has(k)) };
}

/** The IDs inside a document or wireframe that give it its shape: requirements, criteria, ADRs, what a wireframe covers. */
function shape(item: Item): string[] {
  if ("requirements" in item) return item.requirements.flatMap((r) => [r.id, ...r.criteria.map((c) => c.id)]);
  if ("adrs" in item) return [...item.adrs.flatMap((a) => [a.id, ...(a.supersedes ?? []).map((s) => `${a.id} supersedes ${s.documentKey}/${s.adrId}`)]), ...item.supports.map((k) => `supports ${k}`), ...(item.parent ? [`parent ${item.parent}`] : [])];
  return [`depicts ${item.requirementsKey}`, ...item.covers];
}

/**
 * What a change adds or removes: documents, wireframes, requirements,
 * acceptance criteria or ADRs. Empty when it only rewords what is there,
 * which is what a small change may do.
 */
export function structuralChanges(base: Contents, now: Contents): string[] {
  const before = new Map(items(base).map((d) => [d.key, d]));
  const after = new Map(items(now).map((d) => [d.key, d]));
  const out: string[] = [];
  for (const key of after.keys()) if (!before.has(key)) out.push(`adds "${key}"`);
  for (const key of before.keys()) if (!after.has(key)) out.push(`removes "${key}"`);
  for (const [key, d] of after) {
    const was = before.get(key);
    if (!was) continue;
    const a = new Set(shape(was));
    const b = new Set(shape(d));
    const added = [...b].filter((x) => !a.has(x));
    const gone = [...a].filter((x) => !b.has(x));
    if (added.length) out.push(`adds ${added.join(", ")} to "${key}"`);
    if (gone.length) out.push(`removes ${gone.join(", ")} from "${key}"`);
  }
  return out;
}
