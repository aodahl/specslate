import { readFileSync, unlinkSync, writeFileSync } from "node:fs";

const manifest = new URL("../dist/licenses.json", import.meta.url);
const entries = JSON.parse(readFileSync(manifest, "utf8"));
const notices = ["# Third-party notices\n\nThe Specslate frontend bundles the following packages."];
for (const entry of entries) {
  // React's compiler shim points to the React repository's root MIT license
  // but version 1.0.0 omits that file from its npm package.
  if (entry.name === "react-compiler-runtime" && entry.version === "1.0.0" && entry.identifier === "MIT") {
    entry.text ??= entries.find(pkg => pkg.name === "react" && pkg.identifier === "MIT")?.text;
  }
  if (!entry.text?.trim()) throw new Error(`Missing license text for ${entry.name}@${entry.version}`);
  notices.push(`## ${entry.name} - ${entry.version} (${entry.identifier ?? "see below"})\n\n${entry.text}`);
}
writeFileSync(new URL("../dist/THIRD_PARTY_NOTICES.md", import.meta.url), notices.join("\n\n") + "\n");
unlinkSync(manifest);
