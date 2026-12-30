import type { AgentChoice } from "../shared/agent.ts";
import { EventEmitter } from "node:events";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { MAIN_BRANCH, RoundStatus, type ActivityEvent, type Worksheet, type WorksheetSummary } from "../shared/model.ts";
import { transaction } from "./database.ts";

export class WorksheetStore {
  private readonly events = new EventEmitter();

  constructor(readonly folder: string, readonly db: DatabaseSync) {
    this.events.setMaxListeners(100);
  }

  agentChoice(id: string): unknown {
    const row = this.db.prepare("SELECT data FROM records WHERE worksheet=? AND kind='agent-local'").get(id);
    return row && JSON.parse(String(row.data));
  }

  setAgent(id: string, { provider, model, effort }: AgentChoice) {
    this.db.prepare(`INSERT INTO records VALUES (?, 'agent-local', 'agent', 0, ?)
      ON CONFLICT(worksheet,kind,id) DO UPDATE SET data=excluded.data`)
      .run(id, JSON.stringify({ provider, model, effort }));
    this.refresh(id);
  }

  interrupted(): string[] {
    return this.db.prepare("SELECT DISTINCT worksheet FROM records WHERE kind='rounds' AND json_extract(data,'$.status')=?")
      .all(RoundStatus.Working).map(row => String(row.worksheet));
  }

  async list(): Promise<WorksheetSummary[]> {
    return this.db.prepare(`SELECT id,title,exportDir,updatedAt,
      (SELECT count(*) FROM records WHERE worksheet=w.id AND kind='rounds') AS rounds,
      (SELECT count(*) FROM records WHERE worksheet=w.id AND kind='snapshots') AS snapshots
      FROM worksheets w ORDER BY updatedAt DESC`).all().map(row => ({ ...row, folder: this.folder } as WorksheetSummary));
  }

  async create(title: string, exportDir: string): Promise<Worksheet> {
    const now = new Date().toISOString();
    const ws: Worksheet = {
      id: randomUUID(), title, folder: this.folder, exportDir, createdAt: now, updatedAt: now,
      branches: [{ id: MAIN_BRANCH, name: "main", createdAt: now }], rounds: [], snapshots: [],
    };
    transaction(this.db, () => this.insert(ws));
    this.events.emit(`change:${ws.id}`, ws);
    return ws;
  }

  folderOf(id: string) {
    return this.db.prepare("SELECT 1 FROM worksheets WHERE id=?").get(id) ? this.folder : undefined;
  }

  read(id: string): Worksheet {
    const meta = this.db.prepare("SELECT id,title,exportDir,createdAt,updatedAt FROM worksheets WHERE id=?").get(id);
    if (!meta) throw new Error(`No worksheet ${id}`);
    const records = this.db.prepare("SELECT data FROM records WHERE worksheet=? AND kind=? ORDER BY position");
    const rows = (kind: string) => records.all(id, kind).map(row => JSON.parse(String(row.data)));
    const ws = { ...meta, folder: this.folder, branches: rows("branches"), rounds: rows("rounds"), snapshots: rows("snapshots") } as Worksheet;
    for (const kind of ["branches", "rounds", "snapshots"] as const) {
      const local = new Map(rows(kind + "-local").map(r => [r.id, r]));
      for (const item of ws[kind]) Object.assign(item, local.get(item.id));
    }
    return ws;
  }

  async get(id: string) { return this.read(id); }

  private insert(ws: Worksheet) {
    this.db.prepare("INSERT INTO worksheets VALUES (?,?,?,?,?,?)")
      .run(ws.id, ws.title, ws.title.toLowerCase(), ws.exportDir, ws.createdAt, ws.updatedAt);
    this.writeRecords(ws);
  }

  private writeRecords(ws: Worksheet) {
    // Retrying a failed round can remove it from the middle of the history.
    this.db.prepare("DELETE FROM records WHERE worksheet=? AND kind IN ('rounds','rounds-local') AND id NOT IN (SELECT value FROM json_each(?))")
      .run(ws.id, JSON.stringify(ws.rounds.map(r => r.id)));
    const put = this.db.prepare(`INSERT INTO records VALUES (?,?,?,?,?)
      ON CONFLICT(worksheet,kind,id) DO UPDATE SET data=excluded.data, position=excluded.position WHERE data<>excluded.data OR position<>excluded.position`);
    const save = (kind: string, position: number, data: { id: string }, local: object) => {
      put.run(ws.id, kind, data.id, position, JSON.stringify(data));
      put.run(ws.id, kind + "-local", data.id, position, JSON.stringify({ id: data.id, ...local }));
    };
    ws.branches.forEach(({ sessionId, sessionHost, ...branch }, i) => save("branches", i, branch, { sessionId, sessionHost }));
    ws.rounds.forEach(({ draft, lastInput, costUsd, steps, error, ...round }, i) => save("rounds", i, round, { draft, lastInput, costUsd, steps, error }));
    ws.snapshots.forEach(({ export: publication, ...snap }, i) => save("snapshots", i, snap, { export: publication }));
  }

  /** Synchronous transactions serialize writers. Listeners only see committed changes. */
  async update<T>(id: string, change: (ws: Worksheet) => T): Promise<T> {
    const { ws, result } = transaction(this.db, () => {
      const ws = this.read(id);
      const result = change(ws);
      ws.updatedAt = new Date().toISOString();
      this.db.prepare("UPDATE worksheets SET title=?, folded=?, exportDir=?, updatedAt=? WHERE id=?")
        .run(ws.title, ws.title.toLowerCase(), ws.exportDir, ws.updatedAt, id);
      this.writeRecords(ws);
      return { ws, result };
    });
    this.events.emit(`change:${id}`, ws);
    return result;
  }

  async remove(id: string) {
    if (!this.db.prepare("DELETE FROM worksheets WHERE id=?").run(id).changes) throw new Error(`No worksheet ${id}`);
  }

  /** Refresh connected views after a change to worksheet settings. */
  refresh(id: string) {
    this.events.emit(`change:${id}`, this.read(id));
  }

  subscribe(id: string, onChange: (ws: Worksheet) => void, onActivity: (e: ActivityEvent) => void): () => void {
    const change = `change:${id}`;
    const activity = `activity:${id}`;
    this.events.on(change, onChange);
    this.events.on(activity, onActivity);
    return () => {
      this.events.off(change, onChange);
      this.events.off(activity, onActivity);
    };
  }

  activity(id: string, text: string): void {
    this.events.emit(`activity:${id}`, { at: new Date().toISOString(), text } satisfies ActivityEvent);
  }
}
