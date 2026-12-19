import { test } from "node:test";
import assert from "node:assert/strict";
import { changesOf, diffWords, type DiffPart } from "../shared/textDiff.ts";
import { architectureChanges, pair, requirementsChanges } from "../shared/docDiff.ts";
import type { ArchitectureDoc } from "../shared/model.ts";
import { req } from "./history.ts";

const side = (parts: DiffPart[], skip: "ins" | "del") =>
  parts
    .filter((p) => p.op !== skip)
    .map((p) => p.text)
    .join("");

test("diffWords marks inserted and deleted words, and rebuilds both texts", () => {
  const cases: [string, string][] = [
    ["The list shall show every item.", "The list shall show every recipe, newest first."],
    ["the red car is fast", "a blue bike is fast"],
    ["Members vote once.", "Members vote once per week."],
    ["Remove this sentence. Keep this.", "Keep this."],
    ["Line one.\n\nLine two.", "Line one.\n\nLine 2, changed."],
  ];
  for (const [a, b] of cases) {
    const parts = diffWords(a, b);
    assert.equal(side(parts, "del"), b, `the new text of ${JSON.stringify(b)}`);
    assert.equal(side(parts, "ins").replace(/\s+/g, " "), a.replace(/\s+/g, " "), `the old text of ${JSON.stringify(a)}`);
  }
  assert.deepEqual(diffWords("same", "same"), [{ op: "eq", text: "same" }]);
  assert.deepEqual(diffWords("", ""), []);
});

test("changesOf reads a diff as replacements, additions and deletions, one per run", () => {
  assert.deepEqual(changesOf(diffWords("the red car is fast", "a blue bike is fast")), [{ removed: "the red car", added: "a blue bike" }]);
  assert.deepEqual(changesOf(diffWords("Members vote once.", "Members vote once per week.")), [{ removed: "", added: "per week" }]);
  assert.deepEqual(changesOf(diffWords("One two three four.", "One 2 three four!")), [
    { removed: "two", added: "2" },
    { removed: ".", added: "!" },
  ]);
});

test("pair keeps the new order and puts removed items where they were", () => {
  const ids = pair(["a", "b", "c"], ["a", "c", "d"], (x) => x).map((p) => `${p.id}${p.before ? "" : "+"}${p.after ? "" : "-"}`);
  assert.deepEqual(ids, ["a", "b-", "c", "d+"]);
  assert.deepEqual(
    pair(["x", "a"], ["a"], (x) => x).map((p) => p.id),
    ["x", "a"],
  );
});

test("requirementsChanges lists reworded text, and added or removed requirements, criteria and terms", () => {
  const before = req("a", ["List items", "Vote"]);
  const after = structuredClone(before);
  after.overview = "Lists items for the week.";
  after.requirements[0]!.userStory = "As a member, I want to see items, so that I can pick one.";
  after.requirements[0]!.criteria.push({ id: "AC-LI-001.2", text: "The list shall be sorted." });
  after.requirements.splice(1, 1);
  after.requirements.push({ id: "REQ-LI-003", name: "Share", userStory: "As a user, I want to share.", criteria: [] });
  after.terminology.push({ term: "Week", definition: "Monday to Sunday." });

  const changes = requirementsChanges(before, after);
  assert.deepEqual(
    changes.map((c) => [c.anchor, c.kind, c.removed ?? "", c.added ?? ""]),
    [
      ["overview", "add", "", "for the week"],
      ["term:Week", "add", "", "Week: Monday to Sunday."],
      ["req:REQ-LI-001:story", "replace", "user", "member"],
      ["ac:AC-LI-001.2", "add", "", "AC-LI-001.2: The list shall be sorted."],
      ["req:REQ-LI-002", "delete", "REQ-LI-002: Vote", ""],
      ["req:REQ-LI-003", "add", "", "REQ-LI-003: Share"],
    ],
  );
  assert.deepEqual(requirementsChanges(before, structuredClone(before)), []);
});

test("architectureChanges compares decisions field by field, and what the document supports by title", () => {
  const before: ArchitectureDoc = {
    key: "store",
    title: "Storage",
    capabilitySummary: "Keeps plans.",
    terminology: [],
    adrs: [{ id: "ADR-001", title: "Use SQLite", decision: "Store plans in SQLite.", context: "One server." }],
    supports: ["a"],
  };
  const after = structuredClone(before);
  after.adrs[0]!.decision = "Store plans in Postgres.";
  delete after.adrs[0]!.context;
  after.supports.push("b");
  const titles: Record<string, string> = { a: "Meal plans", b: "Shopping list" };
  assert.deepEqual(
    architectureChanges(before, after, (k) => titles[k] ?? k).map((c) => [c.anchor, c.kind, c.removed ?? "", c.added ?? ""]),
    [
      ["links", "add", "", ", Shopping list"],
      ["adr:ADR-001:decision", "replace", "SQLite", "Postgres"],
      ["adr:ADR-001:context", "delete", "One server.", ""],
    ],
  );
});
