import { MAIN_BRANCH, RoundStatus, type RequirementsDoc, type Round, type Snapshot, type Wireframe, type Worksheet } from "../shared/model.ts";
import { draftFrom, takeSnapshot, type Draft } from "../server/snapshots.ts";

/** Builds worksheets with history for tests: branches, rounds and the snapshots they ended in. */

export function req(key: string, names: string[] = ["List items"]): RequirementsDoc {
  return {
    key,
    title: `Doc ${key}`,
    acronym: "LI",
    overview: "Lists items.",
    terminology: [],
    requirements: names.map((name, i) => ({
      id: `REQ-LI-00${i + 1}`,
      name,
      userStory: "As a user, I want to see items, so that I can pick one.",
      criteria: [{ id: `AC-LI-00${i + 1}.1`, text: "The list shall show every item." }],
    })),
  };
}

export function wf(key: string, requirementsKey = "a"): Wireframe {
  return { key, title: `WF ${key}`, requirementsKey, covers: ["REQ-LI-001"], summary: "The list screen.", html: "<html><body>List</body></html>" };
}

export function sheet(): Worksheet {
  return {
    id: "00000000-0000-0000-0000-000000000000",
    title: "t",
    folder: "/tmp/project",
    exportDir: "specs/t",
    createdAt: "",
    updatedAt: "",
    branches: [{ id: MAIN_BRANCH, name: "main", createdAt: "" }],
    rounds: [],
    snapshots: [],
  };
}

/** Adds a round on a branch that ends in a snapshot of `draft`, and makes it the branch's head. */
export function iterate(ws: Worksheet, branchId: string, draft: Draft, opts: { theme?: string; small?: boolean; merge?: Snapshot } = {}): { round: Round; snapshot: Snapshot } {
  const branch = ws.branches.find((b) => b.id === branchId)!;
  const base = ws.snapshots.find((s) => s.id === branch.headSnapshotId);
  const n = ws.rounds.length + 1;
  const round: Round = { id: `r${n}`, number: n, branchId, prompt: `prompt ${n}`, createdAt: "", baseSnapshotId: base?.id, mergeSnapshotId: opts.merge?.id, status: RoundStatus.Done, messages: [], questions: [], decisions: [] };
  const snapshot = takeSnapshot(base, draft, {
    roundId: round.id,
    branchId,
    parents: [base?.id, opts.merge?.id].filter((x): x is string => !!x),
    number: ws.snapshots.length + 1,
    summary: `summary ${n}`,
    theme: opts.theme,
    small: opts.small,
    smallLabel: opts.small ? "Reworded" : undefined,
  });
  round.snapshotId = snapshot.id;
  ws.rounds.push(round);
  ws.snapshots.push(snapshot);
  branch.headSnapshotId = snapshot.id;
  return { round, snapshot };
}

/** A round on a branch that is still going: waiting on the user, with its draft. */
export function openRound(ws: Worksheet, branchId: string): Round {
  const branch = ws.branches.find((b) => b.id === branchId)!;
  const base = ws.snapshots.find((s) => s.id === branch.headSnapshotId);
  const n = ws.rounds.length + 1;
  const round: Round = { id: `r${n}`, number: n, branchId, prompt: `prompt ${n}`, createdAt: "", baseSnapshotId: base?.id, status: RoundStatus.AwaitingAnswers, messages: [], questions: [], decisions: [], draft: draftFrom(base) };
  ws.rounds.push(round);
  return round;
}
