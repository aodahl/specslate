import assert from "node:assert/strict";
import { test } from "node:test";
import { createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { toolOptions } from "../server/agentRunner.ts";

const job = {
  ownServer: createSdkMcpServer({ name: "worksheet", tools: [] }),
  ownTools: ["mcp__worksheet__read_file"],
};

test("the default limits Claude to Specslate's server", () => {
  const options = toolOptions(job);
  assert.equal(options.strictMcpConfig, true);
  assert.deepEqual(options.settingSources, []);
  assert.deepEqual(options.allowedTools, job.ownTools);
  assert.deepEqual(options.tools, []);
  assert.equal(options.settings.disableAllHooks, true);
});

test("Claude MCP loads user settings and keeps approval prompts, built-ins and hooks off", () => {
  const options = toolOptions({ ...job, claudeMcp: ["docs__lookup", "issues"] });
  assert.equal(options.strictMcpConfig, false);
  assert.deepEqual(options.settingSources, ["user"]);
  assert.deepEqual(options.tools, []);
  assert.equal(options.settings.disableAllHooks, true);
  assert.equal(options.permissionMode, "dontAsk");
  assert.deepEqual(options.allowedTools, [...job.ownTools, "mcp__docs__lookup", "mcp__issues"]);
  assert.deepEqual(toolOptions({ ...job, claudeMcp: [] }).allowedTools, job.ownTools);
});
