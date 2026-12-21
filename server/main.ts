import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { MAIN_BRANCH, type Worksheet } from "../shared/model.ts";
import { targets } from "./autobuild.ts";
import { Builds } from "./builds.ts";
import { analyze } from "./buildReview.ts";
import { newBranch } from "./branches.ts";
import { branchExportDir } from "../shared/slug.ts";
import { AgentRunner, type Effort } from "./agentRunner.ts";
import { checkExportDir, defaultExportDir, exportSnapshot } from "./exporter.ts";
import { otherFeatures } from "./features.ts";
import { createSubfolder, expandHome, listSubfolders, resolveFolder } from "./folder.ts";
import { WorksheetStore } from "./store.ts";
import { WorksheetAgent } from "./worksheetAgent.ts";

/**
 * The worksheet server: a small JSON API, a server-sent event stream per
 * worksheet, and the page (Vite's dev middleware, or the built files with
 * NODE_ENV=production).
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT ?? 8795);
const production = process.env.NODE_ENV === "production";
const config = {
  /** The folder whose subfolders the Home page offers. */
  root: expandHome(process.env.AUTOSPEC_ROOT || join(homedir(), "Projects")),
  /** The folder selected by default for new worksheets, if any. */
  defaultFolder: process.env.AUTOSPEC_FOLDER ? expandHome(process.env.AUTOSPEC_FOLDER) : "",
};

const store = new WorksheetStore();
const runner = new AgentRunner({
  model: process.env.AUTOSPEC_MODEL,
  effort: (process.env.AUTOSPEC_EFFORT || undefined) as Effort | undefined,
  // Sessions are kept per working directory: keep it fixed, so they resume wherever the server was started from.
  cwd: root,
});
const builds = new Builds((input) => analyze(input, runner, store), undefined, undefined, (ws) => otherFeatures(store, ws));
const agent = new WorksheetAgent(store, runner, join(root, "rules"), `${hostname()}:${root}`);

/**
 * The project folder a request names in its "folder" query parameter, with
 * its worksheets known to the store. Every worksheet request names its folder,
 * since that is where the worksheet is saved.
 */
async function openFolder(req: IncomingMessage): Promise<string> {
  const asked = new URL(req.url ?? "/", "http://localhost").searchParams.get("folder") ?? "";
  if (!asked.trim()) throw new HttpError(400, "A folder is required.");
  const folder = await resolveFolder(asked).catch((err: Error) => {
    throw new HttpError(404, err.message);
  });
  await agent.recover(await store.open(folder));
  return folder;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A worksheet as the page gets it: with whether the agent is running, and the folder's other features. */
async function view(ws: Worksheet) {
  return { worksheet: ws, running: agent.isRunning(ws.id), features: await otherFeatures(store, ws) };
}

async function body<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  try {
    return (chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}) as T;
  } catch {
    throw new HttpError(400, "The request body isn't JSON.");
  }
}

function send(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
}

function str(v: unknown, what: string, max = 20_000): string {
  if (typeof v !== "string" || !v.trim()) throw new HttpError(400, `${what} is required.`);
  if (v.length > max) throw new HttpError(400, `${what} is too long.`);
  return v.trim();
}

async function worksheetOr404(id: string, folder: string): Promise<Worksheet> {
  if (store.folderOf(id) !== folder) throw new HttpError(404, "No such worksheet in this folder.");
  try {
    return await store.get(id);
  } catch {
    throw new HttpError(404, "No such worksheet.");
  }
}

/** Runs an agent action, reporting "busy" or a refused action as 409. */
async function act(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    throw new HttpError(409, err instanceof Error ? err.message : String(err));
  }
}

async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const method = req.method ?? "GET";
  if (path === "/api/config" && method === "GET") return send(res, 200, config);
  if (path === "/api/folders" && method === "GET") {
    try {
      return send(res, 200, { root: config.root, folders: await listSubfolders(config.root) });
    } catch (err) {
      throw new HttpError(502, `Couldn't list the folders in ${config.root}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (path === "/api/folders" && method === "POST") {
    const b = await body<{ name?: string }>(req);
    const folder = await createSubfolder(config.root, str(b.name, "A folder name", 80)).catch((err: Error) => {
      throw new HttpError(err.message.startsWith("There's already") ? 409 : 400, err.message);
    });
    return send(res, 201, folder);
  }
  if (path === "/api/worksheets" && method === "GET") return send(res, 200, await store.list(await openFolder(req)));
  if (path === "/api/worksheets" && method === "POST") {
    const b = await body<{ title?: string; folder?: string; prompt?: string }>(req);
    const folder = await resolveFolder(str(b.folder ?? config.defaultFolder, "A folder", 4096)).catch((err: Error) => {
      throw new HttpError(400, err.message);
    });
    const prompt = str(b.prompt, "A prompt");
    const title = str(b.title, "A feature name", 120);
    const exportDir = defaultExportDir(title);
    await agent.recover(await store.open(folder));
    const clash = (await store.list(folder)).find((s) => s.title.toLowerCase() === title.toLowerCase() || s.exportDir === exportDir);
    if (clash) throw new HttpError(409, `This folder already has a feature "${clash.title}". Open it, or choose another name.`);
    const ws = await store.create(title, folder, exportDir);
    await act(() => agent.startRound(ws.id, MAIN_BRANCH, prompt));
    return send(res, 201, await view(await store.get(ws.id)));
  }

  const wf = path.match(/^\/api\/worksheets\/([0-9a-f-]{36})\/wireframes\/([0-9a-f-]{36})\/([a-z0-9][a-z0-9-]*)$/);
  if (wf && method === "GET") {
    const ws = await worksheetOr404(wf[1]!, await openFolder(req));
    const round = ws.rounds.find((r) => r.id === wf[2]);
    const source = ws.snapshots.find((s) => s.id === round?.snapshotId) ?? round?.draft;
    const wireframe = source?.wireframes.find((w) => w.key === wf[3]);
    if (!wireframe) throw new HttpError(404, "No such wireframe.");
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      // Agent-written HTML: no network, and a sandbox (its own opaque origin) even when opened in a tab of its own.
      "content-security-policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; sandbox allow-scripts allow-forms allow-modals",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
    res.end(wireframe.html);
    return;
  }

  const m = path.match(/^\/api\/worksheets\/([0-9a-f-]{36})(\/[a-z]+)?$/);
  if (!m) throw new HttpError(404, "Not found.");
  const id = m[1]!;
  const sub = m[2] ?? "";
  const ws = await worksheetOr404(id, await openFolder(req));

  if (sub === "" && method === "GET") return send(res, 200, await view(ws));
  if (sub === "" && method === "PATCH") {
    const b = await body<{ title?: string }>(req);
    const title = str(b.title, "A title", 120);
    await store.update(id, (w) => void (w.title = title));
    return send(res, 200, await view(await store.get(id)));
  }
  if (sub === "" && method === "DELETE") {
    if (agent.isRunning(id)) throw new HttpError(409, "The agent is working on this feature. Wait for it to finish, then delete it.");
    await store.remove(id);
    res.writeHead(204).end();
    return;
  }
  if (sub === "/events" && method === "GET") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const write = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // Views are built one at a time, so they arrive in the order of the changes.
    let queue = Promise.resolve();
    const sendView = (w: Worksheet) => {
      queue = queue.then(async () => void write("worksheet", await view(w))).catch(() => undefined);
    };
    sendView(ws);
    // The running flag changes after the last save of a step, so send it again shortly after each change.
    let lastRunning = agent.isRunning(id);
    const poll = setInterval(() => {
      const now = agent.isRunning(id);
      if (now !== lastRunning) {
        lastRunning = now;
        void store.get(id).then(sendView);
      }
    }, 500);
    const stop = store.subscribe(
      id,
      sendView,
      (e) => write("activity", e),
    );
    const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
    req.on("close", () => {
      stop();
      clearInterval(ping);
      clearInterval(poll);
    });
    return;
  }
  if (sub === "/rounds" && method === "POST") {
    const b = await body<{ prompt?: string; branchId?: string }>(req);
    const prompt = str(b.prompt, "A prompt");
    await act(() => agent.startRound(id, b.branchId ?? MAIN_BRANCH, prompt));
    return send(res, 202, await view(await store.get(id)));
  }
  if (sub === "/answers" && method === "POST") {
    const b = await body<{ answers?: Record<string, string>; note?: string; branchId?: string }>(req);
    await act(() => agent.answer(id, b.branchId ?? MAIN_BRANCH, b.answers ?? {}, b.note ?? ""));
    return send(res, 202, await view(await store.get(id)));
  }
  if (sub === "/retry" && method === "POST") {
    const b = await body<{ branchId?: string }>(req);
    await act(() => agent.retry(id, b.branchId ?? MAIN_BRANCH));
    return send(res, 202, await view(await store.get(id)));
  }
  if (sub === "/branches" && method === "POST") {
    const b = await body<{ name?: string; fromSnapshotId?: string }>(req);
    const name = str(b.name, "A branch name", 60);
    const from = str(b.fromSnapshotId, "A snapshot id", 100);
    let branchId = "";
    await act(() =>
      store.update(id, (w) => {
        const branch = newBranch(w, name, from);
        w.branches.push(branch);
        branchId = branch.id;
      }),
    );
    return send(res, 201, { ...(await view(await store.get(id))), branchId });
  }
  if (sub === "/merges" && method === "POST") {
    const b = await body<{ targetBranchId?: string; sourceBranchId?: string; note?: string }>(req);
    const target = str(b.targetBranchId, "The branch to merge into", 100);
    const source = str(b.sourceBranchId, "The branch to merge", 100);
    await act(() => agent.merge(id, target, source, b.note ?? ""));
    return send(res, 202, await view(await store.get(id)));
  }
  if (sub === "/builds" && method === "POST") {
    if (req.headers["content-type"]?.split(";")[0] !== "application/json" || req.headers["sec-fetch-site"] === "cross-site")
      throw new HttpError(403, "Build requests must come from Autospec.");
    const b = await body<{
      action?: string; snapshotId?: string; target?: string; commit?: string; reviewId?: string; selected?: string[];
      ticketId?: string; buildId?: string; limit?: number; messageId?: number; fingerprint?: string; prompt?: string;
    }>(req);
    const snap = ws.snapshots.find((s) => s.id === b.snapshotId);
    if (!snap) throw new HttpError(404, "No such snapshot.");
    try {
      if (b.action === "targets") return send(res, 200, await targets(ws.folder));
      const target = str(b.target, "A target branch", 1024);
      if (b.action === "discussion" || b.action === "decision" || b.action === "propose") {
        const ticketId = str(b.ticketId, "A ticket ID", 128);
        const buildId = str(b.buildId, "A build ID", 128);
        if (b.action === "discussion") {
          const limit = b.limit ?? 30;
          if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new HttpError(400, "Invalid message limit.");
          return send(res, 200, await builds.discussion(ws, snap, target, ticketId, buildId, limit));
        }
        if (!b.messageId || !Number.isSafeInteger(b.messageId) || b.messageId < 1) throw new HttpError(400, "Invalid message ID.");
        const decision = await builds.decision(ws, snap, target, ticketId, buildId, b.messageId);
        if (b.action === "decision") return send(res, 200, decision);
        if (decision.source.fingerprint !== b.fingerprint) throw new HttpError(409, "The source changed. Review the build message again.");
        const result = await agent.propose(id, decision.source, str(b.prompt, "A reviewed decision"));
        return send(res, result.created ? 202 : 200, result);
      }
      if (b.action === "progress") return send(res, 200, await builds.track(ws, snap, target));
      if (b.action === "status") return send(res, 200, await builds.status(ws, snap, target));
      if (b.action === "publish") {
        if (!ws.branches.some((branch) => branch.headSnapshotId === snap.id)) throw new HttpError(409, "Publish the latest snapshot on this design branch.");
        return send(res, 200, await builds.publish(ws, snap, target, str(b.commit, "A Git commit")));
      }
      if (b.action === "latest") return send(res, 200, await builds.latest(ws, snap, target));
      if (b.action === "prepare") return send(res, 200, await builds.prepare(ws, snap, target));
      if (b.action === "submit" && Array.isArray(b.selected) && b.selected.every((k) => typeof k === "string"))
        return send(res, 200, await builds.submit(ws, snap, target, str(b.reviewId, "A review ID"), b.selected));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(409, (err as Error).message);
    }
    throw new HttpError(400, "Invalid build request.");
  }
  if (sub === "/export" && method === "POST") {
    const b = await body<{ snapshotId?: string; dir?: string }>(req);
    const snapshotId = str(b.snapshotId, "A snapshot id", 100);
    const snap = ws.snapshots.find((s) => s.id === snapshotId);
    if (!snap) throw new HttpError(404, "No such snapshot.");
    const branch = ws.branches.find((x) => x.headSnapshotId === snap.id);
    if (!branch) throw new HttpError(409, "Only a branch's latest snapshot can be exported.");
    let dir: string;
    let files: number;
    try {
      dir = checkExportDir(b.dir ?? (branch.id === MAIN_BRANCH ? ws.exportDir : branchExportDir(ws.exportDir, branch.name)));
      files = await exportSnapshot(ws, snap, dir, await otherFeatures(store, ws));
    } catch (err) {
      throw new HttpError(409, err instanceof Error ? err.message : String(err));
    }
    await store.update(id, (w) => {
      // The feature's export folder is where its main branch goes.
      if (branch.id === MAIN_BRANCH) w.exportDir = dir;
      w.snapshots.find((s) => s.id === snapshotId)!.export = { at: new Date().toISOString(), dir, files };
    });
    return send(res, 200, await view(await store.get(id)));
  }
  throw new HttpError(404, "Not found.");
}

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

async function serveBuilt(res: ServerResponse, path: string): Promise<void> {
  const dist = join(root, "dist");
  const file = normalize(join(dist, path === "/" ? "index.html" : path));
  const target = file.startsWith(dist) ? file : join(dist, "index.html");
  try {
    const data = await readFile(target);
    res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
    res.end(data);
  } catch {
    const data = await readFile(join(dist, "index.html"));
    res.writeHead(200, { "content-type": "text/html" });
    res.end(data);
  }
}

const vite = production
  ? null
  : await (await import("vite")).createServer({ root, server: { middlewareMode: true }, appType: "spa" });

const server = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  if (path.startsWith("/api/")) {
    api(req, res, path).catch((err: unknown) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) send(res, status, { error: err instanceof Error ? err.message : String(err) });
      else res.end();
    });
    return;
  }
  if (vite) vite.middlewares(req, res);
  else void serveBuilt(res, path);
});

server.listen(PORT, () => console.log(`Autospec on http://localhost:${PORT}`));
