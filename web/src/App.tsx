import { useEffect, useState } from "react";
import { Home } from "./Home.tsx";
import { WorksheetPage } from "./WorksheetPage.tsx";
import type { WorksheetRef } from "./api.ts";

function route() {
  return location.hash.match(/^#\/w\/([0-9a-f-]{36})$/)?.[1] ?? null;
}

export function navigate(ws: WorksheetRef | null): void {
  location.hash = ws ? `#/w/${ws.id}` : "#/";
}

export function App() {
  const [worksheetId, setRoute] = useState(route);
  useEffect(() => {
    const onHash = () => setRoute(route());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return worksheetId ? <WorksheetPage key={worksheetId} id={worksheetId} /> : <Home />;
}
