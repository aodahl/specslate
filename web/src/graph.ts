import type { Edge, Node } from "@xyflow/react";
import { RoundStatus, type ArchitectureDoc, type Branch, type ChangeKind, type RequirementsDoc, type Round, type Snapshot, type Wireframe, type Worksheet } from "../../shared/model.ts";
import { compare } from "../../shared/diff.ts";

/**
 * The worksheet as nodes and edges, drawn like a git graph: one lane per
 * branch, left to right, the main branch on top and each other branch below,
 * starting from the snapshot it was branched from.
 *
 * Like git showing a branch's head, a lane shows its latest iteration in
 * full: the round's prompt, its discussion (questions, answers, decisions),
 * then the snapshot it ended in, whose documents sit inside it, with its
 * wireframes in a box below. A round still going follows it. Earlier
 * iterations roll up into one group per theme, and small changes fold into
 * the iteration before them as a loop on its snapshot. Groups and loops
 * unravel on request, back into the chain of rounds they hold.
 */

export const PROMPT_W = 300;
export const DISC_W = 340;
export const DOC_W = 270;
export const DOC_H = 118;
const GAP_X = 110;
const DOC_GAP = 18;
const FRAME_PAD = 22;
const FRAME_HEADER = 84;
const FRAME_MIN_WIDTH = 544; // Room for the snapshot label, branch, build and export actions.
const DOCS_PER_COLUMN = 4;
const COLUMN_GAP = 70;
/** Wireframe cards show the wireframe at a quarter of its 1280x800 design size. */
export const WF_W = 320;
export const WF_THUMB_H = 200;
export const WF_H = WF_THUMB_H + 62;
const WF_PER_ROW = 3;
const WF_GAP = 22;
const BELOW_GAP = 70;
/** The snapshot contents box: its margin around the frames, and room for its label above them. */
const CONTENTS_PAD = 16;
const CONTENTS_LABEL = 34;

const GROUP_W = 320;
const GROUP_H = 230;
const GROUP_HEAD_W = 230;
const BRANCH_W = 210;
/** Prompts and discussions size themselves; these are what the layout reserves for them. */
const PROMPT_H = 190;
const DISC_H = 300;
const LANE_GAP = 150;

export type PromptData = { round: Round };
export type DiscussionData = { round: Round };
export type FrameData = {
  /** The round whose snapshot (or draft) the frame shows. */
  round: Round;
  snapshot?: Snapshot;
  branch: Branch;
  /** The snapshot is its branch's head. */
  isHead: boolean;
  docCount: number;
  /** Small changes folded into this frame, oldest first. */
  folded: Snapshot[];
  /** Documents added and changed since the iteration before, and how many were removed. */
  added: number;
  changed: number;
  removed: number;
};
/** Earlier iterations of a branch with one theme, rolled up. */
export type GroupData = {
  id: string;
  theme: string;
  branch: Branch;
  /** The snapshots of its iterations, oldest first; the small changes folded into them are counted apart. */
  snapshots: Snapshot[];
  smallChanges: number;
  /** The group's last snapshot, small changes included: what it hands on to the next iteration. */
  last: Snapshot;
  unravelled: boolean;
};
export type BranchData = { branch: Branch; forkedFrom?: Snapshot; forkedFromBranch?: Branch; mergedInto?: Branch; head?: Snapshot; selected: boolean };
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
export type GroupNode = Node<GroupData, "history">;
export type GroupHeadNode = Node<GroupData, "historyHead">;
export type BranchNode = Node<BranchData, "branch">;
/** The box around everything a snapshot holds: its documents frame and its wireframes. */
export type ContentsData = { number: number | null; parts: string[] };
export type ContentsNode = Node<ContentsData, "contents">;
export type WorksheetNode = ContentsNode | PromptNode | DiscussionNode | FrameNode | DocNode | WireframesFrameNode | WireframeNode | GroupNode | GroupHeadNode | BranchNode;

/** A loop on a snapshot frame: the small changes folded into it. Its label unravels or folds them. */
export type LoopData = { id: string; count: number; label: string; unravelled: boolean };

export const nodeIds = {
  prompt: (roundId: string) => `prompt-${roundId}`,
  discussion: (roundId: string) => `disc-${roundId}`,
  frame: (roundId: string) => `snap-${roundId}`,
  doc: (roundId: string, key: string) => `doc-${roundId}-${key}`,
  wireframes: (roundId: string) => `wfs-${roundId}`,
  wireframe: (roundId: string, key: string) => `wf-${roundId}-${key}`,
  group: (firstRoundId: string) => `group-${firstRoundId}`,
  groupHead: (firstRoundId: string) => `grouphead-${firstRoundId}`,
  loop: (roundId: string) => `loop-${roundId}`,
  branch: (branchId: string) => `branch-${branchId}`,
};

function columns(count: number): number {
  return Math.max(1, Math.ceil(count / DOCS_PER_COLUMN));
}

/** The documents a round shows: its snapshot's, or the draft's while the agent writes. */
export function roundDocs(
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

/** A round that ended in a snapshot, with that snapshot. */
interface Step {
  round: Round;
  snapshot: Snapshot;
}

/** A significant change and the small changes folded into it. */
interface Iteration extends Step {
  small: Step[];
}

/** A branch's rounds as iterations, and the round still going on it, if any. */
export function branchIterations(ws: Worksheet, branchId: string): { iterations: Iteration[]; open?: Round } {
  const rounds = ws.rounds.filter((r) => r.branchId === branchId);
  const iterations: Iteration[] = [];
  for (const round of rounds) {
    const snapshot = ws.snapshots.find((s) => s.id === round.snapshotId);
    if (!snapshot) continue;
    const last = iterations.at(-1);
    if (snapshot.small && last) last.small.push({ round, snapshot });
    else iterations.push({ round, snapshot, small: [] });
  }
  const last = rounds.at(-1);
  return { iterations, open: last && !last.snapshotId && last.status !== RoundStatus.Done ? last : undefined };
}

/** Earlier iterations with the same theme, next to each other, form a group. */
function groupByTheme(iterations: Iteration[]): Iteration[][] {
  const groups: Iteration[][] = [];
  for (const it of iterations) {
    const last = groups.at(-1);
    if (last && (last[0]!.snapshot.theme ?? "") === (it.snapshot.theme ?? "")) last.push(it);
    else groups.push([it]);
  }
  return groups;
}

function finalOf(it: Iteration): Step {
  return it.small.at(-1) ?? it;
}

export interface Graph {
  nodes: WorksheetNode[];
  edges: Edge[];
  /** Per branch, the nodes that show where it is now: its round still going, or else its head. */
  focus: Record<string, string[]>;
}

/**
 * @param unravelled ids of the groups and loops the user unravelled (nodeIds.group, nodeIds.loop)
 * @param selectedBranch the branch the chat is on
 */
export function buildGraph(ws: Worksheet, running: boolean, unravelled: ReadonlySet<string> = new Set(), selectedBranch?: string): Graph {
  const nodes: WorksheetNode[] = [];
  const edges: Edge[] = [];
  const focus: Record<string, string[]> = {};
  /** Where each top-level node is, to place the lanes. */
  const boxes = new Map<string, { x: number; y: number; w: number; h: number }>();
  /** The node that shows each snapshot now: its frame, or the group or loop it is rolled into. */
  const shownAt = new Map<string, string>();
  /** The node each round's line enters at, for merge edges. */
  const roundEntry = new Map<string, string>();
  const merges: { round: Round; from: string }[] = [];
  let laneTop = 0;

  for (const branch of ws.branches) {
    const { iterations, open } = branchIterations(ws, branch.id);
    const forkedFrom = ws.snapshots.find((s) => s.id === branch.forkedFrom);
    const anchor = forkedFrom ? shownAt.get(forkedFrom.id) : undefined;
    const anchorBox = anchor ? boxes.get(anchor) : undefined;
    let x = anchorBox ? anchorBox.x + anchorBox.w + GAP_X : 0;
    const top = laneTop;
    let bottom = top;
    let previous: string | null = null;

    const place = (node: WorksheetNode, w: number, h: number) => {
      nodes.push(node);
      boxes.set(node.id, { x: node.position.x, y: node.position.y, w, h });
      bottom = Math.max(bottom, node.position.y + h);
    };
    const chain = (id: string, label?: string, animated = false) => {
      if (previous) edges.push(edge(previous, id, label, animated));
      previous = id;
    };

    // The lane starts with the branch's name.
    const branchId = nodeIds.branch(branch.id);
    place(
      {
        id: branchId,
        type: "branch",
        position: { x, y: top + 40 },
        width: BRANCH_W,
        data: {
          branch,
          forkedFrom,
          forkedFromBranch: ws.branches.find((b) => b.id === forkedFrom?.branchId),
          mergedInto: ws.branches.find((b) => b.id === branch.mergedInto),
          head: ws.snapshots.find((s) => s.id === branch.headSnapshotId),
          selected: branch.id === (selectedBranch ?? ws.branches[0]?.id),
        },
      },
      BRANCH_W,
      110,
    );
    if (anchor) edges.push({ ...edge(anchor, branchId, "branch", false), className: "flow-edge fork-edge" });
    previous = branchId;
    x += BRANCH_W + GAP_X;

    /** Where the prompt that leads to the next frame starts, so the frame's box takes it in. */
    let talkStart: number | null = null;
    /** A round's prompt and discussion. */
    const talk = (round: Round, working: boolean) => {
      talkStart = x;
      const promptId = nodeIds.prompt(round.id);
      place({ id: promptId, type: "prompt", position: { x, y: top + 40 }, data: { round }, width: PROMPT_W }, PROMPT_W, PROMPT_H);
      chain(promptId, previous === branchId ? undefined : "continues");
      roundEntry.set(round.id, promptId);
      if (round.mergeSnapshotId) merges.push({ round, from: round.mergeSnapshotId });
      x += PROMPT_W + GAP_X;
      if (round.manual) return [promptId];
      const discId = nodeIds.discussion(round.id);
      place({ id: discId, type: "discussion", position: { x, y: top + 40 }, data: { round }, width: DISC_W }, DISC_W, DISC_H);
      chain(discId, undefined, working && !round.draft?.requirements.length);
      x += DISC_W + GAP_X;
      return [promptId, discId];
    };

    /**
     * A snapshot frame (or a draft's) with its documents, and its wireframes
     * below. `shown` is the round whose snapshot it shows; with small changes
     * folded in, that is the last of them.
     */
    const frame = (shown: Round, folded: Snapshot[], before: Snapshot | undefined, working: boolean): string | null => {
      const docs = roundDocs(ws, shown);
      if (!docs) return null;
      const frameId = nodeIds.frame(shown.id);
      const reqCols = columns(docs.requirements.length);
      const archCols = docs.architecture.length ? columns(docs.architecture.length) : 0;
      const rows = Math.max(1, Math.min(DOCS_PER_COLUMN, Math.max(docs.requirements.length, docs.architecture.length)));
      const width = Math.max(FRAME_PAD * 2 + reqCols * DOC_W + (reqCols - 1) * DOC_GAP + (archCols ? COLUMN_GAP + archCols * DOC_W + (archCols - 1) * DOC_GAP : 0), FRAME_MIN_WIDTH);
      const height = FRAME_HEADER + FRAME_PAD + rows * DOC_H + (rows - 1) * DOC_GAP;
      // Folded small changes count as part of the iteration: compare with what came before it.
      const diff = docs.snapshot ? (folded.length ? compare(before, docs.snapshot) : { changes: docs.snapshot.changes, removed: docs.snapshot.removed }) : null;
      const counts = Object.values(diff?.changes ?? {});
      const y = top;
      place(
        {
          id: frameId,
          type: "frame",
          position: { x, y },
          data: {
            round: shown,
            snapshot: docs.snapshot,
            branch,
            isHead: !!docs.snapshot && docs.snapshot.id === branch.headSnapshotId,
            docCount: docs.requirements.length + docs.architecture.length,
            folded,
            added: counts.filter((c) => c === "added").length,
            changed: counts.filter((c) => c === "changed").length,
            removed: diff?.removed.length ?? 0,
          },
          width,
          height,
          style: { width, height },
          zIndex: -1,
        },
        width,
        height,
      );
      chain(frameId, undefined, working);
      const change = (key: string) => diff?.changes[key];
      const titles = new Map<string, string>([...docs.requirements, ...docs.architecture].map((d) => [d.key, d.title]));
      const slot = (i: number, firstColumnX: number) => ({
        x: firstColumnX + Math.floor(i / DOCS_PER_COLUMN) * (DOC_W + DOC_GAP),
        y: FRAME_HEADER + (i % DOCS_PER_COLUMN) * (DOC_H + DOC_GAP),
      });
      docs.requirements.forEach((doc, i) => {
        const id = nodeIds.doc(shown.id, doc.key);
        nodes.push({ id, type: "doc", parentId: frameId, extent: "parent", position: slot(i, FRAME_PAD), width: DOC_W, height: DOC_H, data: { kind: "requirements", doc, change: change(doc.key), roundId: shown.id } });
      });
      const archX = FRAME_PAD + reqCols * DOC_W + (reqCols - 1) * DOC_GAP + COLUMN_GAP;
      docs.architecture.forEach((doc, i) => {
        const id = nodeIds.doc(shown.id, doc.key);
        nodes.push({
          id,
          type: "doc",
          parentId: frameId,
          extent: "parent",
          position: slot(i, archX),
          width: DOC_W,
          height: DOC_H,
          data: {
            kind: "architecture",
            doc,
            change: change(doc.key),
            roundId: shown.id,
            supportsTitles: doc.supports.map((k) => titles.get(k) ?? k),
            parentTitle: doc.parent ? titles.get(doc.parent) ?? doc.parent : undefined,
          },
        });
        for (const key of doc.supports) {
          if (!titles.has(key)) continue;
          edges.push({ id: `sup-${id}-${key}`, source: id, sourceHandle: "supports", target: nodeIds.doc(shown.id, key), targetHandle: "supported", className: "supports-edge", zIndex: 1 });
        }
      });

      // Wireframes sit in their own box below the spec box.
      let wfWidth = 0;
      if (docs.wireframes.length) {
        const wfsId = nodeIds.wireframes(shown.id);
        const perRow = Math.min(WF_PER_ROW, docs.wireframes.length);
        const wfRows = Math.ceil(docs.wireframes.length / WF_PER_ROW);
        wfWidth = FRAME_PAD * 2 + perRow * WF_W + (perRow - 1) * WF_GAP;
        const wfHeight = FRAME_HEADER + FRAME_PAD + wfRows * WF_H + (wfRows - 1) * WF_GAP;
        place(
          { id: wfsId, type: "wireframes", position: { x, y: y + height + BELOW_GAP }, data: { round: shown, count: docs.wireframes.length, drafting: !docs.snapshot }, width: wfWidth, height: wfHeight, style: { width: wfWidth, height: wfHeight }, zIndex: -1 },
          wfWidth,
          wfHeight,
        );
        edges.push({ id: `${frameId}->${wfsId}`, source: frameId, sourceHandle: "below", target: wfsId, targetHandle: "above", className: "flow-edge", animated: working });
        const docTitles = new Map(docs.requirements.map((d) => [d.key, d.title]));
        docs.wireframes.forEach((wireframe, i) => {
          const id = nodeIds.wireframe(shown.id, wireframe.key);
          const p = { x: FRAME_PAD + (i % WF_PER_ROW) * (WF_W + WF_GAP), y: FRAME_HEADER + Math.floor(i / WF_PER_ROW) * (WF_H + WF_GAP) };
          nodes.push({ id, type: "wireframe", parentId: wfsId, extent: "parent", position: p, width: WF_W, height: WF_H, data: { wireframe, roundId: shown.id, change: change(wireframe.key), documentTitle: docTitles.get(wireframe.requirementsKey) } });
        });
      }
      const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
      const boxX = (talkStart ?? x) - CONTENTS_PAD;
      const parts = [
        ...(talkStart !== null ? ["prompt", "questions"] : []),
        plural(docs.requirements.length, "requirements doc"),
        ...(docs.architecture.length ? [plural(docs.architecture.length, "architecture doc")] : []),
        ...(docs.wireframes.length ? [plural(docs.wireframes.length, "wireframe")] : []),
      ];
      const wfHeightAll = boxes.get(nodeIds.wireframes(shown.id))?.h;
      const boxW = x + Math.max(width, wfWidth) + CONTENTS_PAD - boxX;
      talkStart = null;
      const boxH = CONTENTS_LABEL + height + (docs.wireframes.length && wfHeightAll ? BELOW_GAP + wfHeightAll : 0) + CONTENTS_PAD;
      nodes.push({
        id: `contents-${shown.id}`,
        type: "contents",
        position: { x: boxX, y: y - CONTENTS_LABEL },
        data: { number: docs.snapshot?.number ?? null, parts },
        width: boxW,
        height: boxH,
        style: { width: boxW, height: boxH },
        zIndex: -2,
        selectable: false,
        draggable: false,
        focusable: false,
      });
      bottom = Math.max(bottom, y - CONTENTS_LABEL + boxH);
      x += Math.max(width, wfWidth) + GAP_X;
      return frameId;
    };

    /** One iteration in full: its round, then either its small changes folded into a loop, or each of them in turn. */
    const fullIteration = (it: Iteration): string[] => {
      const ids = talk(it.round, false);
      const loopId = nodeIds.loop(it.round.id);
      const open = it.small.length > 0 && unravelled.has(loopId);
      const before = ws.snapshots.find((s) => s.id === it.round.baseSnapshotId);
      const shown = open ? it : finalOf(it);
      const frameId = frame(shown.round, open ? [] : it.small.map((s) => s.snapshot), before, false);
      if (!frameId) return ids;
      ids.push(frameId);
      if (it.small.length) {
        edges.push({
          id: loopId,
          source: frameId,
          target: frameId,
          sourceHandle: "loop-out",
          targetHandle: "loop-in",
          type: "loop",
          data: { id: loopId, count: it.small.length, label: it.small.length === 1 ? it.small[0]!.snapshot.smallLabel ?? "Small change" : `${it.small.length} small changes`, unravelled: open } satisfies LoopData,
          zIndex: 2,
        });
      }
      for (const s of [it, ...it.small]) shownAt.set(s.snapshot.id, frameId);
      if (open) {
        for (const step of it.small) {
          ids.push(...talk(step.round, false));
          const id = frame(step.round, [], undefined, false);
          if (id) {
            shownAt.set(step.snapshot.id, id);
            ids.push(id);
          }
        }
      }
      return ids;
    };

    const history = iterations.slice(0, -1);
    const head = iterations.at(-1);
    for (const group of groupByTheme(history)) {
      const first = group[0]!;
      const id = nodeIds.group(first.round.id);
      const data: GroupData = {
        id,
        theme: first.snapshot.theme ?? "Earlier iterations",
        branch,
        snapshots: group.map((it) => it.snapshot),
        smallChanges: group.reduce((n, it) => n + it.small.length, 0),
        last: finalOf(group.at(-1)!).snapshot,
        unravelled: unravelled.has(id),
      };
      if (!data.unravelled) {
        place({ id, type: "history", position: { x, y: top + 20 }, data, width: GROUP_W }, GROUP_W, GROUP_H);
        chain(id);
        for (const it of group) {
          roundEntry.set(it.round.id, id);
          if (it.round.mergeSnapshotId) merges.push({ round: it.round, from: it.round.mergeSnapshotId });
          for (const s of [it, ...it.small]) shownAt.set(s.snapshot.id, id);
        }
        x += GROUP_W + GAP_X;
        continue;
      }
      const headId = nodeIds.groupHead(first.round.id);
      place({ id: headId, type: "historyHead", position: { x, y: top + 40 }, data, width: GROUP_HEAD_W }, GROUP_HEAD_W, 120);
      chain(headId);
      x += GROUP_HEAD_W + GAP_X;
      for (const it of group) fullIteration(it);
    }
    if (head) focus[branch.id] = fullIteration(head).slice(-1);
    if (open) {
      const working = running && open.status === RoundStatus.Working;
      const ids = talk(open, working);
      const draft = frame(open, [], undefined, working);
      focus[branch.id] = draft ? [draft] : ids;
    }
    focus[branch.id] ??= [branchId];
    laneTop = bottom + LANE_GAP;
  }

  // A merge round's line also comes from the head it merged in.
  for (const { round, from } of merges) {
    const source = shownAt.get(from);
    const target = roundEntry.get(round.id);
    if (source && target && source !== target) edges.push({ ...edge(source, target, "merge", false), id: `merge-${round.id}`, className: "flow-edge merge-edge" });
  }
  return { nodes, edges, focus };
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
