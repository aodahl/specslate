import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { openDatabase } from "../server/database.ts";
import { WorksheetStore } from "../server/store.ts";
import { serve } from "../server/main.ts";
import { openRound } from "./history.ts";
import { RoundStatus } from "../shared/model.ts";

const root = join(import.meta.dirname, "..");
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "specslate-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), join(root, "server/cli.ts"), ...args], { cwd, encoding: "utf8" });
}

test("legacy projects do not silently start a second database", t => {
  const dir = fixture(t);
  mkdirSync(join(dir, ".autospec"));
  assert.match(cli(dir, "init").stderr, /upgrade instructions/);
  assert.ok(!existsSync(join(dir, ".specslate")));
});

test("personal init, promotion, Git exclusions and unsafe storage", t => {
  const dir = fixture(t);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  const init = cli(dir, "init");
  assert.equal(init.status, 0, init.stderr);
  assert.equal(cli(dir, "init").status, 0);
  assert.equal(git("status", "--porcelain"), "");
  assert.match(cli(dir, "init", "--shared").stdout, /Would move/);
  assert.ok(!existsSync(join(dir, "specslate.toml")));
  assert.equal(cli(dir, "init", "--shared", "--yes").status, 0);
  assert.match(git("status", "--porcelain", "-uall"), /\.specslate\/rules\/questions.md/);
  const rules = join(dir, ".specslate/rules/questions.md");
  writeFileSync(rules, "custom");
  assert.equal(cli(dir, "init", "--shared").status, 0);
  assert.equal(readFileSync(rules, "utf8"), "custom");
  const sub = join(dir, "sub");
  mkdirSync(sub);
  assert.match(cli(sub, "init").stderr, /initialized project/);
  git("add", "-f", ".specslate/specslate.db");
  assert.match(cli(dir, "init").stderr, /tracked by Git/);
  const other = fixture(t);
  symlinkSync(join(dir, ".specslate"), join(other, ".specslate"));
  assert.match(cli(other, "init").stderr, /Unsafe storage/);
});

test("each server enforces its own checkout and recovers interrupted work", async t => {
  const start = async () => {
    const folder = fixture(t);
    const store = new WorksheetStore(folder, openDatabase(":memory:"));
    const ws = await store.create("Test", "specs/test");
    await store.update(ws.id, w => { openRound(w, "main").status = RoundStatus.Working; });
    const server = await serve(store, root, 0, false);
    t.after(() => { server.close(); store.db.close(); });
    if (!server.listening) await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    assert.equal(address.address, "127.0.0.1");
    const url = `http://127.0.0.1:${address.port}/api`;
    const config = await (await fetch(url + "/config")).json();
    assert.equal(config.folder, folder);
    assert.equal(store.read(ws.id).rounds[0]!.status, RoundStatus.Failed);
    return { folder, url, id: ws.id, headers: { "x-specslate-instance": config.instance } };
  };
  const a = await start(), b = await start();
  assert.equal((await fetch(a.url + "/folders")).status, 404);
  assert.equal((await fetch(a.url + "/worksheets?folder=" + b.folder)).status, 400);
  assert.equal((await fetch(a.url + "/worksheets/" + b.id)).status, 404);
  assert.equal((await fetch(a.url + "/worksheets/" + a.id, { method: "DELETE", headers: b.headers })).status, 409);
  for (const sub of ["", "/export", "/builds", "/rounds"]) {
    const response = await fetch(a.url + "/worksheets/" + b.id + sub, { method: "POST", headers: a.headers, body: "{}" });
    assert.equal(response.status, 404);
  }
  assert.equal((await fetch(a.url + "/worksheets", { method: "POST", headers: a.headers, body: JSON.stringify({ folder: b.folder }) })).status, 400);
  assert.equal((await fetch(a.url + "/worksheets/" + a.id, { method: "PATCH", headers: a.headers, body: '{"title":"Renamed"}' })).status, 200);
});
