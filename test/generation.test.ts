import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { openDatabase } from "../server/database.ts";
import { WorksheetStore } from "../server/store.ts";
import { WorksheetAgent } from "../server/worksheetAgent.ts";
import type { AgentChoice } from "../shared/agent.ts";
import { artifactRound, Generation } from "../web/src/Generation.tsx";
import { iterate, req, sheet, wf } from "./history.ts";

test("a snapshot includes discussion and writes, while artifacts share only their writing step", async t => {
  const store = new WorksheetStore(process.cwd(), openDatabase(":memory:"));
  t.after(() => store.db.close());
  const { id } = await store.create("Lists", "lists");
  let choice: AgentChoice = { provider: "claude", model: "sonnet", effort: "medium" };
  const agent = new WorksheetAgent(store, { async run(job) {
    if (job.choice?.provider === "claude") return { result: "Continue?", sessionId: "", costUsd: 0.25 };
    const client = new Client({ name: "test", version: "1" });
    const [local, server] = InMemoryTransport.createLinkedPair();
    await job.ownServer.instance.connect(server);
    await client.connect(local);
    try {
      await client.callTool({ name: "upsert_requirements_doc", arguments: { doc: req("a") } });
      await client.callTool({ name: "upsert_wireframe", arguments: { wireframe: wf("w") } });
      await client.callTool({ name: "take_snapshot", arguments: { summary: "Lists", theme: "Lists", small: false } });
    } finally {
      await client.close();
    }
    return { result: "Done", sessionId: "", costUsd: 0.5 };
  } }, "rules", "here", undefined, () => choice);
  await agent.startRound(id, "main", "List items");
  while (agent.isRunning(id)) await new Promise(resolve => setTimeout(resolve, 10));
  choice = { provider: "pi", model: "pi:local/test/model", effort: "high" };
  await agent.answer(id, "main", {}, "Yes");
  while (agent.isRunning(id)) await new Promise(resolve => setTimeout(resolve, 10));
  const ws = store.read(id);
  const round = ws.rounds[0]!;
  assert.ok(round.snapshotId, round.error);
  assert.equal(round.costUsd, 0.75);
  assert.deepEqual(round.steps?.[1], { ...choice, keys: ["a", "w"], costUsd: 0.5 });
  const snapshot = renderToStaticMarkup(createElement(Generation, { round }));
  assert.match(snapshot, /Mixed · \$0.75/);
  assert.match(snapshot, /Claude · sonnet · medium/);
  const artifact = renderToStaticMarkup(createElement(Generation, { round, item: "w" }));
  assert.match(artifact, /Pi · ≈\$0.25/);
  assert.match(artifact, /Pi · local · test\/model · high/);
  assert.doesNotMatch(artifact, /Claude/);
  const next = iterate(ws, "main", ws.snapshots[0]!);
  assert.equal(artifactRound(ws, next.round.id, "a"), round);
  assert.equal(artifactRound(ws, next.round.id, "w"), round);
});

test("missing prices stay unavailable and partial totals preserve sub-cent costs", () => {
  const { round } = iterate(sheet(), "main", { requirements: [req("a")], architecture: [], wireframes: [] });
  round.steps = [{ provider: "openai", model: "gpt", effort: "low", keys: ["a"] }];
  const artifact = renderToStaticMarkup(createElement(Generation, { round, item: "a" }));
  assert.match(artifact, /Cost unavailable/);
  assert.doesNotMatch(artifact, /\$0/);
  round.costUsd = 0.0004;
  round.steps.push({ provider: "pi", model: "pi:local/test", effort: "off", keys: [], costUsd: round.costUsd });
  const summary = renderToStaticMarkup(createElement(Generation, { round }));
  assert.match(summary, /&lt;\$0.01\+/);
  assert.match(summary, /\$0.0004 \(partial\)/);
});
