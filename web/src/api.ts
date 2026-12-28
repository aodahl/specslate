import type { AgentChoice, AgentConfig } from "../../shared/agent.ts";
import type { ClaudeMcp } from "../../shared/mcp.ts";
import type { DraftAction } from "../../shared/manual.ts";
import type { BuildProgress, BuildReview, BuildSource, Discussion } from "../../shared/build.ts";
import { useEffect, useState } from "react";
import type { ActivityEvent, FeatureSummary, Worksheet, WorksheetSummary } from "../../shared/model.ts";

export interface BuildRef {
  snapshotId: string;
  target: string;
  ticketId: string;
  buildId: string;
}

export interface WorksheetView {
  agents: AgentConfig;
  choice: AgentChoice;
  worksheet: Worksheet;
  running: boolean;
  codexMcp: boolean;
  claudeMcp: ClaudeMcp;
  /** The other features (worksheets) in the same folder. */
  features: FeatureSummary[];
}

interface Config {
  agents: AgentConfig;
  folder: string;
  instance: string;
  claudeMcp: ClaudeMcp;
}

const config = fetch("/api/config", { cache: "no-store" }).then((res): Promise<Config> => res.json());

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json", "x-specslate-instance": (await config).instance },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const said = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(said.error ?? `${res.status} ${res.statusText}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export interface WorksheetRef {
  id: string;
}

export function sheetPath(ws: WorksheetRef, sub = ""): string {
  return `/api/worksheets/${ws.id}${sub}`;
}

export const api = {
  draft: (ws: WorksheetRef, input: DraftAction) => call<{ revision: string | null; snapshotId?: string }>("POST", sheetPath(ws, "/draft"), input),
  config: () => config,
  list: () => call<WorksheetSummary[]>("GET", "/api/worksheets"),
  create: (prompt: string, title: string, claudeMcp: ClaudeMcp, choice: AgentChoice, codexMcp: boolean) => call<WorksheetView>("POST", "/api/worksheets", { prompt, title, claudeMcp, choice, codexMcp }),
  agent: (ws: WorksheetRef, choice: AgentChoice) => call("POST", sheetPath(ws, "/agent"), choice),
  connections: (ws: WorksheetRef, settings: { claudeMcp: ClaudeMcp } | { codexMcp: boolean }) => call("POST", sheetPath(ws, "/mcp"), settings),
  rename: (ws: WorksheetRef, title: string) => call<WorksheetView>("PATCH", sheetPath(ws), { title }),
  remove: (ws: WorksheetRef) => call<void>("DELETE", sheetPath(ws)),
  prompt: (ws: WorksheetRef, branchId: string, prompt: string) => call<WorksheetView>("POST", sheetPath(ws, "/rounds"), { prompt, branchId }),
  answer: (ws: WorksheetRef, branchId: string, answers: Record<string, string>, note: string) => call<WorksheetView>("POST", sheetPath(ws, "/answers"), { answers, note, branchId }),
  retry: (ws: WorksheetRef, branchId: string) => call<WorksheetView>("POST", sheetPath(ws, "/retry"), { branchId }),
  createBranch: (ws: WorksheetRef, name: string, fromSnapshotId: string) => call<WorksheetView & { branchId: string }>("POST", sheetPath(ws, "/branches"), { name, fromSnapshotId }),
  merge: (ws: WorksheetRef, targetBranchId: string, sourceBranchId: string, note: string) => call<WorksheetView>("POST", sheetPath(ws, "/merges"), { targetBranchId, sourceBranchId, note }),
  buildTargets: (ws: WorksheetRef, snapshotId: string) =>
    call<{ branches: string[]; current: string }>("POST", sheetPath(ws, "/builds"), { action: "targets", snapshotId }),
  buildProgress: (ws: WorksheetRef, snapshotId: string, target: string) =>
    call<BuildProgress>("POST", sheetPath(ws, "/builds"), { action: "progress", snapshotId, target }),
  discussion: (ws: WorksheetRef, build: BuildRef, limit: number) =>
    call<Discussion>("POST", sheetPath(ws, "/builds"), { action: "discussion", ...build, limit }),
  decision: (ws: WorksheetRef, build: BuildRef, messageId: number) =>
    call<{ source: BuildSource; prompt: string }>("POST", sheetPath(ws, "/builds"), { action: "decision", ...build, messageId }),
  propose: (ws: WorksheetRef, build: BuildRef, source: BuildSource, prompt: string) =>
    call<{ branchId: string; created: boolean }>("POST", sheetPath(ws, "/builds"), {
      action: "propose", ...build, messageId: source.messageId, fingerprint: source.fingerprint, prompt,
    }),
  publicationStatus: (ws: WorksheetRef, snapshotId: string, target: string) =>
    call<{ dir: string; commit: string; snapshot: { number: number; id: string; legacy: boolean } | null; filed: string[] }>(
      "POST", sheetPath(ws, "/builds"), { action: "status", snapshotId, target }),
  publish: (ws: WorksheetRef, snapshotId: string, target: string, commit: string) =>
    call<string>("POST", sheetPath(ws, "/builds"), { action: "publish", snapshotId, target, commit }),
  lastReview: (ws: WorksheetRef, snapshotId: string, target: string) =>
    call<BuildReview | null>("POST", sheetPath(ws, "/builds"), { action: "latest", snapshotId, target }),
  prepareBuild: (ws: WorksheetRef, snapshotId: string, target: string) =>
    call<BuildReview>("POST", sheetPath(ws, "/builds"), { action: "prepare", snapshotId, target }),
  submitBuild: (ws: WorksheetRef, review: BuildReview, selected: string[]) =>
    call<BuildReview>("POST", sheetPath(ws, "/builds"), { action: "submit", snapshotId: review.snapshotId, target: review.target, reviewId: review.id, selected }),
  exportSnapshot: (ws: WorksheetRef, snapshotId: string, dir: string) => call<WorksheetView>("POST", sheetPath(ws, "/export"), { snapshotId, dir }),
};

const MAX_ACTIVITY = 40;

/** Follows a worksheet over server-sent events: its latest version and the agent's recent activity. */
export function useWorksheet({ id }: WorksheetRef): { view: WorksheetView | null; activity: ActivityEvent[]; error: string | null } {
  const [view, setView] = useState<WorksheetView | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setView(null);
    setActivity([]);
    const source = new EventSource(sheetPath({ id }, "/events"));
    source.addEventListener("worksheet", (e) => {
      setView(JSON.parse((e as MessageEvent).data) as WorksheetView);
      setError(null);
    });
    source.addEventListener("activity", (e) => {
      const event = JSON.parse((e as MessageEvent).data) as ActivityEvent;
      setActivity((a) => [...a, event].slice(-MAX_ACTIVITY));
    });
    source.onerror = () => setError("Lost the connection to the server. Retrying…");
    return () => source.close();
  }, [id]);
  return { view, activity, error };
}
