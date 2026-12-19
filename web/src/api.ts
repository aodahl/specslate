import { useEffect, useState } from "react";
import type { ActivityEvent, FeatureSummary, Worksheet, WorksheetSummary } from "../../shared/model.ts";

export interface WorksheetView {
  worksheet: Worksheet;
  running: boolean;
  /** The other features (worksheets) in the same folder. */
  features: FeatureSummary[];
}

export interface FolderChoice {
  name: string;
  path: string;
}

export interface Config {
  /** The folder whose subfolders are offered for new worksheets. */
  root: string;
  /** The folder selected by default, if any. */
  defaultFolder: string;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const said = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(said.error ?? `${res.status} ${res.statusText}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** A worksheet, as the API finds it: by id, in the project folder it is saved in. */
export interface WorksheetRef {
  id: string;
  folder: string;
}

/** A worksheet's API path. Every worksheet request names its folder. */
export function sheetPath(ws: WorksheetRef, sub = ""): string {
  return `/api/worksheets/${ws.id}${sub}?folder=${encodeURIComponent(ws.folder)}`;
}

export const api = {
  config: () => call<Config>("GET", "/api/config"),
  folders: () => call<{ root: string; folders: FolderChoice[] }>("GET", "/api/folders"),
  createFolder: (name: string) => call<FolderChoice>("POST", "/api/folders", { name }),
  list: (folder: string) => call<WorksheetSummary[]>("GET", `/api/worksheets?folder=${encodeURIComponent(folder)}`),
  create: (prompt: string, folder: string, title: string) => call<WorksheetView>("POST", "/api/worksheets", { prompt, folder, title }),
  rename: (ws: WorksheetRef, title: string) => call<WorksheetView>("PATCH", sheetPath(ws), { title }),
  remove: (ws: WorksheetRef) => call<void>("DELETE", sheetPath(ws)),
  prompt: (ws: WorksheetRef, branchId: string, prompt: string) => call<WorksheetView>("POST", sheetPath(ws, "/rounds"), { prompt, branchId }),
  answer: (ws: WorksheetRef, branchId: string, answers: Record<string, string>, note: string) => call<WorksheetView>("POST", sheetPath(ws, "/answers"), { answers, note, branchId }),
  retry: (ws: WorksheetRef, branchId: string) => call<WorksheetView>("POST", sheetPath(ws, "/retry"), { branchId }),
  createBranch: (ws: WorksheetRef, name: string, fromSnapshotId: string) => call<WorksheetView & { branchId: string }>("POST", sheetPath(ws, "/branches"), { name, fromSnapshotId }),
  merge: (ws: WorksheetRef, targetBranchId: string, sourceBranchId: string, note: string) => call<WorksheetView>("POST", sheetPath(ws, "/merges"), { targetBranchId, sourceBranchId, note }),
  exportSnapshot: (ws: WorksheetRef, snapshotId: string, dir: string) => call<WorksheetView>("POST", sheetPath(ws, "/export"), { snapshotId, dir }),
};

const MAX_ACTIVITY = 40;

/** Follows a worksheet over server-sent events: its latest version and the agent's recent activity. */
export function useWorksheet({ id, folder }: WorksheetRef): { view: WorksheetView | null; activity: ActivityEvent[]; error: string | null } {
  const [view, setView] = useState<WorksheetView | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setView(null);
    setActivity([]);
    const source = new EventSource(sheetPath({ id, folder }, "/events"));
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
  }, [id, folder]);
  return { view, activity, error };
}
