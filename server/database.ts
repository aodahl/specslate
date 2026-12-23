import { DatabaseSync } from "node:sqlite";
import { lstatSync, mkdirSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

export function regular(path: string, directory = false): boolean {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return false;
  if (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
    throw new Error(`Unsafe storage path: ${path}`);
  return true;
}

export function ensureDirectory(path: string) {
  if (!regular(path, true)) mkdirSync(path, { mode: 0o700 });
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const migrations = [`
  CREATE TABLE worksheets (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, folded TEXT UNIQUE NOT NULL,
    exportDir TEXT UNIQUE NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  ) STRICT;
  CREATE INDEX recent ON worksheets(updatedAt DESC);
  CREATE TABLE records (
    worksheet TEXT REFERENCES worksheets(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY(worksheet,kind,id), UNIQUE(worksheet,kind,position)
  ) STRICT;
  CREATE TRIGGER immutable_snapshots BEFORE UPDATE OF data ON records
    WHEN OLD.kind='snapshots' AND OLD.data<>NEW.data
    BEGIN SELECT RAISE(ABORT, 'Snapshots are immutable'); END;
  CREATE TABLE reviews (
    worksheet TEXT, snapshot TEXT, target TEXT, slot TEXT, data TEXT NOT NULL,
    PRIMARY KEY(worksheet,snapshot,target,slot)
  ) STRICT;
`];

export function backup(db: DatabaseSync, dir: string) {
  const dest = join(dir, `backup-${randomUUID()}.db`);
  db.prepare("VACUUM INTO ?").run(dest);
  chmodSync(dest, 0o600);
  const copy = new DatabaseSync(dest, { readOnly: true });
  try {
    if (copy.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
      throw new Error("Backup integrity check failed.");
  } finally { copy.close(); }
  return dest;
}

export function openDatabase(path: string) {
  if (path !== ":memory:") {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) regular(path + suffix);
  }
  const db = new DatabaseSync(path);
  if (path !== ":memory:") chmodSync(path, 0o600);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000");
  const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
  if (version > migrations.length) throw new Error("Database from a newer Specslate. Upgrade the CLI.");
  if (version && version < migrations.length) backup(db, dirname(path));
  for (let i = version; i < migrations.length; i++) {
    transaction(db, () => db.exec(migrations[i] + `; PRAGMA user_version=${i + 1}`));
  }
  return db;
}
