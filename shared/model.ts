import type { AgentChoice } from "./agent.ts";

/**
 * The worksheet's data model, shared by the server and the page.
 *
 * A worksheet belongs to a folder on the user's machine, which the agent may
 * read. It is a chain of rounds. Each round starts from the previous snapshot
 * of documents (none for the first), takes one prompt from the user, holds the
 * agent's discussion (questions, answers, decisions), and ends in a new
 * snapshot. A requirements document holds user stories with acceptance
 * criteria; an architecture document holds Architecture Decision Records.
 */

export const RoundStatus = {
  /** The agent is working on the round. */
  Working: "working",
  /** The agent asked questions and waits for the user's answers. */
  AwaitingAnswers: "awaiting_answers",
  /** The round ended in a snapshot. */
  Done: "done",
  /** The agent stopped with an error; the user can retry. */
  Failed: "failed",
} as const;
export type RoundStatus = (typeof RoundStatus)[keyof typeof RoundStatus];

export const DecisionSource = {
  /** The user chose it, usually by answering a question. */
  User: "user",
  /** The agent assumed it, as a sensible default the user can override. */
  Agent: "agent",
} as const;
export type DecisionSource = (typeof DecisionSource)[keyof typeof DecisionSource];

export const ChangeKind = {
  Added: "added",
  Changed: "changed",
  Unchanged: "unchanged",
} as const;
export type ChangeKind = (typeof ChangeKind)[keyof typeof ChangeKind];

export interface Term {
  term: string;
  definition: string;
}

export interface AcceptanceCriterion {
  /** AC-<ACRONYM>-NNN.N */
  id: string;
  text: string;
}

export interface Requirement {
  /** REQ-<ACRONYM>-NNN */
  id: string;
  name: string;
  userStory: string;
  criteria: AcceptanceCriterion[];
}

/** A document in another feature (worksheet) of the same project folder. */
export interface RelatedDoc {
  /** The other feature's worksheet id. */
  feature: string;
  /** The document's key in that feature's latest snapshot. */
  key: string;
}

export interface RequirementsDoc {
  /** Stable key within the worksheet, kept across snapshots (e.g. "req-checkout"). */
  key: string;
  title: string;
  acronym: string;
  overview: string;
  terminology: Term[];
  requirements: Requirement[];
  /** Documents in other features this one depends on or overlaps with. */
  related?: RelatedDoc[];
}

export interface AdrSupersession {
  documentKey: string;
  adrId: string;
  reason: string;
}

export interface Adr {
  supersedes?: AdrSupersession[];
  /** ADR-NNN */
  id: string;
  title: string;
  decision: string;
  context?: string;
  consequences?: string;
}

export interface ArchitectureDoc {
  /** Stable key within the worksheet, kept across snapshots (e.g. "arch-storage"). */
  key: string;
  title: string;
  capabilitySummary: string;
  terminology: Term[];
  adrs: Adr[];
  /** Keys of the requirements documents this document's decisions enable or constrain. */
  supports: string[];
  /** Key of the parent architecture document, for a child document. */
  parent?: string;
  /** Documents in other features this one depends on or builds on. */
  related?: RelatedDoc[];
}

/**
 * An interactive, low-fidelity HTML wireframe of one requirements document's
 * screens: derived from the requirements, never adding behavior of its own.
 */
export interface Wireframe {
  /** Stable key within the worksheet, kept across snapshots (e.g. "wf-checkout"). */
  key: string;
  title: string;
  /** Key of the requirements document it depicts. */
  requirementsKey: string;
  /** The requirement IDs it covers (REQ-...). */
  covers: string[];
  /** One or two sentences: which journey and states it shows. */
  summary: string;
  /** A self-contained HTML document: inline CSS and JavaScript, no network access. */
  html: string;
}

export interface Snapshot {
  id: string;
  /** 1 for the first snapshot. */
  number: number;
  roundId: string;
  /** The branch it was taken on. */
  branchId: string;
  /**
   * The snapshots it was made from: none for the first, the snapshot its
   * round started from, and for a merge also the head of the branch merged in.
   */
  parents: string[];
  createdAt: string;
  /** One or two sentences on what this snapshot holds or changed. */
  summary: string;
  /**
   * A small change, such as rewording, that the worksheet folds into the
   * iteration before it. The agent says so, and only a snapshot that adds or
   * removes nothing can be one.
   */
  small?: boolean;
  /** For a small change: a few words for the worksheet, e.g. "Reworded 3 criteria". */
  smallLabel?: string;
  /**
   * The line of work it belongs to, e.g. "Voting and shopping list". Earlier
   * iterations of a branch with the same theme roll up into one group.
   */
  theme?: string;
  requirements: RequirementsDoc[];
  architecture: ArchitectureDoc[];
  wireframes: Wireframe[];
  /** How each document and wireframe compares with the previous snapshot, by key. */
  changes: Record<string, ChangeKind>;
  /** Keys of documents the previous snapshot had and this one dropped. */
  removed: string[];
  /** The last time this snapshot was exported to files. */
  export?: SnapshotExport;
}

export interface SnapshotExport {
  at: string;
  /** The folder the files were written to, relative to the worksheet's folder. */
  dir: string;
  /** How many files were written. */
  files: number;
}

export interface QuestionOption {
  label: string;
  description?: string;
}

export interface Question {
  id: string;
  text: string;
  /** Why the answer matters: which requirement or architecture decision it settles. */
  why?: string;
  options: QuestionOption[];
  /** The user's answer: an option's label or their own words. */
  answer?: string;
}

export interface Decision {
  id: string;
  title: string;
  detail: string;
  source: DecisionSource;
  /** The question this decision answers, if any. */
  questionId?: string;
}

export const MessageRole = {
  User: "user",
  Agent: "agent",
} as const;
export type MessageRole = (typeof MessageRole)[keyof typeof MessageRole];

export interface ChatMessage {
  role: MessageRole;
  text: string;
  at: string;
}

export interface GenerationStep extends AgentChoice {
  /** Distinct documents and wireframes written by this invocation. */
  keys: string[];
  costUsd?: number;
}

export interface Round {
  steps?: GenerationStep[];
  fastForward?: boolean;
  manual?: boolean;
  buildSource?: import("./build.ts").BuildSource;
  id: string;
  /** 1 for the first round. */
  number: number;
  prompt: string;
  createdAt: string;
  /** The branch the round works on. */
  branchId: string;
  /** The snapshot this round started from: the branch's head. None for the first round. */
  baseSnapshotId?: string;
  /** For a merge round: the head of the branch being merged into this one. */
  mergeSnapshotId?: string;
  /** For a merge round: the branch being merged into this one. */
  mergeBranchId?: string;
  status: RoundStatus;
  messages: ChatMessage[];
  questions: Question[];
  decisions: Decision[];
  /** The snapshot the round ended in. */
  snapshotId?: string;
  error?: string;
  /** What all the agent's steps in this round cost, in US dollars. */
  costUsd?: number;
  /** The documents as the agent is writing them, before the snapshot is taken. */
  draft?: { requirements: RequirementsDoc[]; architecture: ArchitectureDoc[]; wireframes: Wireframe[] };
  /** The last message sent to the agent, so a failed step can be retried. */
  lastInput?: string;
}

export interface Worksheet {
  id: string;
  title: string;
  /**
   * The folder on the user's machine the worksheet belongs to, as an absolute
   * real path. The agent may read it, its .specslate/rules override the
   * built-in writing rules, and snapshots export into it.
   */
  folder: string;
  /** Where snapshots export to, relative to the folder (e.g. "specs/meal-planner"). */
  exportDir: string;
  createdAt: string;
  updatedAt: string;
  /** The main branch first, then the others in the order they were made. */
  branches: Branch[];
  /** Every round, of every branch, in the order they were started. */
  rounds: Round[];
  /** Every snapshot, of every branch, in the order they were taken. */
  snapshots: Snapshot[];
}

/** The id of the branch every worksheet starts on. */
export const MAIN_BRANCH = "main";

/**
 * A line of iterations, like a git branch. Each has its own head and its own
 * conversation with the agent. Other features see the main branch's head.
 */
export interface Branch {
  workingDraft?: WorkingDraft;
  id: string;
  name: string;
  createdAt: string;
  /** The snapshot it was branched from. The main branch has none. */
  forkedFrom?: string;
  /** Its latest snapshot: where its next round starts. */
  headSnapshotId?: string;
  /** The branch it was last merged into, while it has nothing new since. */
  mergedInto?: string;
  /** The agent's Claude Agent SDK session for this branch, resumed for each step of the conversation. */
  sessionId?: string;
  /**
   * The machine and specslate install the session lives on. Sessions are
   * local, so a worksheet opened anywhere else starts a new one.
   */
  sessionHost?: string;
}

/** Another feature of the same folder, as a worksheet shows it: its name and latest documents. */
export interface FeatureSummary {
  id: string;
  title: string;
  exportDir: string;
  /** The latest snapshot's summary, if it has one. */
  summary?: string;
  docs: { key: string; title: string; kind: "requirements" | "architecture" }[];
}

export interface WorksheetSummary {
  id: string;
  title: string;
  folder: string;
  exportDir: string;
  updatedAt: string;
  rounds: number;
  snapshots: number;
}

/** A line of agent progress, streamed to the page while the agent works. */
export interface ActivityEvent {
  at: string;
  text: string;
}

export function branchOf(ws: Worksheet, branchId: string): Branch | undefined {
  return ws.branches.find((b) => b.id === branchId);
}

/** A branch's latest snapshot. With no branch named, the main branch's: the one other features and exports go by. */
export function headSnapshot(ws: Worksheet, branchId: string = MAIN_BRANCH): Snapshot | undefined {
  const id = branchOf(ws, branchId)?.headSnapshotId;
  return ws.snapshots.find((s) => s.id === id);
}

/** A branch's latest round, which may still be open. */
export function branchRound(ws: Worksheet, branchId: string): Round | undefined {
  return ws.rounds.findLast((r) => r.branchId === branchId);
}

/** Whether a round is still going: the agent working, or waiting on the user. */
export function isOpen(round: Round | undefined): boolean {
  return !!round && (round.status === RoundStatus.Working || round.status === RoundStatus.AwaitingAnswers);
}

/** A snapshot and the ones before it, nearest first, following every parent. */
export function ancestors(ws: Worksheet, snapshotId: string | undefined): Snapshot[] {
  const byId = new Map(ws.snapshots.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const out: Snapshot[] = [];
  const queue = snapshotId ? [snapshotId] : [];
  while (queue.length) {
    const s = byId.get(queue.shift()!);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
    queue.push(...s.parents);
  }
  return out;
}

/** The latest snapshot two snapshots both come from, if any. */
export function commonAncestor(ws: Worksheet, a: string, b: string): Snapshot | undefined {
  const ofA = new Set(ancestors(ws, a).map((s) => s.id));
  return ancestors(ws, b)
    .filter((s) => ofA.has(s.id))
    .sort((x, y) => y.number - x.number)[0];
}

/** A snapshot's first-parent line back to the first snapshot, oldest first: the history a branch's head was built on. */
export function lineage(ws: Worksheet, snapshotId: string | undefined): Snapshot[] {
  const byId = new Map(ws.snapshots.map((s) => [s.id, s]));
  const out: Snapshot[] = [];
  for (let s = snapshotId ? byId.get(snapshotId) : undefined; s; s = s.parents[0] ? byId.get(s.parents[0]) : undefined) out.unshift(s);
  return out;
}

/** A related document as "Feature › Document", for showing and copying. */
export function relatedName(r: RelatedDoc, features: FeatureSummary[]): string {
  const f = features.find((x) => x.id === r.feature);
  const d = f?.docs.find((x) => x.key === r.key);
  return f ? `${f.title} › ${d?.title ?? r.key}` : `${r.feature}/${r.key}`;
}

export interface TextEdit {
  key: string;
  field: string;
  value: string;
}

export interface WorkingDraft {
  baseSnapshotId: string;
  revision: string;
  updatedAt: string;
  edits: TextEdit[];
}
