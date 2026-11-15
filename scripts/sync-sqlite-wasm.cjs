/**
 * Copy @sqlite.org/sqlite-wasm into libs/sqlite-wasm for the packaged app / workers.
 * Usage: npm run sync:sqlite-wasm
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "node_modules", "@sqlite.org", "sqlite-wasm", "dist");
const OUT = path.join(ROOT, "libs", "sqlite-wasm");
const version = require(path.join(ROOT, "node_modules", "@sqlite.org", "sqlite-wasm", "package.json")).version;

if (!fs.existsSync(path.join(SRC, "sqlite3.wasm"))) {
  throw new Error("@sqlite.org/sqlite-wasm is not installed (missing dist/sqlite3.wasm)");
}

fs.mkdirSync(OUT, { recursive: true });
for (const name of ["sqlite3.wasm", "index.mjs", "node.mjs"]) {
  fs.copyFileSync(path.join(SRC, name), path.join(OUT, name));
}
fs.writeFileSync(path.join(OUT, "VERSION.json"), `${JSON.stringify({ sqliteWasm: version }, null, 2)}\n`);
console.log(`synced libs/sqlite-wasm (@sqlite.org/sqlite-wasm ${version})`);
