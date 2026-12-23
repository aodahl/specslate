import { readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { isInside } from "./folder.ts";

/**
 * The agent's writing rules: Markdown files that ship with specslate in rules/,
 * each of which a worksheet's folder can replace with a file of the same name
 * in .specslate/rules/. They are read again for every step, so an edit takes
 * effect at the agent's next step.
 */

export const RULE_FILES = ["requirements.md", "architecture.md", "questions.md", "wireframes.md"] as const;
export type RuleFile = (typeof RULE_FILES)[number];

/** Where a folder keeps its own rules, relative to the folder. */
export const PROJECT_RULES_DIR = ".specslate/rules";

export interface Rule {
  name: RuleFile;
  /** "built-in" for specslate's own file, "project" for the folder's. */
  source: "built-in" | "project";
  text: string;
}

export async function loadRules(folder: string, builtInDir: string): Promise<Rule[]> {
  return Promise.all(
    RULE_FILES.map(async (name): Promise<Rule> => {
      const own = await projectRule(folder, name);
      if (own !== null) return { name, source: "project", text: own };
      return { name, source: "built-in", text: await readFile(join(builtInDir, name), "utf8") };
    }),
  );
}

/** The folder's own version of a rule file, or null if it has none. */
async function projectRule(folder: string, name: RuleFile): Promise<string | null> {
  let real: string;
  try {
    real = await realpath(join(folder, PROJECT_RULES_DIR, name));
  } catch {
    return null;
  }
  if (!isInside(folder, real) || !(await stat(real)).isFile()) return null;
  return readFile(real, "utf8");
}

/** The rules as one section of the system prompt. */
export function rulesPrompt(rules: Rule[]): string {
  return rules
    .map((r) => {
      const from = r.source === "project" ? `from the project's ${PROJECT_RULES_DIR}/${r.name}` : "built-in";
      return `<rules file="${r.name}" source="${from}">\n${r.text.trim()}\n</rules>`;
    })
    .join("\n\n");
}
