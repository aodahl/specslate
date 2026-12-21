import { useEffect, useRef, useState } from "react";
import { diffWords } from "../../shared/textDiff.ts";
import { filingOrder, pinTicket, type BuildTicket, type BuildReview } from "../../shared/build.ts";
import type { Worksheet } from "../../shared/model.ts";
import { api } from "./api.ts";

const labels = { preserve: "Preserve", create: "Create", change: "Change", covered: "On board", question: "Needs input", defer: "Deferred" };

function TicketChanges({ ticket, pinned }: { ticket: BuildTicket; pinned: boolean }) {
  const [open, setOpen] = useState(false);
  const before = ticket.revision!;
  const body = pinned ? ticket.body : pinTicket(ticket.body, "<publication-commit>");
  return <>
    <div className="small-text">Previously filed from snapshot {before.snapshot} · Keeps {before.status} status and existing dependencies</div>
    {ticket.corrections?.map((reason, i) => <p className="small-text" key={i}>{reason}</p>)}
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Compare title and body · {before.id}</summary>
      {open && <>
        {!pinned && <p className="muted small-text">The publication commit will be filled in when you submit.</p>}
        <pre>{diffWords(before.title + "\n\n" + before.body, ticket.title + "\n\n" + body).map((part, i) =>
          part.op === "del" ? <del key={i} className="sg-del">{part.text}</del>
            : part.op === "ins" ? <ins key={i} className="sg-ins">{part.text}</ins>
            : <span key={i}>{part.text}</span>)}</pre>
      </>}
    </details>
  </>;
}

export function BuildDialog({ ws, snapshotId, publishOnly, onExport, onTrack, onClose }: { ws: Worksheet; onTrack?: (target: string) => void; publishOnly?: boolean; onExport?: () => void; snapshotId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.publicationStatus>> | null>(null);
  const [receipt, setReceipt] = useState("");
  const [review, setReview] = useState<BuildReview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState("Finding local branches…");
  const [error, setError] = useState("");
  const { id, folder } = ws;
  const snap = ws.snapshots.find((s) => s.id === snapshotId)!;
  const branch = ws.branches.find((b) => b.id === snap.branchId);
  const head = ws.snapshots.find((s) => s.id === branch?.headSnapshotId);
  const tickets = review?.tickets ?? [];
  const filed = tickets.filter((t) => t.filed);
  const remaining = tickets.filter((t) => !t.filed);
  const updates = remaining.filter((t) => t.revision);
  const selectedUpdates = updates.filter((t) => selected.includes(t.key)).length;
  const selectedNew = selected.length - selectedUpdates;
  const applied = filed.filter((t) => t.revision).map((t) => t.filed);
  const created = filed.filter((t) => !t.revision).map((t) => t.filed);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    let ignore = false;
    api.buildTargets({ id, folder }, snapshotId).then(({ branches, current }) => {
      if (!ignore) {
        setBranches(branches);
        setTarget(current);
      }
    }).catch((err: Error) => {
      if (!ignore) { setError(err.message); setBusy(""); }
    });
    return () => { ignore = true; };
  }, [id, folder, snapshotId]);

  useEffect(() => {
    if (!target) return;
    let ignore = false;
    setBusy("Checking the published specification…");
    setReceipt("");
    setStatus(null);
    setError("");
    setSelected([]);
    setReview(null);
    Promise.all([
      api.publicationStatus({ id, folder }, snapshotId, target),
      publishOnly ? null : api.lastReview({ id, folder }, snapshotId, target),
    ]).then(([current, last]) => {
      if (!ignore) { setStatus(current); setReview(last); }
    }).catch((err: Error) => {
      if (!ignore) setError(err.message);
    }).finally(() => { if (!ignore) setBusy(""); });
    return () => { ignore = true; };
  }, [id, folder, snapshotId, target, publishOnly]);

  async function publish() {
    if (!status) return;
    setBusy("Publishing specification…");
    setError("");
    try {
      const commit = await api.publish(ws, snapshotId, target, status.commit);
      setReceipt(commit);
      setStatus(await api.publicationStatus(ws, snapshotId, target));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function run(submit: boolean) {
    setBusy(submit ? "Publishing the snapshot and applying selected tickets…" : "Comparing the committed code, tests and local board. This may take a few minutes…");
    setError("");
    try {
      const next = submit && review ? await api.submitBuild(ws, review, selected) : await api.prepareBuild(ws, snapshotId, target);
      setReview(next);
      setSelected([]);
      // A status refresh can fail after a successful write. Keep the confirmed receipts.
      try {
        setStatus(await api.publicationStatus(ws, snapshotId, target));
      } catch (err) {
        setStatus(null);
        setError(`Could not refresh publication status. ${(err as Error).message}`);
      }
    } catch (err) {
      setError((err as Error).message);
      if (submit && review) {
        // A partial write may have succeeded. Keep the user's selection only for the same proposal.
        const [latest, publication] = await Promise.all([
          api.lastReview(ws, snapshotId, target).catch(() => undefined),
          api.publicationStatus(ws, snapshotId, target).catch(() => null),
        ]);
        setStatus(publication);
        if (latest) {
          setReview(latest);
          if (latest.id === review.id) {
            setSelected(selected.filter((key) => latest.tickets.some((t) => t.key === key && !t.filed)));
          } else {
            setSelected([]);
            setError("A newer review replaced this one. Check the updated proposals and select the tickets again.");
          }
        }
      }
    } finally {
      setBusy("");
    }
  }

  function toggle(key: string, add: boolean) {
    if (add) setSelected(filingOrder(tickets, [...selected, key]).filter((t) => !t.filed).map((t) => t.key));
    else setSelected(selected.filter((k) => !filingOrder(tickets, [k]).some((t) => t.key === key)));
  }

  return (
    <dialog className="build-dialog" ref={dialog} aria-labelledby="build-title" onCancel={onClose}>
      <header className="row">
        <div className="grow">
          <div className="muted small-text">{ws.title} · Snapshot {snap.number}</div>
          <h2 id="build-title">{publishOnly ? "Publish specification" : "Prepare build"}</h2>
        </div>
        <button className="secondary small" onClick={onClose}>Close</button>
      </header>
      <div className="build-scroll">
        <div className="build-target row">
          <label htmlFor="git-target">Git target</label>
          <select id="git-target" disabled={!!busy || !target} value={target} onChange={(e) => setTarget(e.target.value)}>
            {branches.map((b) => <option key={b}>{b}</option>)}
          </select>
          {!publishOnly && <button disabled={!target || !!busy} className={review ? "secondary" : ""} onClick={() => run(false)}>
            {review ? "Refresh review" : "Review changes"}
          </button>}
        </div>
        <p className="muted">{folder}</p>
        {status && (
          <div className="build-intro">
            <h3>{status.snapshot ? `${status.snapshot.legacy ? "Legacy export" : "Published"} · Snapshot ${status.snapshot.number}` : "No published specification"} on {target}</h3>
            <p><code>{status.dir}/</code></p>
            {head && <p>Latest design on {branch?.name} · Snapshot {head.number}</p>}
            {onTrack && <button className="small secondary" disabled={!!busy} onClick={() => onTrack(target)}>Track snapshot {snap.number}</button>}
            {!!status.filed.length && <p>Tickets filed for this snapshot · {status.filed.join(", ")}</p>}
            {status.snapshot && status.snapshot.id !== snap.id && (publishOnly || !review || remaining.length > 0) && (
              <p className="build-warning">{publishOnly ? "Publishing" : "Filing tickets"} will replace snapshot {status.snapshot.number} with snapshot {snap.number}. Earlier versions stay in Git.</p>
            )}
            {publishOnly && (receipt
              ? <p role="status">Snapshot {snap.number} available at <code>{receipt}</code></p>
              : <p>Publish snapshot {snap.number} as a local Git commit, including all documents and wireframes. Identical files reuse the current commit. No tickets will be created and nothing will be pushed.</p>)}
          </div>
        )}
        {publishOnly && error && !target && onExport && <button onClick={onExport}>Export files without Git</button>}
        {busy && !review && <p role="status" className="status-working">{busy}</p>}
        {error && !review && <p className="error" role="alert">{error}</p>}
        {!publishOnly && !review && !busy && !error && (
          <div className="build-intro">
            <h3>Find the work that remains</h3>
            <p>Claude will compare this snapshot with the selected commit and the board’s tickets. Uncommitted files are excluded. Reviews can correct conflicting instructions and outdated references on unstarted tickets even when this snapshot is unchanged. Reviewing leaves Git and Autobuild unchanged. Submitting tickets commits the full snapshot locally to the selected branch.</p>
            <p className="muted">Requires an initialized local Autobuild 2.x board.</p>
          </div>
        )}
        {review && (
          <>
            <p className="small-text muted">Reviewed <code title={review.commit}>{review.commit.slice(0, 10)}</code> · {new Date(review.createdAt).toLocaleString()} · Code inspection only</p>
            {review.publication?.stable ? (
              <p className="small-text">
                {review.publication.commit
                  ? <>Ticket references pinned on <b>{review.target}</b> at <code title={review.publication.commit}>{review.publication.commit.slice(0, 10)}</code></>
                  : <>Snapshot folder on <b>{review.target}</b></>} · <code>{review.publication.dir}/</code>
              </p>
            ) : !!remaining.length && <p className="build-warning">Refresh this older review to include commit-pinned specification files.</p>}
            {review.removed.length > 0 && (
              <details className="build-warning" open>
                <summary>Removed from the spec ({review.removed.length})</summary>
                <p>Omission does not authorize deletion. Describe any intended removals in a new iteration.</p>
                {review.removed.map((r) => <p key={r.key}><b>{r.key}</b> {r.text}</p>)}
              </details>
            )}
            {review.revisionNotes?.map((note) => <p className="build-warning" key={note}>{note}</p>)}
            {!!updates.length && <p className="build-intro">{updates.length} to revise · {remaining.length - updates.length} to create. Compare each revision below before applying it.</p>}
            <h3>Coverage · {review.checks.length}</h3>
            {review.checks.map((c) => (
              <div className="build-check" key={c.key}>
                <span className={`build-action ${c.action}`}>{labels[c.action]} {tickets.find((t) => t.key === c.owner)?.revision?.id ?? c.owner ?? c.existing}</span>
                <div><b>{c.key}</b> · {c.text}<div className="muted">{c.evidence}</div></div>
              </div>
            ))}
            <div className="row">
              <h3 className="grow">Tickets · {tickets.length}</h3>
              {!!remaining.length && (
                <button className="secondary small" disabled={!!busy} onClick={() => setSelected(selected.length ? [] : remaining.map((t) => t.key))}>
                  {selected.length ? "Clear selection" : "Select all"}
                </button>
              )}
            </div>
            {!tickets.length && <p>No ticket changes proposed. Check any open questions above.</p>}
            {!!remaining.length && <p className="muted">Selecting a ticket includes its prerequisites. Deselecting a prerequisite clears its dependents.</p>}
            {tickets.map((t) => (
              <section key={t.ref} className="build-ticket">
                <label className="row">
                  <input type="checkbox" checked={!!t.filed || selected.includes(t.key)} disabled={!!busy || !!t.filed} onChange={(e) => toggle(t.key, e.target.checked)} />
                  <b className="grow">{t.revision ? `${t.filed ? "Revised" : "Revise"} ${t.revision.id}` : `${t.filed ? "Created" : "Create"} ${t.key}`} · {t.title}</b>
                  {t.filed && !t.revision && <strong>Filed · {t.filed}</strong>}
                </label>
                {!!(t.dependsOn.length || t.blockers.length) && <p>Depends on {[...new Set([...t.blockers, ...t.dependsOn.map((key) => tickets.find((dep) => dep.key === key)?.revision?.id ?? key)])].join(", ")}</p>}
                {t.revision && <TicketChanges ticket={t} pinned={!!review.publication?.commit} />}
                <details>
                  <summary>{t.revision && !t.filed ? "Proposed ticket body" : "Ticket body"}</summary>
                  <pre>{t.body}</pre>
                </details>
                {!!t.decisionIds.length && (
                  <details>
                    <summary>Show why · Local history</summary>
                    {ws.rounds.flatMap((r) => r.decisions.filter((d) => t.decisionIds.includes(d.id)).map((d) => {
                      const q = r.questions.find((q) => q.id === d.questionId);
                      return <p key={d.id}><b>Round {r.number} · {d.title}</b><br />{q ? `${q.text} — ${q.answer ?? d.detail}` : r.prompt}</p>;
                    }))}
                  </details>
                )}
              </section>
            ))}
          </>
        )}
      </div>
      {publishOnly && status && !receipt && <footer className="row">
        <button disabled={!!busy} onClick={publish}>Publish snapshot {snap.number} to {target}</button>
      </footer>}
      {review && (
        <footer className="row">
          {busy && <span className="build-notice status-working" role="status">{busy}</span>}
          {error && <span className="build-notice error" role="alert">{error}</span>}
          <span className="muted grow" aria-live="polite">{created.length ? `Filed ${created.join(", ")}. ` : ""}{applied.length ? `Revised ${applied.join(", ")}. ` : ""}Manage ticket status in Autobuild.</span>
          {!!remaining.length && review.publication?.stable && (
            <>
              {!busy && !error && !review.publication.commit && <span className="build-notice">Submitting commits all snapshot documents and wireframes to local <b>{review.target}</b> unless already present. Each ticket will pin the exact Git commit. Nothing is pushed.</span>}
              <button disabled={!!busy || !selected.length} onClick={() => run(true)}>
                {updates.length ? [
                  selectedUpdates && `Revise ${selectedUpdates}`, selectedNew && `Create ${selectedNew} in triage`,
                ].filter(Boolean).join(" · ") || "Apply selected tickets" : `${review.publication.commit ? "Create selected tickets in triage" : "Commit snapshot and file in triage"} (${selected.length})`}
              </button>
            </>
          )}
        </footer>
      )}
    </dialog>
  );
}
