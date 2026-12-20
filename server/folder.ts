import { mkdir, open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * The folder a worksheet belongs to: choosing one, and the agent's read-only
 * view of it. The agent sees only what is inside the folder, never through a
 * symlink out of it, and never dependency or build folders, or files that
 * usually hold secrets.
 */

/** Folders the agent doesn't see: version control, dependencies, build output and caches. */
export const SKIPPED_DIRS = new Set([
  ".git",
  ".autobuild",
  ".hg",
  ".svn",
  "node_modules",
  "bower_components",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  "target",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".cache",
  ".gradle",
  "coverage",
  ".terraform",
]);

/** Folders the agent doesn't see by their path from the project folder: autospec's own saved worksheets. */
export const SKIPPED_PATHS = new Set([".autospec/worksheets"]);

/** Files the agent doesn't read, because they usually hold secrets. */
const SECRET_FILE = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|\.npmrc|\.pypirc|\.netrc|\.pgpass|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/i;

const MAX_LIST_ENTRIES = 400;
const MAX_READ_BYTES = 1_000_000;
const DEFAULT_READ_LINES = 400;
const MAX_LINE_CHARS = 2_000;
const MAX_SEARCH_FILES = 5_000;
const MAX_SEARCH_MATCHES = 100;

export function expandHome(path: string): string {
  return path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

/** Whether a path is the root or inside it. Both must be absolute and resolved. */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function isSecretFile(name: string): boolean {
  return SECRET_FILE.test(name);
}

/** A folder a worksheet can belong to, as its real absolute path. */
export async function resolveFolder(input: string): Promise<string> {
  const path = expandHome(input.trim());
  if (!isAbsolute(path)) throw new Error("Give the folder as an absolute path.");
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    throw new Error(`There's no folder at ${path}.`);
  }
  if (!(await stat(real)).isDirectory()) throw new Error(`${path} isn't a folder.`);
  return real;
}

export interface FolderChoice {
  name: string;
  path: string;
}

/** The folders directly inside the root, for picking a worksheet's folder. Hidden ones are left out. */
export async function listSubfolders(root: string): Promise<FolderChoice[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => ({ name: e.name, path: join(root, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A name for a new project folder: one plain folder name, not hidden. */
const FOLDER_NAME = /^[\p{L}\p{N}_][\p{L}\p{N} ._-]{0,79}$/u;

/** Makes a new, empty project folder directly inside the root, and returns it as a choice. */
export async function createSubfolder(root: string, input: string): Promise<FolderChoice> {
  const name = input.trim();
  if (!FOLDER_NAME.test(name) || name.endsWith(".")) {
    throw new Error("Name the folder with letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit.");
  }
  const path = join(root, name);
  try {
    await mkdir(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST") throw new Error(`There's already a folder or file called ${name} in ${root}.`);
    if (code === "ENOENT") throw new Error(`There's no folder at ${root}.`);
    throw err;
  }
  return { name, path };
}

/** A glob as a regular expression: `*` within a path segment, `**` across segments, `?` one character. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      // "**/" matches any number of folders, including none.
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** The agent's read-only view of a worksheet's folder. Paths are relative to the folder, with forward slashes. */
export class FolderReader {
  /** @param root The folder's real absolute path. */
  constructor(readonly root: string) {}

  private display(abs: string): string {
    return relative(this.root, abs).split(sep).join("/") || ".";
  }

  /** The real path of something inside the folder, or an error saying why the agent can't have it. */
  private async resolve(path: string): Promise<string> {
    const asked = path.trim() || ".";
    const abs = resolve(this.root, asked);
    if (!isInside(this.root, abs)) throw new Error(`${asked} is outside the project folder.`);
    let real: string;
    try {
      real = await realpath(abs);
    } catch {
      throw new Error(`There's nothing at ${asked}.`);
    }
    if (!isInside(this.root, real)) throw new Error(`${asked} leads outside the project folder.`);
    const parts = relative(this.root, real).split(sep);
    const skipped = parts.find((p) => SKIPPED_DIRS.has(p)) ?? [...SKIPPED_PATHS].find((p) => isInside(join(this.root, p), real));
    if (skipped) throw new Error(`${asked} is inside ${skipped}/, which isn't read.`);
    if (isSecretFile(basename(real))) throw new Error(`${asked} may hold secrets, so it isn't read.`);
    return real;
  }

  /** Files and folders under a folder, as an indented tree, down to a depth. */
  async list(path = ".", depth = 2): Promise<string> {
    const start = await this.resolve(path);
    if (!(await stat(start)).isDirectory()) throw new Error(`${path} is a file. Use read_file.`);
    const lines: string[] = [];
    let truncated = false;
    const walk = async (dir: string, level: number): Promise<void> => {
      const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (lines.length >= MAX_LIST_ENTRIES) {
          truncated = true;
          return;
        }
        const indent = "  ".repeat(level);
        if (e.isSymbolicLink()) lines.push(`${indent}${e.name} (link)`);
        else if (e.isDirectory()) {
          if (SKIPPED_DIRS.has(e.name) || SKIPPED_PATHS.has(this.display(join(dir, e.name)))) {
            lines.push(`${indent}${e.name}/ (skipped)`);
            continue;
          }
          lines.push(`${indent}${e.name}/`);
          if (level + 1 < depth) await walk(join(dir, e.name), level + 1);
        } else if (e.isFile()) {
          if (isSecretFile(e.name)) lines.push(`${indent}${e.name} (not readable: may hold secrets)`);
          else lines.push(`${indent}${e.name} (${formatSize((await stat(join(dir, e.name))).size)})`);
        }
      }
    };
    await walk(start, 0);
    const head = `${this.display(start)}/`;
    if (!lines.length) return `${head}\n  (empty)`;
    return [head, ...lines.map((l) => `  ${l}`), ...(truncated ? [`  … more entries; list a subfolder to see them.`] : [])].join("\n");
  }

  /** A text file's lines, numbered, from a line on. */
  async read(path: string, offset = 1, limit = DEFAULT_READ_LINES): Promise<string> {
    const file = await this.resolve(path);
    const info = await stat(file);
    if (info.isDirectory()) throw new Error(`${path} is a folder. Use list_files.`);
    if (info.size > MAX_READ_BYTES) throw new Error(`${path} is ${formatSize(info.size)}; files over ${formatSize(MAX_READ_BYTES)} aren't read.`);
    const text = await readText(file);
    if (text === null) throw new Error(`${path} isn't a text file.`);
    const lines = text.split(/\r?\n/);
    const from = Math.max(1, Math.floor(offset));
    const to = Math.min(lines.length, from + Math.max(1, Math.floor(limit)) - 1);
    if (from > lines.length) return `${this.display(file)} has ${lines.length} lines.`;
    const body = lines
      .slice(from - 1, to)
      .map((l, i) => `${String(from + i).padStart(5)}  ${l.length > MAX_LINE_CHARS ? `${l.slice(0, MAX_LINE_CHARS)}…` : l}`)
      .join("\n");
    const more = to < lines.length ? `\n(lines ${from}-${to} of ${lines.length}; read on with offset ${to + 1})` : "";
    return `${this.display(file)}\n${body}${more}`;
  }

  /** Lines matching a regular expression, in text files under a folder whose path matches a glob. */
  async search(pattern: string, path = ".", fileGlob?: string, ignoreCase = true): Promise<string> {
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, ignoreCase ? "i" : "");
    } catch (err) {
      throw new Error(`The pattern isn't a valid regular expression: ${(err as Error).message}`);
    }
    const start = await this.resolve(path);
    // A glob with a slash matches the path from the folder; one without matches the file name.
    const glob = fileGlob ? globToRegExp(fileGlob) : null;
    const matchesGlob = (rel: string) => !glob || glob.test(fileGlob!.includes("/") ? rel : rel.split("/").at(-1)!);
    const matches: string[] = [];
    let scanned = 0;
    let stopped = false;
    const walk = async (dir: string): Promise<void> => {
      const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (stopped) return;
        const abs = join(dir, e.name);
        if (e.isDirectory()) {
          if (!SKIPPED_DIRS.has(e.name) && !SKIPPED_PATHS.has(this.display(abs))) await walk(abs);
          continue;
        }
        // Links are left out, so the search can't leave the folder.
        if (!e.isFile() || isSecretFile(e.name)) continue;
        const rel = this.display(abs);
        if (!matchesGlob(rel)) continue;
        if (++scanned > MAX_SEARCH_FILES) {
          stopped = true;
          return;
        }
        if ((await stat(abs)).size > MAX_READ_BYTES) continue;
        const text = await readText(abs);
        if (text === null) continue;
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]!;
          if (line.length <= MAX_LINE_CHARS && regex.test(line)) {
            matches.push(`${rel}:${i + 1}: ${line.trim().slice(0, 200)}`);
            if (matches.length >= MAX_SEARCH_MATCHES) {
              stopped = true;
              return;
            }
          }
        }
      }
    };
    if ((await stat(start)).isDirectory()) await walk(start);
    else {
      const text = await readText(start);
      if (text !== null) text.split(/\r?\n/).forEach((line, i) => regex.test(line) && matches.push(`${this.display(start)}:${i + 1}: ${line.trim().slice(0, 200)}`));
    }
    if (!matches.length) return "No matches.";
    const note = stopped ? `\n(stopped after ${matches.length >= MAX_SEARCH_MATCHES ? `${MAX_SEARCH_MATCHES} matches` : `${MAX_SEARCH_FILES} files`}; narrow the search)` : "";
    return matches.join("\n") + note;
  }
}

/** A file's text, or null when it looks binary. */
async function readText(file: string): Promise<string | null> {
  const handle = await open(file, "r");
  try {
    const buf = await handle.readFile();
    if (buf.subarray(0, 8000).includes(0)) return null;
    return buf.toString("utf8");
  } finally {
    await handle.close();
  }
}

function formatSize(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
