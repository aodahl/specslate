import { test } from "node:test";
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ArchitectureDoc, RequirementsDoc, Wireframe, Worksheet } from "../shared/model.ts";
import { checkExportDir, defaultExportDir, exportSnapshot, MANIFEST, slug } from "../server/exporter.ts";
import { takeSnapshot } from "../server/snapshots.ts";

function req(key: string): RequirementsDoc {
  return {
    key,
    title: `Doc ${key}`,
    acronym: "LI",
    overview: "Lists items.",
    terminology: [],
    requirements: [{ id: "REQ-LI-001", name: "List items", userStory: "As a user, I want to see items, so that I can pick one.", criteria: [{ id: "AC-LI-001.1", text: "The list shall show every item." }] }],
  };
}
function arch(key: string, supports: string[]): ArchitectureDoc {
  return { key, title: `Arch ${key}`, capabilitySummary: "Stores items.", terminology: [], adrs: [{ id: "ADR-001", title: "One store", decision: "Use one store." }], supports };
}
function wf(key: string, requirementsKey: string): Wireframe {
  return { key, title: `WF ${key}`, requirementsKey, covers: ["REQ-LI-001"], summary: "The list.", html: "<html><body>List</body></html>" };
}

async function worksheet(): Promise<{ ws: Worksheet; done: () => Promise<void> }> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "specslate-export-")));
  const ws: Worksheet = { id: "11111111-1111-1111-1111-111111111111", title: "Meal planner", folder, exportDir: "specs/meal-planner", createdAt: "", updatedAt: "", branches: [{ id: "main", name: "main", createdAt: "" }], rounds: [], snapshots: [] };
  return { ws, done: () => rm(folder, { recursive: true, force: true }) };
}

const exists = (p: string) => access(p).then(() => true, () => false);

test("an export writes the documents, wireframes, an index and a manifest, with links between them", async () => {
  const { ws, done } = await worksheet();
  try {
    const snap = takeSnapshot(undefined, { requirements: [req("req-list")], architecture: [arch("arch-store", ["req-list"])], wireframes: [wf("wf-list", "req-list")] }, { roundId: "r1", branchId: "main", parents: [], number: 1, summary: "Lists and stores items." });
    assert.equal(await exportSnapshot(ws, snap, ws.exportDir), 4);
    const dir = join(ws.folder, "specs", "meal-planner");
    const reqMd = await readFile(join(dir, "requirements", "req-list.md"), "utf8");
    assert.match(reqMd, /^# Doc req-list\n\n## Overview/);
    assert.match(reqMd, /### REQ-LI-001: List items/);
    assert.doesNotMatch(reqMd, /Precedents/);
    const archMd = await readFile(join(dir, "architecture", "arch-store.md"), "utf8");
    assert.match(archMd, /\*\*Supports:\*\* \[Doc req-list\]\(\.\.\/requirements\/req-list\.md\)/);
    assert.equal(await readFile(join(dir, "wireframes", "wf-list.html"), "utf8"), "<html><body>List</body></html>");
    const readme = await readFile(join(dir, "README.md"), "utf8");
    assert.match(readme, /# Meal planner/);
    assert.match(readme, /\[Doc req-list\]\(requirements\/req-list\.md\)/);
    assert.match(readme, /\[WF wf-list\]\(wireframes\/wf-list\.html\): Doc req-list/);
    const manifest = JSON.parse(await readFile(join(dir, MANIFEST), "utf8"));
    assert.equal(manifest.worksheetId, ws.id);
    assert.deepEqual(manifest.files, ["README.md", "architecture/arch-store.md", "requirements/req-list.md", "wireframes/wf-list.html"]);
  } finally {
    await done();
  }
});

test("exporting again replaces the files and removes only the ones specslate wrote before", async () => {
  const { ws, done } = await worksheet();
  try {
    const first = takeSnapshot(undefined, { requirements: [req("req-list")], architecture: [arch("arch-store", ["req-list"])], wireframes: [wf("wf-list", "req-list")] }, { roundId: "r1", branchId: "main", parents: [], number: 1, summary: "first" });
    await exportSnapshot(ws, first, ws.exportDir);
    const dir = join(ws.folder, "specs", "meal-planner");
    await writeFile(join(dir, "requirements", "notes.md"), "mine");
    const second = takeSnapshot(first, { requirements: [req("req-list")], architecture: [], wireframes: [] }, { roundId: "r2", branchId: "main", parents: [first.id], number: 2, summary: "second" });
    assert.equal(await exportSnapshot(ws, second, ws.exportDir), 2);
    assert.ok(await exists(join(dir, "requirements", "req-list.md")));
    assert.ok(!(await exists(join(dir, "architecture"))), "an emptied folder is removed");
    assert.ok(!(await exists(join(dir, "wireframes"))));
    assert.equal(await readFile(join(dir, "requirements", "notes.md"), "utf8"), "mine", "a file specslate didn't write stays");
  } finally {
    await done();
  }
});

test("an export won't write into a folder of someone else's files, another worksheet's export, or outside the folder", async () => {
  const { ws, done } = await worksheet();
  try {
    const snap = takeSnapshot(undefined, { requirements: [req("req-list")], architecture: [], wireframes: [] }, { roundId: "r1", branchId: "main", parents: [], number: 1, summary: "first" });
    await mkdir(join(ws.folder, "docs"));
    await writeFile(join(ws.folder, "docs", "plan.md"), "mine");
    await assert.rejects(exportSnapshot(ws, snap, "docs"), /didn't write/);

    await exportSnapshot(ws, snap, "specs/shared");
    await assert.rejects(exportSnapshot({ ...ws, id: "22222222-2222-2222-2222-222222222222" }, snap, "specs/shared"), /another worksheet/);

    const outside = await realpath(await mkdtemp(join(tmpdir(), "specslate-outside-")));
    try {
      await symlink(outside, join(ws.folder, "link"));
      await assert.rejects(exportSnapshot(ws, snap, "link/specs"), /outside/);
      await assert.rejects(access(join(outside, "specs")), /ENOENT/);
      await assert.rejects(exportSnapshot(ws, snap, ".specslate/private"), /doesn't export/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  } finally {
    await done();
  }
});

test("export folders are relative, tidy and inside the worksheet's folder", () => {
  assert.equal(checkExportDir(" specs/x/ "), "specs/x");
  assert.equal(checkExportDir("specs//a/./b"), "specs/a/b");
  assert.throws(() => checkExportDir(""), /Give a folder/);
  assert.throws(() => checkExportDir("/tmp/x"), /relative/);
  assert.throws(() => checkExportDir("~/x"), /relative/);
  assert.throws(() => checkExportDir("."), /subfolder/);
  assert.throws(() => checkExportDir("specs/../.."), /inside/);
  assert.throws(() => checkExportDir(".git/specs"), /doesn't export/);
});

test("export folder names come from the worksheet's title", () => {
  assert.equal(slug("A web app where a small team plans weekly meals"), "a-web-app-where-a-small-team-plans-weekly-meals");
  assert.equal(slug("Café: Ünïcode & symbols!!"), "cafe-unicode-symbols");
  assert.equal(slug("!!!"), "worksheet");
  assert.ok(slug("word ".repeat(40)).length <= 48);
  assert.equal(defaultExportDir("Meal planner"), "specs/meal-planner");
});
