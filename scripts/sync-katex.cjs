/**
 * Copy KaTeX (ES module, stylesheet, woff2 fonts) into libs/katex/ so note previews
 * can render $math$ offline. Chromium only needs the woff2 fonts.
 *
 * Usage: npm run sync:katex
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "node_modules", "katex", "dist");
const OUT = path.join(ROOT, "libs", "katex");
const version = require(path.join(ROOT, "node_modules", "katex", "package.json")).version;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "fonts"), { recursive: true });

const strip = (s) => s.replace(/\n\/\/# sourceMappingURL=.*\s*$/, "\n").replace(/\/\*# sourceMappingURL=.*?\*\/\s*$/, "");
fs.writeFileSync(path.join(OUT, "katex.mjs"), strip(fs.readFileSync(path.join(SRC, "katex.mjs"), "utf8")));
fs.writeFileSync(path.join(OUT, "katex.min.css"), strip(fs.readFileSync(path.join(SRC, "katex.min.css"), "utf8")));
for (const name of fs.readdirSync(path.join(SRC, "fonts"))) {
  if (name.endsWith(".woff2")) fs.copyFileSync(path.join(SRC, "fonts", name), path.join(OUT, "fonts", name));
}
fs.writeFileSync(path.join(OUT, "VERSION.json"), `${JSON.stringify({ katex: version }, null, 2)}\n`);
console.log(`synced libs/katex (KaTeX ${version})`);
