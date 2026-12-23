import { readPreference } from "./preferences.ts";
import { ThemeSelector } from "./ThemeSelector.tsx";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, type NodeMouseHandler } from "@xyflow/react";
import { MAIN_BRANCH, RoundStatus, branchOf, branchRound, type Worksheet } from "../../shared/model.ts";
import { branchExportDir } from "../../shared/slug.ts";
import { api, useWorksheet } from "./api.ts";
import { buildGraph, type WorksheetNode } from "./graph.ts";
import { edgeTypes, nodeTypes, WorksheetContext, type WorksheetActions } from "./nodes.tsx";
import { BuildTracker, type TrackingSelection } from "./BuildTracker.tsx";
import { BuildDialog } from "./BuildDialog.tsx";
import { ChatPanel } from "./ChatPanel.tsx";
import { DocPanel, type OpenDoc } from "./DocPanel.tsx";
import { useShowChanges } from "./changes.ts";
import { WireframeViewer, type OpenWireframe } from "./WireframeViewer.tsx";
import { navigate } from "./App.tsx";
import { baseName } from "./Home.tsx";

export function WorksheetPage({ id }: { id: string }) {
  const { view, activity, error } = useWorksheet({ id });
  const [tracking, setTracking] = useState<TrackingSelection | null>(null);
  const [build, setBuild] = useState<{ snapshotId: string; publishOnly: boolean } | null>(null);
  const [openDoc, setOpenDoc] = useState<OpenDoc | null>(null);
  const [openWireframe, setOpenWireframe] = useState<OpenWireframe | null>(null);
  const closeWireframe = useCallback(() => setOpenWireframe(null), []);
  const [actionError, setActionError] = useState<string | null>(null);
  const [unravelled, toggle] = useUnravelled(id);
  const [changesShown, showChanges] = useShowChanges(id);
  const ws = view?.worksheet;

  // The branch the chat is on: at first, the one worked on last.
  const [chosenBranch, setBranch] = useState<string | null>(null);
  const branchId = (ws && chosenBranch && branchOf(ws, chosenBranch) ? chosenBranch : ws?.rounds.at(-1)?.branchId) ?? MAIN_BRANCH;

  const head = ws?.branches.find((b) => b.id === branchId)?.headSnapshotId ?? ws?.snapshots.at(-1)?.id;

  // On a narrow screen the chat covers the canvas, and the header switches between them.
  const [showChat, setShowChat] = useState(false);
  const current = ws && branchRound(ws, branchId);
  const needsYou = !view?.running && (current?.status === RoundStatus.AwaitingAnswers || current?.status === RoundStatus.Failed);
  const roundCount = ws?.rounds.length;
  const snapshotCount = ws?.snapshots.length;
  useEffect(() => {
    if (needsYou || roundCount === 0) setShowChat(true);
  }, [needsYou, current?.id, roundCount]);
  // A new snapshot just arrived: show it.
  const [seenSnapshots, setSeenSnapshots] = useState(snapshotCount);
  if (snapshotCount !== seenSnapshots) {
    if (seenSnapshots !== undefined && snapshotCount !== undefined && snapshotCount > seenSnapshots) setShowChat(false);
    setSeenSnapshots(snapshotCount);
  }

  const exportSnapshot = useCallback(
    (snapshotId: string) => {
      const snap = ws?.snapshots.find((s) => s.id === snapshotId);
      const branch = ws?.branches.find((b) => b.headSnapshotId === snapshotId);
      if (!ws || !snap || !branch) return;
      const dir = window.prompt(
        `Export snapshot ${snap.number}${branch.id === MAIN_BRANCH ? "" : ` (head of ${branch.name})`} as Markdown and HTML files.\n\n` +
          `Folder, relative to ${ws.folder}. Exporting again replaces the files of the last export there.`,
        snap.export?.dir ?? (branch.id === MAIN_BRANCH ? ws.exportDir : branchExportDir(ws.exportDir, branch.name)),
      );
      if (dir === null) return;
      setActionError(null);
      api.exportSnapshot(ws, snapshotId, dir).catch((e: Error) => setActionError(e.message));
    },
    [ws],
  );

  const branchFrom = useCallback(
    (snapshotId: string) => {
      const snap = ws?.snapshots.find((s) => s.id === snapshotId);
      if (!ws || !snap) return;
      const name = window.prompt(`New branch from snapshot ${snap.number}.\n\nName it after what it will try, e.g. "guest checkout".`);
      if (!name?.trim()) return;
      setActionError(null);
      api.createBranch(ws, name.trim(), snapshotId).then(
        (r) => {
          setBranch(r.branchId);
          setShowChat(true);
        },
        (e: Error) => setActionError(e.message),
      );
    },
    [ws],
  );

  const actions = useMemo<WorksheetActions | null>(
    () =>
      view && {
        worksheet: view.worksheet,
        running: view.running,
        openDoc: (roundId, key) => setOpenDoc({ roundId, key }),
        prepareBuild: (snapshotId: string) => setBuild({ snapshotId, publishOnly: false }),
        publishSpec: (snapshotId: string) => setBuild({ snapshotId, publishOnly: true }),
        openWireframe: (roundId, key) => setOpenWireframe({ roundId, key }),
        toggle,
        branchFrom,
        selectBranch: setBranch,
      },
    [view, toggle, branchFrom],
  );

  if (!view || !actions || !ws) {
    return <div className="loading">{error ?? "Loading worksheet…"}</div>;
  }
  return (
    <WorksheetContext.Provider value={actions}>
      <div className="sheet-page">
        <header className="sheet-header">
          <button className="secondary small" onClick={() => navigate(null)} aria-label="Back to worksheets">
            ←<span className="wide-only"> Worksheets</span>
          </button>
          <h1 title={ws.title}>{ws.title}</h1>
          <span className="muted wide-only" title={ws.folder}>
            {baseName(ws.folder)}
          </span>
          <span className="grow" />
          {view.running && <span className="status-working">Agent working…</span>}
          {head && <BuildTracker key={ws.id} ws={ws} head={head} selection={tracking} select={setTracking}
            openBranch={(id) => { setBranch(id); setTracking(null); setShowChat(true); }} />}
          <ThemeSelector />
          <button className="secondary small narrow-only chat-toggle" onClick={() => setShowChat((v) => !v)} aria-pressed={showChat}>
            {showChat ? "Worksheet" : "Chat"}
            {needsYou && !showChat && <span className="badge-dot" aria-label="needs your reply" />}
          </button>
        </header>
        {(error || actionError) && (
          <div className="sheet-error error" onClick={() => setActionError(null)}>
            {error ?? actionError}
          </div>
        )}
        <div className={`sheet-body${showChat ? " show-chat" : ""}`}>
          <ReactFlowProvider>
            <Canvas unravelled={unravelled} branchId={branchId} />
          </ReactFlowProvider>
          {openDoc && (
            <DocPanel
              worksheet={ws}
              features={view.features}
              open={openDoc}
              showChanges={changesShown(openDoc.key)}
              onShowChanges={(show) => showChanges(openDoc.key, show)}
              onClose={() => setOpenDoc(null)}
            />
          )}
          <ChatPanel worksheet={ws} branchId={branchId} onBranch={setBranch} running={view.running} activity={activity} />
        </div>
        {build && <BuildDialog ws={ws} {...build} onTrack={(target) => { setTracking({ snapshotId: build.snapshotId, target }); setBuild(null); }} onExport={() => { exportSnapshot(build.snapshotId); setBuild(null); }} onClose={() => setBuild(null)} />}
        {openWireframe && (
          <WireframeViewer
            initialMode={window.matchMedia(NARROW).matches ? "Narrow" : "Fit"}
            worksheet={ws}
            open={openWireframe}
            showChanges={changesShown(openWireframe.key)}
            onShowChanges={(show) => showChanges(openWireframe.key, show)}
            onOpen={setOpenWireframe}
            onClose={closeWireframe}
          />
        )}
      </div>
    </WorksheetContext.Provider>
  );
}

/** The groups and loops unravelled on this worksheet. A view of the worksheet, so kept in this browser, not in the worksheet. */
function useUnravelled(worksheetId: string): [ReadonlySet<string>, (id: string) => void] {
  const key = `specslate.unravelled.${worksheetId}`;
  const [set, setSet] = useState<ReadonlySet<string>>(() => {
    try {
      return new Set(JSON.parse(readPreference(key) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const toggle = useCallback(
    (id: string) =>
      setSet((old) => {
        const next = new Set(old);
        if (!next.delete(id)) next.add(id);
        localStorage.setItem(key, JSON.stringify([...next]));
        return next;
      }),
    [key],
  );
  return [set, toggle];
}

function Canvas({ unravelled, branchId }: { unravelled: ReadonlySet<string>; branchId: string }) {
  const { worksheet, running, openWireframe } = useActionsFromContext();
  const { fitView } = useReactFlow();
  const { nodes, edges, focus } = useMemo(() => buildGraph(worksheet, running, unravelled, branchId), [worksheet, running, unravelled, branchId]);

  // Fit the worksheet in view when it first loads, whenever a node is added, when the chat moves to
  // another branch, and when the layout switches between phone and desktop or the screen turns sideways.
  // A narrow screen would shrink the whole worksheet past reading, so there, and when changing branch,
  // it shows where the chat's branch is now: its round still going, or its head.
  const shape = worksheetShape(worksheet);
  const focusIds = (focus[branchId] ?? []).join(" ");
  const [fittedBranch, setFittedBranch] = useState(branchId);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const fit = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const toBranch = fittedBranch !== branchId || window.matchMedia(NARROW).matches;
        const onBranch = focusIds ? focusIds.split(" ").map((id) => ({ id })) : undefined;
        void fitView(toBranch && onBranch ? { padding: 0.15, duration: 400, maxZoom: 1, nodes: onBranch } : { padding: 0.12, duration: 400, maxZoom: 1 });
        setFittedBranch(branchId);
      }, 60);
    };
    fit();
    const queries = [window.matchMedia(NARROW), window.matchMedia("(orientation: portrait)")];
    for (const q of queries) q.addEventListener("change", fit);
    return () => {
      clearTimeout(t);
      for (const q of queries) q.removeEventListener("change", fit);
    };
    // fittedBranch is only read, to tell a change of branch; setting it needs no refit.
  }, [shape, branchId, focusIds, fitView]);

  const onNodeClick: NodeMouseHandler<WorksheetNode> = useCallback(
    (_e, node) => {
      if (node.type === "wireframe") openWireframe(node.data.roundId, node.data.wireframe.key);
    },
    [openWireframe],
  );

  return (
    <div className="canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeClick={onNodeClick}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        minZoom={0.1}
        maxZoom={2.5}
        fitView
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeColor={miniMapColor} nodeStrokeWidth={0} style={{ width: 160, height: 100 }} />
      </ReactFlow>
      {worksheet.rounds.length === 0 && <div className="canvas-empty muted">Nothing here yet.</div>}
    </div>
  );
}

/** Changes when a node is added to the worksheet: a round, a snapshot, a branch or a draft's first document. */
function worksheetShape(ws: Worksheet): string {
  return `${ws.rounds.length}:${ws.snapshots.length}:${ws.branches.length}:${ws.rounds.filter((r) => r.draft?.requirements.length).length}`;
}

/** Matches the narrow-screen layout in styles.css. */
const NARROW = "(max-width: 760px), (max-height: 500px)";

function miniMapColor(n: WorksheetNode): string {
  if (n.type === "contents") return "transparent";
  if (n.type === "prompt") return "light-dark(#e8dcc4, #92764e)";
  if (n.type === "discussion") return "light-dark(#f5ecd0, #97813a)";
  if (n.type === "frame" || n.type === "wireframes") return "light-dark(#eef0f4, #303949)";
  if (n.type === "wireframe") return "light-dark(#f3d9c9, #9f7056)";
  if (n.type === "history" || n.type === "historyHead") return "light-dark(#dfe3ec, #556176)";
  if (n.type === "branch") return "light-dark(#c9d3f5, #6a83cb)";
  return n.data.kind === "requirements" ? "light-dark(#d9d2f5, #897dc6)" : "light-dark(#c7ecf2, #498592)";
}

function useActionsFromContext(): WorksheetActions {
  const ctx = useContext(WorksheetContext);
  if (!ctx) throw new Error("WorksheetContext is missing");
  return ctx;
}
