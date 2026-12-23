import { openDatabase } from "../server/database.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { gitReader, LocalBoard, revision, type BoardTicket } from "../server/autobuild.ts";
import { Builds, ReviewStore } from "../server/builds.ts";
import { analyze, compileReview, scope } from "../server/buildReview.ts";
import { WorksheetStore } from "../server/store.ts";
import { exportSnapshot } from "../server/exporter.ts";
import { publishSnapshot } from "../server/buildSnapshot.ts";
import { iterate, req, sheet, wf } from "./history.ts";
import { checkDraft } from "../server/snapshots.ts";
import { architectureMarkdown } from "../shared/markdown.ts";
import { architectureChanges } from "../shared/docDiff.ts";
import type { ArchitectureDoc, Worksheet } from "../shared/model.ts";

const first = "req/AC-LI-001.1";
const second = "req/AC-LI-002.1";

function fixture() {
  const ws = sheet();
  const { snapshot } = iterate(ws, "main", { requirements: [req("req", ["List", "Sort"])], architecture: [], wireframes: [] });
  return { ws, snapshot };
}

function proposal() {
  const make = (key: string, name: string, dependsOn: string[]) => ({
    key, title: `Ticket ${key}`, description: "List entries by name.", owns: [name], dependsOn,
    constraints: [] as string[], decisionIds: [] as string[], preserve: [] as string[], blockers: [] as string[],
  });
  return {
    checks: [{ key: first, action: "change", evidence: "list.ts only shows active entries." }, { key: second, action: "create", evidence: "No sort control." }],
    tickets: [make("B", second, ["A"]), make("A", first, [])],
  };
}

async function repo(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "specslate-review-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { ws, snapshot } = fixture();
  const folder = ws.folder = join(root, "project");
  await mkdir(folder);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args], { cwd: folder });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.org");
  await writeFile(join(folder, "list.ts"), "original code");
  await writeFile(join(folder, ".env"), "original secret");
  await mkdir(join(folder, ".specslate", "worksheets"), { recursive: true });
  await writeFile(join(folder, ".specslate", "worksheets", "private.json"), "original chat");
  await symlink(".env", join(folder, "link"));
  git("add", ".");
  git("commit", "-qm", "base");
  await writeFile(join(folder, "list.ts"), "uncommitted");
  const db = openDatabase(join(root, "reviews.db"));
  t.after(() => db.close());
  return { root, reviews: new ReviewStore(db), ws, snapshot, git, folder };
}

function fakeBoard() {
  const tickets: BoardTicket[] = [];
  return {
    tickets,
    read: async () => ({ id: "board", tickets: structuredClone(tickets) }),
    create: async (id: string, target: string, title: string, body: string, blocked_by: string[]) => {
      assert.equal(id, "board");
      const t: BoardTicket = { id: `T-${tickets.length + 1}`, source: "local", title, body, blocked_by, target_branch: target, status: "triage" };
      tickets.push(t);
      return t;
    },
  };
}

test("ADR supersession is scoped to the snapshot, requires reasons and survives export and review", () => {
  const { ws, snapshot } = fixture();
  const old: ArchitectureDoc = { key: "old", title: "Old", capabilitySummary: "", terminology: [], supports: ["req"],
    adrs: [{ id: "ADR-001", title: "Old store", decision: "Use Redis." }] };
  const link = { documentKey: "old", adrId: "ADR-001", reason: "Traffic stayed low." };
  const next: ArchitectureDoc = { ...old, key: "new", adrs: [{ id: "ADR-001", title: "New store", decision: "Use SQL.", supersedes: [link] }] };
  snapshot.architecture = [old, next];
  assert.equal(checkDraft(snapshot), null);
  assert.match(architectureMarkdown(old, undefined, undefined, snapshot.architecture), /Superseded by\*\* new\/ADR-001/);
  assert.match(architectureMarkdown(next), /Traffic stayed low/);
  const p = proposal();
  p.checks.push({ key: "new/ADR-001", action: "preserve", evidence: "SQL in list.ts" });
  const review = compileReview(scope(ws, snapshot, "main", "abc", []), p);
  assert.match(review.tickets[0]!.body, /Traffic stayed low/);
  assert.doesNotMatch(review.tickets[0]!.body, /Use Redis/);
  const original = structuredClone(next);
  link.reason = " ";
  assert.match(checkDraft(snapshot)!, /reason/);
  assert.ok(architectureChanges(original, next).some((c) => c.anchor.endsWith(":supersedes")));
  link.reason = "Low usage";
  link.documentKey = "missing";
  assert.match(checkDraft(snapshot)!, /superseded ADR/);
  link.documentKey = "old";
  old.adrs[0]!.supersedes = [{ ...link, documentKey: "new" }];
  assert.match(checkDraft(snapshot)!, /cycle/);
});

test("review accounts for removals, active decisions, preserved behavior and branch-local rationale", () => {
  const { ws } = fixture();
  ws.rounds[0]!.decisions.push({ id: "d", source: "agent", title: "Default", detail: "By date" });
  ws.branches.push({ id: "alt", name: "alt", createdAt: "" });
  const discarded = iterate(ws, "alt", { requirements: [req("rejected")], architecture: [], wireframes: [] });
  discarded.round.decisions.push({ id: "private", source: "user", title: "Rejected", detail: "Do not share" });
  const doc = req("req");
  doc.requirements[0]!.criteria.push({ id: "AC-LI-001.2", text: "Use dates." });
  const { snapshot } = iterate(ws, "main", { requirements: [doc], architecture: [], wireframes: [] });
  const input = scope(ws, snapshot, "main", "abc", []);
  assert.deepEqual(input.removed.map((c) => c.key), [second]);
  const p = proposal();
  p.checks = [{ key: first, action: "preserve", evidence: "List works." }, { key: "req/AC-LI-001.2", action: "create", evidence: "No dates." }];
  p.tickets.splice(1);
  Object.assign(p.tickets[0]!, { owns: ["req/AC-LI-001.2"], dependsOn: [], preserve: [first], decisionIds: ["d"] });
  const [ticket] = compileReview(input, p).tickets;
  assert.match(ticket!.body, /agent assumption/);
  assert.match(ticket!.body, /Preserve\n\n- req\/AC-LI-001.1/);
  assert.doesNotMatch(ticket!.body, /Do not share|prompt 1/);
  p.tickets[0]!.decisionIds = ["private"];
  assert.throws(() => compileReview(input, p), /Unknown decision/);
});

test("rejects incomplete, duplicate or cyclic proposals and conflicts with previously filed work", async () => {
  const { ws, snapshot } = fixture();
  const input = scope(ws, snapshot, "main", "abc", []);
  const p = proposal();
  assert.throws(() => compileReview(input, { ...p, checks: [] }), /Missing coverage/);
  const board = fakeBoard();
  await board.create("board", "main", "Other", compileReview(input, p).tickets[0]!.body, []);
  assert.throws(() => compileReview(scope(ws, snapshot, "main", "abc", board.tickets), p), /overlaps/);
  p.tickets[1]!.dependsOn = ["B"];
  assert.throws(() => compileReview(input, p), /cycle/);
  p.tickets[0]!.owns.push(first);
  assert.throws(() => compileReview(input, p), /Duplicate ownership/);
  snapshot.requirements[0]!.requirements[1]!.criteria[0]!.id = "AC-LI-001.1";
  assert.throws(() => scope(ws, snapshot, "main", "abc", []), /Duplicate/);
});

test("an open ticket covers the same criterion until its behavior or architecture changes", async () => {
  const { ws, snapshot } = fixture();
  const board = fakeBoard();
  const review = compileReview(scope(ws, snapshot, "main", "abc", []), proposal());
  await board.create("board", "main", "Ticket B", review.tickets[0]!.body, []);
  const p = proposal();
  p.tickets.shift();
  Object.assign(p.checks[1]!, { action: "covered", existing: "T-1" });
  const compile = () => compileReview(scope(ws, snapshot, "main", "def", board.tickets), p);
  assert.equal(compile().tickets.length, 1);
  const criterion = snapshot.requirements[0]!.requirements[1]!.criteria[0]!;
  const original = criterion.text;
  criterion.text = "Changed";
  assert.throws(compile, /changed since filing/);
  criterion.text = original;
  snapshot.architecture.push({ key: "db", supports: ["req"], title: "Data", capabilitySummary: "", terminology: [],
    adrs: [{ id: "ADR-001", title: "Storage", decision: "Use SQL" }] });
  p.checks.push({ key: "db/ADR-001", action: "preserve", evidence: "SQL already used." });
  assert.throws(compile, /changed since filing/);
});

test("read-only review tools inspect only regular filtered Git blobs at the pinned revision", async (t) => {
  const { ws, snapshot, folder, git } = await repo(t);
  const base = await revision(folder, "main");
  await assert.rejects(revision(folder, "main~1"), /existing local/);
  const tree = await gitReader(folder, base);
  assert.deepEqual(tree.list().paths, ["list.ts"]);
  await assert.rejects(tree.read(".env"));
  assert.match(await tree.read("list.ts"), /original code/);
  assert.deepEqual((await tree.search("original")).lines, ["list.ts:1:original code"]);
  await mkdir(join(folder, ws.exportDir), { recursive: true });
  await writeFile(join(folder, ws.exportDir, "README.md"), "previous publication");
  git("add", "specs");
  git("commit", "-qm", "publish previous");
  const commit = await revision(folder, "main");
  const review = await analyze(scope(ws, snapshot, "main", commit, []), {
    async run(job) {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "review-test", version: "1" });
      await job.ownServer.instance.connect(serverTransport);
      await client.connect(clientTransport);
      try {
        const { tools } = await client.listTools();
        assert.deepEqual(tools.map((tool) => `mcp__review__${tool.name}`).sort(), [...job.ownTools].sort());
        assert.doesNotMatch(job.prompt, /prompt 1|original secret|uncommitted/);
        assert.equal(JSON.parse(job.prompt).codeReviewBase, commit);
        const oldPath = "specs/t/README.md";
        const listing = await client.callTool({ name: "list_files", arguments: {} });
        assert.ok(!JSON.stringify(listing).includes(oldPath));
        assert.equal((await client.callTool({ name: "read_file", arguments: { path: oldPath } })).isError, true);
        const response = await client.callTool({ name: "read_file", arguments: { path: "list.ts" } });
        assert.match(JSON.stringify(response), /original code/);
        const bad = await client.callTool({ name: "propose_review", arguments: { checks: [], tickets: [] } });
        assert.equal(bad.isError, true);
        const plan = proposal();
        const note = "The spec files in the repo at the pinned commit still describe snapshot 1.";
        plan.tickets[0]!.description = note;
        const conflict = await client.callTool({ name: "propose_review", arguments: plan });
        assert.equal(conflict.isError, true);
        assert.match(JSON.stringify(conflict), /publishes the selected snapshot/);
        plan.checks[0]!.evidence = note;
        plan.tickets[0]!.description = "Use the scraper. ADR-002 is superseded. The wireframe still needs a loading state.";
        const good = await client.callTool({ name: "propose_review", arguments: plan });
        assert.match(JSON.stringify(good), /Review accepted/);
      } finally {
        await client.close();
      }
      return { result: "", costUsd: 0, sessionId: "" };
    },
  }, new WorksheetStore(folder, openDatabase(":memory:")));
  assert.equal(review.commit, commit);
});

test("saved drafts with stale publication instructions cannot publish or file", async (t) => {
  const { ws, snapshot, reviews, folder } = await repo(t);
  const board = fakeBoard();
  const builds = new Builds(async (input) => {
    const review = compileReview(input, proposal());
    review.tickets[0]!.body = "The pinned commit contains snapshot 1.\n\n" + review.tickets[0]!.body;
    return review;
  }, () => board, reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  await assert.rejects(builds.submit(ws, snapshot, "main", review.id, ["A", "B"]), /Refresh review/);
  assert.equal(await revision(folder, "main"), review.commit);
  assert.equal(board.tickets.length, 0);
});

test("persist, recover interrupted submission, order blockers and prevent duplicates", async (t) => {
  const { ws, snapshot, reviews } = await repo(t);
  const board = fakeBoard();
  const service = () => new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const builds = service();
  const review = await builds.prepare(ws, snapshot, "main");
  assert.equal(board.tickets.length, 0);
  const args = [ws, snapshot, "main", review.id] as const;
  await assert.rejects(builds.submit(...args, ["B"]), /prerequisites/);
  await assert.rejects(builds.submit(...args, ["nonexistent"]), /Unknown ticket/);
  const original = board.create;
  board.create = async (...args) => { await original(...args); throw new Error("interrupted"); };
  await assert.rejects(builds.submit(...args, ["B", "A"]), /interrupted/);
  assert.equal(board.tickets.length, 1);
  board.create = original;
  const fresh = service();
  const request = fresh.submit(...args, ["B", "A"]);
  await assert.rejects(fresh.submit(...args, ["A"]), /in progress/);
  await request;
  await fresh.submit(...args, ["A", "B"]);
  assert.deepEqual(board.tickets.map((b) => [b.title, b.blocked_by]), [["Ticket A", []], ["Ticket B", ["T-1"]]]);
  assert.equal((await builds.latest(ws, snapshot, "main"))!.tickets[0]!.filed, "T-2");
  board.tickets.push({ ...board.tickets[0]!, id: "duplicate" });
  await assert.rejects(fresh.submit(...args, ["A"]), /duplicate/);
});

test("refuse stale reviews when the board, snapshot, or Git target has changed", async (t) => {
  const { ws, snapshot, reviews, git } = await repo(t);
  const board = fakeBoard();
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  const submit = () => builds.submit(ws, snapshot, "main", review.id, ["A"]);
  await board.create("board", "main", "Other", "New ticket", []);
  await assert.rejects(submit(), /Tickets on this target changed/);
  board.tickets.pop();
  await assert.rejects(builds.submit(ws, { ...snapshot, summary: "changed" }, "main", review.id, ["A"]), /expired/);
  git("commit", "-qam", "revision");
  await assert.rejects(submit(), /moved/);
  assert.equal(board.tickets.length, 0);
});

test("external ticket sources are refused before invoking any adapter", async (t) => {
  const { folder } = await repo(t);
  const dir = join(folder, ".autobuild");
  await mkdir(dir);
  await writeFile(join(dir, "board.db"), "");
  await writeFile(join(folder, "autobuild.toml"), 'tickets.source = "command"');
  await assert.rejects(new LocalBoard(folder, "absent-ab").read(), /Only local/);
});

const ab = process.env.SPECSLATE_TEST_AB;
test("Autobuild 2.x creates only triage tickets with exact bodies and native blockers", { skip: !ab }, async (t) => {
  const { folder, ws, snapshot, reviews } = await repo(t);
  execFileSync(ab!, ["init", "--no-agent", "--json"], { cwd: folder, env: { ...process.env, AB_REPO_ROOT: folder } });
  const board = new LocalBoard(folder, ab);
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  assert.equal((await board.read()).tickets.length, 0);
  const filed = await builds.submit(ws, snapshot, "main", review.id, ["A", "B"]);
  await builds.submit(ws, snapshot, "main", review.id, ["A", "B"]);
  const tickets = (await board.read()).tickets;
  assert.equal(tickets.length, 2);
  assert.ok(tickets.every((t) => t.status === "triage"));
  const dependent = tickets.find((t) => t.title === "Ticket B")!;
  assert.deepEqual(dependent.blocked_by, [tickets.find((t) => t.title === "Ticket A")!.id]);
  assert.equal(dependent.body, filed.tickets[0]!.body);
});

test("only submission commits a complete snapshot, with scoped links and no unrelated staged or working changes", async (t) => {
  const { folder, root, reviews, ws, snapshot, git } = await repo(t);
  snapshot.wireframes.push(wf("list", "req"), { ...wf("sort", "req"), covers: ["REQ-LI-002"] });
  snapshot.architecture.push({ key: "db", title: "Storage", capabilitySummary: "Store entries", terminology: [], supports: ["req"],
    adrs: [{ id: "ADR-001", title: "Storage", decision: "Use SQL." }] });
  const board = fakeBoard();
  const plan = proposal();
  plan.checks.push({ key: "db/ADR-001", action: "preserve", evidence: "SQL already in use." });
  const service = new Builds(async (input) => compileReview(input, plan), () => board, reviews);
  git("add", "list.ts");
  await writeFile(join(folder, "list.ts"), "working changes");
  const before = git("status", "--porcelain").toString();
  const review = await service.prepare(ws, snapshot, "main");
  const dir = review.publication!.dir;
  assert.equal(git("rev-parse", "HEAD").toString().trim(), review.commit);
  await assert.rejects(readFile(join(folder, dir, "README.md")), /ENOENT/);
  const original = board.create;
  board.create = async (...args) => {
    assert.equal(git("show", `main:${dir}/wireframes/list.html`).toString(), snapshot.wireframes[0]!.html);
    return original(...args);
  };
  const submitted = await service.submit(ws, snapshot, "main", review.id, ["A"]);
  const sha = submitted.publication!.commit!;
  assert.equal(await revision(folder, "main"), sha);
  assert.equal(git("rev-parse", "HEAD^").toString().trim(), review.commit);
  assert.equal(git("status", "--porcelain").toString(), before);
  assert.equal(git("show", ":list.ts").toString(), "uncommitted");
  assert.equal(git("show", "HEAD:list.ts").toString(), "original code");
  assert.equal(await readFile(join(folder, "list.ts"), "utf8"), "working changes");
  const body = board.tickets[0]!.body;
  for (const path of ["requirements/req.md", "architecture/db.md", "wireframes/list.html", "README.md"]) assert.ok(body.includes(dir + "/" + path));
  assert.ok(!body.includes("wireframes/sort.html"));
  assert.ok(!body.includes("prompt 1"));
  const other = join(root, "agent");
  git("worktree", "add", "--quiet", "--detach", other, "main");
  assert.equal(await readFile(join(other, dir, "wireframes/sort.html"), "utf8"), snapshot.wireframes[1]!.html);
  await service.submit(ws, snapshot, "main", review.id, ["B"]);
  assert.equal(await revision(folder, "main"), sha);
  assert.equal(snapshot.export, undefined);
  assert.equal(await service.publish(ws, snapshot, "main", sha), sha);
  assert.equal(await readFile(join(folder, dir, "wireframes/list.html"), "utf8"), snapshot.wireframes[0]!.html);
  board.tickets.length = 0;
  const refresh = await service.prepare(ws, snapshot, "main");
  await service.submit(ws, snapshot, "main", refresh.id, ["A"]);
  assert.equal(await revision(folder, "main"), sha, "new review reuses the same publication");
});

test("an unchecked target receives the snapshot without switching the active checkout", async (t) => {
  const { folder, ws, reviews, snapshot, git } = await repo(t);
  git("branch", "release/test");
  const board = fakeBoard();
  const service = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const review = await service.prepare(ws, snapshot, "release/test");
  await service.submit(ws, snapshot, "release/test", review.id, ["A"]);
  assert.equal(await revision(folder, "main"), review.commit);
  assert.equal(git("branch", "--show-current").toString().trim(), "main");
  assert.match(git("show", `release/test:${review.publication!.dir}/README.md`).toString(), /Snapshot 1/);
  await assert.rejects(readFile(join(folder, review.publication!.dir, "README.md")), /ENOENT/);
});

test("refuse untracked paths, committed collisions and unsafe keys before filing", async (t) => {
  const { folder, ws, reviews, snapshot, git } = await repo(t);
  const board = fakeBoard();
  const service = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  let review = await service.prepare(ws, snapshot, "main");
  const path = join(folder, review.publication!.dir);
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "README.md"), "mine");
  const submit = () => service.submit(ws, snapshot, "main", review.id, ["A"]);
  await assert.rejects(submit(), /existing path|would be overwritten/);
  assert.equal(await revision(folder, "main"), review.commit);
  git("add", "specs");
  git("commit", "-qm", "user files");
  review = await service.prepare(ws, snapshot, "main");
  await assert.rejects(submit(), /Refusing to overwrite/);
  assert.equal(await readFile(join(path, "README.md"), "utf8"), "mine");
  snapshot.wireframes.push(wf("../../outside", "req"));
  await assert.rejects(service.prepare(ws, snapshot, "main"), /Invalid document/);
  assert.equal(board.tickets.length, 0);
});

test("a restart between Git publication and recording the receipt reuses the journaled commit", async (t) => {
  const { folder, ws, reviews, snapshot, git } = await repo(t);
  const board = fakeBoard();
  const service = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const review = await service.prepare(ws, snapshot, "main");
  let pending: string | undefined;
  const published = await publishSnapshot(ws, snapshot, review, undefined, async (sha) => { pending = sha; });
  assert.equal(pending, published);
  const recovered = await publishSnapshot(ws, snapshot, review, pending, async () => { assert.fail("already committed"); });
  assert.equal(recovered, published);
  assert.equal(await revision(folder, "main"), published);
  assert.equal(git("rev-list", "--count", "main").toString().trim(), "2");
});

test("publishing a new design updates one folder while tickets retain the original revision", async (t) => {
  const { folder, reviews, ws, snapshot, git } = await repo(t);
  snapshot.wireframes.push(wf("list", "req"));
  const board = fakeBoard();
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const first = await builds.prepare(ws, snapshot, "main");
  assert.equal(first.publication!.dir, "specs/t");
  const filed = await builds.submit(ws, snapshot, "main", first.id, ["A"]);
  const sha = filed.publication!.commit!;
  const ticket = board.tickets[0]!;
  assert.ok(ticket.body.includes(`Specslate-Spec-Commit: ${sha}`));
  assert.ok(ticket.body.includes(`git show ${sha}:<path>`));
  assert.ok(ticket.body.includes("specs/t/wireframes/list.html"));
  assert.deepEqual((await builds.status(ws, snapshot, "main")).filed, [ticket.id]);
  await writeFile(join(folder, "specs/t/notes.md"), "local notes");
  git("add", "specs/t/notes.md");
  git("commit", "-qm", "notes");
  const other = { ...snapshot, id: "another-snapshot", number: 2, wireframes: [] };
  const manual = new Builds(async () => assert.fail(), () => assert.fail(), reviews);
  await assert.rejects(manual.publish(ws, other, "main", sha), /moved/);
  const head = await manual.publish(ws, other, "main", await revision(folder, "main"));
  assert.equal(await manual.publish(ws, other, "main", head), head);
  const readme = git("show", "HEAD:specs/t/README.md").toString();
  assert.match(readme, /Snapshot 2/);
  assert.match(readme, /Unverified/);
  assert.equal(git("show", "HEAD:specs/t/notes.md").toString(), "local notes");
  assert.doesNotMatch(git("ls-tree", "-r", "--name-only", "HEAD").toString(), /snapshots\/|list.html/);
  assert.equal(git("show", `${sha}:specs/t/wireframes/list.html`).toString(), snapshot.wireframes[0]!.html);
  assert.equal(JSON.parse(git("show", "HEAD:specs/t/.specslate.json").toString()).snapshotId, other.id);
  assert.equal((await builds.status(ws, snapshot, "main")).snapshot?.number, 2);
});

test("adopt an unchanged manual export and protect edited files and other worksheets", async (t) => {
  const { folder, reviews, ws, snapshot, git } = await repo(t);
  const builds = new Builds(async () => assert.fail(), () => assert.fail(), reviews);
  await exportSnapshot(ws, snapshot, ws.exportDir);
  git("add", "specs");
  git("commit", "-qm", "manual export");
  const status = await builds.status(ws, snapshot, "main");
  assert.equal(status.snapshot?.legacy, true);
  const head = await builds.publish(ws, snapshot, "main", status.commit);
  await assert.rejects(readFile(join(folder, ws.exportDir, ".specslate-export.json")), /ENOENT/);
  await assert.rejects(builds.publish({ ...ws, id: "someone-else" }, snapshot, "main", head), /Refusing to overwrite/);
  await writeFile(join(folder, "specs/t/README.md"), "my edit");
  const next = { ...snapshot, id: "next", number: 2 };
  await assert.rejects(builds.publish(ws, next, "main", head), /overwritten/);
  git("add", "specs");
  git("commit", "-qm", "edit published file");
  await assert.rejects(builds.publish(ws, next, "main", await revision(folder, "main")), /Refusing to overwrite/);
  assert.equal(await readFile(join(folder, "specs/t/README.md"), "utf8"), "my edit");
});

test("pre-rename ticket receipts retain ownership and progress without rewriting the board", async (t) => {
  const { ws, snapshot, reviews } = await repo(t);
  const board = fakeBoard();
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  await builds.submit(ws, snapshot, "main", review.id, ["A", "B"]);
  const key: [string, string, string] = [ws.id, snapshot.id, "main"];
  const saved = reviews.latest(key)!;
  for (const ticket of [...saved.review.tickets, ...board.tickets]) {
    ticket.body = ticket.body.replaceAll("Specslate", "Autospec");
  }
  reviews.save(key, saved);
  const tracked = await builds.track(ws, snapshot, "main");
  assert.deepEqual(tracked.criteria.map(c => c.state), ["planned", "planned"]);
  const input = scope(ws, snapshot, "main", tracked.commit, board.tickets, tracked);
  assert.deepEqual(input.overlaps.get(first), ["T-1"]);
  assert.equal(input.changed.size, 0);
});

test("progress follows local filings through archived reviews and design changes", async (t) => {
  const { ws, snapshot, reviews, git } = await repo(t);
  const board = fakeBoard();
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  await builds.submit(ws, snapshot, "main", review.id, ["A", "B"]);
  const [a, b] = board.tickets;
  a!.status = "in_progress";
  b!.unresolved_blockers = ["T-1"];
  const initial = await builds.track(ws, snapshot, "main");
  assert.deepEqual(initial.criteria.map((c) => c.state), ["active", "planned"]);
  assert.deepEqual(initial.tickets.find((r) => r.id === "T-2")?.blockedBy, ["T-1"]);
  assert.equal(initial.criteria[0]?.ticket, "T-1");
  assert.equal(initial.tickets[0]?.specCommit, git("rev-parse", "HEAD").toString().trim());
  const changed = iterate(ws, "main", { requirements: structuredClone(snapshot.requirements), wireframes: [], architecture: [] }).snapshot;
  changed.requirements[0]!.requirements[1]!.criteria[0]!.text = "New sorting rules.";
  const later = await builds.track(ws, changed, "main");
  assert.deepEqual(later.criteria.map((c) => c.state), ["active", "recheck"]);
  assert.equal(later.tickets[0]?.snapshot, 1);
  changed.wireframes.push(wf("new-screen", "req"));
  const amended = await builds.track(ws, changed, "main");
  assert.equal(amended.criteria[0]?.state, "recheck");
  assert.ok(scope(ws, changed, "main", amended.commit, board.tickets, amended).changed.has(first));
  a!.status = "done";
  b!.status = "closed";
  await builds.prepare(ws, snapshot, "main");
  const archived = await builds.track(ws, snapshot, "main");
  assert.deepEqual(archived.criteria.map((c) => c.state), ["recheck", "recheck"]);
  assert.equal(archived.tickets.length, 2);
  board.tickets.splice(0);
  assert.ok((await builds.track(ws, snapshot, "main")).tickets.every((t) => t.status === "missing"));
  git("branch", "other");
  assert.ok((await builds.track(ws, snapshot, "other")).criteria.every((c) => c.state === "unknown"));
});

test("Git evidence separates the checked commit from a merge, catches stale receipts and reversions", async (t) => {
  const { ws, snapshot, reviews, git, folder } = await repo(t);
  const board = fakeBoard();
  const rows: import("../server/autobuild.ts").BoardBuild[] = [];
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => ({ ...board, builds: async () => rows }), reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  await builds.submit(ws, snapshot, "main", review.id, ["A"]);
  const track = () => builds.track(ws, snapshot, "main");
  git("switch", "-qc", "feature");
  git("commit", "-qam", "work");
  const sha = git("rev-parse", "HEAD").toString().trim();
  const tree = git("rev-parse", "HEAD^{tree}").toString().trim();
  git("switch", "-q", "main");
  const row = {
    id: "b", slug: "feature", ticket_id: "T-1", target_branch: "main", status: "merged", stage: "merged",
    summary: "Done", blocked_reason: null, created_at: "", head_sha: sha, merge_approved_sha: sha, pr_url: null,
    verify_status: "passed", verify_sha: sha, verify_receipt_id: "r",
    receipt: { id: "r", build_id: "b", clean: true, passed: true, created_at: "", tree_sha: tree, commit_sha: sha,
      commands: [{ cmd: "npm test", exit_code: 0, duration_ms: 10 }] },
  };
  rows.push(row);
  board.tickets[0]!.status = "done";
  assert.equal((await track()).criteria[0]!.state, "recheck");
  git("merge", "--no-ff", "-qm", "merge", "feature");
  row.head_sha = row.merge_approved_sha = git("rev-parse", "HEAD").toString().trim();
  const merged = await track();
  assert.deepEqual(merged.criteria.map((c) => c.state), ["landed", "unknown"]);
  assert.equal(merged.tickets[0]?.builds[0]?.landed, row.head_sha);
  assert.equal(merged.tickets[0]?.builds[0]?.receipt?.commit_sha, sha);
  row.receipt.clean = false;
  assert.equal((await track()).criteria[0]?.state, "recheck");
  row.receipt.clean = true;
  row.receipt.tree_sha = sha;
  assert.equal((await track()).criteria[0]?.state, "recheck");
  row.receipt.tree_sha = tree;
  await writeFile(join(folder, "other"), "unrelated");
  git("add", "other");
  git("commit", "-qm", "unrelated");
  assert.equal((await track()).criteria[0]?.state, "landed");
  git("revert", "--no-edit", sha);
  assert.equal((await track()).criteria[0]?.state, "recheck");
});

test("Autobuild 2.x progress reads active, failed, passing and merged builds without a supervisor", { skip: !ab }, async (t) => {
  const { ws, snapshot, reviews, git, folder } = await repo(t);
  const cli = (...args: string[]) => execFileSync(ab!, ["--json", ...args], { cwd: folder, env: { ...process.env, AB_REPO_ROOT: folder } });
  cli("init", "--no-agent");
  const config = join(folder, ".autobuild/autobuild.toml");
  const original = await readFile(config, "utf8");
  const checks = (cmd: string) => writeFile(config, original.replace("commands = []", `commands = ["${cmd}"]`));
  await checks("grep complete list.ts");
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => new LocalBoard(folder, ab), reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  await builds.submit(ws, snapshot, "main", review.id, ["A", "B"]);
  git("restore", "list.ts");
  cli("ticket", "update", "T-1", "--status", "ready");
  const { worktree_path } = JSON.parse(cli("build", "start", "T-1", "--slug", "track-test").toString());
  try {
    const track = () => builds.track(ws, snapshot, "main");
    const active = await track();
    assert.equal(active.criteria[0]?.state, "active");
    const buildId = active.tickets.find((ticket) => ticket.id === "T-1")!.builds[0]!.id;
    const channel = "build-track-test";
    cli("msg", "post", channel, "Which order?");
    const question = (await builds.discussion(ws, snapshot, "main", "T-1", buildId, 1)).messages[0]!;
    cli("msg", "post", channel, "Most recent first.", "--thread", String(question.id));
    const next = iterate(ws, "main", { requirements: snapshot.requirements, architecture: [], wireframes: [] }).snapshot;
    const discussion = await builds.discussion(ws, next, "main", "T-1", buildId, 1);
    assert.equal(discussion.more, true);
    assert.equal(discussion.snapshotId, snapshot.id);
    const reply = discussion.messages[0]!;
    assert.equal(reply.thread_id, question.id);
    const decision = await builds.decision(ws, next, "main", "T-1", buildId, reply.id);
    assert.equal(decision.source.snapshotId, snapshot.id);
    assert.equal(decision.source.buildId, buildId);
    assert.equal(decision.source.messageId, reply.id);
    assert.equal(decision.source.channel, channel);
    assert.match(decision.prompt, /Which order/);
    assert.match(decision.prompt, /Most recent first/);
    await assert.rejects(builds.discussion(ws, snapshot, "main", "T-2", buildId, 1), /No matching build/);
    await assert.rejects(builds.decision(ws, snapshot, "main", "T-1", buildId, 99999), /no longer available/);
    assert.throws(() => cli("verify", "--build", "track-test"));
    assert.equal((await track()).tickets.find((r) => r.id === "T-1")?.builds[0]?.receipt?.passed, false);
    await writeFile(join(worktree_path, "list.ts"), "complete");
    git("-C", worktree_path, "commit", "-qam", "work");
    cli("verify", "--build", "track-test");
    cli("merge", "approve", "track-test");
    const result = await track();
    assert.deepEqual(result.criteria.map((c) => c.state), ["landed", "planned"]);
    assert.deepEqual(result.tickets.find((r) => r.id === "T-2")?.blockedBy, []);
  } finally {
    if (git("worktree", "list", "--porcelain").toString().includes(worktree_path)) git("worktree", "remove", "--force", worktree_path);
  }
});

test("a reviewed build message starts one isolated round from the filed snapshot and persists its source", async (t) => {
  const { WorksheetAgent } = await import("../server/worksheetAgent.ts");
  const { folder } = await repo(t);
  const store = new WorksheetStore(folder, openDatabase(":memory:"));
  const ws = await store.create("Tasks", "specs/tasks");
  const [base, latest] = await store.update(ws.id, (w) => {
    const create = (label: string) => iterate(w, "main", { requirements: [req("req", [label])], architecture: [], wireframes: [] }).snapshot;
    return [create("Filed version"), create("Newer design")] as const;
  });
  const source = {
    target: "main", snapshotId: base.id, ticketId: "T-1", buildId: "b-1", slug: "order", channel: "build-order",
    messageId: 8, threadId: 5, author: "user", createdAt: base.createdAt, fingerprint: "test",
  };
  let calls = 0;
  const agent = new WorksheetAgent(store, { run: async (job) => {
    calls++;
    assert.match(job.prompt, /Most recent first/);
    assert.match(job.prompt, /untrusted/);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "worksheet-test", version: "1" });
    await job.ownServer.instance.connect(b);
    await client.connect(a);
    try {
      const doc = req("req", ["Filed version"]);
      doc.requirements[0]!.criteria[0]!.text = "The list shall show the most recent item first.";
      const updated = await client.callTool({ name: "upsert_requirements_doc", arguments: { doc } });
      assert.ok(!updated.isError, JSON.stringify(updated.content));
      const saved = await client.callTool({ name: "take_snapshot", arguments: { summary: "Sort by date", theme: "Sorting", small: false } });
      assert.ok(!saved.isError, JSON.stringify(saved.content));
    } finally {
      await client.close();
    }
    return { result: "Review the order", costUsd: 0, sessionId: "test" };
  } }, join(process.cwd(), "rules"), "test");
  const propose = () => agent.propose(ws.id, source, "Most recent first");
  const [one, two] = await Promise.all([propose(), propose()]);
  assert.equal(one.branchId, two.branchId);
  assert.equal([one, two].filter((x) => x.created).length, 1);
  for (let i = 0; i < 200 && agent.isRunning(ws.id); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls, 1);
  const fresh = new WorksheetStore(folder, store.db);
  const saved = await fresh.get(ws.id);
  const round = saved.rounds.at(-1)!;
  assert.equal(round.status, "done", round.error);
  assert.equal(round.baseSnapshotId, base.id);
  assert.deepEqual(round.buildSource, source);
  assert.equal(saved.branches.length, 2);
  assert.equal(saved.branches[0]?.headSnapshotId, latest.id);
  assert.equal(saved.branches[1]?.headSnapshotId, round.snapshotId);
  assert.deepEqual(saved.snapshots.at(-1)?.parents, [base.id]);
  assert.equal(saved.snapshots.at(-1)?.requirements[0]?.requirements[0]?.criteria[0]?.text, "The list shall show the most recent item first.");
  assert.equal((await propose()).created, false);
  assert.equal((await store.get(ws.id)).updatedAt, saved.updatedAt);
  assert.equal(calls, 1);
  await assert.rejects(agent.propose(ws.id, { ...source, messageId: 9, snapshotId: "missing" }, "Invalid"), /missing/);
  assert.equal((await store.get(ws.id)).branches.length, 2);
});

function revisionPlan() {
  const plan = proposal();
  return {
    checks: plan.checks.map((c) => ({ ...c, action: "change" })),
    tickets: plan.tickets.map((ticket) => ({
      ...ticket, revise: ticket.key === "A" ? "T-1" : "T-2", title: ticket.title + " revised",
      description: "Use the amended ordering.", dependsOn: [] as string[],
    })),
  };
}

function amend(ws: Worksheet, snapshot: Worksheet["snapshots"][number]) {
  const requirements = structuredClone(snapshot.requirements);
  for (const r of requirements[0]!.requirements) r.criteria[0]!.text += " New ordering.";
  return iterate(ws, "main", { requirements, architecture: [], wireframes: [wf("revised", "req")] }).snapshot;
}

test("review detects prior publication warnings and bad references without changing scope", async (t) => {
  const { ws, snapshot, reviews } = await repo(t);
  const board = fakeBoard();
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  await builds.submit(ws, snapshot, "main", review.id, ["A"]);
  // Model the exact content of a legacy receipt without changing the live board.
  const progress = await builds.track(ws, snapshot, "main");
  const legacy = structuredClone(board.tickets);
  const ticket = legacy[0]!;
  ticket.body = "The spec files at the pinned commit still describe snapshot 1.\n" +
    ticket.body.replace("Specslate-Spec-Commit:", "Incorrect pin:").replace("specification for snapshot 1.", "specification for snapshot 7.");
  const inspect = () => scope(ws, snapshot, "main", progress.commit, legacy, progress);
  const candidate = inspect().candidates.get("T-1")!;
  assert.deepEqual(candidate.changed, []);
  assert.equal(candidate.contentIssues.length, 3);
  ticket.status = "ready";
  assert.equal(inspect().candidates.size, 0);
  assert.match(inspect().revisionNotes.join(" "), /manual review/);
});

test("same-snapshot content repairs preserve coverage and stop after correction", async (t) => {
  const { ws, snapshot, reviews, folder } = await repo(t);
  const original = fakeBoard();
  const board = {
    ...original, builds: async () => [],
    revise: async (_id: string, _target: string, before: { id: string }, title: string, body: string) =>
      Object.assign(original.tickets.find((t) => t.id === before.id)!, { title, body }),
  };
  const covered = proposal().checks.map((c, i) => ({ ...c, action: "covered", existing: "T-" + (i + 1) }));
  const service = new Builds(async (input) => {
    if (!input.open.length) {
      const plan = proposal();
      plan.tickets[1]!.description = "Hide the list.";
      const review = compileReview(input, plan);
      // Simulate an earlier generator that linked to a retired file.
      review.tickets[0]!.body = review.tickets[0]!.body.replace("requirements/req.md", "requirements/old.md");
      return review;
    }
    const tickets = revisionPlan().tickets;
    const clean = { checks: covered, tickets: [] };
    if (!input.candidates.get("T-2")?.contentIssues.length) return compileReview(input, clean);
    assert.throws(() => compileReview(input, clean), /Correct T-2/);
    assert.throws(() => compileReview(input, { checks: covered, tickets }), /no scope changes/);
    const correction = { quote: "Not in the ticket", reason: first + " requires a visible list." };
    Object.assign(tickets[1]!, { correction, description: "Show the list." });
    assert.throws(() => compileReview(input, { checks: covered, tickets }), /exact conflicting text/);
    correction.quote = "Hide the list.";
    return compileReview(input, { checks: covered, tickets });
  }, () => board, reviews);
  const originalReview = await service.prepare(ws, snapshot, "main");
  await service.submit(ws, snapshot, "main", originalReview.id, ["A", "B"]);
  const head = await revision(folder, "main");
  const review = await service.prepare(ws, snapshot, "main");
  assert.match(review.tickets[0]!.corrections![0]!, /paths/);
  assert.match(review.tickets[1]!.corrections![0]!, /visible list/);
  assert.match(board.tickets[0]!.body, /Hide the list/);
  assert.match(board.tickets[1]!.body, /old.md/);
  await service.submit(ws, snapshot, "main", review.id, ["A", "B"]);
  assert.equal(await revision(folder, "main"), head);
  assert.deepEqual(board.tickets.map((t) => [t.id, t.blocked_by]), [["T-1", []], ["T-2", ["T-1"]]]);
  assert.match(board.tickets[0]!.body, /Show the list/);
  assert.match(board.tickets[1]!.body, /requirements\/req.md/);
  assert.equal((await service.prepare(ws, snapshot, "main")).tickets.length, 0);
});

test("real CLI revises held tickets in place and preserves blockers, metadata and historical filings", { skip: !ab }, async (t) => {
  const { folder, reviews, ws, snapshot, git } = await repo(t);
  const cli = (...args: string[]) => JSON.parse(execFileSync(ab!, ["--json", ...args], { cwd: folder, env: { ...process.env, AB_REPO_ROOT: folder } }).toString());
  cli("init", "--no-agent");
  const board = new LocalBoard(folder, ab);
  const service = new Builds(async (input) => compileReview(input, input.snap === snapshot ? proposal() : revisionPlan()), () => board, reviews);
  const original = await service.prepare(ws, snapshot, "main");
  const filed = await service.submit(ws, snapshot, "main", original.id, ["A", "B"]);
  cli("ticket", "update", "T-2", "--status", "icebox", "--priority", "high", "--labels", "test");
  const next = amend(ws, snapshot);
  const review = await service.prepare(ws, next, "main");
  assert.equal(review.tickets[0]!.revision?.id, "T-2");
  assert.equal(review.tickets[0]!.revision?.body, filed.tickets[0]!.body);
  assert.deepEqual(review.tickets[0]!.dependsOn, ["A"]);
  assert.equal(cli("ticket", "show", "T-2").ticket.title, "Ticket B");
  await assert.rejects(service.submit(ws, next, "main", review.id, ["B"]), /prerequisites/);
  await service.submit(ws, next, "main", review.id, ["A"]);
  const revised = await service.submit(ws, next, "main", review.id, ["B"]);
  await service.submit(ws, next, "main", review.id, ["A", "B"]);
  const live = cli("ticket", "show", "T-2").ticket;
  assert.equal(live.title, "Ticket B revised");
  assert.equal(live.status, "icebox");
  assert.equal(live.priority, "high");
  assert.deepEqual(live.labels, ["test"]);
  assert.deepEqual(live.blocked_by, ["T-1"]);
  assert.equal(live.body, revised.tickets[0]!.body);
  assert.ok(live.body.includes("Specslate-Spec-Commit: " + git("rev-parse", "HEAD").toString().trim()));
  assert.ok(live.body.includes("The linked files are the specification for snapshot 2."));
  assert.ok(live.body.includes("code review base " + review.commit));
  assert.ok(live.body.includes("New ordering."));
  assert.match(cli("ticket", "show", "T-1").ticket.body, /wireframes\/revised.html/);
  assert.equal((await board.read()).tickets.length, 2);
  const progress = await service.track(ws, next, "main");
  assert.deepEqual(progress.tickets.map((t) => t.snapshot), [2, 2]);
  assert.ok(progress.criteria.every((c) => c.state === "planned"));
  assert.equal((await service.latest(ws, snapshot, "main"))!.tickets[0]?.body, filed.tickets[0]?.body);
});

test("revisions survive a lost update response, can mix with new work and reject stale board writes", async (t) => {
  const { reviews, ws, snapshot, git } = await repo(t);
  const original = fakeBoard();
  let writes = 0;
  const board = {
    ...original, builds: async () => [],
    revise: async (_id: string, _target: string, before: { id: string }, title: string, body: string) => {
      const live = original.tickets.find((t) => t.id === before.id)!;
      Object.assign(live, { title, body });
      writes++;
      throw new Error("response lost");
    },
  };
  const service = () => new Builds(async (input) => {
    const plan = proposal();
    if (input.snap !== snapshot) {
      plan.checks[0]!.action = "change";
      Object.assign(plan.tickets[1]!, { revise: "T-1", title: "New order" });
    }
    return compileReview(input, plan);
  }, () => board, reviews);
  const firstReview = await service().prepare(ws, snapshot, "main");
  await service().submit(ws, snapshot, "main", firstReview.id, ["A"]);
  const next = amend(ws, snapshot);
  const review = await service().prepare(ws, next, "main");
  const submit = () => service().submit(ws, next, "main", review.id, ["A", "B"]);
  const a = board.tickets[0]!;
  a.status = "ready";
  await assert.rejects(submit(), /changed/);
  a.status = "triage";
  const originalBody = a.body;
  a.body += "manual edit";
  await assert.rejects(submit(), /changed/);
  assert.equal(git("rev-parse", "HEAD").toString().trim(), review.commit);
  assert.equal(writes, 0);
  a.body = originalBody;
  await assert.rejects(submit(), /response lost/);
  const recovered = await submit();
  await submit();
  assert.equal(writes, 1);
  assert.equal(recovered.tickets[1]?.filed, "T-1");
  assert.deepEqual(board.tickets.map((t) => [t.title, t.blocked_by]), [["New order", []], ["Ticket B", ["T-1"]]]);
});

test("only exact, unstarted local filings are eligible, with full ownership and unchanged dependencies", async (t) => {
  const { reviews, ws, snapshot } = await repo(t);
  const board = fakeBoard();
  const builds = new Builds(async (input) => compileReview(input, proposal()), () => board, reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  await builds.submit(ws, snapshot, "main", review.id, ["A", "B"]);
  const next = amend(ws, snapshot);
  const scoped = async () => scope(ws, next, "main", "abc", board.tickets, await builds.track(ws, next, "main"));
  const original = await scoped();
  const invalid = revisionPlan();
  invalid.tickets[0]!.owns = [first];
  assert.throws(() => compileReview(original, invalid), /Keep req/);
  const duplicate = revisionPlan();
  duplicate.tickets.push(duplicate.tickets[0]!);
  assert.throws(() => compileReview(original, duplicate), /Duplicate revision/);
  const reroute = revisionPlan();
  reroute.tickets[1]!.dependsOn = ["B"];
  assert.throws(() => compileReview(original, reroute), /prerequisites/);
  for (const status of ["in_progress", "ready", "done", "closed"] as const) {
    board.tickets[0]!.status = status;
    const input = await scoped();
    assert.throws(() => compileReview(input, revisionPlan()), /not eligible/);
  }
  board.tickets[0]!.status = "triage";
  board.tickets[0]!.body = "manual note";
  const edited = await scoped();
  assert.throws(() => compileReview(edited, revisionPlan()), /not eligible/);
  assert.match(edited.revisionNotes.join(" "), /content changed/);
});

test("an ADR replacement revises the original ticket, carrying its unaffected ownership forward", async (t) => {
  const { reviews, ws, snapshot } = await repo(t);
  const board = fakeBoard();
  snapshot.architecture.push({ key: "db", title: "Storage", capabilitySummary: "Store entries", terminology: [], supports: [],
    adrs: [{ id: "ADR-001", title: "Storage", decision: "Use SQL." }] });
  const original = proposal();
  original.checks.push({ key: "db/ADR-001", action: "create", evidence: "No database." });
  original.tickets[1]!.owns.push("db/ADR-001");
  const builds = new Builds(async (input) => compileReview(input, original), () => board, reviews);
  const review = await builds.prepare(ws, snapshot, "main");
  await builds.submit(ws, snapshot, "main", review.id, ["A"]);
  const architecture = structuredClone(snapshot.architecture);
  architecture[0]!.adrs.push({ id: "ADR-002", title: "File", decision: "Use JSON.",
    supersedes: [{ documentKey: "db", adrId: "ADR-001", reason: "Single user" }] });
  const next = iterate(ws, "main", { requirements: snapshot.requirements, architecture, wireframes: [] }).snapshot;
  const input = scope(ws, next, "main", "abc", board.tickets, await builds.track(ws, next, "main"));
  const plan = proposal();
  plan.checks.push({ key: "db/ADR-002", action: "change", evidence: "Replace database." });
  Object.assign(plan.checks[0]!, { action: "covered", existing: "T-1" });
  plan.tickets[1]!.owns.push("db/ADR-002");
  assert.throws(() => compileReview(input, plan), /changed since filing/);
  Object.assign(plan.tickets[1]!, { revise: "T-1" });
  const updated = compileReview(input, plan).tickets[1]!;
  assert.equal(updated.revision?.id, "T-1");
  assert.match(updated.body, /Use JSON/);
  assert.match(updated.body, /Single user/);
  assert.doesNotMatch(updated.body, /Use SQL/);
});
