import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface, type Interface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AgentJob, AgentResult } from "./agentRunner.ts";
import type { AgentChoice, Effort, ModelOption } from "../shared/agent.ts";

const login = "Run codex login, sign in with ChatGPT and restart Specslate.";
const features = ["shell_tool", "unified_exec", "apps", "plugins", "hooks", "memories", "computer_use", "multi_agent"];

function protocol(lines: Interface, write: (line: string) => void, signal: AbortSignal, failure: () => Error | undefined) {
  const iterator = lines[Symbol.asyncIterator]();
  const send = (message: object) => write(JSON.stringify(message) + "\n");
  let serial = 0;
  async function next() {
    signal.throwIfAborted();
    const line = await iterator.next();
    signal.throwIfAborted();
    if (line.done) throw failure() ?? new Error("Codex CLI stopped unexpectedly. Update @openai/codex and check codex login status.");
    return JSON.parse(line.value);
  }
  // One outstanding request at a time. Only a running turn may ask for tools.
  async function request(method: string, params: object) {
    const id = ++serial;
    send({ id, method, params });
    for (;;) {
      const message = await next();
      if (message.method && message.id != null) throw new Error(`Unexpected Codex request: ${message.method}`);
      if (message.id !== id) continue;
      if (message.error) throw new Error(`Codex ${method}: ${message.error.message}`);
      return message.result;
    }
  }
  return { send, next, request };
}

// Each operation owns one short-lived app-server. Its working directory is outside
// the project so Codex won't load repository instructions or project settings.
async function withCodex<T>(signal: AbortSignal, work: (rpc: ReturnType<typeof protocol>) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), "specslate-codex-"));
  const env = { ...process.env };
  for (const key of ["OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_BASE_URL"]) delete env[key];
  const child = spawn("codex", ["app-server", "-c", 'model_provider="openai"', "-c", 'web_search="disabled"',
    ...features.flatMap(key => ["--disable", key])], { cwd, env, stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout });
  let failure: Error | undefined;
  const stop = () => { lines.close(); child.kill(); };
  child.on("error", error => {
    failure = new Error(`Cannot start Codex CLI (${error.message}). Install @openai/codex and ensure codex is on PATH.`);
    lines.close();
  });
  child.stdin.on("error", stop);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const rpc = protocol(lines, line => child.stdin.write(line), signal, () => failure);
    await rpc.request("initialize", { clientInfo: { name: "specslate", version: "1" }, capabilities: { experimentalApi: true } });
    rpc.send({ method: "initialized" });
    const { account } = await rpc.request("account/read", { refreshToken: false });
    if (account?.type !== "chatgpt") throw new Error(login);
    return await work(rpc);
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    await rm(cwd, { recursive: true, force: true });
  }
}

interface CodexModel {
  model: string;
  displayName: string;
  hidden: boolean;
  supportedReasoningEfforts: { reasoningEffort: string }[];
}

export async function codexCatalog(): Promise<{ models: ModelOption[]; error?: string }> {
  try {
    const models = await withCodex(AbortSignal.timeout(5000), async rpc => {
      const options: ModelOption[] = [];
      let cursor: string | null = null;
      do {
        const page = await rpc.request("model/list", { cursor, modelProvider: "openai" });
        for (const m of page.data as CodexModel[]) {
          const efforts = m.supportedReasoningEfforts.map(e => e.reasoningEffort)
            .filter((e): e is Effort => ["low", "medium", "high", "xhigh", "max"].includes(e));
          if (!m.hidden && efforts.length) options.push({ provider: "openai", model: m.model, label: m.displayName, efforts });
        }
        cursor = page.nextCursor;
      } while (cursor);
      if (!options.length) throw new Error("No supported models were returned by Codex.");
      return options;
    });
    return { models };
  } catch (error) {
    return { models: [], error: (error as Error).message };
  }
}

export async function runCodex(job: AgentJob, choice: AgentChoice, signal: AbortSignal,
  describe: (name: string, input: unknown) => string): Promise<AgentResult> {
  const client = new Client({ name: "specslate", version: "1" });
  const [local, server] = InMemoryTransport.createLinkedPair();
  try {
    await job.ownServer.instance.connect(server);
    await client.connect(local);
    const dynamicTools = (await client.listTools()).tools
      .filter(t => job.ownTools.includes(`mcp__${job.ownServer.name}__${t.name}`))
      .map(t => ({ type: "function", name: t.name, description: t.description, inputSchema: t.inputSchema, deferLoading: false }));
    return await withCodex(signal, async rpc => {
      // Config tables merge, so an empty mcp_servers table would retain personal connections.
      const config: Record<string, unknown> = { project_doc_max_bytes: 0 };
      if (!job.codexMcp) {
        const settings = await rpc.request("config/read", {});
        config.mcp_servers = Object.fromEntries(Object.keys(settings.config.mcp_servers ?? {}).map(name => [name, { enabled: false }]));
      }
      const started = await rpc.request("thread/start", {
        model: choice.model, modelProvider: "openai", allowProviderModelFallback: false,
        ephemeral: true, approvalPolicy: "never", sandbox: "read-only", environments: [],
        config, baseInstructions: job.systemPrompt, dynamicTools,
      });
      if (started.modelProvider !== "openai" || started.model !== choice.model) throw new Error("Codex could not use the selected model.");
      const threadId = started.thread.id;
      const status = await rpc.request("mcpServerStatus/list", { threadId });
      const active = status.data.filter((s: { runtimeStatus: string }) => s.runtimeStatus !== "disabled");
      if (!job.codexMcp && (status.nextCursor || active.length))
        throw new Error("Codex could not isolate personal MCP connections.");
      if (job.codexMcp) {
        job.onActivity?.(active.length
          ? "Codex MCP: " + active.map((s: { name: string; runtimeStatus: string }) => `${s.name} (${s.runtimeStatus})`).join(", ")
          : "No personal MCP servers found at startup");
      }
      await rpc.request("turn/start", {
        threadId, effort: choice.effort, input: [{ type: "text", text: job.prompt, text_elements: [] }],
      });
      let result = "";
      let calls = 0;
      for (;;) {
        const { id, method, params } = await rpc.next();
        if (id != null) {
          if (method !== "item/tool/call" || params.threadId !== threadId || params.namespace ||
              !dynamicTools.some(t => t.name === params.tool)) throw new Error(`Unexpected Codex request: ${method}`);
          if (++calls > (job.maxTurns ?? 80)) throw new Error("Codex reached the worksheet tool limit.");
          job.onActivity?.(describe(params.tool, params.arguments));
          const reply = await client.callTool({ name: params.tool, arguments: params.arguments }, undefined, { signal });
          const text = JSON.stringify(reply.content);
          if (reply.isError) job.onActivity?.(`${params.tool} failed: ${text.slice(0, 200)}`);
          rpc.send({ id, result: { success: !reply.isError, contentItems: [{ type: "inputText", text }] } });
        } else if (method === "item/completed" && params.item.type === "agentMessage") {
          result = params.item.text.trim();
          if (result) job.onText?.(result);
        } else if (method === "turn/completed") {
          if (params.turn.status !== "completed") throw new Error(params.turn.error?.message ?? `Codex turn ${params.turn.status}`);
          return { result, sessionId: "" };
        }
      }
    });
  } finally {
    await client.close();
    await job.ownServer.instance.close();
  }
}
