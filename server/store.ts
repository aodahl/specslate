import { EventEmitter } from "node:events";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { MAIN_BRANCH, type ActivityEvent, type Worksheet, type WorksheetSummary } from "../shared/model.ts";
import { upgrade } from "./branches.ts";

/** Where a project folder keeps its worksheets, relative to the folder. */
export const WORKSHEETS_DIR = ".autospec/worksheets";

/**
 * Worksheets on disk, one JSON file each in their project folder's
 * .autospec/worksheets/, with every change announced so the page can follow
 * along. A folder's worksheets become known when the folder is opened. The
 * server is the only writer: all changes go through `update`, which
 * serializes them per worksheet.
 */
export class WorksheetStore {
  private readonly cache = new Map<string, Worksheet>();
  /** The project folder of each known worksheet, by id. */
  private readonly folders = new Map<string, string>();
  private readonly opened = new Set<string>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly events = new EventEmitter();

  constructor() {
    this.events.setMaxListeners(100);
  }

  /**
   * Makes a folder's worksheets known. Returns the ids of the ones that were
   * new to the store, so the caller can tidy up after a restart.
   */
  async open(folder: string): Promise<string[]> {
    if (this.opened.has(folder)) return [];
    this.opened.add(folder);
    const files = await readdir(dir(folder)).catch(() => [] as string[]);
    const added: string[] = [];
    for (const f of files) {
      const id = f.slice(0, -5);
      if (!f.endsWith(".json") || !isId(id) || this.folders.has(id)) continue;
      this.folders.set(id, folder);
      added.push(id);
    }
    return added;
  }

  /** A folder's worksheets, most recently changed first. */
  async list(folder: string): Promise<WorksheetSummary[]> {
    await this.open(folder);
    const ids = [...this.folders].filter(([, f]) => f === folder).map(([id]) => id);
    const sheets = await Promise.all(ids.map((id) => this.get(id).catch(() => undefined)));
    return sheets
      .filter((s): s is Worksheet => !!s)
      .map((s) => ({
        id: s.id,
        title: s.title,
        folder: s.folder,
        exportDir: s.exportDir,
        updatedAt: s.updatedAt,
        rounds: s.rounds.length,
        snapshots: s.snapshots.length,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async create(title: string, folder: string, exportDir: string): Promise<Worksheet> {
    await this.open(folder);
    await mkdir(dir(folder), { recursive: true });
    const now = new Date().toISOString();
    const ws: Worksheet = {
      id: randomUUID(),
      title,
      folder,
      exportDir,
      createdAt: now,
      updatedAt: now,
      branches: [{ id: MAIN_BRANCH, name: "main", createdAt: now }],
      rounds: [],
      snapshots: [],
    };
    this.folders.set(ws.id, folder);
    await this.save(ws);
    return ws;
  }

  /** The project folder a known worksheet belongs to. */
  folderOf(id: string): string | undefined {
    return this.folders.get(id);
  }

  async get(id: string): Promise<Worksheet> {
    const folder = this.folders.get(id);
    if (!isId(id) || !folder) throw new Error(`No worksheet ${id}`);
    const cached = this.cache.get(id);
    if (cached) return cached;
    const ws = upgrade(JSON.parse(await readFile(file(folder, id), "utf8")));
    // The file's location says which folder it belongs to, wherever the repo was cloned.
    ws.folder = folder;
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

  /** Deletes a worksheet's file, after any change already under way. */
  async remove(id: string): Promise<void> {
    const folder = this.folders.get(id);
    if (!isId(id) || !folder) throw new Error(`No worksheet ${id}`);
    await (this.queues.get(id) ?? Promise.resolve()).catch(() => undefined);
    await rm(file(folder, id), { force: true });
    this.cache.delete(id);
    this.folders.delete(id);
    this.queues.delete(id);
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
    const target = file(ws.folder, ws.id);
    const tmp = `${target}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(ws, null, 2)}\n`);
    await rename(tmp, target);
    this.cache.set(ws.id, ws);
    this.events.emit(`change:${ws.id}`, ws);
  }
}

function isId(id: string): boolean {
  return /^[0-9a-f-]{36}$/.test(id);
}

function dir(folder: string): string {
  return join(folder, ...WORKSHEETS_DIR.split("/"));
}

function file(folder: string, id: string): string {
  return join(dir(folder), `${id}.json`);
}
