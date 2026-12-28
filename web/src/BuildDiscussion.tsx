import { useState } from "react";
import type { BuildSource, Discussion } from "../../shared/build.ts";
import type { Worksheet } from "../../shared/model.ts";
import { api, type BuildRef } from "./api.ts";

export function BuildDiscussion({ ws, build, openBranch }: {
  ws: Worksheet; build: BuildRef; openBranch: (id: string) => void;
}) {
  const [discussion, setDiscussion] = useState<Discussion>();
  const [source, setSource] = useState<BuildSource>();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(30);
  const base = ws.snapshots.find((s) => s.id === discussion?.snapshotId);
  const branch = ws.branches.find((b) => b.id === base?.branchId);
  const existing = (id: number) => ws.rounds.find((r) => r.buildSource?.buildId === build.buildId && r.buildSource.messageId === id);

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    try { await action(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(""); }
  }

  function load(count: number) {
    void run("Reading build messages…", async () => {
      setDiscussion(await api.discussion(ws, build, count));
      setLimit(count);
    });
  }

  function preview(id: number) {
    void run("Loading the decision…", async () => {
      const draft = await api.decision(ws, build, id);
      setSource(draft.source);
      setPrompt(draft.prompt);
    });
  }

  function start(selected: BuildSource) {
    void run("Starting a proposal branch…", async () => {
      const result = await api.propose(ws, build, selected, prompt);
      openBranch(result.branchId);
    });
  }

  return <details className="build-discussion" onToggle={(e) => {
    if (e.currentTarget.open && !discussion && !busy) load(limit);
  }}>
    <summary>Build discussion</summary>
    {discussion && !source && <>
      <div className="row">
        <span className="muted small-text grow">#{discussion.channel} · Newest first</span>
        <button className="small secondary" disabled={!!busy} onClick={() => load(limit)}>Refresh messages</button>
      </div>
      {!discussion.messages.length && <p>No messages in this build yet.</p>}
      <div className="discussion-feed">
        {discussion.messages.map((m) => {
          const imported = existing(m.id);
          return <article key={m.id}>
            <div className="small-text"><b>{m.author}</b> · #{m.id} · {new Date(m.created_at).toLocaleString()}
              {m.thread_id && m.thread_id !== m.id ? ` · Reply to #${m.thread_id}` : ""}
            </div>
            <p>{m.body}</p>
            {imported
              ? <button className="small secondary" onClick={() => openBranch(imported.branchId)}>Open proposal · Round {imported.number}</button>
              : <button className="small secondary" disabled={!!busy || !m.body.trim()} onClick={() => preview(m.id)}>Propose spec update</button>}
          </article>;
        })}
        {discussion.more && limit < 10000 &&
          <button className="small secondary" disabled={!!busy} onClick={() => load(Math.min(10000, limit * 2))}>Load older messages</button>}
      </div>
    </>}
    {source && discussion && <div className="decision-draft">
      <h3>Propose spec update</h3>
      <div className="muted small-text">{source.ticketId} · {source.slug} · Message #{source.messageId} · {source.author}</div>
      <label>Decision and rationale
        <textarea value={prompt} disabled={!!busy} onChange={(e) => setPrompt(e.target.value)} rows={7} />
      </label>
      <p className="small-text">Keep the intended behavior and why it changed. Remove secrets and operational instructions. This text goes to the selected model and is saved in the worksheet.</p>
      {branch && branch.headSnapshotId !== base?.id && <p className="build-warning">{branch.name} has moved on since snapshot {discussion.snapshot}. Review both versions when merging.</p>}
      <p className="small-text">Start a new design branch from snapshot {discussion.snapshot}. Review the diff before merging into {branch?.name ?? "your design"}. Tickets, Git and the published spec stay unchanged.</p>
      {prompt.length > 20000 && <p className="error">Shorten the decision to 20,000 characters.</p>}
      <div className="row">
        <button className="small" disabled={!!busy || !prompt.trim() || prompt.length > 20000} onClick={() => start(source)}>Start proposal round</button>
        <button className="small secondary" disabled={!!busy} onClick={() => { setSource(undefined); setError(""); }}>Back to messages</button>
      </div>
    </div>}
    {busy && <p role="status">{busy}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </details>;
}
