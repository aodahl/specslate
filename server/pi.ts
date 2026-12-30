import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AgentChoice, ModelOption } from "../shared/agent.ts";
import type { AgentJob, AgentResult } from "./agentRunner.ts";

const setup = "Install or update Pi, ensure pi is on PATH, sign in and restart Specslate.";
const flags = ["--mode", "rpc", "--offline", "--no-approve", "--no-session", "--no-extensions", "--no-mcp",
  "--no-builtin-tools", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files"];

async function withPi<T>(signal: AbortSignal, extension: string | undefined,
  work: (rpc: ReturnType<typeof protocol>) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), "specslate-pi-"));
  try {
    if (extension) await writeFile(join(cwd, "worksheet.js"), extension);
    signal.throwIfAborted();
    const child = spawn("pi", extension ? [...flags, "-e", "./worksheet.js"] : flags,
      { cwd, stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    const stop = () => { lines.close(); child.kill(); };
    child.on("error", stop);
    child.stdin.on("error", stop);
    signal.addEventListener("abort", stop, { once: true });
    try {
      return await work(protocol(lines, msg => child.stdin.write(JSON.stringify(msg) + "\n"), signal));
    } finally {
      signal.removeEventListener("abort", stop);
      stop();
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function protocol(lines: AsyncIterable<string>, send: (msg: object) => void, signal: AbortSignal) {
  const iterator = lines[Symbol.asyncIterator]();
  async function next() {
    const line = await iterator.next();
    signal.throwIfAborted();
    if (line.done) throw new Error("Pi stopped unexpectedly. " + setup);
    const event = JSON.parse(line.value);
    if (event.type === "response" && !event.success) throw new Error(event.error || "Pi command failed");
    if (event.type === "extension_error") throw new Error(event.error);
    return event;
  }
  async function request(type: string, params = {}) {
    send({ type, ...params });
    for (;;) {
      const event = await next();
      if (event.type === "response" && event.command === type) return event.data;
    }
  }
  return { send, next, request };
}

interface PiModel {
  provider: string;
  id: string;
  type?: string;
  reasoning: boolean;
  thinkingLevelMap?: Record<string, string | null>;
}

const modelId = (m: PiModel) => `pi:${m.provider}/${m.id}`;

export async function piCatalog(): Promise<{ models: ModelOption[]; error?: string }> {
  try {
    return await withPi(AbortSignal.timeout(5000), undefined, async rpc => {
      const data = await rpc.request("get_available_models");
      const models: ModelOption[] = [];
      for (const m of data.models as PiModel[]) {
        if (m.type && m.type !== "chat") continue;
        const levels = ["low", "medium", "high", "xhigh", "max"] as const;
        const efforts = levels.filter(level => m.thinkingLevelMap?.[level] !== null &&
          (level !== "max" && level !== "xhigh" || m.thinkingLevelMap?.[level]));
        models.push({ provider: "pi", model: modelId(m), label: `${m.provider}/${m.id}`,
          efforts: m.reasoning && efforts.length ? efforts : ["off"] });
      }
      if (!models.length) throw new Error("Pi has no available models. " + setup);
      return { models };
    });
  } catch (error) {
    return { models: [], error: (error as Error).message };
  }
}

// Pi extensions can request input over the same RPC stream. Use that channel
// for worksheet calls so no local server or credentials are needed for tools.
function worksheetExtension(tools: object[], systemPrompt: string) {
  return `export default function(pi) {
    pi.on("before_agent_start", async () => ({ systemPrompt: ${JSON.stringify(systemPrompt)} }));
    for (const tool of ${JSON.stringify(tools)}) {
      pi.registerTool({
        name: tool.name, label: tool.name, description: tool.description, parameters: tool.inputSchema,
        async execute(id, args, signal, update, ctx) {
          const reply = JSON.parse(await ctx.ui.input("specslate", JSON.stringify({ name: tool.name, args })));
          if (reply.isError) throw new Error(JSON.stringify(reply.content));
          return { content: reply.content, details: {} };
        }
      });
    }
    pi.on("session_start", async (_, ctx) => ctx.ui.notify(JSON.stringify(pi.getActiveTools())));
  }`;
}

export async function runPi(job: AgentJob, choice: AgentChoice, signal: AbortSignal,
  describe: (name: string, input: unknown) => string): Promise<AgentResult> {
  const client = new Client({ name: "specslate", version: "1" });
  const [local, server] = InMemoryTransport.createLinkedPair();
  try {
    await job.ownServer.instance.connect(server);
    await client.connect(local);
    const tools = (await client.listTools()).tools
      .filter(t => job.ownTools.includes(`mcp__${job.ownServer.name}__${t.name}`));
    return await withPi(signal, worksheetExtension(tools, job.systemPrompt), async rpc => {
      // If the extension failed to load, get_state will respond instead of
      // leaving us waiting for the startup notification until the turn timeout.
      rpc.send({ type: "get_state" });
      const ready = await rpc.next();
      const names = tools.map(t => t.name).sort();
      if (ready.type !== "extension_ui_request" || ready.method !== "notify" ||
          JSON.stringify(JSON.parse(ready.message).sort()) !== JSON.stringify(names))
        throw new Error("Pi could not isolate worksheet tools.");
      const slash = choice.model.indexOf("/");
      const model = await rpc.request("set_model", { provider: choice.model.slice(3, slash), modelId: choice.model.slice(slash + 1) });
      if (modelId(model) !== choice.model) throw new Error("Pi could not use the selected model.");
      await rpc.request("set_thinking_level", { level: choice.effort });
      rpc.send({ type: "prompt", message: job.prompt });
      let result = "";
      let calls = 0;
      let costUsd = 0;
      // Unpriced custom models can report a zero-filled usage object.
      const hasRates = Object.values(model.cost ?? {}).some(rate => typeof rate === "number" && rate > 0);
      let priced = false;
      let missing = false;
      for (;;) {
        const event = await rpc.next();
        if (event.type === "extension_ui_request") {
          if (event.method !== "input" || event.title !== "specslate") throw new Error("Unexpected Pi input request.");
          const { name, args } = JSON.parse(event.placeholder);
          if (!names.includes(name)) throw new Error("Unexpected Pi tool request.");
          if (++calls > (job.maxTurns ?? 80)) throw new Error("Pi reached the worksheet tool limit.");
          job.onActivity?.(describe(name, args));
          const reply = await client.callTool({ name, arguments: args }, undefined, { signal });
          if (reply.isError) job.onActivity?.(`${name} failed: ${JSON.stringify(reply.content).slice(0, 200)}`);
          rpc.send({ type: "extension_ui_response", id: event.id, value: JSON.stringify(reply) });
        } else if (event.type === "message_end" && event.message.role === "assistant") {
          const message = event.message;
          if (["error", "aborted"].includes(message.stopReason)) throw new Error(message.errorMessage || "Pi stopped.");
          // Each assistant message carries its own usage, including tool turns.
          const cost = message.usage?.cost?.total;
          if (Number.isFinite(cost) && (cost > 0 || (cost === 0 && hasRates && message.usage.totalTokens > 0))) {
            costUsd += cost;
            priced = true;
          } else missing = true;
          result = message.content.map((block: { type: string; text?: string }) => block.type === "text" ? block.text : "").join("").trim();
          if (result) job.onText?.(result);
        } else if (event.type === "agent_end") {
          return { result, sessionId: "", ...(priced && !missing ? { costUsd } : {}) };
        }
      }
    });
  } finally {
    await client.close();
    await job.ownServer.instance.close();
  }
}
