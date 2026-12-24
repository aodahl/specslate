import { useEffect, useRef, useState, type ReactNode } from "react";
import { editSummary } from "../../shared/manual.ts";
import type { Branch, Snapshot, Worksheet } from "../../shared/model.ts";
import { api } from "./api.ts";

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog className="manual-dialog" ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); close(); }}>
    <header><h2>{title}</h2><span className="grow" /><button className="secondary small" onClick={close} aria-label="Close">✕</button></header>
    {children}
  </dialog>;
}

export interface DraftSelection {
  branch: Branch;
  base: Snapshot;
  mode: "review" | "snapshot" | "publish" | "build";
}

export function DraftDialog({ ws, selection, close, review, complete }: {
  ws: Worksheet; selection: DraftSelection; close: () => void; review: (key: string) => void; complete: (id: string) => void;
}) {
  const { branch, base, mode } = selection;
  const draft = branch.workingDraft!;
  const [summary, setSummary] = useState(editSummary(draft.edits));
  const [small, fold] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = new Set(draft.edits.map(e => e.key));
  const affected = [...base.architecture.filter(d => !changed.has(d.key) && d.supports.some(k => changed.has(k))),
    ...base.wireframes.filter(w => changed.has(w.requirementsKey))];
  async function snapshot() {
    setBusy(true);
    try {
      const result = await api.draft(ws, { action: "snapshot", branchId: branch.id, baseSnapshotId: base.id, revision: draft.revision, summary, small });
      complete(result.snapshotId!);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  const handoff = mode === "publish" || mode === "build";
  return <Dialog title={mode === "review" ? "Review changes" : handoff ? "Include draft changes?" : "Create snapshot"} close={() => !busy && close()}>
    <div className="manual-scroll">
      <p>{branch.name} · {editSummary(draft.edits)} since snapshot {base.number}</p>
      {[...base.requirements, ...base.architecture].filter(d => changed.has(d.key)).map(d =>
        <button className="secondary manual-document" key={d.key} disabled={busy} onClick={() => review(d.key)}>{d.title} →</button>)}
      {!!affected.length && <p className="muted">Check these related items for consistency before handoff: {affected.map(d => d.title).join(", ")}.</p>}
      {mode !== "review" && <>
        <label>Summary<textarea rows={2} maxLength={500} value={summary} onChange={e => setSummary(e.target.value)} /></label>
        {base.branchId === branch.id && <label><input type="checkbox" checked={small} onChange={e => fold(e.target.checked)} /> Fold into the previous iteration as a small change</label>}
      </>}
      {error && <p role="alert" className="error">{error}</p>}
    </div>
    <footer>
      {handoff && <button className="secondary" disabled={busy} onClick={() => complete(base.id)}>Use snapshot {base.number} only</button>}
      <span className="grow" />
      <button disabled={busy} onClick={mode === "review" ? close : snapshot}>{mode === "review" ? "Done" : handoff ? "Create snapshot and continue" : "Create snapshot"}</button>
    </footer>
  </Dialog>;
}
