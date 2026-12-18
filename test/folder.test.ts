import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSubfolder, FolderReader, globToRegExp, isInside, listSubfolders, resolveFolder } from "../server/folder.ts";
import { loadRules, rulesPrompt } from "../server/rules.ts";

async function fixture(): Promise<{ root: string; outside: string; done: () => Promise<void> }> {
  const base = await realpath(await mkdtemp(join(tmpdir(), "autospec-folder-")));
  const root = join(base, "project");
  const outside = join(base, "outside");
  await mkdir(join(root, "docs"), { recursive: true });
  await mkdir(join(root, "src", "deep"), { recursive: true });
  await mkdir(join(root, "node_modules", "lib"), { recursive: true });
  await mkdir(outside);
  await writeFile(join(root, "README.md"), "# Meal planner\n\nTeams plan meals from recipes.\n");
  await writeFile(join(root, "docs", "terms.md"), "A Recipe is a dish.\nA Vote picks recipes.\n");
  await writeFile(join(root, "src", "deep", "app.ts"), "export const recipe = 1;\n");
  await writeFile(join(root, "node_modules", "lib", "index.js"), "recipe\n");
  await writeFile(join(root, ".env"), "SECRET=recipe\n");
  await writeFile(join(root, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  await writeFile(join(outside, "secret.txt"), "recipe outside\n");
  await symlink(outside, join(root, "escape"));
  await symlink(join(outside, "secret.txt"), join(root, "escape.txt"));
  return { root, outside, done: () => rm(base, { recursive: true, force: true }) };
}

test("the reader lists, reads and searches inside the folder", async () => {
  const { root, done } = await fixture();
  try {
    const reader = new FolderReader(root);
    const tree = await reader.list(".", 3);
    assert.match(tree, /README\.md/);
    assert.match(tree, /app\.ts/);
    assert.match(tree, /node_modules\/ \(skipped\)/);
    assert.doesNotMatch(tree, /index\.js/);
    assert.match(tree, /\.env \(not readable/);

    assert.match(await reader.read("README.md"), /1 {2}# Meal planner/);
    const part = await reader.read("docs/terms.md", 2, 1);
    assert.match(part, /2 {2}A Vote picks recipes\./);
    assert.doesNotMatch(part, /A Recipe is/);

    const found = await reader.search("recipe");
    assert.match(found, /README\.md:3:/);
    assert.match(found, /src\/deep\/app\.ts:1:/);
    assert.doesNotMatch(found, /node_modules|\.env|outside/, "skipped folders, secrets and links aren't searched");
    assert.match(await reader.search("recipe", ".", "*.md"), /docs\/terms\.md/);
    assert.doesNotMatch(await reader.search("recipe", ".", "*.md"), /app\.ts/);
    assert.match(await reader.search("recipe", ".", "src/**/*.ts"), /app\.ts/);
    assert.equal(await reader.search("RECIPE", ".", undefined, false), "No matches.");
  } finally {
    await done();
  }
});

test("the reader refuses paths outside the folder, secrets, skipped folders and binaries", async () => {
  const { root, done } = await fixture();
  try {
    const reader = new FolderReader(root);
    await assert.rejects(reader.read("../outside/secret.txt"), /outside the project folder/);
    await assert.rejects(reader.read("/etc/passwd"), /outside the project folder/);
    await assert.rejects(reader.read("escape.txt"), /leads outside/);
    await assert.rejects(reader.list("escape"), /leads outside/);
    await assert.rejects(reader.read(".env"), /secrets/);
    await assert.rejects(reader.read("node_modules/lib/index.js"), /isn't read/);
    await assert.rejects(reader.read("logo.png"), /isn't a text file/);
    await assert.rejects(reader.read("nope.md"), /nothing at/);
    await assert.rejects(reader.search("(", "."), /valid regular expression/);
  } finally {
    await done();
  }
});

test("folders resolve to real absolute paths, and the root lists its subfolders", async () => {
  const { root, done } = await fixture();
  try {
    assert.equal(await resolveFolder(root), root);
    await assert.rejects(resolveFolder("relative/path"), /absolute/);
    await assert.rejects(resolveFolder(join(root, "missing")), /no folder/);
    await assert.rejects(resolveFolder(join(root, "README.md")), /isn't a folder/);
    const subs = await listSubfolders(root);
    assert.deepEqual(subs.map((s) => s.name), ["docs", "node_modules", "src"], "hidden folders and links are left out");
  } finally {
    await done();
  }
});

test("isInside and globToRegExp", () => {
  assert.ok(isInside("/a/b", "/a/b"));
  assert.ok(isInside("/a/b", "/a/b/c"));
  assert.ok(isInside("/a/b", "/a/b/..c"));
  assert.ok(!isInside("/a/b", "/a/bc"));
  assert.ok(!isInside("/a/b", "/a"));
  assert.ok(globToRegExp("*.md").test("README.md"));
  assert.ok(!globToRegExp("*.md").test("docs/README.md"));
  assert.ok(globToRegExp("src/**/*.ts").test("src/a.ts"));
  assert.ok(globToRegExp("src/**/*.ts").test("src/x/y/a.ts"));
  assert.ok(!globToRegExp("src/**/*.ts").test("lib/a.ts"));
});

test("a folder's .autospec/rules replace built-in rules of the same name", async () => {
  const { root, done } = await fixture();
  try {
    const builtIn = join(import.meta.dirname, "..", "rules");
    const before = await loadRules(root, builtIn);
    assert.deepEqual(before.map((r) => r.source), ["built-in", "built-in", "built-in", "built-in"]);
    await mkdir(join(root, ".autospec", "rules"), { recursive: true });
    await writeFile(join(root, ".autospec", "rules", "questions.md"), "Ask one question at a time.");
    await writeFile(join(root, ".autospec", "rules", "unknown.md"), "Ignored.");
    const after = await loadRules(root, builtIn);
    const questions = after.find((r) => r.name === "questions.md")!;
    assert.equal(questions.source, "project");
    assert.equal(questions.text, "Ask one question at a time.");
    assert.equal(after.find((r) => r.name === "requirements.md")!.source, "built-in");
    const prompt = rulesPrompt(after);
    assert.match(prompt, /<rules file="questions\.md" source="from the project's \.autospec\/rules\/questions\.md">/);
    assert.doesNotMatch(prompt, /Ignored/);
  } finally {
    await done();
  }
});

test("createSubfolder makes a new folder in the root, and refuses bad or taken names", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "autospec-new-")));
  try {
    assert.deepEqual(await createSubfolder(root, "  meal planner "), { name: "meal planner", path: join(root, "meal planner") });
    assert.deepEqual(await listSubfolders(root), [{ name: "meal planner", path: join(root, "meal planner") }]);
    await assert.rejects(createSubfolder(root, "meal planner"), /already/);
    for (const bad of ["", ".hidden", "..", "a/b", "../escape", "trailing."]) await assert.rejects(createSubfolder(root, bad), /Name the folder/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
