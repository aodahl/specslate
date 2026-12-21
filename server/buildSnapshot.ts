import { lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuildReview } from "../shared/build.ts";
import type { FeatureSummary, Snapshot, Worksheet } from "../shared/model.ts";
import { gitCommand, revision } from "./autobuild.ts";
import { MANIFEST, defaultExportDir, exportFiles } from "./exporter.ts";

export function publicationDir(ws: Worksheet, snap: Snapshot) {
  if (!Number.isSafeInteger(snap.number) || snap.number < 1 || !/^[a-zA-Z0-9-]+$/.test(snap.id))
    throw new Error("Invalid snapshot identity.");
  for (const item of [...snap.requirements, ...snap.architecture, ...snap.wireframes]) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(item.key)) throw new Error("Invalid document or wireframe key.");
  }
  return /^specs\/[a-z0-9][a-z0-9-]*$/.test(ws.exportDir) ? ws.exportDir : defaultExportDir(ws.title);
}

export function pinTicket(body: string, commit: string) {
  const heading = "## Snapshot files";
  const at = body.lastIndexOf(heading);
  if (at < 0) throw new Error("Missing snapshot references. Refresh the review.");
  const instruction = [
    heading, "",
    `Autospec-Spec-Commit: ${commit}`,
    `Read each path below at this exact revision with \`git show ${commit}:<path>\`, even if the branch has a newer specification.`,
  ].join("\n");
  return body.slice(0, at) + instruction + body.slice(at + heading.length);
}

export function relevantWireframes(snap: Snapshot, docKey: string, keys: string[]) {
  const doc = snap.requirements.find((d) => d.key === docKey);
  if (!doc) return [];
  const stories = doc.requirements.filter((r) => r.criteria.some((c) => keys.includes(`${doc.key}/${c.id}`)));
  return snap.wireframes.filter((wf) =>
    wf.requirementsKey === doc.key && (!wf.covers.length || stories.some((r) => wf.covers.includes(r.id))));
}

/** Link the files that explain this work. The full snapshot is always reachable through the index. */
export function ticketFiles(snap: Snapshot, dir: string, keys: string[]) {
  const docs = new Set(keys.map((key) => key.split("/")[0]));
  const paths = ["README.md"];
  for (const doc of snap.requirements) {
    if (!docs.has(doc.key)) continue;
    paths.push(`requirements/${doc.key}.md`);
    for (const wf of relevantWireframes(snap, doc.key, keys)) paths.push(`wireframes/${wf.key}.html`);
  }
  for (const doc of snap.architecture) {
    if (docs.has(doc.key) || doc.supports.some((key) => docs.has(key))) paths.push(`architecture/${doc.key}.md`);
  }
  return [
    "Read the relevant files below from this snapshot. Requirements and active ADRs govern the work.",
    ...(paths.some((p) => p.endsWith(".html")) ? ["Inspect the linked wireframes and check the implemented UI against the illustrated states and interactions."] : []),
    ...paths.map((p) => `- \`${dir}/${p}\``),
  ];
}

type Publication = Pick<BuildReview, "commit" | "target" | "publication">;
const manifestName = ".autospec.json";
const managedPath = /^(README\.md|(?:requirements|architecture)\/[a-z0-9][a-z0-9-]*\.md|wireframes\/[a-z0-9][a-z0-9-]*\.html)$/;

async function previousPublication(ws: Worksheet, dir: string, commit: string, features: FeatureSummary[]) {
  const git = (...args: string[]) => gitCommand(ws.folder, args);
  const blobs = new Map<string, string>();
  for (const entry of (await git("ls-tree", "-rz", commit, "--", dir)).split("\0")) {
    if (!entry) continue;
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    const oid = /^100644 blob ([a-f0-9]+)$/.exec(entry.slice(0, tab))?.[1];
    blobs.set(path.slice(dir.length + 1), oid ?? "");
  }
  const owned = new Set<string>();
  const name = blobs.has(manifestName) ? manifestName : MANIFEST;
  if (!blobs.has(name)) return { blobs, owned, snapshot: null };
  const conflict = new Error(`Refusing to overwrite ${dir}. Check the worksheet identity and edits to published files.`);
  if (!blobs.get(name) || (name === manifestName && blobs.has(MANIFEST))) throw conflict;
  const data = JSON.parse(await git("cat-file", "blob", blobs.get(name)!));
  if (data?.tool !== "autospec" || data.worksheetId !== ws.id || !Number.isSafeInteger(data.snapshot) || !Array.isArray(data.files)) throw conflict;
  owned.add(name);
  // Legacy manual exports had no blob IDs. Only adopt a reproducible export.
  const prior = ws.snapshots.find((s) => s.number === data.snapshot);
  const legacy = name === MANIFEST && prior ? exportFiles(ws, prior, features, dir) : null;
  if (name === MANIFEST && !legacy) throw conflict;
  for (const path of data.files) {
    if (typeof path !== "string" || !managedPath.test(path) || !blobs.get(path)) throw conflict;
    if (legacy) {
      let expected = legacy.get(path);
      if (path === "README.md") expected = expected?.replace(/exported from autospec on [\d-]+/, `exported from autospec on ${data.exportedAt.slice(0, 10)}`);
      if (expected !== await git("cat-file", "blob", blobs.get(path)!)) throw conflict;
    } else if (data.blobs?.[path] !== blobs.get(path)) throw conflict;
    owned.add(path);
  }
  return { blobs, owned, snapshot: { number: Number(data.snapshot), id: legacy ? prior!.id : String(data.snapshotId), legacy: !!legacy } };
}

export async function publicationStatus(ws: Worksheet, snap: Snapshot, target: string, features: FeatureSummary[]) {
  const dir = publicationDir(ws, snap);
  const commit = await revision(ws.folder, target);
  const { snapshot } = await previousPublication(ws, dir, commit, features);
  return { dir, commit, snapshot };
}

/** Build a tree from the reviewed Git revision, never from the user's index or checkout. */
async function snapshotTree(ws: Worksheet, snap: Snapshot, review: Publication, features: FeatureSummary[]) {
  const { title, dir } = review.publication!;
  if (dir !== publicationDir(ws, snap) || title !== ws.title) throw new Error("Publication changed. Refresh the review.");
  const { owned, blobs } = await previousPublication(ws, dir, review.commit, features);
  const files = exportFiles(ws, snap, features, dir, snap.createdAt);
  const temp = await mkdtemp(join(tmpdir(), "autospec-index-"));
  const index = join(temp, "index");
  const git = (args: string[], input?: string) => gitCommand(ws.folder, args, input, index);
  try {
    await git(["read-tree", review.commit]);
    const entries: string[] = [];
    const hashes: Record<string, string> = {};
    const add = async (name: string, content: string) => {
      if (blobs.has(name) && !owned.has(name)) throw new Error(`Refusing to overwrite ${dir}/${name}.`);
      const oid = (await git(["hash-object", "-w", "--stdin"], content)).trim();
      entries.push(`100644 ${oid}\t${dir}/${name}\n`);
      return oid;
    };
    for (const [path, content] of files) hashes[path] = await add(path, content);
    const manifest = {
      tool: "autospec", worksheetId: ws.id, snapshotId: snap.id, snapshot: snap.number, branchId: snap.branchId,
      createdAt: snap.createdAt, implementation: "unverified", files: [...files.keys()].sort(), blobs: hashes,
    };
    await add(manifestName, JSON.stringify(manifest, null, 2) + "\n");
    for (const old of owned) {
      if (!files.has(old) && old !== manifestName) entries.push(`0 ${"0".repeat(review.commit.length)}\t${dir}/${old}\n`);
    }
    await git(["update-index", "--index-info"], entries.join(""));
    const tree = (await git(["write-tree"])).trim();
    const changes = (await git(["diff-tree", "-r", "--no-renames", "--name-only", "-z", review.commit, tree])).split("\0").filter(Boolean);
    const allowed = new Set([...owned, ...files.keys(), manifestName].map((path) => dir + "/" + path));
    if (changes.some((path) => !allowed.has(path))) throw new Error(`Cannot publish ${dir} without changing other files.`);
    return changes.length ? tree : null;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** Journal the candidate SHA before advancing the branch, so an interrupted fast-forward is recoverable. */
export async function publishSnapshot(
  ws: Worksheet, snap: Snapshot, review: Publication, pending: string | undefined, remember: (sha: string) => Promise<void>,
  features: FeatureSummary[] = [],
): Promise<string> {
  const { folder } = ws;
  const { target, commit: base, publication } = review;
  if (!publication?.stable) throw new Error("Refresh this older review to pin the published specification.");
  const head = await revision(folder, target);
  const moved = new Error(`${target} moved since the review. Refresh to inspect the new commit.`);
  if (publication.commit) {
    if (head !== publication.commit) throw moved;
    return head;
  }
  if (head === pending) return head;
  if (head !== base) throw moved;
  const tree = await snapshotTree(ws, snap, review, features);
  if (!tree) return base;
  const git = (...args: string[]) => gitCommand(folder, args);
  const sha = (await git("commit-tree", tree, "-p", base, "-m", `Publish Autospec snapshot ${snap.number} for ${publication.title}`)).trim();
  await remember(sha);
  const ref = `refs/heads/${target}`;
  const checkedOut = (await git("worktree", "list", "--porcelain", "-z")).split("\0").filter((v) => v === `branch ${ref}`);
  if (checkedOut.length) {
    if (checkedOut.length !== 1 || (await git("branch", "--show-current")).trim() !== target)
      throw new Error(`${target} is checked out in another worktree. Submit from that checkout or release the branch first.`);
    let path = folder;
    for (const part of publication.dir.split("/")) {
      path = join(path, part);
      const info = await lstat(path).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err;
      });
      if (info && !info.isDirectory())
        throw new Error(`Cannot publish over an existing path at ${path}.`);
    }
    if ((await git("rev-parse", "HEAD")).trim() !== base || (await git("branch", "--show-current")).trim() !== target) throw moved;
    // Git updates just the published paths and refuses conflicting index or working tree changes.
    await git("merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", sha);
  } else {
    await git("update-ref", "-m", "Publish Autospec snapshot", ref, sha, base);
  }
  if (await revision(folder, target) !== sha) throw moved;
  return sha;
}
