import { test } from "node:test";
import assert from "node:assert/strict";
import { ChangeKind, type ArchitectureDoc, type RequirementsDoc, type Wireframe } from "../shared/model.ts";
import { checkDraft, checkWireframeHtml, compare, draftFrom, takeSnapshot } from "../server/snapshots.ts";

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
  const first = takeSnapshot(undefined, { requirements: [req("a"), req("b")], architecture: [arch("x", ["a"])], wireframes: [] }, { roundId: "r1", branchId: "main", parents: [], number: 1, summary: "first" });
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

test("wireframes are compared and checked like documents", () => {
  const first = takeSnapshot(undefined, { requirements: [req("a")], architecture: [], wireframes: [wf("w")] }, { roundId: "r1", branchId: "main", parents: [], number: 1, summary: "first" });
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
