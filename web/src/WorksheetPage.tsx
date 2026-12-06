import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Edge,
  type NodeMouseHandler,
  type OnNodeDrag,
} from "@xyflow/react";
import { api, useWorksheet } from "./api.ts";
import { buildGraph, type WorksheetNode } from "./graph.ts";
import { nodeTypes, WorksheetContext, type WorksheetActions } from "./nodes.tsx";
import { ChatPanel } from "./ChatPanel.tsx";
import { DocPanel, type OpenDoc } from "./DocPanel.tsx";
import { WireframeViewer, type OpenWireframe } from "./WireframeViewer.tsx";
import { navigate } from "./App.tsx";
import { baseName } from "./Home.tsx";

export function WorksheetPage({ id, folder }: { id: string; folder: string }) {
  const { view, activity, error } = useWorksheet({ id, folder });
  const [openDoc, setOpenDoc] = useState<OpenDoc | null>(null);
  const [openWireframe, setOpenWireframe] = useState<OpenWireframe | null>(null);
  const closeWireframe = useCallback(() => setOpenWireframe(null), []);
  const [actionError, setActionError] = useState<string | null>(null);

  const exportSnapshot = useCallback(
    (snapshotId: string) => {
      const ws = view?.worksheet;
      const snap = ws?.snapshots.find((s) => s.id === snapshotId);
      if (!ws || !snap) return;
      const dir = window.prompt(
        `Export snapshot ${snap.number} as Markdown and HTML files.\n\n` +
          `Folder, relative to ${ws.folder}. Exporting again replaces the files of the last export there.`,
        ws.exportDir,
      );
      if (dir === null) return;
      setActionError(null);
      api.exportSnapshot(ws, snapshotId, dir).catch((e: Error) => setActionError(e.message));
    },
    [view?.worksheet],
  );

  const actions = useMemo<WorksheetActions | null>(
    () =>
      view && {
        worksheet: view.worksheet,
        running: view.running,
        openDoc: (roundId, key) => setOpenDoc({ roundId, key }),
        exportSnapshot,
        openWireframe: (roundId, key) => setOpenWireframe({ roundId, key }),
      },
    [view, exportSnapshot],
  );

  if (!view || !actions) {
    return <div className="loading">{error ?? "Loading worksheet…"}</div>;
  }
  const ws = view.worksheet;
  return (
    <WorksheetContext.Provider value={actions}>
      <div className="sheet-page">
        <header className="sheet-header">
          <button className="secondary small" onClick={() => navigate(null, folder)}>
            ← Worksheets
          </button>
          <h1 title={ws.title}>{ws.title}</h1>
          <span className="muted" title={ws.folder}>
            {baseName(ws.folder)}
          </span>
          <span className="grow" />
          {view.running && <span className="status-working">Agent working…</span>}
          {(error || actionError) && (
            <span className="error" onClick={() => setActionError(null)}>
              {error ?? actionError}
            </span>
          )}
        </header>
        <div className="sheet-body">
          <ReactFlowProvider>
            <Canvas />
          </ReactFlowProvider>
          {openDoc && <DocPanel worksheet={ws} features={view.features} open={openDoc} onClose={() => setOpenDoc(null)} />}
          <ChatPanel worksheet={ws} running={view.running} activity={activity} />
        </div>
        {openWireframe && <WireframeViewer worksheet={ws} open={openWireframe} onOpen={setOpenWireframe} onClose={closeWireframe} />}
      </div>
    </WorksheetContext.Provider>
  );
}

function Canvas() {
  const { worksheet, running, openWireframe } = useActionsFromContext();
  const { fitView } = useReactFlow();
  const moved = useRef<Record<string, { x: number; y: number }>>({});
  const built = useMemo(() => {
    const withMoves = { ...worksheet, positions: { ...worksheet.positions, ...moved.current } };
    return buildGraph(withMoves, running);
  }, [worksheet, running]);
  const [nodes, setNodes, onNodesChange] = useNodesState<WorksheetNode>(built.nodes);
  const edges: Edge[] = built.edges;

  useEffect(() => setNodes(built.nodes), [built.nodes, setNodes]);

  // Fit the whole worksheet in view when it first loads and whenever a node is added.
  const shape = `${worksheet.rounds.length}:${worksheet.snapshots.length}:${worksheet.rounds.at(-1)?.draft ? "d" : ""}`;
  useEffect(() => {
    const t = setTimeout(() => void fitView({ padding: 0.12, duration: 400, maxZoom: 1 }), 60);
    return () => clearTimeout(t);
  }, [shape, fitView]);

  const onNodeDragStop: OnNodeDrag<WorksheetNode> = useCallback(
    (_e, _node, dragged) => {
      const positions = Object.fromEntries(dragged.map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
      Object.assign(moved.current, positions);
      void api.savePositions(worksheet, positions);
    },
    [worksheet],
  );

  // A click, not a drag: React Flow sends no click when the node was moved.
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
        onNodesChange={onNodesChange}
        onNodeDragStop={onNodeDragStop}
        onNodeClick={onNodeClick}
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

function miniMapColor(n: WorksheetNode): string {
  if (n.type === "prompt") return "#e8dcc4";
  if (n.type === "discussion") return "#f5ecd0";
  if (n.type === "frame" || n.type === "wireframes") return "#eef0f4";
  if (n.type === "wireframe") return "#f3d9c9";
  return n.data.kind === "requirements" ? "#d9d2f5" : "#c7ecf2";
}

function useActionsFromContext(): WorksheetActions {
  const ctx = useContext(WorksheetContext);
  if (!ctx) throw new Error("WorksheetContext is missing");
  return ctx;
}
