import { useEffect, useState } from "react";
import { Home } from "./Home.tsx";
import { WorksheetPage } from "./WorksheetPage.tsx";
import type { WorksheetRef } from "./api.ts";

/**
 * Hash routes, each with the project folder it is about:
 * "#/?folder=<path>" is the folder's worksheets, "#/w/<id>?folder=<path>" a worksheet.
 */
interface Route {
  worksheetId: string | null;
  folder: string;
}

function route(): Route {
  const [path = "", query = ""] = location.hash.replace(/^#/, "").split("?");
  const folder = new URLSearchParams(query).get("folder") ?? "";
  const m = path.match(/^\/w\/([0-9a-f-]{36})/);
  return { worksheetId: m ? m[1]! : null, folder };
}

/** Opens a worksheet, or with null the start page for a folder. */
export function navigate(ws: WorksheetRef | null, folder = ws?.folder ?? ""): void {
  const query = folder ? `?folder=${encodeURIComponent(folder)}` : "";
  location.hash = ws ? `#/w/${ws.id}${query}` : `#/${query}`;
}

export function App() {
  const [{ worksheetId, folder }, setRoute] = useState(route);
  useEffect(() => {
    const onHash = () => setRoute(route());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return worksheetId && folder ? <WorksheetPage key={`${folder}:${worksheetId}`} id={worksheetId} folder={folder} /> : <Home folder={folder} />;
}
