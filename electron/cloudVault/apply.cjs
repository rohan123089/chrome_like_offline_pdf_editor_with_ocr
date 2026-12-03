/**
 * Applies changes Claude proposed. `applyChange` is pluggable: the default writes the file (with a .kula-bak
 * copy first); inside Kula it is swapped for the editor's own edit path so changes show up live for anyone
 * co-editing the note and land in History/Undo.
 */
const fs = require("node:fs");
const path = require("node:path");
const { isIgnored } = require("../kulaIgnore.cjs");

function nextText(it, cur, exists) {
  if (it.op === "create") { if (exists) throw new Error("note already exists"); return it.content; }
  if (it.op === "append") return cur + (cur && !cur.endsWith("\n") ? "\n" : "") + it.content + "\n";
  const lines = cur.split("\n");
  const want = String(it.heading).trim().toLowerCase();
  const i = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#{1,6}\s+/, "").trim().toLowerCase() === want);
  if (i < 0) throw new Error(`heading "${it.heading}" not found`);
  const level = lines[i].match(/^#+/)[0].length;
  let j = i + 1;
  while (j < lines.length && !(/^#{1,6}\s/.test(lines[j]) && lines[j].match(/^#+/)[0].length <= level)) j++;
  return [...lines.slice(0, i + 1), it.content, ...lines.slice(j)].join("\n");
}

const PROTECTED_DIRS = new Set(["agent", "rules", "_quarantine"]);
/** Kula's own settings and hidden folders: never changed by a proposal from Claude. Keep in step with relay/kula-mcp/src/tokenize.js. */
function isProtectedPath(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "").split("/").some((seg) => seg.startsWith(".") || PROTECTED_DIRS.has(seg.toLowerCase()));
}

function diskApplier(vaultRoot, readableFolders) {
  const root = path.resolve(vaultRoot);
  return async function applyChange(it) {
    const abs = path.resolve(root, it.path);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    const top = rel.split("/")[0];
    if (isProtectedPath(rel)) throw new Error("that note is part of Kula's own settings, so Claude can't change it");
    for (let d = path.dirname(abs); d.startsWith(root); d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, ".kula-private"))) throw new Error("that folder is marked private");
      if (d === root) break;
    }
    if (rel.startsWith("..") || !readableFolders.includes(top) || isIgnored(abs, root, { isDir: false })) throw new Error("that folder isn't open to Claude");
    const exists = fs.existsSync(abs);
    const cur = exists ? fs.readFileSync(abs, "utf8") : "";
    const next = nextText(it, cur, exists);
    if (exists) fs.writeFileSync(`${abs}.kula-bak-${Date.now()}`, cur);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, next);
    return exists ? "Applied; the earlier version was kept as a .kula-bak copy" : "Created";
  };
}

async function applyPending(client, applyChange, log = () => {}) {
  const items = await client.pending();
  let applied = 0, rejected = 0;
  for (const it of items) {
    try { const msg = await applyChange(it); await client.ack(it.id, "applied", msg); applied++; log(`applied ${it.id} ${it.op} ${it.path}`); }
    catch (e) { await client.ack(it.id, "rejected", String(e.message || e)); rejected++; log(`rejected ${it.id} ${it.path}: ${e.message}`); }
  }
  return { applied, rejected };
}

module.exports = { applyPending, diskApplier, nextText, isProtectedPath };
