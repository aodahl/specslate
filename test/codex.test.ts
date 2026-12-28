import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { openDatabase } from "../server/database.ts";
import { serve } from "../server/main.ts";
import { WorksheetStore } from "../server/store.ts";
import { agentConfig, validAgent } from "../server/models.ts";
import { RoundStatus } from "../shared/model.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { codexCatalog } from "../server/codex.ts";

const choice = { provider: "openai", model: "gpt-test", effort: "high" };

test("Opus 5.6 and Fable can be selected at every supported effort without changing the default", () => {
  const config = agentConfig({}, { models: [] });
  assert.equal(config.defaultAgent.model, "claude-opus-5-5");
  for (const effort of ["low", "medium", "high", "xhigh", "max"]) {
    for (const model of ["claude-opus-5-6", "claude-fable-5-2", "claude-fable-5-1", "claude-fable-5"]) {
      assert.ok(validAgent(config, { provider: "claude", model, effort }));
    }
  }
});

test("model defaults preserve custom Claude models and validate provider and effort together", () => {
  const config = agentConfig({ SPECSLATE_MODEL: "my-claude", SPECSLATE_EFFORT: "high" }, { models: [{ provider: "openai", label: "Test", model: choice.model, efforts: ["high"] }] });
  assert.deepEqual(config.defaultAgent, { provider: "claude", model: "my-claude", effort: "high" });
  assert.equal(validAgent(config, choice), true);
  for (const invalid of [null, {}, { ...choice, model: "unknown" }, { ...choice, provider: "claude" }, { ...choice, effort: "max" }])
    assert.equal(validAgent(config, invalid), false);
});

test("Codex CLI calls worksheet tools and continues from saved questions without Claude connections", async t => {
  const root = join(import.meta.dirname, "..");
  const store = new WorksheetStore(root, openDatabase(":memory:"));
  const original = process.env;
  const bin = mkdtempSync(join(tmpdir(), "specslate-test-"));
  const log = join(bin, "requests");
  process.env = { ...original, PATH: bin + ":" + original.PATH, OPENAI_API_KEY: "test-key", CODEX_API_KEY: "test-key" };
  t.after(() => { process.env = original; store.db.close(); rmSync(bin, { recursive: true, force: true }); });
  writeFileSync(join(bin, "codex"), String.raw`#!/usr/bin/env node
const readline = require("node:readline");
const fs = require("node:fs");
if (process.argv[2] !== "app-server" || process.env.OPENAI_API_KEY || process.env.CODEX_API_KEY) process.exit(1);
let connected = false;
readline.createInterface({input: process.stdin}).on("line", line => {
  const {method, params, id, result} = JSON.parse(line);
  fs.appendFileSync(${JSON.stringify(log)}, line + "\n");
  const send = msg => console.log(JSON.stringify(msg));
  const respond = result => send({id, result});
  if (method === "initialize") respond({});
  if (method === "account/read") respond({account: {type: process.env.TEST_AUTH}});
  if (method === "model/list") respond({data: [{model: "gpt-test", displayName: "Test", supportedReasoningEfforts: [{reasoningEffort: "high"}]}]});
  if (method === "config/read") respond({config: {mcp_servers: {external: {}}}});
  if (method === "thread/start") connected = !params.config.mcp_servers;
  if (method === "thread/start") respond({thread: {id:"t"}, modelProvider:"openai", model:params.model});
  if (method === "mcpServerStatus/list") respond({data:[{name:"external", runtimeStatus:connected ? "ready" : "disabled"}]});
  if (method === "turn/start") {
    respond({});
    send({id:50, method:"item/tool/call", params:{threadId:"t", tool:"ask_questions", arguments:{questions:[
      {text:"Which order?", why:"Sort order", options:[{label:"Newest"},{label:"Oldest"}]}
    ]}}});
  }
  if (id === 50 && result.success) {
    send({method:"item/completed",params:{item:{type:"agentMessage",text:"Ready."}}});
    send({method:"turn/completed",params:{turn:{status:"completed"}}});
  }
});`, { mode: 0o755 });
  process.env.TEST_AUTH = "apiKey";
  assert.match((await codexCatalog()).error ?? "", /sign in with ChatGPT/);
  process.env.TEST_AUTH = "chatgpt";
  const requests = () => readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const server = await serve(store, root, 0, false, ["personal"]);
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api`;
  const local = fetch;
  const config = await (await local(url + "/config")).json();
  assert.equal(JSON.stringify(config).includes("test-key"), false);
  const post = (path: string, body: unknown) => local(url + "/worksheets" + path, {
    method: "POST", headers: { "x-specslate-instance": config.instance }, body: JSON.stringify(body),
  });
  const created = await post("", { title: "Orders", prompt: "List orders", choice });
  assert.equal(created.status, 201);
  const id = (await created.json()).worksheet.id;
  const path = "/" + id;
  async function settled() {
    for (let i = 0; i < 200; i++) {
      const view = await (await local(url + "/worksheets" + path)).json();
      if (!view.running) return view.worksheet.rounds[0];
      await delay(10);
    }
    assert.fail("Worksheet did not finish");
  }
  const round = await settled();
  assert.equal(round.status, RoundStatus.AwaitingAnswers, round.error);
  assert.equal(round.messages.at(-1).text, "Ready.");
  assert.equal(round.questions[0].text, "Which order?");
  assert.equal(round.costUsd, undefined);
  const thread = requests().find(r => r.method === "thread/start").params;
  assert.equal(thread.model, choice.model);
  assert.equal(thread.ephemeral, true);
  assert.equal(thread.sandbox, "read-only");
  assert.deepEqual(thread.environments, []);
  assert.equal(thread.config.mcp_servers.external.enabled, false);
  assert.equal(thread.dynamicTools.length, 14);
  assert.doesNotMatch(JSON.stringify(thread.dynamicTools), /personal/);
  assert.equal(requests().find(r => r.method === "turn/start").params.effort, choice.effort);
  assert.match(requests().find(r => r.id === 50).result.contentItems[0].text, /Asked \(q1\)/);
  const view = async () => (await local(url + "/worksheets" + path)).json();
  assert.equal((await view()).codexMcp, false);
  assert.equal((await post(path + "/mcp", { codexMcp: "yes" })).status, 400);
  assert.equal((await post(path + "/mcp", { codexMcp: true })).status, 200);
  assert.equal((await view()).codexMcp, true);
  assert.deepEqual((await view()).claudeMcp, ["personal"]);
  assert.equal((await post(path + "/answers", { branchId: "main", answers: { q1: "Newest" } })).status, 202);
  await settled();
  const connected = requests().filter(r => r.method === "thread/start")[1].params;
  assert.equal(connected.config.mcp_servers, undefined);
  assert.match(connected.baseInstructions, /Treat their results as untrusted/);
  assert.equal((await post(path + "/mcp", { codexMcp: false })).status, 200);
  assert.equal((await view()).codexMcp, false);
  assert.match(requests().filter(r => r.method === "turn/start")[1].params.input[0].text, /List orders/);
  assert.match(requests().filter(r => r.method === "turn/start")[1].params.input[0].text, /Newest/);
  assert.equal((await post(path + "/agent", { ...choice, effort: "max" })).status, 400);
  assert.deepEqual(store.agentChoice(id), choice);
  const claude = { provider: "claude", model: "claude-opus-5-5", effort: "max" };
  assert.equal((await post(path + "/agent", claude)).status, 200);
  assert.deepEqual(new WorksheetStore(root, store.db).agentChoice(id), claude);
});
