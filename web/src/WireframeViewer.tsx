import { useEffect, useState } from "react";
import type { Wireframe, Worksheet } from "../../shared/model.ts";
import { wireframeUrl } from "./nodes.tsx";

export interface OpenWireframe {
  roundId: string;
  key: string;
}

/** The wireframes a round shows: its snapshot's, or its draft's while it's still being written. */
export function roundWireframes(ws: Worksheet, roundId: string): Wireframe[] {
  const round = ws.rounds.find((r) => r.id === roundId);
  const snapshot = ws.snapshots.find((s) => s.id === round?.snapshotId);
  return snapshot?.wireframes ?? round?.draft?.wireframes ?? [];
}

/** A wireframe at full size, to click through. Tabs switch between the other wireframes of the same round. */
export function WireframeViewer({ worksheet, open, onOpen, onClose }: { worksheet: Worksheet; open: OpenWireframe; onOpen: (o: OpenWireframe) => void; onClose: () => void }) {
  const [narrow, setNarrow] = useState(false);
  const [reloads, setReloads] = useState(0);
  const wireframes = roundWireframes(worksheet, open.roundId);
  const wireframe = wireframes.find((w) => w.key === open.key);
  const round = worksheet.rounds.find((r) => r.id === open.roundId);
  const snapshot = worksheet.snapshots.find((s) => s.id === round?.snapshotId);
  const docs = snapshot?.requirements ?? round?.draft?.requirements ?? [];
  const doc = docs.find((d) => d.key === wireframe?.requirementsKey);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!wireframe) {
    return (
      <div className="wf-overlay" onClick={onClose}>
        <div className="wf-viewer wf-missing" onClick={(e) => e.stopPropagation()}>
          <p className="muted">This wireframe is no longer in the worksheet.</p>
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    );
  }
  const url = wireframeUrl(worksheet.id, open.roundId, wireframe.key, wireframe.html);
  const titleOf = (id: string) => doc?.requirements.find((r) => r.id === id)?.name ?? id;

  return (
    <div className="wf-overlay" onClick={onClose}>
      <div className="wf-viewer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={wireframe.title}>
        <header className="wf-viewer-header">
          <div className="wf-viewer-title">
            <div className="node-kicker">Wireframe{snapshot ? ` · snapshot ${snapshot.number}` : " · draft"}</div>
            <h2>{wireframe.title}</h2>
            <div className="muted">{doc ? `Depicts ${doc.title}` : wireframe.requirementsKey}</div>
          </div>
          <span className="grow" />
          <div className="wf-viewer-tools">
            <div className="segmented">
              <button className={narrow ? "" : "on"} onClick={() => setNarrow(false)}>
                Desktop
              </button>
              <button className={narrow ? "on" : ""} onClick={() => setNarrow(true)}>
                Narrow
              </button>
            </div>
            <button className="secondary small" onClick={() => setReloads((n) => n + 1)} title="Start the wireframe over">
              ↻ Restart
            </button>
            <a className="button secondary small" href={url} target="_blank" rel="noreferrer">
              Open in new tab ↗
            </a>
            <button className="secondary small" onClick={onClose} aria-label="Close" title="Close (Esc)">
              ✕
            </button>
          </div>
        </header>
        {wireframes.length > 1 && (
          <nav className="wf-tabs">
            {wireframes.map((w) => (
              <button key={w.key} className={w.key === wireframe.key ? "on" : ""} onClick={() => onOpen({ roundId: open.roundId, key: w.key })}>
                {w.title}
              </button>
            ))}
          </nav>
        )}
        <div className="wf-stage">
          <iframe
            key={`${url}#${reloads}`}
            className={narrow ? "narrow" : ""}
            src={url}
            title={wireframe.title}
            sandbox="allow-scripts allow-forms allow-modals"
          />
        </div>
        <footer className="wf-viewer-footer">
          <span className="muted">{wireframe.summary}</span>
          <span className="wf-covers">
            {wireframe.covers.map((id) => (
              <span key={id} className="chip" title={titleOf(id)}>
                {id}
              </span>
            ))}
          </span>
        </footer>
      </div>
    </div>
  );
}
