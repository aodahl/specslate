import { randomUUID } from "node:crypto";
import { MAIN_BRANCH, ancestors, branchRound, headSnapshot, isOpen, type Branch, type Worksheet } from "../shared/model.ts";

/** A worksheet as it was saved before branches: one line of rounds, and one session. */
type Legacy = Omit<Worksheet, "branches"> & { branches?: Branch[]; sessionId?: string; sessionHost?: string; positions?: unknown };

/**
 * Brings a worksheet saved by an earlier autospec up to date: its rounds and
 * snapshots become the main branch, each snapshot made from the one before.
 * A worksheet that is already up to date comes back unchanged.
 */
export function upgrade(saved: Legacy): Worksheet {
  const ws = saved as Legacy & Worksheet;
  if (!ws.branches) {
    const main: Branch = { id: MAIN_BRANCH, name: "main", createdAt: ws.createdAt, headSnapshotId: ws.snapshots.at(-1)?.id };
    if (ws.sessionId) Object.assign(main, { sessionId: ws.sessionId, sessionHost: ws.sessionHost });
    ws.branches = [main];
    for (const r of ws.rounds) r.branchId ??= MAIN_BRANCH;
    for (const s of ws.snapshots) {
      s.branchId ??= MAIN_BRANCH;
      const round = ws.rounds.find((r) => r.id === s.roundId);
      s.parents ??= round?.baseSnapshotId ? [round.baseSnapshotId] : [];
    }
  }
  delete ws.sessionId;
  delete ws.sessionHost;
  delete ws.positions;
  return ws;
}

/** Why a branch name can't be used, or null when it can. */
export function checkBranchName(ws: Worksheet, name: string): string | null {
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,59}$/u.test(name)) return "A branch name is 1 to 60 letters, digits, spaces, dots, dashes, underscores or slashes, starting with a letter or digit.";
  if (ws.branches.some((b) => b.name.toLowerCase() === name.toLowerCase())) return `There's already a branch "${name}".`;
  return null;
}

/** A new branch whose head is the given snapshot. */
export function newBranch(ws: Worksheet, name: string, fromSnapshotId: string): Branch {
  if (!ws.snapshots.some((s) => s.id === fromSnapshotId)) throw new Error("No such snapshot.");
  const bad = checkBranchName(ws, name);
  if (bad) throw new Error(bad);
  return { id: randomUUID(), name, createdAt: new Date().toISOString(), forkedFrom: fromSnapshotId, headSnapshotId: fromSnapshotId };
}

/** Why one branch can't be merged into another now, or null when it can. */
export function checkMerge(ws: Worksheet, targetId: string, sourceId: string): string | null {
  if (targetId === sourceId) return "Choose another branch to merge.";
  const target = ws.branches.find((b) => b.id === targetId);
  const source = ws.branches.find((b) => b.id === sourceId);
  if (!target || !source) return "No such branch.";
  if (isOpen(branchRound(ws, targetId))) return `Finish the open round on "${target.name}" first.`;
  if (isOpen(branchRound(ws, sourceId))) return `Finish the open round on "${source.name}" first.`;
  const from = headSnapshot(ws, sourceId);
  const into = headSnapshot(ws, targetId);
  if (!from || !into) return "Both branches need a snapshot.";
  if (ancestors(ws, into.id).some((s) => s.id === from.id)) return `"${target.name}" already has everything on "${source.name}".`;
  return null;
}
