import type { ArchitectureDoc, RequirementsDoc, Snapshot, TextEdit } from "./model.ts";

type Document = RequirementsDoc | ArchitectureDoc;

// Positions are stable because a draft is bound to an immutable snapshot.
// Only these setters can modify a document, even for requests outside the UI.
export function textFields(doc: Document) {
  const fields: { id: string; label: string; value: string; optional: boolean; set: (text: string) => void }[] = [];
  function add(id: string, label: string, value: string | undefined, set: (text: string) => void, optional = false) {
    fields.push({ id, label, value: value ?? "", set, optional });
  }
  add("title", "Document title", doc.title, v => doc.title = v);
  if ("overview" in doc) add("overview", "Overview", doc.overview, v => doc.overview = v);
  else add("summary", "Capability summary", doc.capabilitySummary, v => doc.capabilitySummary = v);
  doc.terminology.forEach((t, i) => {
    add(`term.${i}`, `Term ${i + 1}`, t.term, v => t.term = v);
    add(`definition.${i}`, `Definition ${i + 1}`, t.definition, v => t.definition = v);
  });
  if ("requirements" in doc) doc.requirements.forEach((r, i) => {
    add(`name.${i}`, r.id + " · Name", r.name, v => r.name = v);
    add(`story.${i}`, r.id + " · User story", r.userStory, v => r.userStory = v);
    r.criteria.forEach((c, j) => add(`criterion.${i}.${j}`, c.id, c.text, v => c.text = v));
  });
  else doc.adrs.forEach((a, i) => {
    add(`title.${i}`, a.id + " · Title", a.title, v => a.title = v);
    add(`decision.${i}`, a.id + " · Decision", a.decision, v => a.decision = v);
    add(`context.${i}`, a.id + " · Context", a.context, v => a.context = v || undefined, true);
    add(`consequences.${i}`, a.id + " · Consequences", a.consequences, v => a.consequences = v || undefined, true);
    a.supersedes?.forEach((s, j) => add(`reason.${i}.${j}`, a.id + " · Reason for replacing " + s.adrId, s.reason, v => s.reason = v));
  });
  return fields;
}

export function applyEdits(base: Snapshot, edits: TextEdit[], final = false) {
  const requirements = structuredClone(base.requirements);
  const architecture = structuredClone(base.architecture);
  const docs = new Map([...requirements, ...architecture].map(d => [d.key, new Map(textFields(d).map(f => [f.id, f]))]));
  const changes: TextEdit[] = [];
  for (const { key, field, value } of edits) {
    const fields = docs.get(key);
    const f = fields?.get(field);
    if (!f || typeof value !== "string") throw new Error("Invalid or duplicate text field.");
    fields!.delete(field);
    if (value === f.value) continue;
    if (final && !f.optional && !value.trim()) throw new Error(`Enter text for ${key} · ${f.label} before taking a snapshot.`);
    f.set(value);
    changes.push({ key, field, value });
  }
  return { contents: { requirements, architecture, wireframes: base.wireframes }, changes };
}

export function editSummary(edits: TextEdit[]) {
  const count = new Set(edits.map(e => e.key)).size;
  return `Edited ${edits.length} field${edits.length === 1 ? "" : "s"} in ${count} document${count === 1 ? "" : "s"}`;
}

export type DraftAction = { branchId: string; baseSnapshotId: string; revision: string | null } & (
  | { action: "save"; edits: TextEdit[] }
  | { action: "discard" }
  | { action: "snapshot"; summary?: string; small?: boolean }
);
