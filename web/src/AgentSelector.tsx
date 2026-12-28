import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AgentChoice, AgentConfig, Effort } from "../../shared/agent.ts";
// Provider marks from Simple Icons 14.15 (CC0).
import claude from "./claude.svg";
import openai from "./openai.svg";

const icons = { claude, openai };
const names = { claude: "Claude", openai: "OpenAI" };
const efforts: Record<Effort, string> = {
  low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max",
};

function Mark({ provider }: Pick<AgentChoice, "provider">) {
  return <img className={`agent-mark ${provider}`} src={icons[provider]} alt="" width="19" height="19" />;
}

export function AgentSelector({ config, value, disabled, save }: {
  config: AgentConfig;
  value: AgentChoice;
  disabled: boolean;
  save: (choice: AgentChoice) => void | Promise<unknown>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = config.models.find(m => m.model === value.model);
  const unavailable = !current || (value.provider === "openai" && config.codexError);
  const title = `${names[value.provider]} · ${current?.label ?? value.model} · ${efforts[value.effort]}`;
  const models = config.models.filter(m => m.provider === draft.provider);
  const selected = models.find(m => m.model === draft.model);
  const codexError = draft.provider === "openai" && config.codexError;

  function choose(provider: AgentChoice["provider"], model?: string) {
    const options = config.models.filter(m => m.provider === provider);
    const option = options.find(m => m.model === (model ?? value.model)) ?? options[0];
    const effort = !option || option.efforts.includes(draft.effort) ? draft.effort
      : option.efforts.includes("medium") ? "medium" : option.efforts[0]!;
    setDraft({ provider, model: option?.model ?? "", effort });
    setError("");
  }

  async function apply() {
    setBusy(true);
    setError("");
    try {
      await save(draft);
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="secondary agent-trigger" disabled={disabled || busy}
      title={title} aria-label={`Choose model and reasoning. ${title}${unavailable ? " (unavailable)" : ""}`}
      aria-haspopup="dialog" onClick={() => {
        setDraft(value);
        setError("");
        dialog.current?.showModal();
      }}>
      <Mark provider={value.provider} />
      {unavailable ? <b className="error">!</b> :
        <svg width="10" height="6" viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" stroke="currentColor" fill="none" strokeWidth="1.5" /></svg>}
    </button>
    {createPortal(
      <dialog ref={dialog} className="agent-dialog" aria-label="Model and reasoning"
        onCancel={e => { if (busy) e.preventDefault(); }}
        onClick={e => { if (!busy && e.target === e.currentTarget) dialog.current?.close(); }}>
        <div className="agent-options">
          <h2>Model and reasoning</h2>
          <div className="agent-segments" role="group" aria-label="Provider">
            {(["claude", "openai"] as const).map(provider =>
              <button key={provider} type="button" disabled={busy} aria-pressed={draft.provider === provider}
                onClick={() => { if (draft.provider !== provider) choose(provider); }}>
                <Mark provider={provider} />{names[provider]}
              </button>)}
          </div>
          {codexError ? <span className="error" role="alert">{codexError}</span> : <>
            <label>{draft.provider === "openai" ? "Codex CLI model" : "Claude model"}
              <select disabled={busy} value={draft.model} onChange={e => choose(draft.provider, e.target.value)}>
                {!selected && <option disabled value={draft.model}>{draft.model} (unavailable)</option>}
                {models.map(m => <option key={m.model} value={m.model}>{m.label}</option>)}
              </select>
            </label>
            {selected && <div>
              Reasoning
              <div className="agent-segments agent-efforts" role="group" aria-label="Reasoning">
                {selected.efforts.map(e =>
                  <button key={e} type="button" disabled={busy} aria-pressed={e === draft.effort}
                    onClick={() => setDraft({ ...draft, effort: e })}>{efforts[e]}</button>)}
              </div>
            </div>}
          </>}
          {error && <span className="error" role="alert">{error}</span>}
          <div className="row">
            <button className="secondary" type="button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="button" disabled={disabled || busy || !selected || !!codexError} onClick={apply}>{busy ? "Saving…" : "Apply"}</button>
          </div>
        </div>
      </dialog>, document.body)}
  </>;
}
