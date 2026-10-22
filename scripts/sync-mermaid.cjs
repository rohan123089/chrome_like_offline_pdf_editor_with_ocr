/**
 * Copy Mermaid's minified ES module build (entry + lazily loaded chunks) into libs/mermaid/ so
 * notes can draw ```mermaid diagrams offline. Only the chunks a diagram type needs get loaded.
 *
 * Usage: npm run sync:mermaid
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "node_modules", "mermaid", "dist");
const OUT = path.join(ROOT, "libs", "mermaid");
const CHUNKS = path.join("chunks", "mermaid.esm.min");
const version = require(path.join(ROOT, "node_modules", "mermaid", "package.json")).version;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, CHUNKS), { recursive: true });

const strip = (s) => s.replace(/\n?\/\/# sourceMappingURL=.*\s*$/, "\n");
const copy = (rel) => fs.writeFileSync(path.join(OUT, rel), strip(fs.readFileSync(path.join(SRC, rel), "utf8")));
copy("mermaid.esm.min.mjs");
let count = 0;
for (const name of fs.readdirSync(path.join(SRC, CHUNKS))) {
  if (!name.endsWith(".mjs")) continue;
  copy(path.join(CHUNKS, name));
  count += 1;
}
fs.writeFileSync(path.join(OUT, "VERSION.json"), `${JSON.stringify({ mermaid: version }, null, 2)}\n`);
console.log(`synced libs/mermaid (Mermaid ${version}, ${count} chunks)`);
