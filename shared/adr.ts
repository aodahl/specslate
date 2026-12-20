import type { Adr, ArchitectureDoc } from "./model.ts";

export function supersessions(adr?: Adr): string {
  return (adr?.supersedes ?? []).map((s) => `${s.documentKey}/${s.adrId} — ${s.reason}`).join("\n");
}

/** Index the reverse links within this snapshot, including across documents. */
export function replacements(docs: ArchitectureDoc[]): Map<string, string> {
  const links = new Map<string, string>();
  for (const doc of docs) for (const a of doc.adrs) {
    for (const s of a.supersedes ?? []) links.set(`${s.documentKey}/${s.adrId}`, `${doc.key}/${a.id}`);
  }
  return links;
}

export function checkAdrs(docs: ArchitectureDoc[]): string | null {
  const ids = new Set<string>();
  const targets = new Set<string>();
  for (const doc of docs) for (const a of doc.adrs) {
    const id = `${doc.key}/${a.id}`;
    if (ids.has(id)) return `Duplicate ADR ${id}.`;
    ids.add(id);
    for (const s of a.supersedes ?? []) {
      const target = `${s.documentKey}/${s.adrId}`;
      if (!s.reason?.trim()) return `Explain the reason ${id} supersedes ${target}.`;
      if (targets.has(target)) return `${target} is superseded more than once. Resolve the competing decisions.`;
      targets.add(target);
    }
  }
  const links = replacements(docs);
  for (const target of targets) {
    if (!ids.has(target)) return `Keep the superseded ADR ${target} in the snapshot.`;
    const seen = new Set<string>();
    for (let id: string | undefined = target; id; id = links.get(id)) {
      if (seen.has(id)) return `Supersession cycle at ${id}.`;
      seen.add(id);
    }
  }
  return null;
}
