import { useEffect, useState } from "react";
import type { ActivityEvent, Worksheet, WorksheetSummary } from "../../shared/model.ts";

export interface WorksheetView {
  worksheet: Worksheet;
  running: boolean;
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

export const api = {
  config: () => call<Config>("GET", "/api/config"),
  folders: () => call<{ root: string; folders: FolderChoice[] }>("GET", "/api/folders"),
  list: () => call<WorksheetSummary[]>("GET", "/api/worksheets"),
  create: (prompt: string, folder: string, title?: string) => call<WorksheetView>("POST", "/api/worksheets", { prompt, folder, title }),
  rename: (id: string, title: string) => call<WorksheetView>("PATCH", `/api/worksheets/${id}`, { title }),
  prompt: (id: string, prompt: string) => call<WorksheetView>("POST", `/api/worksheets/${id}/rounds`, { prompt }),
  answer: (id: string, answers: Record<string, string>, note: string) => call<WorksheetView>("POST", `/api/worksheets/${id}/answers`, { answers, note }),
  retry: (id: string) => call<WorksheetView>("POST", `/api/worksheets/${id}/retry`),
  exportSnapshot: (id: string, snapshotId: string, dir: string) => call<WorksheetView>("POST", `/api/worksheets/${id}/export`, { snapshotId, dir }),
  savePositions: (id: string, positions: Record<string, { x: number; y: number }>) => call<void>("PUT", `/api/worksheets/${id}/positions`, { positions }),
};

const MAX_ACTIVITY = 40;

/** Follows a worksheet over server-sent events: its latest version and the agent's recent activity. */
export function useWorksheet(id: string): { view: WorksheetView | null; activity: ActivityEvent[]; error: string | null } {
  const [view, setView] = useState<WorksheetView | null>(null);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setView(null);
    setActivity([]);
    const source = new EventSource(`/api/worksheets/${id}/events`);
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
