import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorksheetStore } from "../server/store.ts";
import { FolderReader } from "../server/folder.ts";

test("worksheets are saved in their folder's .autospec/worksheets and listed per folder", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "autospec-store-")));
  try {
    const a = join(base, "a");
    const b = join(base, "b");
    const store = new WorksheetStore();
    const one = await store.create("One", a, "specs/one");
    await store.create("Two", b, "specs/two");
    await store.update(one.id, (w) => void (w.title = "One, renamed"));
    assert.deepEqual(await readdir(join(a, ".autospec", "worksheets")), [`${one.id}.json`]);
    assert.deepEqual((await store.list(a)).map((s) => s.title), ["One, renamed"]);
    assert.deepEqual((await store.list(b)).map((s) => s.title), ["Two"]);
    assert.equal(store.folderOf(one.id), a);

    // A fresh server finds the worksheet once the folder is opened, even if the repo was moved or cloned elsewhere.
    const moved = join(base, "moved");
    await cp(a, moved, { recursive: true });
    const fresh = new WorksheetStore();
    await assert.rejects(fresh.get(one.id), /No worksheet/);
    assert.deepEqual(await fresh.open(moved), [one.id]);
    assert.deepEqual(await fresh.open(moved), [], "a folder is only opened once");
    const reloaded = await fresh.get(one.id);
    assert.equal(reloaded.title, "One, renamed");
    assert.equal(reloaded.folder, moved);
    assert.deepEqual(await fresh.list(join(base, "empty")), []);

    // The agent doesn't see saved worksheets.
    const reader = new FolderReader(a);
    assert.match(await reader.list(".", 3), /worksheets\/ \(skipped\)/);
    await assert.rejects(reader.read(`.autospec/worksheets/${one.id}.json`), /isn't read/);
    assert.equal(await reader.search("One"), "No matches.");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("a new conversation gets a recap of the worksheet so far", async () => {
  const { recap } = await import("../server/worksheetAgent.ts");
  const { RoundStatus, DecisionSource } = await import("../shared/model.ts");
  const ws = {
    id: "00000000-0000-0000-0000-000000000000", title: "t", folder: "/x", exportDir: "specs/t", createdAt: "", updatedAt: "", branches: [{ id: "main", name: "main", createdAt: "" }],
    snapshots: [{ id: "s1", number: 1, roundId: "r1", branchId: "main", parents: [], createdAt: "", summary: "Lists items.", requirements: [], architecture: [], wireframes: [], changes: {}, removed: [] }],
    rounds: [
      { id: "r1", number: 1, branchId: "main", prompt: "build it", createdAt: "", status: RoundStatus.Done, messages: [], questions: [], decisions: [], snapshotId: "s1" },
      { id: "r2", number: 2, branchId: "main", baseSnapshotId: "s1", prompt: "add sorting", createdAt: "", status: RoundStatus.AwaitingAnswers, messages: [], decisions: [{ id: "d", title: "Sort by name", detail: "Default.", source: DecisionSource.Agent }], questions: [{ id: "q1", text: "Which order?", options: [], answer: "Newest first" }] },
    ],
  };
  const text = recap(ws, "r2");
  assert.match(text, /Round 1 on main: "build it" → snapshot 1: Lists items\./);
  assert.match(text, /Asked \(q1\): Which order\? → Newest first/);
  assert.match(text, /Decided \(agent\): Sort by name/);
});

test("deleting a worksheet removes its file and forgets it", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "autospec-store-")));
  try {
    const store = new WorksheetStore();
    const one = await store.create("One", base, "specs/one");
    const two = await store.create("Two", base, "specs/two");
    await store.remove(one.id);
    assert.deepEqual(await readdir(join(base, ".autospec", "worksheets")), [`${two.id}.json`]);
    assert.deepEqual((await store.list(base)).map((s) => s.title), ["Two"]);
    await assert.rejects(store.get(one.id), /No worksheet/);
    await assert.rejects(store.remove(one.id), /No worksheet/);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
