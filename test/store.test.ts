import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorksheetStore } from "../server/store.ts";
import { FolderReader } from "../server/folder.ts";

import { openDatabase } from "../server/database.ts";
import { iterate, req } from "./history.ts";

test("SQLite persists across moves, isolates projects and protects private data", async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "specslate-store-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const a = join(base, "a"), moved = join(base, "moved");
  await mkdir(join(a, ".specslate"), { recursive: true });
  const store = new WorksheetStore(a, openDatabase(join(a, ".specslate/specslate.db")));
  const one = await store.create("One", "specs/one");
  await store.update(one.id, w => void (w.title = "One, renamed"));
  assert.deepEqual((await store.list()).map(s => s.title), ["One, renamed"]);
  const reader = new FolderReader(a);
  assert.match(await reader.list(".", 3), /specslate\/ \(skipped\)/);
  await assert.rejects(reader.read(".specslate/specslate.db"), /isn't read/);
  assert.equal(await reader.search("One"), "No matches.");
  store.db.close();
  await rename(a, moved);
  const fresh = new WorksheetStore(moved, openDatabase(join(moved, ".specslate/specslate.db")));
  assert.equal((await fresh.get(one.id)).folder, moved);
  assert.equal((await fresh.get(one.id)).title, "One, renamed");
  await fresh.remove(one.id);
  await assert.rejects(fresh.get(one.id), /No worksheet/);
  await assert.rejects(fresh.remove(one.id), /No worksheet/);
  assert.equal(fresh.db.prepare("SELECT count(*) AS n FROM records").get()?.n, 0);
  fresh.db.close();
});

test("changes commit before notification and failed writes roll back", async () => {
  const store = new WorksheetStore("/project", openDatabase(":memory:"));
  const ws = await store.create("One", "specs/one");
  const events: string[] = [];
  store.subscribe(ws.id, () => events.push(store.read(ws.id).title), () => {});
  await store.update(ws.id, w => {
    w.title = "Committed";
    iterate(w, "main", { requirements: [req("a")], architecture: [], wireframes: [] });
  });
  await assert.rejects(store.update(ws.id, w => {
    w.title = "Failed";
    w.snapshots[0]!.summary = "Changed";
  }), /immutable/);
  await assert.rejects(store.create("committed", "specs/new"), /UNIQUE/);
  await assert.rejects(store.create("other", "specs/one"), /UNIQUE/);
  assert.equal(store.read(ws.id).title, "Committed");
  assert.deepEqual(events, ["Committed"]);
  store.db.close();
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
