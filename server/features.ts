import { headSnapshot, type FeatureSummary, type RelatedDoc, type Worksheet } from "../shared/model.ts";
import type { WorksheetStore } from "./store.ts";

/**
 * Each worksheet in a project folder is one feature of that project. A
 * feature sees the others through their latest snapshots: to reuse their
 * terms, avoid overlapping them, and link to their documents. A feature's
 * latest snapshot is the head of its main branch.
 */

export function featureSummary(ws: Worksheet): FeatureSummary {
  const snap = headSnapshot(ws);
  return {
    id: ws.id,
    title: ws.title,
    exportDir: ws.exportDir,
    ...(snap ? { summary: snap.summary } : {}),
    docs: [
      ...(snap?.requirements ?? []).map((d) => ({ key: d.key, title: d.title, kind: "requirements" as const })),
      ...(snap?.architecture ?? []).map((d) => ({ key: d.key, title: d.title, kind: "architecture" as const })),
    ],
  };
}

/** The other features in a worksheet's folder, by name. */
export async function otherFeatures(store: WorksheetStore, ws: Worksheet): Promise<FeatureSummary[]> {
  const list = await store.list(ws.folder);
  const others = await Promise.all(list.filter((s) => s.id !== ws.id).map((s) => store.get(s.id).catch(() => null)));
  return others
    .filter((w): w is Worksheet => !!w)
    .map(featureSummary)
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** Why some related documents can't be linked, or null when they all can. */
export function checkRelated(related: RelatedDoc[] | undefined, features: FeatureSummary[], selfId: string): string | null {
  const problems: string[] = [];
  for (const r of related ?? []) {
    if (r.feature === selfId) {
      problems.push(`"${r.key}" is in this feature: use supports or parent for documents of the same feature.`);
      continue;
    }
    const f = features.find((x) => x.id === r.feature);
    if (!f) problems.push(`There's no other feature with the id ${r.feature}.`);
    else if (!f.docs.some((d) => d.key === r.key)) problems.push(`Feature "${f.title}" has no document "${r.key}" in its latest snapshot.`);
  }
  return problems.length ? problems.join("\n") : null;
}

/** The other features as a section of the system prompt. */
export function featuresPrompt(features: FeatureSummary[]): string {
  if (!features.length) return "This is the project's only feature so far.";
  return features
    .map((f) =>
      [
        `- "${f.title}" (id ${f.id})${f.summary ? `: ${f.summary}` : ": no snapshot yet"}`,
        ...f.docs.map((d) => `  - ${d.kind} "${d.key}": ${d.title}`),
      ].join("\n"),
    )
    .join("\n");
}
