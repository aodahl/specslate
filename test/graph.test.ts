import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph, nodeIds } from "../web/src/graph.ts";
import { iterate, openRound, req, sheet, wf } from "./history.ts";

const ids = (g: ReturnType<typeof buildGraph>) => new Set(g.nodes.map((n) => n.id));

test("the head iteration shows in full, and earlier ones roll up into a group per theme", () => {
  const ws = sheet();
  iterate(ws, "main", { requirements: [req("a")], architecture: [], wireframes: [] }, { theme: "Lists" });
  iterate(ws, "main", { requirements: [req("a"), req("b")], architecture: [], wireframes: [] }, { theme: "Lists" });
  iterate(ws, "main", { requirements: [req("a"), req("b"), req("c")], architecture: [], wireframes: [] }, { theme: "Sharing" });
  iterate(ws, "main", { requirements: [req("a"), req("b"), req("c"), req("d")], architecture: [], wireframes: [] }, { theme: "Sharing" });

  const g = buildGraph(ws, false);
  const all = ids(g);
  for (const r of ["r4"]) for (const id of [nodeIds.prompt(r), nodeIds.discussion(r), nodeIds.frame(r)]) assert.ok(all.has(id), `${id} shows`);
  for (const r of ["r1", "r2", "r3"]) assert.ok(!all.has(nodeIds.prompt(r)), `round ${r} is rolled up`);
  const groups = g.nodes.filter((n) => n.type === "history");
  assert.deepEqual(groups.map((n) => n.id), [nodeIds.group("r1"), nodeIds.group("r3")], "one group per run of a theme; the head's own theme starts a group of the rounds before it");
  const lists = groups[0]!;
  assert.equal(lists.type === "history" && lists.data.snapshots.length, 2);
  const pairs = g.edges.map((e) => `${e.source}>${e.target}`);
  assert.ok(pairs.includes(`${nodeIds.group("r1")}>${nodeIds.group("r3")}`), "groups chain one after the other");
  assert.ok(pairs.includes(`${nodeIds.group("r3")}>${nodeIds.prompt("r4")}`), "the last group leads to the head iteration");

  const open = ids(buildGraph(ws, false, new Set([nodeIds.group("r1")])));
  assert.ok(open.has(nodeIds.prompt("r1")) && open.has(nodeIds.frame("r2")), "an unravelled group shows its iterations");
  assert.ok(open.has(nodeIds.groupHead("r1")) && !open.has(nodeIds.group("r1")));
  assert.ok(!open.has(nodeIds.prompt("r3")), "other groups stay rolled up");
});

test("a small change folds into the iteration before it, as a loop that unravels", () => {
  const ws = sheet();
  iterate(ws, "main", { requirements: [req("a")], architecture: [], wireframes: [] }, { theme: "Lists" });
  iterate(ws, "main", { requirements: [req("a", ["List all items"])], architecture: [], wireframes: [] }, { theme: "Lists", small: true });

  const g = buildGraph(ws, false);
  const all = ids(g);
  assert.ok(all.has(nodeIds.prompt("r1")), "the iteration shows in full");
  assert.ok(!all.has(nodeIds.prompt("r2")), "the small change has no round of its own");
  assert.ok(all.has(nodeIds.frame("r2")) && !all.has(nodeIds.frame("r1")), "the frame shows the snapshot after the small change");
  const loop = g.edges.find((e) => e.type === "loop")!;
  assert.equal(loop.source, nodeIds.frame("r2"));
  assert.equal(loop.target, loop.source, "the loop points back at its own frame");
  const frame = g.nodes.find((n) => n.id === nodeIds.frame("r2"))!;
  assert.ok(frame.type === "frame" && frame.data.isHead && frame.data.folded.length === 1);
  assert.ok(frame.type === "frame" && frame.data.added === 1, "with the change folded in, the document counts as new since the iteration before");

  const open = ids(buildGraph(ws, false, new Set([nodeIds.loop("r1")])));
  for (const id of [nodeIds.frame("r1"), nodeIds.prompt("r2"), nodeIds.frame("r2")]) assert.ok(open.has(id), `${id} shows when unravelled`);
});

test("a branch gets its own lane below, from the snapshot it was branched from, and a merge links back", () => {
  const ws = sheet();
  const { snapshot: s1 } = iterate(ws, "main", { requirements: [req("a")], architecture: [], wireframes: [] }, { theme: "Lists" });
  iterate(ws, "main", { requirements: [req("a"), req("b")], architecture: [], wireframes: [] }, { theme: "Lists" });
  ws.branches.push({ id: "b1", name: "try sharing", createdAt: "", forkedFrom: s1.id, headSnapshotId: s1.id });
  const { snapshot: tip } = iterate(ws, "b1", { requirements: [req("a"), req("c")], architecture: [], wireframes: [] }, { theme: "Sharing" });
  iterate(ws, "main", { requirements: [req("a"), req("b"), req("c")], architecture: [], wireframes: [] }, { theme: "Merge", merge: tip });

  const g = buildGraph(ws, false, new Set(), "b1");
  const lane = (id: string) => g.nodes.find((n) => n.id === id)!.position.y;
  assert.ok(lane(nodeIds.branch("b1")) > lane(nodeIds.branch("main")) + 300, "the branch's lane is below main's");
  const fork = g.edges.find((e) => e.target === nodeIds.branch("b1"))!;
  assert.equal(fork.source, nodeIds.group("r1"), "the branch starts from the node showing its fork point: here the rolled-up group");
  const merge = g.edges.find((e) => e.id === "merge-r4")!;
  assert.equal(merge.source, nodeIds.frame("r3"), "the merge comes from the merged branch's head");
  assert.equal(merge.target, nodeIds.prompt("r4"));
  const label = g.nodes.find((n) => n.id === nodeIds.branch("b1"))!;
  assert.ok(label.type === "branch" && label.data.selected);
  assert.deepEqual(g.focus.b1, [nodeIds.frame("r3")]);
});

test("a round still going follows the head, with its draft once the agent writes to it", () => {
  const ws = sheet();
  iterate(ws, "main", { requirements: [req("a")], architecture: [], wireframes: [] }, { theme: "Lists" });
  const round = openRound(ws, "main");
  let all = ids(buildGraph(ws, true));
  assert.ok(all.has(nodeIds.discussion(round.id)) && !all.has(nodeIds.frame(round.id)), "an untouched draft isn't drawn");
  round.draft!.requirements.push(req("b"));
  const g = buildGraph(ws, true);
  all = ids(g);
  assert.ok(all.has(nodeIds.frame(round.id)));
  assert.deepEqual(g.focus.main, [nodeIds.frame(round.id)]);
});

test("a snapshot's wireframes sit in a box below it", () => {
  const ws = sheet();
  iterate(ws, "main", { requirements: [req("a")], architecture: [], wireframes: [wf("w1"), wf("w2"), wf("w3"), wf("w4")] }, { theme: "Lists" });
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
