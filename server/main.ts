import { validMcp, type ClaudeMcp } from "../shared/mcp.ts";
import { changeDraft } from "./manual.ts";
import type { DraftAction } from "../shared/manual.ts";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import { extname, join, normalize } from "node:path";
import { randomUUID } from "node:crypto";
import { MAIN_BRANCH, type Worksheet } from "../shared/model.ts";
import { targets } from "./autobuild.ts";
import { Builds, ReviewStore } from "./builds.ts";
import { analyze } from "./buildReview.ts";
import { newBranch } from "./branches.ts";
import { branchExportDir } from "../shared/slug.ts";
import { piCatalog } from "./pi.ts";
import { codexCatalog } from "./codex.ts";
import { agentConfig, validAgent } from "./models.ts";
import { AgentRunner } from "./agentRunner.ts";
import { checkExportDir, defaultExportDir, exportSnapshot } from "./exporter.ts";
import { otherFeatures } from "./features.ts";
import { WorksheetStore } from "./store.ts";
import { WorksheetAgent } from "./worksheetAgent.ts";

/**
 * The worksheet server: a small JSON API, a server-sent event stream per
 * worksheet, and the page (built assets or Vite during development).
 */

export async function serve(store: WorksheetStore, root: string, port: number, dev: boolean, claudeMcp?: readonly string[], host: "127.0.0.1" | "0.0.0.0" = "127.0.0.1") {
  const folder = store.folder;
  const agents = agentConfig(process.env, ...await Promise.all([codexCatalog(), piCatalog()]));
  const config = { agents, folder, instance: randomUUID(), claudeMcp: claudeMcp ?? null };
  // Grants belong to this server session, never to a worksheet export or a repository.
  const overrides = new Map<string, ClaudeMcp>();
  const codexConnections = new Set<string>();
  const connections = (id: string) => overrides.has(id) ? overrides.get(id)! : config.claudeMcp;
  const runner = new AgentRunner({ cwd: folder });
  const choice = (id: string) => {
    const saved = store.agentChoice(id);
    if (validAgent(agents, saved)) return saved;
    // A changed CLI catalog must never silently route a CLI worksheet to Claude.
    if (saved && typeof saved === "object" && "provider" in saved && (saved.provider === "openai" || saved.provider === "pi") &&
        "model" in saved && typeof saved.model === "string") {
      const model = agents.models.find(m => m.provider === saved.provider && m.model === saved.model);
      return { provider: saved.provider as "openai" | "pi", model: saved.model, effort: model?.efforts[0] ?? "medium" as const };
    }
    return agents.defaultAgent;
  };
  const builds = new Builds((input) => analyze(input, runner, store, choice(input.ws.id)), undefined, new ReviewStore(store.db), (ws) => otherFeatures(store, ws));
  const agent = new WorksheetAgent(store, runner, join(root, "rules"), `${hostname()}:${folder}`, connections, choice, id => codexConnections.has(id));
  await agent.recover(store.interrupted());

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
    return { agents, choice: choice(ws.id), worksheet: ws, claudeMcp: connections(ws.id), codexMcp: codexConnections.has(ws.id), running: agent.isRunning(ws.id), features: await otherFeatures(store, ws) };
  }

  async function body<T>(req: IncomingMessage): Promise<T> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    try {
      const value = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
      if (!value || typeof value !== "object" || "folder" in value) throw new Error();
      return value as T;
    } catch {
      throw new HttpError(400, "Expected a JSON object without a project folder.");
    }
  }

  function send(res: ServerResponse, status: number, data: unknown): void {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(data));
  }

  function str(v: unknown, what: string, max = 20_000): string {
    if (typeof v !== "string" || !v.trim()) throw new HttpError(400, `${what} is required.`);
    if (v.length > max) throw new HttpError(400, `${what} is too long.`);
    return v.trim();
  }

  async function worksheetOr404(id: string): Promise<Worksheet> {
    if (store.folderOf(id) !== folder) throw new HttpError(404, "No such worksheet in this folder.");
    try {
      return await store.get(id);
    } catch {
      throw new HttpError(404, "No such worksheet.");
    }
  }

  /** Runs an agent action, reporting "busy" or a refused action as 409. */
  async function act<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw new HttpError(409, err instanceof Error ? err.message : String(err));
    }
  }

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? "GET";
    const query = new URL(req.url!, "http://localhost").searchParams;
    if (query.has("folder")) throw new HttpError(400, "Project selection is fixed at startup.");
    if (path === "/api/config" && method === "GET") return send(res, 200, config);
    if ((method !== "GET" || req.headers["x-specslate-instance"]) && req.headers["x-specslate-instance"] !== config.instance)
      throw new HttpError(409, "Specslate restarted. Reload this tab before making changes.");
    if (path === "/api/worksheets" && method === "GET") return send(res, 200, await store.list());
    if (path === "/api/worksheets" && method === "POST") {
      const b = await body<{ title?: string; prompt?: string; choice?: unknown; claudeMcp?: unknown; codexMcp?: unknown }>(req);
      const prompt = str(b.prompt, "A prompt");
      const title = str(b.title, "A feature name", 120);
      const exportDir = defaultExportDir(title);
      const clash = (await store.list()).find((s) => s.title.toLowerCase() === title.toLowerCase() || s.exportDir === exportDir);
      if (clash) throw new HttpError(409, `This folder already has a feature "${clash.title}". Open it, or choose another name.`);
      if (b.claudeMcp !== undefined && !validMcp(b.claudeMcp)) throw new HttpError(400, "Invalid Claude MCP permissions.");
      if (b.codexMcp !== undefined && typeof b.codexMcp !== "boolean") throw new HttpError(400, "Invalid Codex MCP setting.");
      const selected = b.choice === undefined ? agents.defaultAgent : b.choice;
      if (!validAgent(agents, selected)) throw new HttpError(400, "Invalid model or reasoning effort.");
      const ws = await store.create(title, exportDir);
      store.setAgent(ws.id, selected);
      if (b.claudeMcp !== undefined) overrides.set(ws.id, b.claudeMcp);
      if (b.codexMcp) codexConnections.add(ws.id);
      await act(() => agent.startRound(ws.id, MAIN_BRANCH, prompt));
      return send(res, 201, await view(await store.get(ws.id)));
    }

    const wf = path.match(/^\/api\/worksheets\/([0-9a-f-]{36})\/wireframes\/([0-9a-f-]{36})\/([a-z0-9][a-z0-9-]*)$/);
    if (wf && method === "GET") {
      const ws = await worksheetOr404(wf[1]!);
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
    const ws = await worksheetOr404(id);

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
      overrides.delete(id);
      res.writeHead(204).end();
      return;
    }
    if (sub === "/agent" && method === "POST") {
      const selected = await body<unknown>(req);
      if (!validAgent(agents, selected)) throw new HttpError(400, "Invalid model or reasoning effort.");
      if (agent.isRunning(id)) throw new HttpError(409, "Wait for the agent to finish before changing models.");
      store.setAgent(id, selected);
      return send(res, 200, choice(id));
    }
    if (sub === "/mcp" && method === "POST") {
      const { claudeMcp, codexMcp } = await body<{ claudeMcp?: unknown; codexMcp?: unknown }>(req);
      if (codexMcp === undefined ? !validMcp(claudeMcp) : typeof codexMcp !== "boolean" || claudeMcp !== undefined)
        throw new HttpError(400, "Invalid MCP settings.");
      if (agent.isRunning(id)) throw new HttpError(409, "Wait for the agent to finish before changing connections.");
      if (validMcp(claudeMcp)) overrides.set(id, claudeMcp);
      else if (codexMcp) codexConnections.add(id);
      else codexConnections.delete(id);
      store.refresh(id);
      return send(res, 200, { claudeMcp, codexMcp });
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
    if (sub === "/draft" && method === "POST") {
      const input = await body<DraftAction>(req);
      const result = await act(() => store.update(id, w => changeDraft(w, input)));
      return send(res, 200, result);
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
        throw new HttpError(403, "Build requests must come from Specslate.");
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

  const machine = hostname().toLowerCase();
  const networkNames = host === "0.0.0.0" ? [machine, machine.split(".")[0] + ".local"] : [];
  const allowedHosts = new Set(["localhost", host, ...networkNames]);
  const vite = !dev
    ? null
    : await (await import("vite")).createServer({ root, server: { middlewareMode: true, allowedHosts: networkNames, fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.specslate/**"] } }, appType: "spa" });

  const server = createServer((req, res) => {
    const requestedHost = req.headers.host?.toLowerCase().replace(/:\d+$/, "");
    if (!requestedHost || (!allowedHosts.has(requestedHost) && requestedHost !== req.socket.localAddress)) {
      res.writeHead(403).end();
      return;
    }
    if (!req.url?.startsWith("/")) {
      res.writeHead(400).end();
      return;
    }
    const path = new URL("http://localhost" + req.url).pathname;
    if (path.startsWith("/api/")) {
      api(req, res, path).catch((err: unknown) => {
        const status = err instanceof HttpError ? err.status : err instanceof Error && err.message.includes("UNIQUE constraint") ? 409 : 500;
        if (status === 500) console.error(err);
        if (!res.headersSent) send(res, status, { error: err instanceof Error ? err.message : String(err) });
        else res.end();
      });
      return;
    }
    if (vite) vite.middlewares(req, res);
    else void serveBuilt(res, path);
  });

  if (vite) server.once("close", () => void vite.close());
  server.listen(port, host);
  await once(server, "listening");
  return server;
}
