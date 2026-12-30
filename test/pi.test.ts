import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { piCatalog } from "../server/pi.ts";
import { agentUnavailable } from "../shared/agent.ts";
import { AgentRunner } from "../server/agentRunner.ts";
import { agentConfig, validAgent } from "../server/models.ts";

test("missing Pi does not change the default or route Pi choices to Claude", async t => {
  const original = process.env;
  process.env = { PATH: "" };
  t.after(() => { process.env = original; });
  const catalog = await piCatalog();
  assert.match(catalog.error ?? "", /PATH/);
  assert.equal(agentConfig({}, { models: [] }, catalog).defaultAgent.provider, "claude");
  const config = agentConfig({ SPECSLATE_MODEL: "pi:local/gone" }, { models: [] }, catalog);
  assert.equal(config.defaultAgent.provider, "pi");
  assert.ok(agentUnavailable(config, config.defaultAgent));
  assert.equal(validAgent(config, config.defaultAgent), false);
});

test("Pi uses the selected model and only the granted worksheet tools", {skip: spawnSync("pi", ["--version"]).status !== 0}, async t => {
  const cwd = mkdtempSync(join(tmpdir(), "specslate-test-"));
  const original = process.env;
  process.env = { PATH: original.PATH, HOME: cwd, PI_CODING_AGENT_DIR: cwd };
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    const first = requests.length === 1;
    const delta = first ? { role: "assistant", tool_calls: [{ index: 0, id: "abc", type: "function",
      function: { name: "read_file", arguments: '{"path":"guide"}' } }] } : { role: "assistant", content: "Done." };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end("data: " + JSON.stringify({ id: "reply", usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }, choices: [{ index: 0, delta, finish_reason: first ? "tool_calls" : "stop" }] }) + "\n\ndata: [DONE]\n\n");
  });
  t.after(() => { process.env = original; server.close(); rmSync(cwd, { recursive: true, force: true }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  writeFileSync(join(cwd, "models.json"), JSON.stringify({ providers: { local: {
    api: "openai-completions", baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "fake",
    models: [{ id: "test/model", name: "Test", reasoning: false, cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } }],
  } } }));
  const catalog = await piCatalog();
  assert.equal(catalog.error, undefined);
  const config = agentConfig({ SPECSLATE_MODEL: "pi:local/test/model" }, { models: [] }, catalog);
  const choice = config.defaultAgent;
  assert.equal(choice.effort, "off");
  assert.ok(validAgent(config, choice));
  const ownServer = createSdkMcpServer({ name: "test", tools: [
    tool("read_file", "Read file", { path: z.string() }, async ({ path }) => ({ content: [{ type: "text", text: "Read " + path }] })),
    tool("hidden", "Not granted", {}, async () => ({ content: [] })),
  ] });
  const activity: string[] = [];
  const result = await new AgentRunner({ cwd, timeoutMs: 8000 }).run({
    choice, label: "test", systemPrompt: "Worksheet instructions", prompt: "Read guide",
    ownServer, ownTools: ["mcp__test__read_file"], onActivity: line => activity.push(line),
  });
  assert.equal(result.result, "Done.");
  assert.equal(result.sessionId, "");
  assert.equal(result.costUsd?.toFixed(6), "0.000400");
  assert.deepEqual(activity, ["Reading guide"]);
  assert.equal(requests[0].model, "test/model");
  assert.deepEqual(requests[0].tools.map((t: any) => t.function.name), ["read_file"]);
  assert.equal(requests[0].messages[0].content, "Worksheet instructions");
  assert.equal(requests[1].messages.at(-1).content, "Read guide");
});
