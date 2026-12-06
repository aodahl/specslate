import { test } from "node:test";
import assert from "node:assert/strict";
import { ChangeKind, RoundStatus, type ArchitectureDoc, type RequirementsDoc, type Wireframe, type Worksheet } from "../shared/model.ts";
import { checkDraft, checkWireframeHtml, compare, draftFrom, takeSnapshot } from "../server/snapshots.ts";
import { buildGraph, nodeIds } from "../web/src/graph.ts";

function req(key: string, name = "List items"): RequirementsDoc {
  return {
    key,
    title: `Doc ${key}`,
    acronym: "LI",
    overview: "Lists items.",
    terminology: [],
    requirements: [{ id: "REQ-LI-001", name, userStory: "As a user, I want to see items, so that I can pick one.", criteria: [{ id: "AC-LI-001.1", text: "The list shall show every item." }] }],
  };
}

function wf(key: string, requirementsKey = "a", covers = ["REQ-LI-001"], body = "<p>List</p>"): Wireframe {
  return { key, title: `WF ${key}`, requirementsKey, covers, summary: "The list screen.", html: `<html><body>${body}</body></html>` };
}

function arch(key: string, supports: string[]): ArchitectureDoc {
  return { key, title: `Arch ${key}`, capabilitySummary: "Stores items.", terminology: [], adrs: [{ id: "ADR-001", title: "One store", decision: "Use one store." }], supports };
}

test("compare marks added, changed, unchanged and removed documents", () => {
  const first = takeSnapshot(undefined, { requirements: [req("a"), req("b")], architecture: [arch("x", ["a"])], wireframes: [] }, "r1", 1, "first");
  assert.deepEqual(first.changes, { a: ChangeKind.Added, b: ChangeKind.Added, x: ChangeKind.Added });

  const draft = draftFrom(first);
  draft.requirements[0] = req("a", "List and sort items");
  draft.requirements = draft.requirements.filter((d) => d.key !== "b");
  draft.requirements.push(req("c"));
  const { changes, removed } = compare(first, draft);
  assert.deepEqual(changes, { a: ChangeKind.Changed, c: ChangeKind.Added, x: ChangeKind.Unchanged });
  assert.deepEqual(removed, ["b"]);
});

test("checkDraft refuses dangling supports, empty documents and duplicate keys", () => {
  assert.equal(checkDraft({ requirements: [req("a")], architecture: [arch("x", ["a"])], wireframes: [] }), null);
  assert.match(checkDraft({ requirements: [], architecture: [], wireframes: [] })!, /no documents/);
  assert.match(checkDraft({ requirements: [req("a")], architecture: [arch("x", ["zzz"])], wireframes: [] })!, /supports "zzz"/);
  assert.match(checkDraft({ requirements: [req("a"), req("a")], architecture: [], wireframes: [] })!, /share the key/);
  assert.match(checkDraft({ requirements: [{ ...req("a"), requirements: [] }], architecture: [], wireframes: [] })!, /no requirements/);
});

test("the graph chains prompt, discussion and snapshot, and the next round continues from the snapshot", () => {
  const snap = takeSnapshot(undefined, { requirements: [req("a")], architecture: [arch("x", ["a"])], wireframes: [] }, "r1", 1, "first");
  const ws: Worksheet = {
    id: "00000000-0000-0000-0000-000000000000",
    title: "t",
    folder: "/tmp/project",
    exportDir: "specs/t",
    createdAt: "",
    updatedAt: "",
    snapshots: [snap],
    positions: { [nodeIds.prompt("r2")]: { x: 5000, y: 7 } },
    rounds: [
      { id: "r1", number: 1, prompt: "build it", createdAt: "", status: RoundStatus.Done, messages: [], questions: [], decisions: [], snapshotId: snap.id },
      { id: "r2", number: 2, prompt: "add sorting", createdAt: "", baseSnapshotId: snap.id, status: RoundStatus.AwaitingAnswers, messages: [], questions: [], decisions: [], draft: draftFrom(snap) },
    ],
  };
  assert.ok(!buildGraph(ws, false).nodes.some((n) => n.id === nodeIds.frame("r2")), "an untouched draft isn't drawn");
  ws.rounds[1]!.draft!.requirements.push(req("b"));
  const { nodes, edges } = buildGraph(ws, false);
  const ids = nodes.map((n) => n.id);
  assert.ok(ids.includes(nodeIds.frame("r1")));
  assert.ok(ids.includes(nodeIds.doc("r1", "a")));
  assert.ok(ids.includes(nodeIds.frame("r2")), "a draft the agent has written to is drawn");
  const pairs = edges.map((e) => `${e.source}>${e.target}`);
  assert.ok(pairs.includes(`${nodeIds.prompt("r1")}>${nodeIds.discussion("r1")}`));
  assert.ok(pairs.includes(`${nodeIds.discussion("r1")}>${nodeIds.frame("r1")}`));
  assert.ok(pairs.includes(`${nodeIds.frame("r1")}>${nodeIds.prompt("r2")}`));
  assert.ok(pairs.includes(`${nodeIds.doc("r1", "x")}>${nodeIds.doc("r1", "a")}`), "an architecture document points at the requirements it supports");
  assert.deepEqual(nodes.find((n) => n.id === nodeIds.prompt("r2"))!.position, { x: 5000, y: 7 }, "a moved node stays where the user put it");
  const frame1 = nodes.find((n) => n.id === nodeIds.frame("r1"))!;
  const prompt1 = nodes.find((n) => n.id === nodeIds.prompt("r1"))!;
  assert.ok(frame1.position.x > prompt1.position.x);
});

test("wireframes are compared and checked like documents", () => {
  const first = takeSnapshot(undefined, { requirements: [req("a")], architecture: [], wireframes: [wf("w")] }, "r1", 1, "first");
  assert.equal(first.changes.w, ChangeKind.Added);
  const draft = draftFrom(first);
  assert.equal(compare(first, draft).changes.w, ChangeKind.Unchanged);
  draft.wireframes[0] = wf("w", "a", ["REQ-LI-001"], "<p>Sorted list</p>");
  assert.equal(compare(first, draft).changes.w, ChangeKind.Changed);
  draft.wireframes = [];
  assert.deepEqual(compare(first, draft).removed, ["w"]);

  assert.equal(checkDraft({ requirements: [req("a")], architecture: [], wireframes: [wf("w")] }), null);
  assert.match(checkDraft({ requirements: [req("a")], architecture: [], wireframes: [wf("w", "nope")] })!, /depicts "nope"/);
  assert.match(checkDraft({ requirements: [req("a")], architecture: [], wireframes: [wf("w", "a", ["REQ-LI-009"])] })!, /covers REQ-LI-009/);
  assert.match(checkDraft({ requirements: [req("a")], architecture: [], wireframes: [wf("a")] })!, /share the key/);
});

test("checkWireframeHtml wants a whole, self-contained page", () => {
  assert.equal(checkWireframeHtml("<html><head><style>p{color:red}</style></head><body><p>hi</p><script>1</script></body></html>"), null);
  assert.match(checkWireframeHtml("<div>hi</div>")!, /whole HTML document/);
  assert.match(checkWireframeHtml('<html><script src="https://cdn.example.com/x.js"></script></html>')!, /self-contained/);
  assert.match(checkWireframeHtml('<html><style>@import url("//fonts.example.com/a.css");</style></html>')!, /self-contained/);
  assert.match(checkWireframeHtml(`<html>${"x".repeat(300_000)}</html>`)!, /under/);
});

test("a snapshot's wireframes sit in a box below it", () => {
  const snap = takeSnapshot(undefined, { requirements: [req("a")], architecture: [], wireframes: [wf("w1"), wf("w2"), wf("w3"), wf("w4")] }, "r1", 1, "first");
  const ws: Worksheet = {
    id: "00000000-0000-0000-0000-000000000000",
    title: "t",
    folder: "/tmp/project",
    exportDir: "specs/t",
    createdAt: "",
    updatedAt: "",
    snapshots: [snap],
    positions: {},
    rounds: [{ id: "r1", number: 1, prompt: "build it", createdAt: "", status: RoundStatus.Done, messages: [], questions: [], decisions: [], snapshotId: snap.id }],
  };
  const { nodes, edges } = buildGraph(ws, false);
  const frame = nodes.find((n) => n.id === nodeIds.frame("r1"))!;
  const box = nodes.find((n) => n.id === nodeIds.wireframes("r1"))!;
  assert.equal(box.position.x, frame.position.x);
  assert.ok(box.position.y > frame.position.y + (frame.height ?? 0), "the box is below the spec box");
  const cards = nodes.filter((n) => n.type === "wireframe");
  assert.equal(cards.length, 4);
  assert.ok(cards.every((c) => c.parentId === box.id));
  assert.ok(cards[3]!.position.y > cards[0]!.position.y, "a fourth wireframe starts a new row");
  assert.ok(edges.some((e) => e.source === frame.id && e.target === box.id && e.sourceHandle === "below"));
});
