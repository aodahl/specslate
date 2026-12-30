import { ArtifactGeneration } from "./Generation.tsx";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Editable, EditingContext, type FieldSession } from "./InlineEdit.tsx";
import { api } from "./api.ts";
import { applyEdits, textFields } from "../../shared/manual.ts";
import { branchRound, isOpen, type Branch, relatedName, type ArchitectureDoc, type FeatureSummary, type RelatedDoc, type RequirementsDoc, type Term, type Worksheet } from "../../shared/model.ts";
import { replacements, supersessions } from "../../shared/adr.ts";
import { architectureMarkdown, requirementsMarkdown } from "../../shared/markdown.ts";
import { architectureChanges, linksSentence, pair, requirementsChanges, type DocChange } from "../../shared/docDiff.ts";
import { diffWords } from "../../shared/textDiff.ts";
import { baseSnapshot } from "./changes.ts";

export interface OpenDoc {
  roundId: string;
  key: string;
  expanded?: boolean;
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
  onExpand,
  onClose,
  branch,
  onBranch,
  pending,
  onPending,
}: {
  worksheet: Worksheet;
  features: FeatureSummary[];
  open: OpenDoc;
  showChanges: boolean;
  onShowChanges: (show: boolean) => void;
  onExpand: (expanded: boolean) => void;
  onClose: () => void;
  branch?: Branch;
  onBranch: () => void;
  pending: boolean;
  onPending: (saving: boolean) => void;
}) {
  const round = worksheet.rounds.find((r) => r.id === open.roundId);
  const snapshot = worksheet.snapshots.find((s) => s.id === round?.snapshotId);
  const [original, setOriginal] = useState(false);
  const switchField = useRef<((field: string) => void) | null>(null);
  const [session, setSession] = useState<FieldSession>();
  const [revertError, setRevertError] = useState("");
  // Freeze the surrounding comparison while typing. In particular, a term
  // rename must not remount the input when its new name arrives over SSE.
  const draft = (session?.branch ?? branch)?.workingDraft;
  const working = snapshot && draft && !original ? applyEdits(snapshot, draft.edits).contents : undefined;
  const source = working ?? snapshot ?? round?.draft;
  const req = source?.requirements.find((d) => d.key === open.key);
  const arch = source?.architecture.find((a) => a.key === open.key);
  const base = working ? snapshot : baseSnapshot(worksheet, open.roundId);
  const wasReq = base?.requirements.find((d) => d.key === open.key);
  const wasArch = base?.architecture.find((a) => a.key === open.key);
  const [copied, setCopied] = useState(false);
  const expanded = open.expanded ?? false;
  const panel = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);

  const titles = new Map([...(source?.requirements ?? []), ...(source?.architecture ?? [])].map((d) => [d.key, d.title]));
  const title = (k: string) => titles.get(k) ?? k;
  const changes: DocChange[] = req && wasReq ? requirementsChanges(wasReq, req) : arch && wasArch ? architectureChanges(wasArch, arch, title) : [];
  const show = showChanges && changes.length > 0;

  // A newly opened document starts at the top.
  useEffect(() => {
    body.current?.scrollTo(0, 0);
  }, [open.roundId, open.key]);

  // Keep the same document mounted so open sections survive a layout change.
  const available = !!(req || arch);
  useLayoutEffect(() => {
    const dialog = panel.current;
    if (!dialog) return;
    if (expanded) dialog.showModal();
    else dialog.show();
    return () => dialog.close();
  }, [expanded, available]);

  if (!req && !arch) return null;
  const doc = (req ?? arch)!;
  const originalDoc = snapshot && [...snapshot.requirements, ...snapshot.architecture].find(d => d.key === doc.key);
  const editing = snapshot && originalDoc && branch && !original && (session || !isOpen(branchRound(worksheet, branch.id))) ? {
    ws: worksheet, snapshot, docKey: doc.key, session,
    fields: new Map(textFields(originalDoc).map(f => [f.id, f])),
    switchField,
    start: (field: string) => {
      if (switchField.current) switchField.current(field);
      else if (!pending) setSession({ branch, field });
    },
    finish: setSession,
    pending: onPending,
  } : null;
  async function revertDocument() {
    if (!draft || !branch || !confirm("Revert all edits to this document?")) return;
    setRevertError("");
    onPending(true);
    try {
      await api.draft(worksheet, { action: "save", branchId: branch.id, baseSnapshotId: draft.baseSnapshotId,
        revision: draft.revision, edits: draft.edits.filter(e => e.key !== doc.key) });
    } catch (e) { setRevertError((e as Error).message); }
    finally { onPending(false); }
  }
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
    <dialog
      ref={panel}
      className="doc-panel"
      aria-label={doc.title}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
      onClick={(event) => {
        if (pending || !expanded || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
      }}
    >
      <div className="doc-panel-head">
        <span className={`kind ${req ? "kind-req" : "kind-arch"}`}>{req ? "Requirements" : "Architecture"}</span>
        <span className="muted">{working ? "Draft · " + branch!.name : snapshot ? `Snapshot ${snapshot.number}` : "Draft"}</span>
        <ArtifactGeneration ws={worksheet} roundId={open.roundId} item={open.key} />
        <span className="grow" />
        <button className="secondary small" onClick={() => onExpand(!expanded)}>
          {expanded ? "Side panel" : "Expand"}
        </button>
        {snapshot && !branch && <button className="small" onClick={onBranch}>Branch &amp; edit</button>}
        {draft && !session && <button className="secondary small" disabled={pending} onClick={() => setOriginal(!original)}>{original ? "View draft" : "View snapshot"}</button>}
        {working && !session && draft?.edits.some(e => e.key === doc.key) &&
          <button className="secondary small" disabled={pending} onClick={revertDocument}>Revert document</button>}
        {changes.length > 0 && (
          <button
            className={`small ${showChanges ? "" : "secondary"}`}
            disabled={!!session}
            aria-pressed={showChanges}
            onClick={() => onShowChanges(!showChanges)}
            title={`${showChanges ? "Hide" : "Show"} what changed since snapshot ${base!.number}`}
          >
            {showChanges ? "Hide changes" : `Show changes (${changes.length})`}
          </button>
        )}
        <button
          className="secondary small"
          disabled={!!session}
          onClick={() => {
            void navigator.clipboard.writeText(`# ${doc.title}\n\n${markdown}`);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? "Copied" : "Copy Markdown"}
        </button>
        <button className="secondary small" disabled={pending} onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="doc-panel-body" ref={body}>
        {revertError && <p className="error" role="alert">{revertError}</p>}
        {base && !isNew && changes.length === 0 && <p className="sg-note muted">No changes since snapshot {base.number}.</p>}
        {isNew && <p className="sg-note sg-note-new">New in this {snapshot ? "snapshot" : "draft"}: there is nothing earlier to compare it with.</p>}
        {show && <ChangeList changes={changes} since={base!.number} onJump={jump} />}
        <EditingContext.Provider value={editing}>
          <Showing.Provider value={show}>
            {req ? <RequirementsView doc={req} was={wasReq} /> : <ArchitectureView replaced={replacements(source!.architecture)} doc={arch!} was={wasArch} title={title} />}
          </Showing.Provider>
        </EditingContext.Provider>
        <Related list={doc.related} name={named} />
      </div>
    </dialog>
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
          const i = terms.indexOf(t);
          const state = stateOf(show, p.before, p.after, hasBase);
          return (
            <Block key={p.id} state={state} anchor={`term:${p.id}`}>
              <dt><Editable id={`term.${i}`}>{t.term}</Editable></dt>
              <dd><Editable id={`definition.${i}`}>{state === "changed" ? <T was={p.before!.definition} now={p.after!.definition} /> : t.definition}</Editable></dd>
            </Block>
          );
        })}
      </dl>
    </>
  );
}

function Paragraphs({ was, now, anchor }: { was?: string; now: string; anchor: string }) {
  const show = useContext(Showing);
  return (
    <p className={show && was !== undefined && was !== now ? "pre-line sg-block sg-block-changed" : "pre-line"}>
      <Editable id="overview"><T was={was} now={now} anchor={anchor} /></Editable>
    </p>
  );
}

function RequirementsView({ doc, was }: { doc: RequirementsDoc; was?: RequirementsDoc }) {
  const show = useContext(Showing);
  const hasBase = !!was;
  const reqs = show && was ? pair(was.requirements, doc.requirements, (r) => r.id) : doc.requirements.map((r) => ({ id: r.id, after: r, before: undefined }));
  return (
    <article>
      <h2>
        <Editable id="title"><T was={was?.title} now={doc.title} anchor="title" /></Editable>
      </h2>
      <h3>Overview</h3>
      <Paragraphs was={was?.overview} now={doc.overview} anchor="overview" />
      <Terms terms={doc.terminology} was={was?.terminology} hasBase={hasBase} />
      <h3>Requirements</h3>
      {reqs.map((p) => {
        const r = (p.after ?? p.before)!;
        const i = doc.requirements.indexOf(r);
        const state = stateOf(show, p.before, p.after, hasBase);
        const both = state === "changed";
        const criteria = both ? pair(p.before!.criteria, p.after!.criteria, (c) => c.id) : r.criteria.map((c) => ({ id: c.id, after: c, before: undefined }));
        return (
          <Block as="details" key={p.id} className="req" state={state} anchor={`req:${p.id}`} open={doc.requirements.length <= 3 || !!state}>
            <summary>
              <b>{r.id}</b>: <Editable id={`name.${i}`}>{both ? <T was={p.before!.name} now={p.after!.name} anchor={`req:${p.id}:name`} /> : r.name}</Editable>
            </summary>
            <p>
              <b>User Story:</b> <Editable id={`story.${i}`}>{both ? <T was={p.before!.userStory} now={p.after!.userStory} anchor={`req:${p.id}:story`} /> : r.userStory}</Editable>
            </p>
            <ul className="criteria">
              {criteria.map((c) => {
                const crit = (c.after ?? c.before)!;
                const cs = both ? stateOf(show, c.before, c.after, true) : undefined;
                return (
                  <Block as="li" key={c.id} state={cs} anchor={`ac:${c.id}`}>
                    <b>{c.id}:</b> <Editable id={`criterion.${i}.${r.criteria.indexOf(crit)}`}>{cs === "changed" ? <T was={c.before!.text} now={c.after!.text} /> : crit.text}</Editable>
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
  const editing = useContext(EditingContext);
  const adrs = show && was ? pair(was.adrs, doc.adrs, (a) => a.id) : doc.adrs.map((a) => ({ id: a.id, after: a, before: undefined }));
  const links = linksSentence(doc, title);
  const wasLinks = was && linksSentence(was, title);
  return (
    <article>
      <h2>
        <Editable id="title"><T was={was?.title} now={doc.title} anchor="title" /></Editable>
      </h2>
      <h3>Capability Summary</h3>
      <p>
        <Editable id="summary"><T was={was?.capabilitySummary} now={doc.capabilitySummary} anchor="summary" /></Editable>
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
        const i = doc.adrs.indexOf(a);
        const state = stateOf(show, p.before, p.after, hasBase);
        const both = state === "changed";
        const successor = replaced.get(`${doc.key}/${a.id}`);
        const field = (name: "decision" | "context" | "consequences", label: string) => {
          const now = a[name] ?? "";
          const before = both ? (p.before![name] ?? "") : undefined;
          if (!now && !(both && before) && !(editing && p.after)) return null;
          return (
            <p>
              <b>{label}:</b> <Editable id={`${name}.${i}`}>
                {now || before ? <T was={before} now={now} anchor={`adr:${p.id}:${name}`} /> : <span className="muted">Add {label.toLowerCase()}</span>}
              </Editable>
            </p>
          );
        };
        return (
          <Block as="details" key={p.id} className="req" state={state} anchor={`adr:${p.id}`} open={doc.adrs.length <= 3 || !!state}>
            <summary>
              <b>{a.id}</b>: <Editable id={`title.${i}`}>{both ? <T was={p.before!.title} now={p.after!.title} anchor={`adr:${p.id}:title`} /> : a.title}</Editable>
              {successor && <span className="muted"> · Superseded by {successor}</span>}
            </summary>
            {(supersessions(a) || (both && supersessions(p.before))) && (
              <p className="pre-line" data-anchor={`adr:${p.id}:supersedes`}><b>Supersedes </b>
                {both && p.before!.supersedes?.filter(old => !a.supersedes?.some(s => s.documentKey === old.documentKey && s.adrId === old.adrId))
                  .map(old => <del className="sg-del" key={old.documentKey + old.adrId}>{old.documentKey}/{old.adrId} — {old.reason}<br /></del>)}
                {a.supersedes?.map((s, j) => {
                  const old = p.before?.supersedes?.find(x => x.documentKey === s.documentKey && x.adrId === s.adrId);
                  return <span key={j}>{j > 0 && <br />}{s.documentKey}/{s.adrId} — <Editable id={`reason.${i}.${j}`}>
                    <T was={both ? old?.reason ?? "" : undefined} now={s.reason} />
                  </Editable></span>;
                })}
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
