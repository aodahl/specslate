import { replacements, supersessions } from "./adr.ts";
import type { ArchitectureDoc, RelatedDoc, RequirementsDoc, Term } from "./model.ts";

/** Documents as Markdown, for copying and exporting. */

function terms(list: Term[]): string {
  return list.length ? list.map((t) => `* **${t.term}**: ${t.definition}`).join("\n") : "_None yet._";
}

/** How a document refers to a document in another feature: a name by default, or a link in an export. */
export type RelatedRef = (r: RelatedDoc) => string;

const plainRelated: RelatedRef = (r) => `${r.feature}/${r.key}`;

function relatedLine(list: RelatedDoc[] | undefined, ref: RelatedRef): string[] {
  return list?.length ? [`**Related:** ${list.map(ref).join(", ")}`] : [];
}

export function requirementsMarkdown(doc: RequirementsDoc, related: RelatedRef = plainRelated): string {
  const reqs = doc.requirements
    .map((r) =>
      [
        `### ${r.id}: ${r.name}`,
        "",
        `**User Story:** ${r.userStory}`,
        "",
        "**Acceptance Criteria:**",
        "",
        ...r.criteria.map((c) => `* **${c.id}:** ${c.text}`),
      ].join("\n"),
    )
    .join("\n\n");
  const rel = relatedLine(doc.related, related);
  return ["## Overview", "", doc.overview, "", ...(rel.length ? [...rel, ""] : []), "## Terminology", "", terms(doc.terminology), "", "## Requirements", "", reqs, ""].join("\n");
}

/**
 * How an architecture document refers to another document by key: its title
 * by default, or a link when the documents are exported as files.
 */
export type DocRef = (key: string) => string;

export function architectureMarkdown(doc: ArchitectureDoc, ref: DocRef = (k) => k, related: RelatedRef = plainRelated, docs = [doc]): string {
  const replaced = replacements(docs);
  const adrs = doc.adrs
    .map((a) =>
      [
        `### ${a.id}: ${a.title}`,
        "",
        ...(replaced.has(`${doc.key}/${a.id}`) ? [`**Superseded by** ${replaced.get(`${doc.key}/${a.id}`)}`, ""] : []),
        ...(a.supersedes?.length ? [`**Supersedes** ${supersessions(a).replaceAll("\n", "  \n")}`, ""] : []),
        `**Decision:** ${a.decision}`,
        ...(a.context ? ["", `**Context:** ${a.context}`] : []),
        ...(a.consequences ? ["", `**Consequences:** ${a.consequences}`] : []),
      ].join("\n"),
    )
    .join("\n\n");
  const relations = [
    ...(doc.parent ? [`**Part of:** ${ref(doc.parent)}`] : []),
    ...(doc.supports.length ? [`**Supports:** ${doc.supports.map(ref).join(", ")}`] : []),
    ...relatedLine(doc.related, related),
  ];
  return [
    "## Capability Summary",
    "",
    doc.capabilitySummary,
    "",
    ...(relations.length ? [relations.join("  \n"), ""] : []),
    "## Terminology",
    "",
    terms(doc.terminology),
    "",
    "## Architecture Decision Records",
    "",
    adrs,
    "",
  ].join("\n");
}
