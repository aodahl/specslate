import type { AgentChoice, AgentConfig } from "../../shared/agent.ts";
import { agentUnavailable } from "../../shared/agent.ts";
import { AgentSelector } from "./AgentSelector.tsx";
import { Connections } from "./Connections.tsx";
import type { ClaudeMcp } from "../../shared/mcp.ts";
import { ThemeSelector } from "./ThemeSelector.tsx";
import { useEffect, useState, type FormEvent } from "react";
import type { WorksheetSummary } from "../../shared/model.ts";
import { api } from "./api.ts";
import { navigate } from "./App.tsx";
import { slug } from "../../shared/slug.ts";

const EXAMPLE =
  "A web app where a small team plans weekly meals together: anyone can suggest recipes, the team votes, and the app builds one shared shopping list from the winning recipes.";

export function Home() {
  const [agents, setAgents] = useState<AgentConfig>();
  const [choice, setChoice] = useState<AgentChoice>();
  const unavailable = !choice || !agents || agentUnavailable(agents, choice);
  const [codexMcp, setCodexMcp] = useState(false);
  const [mcp, setMcp] = useState<ClaudeMcp>(null);
  const [folder, setFolder] = useState("");
  const [sheets, setSheets] = useState<WorksheetSummary[] | null>(null);
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api.config().then(({ folder, claudeMcp, agents }) => {
      if (!current) return;
      setAgents(agents);
      setChoice(agents.defaultAgent);
      setMcp(claudeMcp);
      setFolder(folder);
      return api.list();
    }).then(
      (list) => current && list && setSheets(list),
      (e: Error) => current && setListError(e.message),
    );
    return () => void (current = false);
  }, []);

  function askDelete(id: string | null) {
    setConfirming(id);
    setDeleteError(null);
  }

  async function remove(s: WorksheetSummary) {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.remove(s);
      setSheets((list) => list && list.filter((x) => x.id !== s.id));
      setConfirming(null);
    } catch (err) {
      setDeleteError((err as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  async function start(e: FormEvent) {
    e.preventDefault();
    if (busy || unavailable) return;
    setBusy(true);
    setError(null);
    try {
      const { worksheet } = await api.create(prompt, name, mcp, choice, choice.provider === "openai" && codexMcp);
      navigate(worksheet);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="home">
      <header className="home-header">
        <div className="row"><h1 className="grow">Specslate</h1><ThemeSelector /></div>
      </header>

      <section>
        <div className="row feature-heading">
          <h2 className="grow">
            Features in <span title={folder}>{baseName(folder)}</span>
          </h2>
          {sheets && !creating && (
            <button type="button" onClick={() => setCreating(true)}>New feature</button>
          )}
        </div>
        {creating && (
          <form id="new-feature" className="card new-sheet" onSubmit={start}>
            <div className="row">
              <label htmlFor="feature-name" className="inline">
                Feature name
              </label>
              <input
                autoFocus
                id="feature-name"
                className="feature-name"
                value={name}
                maxLength={120}
                placeholder="e.g. Shared shopping list"
                onChange={(e) => setName(e.target.value)}
              />
              {name.trim() && <span className="muted small-text">Publishes to specs/{slug(name)}</span>}
            </div>
            <label htmlFor="prompt">What should it do?</label>
            <textarea
              id="prompt"
              rows={6}
              value={prompt}
              placeholder={EXAMPLE}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && prompt.trim() && name.trim()) void start(e);
              }}
            />
            <div className="row agent-actions">
              {agents && choice && <AgentSelector config={agents} value={choice} disabled={busy} save={setChoice} />}
              {choice && (choice.provider === "openai"
                ? <Connections provider="openai" value={codexMcp} disabled={busy} save={setCodexMcp} />
                : choice.provider === "claude" && <Connections provider="claude" value={mcp} disabled={busy} save={setMcp} />)}
              <span className="grow" />
              <button type="button" className="secondary" disabled={busy} onClick={() => {
                setCreating(false);
                setError(null);
              }}>Cancel</button>
              {!prompt && (
                <button type="button" className="secondary" onClick={() => setPrompt(EXAMPLE)}>
                  Use the example
                </button>
              )}
              <button type="submit" disabled={busy || unavailable || !prompt.trim() || !name.trim()}>
                {busy ? "Starting…" : "Start feature"}
              </button>
            </div>
            {error && <p className="error">{error}</p>}
          </form>
        )}
        {listError ? (
          <p className="error">{listError}</p>
        ) : sheets === null ? (
          <p className="muted">Loading…</p>
        ) : sheets.length === 0 ? creating ? null : (
          <p className="muted">No features yet. Choose New feature to start a worksheet.</p>
        ) : (
          <ul className="sheet-list">
            {sheets.map((s) => (
              <li key={s.id} className={confirming === s.id ? "confirming" : undefined}>
                {confirming === s.id ? (
                  <div className="confirm-delete" role="alertdialog" aria-label={`Delete ${s.title}?`}>
                    <p>
                      Delete <b>{s.title}</b>? Its {s.rounds} round{s.rounds === 1 ? "" : "s"} and {s.snapshots} snapshot{s.snapshots === 1 ? "" : "s"} will be gone for good. Files you published or exported stay where they are.
                    </p>
                    {deleteError && <p className="error">{deleteError}</p>}
                    <div className="row">
                      <button className="danger small" disabled={deleting} onClick={() => remove(s)} autoFocus>
                        {deleting ? "Deleting…" : "Delete feature"}
                      </button>
                      <button className="secondary small" disabled={deleting} onClick={() => askDelete(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <a href={`#/w/${s.id}`}>{s.title}</a>
                    <span className="sheet-meta">
                      <span className="muted">
                        {s.snapshots} snapshot{s.snapshots === 1 ? "" : "s"} · updated {new Date(s.updatedAt).toLocaleString()}
                      </span>
                      <button className="secondary small" onClick={() => askDelete(s.id)} aria-label={`Delete ${s.title}`} title="Delete this feature">
                        Delete
                      </button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function baseName(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path;
}
