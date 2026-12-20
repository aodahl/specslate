import { ThemeSelector } from "./ThemeSelector.tsx";
import { useEffect, useState, type FormEvent } from "react";
import type { WorksheetSummary } from "../../shared/model.ts";
import { api, type FolderChoice } from "./api.ts";
import { navigate } from "./App.tsx";
import { slug } from "../../shared/slug.ts";

const EXAMPLE =
  "A web app where a small team plans weekly meals together: anyone can suggest recipes, the team votes, and the app builds one shared shopping list from the winning recipes.";

const LAST_FOLDER = "autospec.folder";

/**
 * The start page, folder first: choose a project folder, then see its
 * worksheets (saved in the folder's .autospec/worksheets) or start a new one in it.
 */
export function Home({ folder: routeFolder }: { folder: string }) {
  const [folder, setFolder] = useState(routeFolder);
  const [sheets, setSheets] = useState<WorksheetSummary[] | null>(null);
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Without a folder in the address, start from the last one used, or the server's default.
  useEffect(() => {
    if (routeFolder) return setFolder(routeFolder);
    const last = localStorage.getItem(LAST_FOLDER);
    if (last) return choose(last);
    api.config().then((c) => c.defaultFolder && choose(c.defaultFolder), (e: Error) => setError(e.message));
  }, [routeFolder]);

  useEffect(() => {
    setSheets(null);
    setListError(null);
    if (!folder) return;
    let current = true;
    api.list(folder).then(
      (list) => current && setSheets(list),
      (e: Error) => current && setListError(e.message),
    );
    return () => void (current = false);
  }, [folder]);

  function choose(path: string) {
    setFolder(path);
    if (path) localStorage.setItem(LAST_FOLDER, path);
    navigate(null, path);
  }

  function askDelete(id: string | null) {
    setConfirming(id);
    setDeleteError(null);
  }

  async function remove(s: WorksheetSummary) {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.remove(s);
      setSheets((list) => list && list.filter((x) => x.id !== s.id));
      setConfirming(null);
    } catch (err) {
      setDeleteError((err as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { worksheet } = await api.create(prompt, folder, name);
      navigate(worksheet);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="home">
      <header className="home-header">
        <div className="row"><h1 className="grow">Autospec</h1><ThemeSelector /></div>
        <p>Describe a feature or a whole product. The agent reads your project folder, asks what it needs to know, then writes requirements, architecture decisions and wireframes, and draws each step on a worksheet.</p>
      </header>

      <div className="card row folder-row">
        <label htmlFor="folder" className="inline">
          Project folder
        </label>
        <FolderPicker value={folder} onChange={choose} />
      </div>

      {folder && (
        <>
          <section>
            <h2>
              Features in <span title={folder}>{baseName(folder)}</span>
            </h2>
            {listError ? (
              <p className="error">{listError}</p>
            ) : sheets === null ? (
              <p className="muted">Loading…</p>
            ) : sheets.length === 0 ? (
              <p className="muted">No features in this folder yet. Each one is saved as a worksheet in .autospec/worksheets/.</p>
            ) : (
              <ul className="sheet-list">
                {sheets.map((s) => (
                  <li key={s.id} className={confirming === s.id ? "confirming" : undefined}>
                    {confirming === s.id ? (
                      <div className="confirm-delete" role="alertdialog" aria-label={`Delete ${s.title}?`}>
                        <p>
                          Delete <b>{s.title}</b>? Its {s.rounds} round{s.rounds === 1 ? "" : "s"} and {s.snapshots} snapshot{s.snapshots === 1 ? "" : "s"} will be gone for good. Files you published or exported stay where they are.
                        </p>
                        {deleteError && <p className="error">{deleteError}</p>}
                        <div className="row">
                          <button className="danger small" disabled={deleting} onClick={() => remove(s)} autoFocus>
                            {deleting ? "Deleting…" : "Delete feature"}
                          </button>
                          <button className="secondary small" disabled={deleting} onClick={() => askDelete(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <a href={`#/w/${s.id}?folder=${encodeURIComponent(s.folder)}`}>{s.title}</a>
                        <span className="sheet-meta">
                          <span className="muted">
                            {s.snapshots} snapshot{s.snapshots === 1 ? "" : "s"} · updated {new Date(s.updatedAt).toLocaleString()}
                          </span>
                          <button className="secondary small" onClick={() => askDelete(s.id)} aria-label={`Delete ${s.title}`} title="Delete this feature">
                            Delete
                          </button>
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {!listError && (
            <form className="card new-sheet" onSubmit={start}>
              <div className="row">
                <label htmlFor="feature-name" className="inline">
                  New feature
                </label>
                <input
                  id="feature-name"
                  className="feature-name"
                  value={name}
                  maxLength={120}
                  placeholder="Feature name, e.g. Shared shopping list"
                  onChange={(e) => setName(e.target.value)}
                />
                {name.trim() && <span className="muted small-text">Publishes to specs/{slug(name)}</span>}
              </div>
              <label htmlFor="prompt">What should it do?</label>
              <textarea
                id="prompt"
                rows={6}
                value={prompt}
                placeholder={EXAMPLE}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && prompt.trim() && name.trim()) void start(e);
                }}
              />
              <div className="row">
                <span className="grow" />
                {!prompt && (
                  <button type="button" className="secondary" onClick={() => setPrompt(EXAMPLE)}>
                    Use the example
                  </button>
                )}
                <button type="submit" disabled={busy || !prompt.trim() || !name.trim()}>
                  {busy ? "Starting…" : "Start feature"}
                </button>
              </div>
              {error && <p className="error">{error}</p>}
            </form>
          )}
        </>
      )}
      {!folder && error && <p className="error">{error}</p>}
    </div>
  );
}

export function baseName(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path;
}

const OTHER = "\u0000other";
const NEW = "\u0000new";

/**
 * The worksheet's folder: one of the folders in the server's root folder, or
 * any other folder by its absolute path, or a new empty folder made in the root. The agent reads this folder, its
 * .autospec/rules override the built-in writing rules, and snapshots export into it.
 */
function FolderPicker({ value, onChange }: { value: string; onChange: (path: string) => void }) {
  const [root, setRoot] = useState("");
  const [folders, setFolders] = useState<FolderChoice[] | null>(null);
  const [other, setOther] = useState(false);
  const [making, setMaking] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [makeError, setMakeError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function make() {
    if (!newName.trim() || busy) return;
    setBusy(true);
    setMakeError(null);
    try {
      const made = await api.createFolder(newName);
      setFolders((fs) => [...(fs ?? []).filter((f) => f.path !== made.path), made].sort((a, b) => a.name.localeCompare(b.name)));
      setMaking(false);
      setOther(false);
      setNewName("");
      onChange(made.path);
    } catch (e) {
      setMakeError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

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
        value={making ? NEW : other ? OTHER : listed ? value : ""}
        disabled={folders === null}
        onChange={(e) => {
          setMaking(e.target.value === NEW);
          setMakeError(null);
          if (e.target.value === NEW) setOther(false);
          else if (e.target.value === OTHER) setOther(true);
          else {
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
            {!error && <option value={NEW}>New folder…</option>}
          </>
        )}
      </select>
      {making && (
        <form
          className="new-folder"
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <input
            className="folder-path"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setMaking(false)}
            placeholder={`New folder in ${root}`}
            aria-label="New folder name"
            maxLength={80}
            autoFocus
          />
          <button type="submit" disabled={!newName.trim() || busy}>
            {busy ? "Creating…" : "Create"}
          </button>
          <button type="button" className="secondary" onClick={() => setMaking(false)}>
            Cancel
          </button>
          {makeError && <p className="error">{makeError}</p>}
        </form>
      )}
      {!making && other && (
        <input
          key={value}
          className="folder-path"
          defaultValue={value}
          onBlur={(e) => e.target.value.trim() !== value && onChange(e.target.value.trim())}
          onKeyDown={(e) => e.key === "Enter" && onChange(e.currentTarget.value.trim())}
          placeholder="/absolute/path/to/folder, then Enter"
          aria-label="Folder path"
          autoFocus={!value}
        />
      )}
    </>
  );
}
