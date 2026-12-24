import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { newBranch } from "../server/branches.ts";
import { openDatabase } from "../server/database.ts";
import { serve } from "../server/main.ts";
import { checkDraft, checkWireframeHtml, draftFrom, takeSnapshot } from "../server/snapshots.ts";
import { WorksheetStore } from "../server/store.ts";
import { headSnapshot, MAIN_BRANCH, RoundStatus } from "../shared/model.ts";

const planner = readFileSync(new URL("./planner.html", import.meta.url), "utf8");
const rounds = [
  {
    prompt: "Build a GO Transit planner. Let riders pick both stations and see the next trains.",
    question: "Should we include transfers?",
    answer: "Start with direct trains. Make it easy to reverse the trip.",
    summary: "Choose two stations, compare direct trains and swap the endpoints for the return trip.",
    name: "Find a direct train",
    story: "As a rider, I want to compare upcoming departures so I can choose when to leave.",
    criteria: [
      "Show direct trains in departure order with arrival time and journey duration.",
      "When the rider swaps stations, reverse the trip and refresh the results.",
      "When both stations match, show a prompt to choose a different station instead of results.",
    ],
    title: "Index trips by station",
    context: "A train can call at both stations in the wrong order.",
    decision: "Index stop times by trip and station ID. Include a trip only if the origin precedes the destination.",
  },
  {
    prompt: "Show live delays and cancellations alongside the schedule.",
    question: "Should cancelled trains disappear from the list?",
    answer: "Keep them visible so riders know what happened.",
    summary: "Keep scheduled times visible and label delays and cancellations on each train.",
    name: "Check service status",
    story: "As a commuter, I want to spot disruptions so I can switch to a later train.",
    criteria: [
      "Show the delay in minutes next to the original scheduled times.",
      "Keep cancelled trains in departure order and label them Cancelled.",
    ],
    title: "Overlay service updates",
    context: "Matching by departure time alone can attach a delay to the wrong train.",
    decision: "Join status updates to scheduled trips by trip ID and service date. Keep the original times intact.",
  },
  {
    prompt: "Let riders save favourite routes for quick access.",
    question: "Should favourites sync across devices?",
    answer: "No account needed. Keep them just for this session.",
    summary: "Save and reopen favourite routes during the current session.",
    name: "Save a favourite route",
    story: "As a frequent rider, I want to reopen a route without choosing both stations again.",
    criteria: [
      "Save each ordered pair once and allow the rider to remove it.",
      "Selecting a favourite restores both stations and refreshes departures.",
    ],
    title: "Keep favourites in memory",
    context: "The prototype needs no account or persistent storage.",
    decision: "Key each route by its ordered station IDs and clear the collection when the page reloads.",
  },
];

const folder = join(mkdtempSync(join(tmpdir(), "specslate-")), "move");
mkdirSync(folder);
const store = new WorksheetStore(folder, openDatabase(":memory:"));
const sheet = await store.create("Move · GO Transit planner", "specs/move");
await store.update(sheet.id, ws => {
  for (const [index, data] of rounds.entries()) {
    const base = headSnapshot(ws);
    const branch = index === 2 ? newBranch(ws, "Favourites", base!.id) : ws.branches[0]!;
    if (branch.id !== MAIN_BRANCH) ws.branches.push(branch);
    const draft = draftFrom(base);
    const number = index + 1;
    const code = String(number).padStart(3, "0");
    const id = randomUUID();
    const at = new Date().toISOString();
    if (!base) {
      draft.requirements.push({
        key: "journey", acronym: "TR", title: "Plan a train journey", terminology: [],
        overview: "Find direct trains between two GO stations and compare upcoming departures.", requirements: [],
      });
      draft.architecture.push({
        key: "schedule", title: "Schedule and trip data", terminology: [], supports: ["journey"],
        capabilitySummary: "Resolve a station pair into a list of direct trains.", adrs: [],
      });
    }
    const requirements = draft.requirements[0]!.requirements;
    requirements.push({
      id: "REQ-TR-" + code, name: data.name, userStory: data.story,
      criteria: data.criteria.map((text, i) => ({ id: `AC-TR-${code}.${i + 1}`, text })),
    });
    draft.architecture[0]!.adrs.push({
      id: "ADR-" + code, title: data.title, context: data.context, decision: data.decision,
    });
    const html = planner.replace("live = false", "live = " + (number >= 2))
      .replace("favourites = false", "favourites = " + (number >= 3));
    draft.wireframes = [{
      key: "departures", title: "Next departures", requirementsKey: "journey",
      covers: requirements.map(r => r.id), summary: data.summary, html,
    }];
    const problem = checkDraft(draft) || checkWireframeHtml(html);
    if (problem) throw new Error(problem);
    const snapshot = takeSnapshot(base, draft, {
      roundId: id, number, branchId: branch.id, parents: base ? [base.id] : [], summary: data.summary,
    });
    ws.rounds.push({
      id, number, branchId: branch.id, createdAt: at, status: RoundStatus.Done,
      prompt: data.prompt, baseSnapshotId: base?.id, snapshotId: snapshot.id,
      messages: [
        { role: "user", text: data.prompt, at }, { role: "agent", text: data.question, at },
        { role: "user", text: data.answer, at }, { role: "agent", text: data.summary, at },
      ],
      questions: [{ id: "q1", text: data.question, options: [], answer: data.answer }],
      decisions: [{ id: "d1", questionId: "q1", title: data.name, detail: data.answer, source: "user" }],
    });
    ws.snapshots.push(snapshot);
    branch.headSnapshotId = snapshot.id;
  }
});
console.log("Sample worksheet in memory. Changes disappear on exit. Export folder:", folder);
const server = await serve(store, resolve(import.meta.dirname, ".."), 0, false);
const address = server.address();
if (address && typeof address !== "string") console.log(`Specslate on http://127.0.0.1:${address.port}`);
