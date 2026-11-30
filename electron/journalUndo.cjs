/**
 * J2: durable batch undo from the journal (Electron-free so tests can run it directly).
 * - Finds every note entry of a batch across all `.journal/<device>/` folders.
 * - Per path (newest first): restores the before-image from `.journal/blobs/<sha256>` only when
 *   the file still equals the entry's new_hash; otherwise it's a conflict and both versions are
 *   returned (unless `resolve: "restore"` forces it).
 * - A file the batch created is moved to `_Quarantine/<original path>`, never deleted.
 * - Each restore is journaled (op "restore", undo_of, its own batch id, before/after blobs),
 *   so the undo can itself be undone.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createJournal, newBatchId, readMerged, putBlob, getBlobBuffer, sha1, sha256, parseVersion, noteFailure } = require("./journal.cjs");

const QUARANTINE_DIR = "_Quarantine";
const UNDO_OPS = new Set(["undo", "restore"]);

const toPosix = (p) => String(p).split(path.sep).join("/");

/** Lazy so this module stays Electron-free; tells the app's watcher the write was ours. */
function markSelf(p) {
  try {
    require("./fileSave.cjs").markSelfWrite(p);
  } catch {
    /* outside Electron (tests): nothing to tell */
  }
}

/** Absolute path for a vault-relative journal path, or null if it would leave the vault. */
function absIn(vaultRoot, rel) {
  const clean = toPosix(rel || "").replace(/^\/+/, "");
  if (!clean) return null;
  const abs = path.resolve(vaultRoot, ...clean.split("/"));
  const back = path.relative(path.resolve(vaultRoot), abs);
  if (!back || back.startsWith("..") || path.isAbsolute(back)) return null;
  return abs;
}

/** Human writes are journaled with actor { kind: "human" }; anything else is an AI/agent. */
function isHumanActor(actor) {
  return Boolean(actor && typeof actor === "object" && actor.kind === "human");
}

/** An entry that reverses another (this module's "restore", or mcpFiles' in-memory "undo"). */
const isUndoEntry = (e) => UNDO_OPS.has(String(e.op || "")) || Boolean(e.undo_of);

/** Note changes of a batch (oldest first), plus which of its paths were already undone. */
async function batchEntries(vaultRoot, batchId) {
  const id = String(batchId || "");
  if (!vaultRoot || !id) return { entries: [], undonePaths: new Set() };
  const { entries: all } = await readMerged(vaultRoot, {
    limit: 0,
    order: "asc",
    match: (e) => e.batch_id === id || e.undo_of === id,
  });
  // A batch's own changes (an undo batch's "restore" lines count, so an undo can be undone);
  // mcpFiles' in-memory "undo" lines reuse the original batch id and only mark it undone.
  // Notes + binary Office files (F3 kind "file") share the same undo path.
  const entries = all.filter(
    (e) => e.batch_id === id && (e.kind === "note" || e.kind === "file") && e.op !== "undo",
  );
  const undonePaths = new Set(all.filter((e) => e.undo_of === id || (e.batch_id === id && e.op === "undo")).map((e) => e.path));
  return { entries, undonePaths };
}

async function atomicWrite(abs, data) {
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.ope-tmp`;
  markSelf(abs);
  markSelf(tmp);
  await fs.promises.writeFile(tmp, data);
  try {
    await fs.promises.rename(tmp, abs);
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw error;
  }
  markSelf(abs);
}

/** A free `_Quarantine/<rel>` path (a stamp is added if one is already there). */
async function quarantineTarget(vaultRoot, rel) {
  const base = path.join(vaultRoot, QUARANTINE_DIR, ...rel.split("/"));
  if (!(await fs.promises.stat(base).catch(() => null))) return base;
  const ext = path.extname(base);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${base.slice(0, base.length - ext.length)} (${stamp})${ext}`;
}

/** The before-image of a change: its blob, else (pre-J2 entries) its .versions file. */
async function beforeOf(vaultRoot, entry) {
  if (entry.base_hash) {
    const buf = await getBlobBuffer(vaultRoot, entry.base_hash);
    if (buf) return buf;
  }
  if (entry.version) {
    const file = absIn(vaultRoot, entry.version);
    const raw = file ? await fs.promises.readFile(file, "utf8").catch(() => null) : null;
    if (raw != null) return Buffer.from(parseVersion(raw).body, "utf8");
  }
  return null;
}

/** After-image: new_hash blob (point-in-time after the write). Legacy entries without a blob have none. */
async function afterOf(vaultRoot, entry) {
  if (entry?.new_hash) {
    const buf = await getBlobBuffer(vaultRoot, entry.new_hash);
    if (buf) return buf;
  }
  return null;
}

/**
 * Resolve snapshot text for a note version.
 * Prefer `hash` (blob sha256). Else look up the note's journal entry by `batchId` (+ optional path)
 * and return which: "after" (default, Docs point-in-time) or "before".
 * @returns {Promise<{ text: string|null, hash: string, which: string, batchId: string, path: string, error?: string }>}
 */
async function versionText(vaultRoot, { hash = "", batchId = "", path: relPath = "", which = "after" } = {}) {
  const side = which === "before" ? "before" : "after";
  const empty = { text: null, hash: "", which: side, batchId: String(batchId || ""), path: toPosix(relPath || ""), error: "" };
  if (!vaultRoot) return { ...empty, error: "no_vault" };

  if (hash) {
    const h = String(hash);
    const buf = await getBlobBuffer(vaultRoot, h);
    if (!buf) return { ...empty, hash: h, error: "not_found" };
    return { text: buf.toString("utf8"), hash: h, which: side, batchId: String(batchId || ""), path: empty.path };
  }

  const id = String(batchId || "");
  if (!id) return { ...empty, error: "need_hash_or_batch" };
  const rel = toPosix(relPath || "").replace(/^\/+/, "");
  const { entries } = await batchEntries(vaultRoot, id);
  const noteEntries = entries.filter((e) => e.kind === "note" && (!rel || e.path === rel));
  if (!noteEntries.length) return { ...empty, error: "not_found" };
  // For a multi-path batch without a path, use the first note entry.
  const entry = noteEntries[noteEntries.length - 1];
  const buf = side === "before" ? await beforeOf(vaultRoot, entry) : await afterOf(vaultRoot, entry);
  if (!buf) return { ...empty, batchId: id, path: entry.path || empty.path, error: "not_found" };
  const resolvedHash = side === "before" ? entry.base_hash || "" : entry.new_hash || "";
  return { text: buf.toString("utf8"), hash: resolvedHash, which: side, batchId: id, path: entry.path || empty.path };
}

/**
 * Write a historical snapshot into the live note (Docs-style Restore).
 * `hash` or (`batchId` + which) selects the text. Journals op "restore" with before/after blobs.
 * @returns {Promise<{ ok: boolean, path: string, batchId: string, error?: string, mtimeMs?: number }>}
 */
async function restoreVersion(vaultRoot, absPath, {
  hash = "",
  batchId = "",
  which = "after",
  actor = null,
  journal = null,
  liveNote = null,
} = {}) {
  const rel = vaultRoot && absPath ? toPosix(path.relative(vaultRoot, absPath)) : "";
  const empty = { ok: false, path: rel, batchId: "", error: "" };
  if (!vaultRoot || !absPath || rel.startsWith("..")) return { ...empty, error: "no_vault" };

  const snap = await versionText(vaultRoot, { hash, batchId, path: rel, which });
  if (snap.text == null) return { ...empty, error: snap.error || "not_found" };

  const next = String(snap.text).replace(/\r\n?/g, "\n");
  const j = journal || createJournal();
  const who = actor || { kind: "human", client: "app-ui", session: "" };
  const undoId = newBatchId();
  const current = await fs.promises.readFile(absPath).catch(() => null);
  const beforeText = current == null ? null : current.toString("utf8");
  const live = liveNote ? await liveNote.get(absPath).catch(() => null) : null;
  const liveBase = live != null ? live : beforeText != null ? beforeText.replace(/\r\n?/g, "\n") : null;
  if (liveBase === next) return { ok: true, path: rel, batchId: "", unchanged: true };

  const baseHash = liveBase == null ? "" : await putBlob(vaultRoot, liveBase);
  if (live != null) await liveNote.set(absPath, next);
  else {
    const crlf = beforeText != null && /\r\n/.test(beforeText);
    await atomicWrite(absPath, crlf ? next.replace(/\n/g, "\r\n") : next);
  }
  const newHash = await putBlob(vaultRoot, next);
  await j.append(vaultRoot, {
    v: 1,
    id: newBatchId(),
    batch_id: undoId,
    actor: who,
    task_id: "",
    rules_version: "",
    kind: "note",
    tool: "history_restore",
    op: "restore",
    path: rel,
    created: current == null,
    before_sha1: liveBase == null ? "" : sha1(liveBase),
    after_sha1: sha1(next),
    base_hash: baseHash,
    new_hash: newHash,
    restore_of: snap.batchId || snap.hash || "",
    approval: { state: "auto" },
  });
  const st = await fs.promises.stat(absPath).catch(() => null);
  return { ok: true, path: rel, batchId: undoId, mtimeMs: st?.mtimeMs || 0, hash: newHash };
}

/** Does the file still hold what the change wrote? (sha256, or sha1 for pre-J2 entries) */
function stillAsWritten(entry, current) {
  // Recorder discard / quarantine: unchanged means the file is still gone.
  if (entry.removed) return current == null;
  if (entry.new_hash) return current != null && sha256(current) === entry.new_hash;
  // Legacy quarantine restore lines with no new_hash blob.
  if (entry.new_hash === "" && entry.removed) return current == null;
  if (entry.after_sha1) {
    if (current == null) return false;
    const text = current.toString("utf8");
    return sha1(text) === entry.after_sha1 || sha1(text.replace(/\r\n?/g, "\n")) === entry.after_sha1;
  }
  return false;
}

const textOrNull = (buf) => (buf == null ? null : buf.toString("utf8"));

/**
 * Undo a batch (any device's entries), newest change first.
 * @param {string} vaultRoot
 * @param {string} batchId
 * @param {{
 *   resolve?: "restore",           // force past a changed-since conflict / an earlier undo
 *   actor?: object|string,         // who undid it (default: human app-ui)
 *   journal?: ReturnType<typeof createJournal>,
 *   liveNote?: { get: (abs: string) => Promise<string|null>, set: (abs: string, text: string) => Promise<any> },
 * }} [opts]
 * @returns {Promise<{ ok: boolean, batchId: string, undoBatchId: string, error?: string,
 *   restored: Array<{ path: string, quarantinedTo?: string }>,
 *   conflicts: Array<{ path: string, current: string|null, before: string|null, after: string|null }>,
 *   skipped: Array<{ path: string, reason: string, message?: string }> }>}
 */
async function undoBatch(vaultRoot, batchId, { resolve = "", actor = null, journal = null, liveNote = null } = {}) {
  const id = String(batchId || "");
  const force = resolve === "restore";
  const result = { ok: false, batchId: id, undoBatchId: "", restored: [], conflicts: [], skipped: [] };
  const { entries, undonePaths } = await batchEntries(vaultRoot, id);
  if (!entries.length) return { ...result, error: "not_found" };

  // Per path: the first change holds the before-image, the last one what should be on disk now.
  const byPath = new Map();
  for (const e of entries) {
    const slot = byPath.get(e.path) || { first: e, last: e };
    slot.last = e;
    byPath.set(e.path, slot);
  }
  const paths = [...byPath.keys()].reverse();
  if (!force && paths.every((p) => undonePaths.has(p))) return { ...result, error: "already_undone" };

  const j = journal || createJournal();
  const undoId = newBatchId();
  const who = actor || { kind: "human", client: "app-ui", session: "" };
  result.undoBatchId = undoId;

  const VAULT_OPS = new Set(["rename", "move", "quarantine"]);

  for (const rel of paths) {
    const { first, last } = byPath.get(rel);
    const abs = absIn(vaultRoot, rel);
    if (!abs) {
      result.skipped.push({ path: rel, reason: "outside_vault" });
      continue;
    }
    if (!force && undonePaths.has(rel)) {
      result.skipped.push({ path: rel, reason: "already_undone" });
      continue;
    }
    try {
      // Rename / move / quarantine: reverse the filesystem move using path_from → path_to / moved_to.
      const vaultOp = String(last.op || first.op || "").toLowerCase();
      if (VAULT_OPS.has(vaultOp)) {
        const fromRel = toPosix(last.path_from || first.path_from || rel);
        const toRel = toPosix(last.moved_to || last.path_to || first.moved_to || first.path_to || "");
        const fromAbs = absIn(vaultRoot, fromRel);
        const toAbs = toRel ? absIn(vaultRoot, toRel) : null;
        if (!fromAbs || !toAbs) {
          result.skipped.push({ path: rel, reason: "outside_vault" });
          continue;
        }
        const atTo = await fs.promises.lstat(toAbs).catch(() => null);
        if (!atTo) {
          result.skipped.push({ path: rel, reason: "already_gone", message: `Nothing at ${toRel} to move back.` });
          continue;
        }
        const atFrom = await fs.promises.lstat(fromAbs).catch(() => null);
        const samePath = path.resolve(fromAbs).toLowerCase() === path.resolve(toAbs).toLowerCase();
        if (atFrom && !samePath) {
          result.conflicts.push({ path: fromRel, current: null, before: null, after: null });
          continue;
        }
        await fs.promises.mkdir(path.dirname(fromAbs), { recursive: true });
        markSelf(toAbs);
        markSelf(fromAbs);
        await fs.promises.rename(toAbs, fromAbs);
        await j.append(vaultRoot, {
          v: 1,
          id: newBatchId(),
          batch_id: undoId,
          undo_of: id,
          actor: who,
          task_id: "",
          rules_version: "",
          kind: "note",
          tool: "journal_undo",
          op: "restore",
          path: fromRel,
          path_from: toRel,
          path_to: fromRel,
          created: false,
          before_sha1: "",
          after_sha1: "",
          base_hash: "",
          new_hash: "",
          approval: { state: "auto" },
        });
        result.restored.push({ path: fromRel });
        continue;
      }

      const current = await fs.promises.readFile(abs).catch(() => null);
      const created = Boolean(first.created) || (!first.base_hash && !first.version && first.op === "create");
      const before = created ? null : await beforeOf(vaultRoot, first);
      if (!created && before == null) {
        result.skipped.push({ path: rel, reason: "no_before_image" });
        continue;
      }
      if (!stillAsWritten(last, current) && !force) {
        const after = last.new_hash ? await getBlobBuffer(vaultRoot, last.new_hash) : null;
        result.conflicts.push({ path: rel, current: textOrNull(current), before: textOrNull(before), after: textOrNull(after) });
        continue;
      }
      const baseHash = current == null ? "" : await putBlob(vaultRoot, current);
      const base = {
        v: 1,
        id: newBatchId(),
        batch_id: undoId,
        undo_of: id,
        actor: who,
        task_id: "",
        rules_version: "",
        kind: first.kind === "file" || last.kind === "file" ? "file" : "note",
        tool: "journal_undo",
        op: "restore",
        path: rel,
        created: false,
        before_sha1: current == null ? "" : sha1(current),
        base_hash: baseHash,
        approval: { state: "auto" },
      };
      if (created) {
        if (current == null) {
          result.skipped.push({ path: rel, reason: "already_gone" });
          continue;
        }
        const dest = await quarantineTarget(vaultRoot, rel);
        await fs.promises.mkdir(path.dirname(dest), { recursive: true });
        markSelf(abs);
        markSelf(dest);
        await fs.promises.rename(abs, dest);
        const quarantinedTo = toPosix(path.relative(vaultRoot, dest));
        await j.append(vaultRoot, { ...base, after_sha1: "", new_hash: "", removed: true, moved_to: quarantinedTo });
        result.restored.push({ path: rel, quarantinedTo });
        continue;
      }
      // Binary Office restores skip the live-note UTF-8 path.
      if (base.kind === "note") {
        const live = liveNote ? await liveNote.get(abs).catch(() => null) : null;
        if (live != null) await liveNote.set(abs, before.toString("utf8").replace(/\r\n?/g, "\n"));
        else await atomicWrite(abs, before);
      } else {
        await atomicWrite(abs, before);
      }
      const newHash = await putBlob(vaultRoot, before);
      await j.append(vaultRoot, { ...base, created: current == null, after_sha1: sha1(before), new_hash: newHash });
      result.restored.push({ path: rel });
    } catch (error) {
      noteFailure(error, "undo");
      result.skipped.push({ path: rel, reason: "error", message: String(error?.message || error) });
    }
  }
  result.ok = result.conflicts.length === 0 && !result.skipped.some((s) => s.reason === "error" || s.reason === "no_before_image");
  return result;
}

/** Every journal entry for one note (any device), oldest first. */
async function historyFor(vaultRoot, relPath) {
  const rel = toPosix(relPath || "").replace(/^\/+/, "");
  if (!vaultRoot || !rel) return [];
  return (await readMerged(vaultRoot, { path: rel, limit: 0, order: "asc" })).entries;
}

/**
 * The newest batch an AI made (actor not human) that hasn't been undone, or null.
 * @returns {Promise<null|{ batchId: string, ts: string, actor: any, device: string, paths: string[], entries: object[] }>}
 */
async function lastAiBatch(vaultRoot) {
  if (!vaultRoot) return null;
  const { entries } = await readMerged(vaultRoot, { limit: 0, order: "desc" });
  const undone = new Set();
  for (const e of entries) {
    if (e.undo_of) undone.add(e.undo_of);
    if (e.op === "undo" && e.batch_id) undone.add(e.batch_id);
  }
  const hit = entries.find((e) => e.kind === "note" && e.batch_id && e.actor && !isHumanActor(e.actor) && !isUndoEntry(e) && !undone.has(e.batch_id));
  if (!hit) return null;
  const batch = entries.filter((e) => e.batch_id === hit.batch_id && e.kind === "note" && !isUndoEntry(e)).reverse();
  return { batchId: hit.batch_id, ts: hit.ts, actor: hit.actor, device: hit.device || "", paths: [...new Set(batch.map((e) => e.path))], entries: batch };
}

module.exports = {
  undoBatch,
  batchEntries,
  historyFor,
  lastAiBatch,
  isHumanActor,
  beforeOf,
  afterOf,
  versionText,
  restoreVersion,
  quarantineTarget,
  QUARANTINE_DIR,
};
