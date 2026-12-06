import { mkdir, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, sep } from "node:path";
import type { Snapshot, Worksheet } from "../shared/model.ts";
import { architectureMarkdown, requirementsMarkdown } from "../shared/markdown.ts";
import { isInside } from "./folder.ts";

/**
 * Exporting a snapshot: its documents as Markdown and its wireframes as HTML,
 * written into a folder inside the worksheet's folder:
 *
 *   README.md                  what the snapshot holds, with links
 *   requirements/<key>.md
 *   architecture/<key>.md
 *   wireframes/<key>.html
 *   .autospec-export.json      which worksheet wrote the files, and which files
 *
 * Exporting again overwrites those files and removes the ones the snapshot no
 * longer has. Autospec only ever removes files it wrote, and it won't write
 * into a folder that holds anything else unless that is an earlier export of
 * the same worksheet.
 */

export const MANIFEST = ".autospec-export.json";

interface Manifest {
  tool: "autospec";
  worksheetId: string;
  snapshot: number;
  exportedAt: string;
  files: string[];
}

/** A folder name from a title: lowercase words joined by dashes. */
export function slug(title: string): string {
  const words = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  let out = "";
  for (const w of words) {
    if (out && out.length + 1 + w.length > 48) break;
    out = out ? `${out}-${w}` : w.slice(0, 48);
  }
  return out || "worksheet";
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
  if (clean.split("/").some((p) => p === ".git" || p === "node_modules")) throw new Error(`Autospec doesn't export into ${clean}.`);
  return clean;
}

/** The files of a snapshot's export, by path relative to the export folder. */
export function exportFiles(ws: Worksheet, snap: Snapshot): Map<string, string> {
  const files = new Map<string, string>();
  const docPath = new Map<string, string>([
    ...snap.requirements.map((d) => [d.key, `requirements/${d.key}.md`] as const),
    ...snap.architecture.map((d) => [d.key, `architecture/${d.key}.md`] as const),
  ]);
  const titles = new Map([...snap.requirements, ...snap.architecture].map((d) => [d.key, d.title]));
  // From architecture/<key>.md, the other documents are one folder up.
  const link = (key: string) => (docPath.has(key) ? `[${titles.get(key)}](../${docPath.get(key)})` : key);

  for (const d of snap.requirements) files.set(docPath.get(d.key)!, `# ${d.title}\n\n${requirementsMarkdown(d)}`);
  for (const d of snap.architecture) files.set(docPath.get(d.key)!, `# ${d.title}\n\n${architectureMarkdown(d, link)}`);
  for (const w of snap.wireframes) files.set(`wireframes/${w.key}.html`, w.html);

  const docTitle = new Map(snap.requirements.map((d) => [d.key, d.title]));
  const section = (heading: string, lines: string[]) => (lines.length ? [`## ${heading}`, "", ...lines, ""] : []);
  files.set(
    "README.md",
    [
      `# ${ws.title}`,
      "",
      `Snapshot ${snap.number}, exported from autospec on ${new Date().toISOString().slice(0, 10)}.`,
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

/**
 * Writes a snapshot's export into a folder inside the worksheet's folder.
 * Returns how many files it wrote.
 */
export async function exportSnapshot(ws: Worksheet, snap: Snapshot, exportDir: string): Promise<number> {
  const dir = checkExportDir(exportDir);
  const root = await realpath(ws.folder).catch(() => {
    throw new Error(`The worksheet's folder ${ws.folder} is gone.`);
  });
  const target = join(root, ...dir.split("/"));
  await mkdir(target, { recursive: true });
  // The folder exists now, so its real path shows whether a link leads it out of the worksheet's folder.
  const realTarget = await realpath(target);
  if (!isInside(root, realTarget) || realTarget === root) throw new Error(`${dir} leads outside the worksheet's folder.`);

  const previous = await readManifest(realTarget);
  if (previous && previous.worksheetId !== ws.id) {
    throw new Error(`${dir} holds an export of another worksheet. Choose another folder.`);
  }
  if (!previous && (await readdir(realTarget)).length > 0) {
    throw new Error(`${dir} already holds files autospec didn't write. Choose an empty or new folder.`);
  }

  const files = exportFiles(ws, snap);
  for (const [rel, content] of files) {
    const file = join(realTarget, ...rel.split("/"));
    await mkdir(dirname(file), { recursive: true });
    await writeAtomic(file, content);
  }
  // Remove what the previous export wrote and this one doesn't, then folders that are left empty.
  for (const rel of previous?.files ?? []) {
    if (files.has(rel)) continue;
    const file = join(realTarget, ...rel.split("/"));
    if (!isInside(realTarget, file)) continue;
    await rm(file, { force: true });
    await rmdirIfEmpty(dirname(file), realTarget);
  }
  const manifest: Manifest = { tool: "autospec", worksheetId: ws.id, snapshot: snap.number, exportedAt: new Date().toISOString(), files: [...files.keys()].sort() };
  await writeAtomic(join(realTarget, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return files.size;
}

async function readManifest(dir: string): Promise<Manifest | null> {
  try {
    const m = JSON.parse(await readFile(join(dir, MANIFEST), "utf8")) as Partial<Manifest>;
    if (m.tool !== "autospec" || typeof m.worksheetId !== "string" || !Array.isArray(m.files)) return null;
    return { ...(m as Manifest), files: m.files.filter((f): f is string => typeof f === "string" && !f.split("/").includes("..")) };
  } catch {
    return null;
  }
}

async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, file);
}

/** Removes a folder that is empty, and its empty parents, up to but not including the stop folder. */
async function rmdirIfEmpty(dir: string, stop: string): Promise<void> {
  for (let d = dir; d !== stop && isInside(stop, d); d = dirname(d)) {
    if ((await readdir(d).catch(() => ["?"])).length > 0) return;
    await rmdir(d).catch(() => undefined);
  }
}
