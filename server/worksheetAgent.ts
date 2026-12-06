import { randomUUID } from "node:crypto";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { stat } from "node:fs/promises";
import { DecisionSource, MessageRole, RoundStatus, latestSnapshot, type Round, type Worksheet } from "../shared/model.ts";
import type { AgentRunner } from "./agentRunner.ts";
import { MANIFEST } from "./exporter.ts";
import { FolderReader } from "./folder.ts";
import { checkRelated, featuresPrompt, otherFeatures } from "./features.ts";
import type { FeatureSummary } from "../shared/model.ts";
import { loadRules, rulesPrompt, type Rule } from "./rules.ts";
import { checkDraft, checkWireframeHtml, draftFrom, takeSnapshot, type Draft } from "./snapshots.ts";
import type { WorksheetStore } from "./store.ts";

/**
 * The worksheet agent. Each step of a round is one Claude Agent SDK run that
 * resumes the worksheet's session, so the agent keeps the whole conversation:
 * the user's prompt starts a round, the agent asks questions and ends its
 * turn, the user's answers start the next step, and the round ends when the
 * agent takes a snapshot. Its tools read the worksheet's folder and write
 * to the round; they never change the folder. Exporting a snapshot is
 * something the user does.
 */

const OWN = "worksheet";
const own = (name: string) => `mcp__${OWN}__${name}`;
const ROUND_TOOLS = [
  "list_files",
  "read_file",
  "search_files",
  "read_feature",
  "ask_questions",
  "record_decisions",
  "read_draft",
  "upsert_requirements_doc",
  "upsert_architecture_doc",
  "upsert_wireframe",
  "read_wireframe",
  "remove_document",
  "take_snapshot",
].map(own);

const Term = z.object({ term: z.string(), definition: z.string() });
const Related = z
  .array(z.object({ feature: z.string().describe("The other feature's id, as listed under Other features."), key: z.string().describe("The document's key in that feature.") }))
  .optional()
  .describe("Documents in other features of this project that this one depends on, builds on or overlaps with.");
const Key = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, digits and dashes");

const RequirementsDocInput = z.object({
  key: Key.describe('Stable key for this document across snapshots, e.g. "req-checkout". Keep it when you revise the document.'),
  title: z.string().describe('The feature\'s name, e.g. "Checkout".'),
  acronym: z.string().regex(/^[A-Z][A-Z0-9-]*$/).describe('Feature acronym for IDs, e.g. "CO" gives REQ-CO-001.'),
  overview: z.string().describe("1-2 narrative paragraphs: what the feature does and why users need it."),
  terminology: z.array(Term),
  requirements: z.array(
    z.object({
      id: z.string().regex(/^REQ-[A-Z0-9-]+-\d{3}$/),
      name: z.string(),
      userStory: z.string().describe('"As a [role], I want to [action], so that I can [outcome]."'),
      criteria: z.array(z.object({ id: z.string().regex(/^AC-[A-Z0-9-]+-\d{3}\.\d+$/), text: z.string() })),
    }),
  ),
  related: Related,
});

const ArchitectureDocInput = z.object({
  key: Key.describe('Stable key for this document across snapshots, e.g. "arch-payments". Keep it when you revise the document.'),
  title: z.string(),
  capabilitySummary: z.string().describe("One concise paragraph: the capability's stable architectural purpose, scope and boundaries."),
  terminology: z.array(Term),
  adrs: z.array(
    z.object({
      id: z.string().regex(/^ADR-\d{3}$/),
      title: z.string(),
      decision: z.string(),
      context: z.string().optional(),
      consequences: z.string().optional(),
    }),
  ),
  supports: z.array(Key).describe("Keys of the requirements documents in the draft whose behavior this document's decisions enable or constrain."),
  parent: Key.optional().describe("Key of the parent architecture document, for a child document."),
  related: Related,
});

const WireframeInput = z.object({
  key: Key.describe('Stable key for this wireframe across snapshots, e.g. "wf-checkout". Keep it when you revise the wireframe.'),
  title: z.string().describe("What it shows, e.g. \"Checkout journey\"."),
  requirementsKey: Key.describe("Key of the requirements document in the draft that it depicts."),
  covers: z.array(z.string().regex(/^REQ-[A-Z0-9-]+-\d{3}$/)).min(1).describe("The requirement IDs of that document it shows."),
  summary: z.string().describe("One or two sentences: the journeys, scenarios and states it shows."),
  html: z.string().describe("The whole wireframe: one self-contained HTML document with inline CSS and JavaScript."),
});

function emptyDraft(): Draft {
  return { requirements: [], architecture: [], wireframes: [] };
}

function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}
function problem(t: string) {
  return { ...text(t), isError: true };
}

/** The parts of the system prompt that don't change with the folder or its rules. */
function systemPrompt(folder: string, rules: Rule[], title: string, features: FeatureSummary[]): string {
  return `You are the Autospec agent. You turn a user's description of a feature or a whole software product into specifications, by leading a short conversation with them. Everything you produce is drawn on a worksheet the user sees: their prompt, then the questions you asked and the decisions made, then the snapshot of documents and wireframes.

# What you write

- Requirements documents hold user stories with acceptance criteria: product behavior, what and not how. IDs: REQ-<ACRONYM>-NNN for requirements, AC-<ACRONYM>-NNN.N for acceptance criteria.
- Architecture documents hold Architecture Decision Records (ADRs): lasting technical decisions, numbered ADR-NNN within each document. Each architecture document supports the requirements documents whose behavior it enables or constrains.
- Wireframes are low-fidelity, clickable HTML of the screens the requirements describe.

The writing rules at the end say how to write each of them and how to ask the user questions. Follow them closely. The tools check the ID formats.

# The project folder

The worksheet belongs to a folder on the user's machine: ${folder}
It may hold code, documentation, or specs exported from earlier worksheets (in folders with a ${MANIFEST} file). Read it with list_files, read_file and search_files, with paths relative to the folder. In the first round, look before asking your first questions: learn the product's terms, what exists already and the technology in use, so you don't ask what the folder answers and don't contradict it. Read selectively: READMEs, docs and existing specs first, and code only where it settles a question. The folder is read-only to you: your documents go into the worksheet through your own tools, and the user exports a snapshot when they choose.

# This feature and the project's others

This worksheet is one feature of the project: "${title}". Each worksheet in the project folder is a feature, and this one sits alongside the others below (their latest snapshots).

${featuresPrompt(features)}

Read another feature with read_feature when this one touches it. Reuse its terms, don't specify again what it already covers, and don't contradict its decisions; if this feature needs one of them changed, say so to the user instead. Where a document here depends on, builds on or overlaps with a document there, name that document in its related list.

# How a round goes

1. The user's message starts a round: a new product or feature, or a change to the latest snapshot.
2. Understand it and check the project folder. Then ask the critical product and architecture questions with ask_questions, following the question rules (the first option of each is your recommendation), and end your turn. Don't ask what you can sensibly assume.
3. The user's answers come as the next message. Record them, and your own assumptions, with record_decisions. Ask more batches as the question rules say.
4. Write the documents: upsert_requirements_doc and upsert_architecture_doc, one document per call, the whole document each time. Keep keys and IDs stable across snapshots, and continue numbering when you add requirements or ADRs.
5. Draw the wireframes for the requirements you wrote, with upsert_wireframe, following the wireframe rules.
6. take_snapshot with a one or two sentence summary ends the round. Then reply with a short note to the user: what the snapshot holds, and what they could refine next.

A follow-up round starts from a draft that is a copy of the latest snapshot (read_draft shows it). Change only what the user's request touches: revise documents in place, add new ones, remove ones that no longer apply. Untouched documents stay as they are. Revise a wireframe when the requirements it depicts changed (read_wireframe gives its HTML), draw one for a new requirements document with a user interface, and remove one whose document is gone.

# How wireframes run

The worksheet shows wireframes in a sandbox with no network and no same-origin access. Each one is a single self-contained HTML document from <html> to </html>, with inline <style> and <script> only: no external URLs, fonts or images, no localStorage, sessionStorage or cookies, no history.pushState, and no access to the parent window. Keep all state in JavaScript variables. Aim for under 40 KB.

Keep your messages to the user short and plain; the worksheet shows the detail.

# Writing rules

${rulesPrompt(rules)}`;
}

export class WorksheetAgent {
  private readonly running = new Set<string>();

  constructor(
    private readonly store: WorksheetStore,
    private readonly agent: AgentRunner,
    /** Autospec's own rules folder, with the built-in writing rules. */
    private readonly builtInRules: string,
    /** This machine and install, to tell whether a worksheet's saved session can be resumed here. */
    private readonly sessionHost: string,
  ) {}

  isRunning(worksheetId: string): boolean {
    return this.running.has(worksheetId);
  }

  /** Starts a round with the user's prompt: a new product, or a change to the latest snapshot. */
  async startRound(worksheetId: string, prompt: string): Promise<void> {
    this.assertIdle(worksheetId);
    const ws = await this.store.get(worksheetId);
    const open = ws.rounds.at(-1);
    if (open && open.status !== RoundStatus.Done && open.status !== RoundStatus.Failed) {
      throw new Error("Finish the current round first: answer the agent's questions.");
    }
    const base = latestSnapshot(ws);
    const round: Round = {
      id: randomUUID(),
      number: ws.rounds.length + 1,
      prompt,
      createdAt: new Date().toISOString(),
      baseSnapshotId: base?.id,
      status: RoundStatus.Working,
      messages: [{ role: MessageRole.User, text: prompt, at: new Date().toISOString() }],
      questions: [],
      decisions: [],
      draft: draftFrom(base),
    };
    await this.store.update(worksheetId, (w) => {
      // A failed round that never made a snapshot is replaced by the new one.
      const last = w.rounds.at(-1);
      if (last && last.status === RoundStatus.Failed && !last.snapshotId) {
        w.rounds.pop();
        round.number = w.rounds.length + 1;
      }
      w.rounds.push(round);
    });
    const message = base
      ? `Round ${round.number}. The draft starts as a copy of snapshot ${base.number} (read_draft shows it). The user asks:\n\n${prompt}`
      : `Round 1 of the new feature "${ws.title}". The user's prompt:\n\n${prompt}`;
    this.step(worksheetId, round.id, message);
  }

  /** The user's answers to the open questions, and anything else they want to say. */
  async answer(worksheetId: string, answers: Record<string, string>, note: string): Promise<void> {
    this.assertIdle(worksheetId);
    const ws = await this.store.get(worksheetId);
    const round = ws.rounds.at(-1);
    if (!round || round.status !== RoundStatus.AwaitingAnswers) throw new Error("The agent isn't waiting for answers.");
    const lines: string[] = [];
    for (const q of round.questions.filter((q) => !q.answer)) {
      const a = answers[q.id]?.trim();
      lines.push(`- ${q.text} (question ${q.id})\n  → ${a || "(no answer: use your recommendation and record it as your own decision)"}`);
    }
    if (note.trim()) lines.push(`\nThe user adds: ${note.trim()}`);
    const message = lines.length ? `The user's answers:\n${lines.join("\n")}` : "The user has nothing to add. Go on.";
    await this.store.update(worksheetId, (w) => {
      const r = w.rounds.at(-1)!;
      for (const q of r.questions) if (!q.answer && answers[q.id]?.trim()) q.answer = answers[q.id]!.trim();
      const said = [
        ...r.questions.filter((q) => answers[q.id]?.trim()).map((q) => `${q.text} → ${answers[q.id]!.trim()}`),
        ...(note.trim() ? [note.trim()] : []),
      ];
      r.messages.push({ role: MessageRole.User, text: said.join("\n") || "Go on.", at: new Date().toISOString() });
      r.status = RoundStatus.Working;
    });
    this.step(worksheetId, round.id, message);
  }

  /** Runs the failed step of the current round again. */
  async retry(worksheetId: string): Promise<void> {
    this.assertIdle(worksheetId);
    const ws = await this.store.get(worksheetId);
    const round = ws.rounds.at(-1);
    if (!round || round.status !== RoundStatus.Failed || !round.lastInput) throw new Error("There is nothing to retry.");
    await this.store.update(worksheetId, (w) => {
      const r = w.rounds.at(-1)!;
      r.status = RoundStatus.Working;
      delete r.error;
    });
    this.step(worksheetId, round.id, `The previous attempt at this step stopped before it finished. Pick up where it left off; read_draft shows what is saved. The step was:\n\n${round.lastInput}`);
  }

  /** Marks steps a restarted server can't finish as failed, so they can be retried. */
  /**
   * Marks steps that no agent here is running as failed, so they can be
   * retried: a step cut off when the server restarted, or a worksheet saved
   * mid-step somewhere else. Call it with the worksheets of a newly opened folder.
   */
  async recover(ids: string[]): Promise<void> {
    for (const id of ids) {
      if (this.running.has(id)) continue;
      const ws = await this.store.get(id).catch(() => null);
      if (!ws || ws.rounds.at(-1)?.status !== RoundStatus.Working) continue;
      await this.store.update(ws.id, (w) => {
        const r = w.rounds.at(-1)!;
        r.status = RoundStatus.Failed;
        r.error = "This step was cut off before it finished.";
      });
    }
  }

  /** Why a document's links to other features can't be kept, or null when they can. */
  private async checkLinks(worksheetId: string, related: { feature: string; key: string }[] | undefined): Promise<string | null> {
    if (!related?.length) return null;
    const ws = await this.store.get(worksheetId);
    return checkRelated(related, await otherFeatures(this.store, ws), worksheetId);
  }

  private assertIdle(worksheetId: string): void {
    if (this.running.has(worksheetId)) throw new Error("The agent is already working on this worksheet.");
  }

  /** Runs one step of a round in the background. */
  private step(worksheetId: string, roundId: string, message: string): void {
    this.running.add(worksheetId);
    void this.runStep(worksheetId, roundId, message).finally(() => this.running.delete(worksheetId));
  }

  private async runStep(worksheetId: string, roundId: string, message: string): Promise<void> {
    const ws = await this.store.get(worksheetId);
    await this.store.update(worksheetId, (w) => {
      w.rounds.find((r) => r.id === roundId)!.lastInput = message;
    });
    const activity = (line: string) => this.store.activity(worksheetId, line);
    try {
      const isFolder = await stat(ws.folder).then((s) => s.isDirectory(), () => false);
      if (!isFolder) throw new Error(`The worksheet's folder ${ws.folder} is gone.`);
      const rules = await loadRules(ws.folder, this.builtInRules);
      const own = rules.filter((r) => r.source === "project").map((r) => r.name);
      if (own.length) activity(`Using the project's own ${own.join(", ")}`);
      const resume = ws.sessionId && ws.sessionHost === this.sessionHost ? ws.sessionId : undefined;
      const fresh = !resume && ws.rounds.some((r) => r.messages.some((m) => m.role === MessageRole.Agent));
      if (fresh) activity("The earlier conversation was on another machine: starting a new one from the worksheet");
      const features = await otherFeatures(this.store, ws);
      const result = await this.agent.run({
        label: `worksheet ${worksheetId} round ${roundId}`,
        systemPrompt: systemPrompt(ws.folder, rules, ws.title, features),
        prompt: fresh ? `${recap(ws, roundId)}\n\n${message}` : message,
        ownServer: this.roundTools(worksheetId, roundId, new FolderReader(ws.folder)),
        ownTools: ROUND_TOOLS,
        resume,
        onActivity: activity,
        onText: (t) => activity(t.length > 160 ? `${t.slice(0, 160)}…` : t),
      });
      await this.store.update(worksheetId, (w) => {
        w.sessionId = result.sessionId;
        w.sessionHost = this.sessionHost;
        const r = w.rounds.find((x) => x.id === roundId)!;
        r.costUsd = (r.costUsd ?? 0) + result.costUsd;
        if (result.result) r.messages.push({ role: MessageRole.Agent, text: result.result, at: new Date().toISOString() });
        // Without a snapshot the agent is waiting on the user: for its questions, or for a reply.
        if (r.status === RoundStatus.Working) r.status = r.snapshotId ? RoundStatus.Done : RoundStatus.AwaitingAnswers;
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      activity(`Stopped: ${reason}`);
      await this.store.update(worksheetId, (w) => {
        const r = w.rounds.find((x) => x.id === roundId)!;
        if (!r.snapshotId) {
          r.status = RoundStatus.Failed;
          r.error = reason;
        }
      });
    }
  }

  /** The agent's worksheet tools for one round. */
  private roundTools(worksheetId: string, roundId: string, folder: FolderReader) {
    const update = <T>(change: (r: Round, w: Worksheet) => T) =>
      this.store.update(worksheetId, (w) => {
        const r = w.rounds.find((x) => x.id === roundId);
        if (!r) throw new Error("The round is gone.");
        return change(r, w);
      });
    const closed = (r: Round) => (r.snapshotId ? "This round already ended in a snapshot. Reply to the user instead." : null);
    const reading = async (read: () => Promise<string>) => {
      try {
        return text(await read());
      } catch (err) {
        return problem(err instanceof Error ? err.message : String(err));
      }
    };

    return createSdkMcpServer({
      name: OWN,
      tools: [
        tool(
          "list_files",
          "List the files and folders in the project folder, or in a folder inside it, as a tree. Dependency and build folders are marked skipped and not listed.",
          {
            path: z.string().optional().describe('A folder, relative to the project folder. Default: the project folder itself (".").'),
            depth: z.number().int().min(1).max(6).optional().describe("How many levels deep to list. Default 2."),
          },
          ({ path, depth }) => reading(() => folder.list(path ?? ".", depth ?? 2)),
        ),
        tool(
          "read_file",
          "Read a text file in the project folder, with line numbers. Long files come in parts: use offset to read on.",
          {
            path: z.string().describe("The file, relative to the project folder."),
            offset: z.number().int().min(1).optional().describe("The first line to read. Default 1."),
            limit: z.number().int().min(1).max(2000).optional().describe("How many lines to read. Default 400."),
          },
          ({ path, offset, limit }) => reading(() => folder.read(path, offset, limit)),
        ),
        tool(
          "search_files",
          "Search the text files in the project folder for lines matching a regular expression. Returns file:line: text for each match.",
          {
            pattern: z.string().describe("A JavaScript regular expression, matched against each line."),
            path: z.string().optional().describe("A folder or file to search, relative to the project folder. Default: the whole folder."),
            files: z.string().optional().describe('Only files matching this glob, e.g. "*.md", or "src/**/*.ts" to match paths from the project folder.'),
            caseSensitive: z.boolean().optional().describe("Default false."),
          },
          ({ pattern, path, files, caseSensitive }) => reading(() => folder.search(pattern, path ?? ".", files, !caseSensitive)),
        ),
        tool(
          "read_feature",
          "Read another feature of this project: its latest snapshot's documents, as JSON (wireframes without their HTML).",
          { id: z.string().describe("The feature's id, as listed under Other features.") },
          async ({ id }) => {
            const ws = await this.store.get(worksheetId);
            if (id === worksheetId || this.store.folderOf(id) !== ws.folder) return problem(`There's no other feature with the id ${id}.`);
            const other = await this.store.get(id);
            const snap = latestSnapshot(other);
            if (!snap) return text(`"${other.title}" has no snapshot yet.`);
            const wireframes = snap.wireframes.map(({ html: _html, ...rest }) => rest);
            return text(JSON.stringify({ feature: other.title, snapshot: snap.number, summary: snap.summary, requirements: snap.requirements, architecture: snap.architecture, wireframes }, null, 1));
          },
        ),
        tool(
          "ask_questions",
          "Ask the user questions on the worksheet. After calling it, end your turn: the answers come as the next message.",
          {
            questions: z
              .array(
                z.object({
                  text: z.string(),
                  why: z.string().describe("What the answer settles: which requirement or architecture decision."),
                  options: z.array(z.object({ label: z.string(), description: z.string().optional() })).min(2).max(4).describe("The first option is your recommendation."),
                }),
              )
              .min(1)
              .max(6),
          },
          async ({ questions }) => {
            const ids = await update((r) => {
              const shut = closed(r);
              if (shut) throw new Error(shut);
              const added = questions.map((q, i) => ({ id: `q${r.questions.length + 1 + i}`, ...q }));
              r.questions.push(...added);
              r.status = RoundStatus.AwaitingAnswers;
              return added.map((q) => q.id);
            }).catch((e: Error) => e);
            if (ids instanceof Error) return problem(ids.message);
            return text(`Asked (${ids.join(", ")}). End your turn now with a one-line note to the user; their answers come as the next message.`);
          },
        ),
        tool(
          "record_decisions",
          "Record decisions made in this round: the user's answers (source user) and your own assumptions (source agent). They are drawn between the prompt and the snapshot.",
          {
            decisions: z.array(
              z.object({
                title: z.string().describe("The decision in a few words, e.g. \"Guests can check out\"."),
                detail: z.string().describe("One or two sentences: what was decided and why."),
                source: z.enum([DecisionSource.User, DecisionSource.Agent]),
                questionId: z.string().optional().describe("The question it answers, if any (q1, q2, ...)."),
              }),
            ),
          },
          async ({ decisions }) => {
            await update((r) => {
              r.decisions.push(...decisions.map((d) => ({ id: randomUUID(), ...d })));
            });
            return text(`Recorded ${decisions.length}.`);
          },
        ),
        tool("read_draft", "The documents and wireframes in this round's draft, as JSON. Wireframes are listed without their HTML; read_wireframe gives it.", {}, async () => {
          const ws = await this.store.get(worksheetId);
          const draft = ws.rounds.find((x) => x.id === roundId)?.draft ?? emptyDraft();
          const wireframes = draft.wireframes.map(({ html, ...rest }) => ({ ...rest, htmlChars: html.length }));
          return text(JSON.stringify({ ...draft, wireframes }, null, 1));
        }),
        tool("read_wireframe", "A wireframe's HTML from this round's draft.", { key: Key }, async ({ key }) => {
          const ws = await this.store.get(worksheetId);
          const wf = ws.rounds.find((x) => x.id === roundId)?.draft?.wireframes.find((w) => w.key === key);
          return wf ? text(wf.html) : problem(`No wireframe "${key}" in the draft.`);
        }),
        tool(
          "upsert_wireframe",
          "Add an interactive wireframe to the draft, or replace the one with the same key. Send the whole HTML document. Follow the Wireframes rules: self-contained, no network, no storage, sandbox-safe navigation.",
          { wireframe: WireframeInput },
          async ({ wireframe }) => {
            const bad = checkWireframeHtml(wireframe.html);
            if (bad) return problem(bad);
            const res = await update((r) => {
              const shut = closed(r);
              if (shut) return shut;
              const draft = (r.draft ??= emptyDraft());
              if ([...draft.requirements, ...draft.architecture].some((d) => d.key === wireframe.key)) return `The key "${wireframe.key}" belongs to a document.`;
              const doc = draft.requirements.find((d) => d.key === wireframe.requirementsKey);
              if (!doc) return `No requirements document "${wireframe.requirementsKey}" in the draft. Write the requirements first.`;
              const unknown = wireframe.covers.filter((id) => !doc.requirements.some((q) => q.id === id));
              if (unknown.length) return `"${doc.key}" has no ${unknown.join(", ")}.`;
              const i = draft.wireframes.findIndex((w) => w.key === wireframe.key);
              if (i >= 0) draft.wireframes[i] = wireframe;
              else draft.wireframes.push(wireframe);
              return null;
            });
            return res ? problem(res) : text(`Saved wireframe "${wireframe.title}" (${Math.round(wireframe.html.length / 1000)} KB).`);
          },
        ),
        tool(
          "upsert_requirements_doc",
          "Add a requirements document to the draft, or replace the one with the same key. Send the whole document.",
          { doc: RequirementsDocInput },
          async ({ doc }) => {
            const badLinks = await this.checkLinks(worksheetId, doc.related);
            if (badLinks) return problem(badLinks);
            const res = await update((r) => {
              const shut = closed(r);
              if (shut) return shut;
              const draft = (r.draft ??= emptyDraft());
              if ([...draft.architecture, ...draft.wireframes].some((d) => d.key === doc.key)) return `The key "${doc.key}" belongs to an architecture document or wireframe.`;
              const i = draft.requirements.findIndex((d) => d.key === doc.key);
              if (i >= 0) draft.requirements[i] = doc;
              else draft.requirements.push(doc);
              return null;
            });
            return res ? problem(res) : text(`Saved "${doc.title}" (${doc.requirements.length} requirements).`);
          },
        ),
        tool(
          "upsert_architecture_doc",
          "Add an architecture document to the draft, or replace the one with the same key. Send the whole document.",
          { doc: ArchitectureDocInput },
          async ({ doc }) => {
            const badLinks = await this.checkLinks(worksheetId, doc.related);
            if (badLinks) return problem(badLinks);
            const res = await update((r) => {
              const shut = closed(r);
              if (shut) return shut;
              const draft = (r.draft ??= emptyDraft());
              if ([...draft.requirements, ...draft.wireframes].some((d) => d.key === doc.key)) return `The key "${doc.key}" belongs to a requirements document or wireframe.`;
              const i = draft.architecture.findIndex((a) => a.key === doc.key);
              if (i >= 0) draft.architecture[i] = doc;
              else draft.architecture.push(doc);
              return null;
            });
            return res ? problem(res) : text(`Saved "${doc.title}" (${doc.adrs.length} ADRs).`);
          },
        ),
        tool(
          "remove_document",
          "Remove a requirements document, architecture document or wireframe from the draft. Also take its key out of architecture documents' supports and parent, and remove the wireframes of a removed requirements document.",
          { key: Key },
          async ({ key }) => {
            const res = await update((r) => {
              const draft = (r.draft ??= emptyDraft());
              const count = () => draft.requirements.length + draft.architecture.length + draft.wireframes.length;
              const before = count();
              draft.requirements = draft.requirements.filter((d) => d.key !== key);
              draft.architecture = draft.architecture.filter((a) => a.key !== key);
              draft.wireframes = draft.wireframes.filter((w) => w.key !== key);
              return before === count() ? `No document or wireframe "${key}" in the draft.` : null;
            });
            return res ? problem(res) : text(`Removed "${key}".`);
          },
        ),
        tool(
          "take_snapshot",
          "Turn the draft into the round's snapshot, which ends the round. Then reply to the user with a short note.",
          { summary: z.string().describe("One or two sentences: what this snapshot holds, or what changed since the last one.") },
          async ({ summary }) => {
            const res = await update((r, w) => {
              const shut = closed(r);
              if (shut) return shut;
              const draft = r.draft ?? emptyDraft();
              const bad = checkDraft(draft);
              if (bad) return `Fix the draft first:\n${bad}`;
              const base = w.snapshots.find((s) => s.id === r.baseSnapshotId);
              const snap = takeSnapshot(base, draft, r.id, w.snapshots.length + 1, summary);
              w.snapshots.push(snap);
              r.snapshotId = snap.id;
              r.status = RoundStatus.Done;
              delete r.draft;
              return null;
            });
            return res ? problem(res) : text("Snapshot taken. Reply to the user with a short note.");
          },
        ),
      ],
    });
  }
}

/**
 * What a new conversation needs to know to carry on a worksheet whose
 * earlier conversation isn't available: the rounds so far, and this round's
 * questions and decisions. The documents themselves are in the draft.
 */
export function recap(ws: Worksheet, roundId: string): string {
  const round = ws.rounds.find((r) => r.id === roundId);
  const earlier = ws.rounds.filter((r) => r.id !== roundId && r.snapshotId);
  const lines = [
    "This worksheet was started in an earlier conversation that isn't available here. What it holds so far:",
    ...earlier.map((r) => {
      const snap = ws.snapshots.find((s) => s.id === r.snapshotId);
      return `- Round ${r.number}: "${r.prompt}" → snapshot ${snap?.number}: ${snap?.summary ?? ""}`;
    }),
  ];
  if (round) {
    lines.push(`- This round (${round.number}): "${round.prompt}"`);
    for (const q of round.questions) lines.push(`  - Asked (${q.id}): ${q.text}${q.answer ? ` → ${q.answer}` : ""}`);
    for (const d of round.decisions) lines.push(`  - Decided (${d.source}): ${d.title}. ${d.detail}`);
  }
  lines.push("read_draft shows this round's documents. Carry on from there.");
  return lines.join("\n");
}
