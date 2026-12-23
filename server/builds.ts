import { ticketLines } from "./ticketMarkers.ts";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "./database.ts";
import { filingOrder, pinTicket, type BuildReview, type BuildSource, type Discussion } from "../shared/build.ts";
import { ancestors, type FeatureSummary, type Snapshot, type Worksheet } from "../shared/model.ts";
import { progress, type Filing } from "./buildProgress.ts";
import { LocalBoard, revision, type BoardTicket } from "./autobuild.ts";
import { publicationDir, publicationStatus, publishSnapshot } from "./buildSnapshot.ts";
import { checkTicketProse, ticketDescription, scope, type Scope } from "./buildReview.ts";

export interface Saved {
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

type ReviewKey = [worksheet: string, snapshot: string, target: string];

export class ReviewStore {
  constructor(private readonly db: DatabaseSync) {}

  latest(key: ReviewKey): Saved | null {
    const row = this.db.prepare("SELECT data FROM reviews WHERE worksheet=? AND snapshot=? AND target=? AND slot='latest'").get(...key);
    return row ? JSON.parse(String(row.data)) : null;
  }

  history(key: ReviewKey): Saved[] {
    return this.db.prepare("SELECT data FROM reviews WHERE worksheet=? AND snapshot=? AND target=?").all(...key)
      .map(row => JSON.parse(String(row.data)));
  }

  save(key: ReviewKey, saved: Saved) {
    transaction(this.db, () => {
      const previous = this.latest(key);
      const put = this.db.prepare("INSERT OR REPLACE INTO reviews VALUES (?,?,?,?,?)");
      if (previous && previous.review.id !== saved.review.id)
        put.run(...key, previous.review.id, JSON.stringify(previous));
      put.run(...key, "latest", JSON.stringify(saved));
    });
  }
}

export class Builds {
  private readonly active = new Set<string>();

  constructor(
    private readonly analyze: (input: Scope) => Promise<BuildReview>,
    private readonly boardFor: (folder: string) => Pick<LocalBoard, "read" | "create"> & Partial<Pick<LocalBoard, "builds" | "discussion" | "revise">> = (folder) => new LocalBoard(folder),
    private readonly reviews: ReviewStore,
    private readonly features: (ws: Worksheet) => Promise<FeatureSummary[]> = async () => [],
  ) {}

  async latest(ws: Worksheet, snap: Snapshot, target: string) {
    return this.reviews.latest([ws.id, snap.id, target])?.review ?? null;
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
      const saved = this.reviews.history([ws.id, snapshot.id, target]);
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
    const history = await this.filings(ws, ancestors(ws, snap.id), target);
    // Follow the newest filing of each ID. Its previous receipt remains available on the old snapshot.
    const seen = new Set<string>();
    const records = history.filter(({ ticket, boardId }) => {
      const key = JSON.stringify([boardId, ticket.filed]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const board = this.boardFor(ws.folder);
    // Worksheets without local filings require neither a board nor the CLI.
    const data = current ?? (records.length ? await board.read() : { id: "", tickets: [] });
    const ids = new Set(records.filter((r) => r.boardId === data.id).map((r) => r.ticket.filed!));
    const builds = ids.size && board.builds ? await board.builds(data.id, target, ids) : [];
    return progress(ws, snap, target, head, records, data, builds);
  }

  private async conversation(ws: Worksheet, snap: Snapshot, target: string, ticketId: string, buildId: string) {
    const board = this.boardFor(ws.folder);
    const current = await board.read();
    const live = current.tickets.find((t) => t.id === ticketId && t.target_branch === target);
    if (!live) throw new Error("The source ticket is missing or was retargeted.");
    const filings = await this.filings(ws, ancestors(ws, snap.id), target);
    const record = filings.find((f) => f.boardId === current.id && f.ticket.filed === ticketId &&
      f.ticket.body === live.body && f.ticket.title === live.title);
    if (!record || !board.discussion) throw new Error("This ticket no longer matches the local filing.");
    const read = board.discussion.bind(board, current.id, target, ticketId, buildId);
    return { record, read };
  }

  async discussion(ws: Worksheet, snap: Snapshot, target: string, ticketId: string, buildId: string, limit: number): Promise<Discussion> {
    const { record, read } = await this.conversation(ws, snap, target, ticketId, buildId);
    const { channel, messages } = await read(limit + 1);
    return { channel, snapshot: record.snapshot.number, snapshotId: record.snapshot.id,
      messages: messages.slice(-limit).reverse(), more: messages.length > limit };
  }

  async decision(ws: Worksheet, snap: Snapshot, target: string, ticketId: string, buildId: string, messageId: number) {
    const { record, read } = await this.conversation(ws, snap, target, ticketId, buildId);
    const { channel, slug, messages } = await read(1, messageId - 1);
    const message = messages[0];
    if (message?.id !== messageId) throw new Error("This message is no longer available.");
    const root = message.thread_id && message.thread_id !== messageId
      ? (await read(1, message.thread_id - 1)).messages[0] : undefined;
    const question = root && root.id === message.thread_id && root.channel_id === channel ? root : undefined;
    const source: BuildSource = {
      target, ticketId, buildId, channel, slug, messageId, threadId: message.thread_id,
      author: message.author, createdAt: message.created_at, snapshotId: record.snapshot.id,
      specCommit: record.review.publication?.commit, fingerprint: digest([record.ticket.ref, message, question]),
    };
    const prompt = [question && `Question from ${question.author}\n${question.body}`,
      `Decision from ${message.author}\n${message.body}`].filter(Boolean).join("\n\n");
    return { source, prompt };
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
      const key: ReviewKey = [ws.id, snap.id, target];
      this.reviews.save(key, { review, boardId: board.id, boardVersion: boardVersion(board.tickets, target), specVersion: specVersion(snap) });
      return review;
    });
  }

  submit(ws: Worksheet, snap: Snapshot, target: string, reviewId: string, selected: string[]) {
    return this.exclusive(ws.folder, async () => {
      const key: ReviewKey = [ws.id, snap.id, target];
      const saved = this.reviews.latest(key);
      if (!saved || saved.review.id !== reviewId || saved.specVersion !== specVersion(snap))
        throw new Error("This review changed or expired. Reopen Prepare build.");
      const { review } = saved;
      const order = filingOrder(review.tickets, selected);
      if (!order.length || order.some((t) => !t.filed && !selected.includes(t.key)))
        throw new Error("Select the tickets and all their unfiled prerequisites.");
      const board = this.boardFor(ws.folder);
      const current = await board.read();
      if (current.id !== saved.boardId) throw new Error("The board changed. Prepare a new review.");

      // A create or revision can succeed just before the CLI connection or server dies. Reconcile before any writes.
      const created = new Set<string>();
      const baseline = current.tickets.slice();
      for (const ticket of filingOrder(review.tickets, review.tickets.map((t) => t.key))) {
        const matches = current.tickets.filter((t) => ticketLines(t.body).includes(`Specslate-Ref: ${ticket.ref}`));
        const match = matches[0];
        if (matches.length > 1 || (ticket.filed && ticket.filed !== match?.id))
          throw new Error(`Cannot reconcile ${ticket.key}. Check the board for duplicate or missing references.`);
        if (!match) continue;
        if (match.target_branch !== target || ticket.body !== match.body || ticket.title !== match.title ||
            match.status === "closed" || blockers(ticket.key).some((b) => !match.blocked_by.includes(b)))
          throw new Error(`Ticket ${match.id} differs from this review. Check the board and refresh.`);
        if (ticket.revision) {
          const before = ticket.revision;
          if (match.id !== before.id || match.blocked_by.length !== before.blockedBy.length)
            throw new Error(`Cannot reconcile the revision of ${before.id}.`);
          // Reconstruct the reviewed board for retries, retaining any external status or dependency changes.
          baseline[baseline.indexOf(match)] = { ...match, title: before.title, body: before.body };
        } else created.add(match.id);
        if (!ticket.filed) {
          ticket.filed = match.id;
          this.reviews.save(key, saved);
        }
      }
      if (boardVersion(baseline.filter((t) => !created.has(t.id)), target) !== saved.boardVersion)
        throw new Error("Tickets on this target changed. Prepare a fresh review before filing.");
      function blockers(key: string) {
        const t = review.tickets.find((t) => t.key === key)!;
        return [...new Set([...t.blockers, ...t.dependsOn.map((dep) => {
          const id = review.tickets.find((t) => t.key === dep)?.filed;
          if (!id) throw new Error(`Missing prerequisite ${dep}.`);
          return id;
        })])];
      }
      if (order.every((ticket) => ticket.filed)) return review;
      // Recheck unfiled drafts saved by older versions before publishing anything.
      for (const ticket of order) {
        if (ticket.filed) continue;
        const description = ticketDescription(ticket.body);
        try {
          checkTicketProse(ticket.title, description);
        } catch {
          throw new Error(`Refresh review before filing ${ticket.key}. Its description contains conflicting publication guidance.`);
        }
      }
      const revising = new Set(order.flatMap((t) => !t.filed && t.revision ? [t.revision.id] : []));
      if (revising.size) {
        if (!board.revise || !board.builds) throw new Error("This board cannot safely revise tickets.");
        if ((await board.builds(saved.boardId, target, revising)).length)
          throw new Error("A selected ticket has build history. Refresh before filing.");
      }
      const published = await publishSnapshot(ws, snap, review, saved.pendingCommit, async (sha) => {
        saved.pendingCommit = sha;
        this.reviews.save(key, saved);
      }, await this.features(ws));
      if (!review.publication!.commit) {
        for (const ticket of review.tickets) ticket.body = pinTicket(ticket.body, published);
        review.publication!.commit = published;
      }
      delete saved.pendingCommit;
      this.reviews.save(key, saved);
      for (const ticket of order) {
        if (ticket.filed) continue;
        if (await revision(ws.folder, target) !== published)
          throw new Error(`${target} moved since the review. Refresh to inspect the new commit.`);
        const result = ticket.revision
          ? await board.revise!(saved.boardId, target, ticket.revision, ticket.title, ticket.body)
          : await board.create(saved.boardId, target, ticket.title, ticket.body, blockers(ticket.key));
        ticket.filed = result.id;
        this.reviews.save(key, saved);
      }
      return review;
    });
  }
}
