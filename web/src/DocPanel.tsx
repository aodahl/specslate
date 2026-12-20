import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { relatedName, type ArchitectureDoc, type FeatureSummary, type RelatedDoc, type RequirementsDoc, type Term, type Worksheet } from "../../shared/model.ts";
import { replacements, supersessions } from "../../shared/adr.ts";
import { architectureMarkdown, requirementsMarkdown } from "../../shared/markdown.ts";
import { architectureChanges, linksSentence, pair, requirementsChanges, type DocChange } from "../../shared/docDiff.ts";
import { diffWords } from "../../shared/textDiff.ts";
import { baseSnapshot } from "./changes.ts";

export interface OpenDoc {
  roundId: string;
  key: string;
}

/** Whether the document shows its changes: then every text is compared with its version in the snapshot before. */
const Showing = createContext(false);

/**
 * One document in full. With changes shown, like suggestions in a shared
 * document: inserted words underlined in green, deleted ones struck through
 * in red, a bar beside each changed block, and a list of the changes that
 * jumps to each one.
 */
export function DocPanel({
  worksheet,
  features,
  open,
  showChanges,
  onShowChanges,
  onClose,
}: {
  worksheet: Worksheet;
  features: FeatureSummary[];
  open: OpenDoc;
  showChanges: boolean;
  onShowChanges: (show: boolean) => void;
  onClose: () => void;
}) {
  const round = worksheet.rounds.find((r) => r.id === open.roundId);
  const snapshot = worksheet.snapshots.find((s) => s.id === round?.snapshotId);
  const source = snapshot ?? round?.draft;
  const req = source?.requirements.find((d) => d.key === open.key);
  const arch = source?.architecture.find((a) => a.key === open.key);
  const base = baseSnapshot(worksheet, open.roundId);
  const wasReq = base?.requirements.find((d) => d.key === open.key);
  const wasArch = base?.architecture.find((a) => a.key === open.key);
  const [copied, setCopied] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  const titles = new Map([...(source?.requirements ?? []), ...(source?.architecture ?? [])].map((d) => [d.key, d.title]));
  const title = (k: string) => titles.get(k) ?? k;
  const changes: DocChange[] = req && wasReq ? requirementsChanges(wasReq, req) : arch && wasArch ? architectureChanges(wasArch, arch, title) : [];
  const show = showChanges && changes.length > 0;

  // A newly opened document starts at the top.
  useEffect(() => {
    body.current?.scrollTo(0, 0);
  }, [open.roundId, open.key]);

  if (!req && !arch) return null;
  const doc = (req ?? arch)!;
  const named = (r: RelatedDoc) => relatedName(r, features);
  const markdown = req ? requirementsMarkdown(req, named) : architectureMarkdown(arch!, title, named, source?.architecture);
  const isNew = !!base && !wasReq && !wasArch;

  const jump = (anchor: string) => {
    const el = body.current?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor)}"]`);
    if (!el) return;
    for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("sg-flash");
    void el.offsetWidth;
    el.classList.add("sg-flash");
  };

  return (
    <div className="doc-panel" role="dialog" aria-label={doc.title}>
      <div className="doc-panel-head">
        <span className={`kind ${req ? "kind-req" : "kind-arch"}`}>{req ? "Requirements" : "Architecture"}</span>
        <span className="muted">{snapshot ? `Snapshot ${snapshot.number}` : "Draft"}</span>
        <span className="grow" />
        {changes.length > 0 && (
          <button
            className={`small ${showChanges ? "" : "secondary"}`}
            aria-pressed={showChanges}
            onClick={() => onShowChanges(!showChanges)}
            title={`${showChanges ? "Hide" : "Show"} what changed since snapshot ${base!.number}`}
          >
            {showChanges ? "Hide changes" : `Show changes (${changes.length})`}
          </button>
        )}
        <button
          className="secondary small"
          onClick={() => {
            void navigator.clipboard.writeText(`# ${doc.title}\n\n${markdown}`);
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
      <div className="doc-panel-body" ref={body}>
        {base && !isNew && changes.length === 0 && <p className="sg-note muted">No changes since snapshot {base.number}.</p>}
        {isNew && <p className="sg-note sg-note-new">New in this {snapshot ? "snapshot" : "draft"}: there is nothing earlier to compare it with.</p>}
        {show && <ChangeList changes={changes} since={base!.number} onJump={jump} />}
        <Showing.Provider value={show}>
          {req ? <RequirementsView doc={req} was={wasReq} /> : <ArchitectureView replaced={replacements(source!.architecture)} doc={arch!} was={wasArch} title={title} />}
        </Showing.Provider>
        <Related list={doc.related} name={named} />
      </div>
    </div>
  );
}

const KIND_LABEL = { replace: "Replace", add: "Add", delete: "Delete" } as const;

function clip(s: string, max = 140): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** The changes as cards, like a shared document's suggestions: each says what it does and jumps to it. */
function ChangeList({ changes, since, onJump }: { changes: DocChange[]; since: number; onJump: (anchor: string) => void }) {
  return (
    <details className="sg-list" open>
      <summary>
        {changes.length} change{changes.length === 1 ? "" : "s"} since snapshot {since}
      </summary>
      <ol>
        {changes.map((c, i) => (
          <li key={i}>
            <button className={`sg-card sg-card-${c.kind}`} onClick={() => onJump(c.anchor)} title="Show this change in the document">
              <span className="sg-card-head">
                <b>{KIND_LABEL[c.kind]}</b> <span className="muted">· {c.where}</span>
              </span>
              <span className="sg-card-text">
                {c.kind === "replace" ? (
                  <>
                    <del>{clip(c.removed!)}</del> with <ins>{clip(c.added!)}</ins>
                  </>
                ) : c.kind === "add" ? (
                  <ins>{clip(c.added!)}</ins>
                ) : (
                  <del>{clip(c.removed!)}</del>
                )}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </details>
  );
}

/** A text, with its changes marked when they are shown and there is an earlier version. */
function T({ was, now, anchor }: { was?: string; now: string; anchor?: string }) {
  const show = useContext(Showing);
  if (!show || was === undefined || was === now) return <span data-anchor={anchor}>{now}</span>;
  return (
    <span data-anchor={anchor} className="sg-text">
      {diffWords(was, now).map((p, i) =>
        p.op === "eq" ? (
          <span key={i}>{p.text}</span>
        ) : p.op === "ins" ? (
          <ins key={i} className="sg-ins" title="Added">
            {p.text}
          </ins>
        ) : (
          <del key={i} className="sg-del" title="Deleted">
            {p.text}
          </del>
        ),
      )}
    </span>
  );
}

type BlockState = "added" | "removed" | "changed" | undefined;

/** How an item compares: new, removed, or changed. Nothing when changes aren't shown. */
function stateOf<T>(show: boolean, was: T | undefined, now: T | undefined, hasBase: boolean): BlockState {
  if (!show || !hasBase) return undefined;
  if (!was) return "added";
  if (!now) return "removed";
  return JSON.stringify(was) === JSON.stringify(now) ? undefined : "changed";
}

/** A block (a requirement, criterion, term or ADR), with a bar beside it when it changed. */
function Block({ as: Tag = "div", state, anchor, className = "", children, ...rest }: { as?: "div" | "li" | "details"; state: BlockState; anchor?: string; className?: string; children: ReactNode; open?: boolean }) {
  return (
    <Tag className={`${className} ${state ? `sg-block sg-block-${state}` : ""}`} data-anchor={anchor} title={state === "added" ? "Added" : state === "removed" ? "Deleted" : undefined} {...rest}>
      {children}
    </Tag>
  );
}

function Terms({ terms, was, hasBase }: { terms: Term[]; was?: Term[]; hasBase: boolean }) {
  const show = useContext(Showing);
  const items = show && hasBase ? pair(was, terms, (t) => t.term) : terms.map((t) => ({ id: t.term, after: t, before: undefined as Term | undefined }));
  if (!items.length) return null;
  return (
    <>
      <h3>Terminology</h3>
      <dl className="terms">
        {items.map((p) => {
          const t = (p.after ?? p.before)!;
          const state = stateOf(show, p.before, p.after, hasBase);
          return (
            <Block key={p.id} state={state} anchor={`term:${p.id}`}>
              <dt>{t.term}</dt>
              <dd>{state === "changed" ? <T was={p.before!.definition} now={p.after!.definition} /> : t.definition}</dd>
            </Block>
          );
        })}
      </dl>
    </>
  );
}

function Paragraphs({ was, now, anchor }: { was?: string; now: string; anchor: string }) {
  const show = useContext(Showing);
  if (show && was !== undefined && was !== now) {
    return (
      <p className="pre-line sg-block sg-block-changed">
        <T was={was} now={now} anchor={anchor} />
      </p>
    );
  }
  return (
    <div data-anchor={anchor}>
      {now.split(/\n\n+/).map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

function RequirementsView({ doc, was }: { doc: RequirementsDoc; was?: RequirementsDoc }) {
  const show = useContext(Showing);
  const hasBase = !!was;
  const reqs = show && was ? pair(was.requirements, doc.requirements, (r) => r.id) : doc.requirements.map((r) => ({ id: r.id, after: r, before: undefined }));
  return (
    <article>
      <h2>
        <T was={was?.title} now={doc.title} anchor="title" />
      </h2>
      <h3>Overview</h3>
      <Paragraphs was={was?.overview} now={doc.overview} anchor="overview" />
      <Terms terms={doc.terminology} was={was?.terminology} hasBase={hasBase} />
      <h3>Requirements</h3>
      {reqs.map((p) => {
        const r = (p.after ?? p.before)!;
        const state = stateOf(show, p.before, p.after, hasBase);
        const both = state === "changed";
        const criteria = both ? pair(p.before!.criteria, p.after!.criteria, (c) => c.id) : r.criteria.map((c) => ({ id: c.id, after: c, before: undefined }));
        return (
          <Block as="details" key={p.id} className="req" state={state} anchor={`req:${p.id}`} open={doc.requirements.length <= 3 || !!state}>
            <summary>
              <b>{r.id}</b>: {both ? <T was={p.before!.name} now={p.after!.name} anchor={`req:${p.id}:name`} /> : r.name}
            </summary>
            <p>
              <b>User Story:</b> {both ? <T was={p.before!.userStory} now={p.after!.userStory} anchor={`req:${p.id}:story`} /> : r.userStory}
            </p>
            <ul className="criteria">
              {criteria.map((c) => {
                const crit = (c.after ?? c.before)!;
                const cs = both ? stateOf(show, c.before, c.after, true) : undefined;
                return (
                  <Block as="li" key={c.id} state={cs} anchor={`ac:${c.id}`}>
                    <b>{c.id}:</b> {cs === "changed" ? <T was={c.before!.text} now={c.after!.text} /> : crit.text}
                  </Block>
                );
              })}
            </ul>
          </Block>
        );
      })}
    </article>
  );
}

function ArchitectureView({ doc, was, title, replaced }: { replaced: Map<string, string>; doc: ArchitectureDoc; was?: ArchitectureDoc; title: (key: string) => string }) {
  const show = useContext(Showing);
  const hasBase = !!was;
  const adrs = show && was ? pair(was.adrs, doc.adrs, (a) => a.id) : doc.adrs.map((a) => ({ id: a.id, after: a, before: undefined }));
  const links = linksSentence(doc, title);
  const wasLinks = was && linksSentence(was, title);
  return (
    <article>
      <h2>
        <T was={was?.title} now={doc.title} anchor="title" />
      </h2>
      <h3>Capability Summary</h3>
      <p>
        <T was={was?.capabilitySummary} now={doc.capabilitySummary} anchor="summary" />
      </p>
      {(links || (show && wasLinks)) && (
        <p className="muted">
          <T was={wasLinks} now={links} anchor="links" />
        </p>
      )}
      <Terms terms={doc.terminology} was={was?.terminology} hasBase={hasBase} />
      <h3>Architecture Decision Records</h3>
      {adrs.map((p) => {
        const a = (p.after ?? p.before)!;
        const state = stateOf(show, p.before, p.after, hasBase);
        const both = state === "changed";
        const successor = replaced.get(`${doc.key}/${a.id}`);
        const field = (name: "decision" | "context" | "consequences", label: string) => {
          const now = p.after?.[name] ?? "";
          const before = both ? (p.before![name] ?? "") : undefined;
          if (!now && !(both && before)) return null;
          return (
            <p>
              <b>{label}:</b> {both ? <T was={before} now={now} anchor={`adr:${p.id}:${name}`} /> : (a[name] ?? "")}
            </p>
          );
        };
        return (
          <Block as="details" key={p.id} className="req" state={state} anchor={`adr:${p.id}`} open={doc.adrs.length <= 3 || !!state}>
            <summary>
              <b>{a.id}</b>: {both ? <T was={p.before!.title} now={p.after!.title} anchor={`adr:${p.id}:title`} /> : a.title}
              {successor && <span className="muted"> · Superseded by {successor}</span>}
            </summary>
            {(supersessions(a) || (both && supersessions(p.before))) && (
              <p style={{ whiteSpace: "pre-line" }}><b>Supersedes </b>
                {both ? <T was={supersessions(p.before)} now={supersessions(a)} anchor={`adr:${p.id}:supersedes`} /> : supersessions(a)}
              </p>
            )}
            {field("decision", "Decision")}
            {field("context", "Context")}
            {field("consequences", "Consequences")}
          </Block>
        );
      })}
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
