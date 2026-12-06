import { EventEmitter } from "node:events";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ActivityEvent, Worksheet, WorksheetSummary } from "../shared/model.ts";

/**
 * Worksheets on disk, one JSON file each, with every change announced so the
 * page can follow along. The server is the only writer: all changes go
 * through `update`, which serializes them per worksheet.
 */
export class WorksheetStore {
  private readonly cache = new Map<string, Worksheet>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly events = new EventEmitter();

  constructor(private readonly dir: string) {
    this.events.setMaxListeners(100);
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }

  async list(): Promise<WorksheetSummary[]> {
    const files = (await readdir(this.dir)).filter((f) => f.endsWith(".json"));
    const sheets = await Promise.all(files.map((f) => this.get(f.slice(0, -5)).catch(() => undefined)));
    return sheets
      .filter((s): s is Worksheet => !!s)
      .map((s) => ({
        id: s.id,
        title: s.title,
        folder: s.folder,
        updatedAt: s.updatedAt,
        rounds: s.rounds.length,
        snapshots: s.snapshots.length,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async create(title: string, folder: string, exportDir: string): Promise<Worksheet> {
    const now = new Date().toISOString();
    const ws: Worksheet = {
      id: randomUUID(),
      title,
      folder,
      exportDir,
      createdAt: now,
      updatedAt: now,
      rounds: [],
      snapshots: [],
      positions: {},
    };
    await this.save(ws);
    return ws;
  }

  async get(id: string): Promise<Worksheet> {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error(`No worksheet ${id}`);
    const cached = this.cache.get(id);
    if (cached) return cached;
    const ws = JSON.parse(await readFile(this.file(id), "utf8")) as Worksheet;
    this.cache.set(id, ws);
    return ws;
  }

  /** Applies a change to a worksheet, saves it and tells everyone following it. */
  async update<T>(id: string, change: (ws: Worksheet) => T): Promise<T> {
    const previous = this.queues.get(id) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(async () => {
      const ws = structuredClone(await this.get(id));
      const result = change(ws);
      ws.updatedAt = new Date().toISOString();
      await this.save(ws);
      return result;
    });
    this.queues.set(id, next);
    return next;
  }

  /** Follows a worksheet: called with each saved version and each line of agent activity. */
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

  private async save(ws: Worksheet): Promise<void> {
    const tmp = `${this.file(ws.id)}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(ws, null, 2));
    await rename(tmp, this.file(ws.id));
    this.cache.set(ws.id, ws);
    this.events.emit(`change:${ws.id}`, ws);
  }

  private file(id: string): string {
    return join(this.dir, `${id}.json`);
  }
}
