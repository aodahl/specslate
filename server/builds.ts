import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { filingOrder, type BuildReview } from "../shared/build.ts";
import { ancestors, type FeatureSummary, type Snapshot, type Worksheet } from "../shared/model.ts";
import { progress, type Filing } from "./buildProgress.ts";
import { LocalBoard, revision, type BoardTicket } from "./autobuild.ts";
import { pinTicket, publicationDir, publicationStatus, publishSnapshot } from "./buildSnapshot.ts";
import { scope, type Scope } from "./buildReview.ts";

interface Saved {
  review: BuildReview;
  boardId: string;
  boardVersion: string;
  specVersion: string;
  pendingCommit?: string;
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function specVersion(snap: Snapshot) {
  const { export: _export, ...content } = snap;
  return digest(content);
}

function boardVersion(tickets: BoardTicket[], target: string) {
  return digest(tickets.filter((t) => t.target_branch === target).map(({ unresolved_blockers: _, ...t }) => t).sort((a, b) => a.id.localeCompare(b.id)));
}

/** Persist locally outside the repository. Never submit a ticket body supplied by an HTTP client or checkout. */
export class Builds {
  private readonly active = new Set<string>();

  constructor(
    private readonly analyze: (input: Scope) => Promise<BuildReview>,
    private readonly boardFor: (folder: string) => Pick<LocalBoard, "read" | "create"> & Partial<Pick<LocalBoard, "builds">> = (folder) => new LocalBoard(folder),
    private readonly root = join(homedir(), ".autospec", "builds"),
    private readonly features: (ws: Worksheet) => Promise<FeatureSummary[]> = async () => [],
  ) {}

  private dir(ws: Worksheet, snap: Snapshot, target: string) {
    return join(this.root, digest([ws.folder, ws.id, snap.id, target]));
  }

  private async load(dir: string): Promise<Saved | null> {
    try {
      return JSON.parse(await readFile(join(dir, "latest.json"), "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async latest(ws: Worksheet, snap: Snapshot, target: string) {
    return (await this.load(this.dir(ws, snap, target)))?.review ?? null;
  }

  private async save(dir: string, saved: Saved) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temp = join(dir, randomUUID());
    await writeFile(temp, JSON.stringify(saved), { mode: 0o600, flush: true });
    await rename(temp, join(dir, "latest.json"));
  }

  private async exclusive<T>(folder: string, action: () => Promise<T>) {
    if (this.active.has(folder)) throw new Error("Another build review or submission is in progress for this repository.");
    this.active.add(folder);
    try {
      return await action();
    } finally {
      this.active.delete(folder);
    }
  }

  private async filings(ws: Worksheet, snapshots: Snapshot[], target: string) {
    const result: Filing[] = [];
    for (const snapshot of snapshots) {
      const dir = this.dir(ws, snapshot, target);
      const files = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return [];
        throw err;
      });
      const saved: Saved[] = [];
      for (const file of files) {
        if (file !== "latest.json" && !/^[a-f0-9-]{36}\.json$/.test(file)) continue;
        const record: Saved = JSON.parse(await readFile(join(dir, file), "utf8"));
        if (file === "latest.json" || file === record.review.id + ".json") saved.push(record);
      }
      saved.sort((a, b) => b.review.createdAt.localeCompare(a.review.createdAt));
      const seen = new Set<string>();
      for (const { review, boardId } of saved) {
        if (seen.has(review.id)) continue;
        seen.add(review.id);
        for (const ticket of review.tickets) if (ticket.filed) result.push({ review, ticket, boardId, snapshot });
      }
    }
    return result;
  }

  async status(ws: Worksheet, snap: Snapshot, target: string) {
    const status = await publicationStatus(ws, snap, target, await this.features(ws));
    const published = ws.snapshots.filter((s) => s.id === status.snapshot?.id);
    const records = await this.filings(ws, published, target);
    return { ...status, filed: [...new Set(records.map((r) => r.ticket.filed!))] };
  }

  async track(ws: Worksheet, snap: Snapshot, target: string, commit?: string, current?: Awaited<ReturnType<LocalBoard["read"]>>) {
    const head = commit ?? await revision(ws.folder, target);
    const records = await this.filings(ws, ancestors(ws, snap.id), target);
    const board = this.boardFor(ws.folder);
    // Worksheets without local filings require neither a board nor the CLI.
    const data = current ?? (records.length ? await board.read() : { id: "", tickets: [] });
    const ids = new Set(records.filter((r) => r.boardId === data.id).map((r) => r.ticket.filed!));
    const builds = ids.size && board.builds ? await board.builds(data.id, target, ids) : [];
    return progress(ws, snap, target, head, records, data, builds);
  }

  publish(ws: Worksheet, snap: Snapshot, target: string, commit: string) {
    return this.exclusive(ws.folder, async () => {
      const publication = { stable: true, dir: publicationDir(ws, snap), title: ws.title };
      return publishSnapshot(ws, snap, { target, commit, publication }, undefined, async () => {}, await this.features(ws));
    });
  }

  prepare(ws: Worksheet, snap: Snapshot, target: string) {
    return this.exclusive(ws.folder, async () => {
      const commit = await revision(ws.folder, target);
      const board = await this.boardFor(ws.folder).read();
      const evidence = await this.track(ws, snap, target, commit, board);
      const review = await this.analyze(scope(ws, snap, target, commit, board.tickets, evidence));
      const dir = this.dir(ws, snap, target);
      const previous = await this.load(dir);
      if (previous) await writeFile(join(dir, previous.review.id + ".json"), JSON.stringify(previous), { mode: 0o600 });
      await this.save(dir, { review, boardId: board.id, boardVersion: boardVersion(board.tickets, target), specVersion: specVersion(snap) });
      return review;
    });
  }

  submit(ws: Worksheet, snap: Snapshot, target: string, reviewId: string, selected: string[]) {
    return this.exclusive(ws.folder, async () => {
      const dir = this.dir(ws, snap, target);
      const saved = await this.load(dir);
      if (!saved || saved.review.id !== reviewId || saved.specVersion !== specVersion(snap))
        throw new Error("This review changed or expired. Reopen Prepare build.");
      const { review } = saved;
      const order = filingOrder(review.tickets, selected);
      if (!order.length || order.some((t) => !t.filed && !selected.includes(t.key)))
        throw new Error("Select the tickets and all their unfiled prerequisites.");
      const board = this.boardFor(ws.folder);
      const current = await board.read();
      if (current.id !== saved.boardId) throw new Error("The board changed. Prepare a new review.");

      // A create can succeed just before the CLI connection or server dies. Reconcile before any writes.
      const ours = new Set<string>();
      for (const ticket of filingOrder(review.tickets, review.tickets.map((t) => t.key))) {
        const matches = current.tickets.filter((t) => t.body.split("\n").includes(`Autospec-Ref: ${ticket.ref}`));
        const match = matches[0];
        if (matches.length > 1 || (ticket.filed && ticket.filed !== match?.id))
          throw new Error(`Cannot reconcile ${ticket.key}. Check the board for duplicate or missing references.`);
        if (!match) continue;
        if (match.target_branch !== target || ticket.body !== match.body || ticket.title !== match.title ||
            match.status === "closed" || blockers(ticket.key).some((b) => !match.blocked_by.includes(b)))
          throw new Error(`Ticket ${match.id} differs from this review. Check the board and refresh.`);
        ours.add(match.id);
        if (!ticket.filed) {
          ticket.filed = match.id;
          await this.save(dir, saved);
        }
      }
      if (boardVersion(current.tickets.filter((t) => !ours.has(t.id)), target) !== saved.boardVersion)
        throw new Error("Tickets on this target changed. Prepare a fresh review before filing.");
      function blockers(key: string) {
        const t = review.tickets.find((t) => t.key === key)!;
        return [...t.blockers, ...t.dependsOn.map((dep) => {
          const id = review.tickets.find((t) => t.key === dep)?.filed;
          if (!id) throw new Error(`Missing prerequisite ${dep}.`);
          return id;
        })];
      }
      if (order.every((ticket) => ticket.filed)) return review;
      const published = await publishSnapshot(ws, snap, review, saved.pendingCommit, async (sha) => {
        saved.pendingCommit = sha;
        await this.save(dir, saved);
      }, await this.features(ws));
      if (!review.publication!.commit) {
        for (const ticket of review.tickets) ticket.body = pinTicket(ticket.body, published);
        review.publication!.commit = published;
      }
      delete saved.pendingCommit;
      await this.save(dir, saved);
      for (const ticket of order) {
        if (ticket.filed) continue;
        if (await revision(ws.folder, target) !== published)
          throw new Error(`${target} moved since the review. Refresh to inspect the new commit.`);
        const result = await board.create(saved.boardId, target, ticket.title, ticket.body, blockers(ticket.key));
        ticket.filed = result.id;
        await this.save(dir, saved);
      }
      return review;
    });
  }
}
