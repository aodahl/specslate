import { Generation, ArtifactGeneration } from "./Generation.tsx";
import { createContext, useContext, useState } from "react";
import { BaseEdge, EdgeLabelRenderer, Handle, Position, type Edge, type EdgeProps, type NodeProps } from "@xyflow/react";
import { ChangeKind, DecisionSource, MAIN_BRANCH, RoundStatus, type Worksheet } from "../../shared/model.ts";
import { sheetPath, type WorksheetRef } from "./api.ts";
import {
  WF_THUMB_H,
  WF_W,
  type BranchNode,
  type ContentsNode,
  type DiscussionNode,
  type DocNode,
  type FrameNode,
  type GroupHeadNode,
  type GroupNode,
  type LoopData,
  type PromptNode,
  type WireframeNode,
  type WireframesFrameNode,
} from "./graph.ts";

export interface WorksheetActions {
  worksheet: Worksheet;
  running: boolean;
  openDoc: (roundId: string, key: string) => void;
  prepareBuild: (snapshotId: string) => void;
  publishSpec: (snapshotId: string) => void;
  openWireframe: (roundId: string, key: string) => void;
  /** Unravels a group or loop, or rolls it back up. */
  toggle: (id: string) => void;
  /** Starts a new branch at a snapshot. */
  branchFrom: (snapshotId: string) => void;
  /** Puts the chat on a branch. */
  selectBranch: (branchId: string) => void;
}

export const WorksheetContext = createContext<WorksheetActions | null>(null);

function useActions(): WorksheetActions {
  const ctx = useContext(WorksheetContext);
  if (!ctx) throw new Error("WorksheetContext is missing");
  return ctx;
}

const COLLAPSED_ITEMS = 4;

function Flow({ inbound = true, outbound = true }: { inbound?: boolean; outbound?: boolean }) {
  return (
    <>
      {inbound && <Handle type="target" position={Position.Left} id="in" />}
      {outbound && <Handle type="source" position={Position.Right} id="out" />}
    </>
  );
}

export function PromptCard({ data }: NodeProps<PromptNode>) {
  const { round } = data;
  const { worksheet } = useActions();
  // Hover expands it with a mouse; a tap toggles it on a touch screen.
  const [expanded, setExpanded] = useState(false);
  return (
    <div className={`node prompt-node${expanded ? " expanded" : ""}`} onClick={() => setExpanded((v) => !v)}>
      <Flow />
      <div className="node-kicker">
        Round {round.number} · {round.manual ? "Manual edits" : round.mergeSnapshotId ? "Merge" : round.baseSnapshotId ? "Follow-up" : "Prompt"}
      </div>
      <p className="prompt-text">{round.manual ? worksheet.snapshots.find(s => s.id === round.snapshotId)?.summary : round.prompt}</p>
      <div className="node-foot muted">{new Date(round.createdAt).toLocaleString()}</div>
    </div>
  );
}

export function DiscussionCard({ data }: NodeProps<DiscussionNode>) {
  const { running } = useActions();
  const { round } = data;
  const [expanded, setExpanded] = useState(false);
  // Answered questions are already shown as the user's decisions; list the others.
  const decidedQuestions = new Set(round.decisions.map((d) => d.questionId).filter(Boolean));
  const items = [
    ...round.decisions.map((d) => ({ id: d.id, kind: d.source, title: d.title, detail: d.detail })),
    ...round.questions
      .filter((q) => !decidedQuestions.has(q.id))
      .map((q) => ({ id: q.id, kind: q.answer ? ("answered" as const) : ("open" as const), title: q.text, detail: q.answer ?? q.why ?? "" })),
  ];
  const hidden = Math.max(0, items.length - COLLAPSED_ITEMS);
  const status =
    round.status === RoundStatus.Failed
      ? { text: `Stopped: ${round.error ?? "unknown error"}`, className: "status-failed" }
      : round.status === RoundStatus.AwaitingAnswers
        ? { text: "Waiting for your answers", className: "status-waiting" }
        : round.status === RoundStatus.Working && running
          ? { text: "Agent working…", className: "status-working" }
          : null;
  return (
    <div className={`node discussion-node${expanded ? " expanded" : ""}`} onClick={() => setExpanded((v) => !v)}>
      <Flow />
      <div className="node-kicker">Agent discussion</div>
      <div className="disc-counts muted">
        {round.questions.length} question{round.questions.length === 1 ? "" : "s"} · {round.decisions.length} decision{round.decisions.length === 1 ? "" : "s"}
      </div>
      {status && <div className={`node-status ${status.className}`}>{status.text}</div>}
      {items.length === 0 && !status && <p className="muted">No questions were needed.</p>}
      <ul className="disc-items">
        {items.map((item, i) => (
          <li key={item.id} className={i >= COLLAPSED_ITEMS ? "extra" : undefined}>
            <span className={`chip chip-${item.kind}`}>{CHIP[item.kind]}</span>
            <div>
              <div className="disc-title">{item.title}</div>
              {item.detail && <div className="disc-detail">{item.detail}</div>}
            </div>
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <div className="more muted">
          +{hidden} more · <span className="hover-only">hover</span>
          <span className="touch-only">tap</span> to see all
        </div>
      )}
    </div>
  );
}

const CHIP: Record<string, string> = {
  [DecisionSource.User]: "You decided",
  [DecisionSource.Agent]: "Assumed",
  answered: "Answered",
  open: "Question",
};

export function SnapshotFrame({ data }: NodeProps<FrameNode>) {
  const { prepareBuild, publishSpec, branchFrom, worksheet } = useActions();
  const { snapshot, isHead, docCount, branch, added, changed, removed } = data;
  if (!snapshot) {
    return (
      <div className="frame frame-draft">
        <Flow outbound={false} />
        <Handle type="source" position={Position.Bottom} id="below" />
        <div className="frame-header">
          <div className="node-kicker">
            <SnapshotIcon />
            Drafting snapshot {worksheet.snapshots.length + 1}…</div>
          <div className="muted">{docCount} document{docCount === 1 ? "" : "s"} written so far</div>
        </div>
      </div>
    );
  }
  const hasDraft = branch.workingDraft?.baseSnapshotId === snapshot.id;
  const reqs = snapshot.requirements.reduce((n, d) => n + d.requirements.length, 0);
  const adrs = snapshot.architecture.reduce((n, a) => n + a.adrs.length, 0);
  const hasBefore = snapshot.parents.length > 0;
  return (
    <div className={`frame${isHead ? " frame-latest" : ""}${hasDraft ? " frame-draft" : ""}`}>
      <Flow />
      <Handle type="source" position={Position.Bottom} id="below" />
      <Handle type="source" position={Position.Top} id="loop-out" style={{ left: "42%" }} />
      <Handle type="target" position={Position.Top} id="loop-in" style={{ left: "26%" }} />
      <div className="frame-header">
        <div className="frame-title-row">
          <div className="node-kicker">
            <SnapshotIcon />
            Snapshot {snapshot.number}
            {isHead && <span className="chip chip-latest">{branch.id === MAIN_BRANCH ? "Head" : `Head of ${branch.name}`}</span>}
          </div>
          <span className="grow" />
          <button className="secondary small nodrag" title="Start a new branch from this snapshot" onClick={() => branchFrom(snapshot.id)}>
            ⑂ Branch
          </button>
          <button className="small secondary nodrag" onClick={() => prepareBuild(snapshot.id)}>
            Prepare build
          </button>
          {isHead && (
            <button
              className="small nodrag"
              title={`Publish these documents and wireframes to a local Git branch in ${worksheet.folder}`}
              onClick={() => publishSpec(snapshot.id)}
            >
              Publish spec
            </button>
          )}
        </div>
        <div className="generation-row">
          <div className="frame-summary" title={snapshot.summary}>
            {hasDraft && <strong className="draft-label">Draft on {branch.name} · </strong>}{snapshot.summary}
          </div>
          <Generation round={data.round} />
        </div>
        <div className="muted frame-stats">
          {snapshot.requirements.length} requirements doc{snapshot.requirements.length === 1 ? "" : "s"} · {reqs} user {reqs === 1 ? "story" : "stories"} · {snapshot.architecture.length} architecture doc{snapshot.architecture.length === 1 ? "" : "s"} · {adrs} ADR{adrs === 1 ? "" : "s"}
          {hasBefore && ` · ${added} new, ${changed} changed${removed ? `, ${removed} removed` : ""}`}
        </div>
      </div>
      <span className="sr-only">Round {data.round.number}</span>
    </div>
  );
}

/** Earlier iterations of a branch with one theme, rolled up into one node. */
/** A camera: the mark of a snapshot. */
export function SnapshotIcon({ size = 14 }: { size?: number }) {
  return (
    <svg className="snapshot-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

/** The box around a snapshot's documents and wireframes, labelled with what it holds. */
export function ContentsBox({ data }: NodeProps<ContentsNode>) {
  return (
    <div className="contents-box">
      <div className="contents-label">
        <SnapshotIcon size={13} />
        {data.number === null ? "In the draft" : `In snapshot ${data.number}`}: {data.parts.join(" · ")}
      </div>
    </div>
  );
}

export function GroupCard({ data }: NodeProps<GroupNode>) {
  const { toggle, branchFrom } = useActions();
  const { theme, snapshots, smallChanges, last } = data;
  const first = snapshots[0]!;
  const shown = snapshots.slice(-3);
  return (
    <div className="node group-node">
      <Flow />
      <div className="node-kicker">
        <SnapshotIcon />
        {snapshots.length} iteration{snapshots.length === 1 ? "" : "s"} · snapshot{last.number === first.number ? ` ${first.number}` : `s ${first.number}–${last.number}`}
      </div>
      <div className="group-theme">{theme}</div>
      {smallChanges > 0 && (
        <div className="muted small-text">
          ↻ {smallChanges} small change{smallChanges === 1 ? "" : "s"} folded in
        </div>
      )}
      <ol className="group-steps">
        {snapshots.length > shown.length && <li className="muted">+{snapshots.length - shown.length} earlier</li>}
        {shown.map((s) => (
          <li key={s.id} title={s.summary}>
            <b>{s.number}</b> {s.summary}
          </li>
        ))}
      </ol>
      <div className="row group-actions">
        <button className="small nodrag" onClick={() => toggle(data.id)} title="Show each iteration of this group">
          Unravel
        </button>
        <button className="secondary small nodrag" onClick={() => branchFrom(last.id)} title={`Start a new branch from snapshot ${last.number}`}>
          ⑂ Branch
        </button>
      </div>
    </div>
  );
}

/** The start of an unravelled group: its theme, and a button to roll it back up. */
export function GroupHeadCard({ data }: NodeProps<GroupHeadNode>) {
  const { toggle } = useActions();
  const first = data.snapshots[0]!;
  return (
    <div className="node group-node group-head">
      <Flow />
      <div className="node-kicker">
        Snapshot{data.last.number === first.number ? ` ${first.number}` : `s ${first.number}–${data.last.number}`}
      </div>
      <div className="group-theme">{data.theme}</div>
      <button className="secondary small nodrag" onClick={() => toggle(data.id)}>
        Roll up
      </button>
    </div>
  );
}

/** The start of a branch's lane. Clicking it puts the chat on the branch. */
export function BranchCard({ data }: NodeProps<BranchNode>) {
  const { selectBranch } = useActions();
  const { branch, forkedFrom, forkedFromBranch, mergedInto, head, selected } = data;
  return (
    <div
      className={`node branch-node${selected ? " selected" : ""}${mergedInto ? " merged" : ""}`}
      onClick={() => selectBranch(branch.id)}
      title={selected ? "The chat is on this branch" : "Put the chat on this branch"}
    >
      <Flow inbound={!!forkedFrom} />
      <div className="branch-name">
        {branch.id === MAIN_BRANCH ? "●" : "⑂"} {branch.name}
      </div>
      <div className="muted small-text">
        {forkedFrom ? `From snapshot ${forkedFrom.number}${forkedFromBranch ? ` of ${forkedFromBranch.name}` : ""}` : "Main branch"}
        {head && head.id !== forkedFrom?.id ? ` · head: snapshot ${head.number}` : ""}
      </div>
      {branch.workingDraft ? <div className="chip draft-label">Draft</div> : mergedInto && <div className="chip chip-merged">Merged into {mergedInto.name}</div>}
      {selected && <div className="chip chip-latest">In the chat</div>}
    </div>
  );
}

/** A loop from a snapshot back to itself: the small changes folded into it. Its label unravels them. */
export function LoopEdge({ sourceX, sourceY, targetX, targetY, data }: EdgeProps<Edge<LoopData>>) {
  const { toggle } = useActions();
  if (!data) return null;
  const lift = 70;
  const path = `M ${sourceX} ${sourceY} C ${sourceX + 30} ${sourceY - lift}, ${targetX - 30} ${targetY - lift}, ${targetX} ${targetY}`;
  // An arrowhead pointing down into the frame.
  const head = `M ${targetX - 5} ${targetY - 9} L ${targetX} ${targetY} L ${targetX + 5} ${targetY - 9}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = Math.min(sourceY, targetY) - lift + 12;
  return (
    <>
      <BaseEdge path={path} className="loop-edge" />
      <path d={head} className="loop-edge loop-head" />
      <EdgeLabelRenderer>
        <button
          className="loop-label nodrag nopan"
          style={{ transform: `translate(-50%, -100%) translate(${labelX}px, ${labelY}px)` }}
          onClick={() => toggle(data.id)}
          title={data.unravelled ? "Fold these small changes back into the snapshot" : "Show each small change on its own"}
        >
          ↻ {data.label} {data.unravelled ? "· fold" : "· unravel"}
        </button>
      </EdgeLabelRenderer>
    </>
  );
}

export function DocCard({ data }: NodeProps<DocNode>) {
  const { openDoc, worksheet } = useActions();
  const snap = worksheet.snapshots.find(s => s.roundId === data.roundId);
  const edited = snap && worksheet.branches.some(b => b.workingDraft?.baseSnapshotId === snap.id && b.workingDraft.edits.some(e => e.key === data.doc.key));
  const isReq = data.kind === "requirements";
  const stats = isReq
    ? `${data.doc.requirements.length} user stories · ${data.doc.requirements.reduce((n, r) => n + r.criteria.length, 0)} acceptance criteria`
    : `${data.doc.adrs.length} ADRs`;
  const firstLine = isReq ? data.doc.overview : data.doc.capabilitySummary;
  return (
    <div className={`node doc-node nopan ${isReq ? "doc-req" : "doc-arch"}`} onClick={() => openDoc(data.roundId, data.doc.key)}>
      {isReq ? <Handle type="target" position={Position.Right} id="supported" /> : <Handle type="source" position={Position.Left} id="supports" />}
      <div className="doc-top">
        <span className={`kind ${isReq ? "kind-req" : "kind-arch"}`}>{isReq ? `Requirements · ${data.doc.acronym}` : "Architecture"}</span>
        {edited ? <span className="chip draft-label">Draft</span> : data.change && data.change !== ChangeKind.Unchanged && <span className={`chip chip-${data.change}`}>{data.change === ChangeKind.Added ? "New" : "Changed"}</span>}
      </div>
      <div className="doc-title">{data.doc.title}</div>
      <div className="doc-line">{firstLine}</div>
      <div className="doc-stats muted generation-row">
        <span title={stats}>{stats}</span>
        <ArtifactGeneration ws={worksheet} roundId={data.roundId} item={data.doc.key} />
      </div>

      <div className="doc-pop" onClick={(e) => e.stopPropagation()}>
        <div className="doc-title">{data.doc.title}</div>
        <p className="pop-summary">{firstLine}</p>
        {data.kind === "requirements" ? (
          <ul>
            {data.doc.requirements.map((r) => (
              <li key={r.id}>
                <b>{r.id}</b> {r.name}
                <div className="muted">{r.userStory}</div>
              </li>
            ))}
          </ul>
        ) : (
          <>
            {(data.parentTitle || data.supportsTitles.length > 0) && (
              <p className="muted">
                {data.parentTitle && <>Part of {data.parentTitle}. </>}
                {data.supportsTitles.length > 0 && <>Supports {data.supportsTitles.join(", ")}.</>}
              </p>
            )}
            <ul>
              {data.doc.adrs.map((a) => (
                <li key={a.id}>
                  <b>{a.id}</b> {a.title}
                </li>
              ))}
            </ul>
          </>
        )}
        <button className="small" onClick={() => openDoc(data.roundId, data.doc.key)}>
          Open full document
        </button>
      </div>
    </div>
  );
}

export function WireframesFrame({ data }: NodeProps<WireframesFrameNode>) {
  return (
    <div className={`frame wireframes-frame${data.drafting ? " frame-draft" : ""}`}>
      <Handle type="target" position={Position.Top} id="above" />
      <div className="frame-header">
        <div className="node-kicker">
          Wireframes · {data.count}
          {data.drafting && " · drafting"}
        </div>
        <div className="muted frame-stats">Click a wireframe to open it and try it out.</div>
      </div>
    </div>
  );
}

/** A short fingerprint of a wireframe's HTML, so a thumbnail reloads when the agent revises it. */
export function htmlVersion(html: string): string {
  let h = 0;
  for (let i = 0; i < html.length; i++) h = (Math.imul(31, h) + html.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function wireframeUrl(ws: WorksheetRef, roundId: string, key: string, html: string): string {
  return `${sheetPath(ws, `/wireframes/${roundId}/${key}`)}?v=${htmlVersion(html)}`;
}

/** A live, scaled-down wireframe. The thumbnail can't be clicked into; clicking the card (see the canvas) opens the full, interactive one. */
export function WireframeCard({ data }: NodeProps<WireframeNode>) {
  const { worksheet } = useActions();
  const { wireframe, roundId, change, documentTitle } = data;
  return (
    <div className="node wireframe-node nopan">
      <div className="wf-thumb" title="Open the wireframe to try it" style={{ width: WF_W, height: WF_THUMB_H }}>
        <iframe
          src={wireframeUrl(worksheet, roundId, wireframe.key, wireframe.html)}
          title={wireframe.title}
          sandbox="allow-scripts"
          loading="lazy"
          tabIndex={-1}
          style={{ width: WF_W * 4, height: WF_THUMB_H * 4, transform: "scale(0.25)" }}
        />
        <span className="wf-expand">⤢ Open</span>
      </div>
      <div className="wf-meta">
        <div className="doc-top">
          <span className="kind kind-wf">Wireframe</span>
          <ArtifactGeneration ws={worksheet} roundId={roundId} item={wireframe.key} />
          {change && change !== ChangeKind.Unchanged && <span className={`chip chip-${change}`}>{change === ChangeKind.Added ? "New" : "Changed"}</span>}
        </div>
        <div className="doc-title" title={wireframe.summary}>
          {wireframe.title}
        </div>
        <div className="doc-stats muted">
          {documentTitle ?? wireframe.requirementsKey} · {wireframe.covers.length} requirement{wireframe.covers.length === 1 ? "" : "s"}
        </div>
      </div>
    </div>
  );
}

export const edgeTypes = { loop: LoopEdge };

export const nodeTypes = {
  contents: ContentsBox,
  history: GroupCard,
  historyHead: GroupHeadCard,
  branch: BranchCard,
  prompt: PromptCard,
  discussion: DiscussionCard,
  frame: SnapshotFrame,
  doc: DocCard,
  wireframes: WireframesFrame,
  wireframe: WireframeCard,
};
