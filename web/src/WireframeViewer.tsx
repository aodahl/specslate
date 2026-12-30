import { ArtifactGeneration } from "./Generation.tsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { baseSnapshot, markWireframeChanges, phonePreview, type WireframeChanges } from "./changes.ts";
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

/**
 * A wireframe at full size, to click through. Tabs switch between the other
 * wireframes of the same round. With changes shown, the elements added or
 * changed since the snapshot before are outlined, and where elements were
 * removed is outlined dashed.
 */
export function WireframeViewer({
  initialMode,
  worksheet,
  open,
  showChanges,
  onShowChanges,
  onOpen,
  onClose,
}: {
  initialMode: "Narrow" | "Fit";
  worksheet: Worksheet;
  open: OpenWireframe;
  showChanges: boolean;
  onShowChanges: (show: boolean) => void;
  onOpen: (o: OpenWireframe) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"Fit" | "100%" | "Narrow">(initialMode);
  const stage = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const scale = mode === "Fit" ? fit : 1;
  const [reloads, setReloads] = useState(0);
  const wireframes = roundWireframes(worksheet, open.roundId);
  const wireframe = wireframes.find((w) => w.key === open.key);
  const round = worksheet.rounds.find((r) => r.id === open.roundId);
  const snapshot = worksheet.snapshots.find((s) => s.id === round?.snapshotId);
  const docs = snapshot?.requirements ?? round?.draft?.requirements ?? [];
  const doc = docs.find((d) => d.key === wireframe?.requirementsKey);
  const base = baseSnapshot(worksheet, open.roundId);
  const was = base?.wireframes.find((w) => w.key === open.key);
  const changes = useMemo(() => (was && wireframe && was.html !== wireframe.html ? markWireframeChanges(was.html, wireframe.html) : null), [was, wireframe]);
  const marks = changes ? changes.added + changes.changed + changes.removed : 0;
  const showing = showChanges && !!changes;
  const previewHtml = showing ? changes.html : wireframe?.html;
  const inline = useMemo(() => previewHtml && phonePreview(previewHtml), [previewHtml]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Give fixed-size prototypes their design viewport even on a phone.
  // Scaling the outer frame keeps the sandbox and its interaction state intact.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setFit(Math.min(1, width / 1280, height / 800));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [!!wireframe]);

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
  const url = wireframeUrl(worksheet, open.roundId, wireframe.key, wireframe.html);
  const titleOf = (id: string) => doc?.requirements.find((r) => r.id === id)?.name ?? id;

  return (
    <div className="wf-overlay" onClick={onClose}>
      <div className="wf-viewer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={wireframe.title}>
        <header className="wf-viewer-header">
          <div className="wf-viewer-title">
            <div className="node-kicker">Wireframe{snapshot ? ` · snapshot ${snapshot.number}` : " · draft"}</div>
            <h2>{wireframe.title}</h2>
            <ArtifactGeneration ws={worksheet} roundId={open.roundId} item={open.key} />
            <div className="muted">{doc ? `Depicts ${doc.title}` : wireframe.requirementsKey}</div>
          </div>
          <span className="grow" />
          <div className="wf-viewer-tools">
            {changes && (
              <button
                className={`small ${showChanges ? "" : "secondary"}`}
                aria-pressed={showChanges}
                onClick={() => onShowChanges(!showChanges)}
                title={`${showChanges ? "Hide" : "Show"} what changed since snapshot ${base!.number}`}
              >
                {showChanges ? "Hide changes" : `Show changes${marks ? ` (${marks})` : ""}`}
              </button>
            )}
            <div className="segmented" role="group" aria-label="Preview size">
              {(["Fit", "100%", "Narrow"] as const).map(size => (
                <button key={size} className={mode === size ? "on" : ""} aria-pressed={mode === size}
                  onClick={() => setMode(size)}>{size}</button>
              ))}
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
        <div className="wf-stage" ref={stage}>
          <div className={mode === "Narrow" ? "wf-viewport narrow" : "wf-viewport"}
            style={mode === "Narrow" ? undefined : { width: 1280 * scale, height: 800 * scale }}>
            <iframe
              key={`${url}#${reloads}#${showing}`}
              style={mode === "Narrow" ? undefined : { width: 1280, height: 800, transform: `scale(${scale})` }}
              {...(inline || showing ? { srcDoc: inline || previewHtml } : { src: url })}
              title={wireframe.title}
              sandbox="allow-scripts allow-forms allow-modals"
            />
          </div>
        </div>
        {showing && <ChangeLegend changes={changes!} since={base!.number} />}
        {base && !was && <div className="wf-legend muted">New in this {snapshot ? "snapshot" : "draft"}: there is nothing earlier to compare it with.</div>}
        {was && !changes && <div className="wf-legend muted">No changes since snapshot {base!.number}.</div>}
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

/** What the outlines mean, with how many of each. */
function ChangeLegend({ changes, since }: { changes: WireframeChanges; since: number }) {
  const { added, changed, removed, stylesChanged } = changes;
  return (
    <div className="wf-legend">
      <span className="muted">Since snapshot {since}:</span>
      <span className="wf-key wf-key-added">{added} added</span>
      <span className="wf-key wf-key-changed">{changed} changed</span>
      <span className="wf-key wf-key-removed">{removed} removed</span>
      {stylesChanged && <span className="muted">· its styles or scripts changed too</span>}
      {!added && !changed && !removed && <span className="muted">· only its styles or scripts changed, which can't be outlined</span>}
    </div>
  );
}
