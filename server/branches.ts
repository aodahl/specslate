import { randomUUID } from "node:crypto";
import { ancestors, branchRound, headSnapshot, isOpen, type Branch, type Worksheet } from "../shared/model.ts";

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
  for (const branch of [target, source]) if (branch.workingDraft) return `Create a snapshot or discard the draft on "${branch.name}" before merging.`;
  if (isOpen(branchRound(ws, targetId))) return `Finish the open round on "${target.name}" first.`;
  if (isOpen(branchRound(ws, sourceId))) return `Finish the open round on "${source.name}" first.`;
  const from = headSnapshot(ws, sourceId);
  const into = headSnapshot(ws, targetId);
  if (!from || !into) return "Both branches need a snapshot.";
  if (ancestors(ws, into.id).some((s) => s.id === from.id)) return `"${target.name}" already has everything on "${source.name}".`;
  return null;
}
