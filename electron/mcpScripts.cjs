/**
 * Allow-listed script inventory for MCP list_scripts (read-only; nothing here is executed).
 * Only directories listed in SCRIPT_DIRS under appRoot and npm names in NPM_SCRIPTS are exposed.
 */

const fs = require("node:fs");
const path = require("node:path");

/** Relative to app root — no ".." or absolute paths. */
const SCRIPT_DIRS = ["scripts"];

/** package.json script names safe to advertise (no arbitrary shell). */
const NPM_SCRIPTS = new Set([
  "test",
  "test:node",
  "test:pdfium",
  "prepare:www",
  "sync:pdfium",
  "sync:transformers",
  "sync:whisper",
  "sync:katex",
  "sync:codemirror",
  "sync:mermaid",
  "sync:markdown",
  "build:app",
]);

const SCRIPT_EXT = new Set([".cjs", ".mjs", ".js"]);
const FILE_CAP = 64;

function blurbFromSource(text) {
  const m = text.match(/^\/\*\*([\s\S]*?)\*\//);
  if (!m) {
    const line = text.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith("#"));
    return line ? line.trim().slice(0, 240) : "";
  }
  const body = m[1]
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\*\s?/, "").trim())
    .filter(Boolean);
  const skip = new Set(["usage:", "run:"]);
  for (const line of body) {
    if (skip.has(line.toLowerCase())) continue;
    if (/^usage:/i.test(line)) continue;
    return line.slice(0, 280);
  }
  return body[0]?.slice(0, 280) || "";
}

function safeUnderRoot(root, rel) {
  const abs = path.resolve(root, rel);
  const prefix = path.resolve(root);
  if (!abs.toLowerCase().startsWith(prefix.toLowerCase() + path.sep) && abs.toLowerCase() !== prefix.toLowerCase()) return null;
  return abs;
}

function listFilesInDir(appRoot, relDir) {
  const dir = safeUnderRoot(appRoot, relDir);
  if (!dir) return [];
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names.sort()) {
    if (name.startsWith(".") || name.includes("..")) continue;
    const ext = path.extname(name).toLowerCase();
    if (!SCRIPT_EXT.has(ext)) continue;
    const relPath = path.join(relDir, name).replace(/\\/g, "/");
    const abs = path.join(dir, name);
    let description = "";
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) continue;
      description = blurbFromSource(fs.readFileSync(abs, "utf8").slice(0, 8000));
    } catch {
      continue;
    }
    out.push({
      id: `node:${relPath}`,
      kind: "node",
      name,
      relPath,
      run: `node ${relPath}`,
      description,
    });
    if (out.length >= FILE_CAP) break;
  }
  return out;
}

function listNpmScripts(appRoot) {
  const pkgPath = safeUnderRoot(appRoot, "package.json");
  if (!pkgPath) return [];
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  } catch {
    return [];
  }
  const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const out = [];
  for (const name of [...NPM_SCRIPTS].sort()) {
    const command = scripts[name];
    if (typeof command !== "string" || !command.trim()) continue;
    out.push({
      id: `npm:${name}`,
      kind: "npm",
      name,
      run: `npm run ${name}`,
      command: command.trim(),
      description: `package.json scripts.${name}`,
    });
  }
  return out;
}

/**
 * @param {{ appRoot: string, query?: string, kind?: "npm" | "node" | "all" }} opts
 */
function listScripts(opts) {
  const appRoot = path.resolve(opts.appRoot || "");
  const kind = opts.kind === "npm" || opts.kind === "node" ? opts.kind : "all";
  const q = String(opts.query || "")
    .trim()
    .toLowerCase();
  const roots = SCRIPT_DIRS.map((rel) => ({
    id: `dir:${rel.replace(/\//g, "-")}`,
    rel,
    abs: safeUnderRoot(appRoot, rel) || "",
  })).filter((r) => r.abs);

  let scripts = [];
  if (kind === "all" || kind === "node") {
    for (const rel of SCRIPT_DIRS) scripts = scripts.concat(listFilesInDir(appRoot, rel));
  }
  if (kind === "all" || kind === "npm") scripts = scripts.concat(listNpmScripts(appRoot));

  if (q) {
    scripts = scripts.filter((s) => {
      const hay = `${s.id} ${s.name} ${s.run} ${s.description || ""} ${s.command || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }

  scripts.sort((a, b) => a.id.localeCompare(b.id));

  return {
    appRoot,
    listingOnly: true,
    runScriptAvailable: false,
    roots,
    scripts,
    allowedNpmNames: [...NPM_SCRIPTS].sort(),
    allowedDirs: [...SCRIPT_DIRS],
  };
}

module.exports = { listScripts, NPM_SCRIPTS, SCRIPT_DIRS };
