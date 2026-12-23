import { ticketLines } from "./ticketMarkers.ts";
import type { BuildProgress, BuildReview, BuildTicket, TrackedBuild, TrackedTicket } from "../shared/build.ts";
import type { Snapshot, Worksheet } from "../shared/model.ts";
import { gitCommand, type BoardBuild, type BoardTicket } from "./autobuild.ts";
import { items, version } from "./buildReview.ts";
import { relevantWireframes } from "./buildSnapshot.ts";

export interface Filing {
  review: BuildReview;
  ticket: BuildTicket;
  snapshot: Snapshot;
  boardId: string;
}

// A merge can introduce a second SHA. Keep both, even when the integration needs another check.
async function inspect(folder: string, base: string, target: string, build: BoardBuild): Promise<TrackedBuild> {
  const result: TrackedBuild = { ...build };
  if (build.status !== "merged") return result;
  const landed = build.merge_approved_sha ?? build.head_sha;
  const warn = (warning: string) => ({ ...result, warning });
  if (!landed) return warn("Autobuild did not identify the merged commit.");
  const git = (...args: string[]) => gitCommand(folder, args);
  const contains = async (tip: string, sha: string) => tip === sha || (await git("merge-base", tip, sha)).trim() === sha;
  const changed = async (from: string, to: string) => (await git("diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", from, to, "--"))
    .split("\0").filter(Boolean);
  try {
    if (!await contains(target, landed)) return warn("The merged revision is absent from this target.");
    result.landed = landed;
    const receipt = build.receipt;
    if (!receipt || !receipt.clean || !receipt.passed || !receipt.commands.length ||
        receipt.commands.some((c) => c.exit_code !== 0) || build.verify_status !== "passed")
      return warn("No clean, passing build checks for this merge.");
    if (receipt.commit_sha !== build.verify_sha || !await contains(landed, receipt.commit_sha) ||
        (await git("rev-parse", receipt.commit_sha + "^{tree}")).trim() !== receipt.tree_sha)
      return warn("Verification does not match the merged history.");
    if (!await contains(receipt.commit_sha, base)) return warn("The checked revision does not include the published specification.");
    // Conservative approximation of the implementation footprint, including deletions and renames.
    const paths = new Set((await changed(base, receipt.commit_sha)).filter((p) => !p.startsWith("specs/") && !p.startsWith(".specslate/")));
    if (!paths.size) return warn("No implementation changes found since publication.");
    if (receipt.commit_sha !== target && (await changed(receipt.commit_sha, target)).some((p) => paths.has(p)))
      return warn("Files changed since verification, possibly through a revert.");
  } catch {
    return warn("Git could not confirm the build history on this target.");
  }
  return result;
}

function wireframes(snapshot: Snapshot, key: string) {
  return JSON.stringify(relevantWireframes(snapshot, key.split("/")[0]!, [key]));
}

export async function progress(
  ws: Worksheet, snap: Snapshot, target: string, commit: string, filings: Filing[],
  board: { id: string; tickets: BoardTicket[] }, builds: BoardBuild[],
): Promise<BuildProgress> {
  const current = items(snap);
  const tickets: TrackedTicket[] = [];
  const owners = new Map<string, { ticket: TrackedTicket; reason?: string }>();
  // Nearest design first, most recent review first within each design.
  for (const { review, ticket, snapshot, boardId } of filings) {
    const id = ticket.filed!;
    const matches = board.tickets.filter((t) => t.id === id && t.target_branch === target);
    const live = matches.length === 1 && boardId === board.id ? matches[0] : undefined;
    const keys = review.checks.filter((c) => c.owner === ticket.key).map((c) => c.key);
    const row: TrackedTicket = {
      id, snapshot: snapshot.number, specCommit: review.publication?.commit, title: live?.title ?? ticket.title,
      status: live?.status ?? "missing", dependencies: live?.blocked_by ?? [], blockedBy: live?.unresolved_blockers ?? [],
      builds: [], state: "recheck", keys,
    };
    if (!live) row.reason = "Ticket missing, retargeted or board replaced.";
    else if (live.body !== ticket.body || live.title !== ticket.title) row.reason = "Ticket content changed after filing.";
    else {
      const attempts = builds.filter((b) => b.ticket_id === id && b.target_branch === target)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      for (const build of attempts) row.builds.push(await inspect(ws.folder, row.specCommit ?? review.commit, commit, build));
      const latest = row.builds[0];
      if (latest?.status === "merged") {
        if (latest.warning) row.reason = latest.warning;
        else if (live.status !== "done") row.reason = "Ticket and merge status disagree.";
        else row.state = "landed";
      } else if (live.status === "done" || live.status === "closed") row.reason = "Ticket ended without a confirmed merge.";
      else if (latest?.status === "aborted") row.reason = "The latest build was aborted.";
      else if (latest || live.status === "in_progress") row.state = "active";
      else row.state = "planned";
    }
    tickets.push(row);
    for (const key of keys) {
      if (!current.has(key) || owners.has(key)) continue;
      const marker = `Specslate-Owns: ${ws.id}/${key} ${version(current, key)}`;
      const reason = !ticketLines(ticket.body).includes(marker) || wireframes(snapshot, key) !== wireframes(snap, key)
        ? "The specification or its constraints changed after filing." : row.reason;
      owners.set(key, { ticket: row, reason });
    }
  }
  return {
    target, commit, snapshot: snap.number, checkedAt: new Date().toISOString(), tickets,
    criteria: [...current.values()].map(({ key, text, story }) => {
      const owner = owners.get(key);
      return {
        key, text, kind: story ? "criterion" : "decision", version: version(current, key),
        state: owner?.reason ? "recheck" : owner?.ticket.state ?? "unknown",
        ticket: owner?.ticket.id, reason: owner?.reason,
      };
    }),
  };
}
