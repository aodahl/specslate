import { AgentSelector } from "./AgentSelector.tsx";
import type { AgentChoice, AgentConfig } from "../../shared/agent.ts";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  MAIN_BRANCH,
  MessageRole,
  RoundStatus,
  branchOf,
  branchRound,
  headSnapshot,
  isOpen,
  type ActivityEvent,
  type Question,
  type Round,
  type Worksheet,
} from "../../shared/model.ts";
import { Connections } from "./Connections.tsx";
import type { ClaudeMcp } from "../../shared/mcp.ts";
import { api } from "./api.ts";

/**
 * The conversation with the agent on one branch, round by round. When the
 * agent waits on the user, its open questions show as a form; otherwise the
 * box at the bottom starts a new round from the branch's head. The top
 * switches branch, starts one, or merges another branch into this one.
 */
export function ChatPanel({
  inert,
  agents, choice,
  claudeMcp,
  codexMcp,
  worksheet,
  branchId,
  onBranch,
  running,
  activity,
}: {
  inert?: boolean;
  worksheet: Worksheet;
  branchId: string;
  onBranch: (branchId: string) => void;
  running: boolean;
  activity: ActivityEvent[];
  agents: AgentConfig;
  choice: AgentChoice;
  claudeMcp: ClaudeMcp;
  codexMcp: boolean;
}) {
  const unavailable = choice.provider === "openai" && (!!agents.codexError || !agents.models.some(m => m.model === choice.model));
  const rounds = worksheet.rounds.filter((r) => r.branchId === branchId);
  const current = branchRound(worksheet, branchId);
  const awaiting = !running && current?.status === RoundStatus.AwaitingAnswers;
  const failed = !running && current?.status === RoundStatus.Failed;
  const working = running && current?.status === RoundStatus.Working;
  const branch = branchOf(worksheet, branchId);
  const forkedFrom = worksheet.snapshots.find(
    (s) => s.id === branch?.forkedFrom,
  );
  const scroller = useRef<HTMLDivElement>(null);
  const lastActivity = activity.at(-1)?.at;

  useEffect(() => {
    scroller.current?.scrollTo({
      top: scroller.current.scrollHeight,
      behavior: "smooth",
    });
  }, [worksheet.updatedAt, lastActivity, running]);

  const agentControls = <>
      <AgentSelector config={agents} value={choice} disabled={running} save={value => api.agent(worksheet, value)} />
      {choice.provider === "openai"
        ? <Connections provider="openai" value={codexMcp} disabled={running} save={value => api.connections(worksheet, { codexMcp: value })} />
        : <Connections provider="claude" value={claudeMcp} disabled={running} save={value => api.connections(worksheet, { claudeMcp: value })} />}
  </>;

  return (
    <aside inert={inert} id="worksheet-chat" className="chat">
      <BranchBar
        worksheet={worksheet}
        branchId={branchId}
        onBranch={onBranch}
        running={running}
      />
      <div className="chat-scroll" ref={scroller}>
        {forkedFrom && (
          <div className="branch-note muted">
            ⑂ Branched from snapshot {forkedFrom.number}
            {branchOf(worksheet, forkedFrom.branchId)
              ? ` of ${branchOf(worksheet, forkedFrom.branchId)!.name}`
              : ""}
            : {forkedFrom.summary}
          </div>
        )}
        {rounds.map((round) => (
          <RoundTranscript key={round.id} round={round} mergedInto={branch?.mergedInto && branchOf(worksheet, branch.mergedInto)?.name} />
        ))}
        {running &&
          (working ? (
            <Activity activity={activity} />
          ) : (
            <div className="activity muted">
              The agent is working on another branch.
            </div>
          ))}
        {failed && current && (
          <div className="chat-failed">
            <p>The agent stopped: {current.error}</p>
            <button
              className="small"
              disabled={unavailable || !!branch?.workingDraft}
              title={branch?.workingDraft ? "Resolve the draft before retrying" : undefined}
              onClick={() => void api.retry(worksheet, branchId)}
            >
              Retry
            </button>
          </div>
        )}
      </div>
      {awaiting && current ? (
        <AnswerForm
          agentControls={agentControls}
          disabled={unavailable}
          key={`${current.id}:${current.questions.length}`}
          worksheet={worksheet}
          branchId={branchId}
          round={current}
        />
      ) : (
        <PromptForm
          agentControls={agentControls}
          key={branchId}
          worksheet={worksheet}
          branchId={branchId}
          disabled={unavailable || running || isOpen(current)}
        />
      )}
    </aside>
  );
}

/** Which branch the chat is on, and what can be done with branches from here. */
function BranchBar({
  worksheet,
  branchId,
  onBranch,
  running,
}: {
  worksheet: Worksheet;
  branchId: string;
  onBranch: (id: string) => void;
  running: boolean;
}) {
  const [merging, setMerging] = useState(false);
  const others = worksheet.branches.filter(
    (b) => b.id !== branchId && b.headSnapshotId,
  );
  const [source, setSource] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const head = headSnapshot(worksheet, branchId);
  const from = others.find((b) => b.id === source) ?? others[0];
  const into = branchOf(worksheet, branchId);

  async function newBranch() {
    if (!head) return;
    const name = window.prompt(
      `New branch from snapshot ${head.number}, the head of ${into?.name}.\n\nName it after what it will try, e.g. "guest checkout".`,
    );
    if (!name?.trim()) return;
    setError(null);
    try {
      const r = await api.createBranch(worksheet, name.trim(), head.id);
      onBranch(r.branchId);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function merge(e: FormEvent) {
    e.preventDefault();
    if (!from) return;
    setBusy(true);
    setError(null);
    try {
      await api.merge(worksheet, branchId, from.id, note);
      setMerging(false);
      setNote("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const waiting = (id: string) =>
    branchRound(worksheet, id)?.status === RoundStatus.AwaitingAnswers;
  return (
    <div className="branch-bar">
      <div className="row">
        <label className="sr-only" htmlFor="chat-branch">
          Branch
        </label>
        <select
          id="chat-branch"
          className="grow"
          value={branchId}
          onChange={(e) => onBranch(e.target.value)}
          title="The branch the chat is on"
        >
          {worksheet.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.id === MAIN_BRANCH ? "● " : "⑂ "}
              {b.name}
              {b.workingDraft ? " · draft" : b.mergedInto ? " (merged)" : ""}
              {waiting(b.id) ? " · needs your answers" : ""}
            </option>
          ))}
        </select>
        <button
          className="secondary small"
          disabled={!head}
          onClick={() => void newBranch()}
          title="Start a new branch from this branch's head"
        >
          ⑂ Branch
        </button>
        {worksheet.branches.length > 1 && (
          <button
            className={`small ${merging ? "" : "secondary"}`}
            disabled={!head || others.length === 0}
            onClick={() => setMerging((m) => !m)}
            aria-expanded={merging}
          >
            Merge…
          </button>
        )}
      </div>
      {merging && from && (
        <form className="merge-form" onSubmit={merge}>
          <div className="row">
            <span>Merge</span>
            <select
              value={from.id}
              onChange={(e) => setSource(e.target.value)}
              aria-label="Branch to merge"
            >
              {others.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <span>
              into <b>{into?.name}</b>
            </span>
          </div>
          <input
            placeholder="Anything the agent should know (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="row">
            <span className="muted small-text grow">
              The agent combines both branches and asks about any conflicts.
            </span>
            <button type="submit" className="small" disabled={busy || running}>
              {busy ? "Merging…" : "Merge"}
            </button>
          </div>
        </form>
      )}
      {error && <p className="error small-text">{error}</p>}
    </div>
  );
}

function RoundTranscript({ round, mergedInto }: { round: Round; mergedInto?: string }) {
  return (
    <section className="round">
      <div className="round-label">Round {round.number}{round.manual && " · Manual edits"}</div>
      {round.buildSource && <div className="build-intro small-text">
        <b>Autobuild proposal · {round.buildSource.ticketId}</b>
        <div>{round.buildSource.slug} · #{round.buildSource.messageId} · {round.buildSource.author}</div>
        {round.buildSource.specCommit && <div>Spec on {round.buildSource.target} · <code title={round.buildSource.specCommit}>{round.buildSource.specCommit.slice(0, 10)}</code></div>}
        {mergedInto ? <p>Merged into {mergedInto}.</p> :
          <p>Review the changes here, then switch to the destination branch and choose Merge to accept them.</p>}
      </div>}
      {round.messages.map((m, i) => (
        <div
          key={i}
          className={`msg ${m.role === MessageRole.User ? "msg-user" : "msg-agent"}`}
        >
          {m.text}
        </div>
      ))}
      {round.costUsd !== undefined && (
        <div className="round-cost muted">
          Claude cost so far ${round.costUsd.toFixed(2)}
        </div>
      )}
    </section>
  );
}

function Activity({ activity }: { activity: ActivityEvent[] }) {
  const recent = activity.slice(-6);
  return (
    <div className="activity">
      <div className="activity-head">
        <span className="spinner" /> Agent working
      </div>
      {recent.map((a, i) => (
        <div key={a.at + i} className="activity-line">
          {a.text}
        </div>
      ))}
    </div>
  );
}

function AnswerForm({
  agentControls,
  disabled,
  worksheet,
  branchId,
  round,
}: {
  agentControls: ReactNode;
  disabled: boolean;
  worksheet: Worksheet;
  branchId: string;
  round: Round;
}) {
  const open = round.questions.filter((q) => !q.answer);
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries(open.map((q) => [q.id, ""])),
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.answer(worksheet, branchId, answers, note);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const unanswered = open.filter((q) => !answers[q.id]?.trim()).length;
  return (
    <form className="chat-form answers" onSubmit={submit}>
      {open.length > 0 && (
        <div className="form-head">The agent needs a few answers</div>
      )}
      {/* Only the questions scroll, so Send stays in view however many there are. */}
      <div className="answers-scroll">
        <div className="questions">
          {open.map((q) => (
            <QuestionField
              key={q.id}
              question={q}
              value={answers[q.id] ?? ""}
              onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))}
            />
          ))}
        </div>
        <textarea
          rows={2}
          placeholder={
            open.length
              ? "Anything else to add? (optional)"
              : "Reply to the agent"
          }
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {unanswered > 0 && (
        <span className="muted small-text">
          {unanswered} left blank: the agent will use its recommendation.
        </span>
      )}
      <div className="row agent-actions answers-actions">
        {agentControls}
        <span className="grow" />
        <button
          type="submit"
          disabled={disabled || busy || (open.length === 0 && !note.trim())}
        >
          {busy ? "Sending…" : "Send answers"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function QuestionField({
  question,
  value,
  onChange,
}: {
  question: Question;
  value: string;
  onChange: (v: string) => void;
}) {
  const isOption = question.options.some((o) => o.label === value);
  return (
    <fieldset className="question">
      <legend>{question.text}</legend>
      {question.why && <p className="why muted">{question.why}</p>}
      <div className="options">
        {question.options.map((o, i) => (
          <button
            type="button"
            key={o.label}
            className={`option${value === o.label ? " chosen" : ""}`}
            onClick={() => onChange(value === o.label ? "" : o.label)}
            title={o.description}
          >
            <span className="option-label">
              {o.label}
              {i === 0 && <span className="recommended">Recommended</span>}
            </span>
            {o.description && (
              <span className="option-desc">{o.description}</span>
            )}
          </button>
        ))}
      </div>
      <input
        placeholder="Or answer in your own words"
        value={isOption ? "" : value}
        onChange={(e) => onChange(e.target.value)}
      />
    </fieldset>
  );
}

function PromptForm({
  agentControls,
  worksheet,
  branchId,
  disabled,
}: {
  agentControls: ReactNode;
  worksheet: Worksheet;
  branchId: string;
  disabled: boolean;
}) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const head = headSnapshot(worksheet, branchId);
  const hasSnapshot = !!head;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.prompt(worksheet, branchId, prompt);
      setPrompt("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="chat-form" onSubmit={submit}>
      {branchOf(worksheet, branchId)?.workingDraft && <span className="small-text muted">Sending creates a snapshot of your draft first.</span>}
      <textarea
        rows={3}
        value={prompt}
        disabled={disabled}
        placeholder={
          disabled
            ? "The agent is working…"
            : hasSnapshot
              ? `Change or add to snapshot ${head.number}: a new feature, a different decision…`
              : "Describe what you want to build"
        }
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key === "Enter" &&
            (e.metaKey || e.ctrlKey) &&
            prompt.trim() &&
            !disabled
          )
            void submit(e);
        }}
      />
      <div className="row agent-actions">
        {agentControls}
        <span className="grow" />
        <button type="submit" title="⌘/Ctrl + Enter to send" disabled={disabled || busy || !prompt.trim()}>
          {hasSnapshot ? "Start next round" : "Send"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
