import type { Edge, Node } from "@xyflow/react";
import { RoundStatus, type ArchitectureDoc, type ChangeKind, type RequirementsDoc, type Round, type Snapshot, type Wireframe, type Worksheet } from "../../shared/model.ts";

/**
 * The worksheet as nodes and edges, left to right: each round's prompt, then
 * its discussion (questions, answers, decisions), then the snapshot it ended
 * in (or the draft while the agent writes), whose documents sit inside it,
 * with its wireframes in a box below. The next round's prompt continues from
 * that snapshot. Where the user moved
 * a node, its saved position wins.
 */

export const PROMPT_W = 300;
export const DISC_W = 340;
export const DOC_W = 270;
export const DOC_H = 118;
const GAP_X = 110;
const DOC_GAP = 18;
const FRAME_PAD = 22;
const FRAME_HEADER = 64;
const DOCS_PER_COLUMN = 4;
const COLUMN_GAP = 70;
/** Wireframe cards show the wireframe at a quarter of its 1280x800 design size. */
export const WF_W = 320;
export const WF_THUMB_H = 200;
export const WF_H = WF_THUMB_H + 62;
const WF_PER_ROW = 3;
const WF_GAP = 22;
const BELOW_GAP = 70;

export type PromptData = { round: Round };
export type DiscussionData = { round: Round };
export type FrameData = { round: Round; snapshot?: Snapshot; isLatest: boolean; docCount: number };
export type WireframesFrameData = { round: Round; count: number; drafting: boolean };
export type WireframeData = { wireframe: Wireframe; roundId: string; change?: ChangeKind; documentTitle?: string };
export type DocData =
  | { kind: "requirements"; doc: RequirementsDoc; change?: ChangeKind; roundId: string }
  | { kind: "architecture"; doc: ArchitectureDoc; change?: ChangeKind; roundId: string; supportsTitles: string[]; parentTitle?: string };

export type PromptNode = Node<PromptData, "prompt">;
export type DiscussionNode = Node<DiscussionData, "discussion">;
export type FrameNode = Node<FrameData, "frame">;
export type DocNode = Node<DocData, "doc">;
export type WireframesFrameNode = Node<WireframesFrameData, "wireframes">;
export type WireframeNode = Node<WireframeData, "wireframe">;
export type WorksheetNode = PromptNode | DiscussionNode | FrameNode | DocNode | WireframesFrameNode | WireframeNode;

export const nodeIds = {
  prompt: (roundId: string) => `prompt-${roundId}`,
  discussion: (roundId: string) => `disc-${roundId}`,
  frame: (roundId: string) => `snap-${roundId}`,
  doc: (roundId: string, key: string) => `doc-${roundId}-${key}`,
  wireframes: (roundId: string) => `wfs-${roundId}`,
  wireframe: (roundId: string, key: string) => `wf-${roundId}-${key}`,
};

function columns(count: number): number {
  return Math.max(1, Math.ceil(count / DOCS_PER_COLUMN));
}

/** The documents a round shows: its snapshot's, or the draft's while the agent writes. */
function roundDocs(
  ws: Worksheet,
  round: Round,
): { snapshot?: Snapshot; requirements: RequirementsDoc[]; architecture: ArchitectureDoc[]; wireframes: Wireframe[] } | null {
  const snapshot = ws.snapshots.find((s) => s.id === round.snapshotId);
  if (snapshot) return { snapshot, requirements: snapshot.requirements, architecture: snapshot.architecture, wireframes: snapshot.wireframes };
  const draft = round.draft;
  // A draft shows once the agent has written something into it.
  if (round.status === RoundStatus.Done || !draft) return null;
  const base = ws.snapshots.find((s) => s.id === round.baseSnapshotId);
  const untouched = base
    ? JSON.stringify([base.requirements, base.architecture, base.wireframes]) === JSON.stringify([draft.requirements, draft.architecture, draft.wireframes])
    : draft.requirements.length + draft.architecture.length + draft.wireframes.length === 0;
  if (untouched) return null;
  return { requirements: draft.requirements, architecture: draft.architecture, wireframes: draft.wireframes };
}

export function buildGraph(ws: Worksheet, running: boolean): { nodes: WorksheetNode[]; edges: Edge[] } {
  const nodes: WorksheetNode[] = [];
  const edges: Edge[] = [];
  const at = (id: string, x: number, y: number) => ws.positions[id] ?? { x, y };
  const latestSnapshotId = ws.snapshots.at(-1)?.id;
  let x = 0;
  let previousFrame: string | null = null;

  ws.rounds.forEach((round, index) => {
    const isCurrent = index === ws.rounds.length - 1;
    const working = isCurrent && running;

    const promptId = nodeIds.prompt(round.id);
    nodes.push({ id: promptId, type: "prompt", position: at(promptId, x, 40), data: { round }, width: PROMPT_W });
    if (previousFrame) edges.push(edge(previousFrame, promptId, "continues", false));
    x += PROMPT_W + GAP_X;

    const discId = nodeIds.discussion(round.id);
    nodes.push({ id: discId, type: "discussion", position: at(discId, x, 40), data: { round }, width: DISC_W });
    edges.push(edge(promptId, discId, undefined, working && !round.draft?.requirements.length));
    x += DISC_W + GAP_X;

    const docs = roundDocs(ws, round);
    if (!docs) return;
    const frameId = nodeIds.frame(round.id);
    const reqCols = columns(docs.requirements.length);
    const archCols = docs.architecture.length ? columns(docs.architecture.length) : 0;
    const rows = Math.max(1, Math.min(DOCS_PER_COLUMN, Math.max(docs.requirements.length, docs.architecture.length)));
    const width = FRAME_PAD * 2 + reqCols * DOC_W + (reqCols - 1) * DOC_GAP + (archCols ? COLUMN_GAP + archCols * DOC_W + (archCols - 1) * DOC_GAP : 0);
    const height = FRAME_HEADER + FRAME_PAD + rows * DOC_H + (rows - 1) * DOC_GAP;
    nodes.push({
      id: frameId,
      type: "frame",
      position: at(frameId, x, 0),
      data: { round, snapshot: docs.snapshot, isLatest: !!docs.snapshot && docs.snapshot.id === latestSnapshotId, docCount: docs.requirements.length + docs.architecture.length },
      width: Math.max(width, DOC_W + FRAME_PAD * 2),
      height,
      style: { width: Math.max(width, DOC_W + FRAME_PAD * 2), height },
      zIndex: -1,
    });
    edges.push(edge(discId, frameId, undefined, working));

    const place = (i: number, firstColumnX: number) => ({
      x: firstColumnX + Math.floor(i / DOCS_PER_COLUMN) * (DOC_W + DOC_GAP),
      y: FRAME_HEADER + (i % DOCS_PER_COLUMN) * (DOC_H + DOC_GAP),
    });
    const change = (key: string) => docs.snapshot?.changes[key];
    const titles = new Map<string, string>([...docs.requirements, ...docs.architecture].map((d) => [d.key, d.title]));

    docs.requirements.forEach((doc, i) => {
      const id = nodeIds.doc(round.id, doc.key);
      const p = place(i, FRAME_PAD);
      nodes.push({ id, type: "doc", parentId: frameId, extent: "parent", position: at(id, p.x, p.y), width: DOC_W, height: DOC_H, data: { kind: "requirements", doc, change: change(doc.key), roundId: round.id } });
    });
    const archX = FRAME_PAD + reqCols * DOC_W + (reqCols - 1) * DOC_GAP + COLUMN_GAP;
    docs.architecture.forEach((doc, i) => {
      const id = nodeIds.doc(round.id, doc.key);
      const p = place(i, archX);
      nodes.push({
        id,
        type: "doc",
        parentId: frameId,
        extent: "parent",
        position: at(id, p.x, p.y),
        width: DOC_W,
        height: DOC_H,
        data: {
          kind: "architecture",
          doc,
          change: change(doc.key),
          roundId: round.id,
          supportsTitles: doc.supports.map((k) => titles.get(k) ?? k),
          parentTitle: doc.parent ? titles.get(doc.parent) ?? doc.parent : undefined,
        },
      });
      for (const key of doc.supports) {
        if (!titles.has(key)) continue;
        edges.push({
          id: `sup-${id}-${key}`,
          source: id,
          sourceHandle: "supports",
          target: nodeIds.doc(round.id, key),
          targetHandle: "supported",
          className: "supports-edge",
          zIndex: 1,
        });
      }
    });

    // Wireframes sit in their own box below the spec box, and follow it when it moves.
    let wfWidth = 0;
    if (docs.wireframes.length) {
      const wfsId = nodeIds.wireframes(round.id);
      const specAt = at(frameId, x, 0);
      const perRow = Math.min(WF_PER_ROW, docs.wireframes.length);
      const wfRows = Math.ceil(docs.wireframes.length / WF_PER_ROW);
      wfWidth = FRAME_PAD * 2 + perRow * WF_W + (perRow - 1) * WF_GAP;
      const wfHeight = FRAME_HEADER + FRAME_PAD + wfRows * WF_H + (wfRows - 1) * WF_GAP;
      nodes.push({
        id: wfsId,
        type: "wireframes",
        position: at(wfsId, specAt.x, specAt.y + height + BELOW_GAP),
        data: { round, count: docs.wireframes.length, drafting: !docs.snapshot },
        width: wfWidth,
        height: wfHeight,
        style: { width: wfWidth, height: wfHeight },
        zIndex: -1,
      });
      edges.push({ id: `${frameId}->${wfsId}`, source: frameId, sourceHandle: "below", target: wfsId, targetHandle: "above", className: "flow-edge", animated: working });
      const docTitles = new Map(docs.requirements.map((d) => [d.key, d.title]));
      docs.wireframes.forEach((wireframe, i) => {
        const id = nodeIds.wireframe(round.id, wireframe.key);
        const p = { x: FRAME_PAD + (i % WF_PER_ROW) * (WF_W + WF_GAP), y: FRAME_HEADER + Math.floor(i / WF_PER_ROW) * (WF_H + WF_GAP) };
        nodes.push({
          id,
          type: "wireframe",
          parentId: wfsId,
          extent: "parent",
          position: at(id, p.x, p.y),
          width: WF_W,
          height: WF_H,
          data: { wireframe, roundId: round.id, change: change(wireframe.key), documentTitle: docTitles.get(wireframe.requirementsKey) },
        });
      });
    }

    previousFrame = frameId;
    x += Math.max(width, DOC_W + FRAME_PAD * 2, wfWidth) + GAP_X;
  });

  return { nodes, edges };
}

function edge(source: string, target: string, label: string | undefined, animated: boolean): Edge {
  return {
    id: `${source}->${target}`,
    source,
    target,
    sourceHandle: "out",
    targetHandle: "in",
    label,
    animated,
    className: "flow-edge",
  };
}
