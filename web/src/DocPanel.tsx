import { useState } from "react";
import { relatedName, type ArchitectureDoc, type FeatureSummary, type RelatedDoc, type RequirementsDoc, type Term, type Worksheet } from "../../shared/model.ts";
import { architectureMarkdown, requirementsMarkdown } from "../../shared/markdown.ts";

export interface OpenDoc {
  roundId: string;
  key: string;
}

/** One document in full. */
export function DocPanel({ worksheet, features, open, onClose }: { worksheet: Worksheet; features: FeatureSummary[]; open: OpenDoc; onClose: () => void }) {
  const round = worksheet.rounds.find((r) => r.id === open.roundId);
  const snapshot = worksheet.snapshots.find((s) => s.id === round?.snapshotId);
  const source = snapshot ?? round?.draft;
  const req = source?.requirements.find((d) => d.key === open.key);
  const arch = source?.architecture.find((a) => a.key === open.key);
  const [copied, setCopied] = useState(false);
  if (!req && !arch) return null;

  const titles = new Map([...(source?.requirements ?? []), ...(source?.architecture ?? [])].map((d) => [d.key, d.title]));
  const named = (r: RelatedDoc) => relatedName(r, features);
  const markdown = req ? requirementsMarkdown(req, named) : architectureMarkdown(arch!, (k) => titles.get(k) ?? k, named);

  return (
    <div className="doc-panel" role="dialog" aria-label={(req ?? arch)!.title}>
      <div className="doc-panel-head">
        <span className={`kind ${req ? "kind-req" : "kind-arch"}`}>{req ? "Requirements" : "Architecture"}</span>
        <span className="muted">{snapshot ? `Snapshot ${snapshot.number}` : "Draft"}</span>
        <span className="grow" />
        <button
          className="secondary small"
          onClick={() => {
            void navigator.clipboard.writeText(`# ${(req ?? arch)!.title}\n\n${markdown}`);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? "Copied" : "Copy Markdown"}
        </button>
        <button className="secondary small" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="doc-panel-body">
        {req ? <RequirementsView doc={req} /> : <ArchitectureView doc={arch!} titles={titles} />}
        <Related list={(req ?? arch)!.related} name={named} />
      </div>
    </div>
  );
}

function Terms({ terms }: { terms: Term[] }) {
  if (!terms.length) return null;
  return (
    <>
      <h3>Terminology</h3>
      <dl className="terms">
        {terms.map((t) => (
          <div key={t.term}>
            <dt>{t.term}</dt>
            <dd>{t.definition}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function RequirementsView({ doc }: { doc: RequirementsDoc }) {
  return (
    <article>
      <h2>{doc.title}</h2>
      <h3>Overview</h3>
      {doc.overview.split(/\n\n+/).map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      <Terms terms={doc.terminology} />
      <h3>Requirements</h3>
      {doc.requirements.map((r) => (
        <details key={r.id} className="req" open={doc.requirements.length <= 3}>
          <summary>
            <b>{r.id}</b>: {r.name}
          </summary>
          <p>
            <b>User Story:</b> {r.userStory}
          </p>
          <ul className="criteria">
            {r.criteria.map((c) => (
              <li key={c.id}>
                <b>{c.id}:</b> {c.text}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </article>
  );
}

function ArchitectureView({ doc, titles }: { doc: ArchitectureDoc; titles: Map<string, string> }) {
  return (
    <article>
      <h2>{doc.title}</h2>
      <h3>Capability Summary</h3>
      <p>{doc.capabilitySummary}</p>
      {(doc.supports.length > 0 || doc.parent) && (
        <p className="muted">
          {doc.parent && <>Part of {titles.get(doc.parent) ?? doc.parent}. </>}
          {doc.supports.length > 0 && <>Supports {doc.supports.map((k) => titles.get(k) ?? k).join(", ")}.</>}
        </p>
      )}
      <Terms terms={doc.terminology} />
      <h3>Architecture Decision Records</h3>
      {doc.adrs.map((a) => (
        <details key={a.id} className="req" open={doc.adrs.length <= 3}>
          <summary>
            <b>{a.id}</b>: {a.title}
          </summary>
          <p>
            <b>Decision:</b> {a.decision}
          </p>
          {a.context && (
            <p>
              <b>Context:</b> {a.context}
            </p>
          )}
          {a.consequences && (
            <p>
              <b>Consequences:</b> {a.consequences}
            </p>
          )}
        </details>
      ))}
    </article>
  );
}

/** Documents in other features of the project that this one relates to. */
function Related({ list, name }: { list?: RelatedDoc[]; name: (r: RelatedDoc) => string }) {
  if (!list?.length) return null;
  return (
    <>
      <h3>Related features</h3>
      <ul>
        {list.map((r) => (
          <li key={`${r.feature}/${r.key}`}>{name(r)}</li>
        ))}
      </ul>
    </>
  );
}
