import { createContext, useContext } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { ChangeKind, DecisionSource, RoundStatus, type Worksheet } from "../../shared/model.ts";
import { sheetPath, type WorksheetRef } from "./api.ts";
import { WF_THUMB_H, WF_W, type DiscussionNode, type DocNode, type FrameNode, type PromptNode, type WireframeNode, type WireframesFrameNode } from "./graph.ts";

export interface WorksheetActions {
  worksheet: Worksheet;
  running: boolean;
  openDoc: (roundId: string, key: string) => void;
  exportSnapshot: (snapshotId: string) => void;
  openWireframe: (roundId: string, key: string) => void;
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
  return (
    <div className="node prompt-node">
      <Flow />
      <div className="node-kicker">
        Round {round.number} · {round.number === 1 ? "Prompt" : "Follow-up"}
      </div>
      <p className="prompt-text">{round.prompt}</p>
      <div className="node-foot muted">{new Date(round.createdAt).toLocaleString()}</div>
    </div>
  );
}

export function DiscussionCard({ data }: NodeProps<DiscussionNode>) {
  const { running, worksheet } = useActions();
  const { round } = data;
  const isCurrent = worksheet.rounds.at(-1)?.id === round.id;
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
        : isCurrent && running
          ? { text: "Agent working…", className: "status-working" }
          : null;
  return (
    <div className="node discussion-node">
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
      {hidden > 0 && <div className="more muted">+{hidden} more · hover to see all</div>}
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
  const { exportSnapshot, worksheet } = useActions();
  const { round, snapshot, isLatest, docCount } = data;
  if (!snapshot) {
    return (
      <div className="frame frame-draft">
        <Flow outbound={false} />
        <Handle type="source" position={Position.Bottom} id="below" />
        <div className="frame-header">
          <div className="node-kicker">Drafting snapshot {worksheet.snapshots.length + 1}…</div>
          <div className="muted">{docCount} document{docCount === 1 ? "" : "s"} written so far</div>
        </div>
      </div>
    );
  }
  const reqs = snapshot.requirements.reduce((n, d) => n + d.requirements.length, 0);
  const adrs = snapshot.architecture.reduce((n, a) => n + a.adrs.length, 0);
  const counts = Object.values(snapshot.changes);
  const added = counts.filter((c) => c === ChangeKind.Added).length;
  const changed = counts.filter((c) => c === ChangeKind.Changed).length;
  return (
    <div className={`frame${isLatest ? " frame-latest" : ""}`}>
      <Flow />
      <Handle type="source" position={Position.Bottom} id="below" />
      <div className="frame-header">
        <div className="frame-title-row">
          <div className="node-kicker">
            Snapshot {snapshot.number}
            {isLatest && <span className="chip chip-latest">Latest</span>}
          </div>
          <span className="grow" />
          {snapshot.export && (
            <span
              className="export-state"
              title={`${snapshot.export.files} files written to ${worksheet.folder}/${snapshot.export.dir} on ${new Date(snapshot.export.at).toLocaleString()}`}
            >
              Exported to {snapshot.export.dir}
            </span>
          )}
          {isLatest && (
            <button
              className="small nodrag"
              title={`Write these documents and wireframes as files into ${worksheet.folder}`}
              onClick={() => exportSnapshot(snapshot.id)}
            >
              {snapshot.export ? "Export again" : "Export"}
            </button>
          )}
        </div>
        <div className="frame-summary" title={snapshot.summary}>
          {snapshot.summary}
        </div>
        <div className="muted frame-stats">
          {snapshot.requirements.length} requirements docs · {reqs} user stories · {snapshot.architecture.length} architecture docs · {adrs} ADRs
          {snapshot.number > 1 && ` · ${added} new, ${changed} changed${snapshot.removed.length ? `, ${snapshot.removed.length} removed` : ""}`}
        </div>
      </div>
      <span className="sr-only">Round {round.number}</span>
    </div>
  );
}

export function DocCard({ data }: NodeProps<DocNode>) {
  const { openDoc } = useActions();
  const isReq = data.kind === "requirements";
  const stats = isReq
    ? `${data.doc.requirements.length} user stories · ${data.doc.requirements.reduce((n, r) => n + r.criteria.length, 0)} acceptance criteria`
    : `${data.doc.adrs.length} ADRs`;
  const firstLine = isReq ? data.doc.overview : data.doc.capabilitySummary;
  return (
    <div className={`node doc-node ${isReq ? "doc-req" : "doc-arch"}`} onClick={() => openDoc(data.roundId, data.doc.key)}>
      {isReq ? <Handle type="target" position={Position.Right} id="supported" /> : <Handle type="source" position={Position.Left} id="supports" />}
      <div className="doc-top">
        <span className={`kind ${isReq ? "kind-req" : "kind-arch"}`}>{isReq ? `Requirements · ${data.doc.acronym}` : "Architecture"}</span>
        {data.change && data.change !== ChangeKind.Unchanged && <span className={`chip chip-${data.change}`}>{data.change === ChangeKind.Added ? "New" : "Changed"}</span>}
      </div>
      <div className="doc-title">{data.doc.title}</div>
      <div className="doc-line">{firstLine}</div>
      <div className="doc-stats muted">{stats}</div>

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
  return `${sheetPath(ws, `/wireframes/${roundId}/${key}`)}&v=${htmlVersion(html)}`;
}

/** A live, scaled-down wireframe. The thumbnail can't be clicked into; clicking the card (see the canvas) opens the full, interactive one. */
export function WireframeCard({ data }: NodeProps<WireframeNode>) {
  const { worksheet } = useActions();
  const { wireframe, roundId, change, documentTitle } = data;
  return (
    <div className="node wireframe-node" title="Open the wireframe to try it">
      <div className="wf-thumb" style={{ width: WF_W, height: WF_THUMB_H }}>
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

export const nodeTypes = {
  prompt: PromptCard,
  discussion: DiscussionCard,
  frame: SnapshotFrame,
  doc: DocCard,
  wireframes: WireframesFrame,
  wireframe: WireframeCard,
};
