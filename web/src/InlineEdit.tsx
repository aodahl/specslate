import { createContext, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { textFields } from "../../shared/manual.ts";
import type { Branch, Snapshot, Worksheet } from "../../shared/model.ts";
import { api } from "./api.ts";

export interface FieldSession {
  branch: Branch;
  field: string;
}

interface Editing {
  ws: Worksheet;
  snapshot: Snapshot;
  docKey: string;
  fields: Map<string, ReturnType<typeof textFields>[number]>;
  session?: FieldSession;
  start: (id: string) => void;
  switchField: RefObject<((field: string) => void) | null>;
  finish: (next?: FieldSession) => void;
  pending: (value: boolean) => void;
}

export const EditingContext = createContext<Editing | null>(null);

export function Editable({ id, children }: { id?: string; children: ReactNode }) {
  const edit = useContext(EditingContext);
  const field = id && edit?.fields.get(id);
  if (!edit || !field) return <>{children}</>;
  if (edit.session?.field === id) {
    return <FieldEditor key={id} edit={edit} session={edit.session} />;
  }
  const label = "Edit " + field.label;
  return <span className="editable-text">
    {children}
    <button type="button" className="edit-pencil" aria-label={label} title={label}
      onClick={e => {
        // A title lives in a details summary. Editing it shouldn't toggle the section.
        e.preventDefault();
        e.stopPropagation();
        edit.start(field.id);
      }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m15 5 4 4M4 16 17 3a2.83 2.83 0 0 1 4 4L8 20l-5 1z" />
      </svg>
    </button>
  </span>;
}

function FieldEditor({ edit, session }: { edit: Editing; session: FieldSession }) {
  const { branch, field } = session;
  const { ws, snapshot, docKey, fields, finish, pending } = edit;
  const original = fields.get(field)!;
  const edits = branch.workingDraft?.edits ?? [];
  const rest = edits.filter(e => e.key !== docKey || e.field !== field);
  const initial = edits.find(e => e.key === docKey && e.field === field)?.value ?? original.value;
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  // Only a response to our own save may advance the revision. The worksheet
  // event stream also includes writes from other tabs.
  const state = useRef({
    revision: branch.workingDraft?.revision ?? null, value: initial, saved: initial,
    next: undefined as string | undefined,
    timer: undefined as ReturnType<typeof setTimeout> | undefined, writing: false, closing: false,
  }).current;

  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + 2 + "px";
  }, [value]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (state.writing || state.saved !== state.value) { e.preventDefault(); e.returnValue = true; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  function changes(text: string) {
    return text === original.value ? rest : [...rest, { key: docKey, field, value: text }];
  }
  async function flush() {
    clearTimeout(state.timer);
    if (state.writing) return;
    state.writing = true;
    setError("");
    try {
      while (state.value !== state.saved) {
        const text = state.value;
        const result = await api.draft(ws, {
          action: "save", branchId: branch.id, baseSnapshotId: snapshot.id, revision: state.revision,
          edits: changes(text),
        });
        state.revision = result.revision;
        state.saved = text;
      }
      setSaving(false);
      pending(false);
      if (state.closing) {
        // A rapid switch may beat the worksheet event carrying this save.
        // Open the next field against the revision we just acknowledged.
        const workingDraft = state.revision ? {
          baseSnapshotId: snapshot.id, revision: state.revision, updatedAt: new Date().toISOString(),
          edits: changes(state.saved),
        } : undefined;
        finish(state.next ? { branch: { ...branch, workingDraft }, field: state.next } : undefined);
      }
    } catch (e) {
      setError((e as Error).message);
      state.closing = false;
      setClosing(false);
    } finally {
      state.writing = false;
    }
  }
  function update(text: string) {
    state.value = text;
    setValue(text);
    setSaving(true);
    pending(true);
    setError("");
    clearTimeout(state.timer);
    state.timer = setTimeout(flush, 350);
  }
  useImperativeHandle(edit.switchField, () => next => done(state.value, next));
  function done(text = state.value, next?: string) {
    state.next = next;
    state.value = text;
    setValue(text);
    state.closing = true;
    setClosing(true);
    pending(true);
    void flush();
  }
  return <span className="inline-editor" onClick={e => e.stopPropagation()}>
    <textarea autoFocus ref={input} aria-label={original.label} rows={1} value={value} disabled={closing}
      onChange={e => update(e.target.value)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { e.preventDefault(); done(initial); }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); done(); }
      }} />
    <span className="inline-actions">
      {error ? <span className="error" role="alert">{error}</span> :
        <span className="muted" role="status">{saving ? "Saving…" : value !== initial ? "Saved" : ""}</span>}
      <span className="grow" />
      {value !== original.value && <button className="secondary small" disabled={closing} onClick={() => done(original.value)}>Revert</button>}
      {error ? <button className="secondary small" onClick={() => { pending(false); finish(); }}>Leave without saving</button> :
        <button className="secondary small" disabled={closing} onClick={() => done(initial)}>Cancel</button>}
      <button className="small" disabled={closing} onClick={() => done()}>{error ? "Retry save" : "Done"}</button>
    </span>
  </span>;
}
