#!/usr/bin/env node
import { validMcp } from "../shared/mcp.ts";
import { listenForCommands, runCommand } from "./control.ts";
import { fork, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { parse } from "smol-toml";
import { backup, ensureDirectory, openDatabase, regular } from "./database.ts";
import { RULE_FILES } from "./rules.ts";
import { WorksheetStore } from "./store.ts";

const usage = `Usage: specslate <command>
  init [--shared] [--yes]            Initialize the current project
  up [-d] [--port N] [--claude-mcp]  Serve this project (default 127.0.0.1)
    -d, --detach                     Run in the background and print the URL when ready
    --host ADDRESS                   Bind to 127.0.0.1 or 0.0.0.0 (all IPv4 interfaces)
    --claude-mcp                     Load personal Claude MCP connections for worksheets
    --allow-mcp SERVER[__TOOL]       Preapprove a server or tool with --claude-mcp (repeatable)
  status                             Print this project’s running URL
  down                               Stop this project’s server
  backup                             Make a verified SQLite backup
  export DIRECTORY                   Write portable worksheet JSON files`;
const assets = resolve(import.meta.dirname, import.meta.url.endsWith(".ts") ? ".." : "../..");
const folder = realpathSync(process.cwd());
const state = join(folder, ".specslate");
const path = join(state, "specslate.db");

function checkRoot() {
  const initialized = (dir: string) => existsSync(join(dir, ".specslate")) || existsSync(join(dir, "specslate.toml"));
  if (!initialized(folder)) {
    for (let dir = dirname(folder); ; dir = dirname(dir)) {
      if (initialized(dir) && dir !== process.env.HOME) throw new Error(`Run Specslate from the initialized project at ${dir}.`);
      if (dir === dirname(dir)) break;
    }
  }
  regular(state, true);
  const git = spawnSync("git", ["ls-files", "--", ".specslate/*.db*", ".specslate/*.lock*", ".specslate/local.toml", ".specslate/specslate.toml"], { encoding: "utf8" });
  if (git.stdout?.trim()) throw new Error(`Private Specslate files are tracked by Git. Untrack them first:\n${git.stdout}`);
  if (git.status !== 0 && existsSync(join(folder, ".git"))) throw new Error("Cannot check Git for tracked private files.");
}

// An OS-held SQLite lock releases automatically on process exit, even after a crash.
function acquire() {
  const file = join(state, "writer.lock");
  for (const suffix of ["", "-journal", "-shm", "-wal"]) regular(file + suffix);
  const lock = new DatabaseSync(file);
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    throw new Error("Specslate is already running in this checkout. Use specslate status or specslate down.");
  }
  return lock;
}

function configure(shared: boolean, yes: boolean) {
  const primary = join(folder, "specslate.toml");
  const personal = join(state, "specslate.toml");
  const local = join(state, "local.toml");
  const hasShared = regular(primary), hasPersonal = regular(personal);
  if (hasShared && hasPersonal) throw new Error("Conflicting specslate.toml files. Keep one primary configuration.");
  const initial = '[worksheets]\nsource = "local"\n';
  const config = hasShared || hasPersonal ? readFileSync(hasShared ? primary : personal, "utf8") : initial;
  const settings = parse(config) as { worksheets?: { source?: string } };
  if ((settings.worksheets?.source ?? "local") !== "local") throw new Error("This version supports local worksheets only.");
  const prefs = regular(local) ? parse(readFileSync(local, "utf8")) : {};
  if (shared && hasPersonal && !yes) {
    console.log(`Would move ${personal} to ${primary} and fill missing .specslate/rules files. Review before sharing:\n${config}Run specslate init --shared --yes to proceed.`);
    return;
  }
  const ignore = join(state, ".gitignore");
  const existing = regular(ignore) ? readFileSync(ignore, "utf8") : "";
  const missing = ["/.gitignore", "/*.db*", "/writer.lock*", "/local.toml", "/specslate.toml"].filter(rule => !existing.split(/\r?\n/).includes(rule));
  if (missing.length) appendFileSync(ignore, "\n" + missing.join("\n") + "\n");
  if (shared && hasPersonal) renameSync(personal, primary);
  if (!hasShared && !hasPersonal) writeFileSync(shared ? primary : personal, initial, { flag: "wx" });
  if (shared) {
    ensureDirectory(join(state, "rules"));
    for (const name of RULE_FILES) {
      const file = join(state, "rules", name);
      if (!regular(file)) copyFileSync(join(assets, "rules", name), file);
    }
  }
  return { port: prefs.port ?? 8795 };
}

// Keep the IPC channel open until both HTTP and checkout commands are ready.
const background = process.env.SPECSLATE_DETACHED === "1" && !!process.send;
if (background) delete process.env.SPECSLATE_DETACHED;

function startDetached() {
  const child = fork(import.meta.filename, process.argv.slice(2), {
    detached: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: { ...process.env, SPECSLATE_DETACHED: "1" },
  });
  return new Promise<string>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => reject(new Error(`Server exited during startup (${signal ?? code}).`)));
    child.on("message", ({ ready, error }: { ready?: string; error?: string }) => {
      if (ready === undefined && error === undefined) return;
      child.disconnect();
      child.unref();
      if (ready !== undefined) resolve(ready);
      else reject(new Error(error));
    });
  });
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    detach: { type: "boolean", short: "d" },
    shared: { type: "boolean" }, yes: { type: "boolean" }, dev: { type: "boolean" },
    "claude-mcp": { type: "boolean" }, "allow-mcp": { type: "string", multiple: true },
    help: { type: "boolean", short: "h" }, port: { type: "string" }, host: { type: "string" },
  } });
  const [command, destination] = positionals;
  if (!command || values.help) return console.log(usage);
  if (!["init", "up", "status", "down", "backup", "export"].includes(command) ||
      positionals.length !== (command === "export" ? 2 : 1) ||
      ((values.shared || values.yes) && command !== "init") ||
      ((values.detach || values.host !== undefined || values.port || values.dev || values["claude-mcp"]) && command !== "up") ||
      (values["allow-mcp"] && !values["claude-mcp"])) throw new Error(usage);
  const claudeMcp = values["claude-mcp"] ? values["allow-mcp"] ?? [] : undefined;
  if (claudeMcp && !validMcp(claudeMcp))
    throw new Error("Use --allow-mcp SERVER or SERVER__TOOL without the mcp__ prefix.");
  const host = values.host ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "0.0.0.0") throw new Error("Use --host 127.0.0.1 or --host 0.0.0.0.");
  if (command === "up" && !background) {
    if (host === "0.0.0.0") console.warn("Listening on all IPv4 interfaces. Anyone who can reach this port can use Specslate without authentication.");
    if (claudeMcp) console.warn("Claude MCP is on by default for worksheets. Connected tools can send data and make changes without a prompt.");
    if (values.detach) return console.log(await startDetached());
  }
  checkRoot();
  if (command === "status" || command === "down") return runCommand(command);
  ensureDirectory(state);
  const lock = acquire();
  const config = configure(!!values.shared, !!values.yes);
  if (!config) return lock.close();
  const db = openDatabase(path);
  const store = new WorksheetStore(folder, db);
  if (command === "backup") {
    console.log("Verified backup:", backup(db, state));
  } else if (command === "export") {
    const target = resolve(destination!);
    ensureDirectory(target);
    for (const { id } of await store.list()) {
      const ws = store.read(id);
      for (const b of ws.branches) { delete b.sessionHost; delete b.sessionId; }
      const { folder: _folder, ...portable } = ws;
      writeFileSync(join(target, id + ".json"), JSON.stringify(portable, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    }
    console.log("Exported worksheets to", target);
  } else if (command === "init") {
    console.log("Initialized Specslate in", folder);
  } else {
    const port = Number(values.port ?? process.env.PORT ?? config.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid port.");
    const { serve } = await import("./main.ts");
    const server = await serve(store, assets, port, !!values.dev, claudeMcp, host);
    server.once("close", () => { db.close(); lock.close(); });
    try {
      const ready = await listenForCommands(server);
      if (background) process.send!({ ready });
      else console.log(ready);
    } catch (error) {
      server.close();
      throw error;
    }
    return;
  }
  db.close();
  lock.close();
}

main().catch(error => {
  if (background) return process.send!({ error: error.message }, () => process.exit(1));
  console.error("Specslate:", error.message);
  process.exitCode = 1;
});
