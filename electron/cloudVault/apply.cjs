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

/** Escape for a RegExp. */
const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `[[old]]`, `[[old|label]]`, `[[old#heading]]` -> the new base name; other links and text are untouched. */
function rewriteWikilinks(text, oldBase, newBase) {
  const re = new RegExp(`(\\[\\[)${reEsc(oldBase)}(?=(?:[|#]|\\]\\]))`, "gi");
  return text.replace(re, `$1${newBase}`);
}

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
  /**
   * delete -> the note goes to `_Quarantine/<same path>` (nothing is ever erased; Undo in History brings it back).
   * move   -> the note is renamed/moved to `it.to` (never over an existing note), and `[[links]]` to it from other
   *           notes in the folders Claude may read are rewritten when its name changed. Every step is journaled.
   */
  async function moveOrQuarantine(it, { root, abs, rel, exists, readableFolders, excluded, opts }) {
    if (!exists) throw new Error("that note doesn't exist");
    if (!fs.statSync(abs).isFile()) throw new Error("only single notes can be deleted or moved from here");
    const { journal, now } = opts;
    const { recordWrite } = require("../vaultWrite.cjs");
    const vw = require("../vaultWrite.cjs");
    const j = journal || vw.getJournal({ now });
    const batchId = vw.newBatchId();
    const actor = "claude-cloud";
    if (it.op === "delete") {
      const journalUndo = require("../journalUndo.cjs");
      const toAbs = await journalUndo.quarantineTarget(root, rel);
      fs.mkdirSync(path.dirname(toAbs), { recursive: true });
      markSelf(abs); markSelf(toAbs);
      fs.renameSync(abs, toAbs);
      const toRel = path.relative(root, toAbs).split(path.sep).join("/");
      try {
        await j.append(root, { v: 1, id: vw.newBatchId(), batch_id: batchId, actor, kind: "note", tool: "cloud_apply", op: "quarantine", path: rel, path_from: rel, path_to: toRel, moved_to: toRel, created: false, reason: `cloud-proposal-${it.id}`, approval: { state: "auto" } });
      } catch { fs.renameSync(toAbs, abs); throw new Error("couldn't record this change in History, so it wasn't applied"); }
      return { message: "Moved to _Quarantine, not erased. You can undo it from History.", batchId };
    }
    // move
    const toRel = String(it.to || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const toAbs = path.resolve(root, toRel);
    const back = path.relative(root, toAbs);
    if (!toRel || back.startsWith("..") || path.isAbsolute(back)) throw new Error("the new location is outside the vault");
    if (!/\.md$/i.test(toRel)) throw new Error("the new name must end in .md");
    if (isProtectedPath(toRel)) throw new Error("the new location is part of Kula's own settings");
    const toTop = toRel.split("/")[0];
    if (isExcludedPath(toRel, excluded) || !readableFolders.includes(toTop) || isIgnored(toAbs, root, { isDir: false })) throw new Error("the new folder isn't open to Claude");
    if (fs.existsSync(toAbs) && path.resolve(abs).toLowerCase() !== toAbs.toLowerCase()) throw new Error("a note already exists at the new location");
    fs.mkdirSync(path.dirname(toAbs), { recursive: true });
    markSelf(abs); markSelf(toAbs);
    fs.renameSync(abs, toAbs);
    try {
      await j.append(root, { v: 1, id: vw.newBatchId(), batch_id: batchId, actor, kind: "note", tool: "cloud_apply", op: "move", path: rel, path_from: rel, path_to: toRel, moved_to: toRel, created: false, reason: `cloud-proposal-${it.id}`, approval: { state: "auto" } });
    } catch { fs.renameSync(toAbs, abs); throw new Error("couldn't record this change in History, so it wasn't applied"); }
    // Keep links working: only when the note's name (not just its folder) changed.
    let relinked = 0;
    const oldBase = path.basename(rel, ".md"), newBase = path.basename(toRel, ".md");
    if (oldBase.toLowerCase() !== newBase.toLowerCase()) {
      for (const top of readableFolders) {
        const files = []; require("./sync.cjs").walk(path.join(root, top), root, files);
        for (const f of files) {
          if (!/\.md$/i.test(f)) continue;
          let text; try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
          const next = rewriteWikilinks(text, oldBase, newBase);
          if (next === text) continue;
          markSelf(f); fs.writeFileSync(f, next);
          const rec = await recordWrite({ vaultRoot: root, absPath: f, before: text, after: next, actor, tool: "cloud_apply", op: "edit", task_id: `cloud-proposal-${it.id}`, reason: `cloud-proposal-${it.id} relink`, journal: opts.journal || null, now });
          if (!rec) { fs.writeFileSync(f, text); continue; }
          relinked++;
        }
      }
    }
    return { message: `Moved${relinked ? ` and updated links in ${relinked} note${relinked === 1 ? "" : "s"}` : ""}. You can undo it from History.`, batchId };
  }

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
    if (it.op === "delete" || it.op === "move") return moveOrQuarantine(it, { root, abs, rel, exists, readableFolders, excluded, opts, dirExisted: null });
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

/**
 * Apply a group of proposals (one kula_propose_batch) all-or-nothing, in order. If one fails, the ones already
 * applied are undone and every item in the group is rejected with the reason, so a half-built stop is never left.
 * `undo(batchId)` reverses one applied item (History's Undo); returns { applied, rejected, error? }.
 */
async function applyGroup(items, applyChange, undo, ack, log = () => {}) {
  const done = [];
  for (const it of items) {
    try {
      const res = await applyChange(it);
      done.push({ it, res: typeof res === "string" ? { message: res } : res });
    } catch (e) {
      const why = `${it.path}: ${String(e.message || e)}`;
      let undone = 0, stuck = 0;
      for (const d of [...done].reverse()) {
        try { const u = await undo(d.res.batchId); (u && u.ok === false ? stuck++ : undone++); } catch { stuck++; }
      }
      const tail = done.length ? ` ${undone} earlier change${undone === 1 ? "" : "s"} undone${stuck ? `, ${stuck} could not be undone (check History)` : ""}.` : "";
      for (const x of items) await ack(x.id, "rejected", `Group not applied. ${why}.${tail}`.slice(0, 480));
      log(`group rejected: ${why}`);
      return { applied: 0, rejected: items.length, error: why };
    }
  }
  for (const d of done) await ack(d.it.id, "applied", `${d.res.message} (part of a group of ${items.length})`.slice(0, 480));
  return { applied: items.length, rejected: 0 };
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

module.exports = { applyGroup, applyPending, diskApplier, nextText, isProtectedPath, rewriteWikilinks };
