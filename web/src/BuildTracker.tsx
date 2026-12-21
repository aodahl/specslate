import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import type { BuildProgress, EvidenceState, TrackedBuild } from "../../shared/build.ts";
import { headSnapshot, type Worksheet } from "../../shared/model.ts";
import { BuildDiscussion } from "./BuildDiscussion.tsx";
import { api } from "./api.ts";

const labels = { unknown: "No evidence", planned: "Planned", active: "In progress", landed: "Landed", recheck: "Recheck" };
const states = Object.keys(labels) as EvidenceState[];

function Revision({ sha }: { sha: string }) {
  return <code title={sha}>{sha.slice(0, 10)}</code>;
}

function Attempt({ build: b }: { build: TrackedBuild }) {
  const r = b.receipt;
  return <div className="attempt">
    <b>{b.slug}</b> · {b.status} · {b.stage} {b.pr_url && /^https?:\/\//.test(b.pr_url) &&
      <a href={b.pr_url} target="_blank" rel="noreferrer">Pull request ↗</a>}
    {b.summary && <div>{b.summary}</div>}
    {b.blocked_reason && <div className="error">{b.blocked_reason}</div>}
    <div className="muted small-text">
      {b.head_sha && <>Head <Revision sha={b.head_sha} /> · </>}
      {b.merge_approved_sha && <>Merge approved <Revision sha={b.merge_approved_sha} /> · </>}
      {b.landed && <>On target <Revision sha={b.landed} /> · </>}
      Build checks · {b.verify_status} {b.verify_sha && <Revision sha={b.verify_sha} />}
    </div>
    {b.warning && <div className="build-warning">{b.warning}</div>}
    {r && <details>
      <summary>Verification receipt · {r.passed ? "Passed" : "Failed"} · {r.clean ? "Clean tree" : "Dirty tree"}</summary>
      <div className="muted small-text">{r.id} · {new Date(r.created_at).toLocaleString()}</div>
      <code>{r.commit_sha}</code>
      {r.commands.map((c, i) => <div className="check-command" key={i}>
        <code>{c.cmd}</code><span>Exit {c.exit_code ?? "unknown"} · {c.duration_ms} ms</span>
      </div>)}
    </details>}
  </div>;
}

function Evidence({ data, ws, snapshotId, openBranch }: {
  data: BuildProgress; ws: Worksheet; snapshotId: string; openBranch: (id: string) => void;
}) {
  const [filter, setFilter] = useState<EvidenceState | "all">("all");
  const criteria = data.criteria.filter((c) => c.kind === "criterion");
  const decisions = data.criteria.filter((c) => c.kind === "decision");
  const landed = (rows: typeof criteria) => rows.filter((c) => c.state === "landed").length;
  return <>
    <section className="build-intro">
      <h3>Snapshot {data.snapshot} on {data.target} · <Revision sha={data.commit} /></h3>
      <div className="landing-summary">
        <b>{landed(criteria)} of {criteria.length} criteria landed</b>
        <span>{landed(decisions)} of {decisions.length} architecture decisions landed</span>
      </div>
      <progress aria-label="Criteria landed" max={criteria.length || 1} value={landed(criteria)} />
      <div className="small-text muted">Landed means the merge is on this branch with passing build checks. Acceptance remains unverified.</div>
    </section>
    <h3>Tickets · {data.tickets.length}</h3>
    {!data.tickets.length && <p>No local filings for this snapshot or its ancestors on {data.target}. Use Prepare build to review the work.</p>}
    {data.tickets.map((t) => (
      <section className="build-ticket" key={t.snapshot + "/" + t.id}>
        <div className="row"><b className="grow">{t.id} · {t.title}</b><span className="build-action">{t.status.replaceAll("_", " ")}</span></div>
        <div className="small-text muted">Snapshot {t.snapshot} {t.specCommit && <>· Spec <Revision sha={t.specCommit} /></>}
          {!!t.dependencies.length && <> · Depends on {t.dependencies.join(", ")}</>}
        </div>
        {!!t.blockedBy.length && <div>Waiting for {t.blockedBy.join(", ")}</div>}
        {!t.builds.length && <div className="muted small-text">No build recorded</div>}
        {t.reason && t.reason !== t.builds[0]?.warning && <div className="build-warning">{t.reason}</div>}
        {t.builds.map((b) => <div key={b.id}>
          <Attempt build={b} />
          <BuildDiscussion ws={ws} build={{ snapshotId, target: data.target, ticketId: t.id, buildId: b.id }} openBranch={openBranch} />
        </div>)}
        <details><summary>Filed scope · {t.keys.length}</summary>{t.keys.map((key) => <div key={key}>{key}</div>)}</details>
      </section>
    ))}
    <div className="row build-target">
      <h3 className="grow">Implementation evidence</h3>
      <select aria-label="Filter implementation evidence" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
        <option value="all">All items ({data.criteria.length})</option>
        {states.map((s) => <option key={s} value={s}>{labels[s]} ({data.criteria.filter((c) => c.state === s).length})</option>)}
      </select>
    </div>
    {data.criteria.filter((c) => filter === "all" || c.state === filter).map((c) => (
      <div className="build-check" key={c.key}>
        <span className={`build-action ${c.state === "landed" ? "preserve" : c.state === "recheck" ? "question" : ""}`}>{labels[c.state]}</span>
        <div><b title={`Scope version ${c.version}`}>{c.key}</b> {c.ticket && <>· {c.ticket}</>}<div>{c.text}</div>
          {c.reason && <div className="muted">{c.reason}</div>}
        </div>
      </div>
    ))}
  </>;
}

export interface TrackingSelection { snapshotId: string; target: string }

export function BuildTracker({ ws, head, selection, select, openBranch }: {
  openBranch: (id: string) => void;
  ws: Worksheet; head: string; selection: TrackingSelection | null; select: (s: TrackingSelection | null) => void;
}) {
  const { id, folder } = ws;
  const dialog = useRef<HTMLDialogElement>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [current, setCurrent] = useState("");
  const [branchError, setBranchError] = useState("");
  const [published, setPublished] = useState<{ target: string; commit: string; label: string }>();
  const [error, setError] = useState("");
  const [data, setData] = useState<BuildProgress>();
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const open = !!selection;
  const snapshotId = selection?.snapshotId ?? head;
  const target = selection?.target || current;
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [open]);
  useEffect(() => {
    let closed = false;
    api.buildTargets({ id, folder }, snapshotId).then(({ branches, current }) => {
      if (!closed) { setBranches(branches); setCurrent(current); setBranchError(""); }
    }).catch((err: Error) => {
      if (!closed) { setCurrent(""); setBranchError(err.message); }
    });
    return () => { closed = true; };
  }, [id, folder, snapshotId, open, refresh]);

  useEffect(() => {
    if (!target) return;
    let closed = false;
    let timer: number;
    let running = false;
    async function poll() {
      if (closed || document.hidden || running) return;
      running = true;
      window.clearTimeout(timer);
      setBusy(true);
      try {
        const value = await api.buildProgress({ id, folder }, snapshotId, target);
        if (!closed) { setData(value); setError(""); }
        if (open && !closed) {
          const status = await api.publicationStatus({ id, folder }, snapshotId, target).catch(() => null);
          if (!closed) setPublished({
            target, commit: value.commit,
            label: !status || status.commit !== value.commit ? "Publication unavailable"
              : status.snapshot ? `${status.snapshot.legacy ? "Legacy export" : "Published"} · Snapshot ${status.snapshot.number}`
              : "No published snapshot",
          });
        }
      } catch (err) {
        if (!closed) setError((err as Error).message);
      } finally {
        running = false;
        if (!closed) {
          setBusy(false);
          timer = window.setTimeout(poll, open ? 15000 : 60000);
        }
      }
    }
    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => { closed = true; window.clearTimeout(timer); document.removeEventListener("visibilitychange", poll); };
  }, [id, folder, snapshotId, target, open, refresh]);

  const snapshot = ws.snapshots.find((s) => s.id === snapshotId);
  const design = snapshot && headSnapshot(ws, snapshot.branchId);
  const shown = data?.target === target && data.snapshot === snapshot?.number ? data : undefined;
  const active = shown?.tickets.filter((t) => t.state === "active").length;
  return <>
    <button className="secondary small tracker-button" onClick={() => select({ snapshotId: head, target: "" })} title="Track Autobuild tickets and implementation evidence">
      Builds{!error && !!active && ` · ${active} active`}
    </button>
    {selection && createPortal(<dialog className="build-dialog tracker" ref={dialog} onCancel={() => select(null)} aria-labelledby="tracker-title">
      <header className="row"><h2 className="grow" id="tracker-title">Build progress</h2>
        <button className="secondary small" onClick={() => select(null)}>Close</button></header>
      <div className="build-scroll">
        <div className="row build-target">
          <select aria-label="Snapshot" value={snapshotId} onChange={(e) => select({ snapshotId: e.target.value, target })}>
            {[...ws.snapshots].reverse().map((s) => <option key={s.id} value={s.id}>Snapshot {s.number} · {ws.branches.find((b) => b.id === s.branchId)?.name}</option>)}
          </select>
          <select aria-label="Git target" value={target} onChange={(e) => select({ snapshotId, target: e.target.value })}>
            {branches.map((b) => <option key={b}>{b}</option>)}
          </select>
          <button className="small secondary" disabled={busy && !!target} onClick={() => setRefresh((r) => r + 1)}>Refresh</button>
        </div>
        {(branchError || error) && <p role="alert" className="error">{branchError || error} {shown && "Showing the last successful check."}</p>}
        <p className="muted small-text" role="status">{busy ? "Checking progress…" : shown && `Checked at ${new Date(shown.checkedAt).toLocaleTimeString()} · Refreshes every 15 seconds`}</p>
        {shown && <div className="small-text">
          {design && <>Latest design · Snapshot {design.number} &nbsp; </>}
          {published?.target === target && published.commit === shown.commit && published.label}
        </div>}
        {shown && <Evidence key={target + snapshotId} data={shown} ws={ws} snapshotId={snapshotId} openBranch={openBranch} />}
      </div>
    </dialog>, document.body)}
  </>;
}
