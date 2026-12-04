/**
 * Applies changes Claude proposed. `applyChange` is pluggable: the default (`diskApplier`) writes the file and
 * records it in the journal; Kula could swap in the editor's own edit path so changes show up live for anyone
 * co-editing the note.
 */
const fs = require("node:fs");
const path = require("node:path");
const { isIgnored } = require("../kulaIgnore.cjs");
const { isExcludedPath } = require("./excluded.cjs");

/** Lets Kula's file watcher know this write was ours (a no-op outside Electron, e.g. in tests). */
function markSelf(p) { try { require("../fileSave.cjs").markSelfWrite(p); } catch {} }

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

/**
 * Applies one proposal to the vault. The write is journaled through the same function the note editor uses
 * (electron/vaultWrite.cjs `recordWrite`): actor `claude-cloud`, tool `cloud_apply`, and the proposal id as
 * `reason` (also `task_id`), so it shows in History and Undo puts the note back. If the history entry can't be written, the
 * note is put back and the proposal is rejected: a cloud edit never lands without a way to undo it.
 * `opts.excluded`: top-level folders kept off the online copy; proposals under them are refused.
 */
function diskApplier(vaultRoot, readableFolders, opts = {}) {
  const root = path.resolve(vaultRoot);
  const excluded = opts.excluded || [];
  const { recordWrite } = require("../vaultWrite.cjs");
  return async function applyChange(it) {
    const abs = path.resolve(root, it.path);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    const top = rel.split("/")[0];
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("that folder isn't open to Claude");
    if (isProtectedPath(rel)) throw new Error("that note is part of Kula's own settings, so Claude can't change it");
    if (isExcludedPath(rel, excluded)) throw new Error("that folder is kept off the online copy, so Claude can't change it from there");
    for (let d = path.dirname(abs); d.startsWith(root); d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, ".kula-private"))) throw new Error("that folder is marked private");
      if (d === root) break;
    }
    if (!readableFolders.includes(top) || isIgnored(abs, root, { isDir: false })) throw new Error("that folder isn't open to Claude");
    const exists = fs.existsSync(abs);
    const cur = exists ? fs.readFileSync(abs, "utf8") : "";
    const next = nextText(it, cur, exists);
    const dirExisted = fs.existsSync(path.dirname(abs));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.${process.pid}.kula-tmp`;
    markSelf(abs); markSelf(tmp);
    fs.writeFileSync(tmp, next);
    fs.renameSync(tmp, abs);
    const rec = await recordWrite({
      vaultRoot: root, absPath: abs, before: exists ? cur : null, after: next, created: !exists,
      actor: "claude-cloud", tool: "cloud_apply", op: exists ? "edit" : "create", task_id: `cloud-proposal-${it.id}`, reason: `cloud-proposal-${it.id}`,
      journal: opts.journal || null, now: opts.now,
    });
    if (!rec) {
      // No history entry means no Undo: put things back and refuse.
      if (exists) fs.writeFileSync(abs, cur); else { try { fs.unlinkSync(abs); } catch {} if (!dirExisted) { try { fs.rmdirSync(path.dirname(abs)); } catch {} } }
      throw new Error("couldn't record this change in History, so it wasn't applied");
    }
    return { message: exists ? "Applied. You can undo it from History." : "Created. You can undo it from History.", batchId: rec.batchId };
  };
}

async function applyPending(client, applyChange, log = () => {}) {
  const items = await client.pending();
  let applied = 0, rejected = 0;
  for (const it of items) {
    try { const res = await applyChange(it); const msg = typeof res === "string" ? res : res.message; await client.ack(it.id, "applied", msg); applied++; log(`applied ${it.id} ${it.op} ${it.path}`); }
    catch (e) { await client.ack(it.id, "rejected", String(e.message || e)); rejected++; log(`rejected ${it.id} ${it.path}: ${e.message}`); }
  }
  return { applied, rejected };
}

module.exports = { applyPending, diskApplier, nextText, isProtectedPath };
