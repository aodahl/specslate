import { mkdir, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, posix, sep } from "node:path";
import { relatedName, type FeatureSummary, type RelatedDoc, type Snapshot, type Worksheet } from "../shared/model.ts";
import { architectureMarkdown, requirementsMarkdown } from "../shared/markdown.ts";
import { isInside } from "./folder.ts";
import { slug } from "../shared/slug.ts";

export { slug };

/**
 * Exporting a snapshot: its documents as Markdown and its wireframes as HTML,
 * written into a folder inside the worksheet's folder:
 *
 *   README.md                  what the snapshot holds, with links
 *   requirements/<key>.md
 *   architecture/<key>.md
 *   wireframes/<key>.html
 *   .specslate-export.json      which worksheet wrote the files, and which files
 *
 * Exporting again overwrites those files and removes the ones the snapshot no
 * longer has. Specslate only ever removes files it wrote, and it won't write
 * into a folder that holds anything else unless that is an earlier export of
 * the same worksheet.
 */

export const MANIFEST = ".specslate-export.json";

interface Manifest {
  tool: "specslate";
  worksheetId: string;
  snapshot: number;
  exportedAt: string;
  files: string[];
}

export function defaultExportDir(title: string): string {
  return `specs/${slug(title)}`;
}

/** A tidy export folder relative to the worksheet's folder, or an error saying why it can't be used. */
export function checkExportDir(dir: string): string {
  const trimmed = dir.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!trimmed) throw new Error("Give a folder to export to, such as specs/my-feature.");
  if (isAbsolute(trimmed) || trimmed.startsWith("~")) throw new Error("Give the export folder relative to the worksheet's folder.");
  const clean = normalize(trimmed).split(sep).join("/");
  if (clean === ".") throw new Error("Export into a subfolder, not the worksheet's folder itself.");
  if (clean === ".." || clean.startsWith("../")) throw new Error("The export folder must be inside the worksheet's folder.");
  if (clean.split("/").some((p) => p === ".git" || p === ".specslate" || p === "node_modules")) throw new Error(`Specslate doesn't export into ${clean}.`);
  return clean;
}

/** The files of a snapshot's export, by path relative to the export folder. */
export function exportFiles(ws: Worksheet, snap: Snapshot, features: FeatureSummary[] = [], exportDir = ws.exportDir, snapshotDate?: string): Map<string, string> {
  const files = new Map<string, string>();
  const docPath = new Map<string, string>([
    ...snap.requirements.map((d) => [d.key, `requirements/${d.key}.md`] as const),
    ...snap.architecture.map((d) => [d.key, `architecture/${d.key}.md`] as const),
  ]);
  const titles = new Map([...snap.requirements, ...snap.architecture].map((d) => [d.key, d.title]));
  // From architecture/<key>.md, the other documents are one folder up.
  const link = (key: string) => (docPath.has(key) ? `[${titles.get(key)}](../${docPath.get(key)})` : key);

  // A document in another feature, linked where that feature exports to. Both export folders are relative to the project folder.
  const related = (from: string) => (r: RelatedDoc) => {
    const f = features.find((x) => x.id === r.feature);
    const d = f?.docs.find((x) => x.key === r.key);
    if (!f || !d) return relatedName(r, features);
    const target = posix.join(f.exportDir, d.kind, `${d.key}.md`);
    return `[${relatedName(r, features)}](${posix.relative(posix.dirname(posix.join(exportDir, from)), target)})`;
  };

  for (const d of snap.requirements) files.set(docPath.get(d.key)!, `# ${d.title}\n\n${requirementsMarkdown(d, related(docPath.get(d.key)!))}`);
  for (const d of snap.architecture) files.set(docPath.get(d.key)!, `# ${d.title}\n\n${architectureMarkdown(d, link, related(docPath.get(d.key)!), snap.architecture)}`);
  for (const w of snap.wireframes) files.set(`wireframes/${w.key}.html`, w.html);

  const docTitle = new Map(snap.requirements.map((d) => [d.key, d.title]));
  const section = (heading: string, lines: string[]) => (lines.length ? [`## ${heading}`, "", ...lines, ""] : []);
  files.set(
    "README.md",
    [
      `# ${ws.title}`,
      "",
      snapshotDate
        ? [
            `**Published specification · Snapshot ${snap.number}**`, "",
            "**Implementation status · Unverified**", "",
            "These files describe intended behavior. Publishing does not confirm that tickets were filed or that the code implements this snapshot.",
            "Check Autobuild for ticket progress. For older tickets, read the files at the Git commit pinned in the ticket.", "",
            `Specslate branch ${snap.branchId} · captured ${snapshotDate} · ${snap.id}`,
          ].join("\n")
        : `Snapshot ${snap.number}, exported from specslate on ${new Date().toISOString().slice(0, 10)}.`,
      "",
      snap.summary,
      "",
      ...section(
        "Requirements",
        snap.requirements.map((d) => `* [${d.title}](${docPath.get(d.key)}): ${d.requirements.length} user stor${d.requirements.length === 1 ? "y" : "ies"}`),
      ),
      ...section(
        "Architecture",
        snap.architecture.map((d) => `* [${d.title}](${docPath.get(d.key)}): ${d.adrs.length} ADR${d.adrs.length === 1 ? "" : "s"}`),
      ),
      ...section(
        "Wireframes",
        snap.wireframes.map((w) => `* [${w.title}](wireframes/${w.key}.html): ${docTitle.get(w.requirementsKey) ?? w.requirementsKey}`),
      ),
    ].join("\n"),
  );
  return files;
}

/** Check each parent before creating anything under it, including on re-export. */
async function exportFolder(root: string, dir: string) {
  let current = root;
  for (const part of dir.split("/")) {
    current = join(current, part);
    if (!isInside(root, current)) throw new Error(`${dir} leads outside the worksheet's folder.`);
    await mkdir(current).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "EEXIST") throw err;
    });
    if (await realpath(current) !== current) throw new Error(`${dir} may lead outside the worksheet's folder through a link.`);
  }
  return current;
}

/**
 * Writes a snapshot's export into a folder inside the worksheet's folder.
 * Returns how many files it wrote.
 */
export async function exportSnapshot(ws: Worksheet, snap: Snapshot, exportDir: string, features: FeatureSummary[] = []): Promise<number> {
  const dir = checkExportDir(exportDir);
  const root = await realpath(ws.folder).catch(() => {
    throw new Error(`The worksheet's folder ${ws.folder} is gone.`);
  });
  const realTarget = await exportFolder(root, dir);

  const previous = await readManifest(realTarget);
  if (previous && previous.worksheetId !== ws.id) {
    throw new Error(`${dir} holds an export of another worksheet. Choose another folder.`);
  }
  // An automatic build archive can predate the first manual export. Leave it intact.
  const entries = await readdir(realTarget);
  if (!previous && entries.length && !(entries.length === 1 && entries[0] === "snapshots" && await hasBuildArchive(realTarget, ws.id))) {
    throw new Error(`${dir} already holds files specslate didn't write. Choose an empty or new folder.`);
  }

  const files = exportFiles(ws, snap, features, dir);
  for (const [rel, content] of files) {
    const file = join(realTarget, ...rel.split("/"));
    if (!isInside(realTarget, file)) throw new Error("Invalid export filename.");
    if (dirname(file) !== realTarget) await exportFolder(realTarget, posix.dirname(rel));
    await writeAtomic(file, content);
  }
  // Remove what the previous export wrote and this one doesn't, then folders that are left empty.
  for (const rel of previous?.files ?? []) {
    if (files.has(rel)) continue;
    const file = join(realTarget, ...rel.split("/"));
    if (!isInside(realTarget, file) || await realpath(dirname(file)).catch(() => "") !== dirname(file)) continue;
    await rm(file, { force: true });
    await rmdirIfEmpty(dirname(file), realTarget);
  }
  const manifest: Manifest = { tool: "specslate", worksheetId: ws.id, snapshot: snap.number, exportedAt: new Date().toISOString(), files: [...files.keys()].sort() };
  await writeAtomic(join(realTarget, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return files.size;
}

async function readManifest(dir: string): Promise<Manifest | null> {
  try {
    const m = JSON.parse(await readFile(join(dir, MANIFEST), "utf8")) as Partial<Manifest>;
    if (m.tool !== "specslate" || typeof m.worksheetId !== "string" || !Array.isArray(m.files)) return null;
    return { ...(m as Manifest), files: m.files.filter((f): f is string => typeof f === "string" && !f.split("/").includes("..")) };
  } catch {
    return null;
  }
}

async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, content, { flag: "wx" });
  await rename(tmp, file);
}

/** Removes a folder that is empty, and its empty parents, up to but not including the stop folder. */
async function rmdirIfEmpty(dir: string, stop: string): Promise<void> {
  for (let d = dir; d !== stop && isInside(stop, d); d = dirname(d)) {
    if ((await readdir(d).catch(() => ["?"])).length > 0) return;
    await rmdir(d).catch(() => undefined);
  }
}

export const BUILD_MANIFEST = ".specslate-snapshot.json";

async function hasBuildArchive(parent: string, worksheetId: string): Promise<boolean> {
  const dir = join(parent, "snapshots");
  if (await realpath(dir).catch(() => "") !== dir) return false;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  if (!entries.length) return false;
  for (const entry of entries) {
    if (!entry.isDirectory()) return false;
    const manifest = join(dir, entry.name, BUILD_MANIFEST);
    if (await realpath(manifest).catch(() => "") !== manifest) return false;
    const data = await readFile(manifest, "utf8").then(JSON.parse).catch(() => null);
    if (data?.worksheetId !== worksheetId || data.tool !== "specslate") return false;
  }
  return true;
}
