import { useEffect, useState } from "react";
import { Home } from "./Home.tsx";
import { WorksheetPage } from "./WorksheetPage.tsx";

/** Hash routes: "#/" is the list of worksheets, "#/w/<id>" a worksheet. */
function route(): { worksheetId: string | null } {
  const m = location.hash.match(/^#\/w\/([0-9a-f-]{36})/);
  return { worksheetId: m ? m[1]! : null };
}

export function navigate(worksheetId: string | null): void {
  location.hash = worksheetId ? `#/w/${worksheetId}` : "#/";
}

export function App() {
  const [{ worksheetId }, setRoute] = useState(route);
  useEffect(() => {
    const onHash = () => setRoute(route());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return worksheetId ? <WorksheetPage key={worksheetId} id={worksheetId} /> : <Home />;
}
