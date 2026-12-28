import { get } from "node:http";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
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

test("status and down target the live checkout, including an automatic port", { timeout: 20000 }, async t => {
  const dir = fixture(t), other = fixture(t);
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), join(root, "server/cli.ts"), "up", "--port", "0"], { cwd: dir });
  t.after(() => { child.kill(); });
  const exited = once(child, "exit");
  const [line] = await Promise.race([once(child.stdout, "data"), exited]);
  const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(url);
  assert.equal(cli(other, "down").status, 0);
  assert.equal(existsSync(join(other, ".specslate")), false);
  assert.equal(cli(dir, "status").stdout.trim(), url);
  assert.ok((await fetch(url + "/api/config")).ok);
  assert.equal(cli(dir, "down").stdout.trim(), "Stopped");
  assert.equal((await exited)[0], 0);
  assert.equal(cli(dir, "status").status, 1);
  assert.equal(cli(dir, "down").status, 0);
  assert.equal(cli(dir, "init").status, 0);
});

test("Claude MCP overrides stay in memory, apply to one worksheet and can disable startup grants", async t => {
  const store = new WorksheetStore(fixture(t), openDatabase(":memory:"));
  const a = await store.create("First", "specs/first");
  const b = await store.create("Second", "specs/second");
  const server = await serve(store, root, 0, false, ["docs__search"]);
  t.after(() => { server.close(); store.db.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api`;
  const config = await (await fetch(url + "/config")).json();
  assert.deepEqual(config.claudeMcp, ["docs__search"]);
  const read = async (id: string) => (await (await fetch(url + "/worksheets/" + id)).json()).claudeMcp;
  const set = (claudeMcp: unknown) => fetch(url + "/worksheets/" + a.id + "/mcp", {
    method: "POST", headers: { "x-specslate-instance": config.instance },
    body: JSON.stringify({ claudeMcp }),
  });
  assert.equal((await set(null)).status, 200);
  assert.equal(await read(a.id), null);
  assert.deepEqual(await read(b.id), ["docs__search"]);
  for (const invalid of [true, ["docs, Bash"], ["mcp__docs"], [4], ["*"]]) {
    assert.equal((await set(invalid)).status, 400);
  }
  assert.equal(await read(a.id), null);
  assert.equal((await set(["issues__lookup"])).status, 200);
  assert.deepEqual(await read(a.id), ["issues__lookup"]);
  assert.deepEqual(store.read(a.id), a);
});

test("MCP grants need an explicit startup opt-in and accept only MCP names", t => {
  const dir = fixture(t);
  assert.match(cli(dir, "up", "--allow-mcp", "docs").stderr, /Usage/);
  assert.match(cli(dir, "up", "--claude-mcp", "--allow-mcp", "docs, Bash").stderr, /SERVER/);
  assert.match(cli(dir, "init", "--claude-mcp").stderr, /Usage/);
});

test("up --host opts into all IPv4 interfaces and rejects unrelated hostnames", { timeout: 20000 }, async t => {
  const dir = fixture(t);
  assert.match(cli(dir, "up", "--host", "invalid").stderr, /Use --host/);
  assert.match(cli(dir, "status", "--host", "0.0.0.0").stderr, /Usage/);
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), join(root, "server/cli.ts"),
    "up", "--host", "0.0.0.0", "--port", "0"], { cwd: dir });
  t.after(() => { child.kill(); });
  const exited = once(child, "exit");
  const [line] = await Promise.race([once(child.stdout, "data"), exited]);
  const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(url);
  assert.equal(cli(dir, "status").stdout.trim(), url);
  assert.ok((await fetch(url + "/api/config")).ok);
  assert.ok((await fetch(url.replace("127.0.0.1", "127.0.0.2") + "/api/config")).ok);
  assert.match(String(line), /Listening on 0\.0\.0\.0:\d+/);
  const requestHost = (host: string) => new Promise<number | undefined>((resolve, reject) => {
    get(url + "/api/config", { headers: { host } }, res => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });
  assert.equal(await requestHost(hostname()), 200);
  assert.equal(await requestHost(hostname().split(".")[0] + ".local:8795"), 200);
  assert.equal(await requestHost("untrusted.example"), 403);
  assert.equal(cli(dir, "down").stdout.trim(), "Stopped");
  assert.equal((await exited)[0], 0);
});

test("detached up returns a live URL and reports startup failures", { timeout: 20000 }, async t => {
  const dir = fixture(t), other = fixture(t);
  const detached = (cwd: string, ...args: string[]) => spawnSync(process.execPath,
    ["--import", import.meta.resolve("tsx"), join(root, "server/cli.ts"), "up", ...args],
    { cwd, encoding: "utf8", timeout: 5000 });
  t.after(() => { cli(dir, "down"); cli(other, "down"); });
  assert.match(cli(dir, "init", "-d").stderr, /Usage/);
  const start = detached(dir, "-d", "--port", "0", "--claude-mcp", "--allow-mcp", "docs");
  assert.equal(start.status, 0, start.stderr);
  assert.match(start.stderr, /Claude MCP/);
  const url = cli(dir, "status").stdout.trim();
  assert.equal(start.stdout.trim(), `Specslate on ${url}`);
  assert.deepEqual((await (await fetch(url + "/api/config")).json()).claudeMcp, ["docs"]);
  const conflict = detached(other, "--detach", "--port", new URL(url).port);
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /EADDRINUSE/);
  assert.equal(cli(dir, "down").stdout.trim(), "Stopped");
  assert.equal(cli(dir, "status").status, 1);
});
