import assert from "node:assert/strict";
import { test } from "node:test";
import { checkMerge, newBranch } from "../server/branches.ts";
import { openDatabase } from "../server/database.ts";
import { changeDraft } from "../server/manual.ts";
import { WorksheetStore } from "../server/store.ts";
import { WorksheetAgent } from "../server/worksheetAgent.ts";
import type { Worksheet } from "../shared/model.ts";
import { buildGraph, nodeIds } from "../web/src/graph.ts";
import { iterate, openRound, req, sheet, wf } from "./history.ts";

function setup(ws: Worksheet) {
  const { snapshot } = iterate(ws, "main", {
    requirements: [req("a")], wireframes: [wf("w")],
    architecture: [{
      key: "storage", title: "Storage", terminology: [], capabilitySummary: "Store lists", supports: ["a"],
      adrs: [{ id: "ADR-001", title: "Database", decision: "Use SQLite" }],
    }],
  }, { theme: "Lists" });
  return { branchId: "main", baseSnapshotId: snapshot.id, revision: null };
}

const edits = [
  { key: "a", field: "criterion.0.0", value: "Show the first ten items." },
  { key: "storage", field: "context.0", value: "Lists can be large." },
];

test("autosaves persist in SQLite, reject stale writers and create one immutable manual iteration", async t => {
  const store = new WorksheetStore(process.cwd(), openDatabase(":memory:"));
  t.after(() => store.db.close());
  const { id } = await store.create("Lists", "lists");
  const input = await store.update(id, setup);
  const base = store.read(id).snapshots[0]!;
  const first = await store.update(id, w => changeDraft(w, { ...input, action: "save", edits: edits.slice(0, 1) }));
  const second = await store.update(id, w => changeDraft(w, { ...input, ...first, action: "save", edits }));
  await assert.rejects(store.update(id, w => changeDraft(w, { ...input, ...first, action: "discard" })), /elsewhere/);
  assert.equal(store.read(id).snapshots.length, 1);
  assert.deepEqual(store.read(id).branches[0]?.workingDraft?.edits, edits);
  await store.update(id, w => changeDraft(w, { ...input, ...second, action: "snapshot", summary: "Limit list length" }));
  const ws = store.read(id);
  assert.deepEqual(ws.snapshots[0], base);
  assert.equal(ws.snapshots.length, 2);
  const snap = ws.snapshots[1]!;
  assert.equal(snap.summary, "Limit list length");
  assert.equal(snap.requirements[0]?.requirements[0]?.criteria[0]?.text, edits[0]!.value);
  assert.equal(snap.architecture[0]?.adrs[0]?.context, edits[1]!.value);
  assert.deepEqual(snap.wireframes, base.wireframes);
  assert.deepEqual(snap.parents, [base.id]);
  assert.equal(ws.branches[0]?.workingDraft, undefined);
  assert.equal(ws.rounds[1]?.manual, true);
  assert.deepEqual(ws.rounds[1]?.messages, []);
  const graph = buildGraph(ws, false);
  assert.ok(!graph.nodes.some(n => n.id === nodeIds.discussion(snap.roundId)));
  assert.ok(graph.edges.some(e => e.source === nodeIds.prompt(snap.roundId) && e.target === nodeIds.frame(snap.roundId)));
  assert.throws(() => changeDraft(ws, { ...input, action: "save", edits }), /elsewhere/);
});

test("only text can change, empty fields can be drafted, reverting clears the draft", () => {
  const ws = sheet();
  const input = setup(ws);
  for (const field of ["id", "key", "supports", "__proto__", "criterion.1.0"]) {
    assert.throws(() => changeDraft(ws, { ...input, action: "save", edits: [{ key: "a", field, value: "x" }] }), /Invalid/);
  }
  const next = changeDraft(ws, { ...input, action: "save", edits: [{ key: "a", field: "title", value: "" }] });
  assert.throws(() => changeDraft(ws, { ...input, ...next, action: "snapshot" }), /Document title/);
  changeDraft(ws, { ...input, ...next, action: "save", edits: [{ key: "a", field: "title", value: "Doc a" }] });
  assert.equal(ws.branches[0]?.workingDraft, undefined);
  assert.equal(ws.snapshots.length, 1);
  openRound(ws, "main");
  assert.throws(() => changeDraft(ws, { ...input, action: "save", edits }), /open round/);
});

test("fork drafts stay independent, block merges and cannot fold into another branch", () => {
  const ws = sheet();
  const input = setup(ws);
  const fork = newBranch(ws, "Alternative", input.baseSnapshotId);
  ws.branches.push(fork);
  const other = { ...input, branchId: fork.id };
  const token = changeDraft(ws, { ...other, action: "save", edits });
  assert.match(checkMerge(ws, "main", fork.id)!, /draft/);
  assert.match(checkMerge(ws, fork.id, "main")!, /draft/);
  const main = changeDraft(ws, { ...input, action: "save", edits });
  changeDraft(ws, { ...other, ...token, action: "snapshot", small: true });
  assert.ok(!ws.snapshots.at(-1)?.small);
  assert.equal(ws.branches[0]?.headSnapshotId, input.baseSnapshotId);
  changeDraft(ws, { ...input, ...main, action: "discard" });
  assert.equal(checkMerge(ws, "main", fork.id), null);
  const again = changeDraft(ws, { ...input, action: "save", edits });
  changeDraft(ws, { ...input, ...again, action: "snapshot", small: true });
  assert.equal(ws.snapshots.at(-1)?.small, true);
});

test("a prompt checkpoints edits before the agent reads the draft", async t => {
  const store = new WorksheetStore(process.cwd(), openDatabase(":memory:"));
  t.after(() => store.db.close());
  const { id } = await store.create("Lists", "lists");
  await store.update(id, ws => changeDraft(ws, { ...setup(ws), action: "save", edits }));
  let prompt = "";
  const agent = new WorksheetAgent(store, { async run(input) {
    prompt = input.prompt;
    return { sessionId: "fake", costUsd: 0, result: "Ready" };
  } }, "rules", "here");
  await agent.startRound(id, "main", "Update the wireframe");
  while (agent.isRunning(id)) await new Promise(resolve => setTimeout(resolve, 10));
  const ws = store.read(id);
  assert.equal(ws.snapshots.length, 2);
  assert.equal(ws.rounds[2]?.baseSnapshotId, ws.snapshots[1]?.id);
  assert.deepEqual(ws.rounds[2]?.draft?.architecture, ws.snapshots[1]?.architecture);
  assert.match(prompt, /AC-LI-001.1/);
  assert.match(prompt, /ADR-001 · Context/);
});

test("the worksheet API returns draft revisions and refuses a stale snapshot request", async t => {
  const { serve } = await import("../server/main.ts");
  const store = new WorksheetStore(process.cwd(), openDatabase(":memory:"));
  const { id } = await store.create("Lists", "lists");
  const input = await store.update(id, setup);
  const server = await serve(store, process.cwd(), 0, false);
  t.after(() => { server.close(); store.db.close(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const root = `http://127.0.0.1:${address.port}/api`;
  const { instance } = await (await fetch(root + "/config")).json();
  const post = (data: object) => fetch(root + "/worksheets/" + id + "/draft", {
    method: "POST", headers: { "x-specslate-instance": instance }, body: JSON.stringify({ ...input, ...data }),
  });
  const save = await post({ action: "save", edits });
  assert.equal(save.status, 200);
  const { revision } = await save.json();
  assert.ok(revision);
  assert.equal((await post({ action: "snapshot" })).status, 409);
  const snapshot = await post({ action: "snapshot", revision });
  assert.equal(snapshot.status, 200);
  assert.equal((await snapshot.json()).snapshotId, store.read(id).snapshots[1]?.id);
});

test("an incomplete draft blocks a prompt without starting a round or losing edits", async t => {
  const store = new WorksheetStore(process.cwd(), openDatabase(":memory:"));
  t.after(() => store.db.close());
  const { id } = await store.create("Lists", "lists");
  const incomplete = [{ key: "storage", field: "decision.0", value: " " }];
  await store.update(id, ws => changeDraft(ws, { ...setup(ws), action: "save", edits: incomplete }));
  const agent = new WorksheetAgent(store, { async run() { throw new Error("Unexpected agent call"); } }, "rules", "here");
  await assert.rejects(agent.startRound(id, "main", "Continue"), /ADR-001 · Decision/);
  const ws = store.read(id);
  assert.equal(ws.rounds.length, 1);
  assert.equal(ws.snapshots.length, 1);
  assert.deepEqual(ws.branches[0]?.workingDraft?.edits, incomplete);
});

test("document pencils cover current text fields and skip deleted items and read-only views", async t => {
  // The browser client reads its instance configuration when first imported.
  t.mock.method(globalThis, "fetch", async () => Response.json({ instance: "test" }));
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { DocPanel } = await import("../web/src/DocPanel.tsx");
  const { textFields } = await import("../shared/manual.ts");
  const ws = sheet();
  iterate(ws, "main", { requirements: [req("a", ["List", "Sort"])], architecture: [], wireframes: [] });
  setup(ws);
  const snap = ws.snapshots.at(-1)!;
  snap.requirements[0]!.terminology.push({ term: "List", definition: "Items in order" });
  snap.architecture[0]!.adrs.push({
    id: "ADR-002", title: "Storage change", decision: "Use local files",
    supersedes: [{ documentKey: "storage", adrId: "ADR-001", reason: "Offline use" }],
  });
  function render(key: string, head = true) {
    const noop = () => {};
    return renderToStaticMarkup(createElement(DocPanel, {
      worksheet: ws, branch: head ? ws.branches[0] : undefined, open: { roundId: snap.roundId, key },
      features: [], showChanges: true, pending: false, onPending: noop, onBranch: noop,
      onShowChanges: noop, onClose: noop, onExpand: noop,
    }));
  }
  for (const doc of [...snap.requirements, ...snap.architecture]) {
    const html = render(doc.key);
    const labels = Array.from(html.matchAll(/aria-label="Edit ([^"]+)"/g), m => m[1]);
    assert.deepEqual(labels.sort(), textFields(doc).map(f => f.label).sort());
    assert.doesNotMatch(html, /<textarea/);
    assert.doesNotMatch(render(doc.key, false), /edit-pencil/);
  }
  openRound(ws, "main");
  assert.doesNotMatch(render("a"), /edit-pencil/);
});
