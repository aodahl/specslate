import { useEffect, useState, type FormEvent } from "react";
import type { WorksheetSummary } from "../../shared/model.ts";
import { api, type FolderChoice } from "./api.ts";
import { navigate } from "./App.tsx";

const EXAMPLE =
  "A web app where a small team plans weekly meals together: anyone can suggest recipes, the team votes, and the app builds one shared shopping list from the winning recipes.";

/** The start page: a new worksheet from a prompt, and the saved worksheets. */
export function Home() {
  const [sheets, setSheets] = useState<WorksheetSummary[] | null>(null);
  const [prompt, setPrompt] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.config().then((c) => setFolder((f) => f || c.defaultFolder), (e: Error) => setError(e.message));
    api.list().then(setSheets, (e: Error) => setError(e.message));
  }, []);

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { worksheet } = await api.create(prompt, folder);
      navigate(worksheet.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="home">
      <header className="home-header">
        <h1>Autospec</h1>
        <p>Describe a feature or a whole product. The agent reads your project folder, asks what it needs to know, then writes requirements, architecture decisions and wireframes, and draws each step on a worksheet.</p>
      </header>

      <form className="card new-sheet" onSubmit={start}>
        <label htmlFor="prompt">What do you want to build?</label>
        <textarea
          id="prompt"
          rows={6}
          value={prompt}
          placeholder={EXAMPLE}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && prompt.trim() && folder.trim()) void start(e);
          }}
        />
        <div className="row">
          <label htmlFor="folder" className="inline">
            Project folder
          </label>
          <FolderPicker value={folder} onChange={setFolder} />
          <span className="grow" />
          {!prompt && (
            <button type="button" className="secondary" onClick={() => setPrompt(EXAMPLE)}>
              Use the example
            </button>
          )}
          <button type="submit" disabled={busy || !prompt.trim() || !folder.trim()}>
            {busy ? "Starting…" : "Start worksheet"}
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </form>

      <section>
        <h2>Worksheets</h2>
        {sheets === null ? (
          <p className="muted">Loading…</p>
        ) : sheets.length === 0 ? (
          <p className="muted">No worksheets yet.</p>
        ) : (
          <ul className="sheet-list">
            {sheets.map((s) => (
              <li key={s.id}>
                <a href={`#/w/${s.id}`}>{s.title}</a>
                <span className="muted">
                  <span title={s.folder}>{baseName(s.folder)}</span> ·{" "}
                  {s.snapshots} snapshot{s.snapshots === 1 ? "" : "s"} · updated {new Date(s.updatedAt).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function baseName(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path;
}

const OTHER = "\u0000other";

/**
 * The worksheet's folder: one of the folders in the server's root folder, or
 * any other folder by its absolute path. The agent reads this folder, its
 * .autospec/rules override the built-in writing rules, and snapshots export into it.
 */
function FolderPicker({ value, onChange }: { value: string; onChange: (path: string) => void }) {
  const [root, setRoot] = useState("");
  const [folders, setFolders] = useState<FolderChoice[] | null>(null);
  const [other, setOther] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.folders().then(
      (r) => {
        setRoot(r.root);
        setFolders(r.folders);
      },
      (e: Error) => {
        setError(e.message);
        setFolders([]);
      },
    );
  }, []);

  // A path that isn't one of the listed folders shows in the path field.
  const listed = !!folders?.some((f) => f.path === value);
  useEffect(() => {
    if (folders && value && !listed) setOther(true);
  }, [folders, value, listed]);

  return (
    <>
      <select
        id="folder"
        value={other ? OTHER : listed ? value : ""}
        disabled={folders === null}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setOther(true);
            onChange("");
          } else {
            setOther(false);
            onChange(e.target.value);
          }
        }}
        title={error ?? `Folders in ${root}. The agent reads this folder, and snapshots export into it.`}
      >
        {folders === null ? (
          <option value="">Loading folders…</option>
        ) : (
          <>
            <option value="" disabled>
              {folders.length ? `Choose a folder in ${root}` : error ? "Couldn't list folders" : `No folders in ${root}`}
            </option>
            {folders.map((f) => (
              <option key={f.path} value={f.path}>
                {f.name}
              </option>
            ))}
            <option value={OTHER}>Other folder…</option>
          </>
        )}
      </select>
      {other && (
        <input
          className="folder-path"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="/absolute/path/to/folder"
          aria-label="Folder path"
          autoFocus
        />
      )}
    </>
  );
}
