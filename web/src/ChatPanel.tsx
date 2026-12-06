import { useEffect, useRef, useState, type FormEvent } from "react";
import { MessageRole, RoundStatus, type ActivityEvent, type Question, type Round, type Worksheet } from "../../shared/model.ts";
import { api } from "./api.ts";

/**
 * The conversation with the agent, round by round. When the agent waits on
 * the user, its open questions show as a form; otherwise the box at the
 * bottom starts a new round from the latest snapshot.
 */
export function ChatPanel({ worksheet, running, activity }: { worksheet: Worksheet; running: boolean; activity: ActivityEvent[] }) {
  const current = worksheet.rounds.at(-1);
  const awaiting = !running && current?.status === RoundStatus.AwaitingAnswers;
  const failed = !running && current?.status === RoundStatus.Failed;
  const scroller = useRef<HTMLDivElement>(null);
  const lastActivity = activity.at(-1)?.at;

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [worksheet.updatedAt, lastActivity, running]);

  return (
    <aside className="chat">
      <div className="chat-scroll" ref={scroller}>
        {worksheet.rounds.map((round) => (
          <RoundTranscript key={round.id} round={round} />
        ))}
        {running && <Activity activity={activity} />}
        {failed && current && (
          <div className="chat-failed">
            <p>The agent stopped: {current.error}</p>
            <button className="small" onClick={() => void api.retry(worksheet.id)}>
              Retry
            </button>
          </div>
        )}
      </div>
      {awaiting && current ? <AnswerForm key={current.questions.length} worksheetId={worksheet.id} round={current} /> : <PromptForm worksheet={worksheet} disabled={running} />}
    </aside>
  );
}

function RoundTranscript({ round }: { round: Round }) {
  return (
    <section className="round">
      <div className="round-label">Round {round.number}</div>
      {round.messages.map((m, i) => (
        <div key={i} className={`msg ${m.role === MessageRole.User ? "msg-user" : "msg-agent"}`}>
          {m.text}
        </div>
      ))}
      {round.costUsd !== undefined && <div className="round-cost muted">Agent cost so far ${round.costUsd.toFixed(2)}</div>}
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

function AnswerForm({ worksheetId, round }: { worksheetId: string; round: Round }) {
  const open = round.questions.filter((q) => !q.answer);
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries(open.map((q) => [q.id, ""])));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.answer(worksheetId, answers, note);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const unanswered = open.filter((q) => !answers[q.id]?.trim()).length;
  return (
    <form className="chat-form answers" onSubmit={submit}>
      {open.length > 0 && <div className="form-head">The agent needs a few answers</div>}
      <div className="questions">
        {open.map((q) => (
          <QuestionField key={q.id} question={q} value={answers[q.id] ?? ""} onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />
        ))}
      </div>
      <textarea rows={2} placeholder={open.length ? "Anything else to add? (optional)" : "Reply to the agent"} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="row">
        {unanswered > 0 && <span className="muted small-text">{unanswered} left blank: the agent will use its recommendation.</span>}
        <span className="grow" />
        <button type="submit" disabled={busy || (open.length === 0 && !note.trim())}>
          {busy ? "Sending…" : "Send answers"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function QuestionField({ question, value, onChange }: { question: Question; value: string; onChange: (v: string) => void }) {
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
            {o.description && <span className="option-desc">{o.description}</span>}
          </button>
        ))}
      </div>
      <input placeholder="Or answer in your own words" value={isOption ? "" : value} onChange={(e) => onChange(e.target.value)} />
    </fieldset>
  );
}

function PromptForm({ worksheet, disabled }: { worksheet: Worksheet; disabled: boolean }) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasSnapshot = worksheet.snapshots.length > 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.prompt(worksheet.id, prompt);
      setPrompt("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="chat-form" onSubmit={submit}>
      <textarea
        rows={3}
        value={prompt}
        disabled={disabled}
        placeholder={
          disabled
            ? "The agent is working…"
            : hasSnapshot
              ? `Change or add to snapshot ${worksheet.snapshots.length}: a new feature, a different decision…`
              : "Describe what you want to build"
        }
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && prompt.trim() && !disabled) void submit(e);
        }}
      />
      <div className="row">
        <span className="muted small-text">⌘↵ to send</span>
        <span className="grow" />
        <button type="submit" disabled={disabled || busy || !prompt.trim()}>
          {hasSnapshot ? "Start next round" : "Send"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
