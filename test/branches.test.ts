import { test } from "node:test";
import assert from "node:assert/strict";
import { ancestors, commonAncestor, lineage, MAIN_BRANCH } from "../shared/model.ts";
import { structuralChanges } from "../shared/diff.ts";
import { checkBranchName, checkMerge, newBranch, upgrade } from "../server/branches.ts";
import { iterate, openRound, req, sheet, wf } from "./history.ts";

test("only a change that adds and removes nothing is small", () => {
  const base = { requirements: [req("a", ["List", "Sort"])], architecture: [], wireframes: [wf("w")] };
  assert.deepEqual(structuralChanges(base, { ...base, requirements: [req("a", ["List all", "Sort by name"])] }), [], "renaming requirements is a small change");
  assert.match(structuralChanges(base, { ...base, requirements: [req("a", ["List", "Sort", "Filter"])] }).join(), /adds REQ-LI-003, AC-LI-003.1 to "a"/);
  assert.match(structuralChanges(base, { ...base, requirements: [req("a", ["List"])] }).join(), /removes REQ-LI-002/);
  assert.match(structuralChanges(base, { ...base, wireframes: [] }).join(), /removes "w"/);
  assert.match(structuralChanges(base, { ...base, requirements: [...base.requirements, req("b")] }).join(), /adds "b"/);
});

test("snapshots know where they came from, across branches", () => {
  const ws = sheet();
  const { snapshot: s1 } = iterate(ws, MAIN_BRANCH, { requirements: [req("a")], architecture: [], wireframes: [] });
  const { snapshot: s2 } = iterate(ws, MAIN_BRANCH, { requirements: [req("a"), req("b")], architecture: [], wireframes: [] });
  const branch = newBranch(ws, "try c", s1.id);
  ws.branches.push(branch);
  const { snapshot: s3 } = iterate(ws, branch.id, { requirements: [req("a"), req("c")], architecture: [], wireframes: [] });
  assert.equal(commonAncestor(ws, s2.id, s3.id)?.id, s1.id);
  assert.deepEqual(lineage(ws, s3.id).map((s) => s.number), [1, 3]);
  const { snapshot: m } = iterate(ws, MAIN_BRANCH, { requirements: [req("a"), req("b"), req("c")], architecture: [], wireframes: [] }, { merge: s3 });
  assert.deepEqual(m.parents, [s2.id, s3.id]);
  assert.deepEqual(new Set(ancestors(ws, m.id).map((s) => s.number)), new Set([4, 3, 2, 1]));
});

test("branch names are checked, and a merge needs something new and no open rounds", () => {
  const ws = sheet();
  const { snapshot: s1 } = iterate(ws, MAIN_BRANCH, { requirements: [req("a")], architecture: [], wireframes: [] });
  assert.match(checkBranchName(ws, "Main")!, /already a branch/);
  assert.match(checkBranchName(ws, " leading space")!, /starting with a letter or digit/);
  assert.equal(checkBranchName(ws, "guest checkout"), null);
  const branch = newBranch(ws, "guest checkout", s1.id);
  ws.branches.push(branch);
  assert.match(checkMerge(ws, MAIN_BRANCH, branch.id)!, /already has everything/, "a branch with nothing new has nothing to merge");
  iterate(ws, branch.id, { requirements: [req("a"), req("g")], architecture: [], wireframes: [] });
  assert.equal(checkMerge(ws, MAIN_BRANCH, branch.id), null);
  openRound(ws, MAIN_BRANCH);
  assert.match(checkMerge(ws, MAIN_BRANCH, branch.id)!, /Finish the open round on "main"/);
});

test("a worksheet saved before branches becomes the main branch", () => {
  const saved = {
    id: "00000000-0000-0000-0000-000000000000",
    title: "t",
    folder: "/x",
    exportDir: "specs/t",
    createdAt: "then",
    updatedAt: "",
    sessionId: "sess",
    sessionHost: "here",
    positions: { a: { x: 1, y: 2 } },
    rounds: [
      { id: "r1", number: 1, prompt: "p", createdAt: "", status: "done", messages: [], questions: [], decisions: [], snapshotId: "s1" },
      { id: "r2", number: 2, prompt: "q", createdAt: "", baseSnapshotId: "s1", status: "done", messages: [], questions: [], decisions: [], snapshotId: "s2" },
    ],
    snapshots: [
      { id: "s1", number: 1, roundId: "r1", createdAt: "", summary: "", requirements: [], architecture: [], wireframes: [], changes: {}, removed: [] },
      { id: "s2", number: 2, roundId: "r2", createdAt: "", summary: "", requirements: [], architecture: [], wireframes: [], changes: {}, removed: [] },
    ],
  };
  const ws = upgrade(saved as never);
  assert.deepEqual(ws.branches, [{ id: MAIN_BRANCH, name: "main", createdAt: "then", headSnapshotId: "s2", sessionId: "sess", sessionHost: "here" }]);
  assert.ok(ws.rounds.every((r) => r.branchId === MAIN_BRANCH));
  assert.deepEqual(ws.snapshots.map((s) => s.parents), [[], ["s1"]]);
  assert.ok(!("positions" in ws) && !("sessionId" in ws));
  assert.equal(upgrade(structuredClone(ws)).branches.length, 1, "upgrading again changes nothing");
});

test("merging a branch whose target has nothing new takes it as it is, without the agent", async () => {
  const { mkdtemp, realpath, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { WorksheetStore } = await import("../server/store.ts");
  const { WorksheetAgent } = await import("../server/worksheetAgent.ts");
  const folder = await realpath(await mkdtemp(join(tmpdir(), "autospec-merge-")));
  try {
    const store = new WorksheetStore();
    const created = await store.create("Lists", folder, "specs/lists");
    let branchId = "";
    await store.update(created.id, (ws) => {
      const { snapshot } = iterate(ws, MAIN_BRANCH, { requirements: [req("a")], architecture: [], wireframes: [] });
      const branch = newBranch(ws, "try b", snapshot.id);
      ws.branches.push(branch);
      branchId = branch.id;
      iterate(ws, branch.id, { requirements: [req("a"), req("b")], architecture: [], wireframes: [] });
      ws.branches.push(newBranch(ws, "same head", ws.branches[1]!.headSnapshotId!));
    });
    // The runner is never called: a merge like this needs no agent.
    const agent = new WorksheetAgent(store, {} as never, "rules", "here");
    await agent.merge(created.id, MAIN_BRANCH, branchId, "");
    const ws = await store.get(created.id);
    const head = ws.snapshots.find((s) => s.id === ws.branches[0]!.headSnapshotId)!;
    assert.deepEqual(head.requirements.map((d) => d.key), ["a", "b"]);
    assert.equal(head.parents.length, 2);
    assert.equal(ws.branches[1]!.mergedInto, MAIN_BRANCH, "the merged branch is marked");
    assert.equal(ws.branches[2]!.mergedInto, undefined, "another branch at the same snapshot isn't");
    assert.equal(ws.rounds.at(-1)!.mergeBranchId, branchId);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
