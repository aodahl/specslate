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

export interface Adr {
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
  createdAt: string;
  /** One or two sentences on what this snapshot holds or changed. */
  summary: string;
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

export interface Round {
  id: string;
  /** 1 for the first round. */
  number: number;
  prompt: string;
  createdAt: string;
  /** The snapshot this round started from; none for the first round. */
  baseSnapshotId?: string;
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
   * real path. The agent may read it, its .autospec/rules override the
   * built-in writing rules, and snapshots export into it.
   */
  folder: string;
  /** Where snapshots export to, relative to the folder (e.g. "specs/meal-planner"). */
  exportDir: string;
  createdAt: string;
  updatedAt: string;
  rounds: Round[];
  snapshots: Snapshot[];
  /** The agent's Claude Agent SDK session, resumed for each step of the conversation. */
  sessionId?: string;
  /**
   * The machine and autospec install the session lives on. Sessions are
   * local, so a worksheet opened anywhere else starts a new one.
   */
  sessionHost?: string;
  /** Where the user moved worksheet nodes, by node id. */
  positions: Record<string, { x: number; y: number }>;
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

export function latestSnapshot(ws: Worksheet): Snapshot | undefined {
  return ws.snapshots[ws.snapshots.length - 1];
}

export function currentRound(ws: Worksheet): Round | undefined {
  return ws.rounds[ws.rounds.length - 1];
}

/** A related document as "Feature › Document", for showing and copying. */
export function relatedName(r: RelatedDoc, features: FeatureSummary[]): string {
  const f = features.find((x) => x.id === r.feature);
  const d = f?.docs.find((x) => x.key === r.key);
  return f ? `${f.title} › ${d?.title ?? r.key}` : `${r.feature}/${r.key}`;
}
