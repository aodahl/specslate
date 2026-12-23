import { openDatabase } from "../server/database.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RequirementsDoc } from "../shared/model.ts";
import { relatedName } from "../shared/model.ts";
import { checkRelated, featuresPrompt, otherFeatures } from "../server/features.ts";
import { exportFiles } from "../server/exporter.ts";
import { takeSnapshot } from "../server/snapshots.ts";
import { WorksheetStore } from "../server/store.ts";

function req(key: string, title: string, related?: RequirementsDoc["related"]): RequirementsDoc {
  return {
    key, title, acronym: "LI", overview: "Lists items.", terminology: [],
    requirements: [{ id: "REQ-LI-001", name: "List", userStory: "As a user, I want a list, so that I can pick.", criteria: [{ id: "AC-LI-001.1", text: "The list shall show items." }] }],
    ...(related ? { related } : {}),
  };
}

test("a feature sees the folder's other features, checks links to them, and exports links between their folders", async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "specslate-features-")));
  try {
    const store = new WorksheetStore(folder, openDatabase(":memory:"));
    const recipes = await store.create("Recipes", "specs/recipes");
    const lists = await store.create("Shopping list", "specs/shopping-list");
    await store.update(recipes.id, (w) => {
      const snap = takeSnapshot(undefined, { requirements: [req("req-recipes", "Recipe cards")], architecture: [], wireframes: [] }, { roundId: "r1", branchId: "main", parents: [], number: 1, summary: "Recipe cards." });
      w.snapshots.push(snap);
      w.branches[0]!.headSnapshotId = snap.id;
    });

    const seen = await otherFeatures(store, await store.get(lists.id));
    assert.deepEqual(seen.map((f) => f.title), ["Recipes"]);
    assert.deepEqual(seen[0]!.docs, [{ key: "req-recipes", title: "Recipe cards", kind: "requirements" }]);
    assert.match(featuresPrompt(seen), /"Recipes" \(id .*\): Recipe cards\.\n {2}- requirements "req-recipes": Recipe cards/);
    assert.match(featuresPrompt([]), /only feature/);

    assert.equal(checkRelated([{ feature: recipes.id, key: "req-recipes" }], seen, lists.id), null);
    assert.match(checkRelated([{ feature: recipes.id, key: "nope" }], seen, lists.id)!, /has no document "nope"/);
    assert.match(checkRelated([{ feature: "unknown", key: "x" }], seen, lists.id)!, /no other feature/);
    assert.match(checkRelated([{ feature: lists.id, key: "x" }], seen, lists.id)!, /in this feature/);
    assert.equal(relatedName({ feature: recipes.id, key: "req-recipes" }, seen), "Recipes › Recipe cards");

    const snap = takeSnapshot(undefined, { requirements: [req("req-list", "Shopping list", [{ feature: recipes.id, key: "req-recipes" }])], architecture: [], wireframes: [] }, { roundId: "r1", branchId: "main", parents: [], number: 1, summary: "List." });
    const files = exportFiles(await store.get(lists.id), snap, seen);
    assert.match(files.get("requirements/req-list.md")!, /\*\*Related:\*\* \[Recipes › Recipe cards\]\(\.\.\/\.\.\/recipes\/requirements\/req-recipes\.md\)/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
