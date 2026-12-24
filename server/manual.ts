import { randomUUID } from "node:crypto";
import { branchOf, branchRound, headSnapshot, isOpen, RoundStatus, type Worksheet } from "../shared/model.ts";
import { applyEdits, editSummary, type DraftAction } from "../shared/manual.ts";
import { checkDraft, takeSnapshot } from "./snapshots.ts";

export function changeDraft(ws: Worksheet, input: DraftAction) {
  const branch = branchOf(ws, input.branchId);
  const base = headSnapshot(ws, input.branchId);
  const draft = branch?.workingDraft;
  if (!branch || !base || base.id !== input.baseSnapshotId || (draft?.revision ?? null) !== input.revision ||
      (draft && draft.baseSnapshotId !== base.id))
    throw new Error("This draft changed elsewhere. Copy any unsaved text and reopen the document.");
  if (isOpen(branchRound(ws, branch.id))) throw new Error("Finish the open round before editing.");
  if (input.action === "save" || input.action === "discard") {
    const edits = input.action === "discard" ? [] : input.edits;
    if (!Array.isArray(edits)) throw new Error("Expected text edits.");
    const { changes } = applyEdits(base, edits);
    if (!changes.length) delete branch.workingDraft;
    else branch.workingDraft = { baseSnapshotId: base.id, revision: randomUUID(), updatedAt: new Date().toISOString(), edits: changes };
    return { revision: branch.workingDraft?.revision ?? null };
  }
  if (input.action !== "snapshot" || !draft) throw new Error("There are no edits to record.");
  const { contents } = applyEdits(base, draft.edits, true);
  const problem = checkDraft(contents);
  if (problem) throw new Error(problem);
  const summary = input.summary?.trim() || editSummary(draft.edits);
  if (summary.length > 500) throw new Error("Use at most 500 characters for the summary.");
  const small = input.small === true && base.branchId === branch.id;
  const snap = takeSnapshot(base, contents, {
    branchId: branch.id, roundId: randomUUID(), number: ws.snapshots.length + 1, parents: [base.id],
    theme: base.theme, summary, small, smallLabel: editSummary(draft.edits),
  });
  ws.rounds.push({
    id: snap.roundId, number: Math.max(0, ...ws.rounds.map(r => r.number)) + 1, manual: true,
    branchId: branch.id, baseSnapshotId: base.id, snapshotId: snap.id, createdAt: snap.createdAt,
    prompt: "", messages: [], questions: [], decisions: [], status: RoundStatus.Done,
  });
  ws.snapshots.push(snap);
  branch.headSnapshotId = snap.id;
  delete branch.mergedInto;
  delete branch.workingDraft;
  return { revision: null, snapshotId: snap.id };
}
