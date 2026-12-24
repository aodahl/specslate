/** null disables connections. An empty list adds no grants to Claude's user permissions. */
export type ClaudeMcp = readonly string[] | null;

export function validMcp(value: unknown): value is ClaudeMcp {
  return value === null || (Array.isArray(value) && value.every(name =>
    typeof name === "string" && /^[a-zA-Z0-9_-]+$/.test(name) && !name.startsWith("mcp__") && !name.endsWith("__"),
  ));
}
