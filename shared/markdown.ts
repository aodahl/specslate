import type { ArchitectureDoc, RequirementsDoc, Term } from "./model.ts";

/** Documents as Markdown, for copying and exporting. */

function terms(list: Term[]): string {
  return list.length ? list.map((t) => `* **${t.term}**: ${t.definition}`).join("\n") : "_None yet._";
}

export function requirementsMarkdown(doc: RequirementsDoc): string {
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
  return ["## Overview", "", doc.overview, "", "## Terminology", "", terms(doc.terminology), "", "## Requirements", "", reqs, ""].join("\n");
}

/**
 * How an architecture document refers to another document by key: its title
 * by default, or a link when the documents are exported as files.
 */
export type DocRef = (key: string) => string;

export function architectureMarkdown(doc: ArchitectureDoc, ref: DocRef = (k) => k): string {
  const adrs = doc.adrs
    .map((a) =>
      [
        `### ${a.id}: ${a.title}`,
        "",
        `**Decision:** ${a.decision}`,
        ...(a.context ? ["", `**Context:** ${a.context}`] : []),
        ...(a.consequences ? ["", `**Consequences:** ${a.consequences}`] : []),
      ].join("\n"),
    )
    .join("\n\n");
  const relations = [
    ...(doc.parent ? [`**Part of:** ${ref(doc.parent)}`] : []),
    ...(doc.supports.length ? [`**Supports:** ${doc.supports.map(ref).join(", ")}`] : []),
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
