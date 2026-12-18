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

/** Where a branch's head exports by default: next to the feature's own export folder. */
export function branchExportDir(featureDir: string, branchName: string): string {
  return `${featureDir}--${slug(branchName)}`;
}
