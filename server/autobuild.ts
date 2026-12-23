import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TicketRevision } from "../shared/build.ts";
import { parse } from "smol-toml";
import { z } from "zod";
import { isSecretFile, SKIPPED_DIRS, SKIPPED_PATHS } from "./folder.ts";

function command(folder: string, file: string, args: string[], input = "", allowNoMatch = false, index?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ...(index ? { GIT_INDEX_FILE: index } : {}), AB_REPO_ROOT: folder, GIT_NO_REPLACE_OBJECTS: "1" };
    const child = execFile(file, args, { cwd: folder, env, timeout: 30_000, maxBuffer: 32_000_000 }, (err, stdout, stderr) => {
      if (err && !(allowNoMatch && err.code === 1 && !stderr)) {
        const reason = err.code === "ENOENT" && file !== "git"
          ? "Autobuild CLI not found. Put ab 2.x on PATH or set SPECSLATE_AB to its absolute path."
          : stderr.trim().slice(0, 800) || err.message.slice(0, 400);
        reject(new Error(reason));
      } else resolve(stdout);
    });
    child.stdin?.on("error", () => { /* A CLI rejecting arguments may close stdin before reading. */ });
    child.stdin?.end(input);
  });
}

export function gitCommand(folder: string, args: string[], input = "", index?: string) {
  return command(folder, "git", args, input, false, index);
}

const git = (folder: string, ...args: string[]) => gitCommand(folder, args);

export async function targets(folder: string) {
  if ((await git(folder, "rev-parse", "--show-toplevel")).trim() !== folder)
    throw new Error("Open the Git repository root to prepare a build.");
  const branches = (await git(folder, "for-each-ref", "--format=%(refname:strip=2)", "refs/heads/")).trim().split("\n").filter(Boolean);
  if (!branches.length) throw new Error("Make a Git commit before preparing a build.");
  const current = (await git(folder, "branch", "--show-current")).trim();
  return { branches, current: branches.includes(current) ? current : branches[0]! };
}

export async function revision(folder: string, target: string) {
  if (!(await targets(folder)).branches.includes(target)) throw new Error("Choose an existing local Git branch.");
  return (await git(folder, "rev-parse", "--verify", `refs/heads/${target}^{commit}`)).trim();
}

/** Only regular, readable blobs at the selected commit. No checkout, hooks, symlinks or working tree reads. */
export async function gitReader(folder: string, commit: string, exclude?: (path: string) => boolean) {
  const files = new Map<string, string>();
  const listing = await git(folder, "ls-tree", "-rlz", commit);
  for (const row of listing.split("\0")) {
    const match = /^100\d{3} blob ([0-9a-f]+) +(\d+)\t([^\n\r]+)$/.exec(row);
    if (!match || Number(match[2]) > 1_000_000) continue;
    const path = match[3]!;
    if (path.split("/").some((part) => SKIPPED_DIRS.has(part) || isSecretFile(part))) continue;
    if ([...SKIPPED_PATHS].some((dir) => path.startsWith(dir + "/"))) continue;
    if (!exclude?.(path)) files.set(path, match[1]!);
  }
  const paths = [...files.keys()];
  return {
    list(prefix = "", offset = 0) {
      const found = paths.filter((p) => p.startsWith(prefix));
      return { total: found.length, paths: found.slice(offset, offset + 400) };
    },
    async read(path: string, line = 1) {
      const oid = files.get(path);
      if (!oid) throw new Error("Choose a readable path from list_files.");
      const data = await git(folder, "cat-file", "blob", oid);
      if (data.includes("\0")) throw new Error("Binary file.");
      return data.split(/\r?\n/).slice(line - 1, line + 298).map((s, i) => `${line + i}  ${s.slice(0, 1500)}`).join("\n").slice(0, 40_000);
    },
    async search(term: string, prefix = "") {
      const found = paths.filter((p) => p.startsWith(prefix));
      const lines: string[] = [];
      // Limit pathspecs to the same allowlist as read_file, even for literal filenames containing wildcards.
      for (let i = 0; i < Math.min(found.length, 5000) && lines.length < 80; i += 250) {
        const result = await command(folder, "git", ["--literal-pathspecs", "grep", "--no-textconv", "--no-color", "-nIFi", "-e", term, commit, "--", ...found.slice(i, i + 250)], "", true);
        for (const line of result.split("\n")) if (line) lines.push(line.slice(commit.length + 1, commit.length + 301));
      }
      return { lines: lines.slice(0, 80), truncated: found.length > 5000 || lines.length >= 80 };
    },
  };
}

const ticket = z.object({
  id: z.string().min(1), title: z.string(), body: z.string(), source: z.literal("local"),
  target_branch: z.string(), status: z.enum(["triage", "icebox", "ready", "in_progress", "done", "closed"]),
  blocked_by: z.array(z.string()), unresolved_blockers: z.array(z.string()).optional(),
});
export type BoardTicket = z.infer<typeof ticket>;

async function regular(path: string) {
  const info = await lstat(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
  if (info && !info.isFile()) throw new Error(`Expected a regular file at ${path}.`);
  return info;
}

/** Check config before calling the CLI. An external adapter can itself run a command, even when listing tickets. */
export class LocalBoard {
  constructor(readonly folder: string, private readonly binary = process.env.SPECSLATE_AB || "ab") {}

  private async run(args: string[], body?: string) {
    return JSON.parse(await command(this.folder, this.binary, ["--json", "ticket", ...args], body)) as unknown;
  }

  private async check() {
    const dir = join(this.folder, ".autobuild");
    const setup = "Initialize a local Autobuild 2.x board at the repository root with ab init first.";
    if (!(await lstat(dir).catch(() => null))?.isDirectory()) throw new Error(setup);
    const db = await regular(join(dir, "board.db"));
    const shared = join(this.folder, "autobuild.toml");
    const personal = join(dir, "autobuild.toml");
    const configs = [];
    for (const path of [shared, personal]) if (await regular(path)) configs.push(path);
    if (!db || configs.length !== 1) throw new Error(setup);
    const local = join(dir, "local.toml");
    if (await regular(local)) configs.push(local);
    for (const path of configs) {
      const config = parse(await readFile(path, "utf8"));
      const result = z.object({ tickets: z.object({ source: z.literal("local").optional() }).optional() }).safeParse(config);
      if (!result.success) throw new Error("Only local Autobuild boards are supported. Check tickets.source in your Autobuild configuration.");
    }
    if (!/^ab 2\./.test(await command(this.folder, this.binary, ["--version"]))) throw new Error("Specslate requires Autobuild 2.x.");
    const validation = await this.run(["validate"]);
    if (!z.object({ ok: z.literal(true), source: z.literal("local") }).safeParse(validation).success)
      throw new Error("Autobuild could not validate a local ticket board.");
    return `${db.dev}:${db.ino}`;
  }

  async read() {
    const id = await this.check();
    const { tickets } = z.object({ tickets: z.array(ticket) }).parse(await this.run(["list", "--all"]));
    return { id, tickets };
  }

  async builds(boardId: string, target: string, ids: Set<string>): Promise<BoardBuild[]> {
    if (!ids.size) return [];
    if (await this.check() !== boardId) throw new Error("The local Autobuild board changed.");
    const run = async (...args: string[]) => JSON.parse(await command(this.folder, this.binary, ["--json", "build", ...args]));
    const rows = z.array(buildRow).parse(await run("list", "--all"));
    const result: BoardBuild[] = [];
    for (const row of rows) {
      if (row.target_branch !== target || !ids.has(row.ticket_id)) continue;
      if (!row.verify_receipt_id) { result.push(row); continue; }
      const { build, latest_receipt } = buildDetails.parse(await run("show", row.slug));
      if (build.id !== row.id || build.ticket_id !== row.ticket_id || build.target_branch !== target ||
          (latest_receipt && (latest_receipt.build_id !== build.id || latest_receipt.id !== build.verify_receipt_id)))
        throw new Error("Autobuild returned inconsistent build details. Refresh progress.");
      result.push({ ...build, receipt: latest_receipt ?? undefined });
    }
    return result;
  }

  /** Resolve the channel from a live build. Never accept a channel name from the browser. */
  async discussion(boardId: string, target: string, ticketId: string, buildId: string, limit: number, since?: number) {
    if (await this.check() !== boardId) throw new Error("The local board changed.");
    const run = async (...args: string[]) => JSON.parse(await command(this.folder, this.binary, ["--json", ...args]));
    const rows = z.array(buildRow).parse(await run("build", "list", "--all"));
    const match = rows.find((b) => b.id === buildId && b.target_branch === target && b.ticket_id === ticketId);
    if (!match) throw new Error("No matching build for this ticket on the selected target.");
    const { build, channel } = z.object({
      build: buildRow,
      channel: z.object({ id: z.string().min(1).refine((s) => !s.startsWith("-")), build_id: z.string(), kind: z.literal("build") }),
    }).parse(await run("build", "show", match.slug));
    if (channel.build_id !== buildId || build.id !== buildId || build.ticket_id !== ticketId || build.target_branch !== target)
      throw new Error("Autobuild returned a different build channel.");
    const messages = z.array(z.object({
      channel_id: z.literal(channel.id), id: z.number().int().positive(), thread_id: z.number().int().positive().nullable(),
      author: z.string(), body: z.string(), created_at: z.string(),
    })).parse(await run("msg", "read", channel.id, "--limit", String(limit), ...(since === undefined ? [] : ["--since", String(since)])));
    return { messages, channel: channel.id, slug: build.slug };
  }

  async revise(boardId: string, target: string, before: TicketRevision, title: string, body: string) {
    if (await this.check() !== boardId) throw new Error("The local board changed. Refresh the review.");
    const rows = z.array(buildRow).parse(JSON.parse(await command(this.folder, this.binary, ["--json", "build", "list", "--all"])));
    if (rows.some((b) => b.ticket_id === before.id)) throw new Error(`${before.id} has build history. Review it in Autobuild.`);
    const sameMetadata = (t: BoardTicket) => t.id === before.id && t.target_branch === target &&
      t.status === before.status && t.blocked_by.length === before.blockedBy.length && before.blockedBy.every((id) => t.blocked_by.includes(id));
    // The CLI has no conditional update. Recheck immediately and only write title and body.
    const { ticket: live } = z.object({ ticket }).parse(await this.run(["show", "--", before.id]));
    if (!sameMetadata(live) || live.body !== before.body || live.title !== before.title)
      throw new Error(`${before.id} changed since review. Refresh before revising it.`);
    const updated = ticket.parse(await this.run(["update", "--title=" + title, "--body", "-", "--", before.id], body));
    if (!sameMetadata(updated) || updated.title !== title || updated.body !== body)
      throw new Error(`Check ${before.id} in Autobuild. The update differs from the review.`);
    return updated;
  }

  async create(boardId: string, target: string, title: string, body: string, blockers: string[]) {
    if (await this.check() !== boardId) throw new Error("The local board changed. Prepare a new review.");
    const result = ticket.parse(await this.run([
      "create", "--status", "triage", "--target", target, "--body", "-",
      ...blockers.flatMap((id) => ["--blocked-by", id]), "--", title,
    ], body));
    if (result.status !== "triage" || result.target_branch !== target || result.body !== body ||
        blockers.some((id) => !result.blocked_by.includes(id))) throw new Error(`Check ${result.id} on the board. Its contents differ from the review.`);
    return result;
  }
}

const sha = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const buildRow = z.object({
  id: z.string(), slug: z.string().min(1).refine((s) => !s.startsWith("-")), ticket_id: z.string(), target_branch: z.string(),
  status: z.string(), stage: z.string(), summary: z.string().nullish().transform((s) => s ?? ""),
  blocked_reason: z.string().nullable(), created_at: z.string(), pr_url: z.string().nullable(),
  head_sha: sha.nullable(), merge_approved_sha: sha.nullable(), verify_sha: sha.nullable(),
  verify_status: z.string(), verify_receipt_id: z.string().nullable(),
});
const buildDetails = z.object({
  build: buildRow,
  latest_receipt: z.object({
    id: z.string(), build_id: z.string(), commit_sha: sha, tree_sha: sha,
    clean: z.boolean(), passed: z.boolean(), created_at: z.string(),
    commands: z.array(z.object({ cmd: z.string(), exit_code: z.number().nullable(), duration_ms: z.number() })),
  }).nullable(),
});

export type BoardBuild = z.infer<typeof buildRow> & { receipt?: NonNullable<z.infer<typeof buildDetails>["latest_receipt"]> };
