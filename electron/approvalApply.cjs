/**
 * Resolving approvals-inbox items (Electron-free so tests can run it directly).
 * - kind "rule": rulesStore.setRuleStatus as the human (it resolves the inbox item itself).
 * - kind "batch" approved: every plan must still match its base (sha256 of the LF text the AI
 *   computed from; a created plan needs the file to still be absent). Any mismatch → conflicts,
 *   nothing written. Otherwise each note is written like mcpFiles.commitPlan does it: before/after
 *   blobs + journal (no new .versions files), liveNote for a note open in the app, a journal line
 *   under the ORIGINAL batch id with the AI actor and approval { state: "approved", by: "human", ts }.
 * - rejected: resolve the item and journal a small `kind: "approval", op: "reject"` line.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createJournal, putBlob, getBlob, sha1, sha256, noteFailure } = require("./journal.cjs");
const inbox = require("./approvalInbox.cjs");

const INLINE_TEXT_MAX = 64 * 1024;
const HUMAN = { kind: "human", client: "app-ui", session: "" };
const toPosix = (p) => String(p).split(path.sep).join("/");
const lf = (s) => String(s ?? "").replace(/\r\n?/g, "\n");

function markSelf(p) {
  try {
    require("./fileSave.cjs").markSelfWrite(p);
  } catch {
    /* outside Electron (tests) */
  }
}

/** Absolute path for a vault-relative path, or null if it would leave the vault. */
function absIn(vaultRoot, rel) {
  const clean = toPosix(rel || "").replace(/^\/+/, "");
  if (!clean) return null;
  const abs = path.resolve(vaultRoot, ...clean.split("/"));
  const back = path.relative(path.resolve(vaultRoot), abs);
  if (!back || back.startsWith("..") || path.isAbsolute(back)) return null;
  return abs;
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

/**
 * The payload entry for one held plan. Proposed text is always stored as a blob (`text_hash`);
 * it is also kept inline when small.
 */
async function payloadPlan(vaultRoot, { rel, base, next, created, op = "" }) {
  const textHash = await putBlob(vaultRoot, next);
  if (!created) await putBlob(vaultRoot, base); // keep the before-text too (diffs, audits)
  return {
    path: rel,
    base_hash: created ? "" : sha256(lf(base)),
    created: Boolean(created),
    op,
    text_hash: textHash,
    ...(Buffer.byteLength(next, "utf8") <= INLINE_TEXT_MAX ? { text: next } : {}),
  };
}

/** A held plan's proposed text (inline, else its blob), or null. */
async function proposedText(vaultRoot, plan) {
  if (typeof plan?.text === "string") return plan.text;
  if (plan?.text_hash) return getBlob(vaultRoot, plan.text_hash);
  return null;
}

/** What a note holds right now: the open editor's text, else the file (LF), else null. */
async function currentOf(abs, liveNote) {
  const live = liveNote ? await liveNote.get(abs).catch(() => null) : null;
  const raw = await fs.promises.readFile(abs, "utf8").catch(() => null);
  return { live, raw, text: live ?? (raw == null ? null : lf(raw)) };
}

/**
 * Re-apply the AI's edit (base -> next) onto a note that changed since: find the lines the AI
 * touched (plus a few lines of context) exactly once in the current text and swap in its version.
 * Returns the merged text, or null when the edited spot moved or changed (a real conflict).
 */
function rebaseEdit(base, next, cur) {
  const a = base.split("\n");
  const b = next.split("\n");
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre += 1;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf += 1;
  const CTX = 3;
  const c0 = Math.max(0, pre - CTX);
  const c1 = Math.min(a.length, a.length - suf + CTX);
  const needle = a.slice(c0, c1);
  const repl = [...a.slice(c0, pre), ...b.slice(pre, b.length - suf), ...a.slice(a.length - suf, c1)];
  if (!needle.length) return null;
  const hay = cur.split("\n");
  let at = -1;
  for (let i = 0; i + needle.length <= hay.length; i += 1) {
    let ok = true;
    for (let k = 0; k < needle.length; k += 1) if (hay[i + k] !== needle[k]) { ok = false; break; }
    if (!ok) continue;
    if (at >= 0) return null; // ambiguous
    at = i;
  }
  if (at < 0) return null;
  return [...hay.slice(0, at), ...repl, ...hay.slice(at + needle.length)].join("\n");
}

/**
 * Resolve one inbox item.
 * @param {string} vaultRoot
 * @param {string} id
 * @param {{ state: "approved"|"rejected", force?: boolean (apply over a note that changed), by?: object, liveNote?: object|null, journal?: object|null, now?: () => number }} opts
 * @returns {Promise<{ ok: boolean, applied: string[], conflicts: string[], error?: string, item?: object }>}
 */
async function resolveApproval(vaultRoot, id, { state, by = null, liveNote = null, journal = null, now = () => Date.now(), force = false } = {}) {
  const out = { ok: false, applied: [], conflicts: [] };
  if (state !== "approved" && state !== "rejected") return { ...out, error: "bad_state" };
  const item = inbox.getItem(vaultRoot, id);
  if (!item) return { ...out, error: "not_found" };
  if (item.state !== "pending") return { ...out, error: "already_resolved", item };
  const who = by && typeof by === "object" ? by : HUMAN;
  const j = journal || createJournal({ now });

  if (item.kind === "rule") {
    const slug = item.payload?.slug || "";
    const rs = require("./rulesStore.cjs");
    const res = await rs.setRuleStatus(vaultRoot, slug, state, { actor: who.kind === "human" ? who : HUMAN, journal: j, now });
    if (!res.ok) return { ...out, error: res.error || "failed" };
    // setRuleStatus resolves items matching the slug; make sure this one is resolved too.
    const after = inbox.getItem(vaultRoot, id);
    const resolved = after && after.state === "pending" ? inbox.resolveItem(vaultRoot, id, { state, by: who, now: now() }) : after;
    return { ok: true, applied: state === "approved" ? [...(item.paths || [])] : [], conflicts: [], item: resolved };
  }

  if (state === "rejected") {
    const resolved = inbox.resolveItem(vaultRoot, id, { state, by: who, now: now() });
    await j.append(vaultRoot, { batch_id: item.batch_id || "", actor: who, kind: "approval", tool: "approval", op: "reject", inbox_id: id, paths: item.paths || [], summary: String(item.title || "").slice(0, 300) });
    return { ok: true, applied: [], conflicts: [], item: resolved };
  }

  if (item.kind === "vault_op") {
    const payload = item.payload || {};
    const op = String(payload.op || "").toLowerCase();
    const fromAbs = absIn(vaultRoot, payload.from) || (payload.fromAbs && path.resolve(payload.fromAbs));
    if (!fromAbs || !(await fs.promises.stat(fromAbs).catch(() => null))) {
      // Already moved (by hand, or applied earlier)? Then there is nothing left to do.
      const doneAbs = payload.toAbs ? path.resolve(payload.toAbs) : absIn(vaultRoot, payload.to);
      if (doneAbs && (await fs.promises.stat(doneAbs).catch(() => null))) {
        const resolved = inbox.resolveItem(vaultRoot, id, { state: "approved", by: who, now: now() });
        return { ok: true, applied: [], conflicts: [], alreadyDone: true, item: resolved };
      }
      return { ...out, error: "conflict", conflicts: [payload.from || ""], reasons: [{ path: payload.from || "", reason: "missing" }] };
    }
    const ts = new Date(now()).toISOString();
    const approval = { state: "approved", by: "human", ts, inbox_id: id };
    const actor = item.actor || "agent";
    const batchId = item.batch_id || "";
    let moved = false;
    try {
      if (op === "quarantine") {
        const journalUndo = require("./journalUndo.cjs");
        const rel = toPosix(path.relative(vaultRoot, fromAbs));
        const toAbs = await journalUndo.quarantineTarget(vaultRoot, rel);
        await fs.promises.mkdir(path.dirname(toAbs), { recursive: true });
        markSelf(fromAbs);
        markSelf(toAbs);
        await fs.promises.rename(fromAbs, toAbs);
        moved = true;
        const toRel = toPosix(path.relative(vaultRoot, toAbs));
        try {
          await j.append(vaultRoot, {
            batch_id: batchId,
            actor,
            kind: "note",
            tool: payload.tool || "quarantine",
            op: "quarantine",
            path: rel,
            path_from: rel,
            path_to: toRel,
            moved_to: toRel,
            created: false,
            approval,
          });
        } catch (error) {
          noteFailure(error, "approval-vault-op-journal");
        }
        out.applied.push(rel, toRel);
      } else if (op === "rename" || op === "move") {
        const { renameEntry, moveEntries } = require("./homeFileOps.cjs");
        let toAbs = payload.toAbs ? path.resolve(payload.toAbs) : absIn(vaultRoot, payload.to);
        if (!toAbs) return { ...out, error: "outside_vault" };
        const caseOnly = path.resolve(fromAbs).toLowerCase() === path.resolve(toAbs).toLowerCase() && fromAbs !== toAbs;
        if (!caseOnly && (await fs.promises.stat(toAbs).catch(() => null))) {
          return { ...out, error: "conflict", conflicts: [payload.to || ""], reasons: [{ path: payload.to || "", reason: "exists" }] };
        }
        const fromRel = toPosix(path.relative(vaultRoot, fromAbs));
        if (op === "rename") {
          const stem = path.basename(toAbs, path.extname(toAbs));
          await renameEntry({ rootPath: vaultRoot, rel: fromRel, newName: stem }, { requireRoot: false });
        } else {
          const destDirRel = toPosix(path.relative(vaultRoot, path.dirname(toAbs)));
          await fs.promises.mkdir(path.dirname(toAbs), { recursive: true });
          const { results } = await moveEntries(
            { rootPath: vaultRoot, items: [{ rel: fromRel }], destRootPath: vaultRoot, destDirRel: destDirRel === "." ? "" : destDirRel, onConflict: "ask" },
            { requireRoot: false },
          );
          const hit = results.find((r) => r.ok) || results[0];
          if (!hit?.ok) return { ...out, error: hit?.error || "move_failed" };
          if (hit.toPath) toAbs = hit.toPath;
        }
        moved = true;
        if (payload.relink !== false) {
          try {
            const { relinkMoves } = require("./linkRewrite.cjs");
            await relinkMoves(
              { rootPaths: [vaultRoot], moves: [{ oldPath: fromAbs, newPath: toAbs }], apply: true, tool: `${payload.tool || op}_relink` },
              { requireRoot: false },
            );
          } catch {
            /* link rewrite is best-effort after the move */
          }
        }
        const toRel = toPosix(path.relative(vaultRoot, toAbs));
        try {
          await j.append(vaultRoot, {
            batch_id: batchId,
            actor,
            kind: "note",
            tool: payload.tool || op,
            op,
            path: fromRel,
            path_from: fromRel,
            path_to: toRel,
            created: false,
            approval,
          });
        } catch (error) {
          noteFailure(error, "approval-vault-op-journal");
        }
        out.applied.push(fromRel, toRel);
      } else {
        return { ...out, error: "unknown_op" };
      }
    } catch (error) {
      noteFailure(error, "approval-vault-op");
      // If the file already moved but journaling failed earlier we still resolve below; here the
      // filesystem op itself failed, so leave the item pending for a retry.
      if (!moved) return { ...out, error: `write_failed: ${error?.message || error}` };
    }
    // Resolve even when journal append failed after a successful move — otherwise Approvals
    // stays pending while the source path is already gone (retry → conflict).
    const resolved = inbox.resolveItem(vaultRoot, id, { state: "approved", by: who, now: now() });
    return { ok: true, applied: out.applied, conflicts: [], item: resolved };
  }

  if (item.kind !== "batch") return { ...out, error: "unknown_kind" };
  const plans = Array.isArray(item.payload?.plans) ? item.payload.plans : [];
  if (!plans.length) return { ...out, error: "empty" };

  // 1) Check every plan before writing anything. A note that changed since the AI looked is
  // still fine when the AI's edit can be re-applied cleanly onto the current text.
  const ready = [];
  const reasons = [];
  for (const p of plans) {
    const abs = absIn(vaultRoot, p.path);
    if (!abs) return { ...out, error: "outside_vault" };
    const cur = await currentOf(abs, liveNote);
    const proposed = await proposedText(vaultRoot, p);
    if (proposed == null) return { ...out, error: "missing_proposed_text" };
    let next = lf(proposed);
    const fresh = p.created ? cur.text == null : cur.text != null && sha256(cur.text) === p.base_hash;
    let skip = false;
    if (!fresh) {
      if (cur.text != null && cur.text === next) skip = true; // already in place
      else if (!p.created && cur.text != null && p.base_hash) {
        const base = await getBlob(vaultRoot, p.base_hash).catch(() => null);
        const merged = base == null ? null : rebaseEdit(lf(base), next, cur.text);
        if (merged != null) next = merged;
        else if (force) { /* overwrite on purpose; the journal keeps the before-text for Undo */ }
        else { out.conflicts.push(p.path); reasons.push({ path: p.path, reason: "changed" }); }
      } else if (!p.created && cur.text == null) {
        out.conflicts.push(p.path);
        reasons.push({ path: p.path, reason: "missing" });
      } else if (!force) {
        out.conflicts.push(p.path);
        reasons.push({ path: p.path, reason: p.created ? "exists" : "changed" });
      }
    }
    if (!skip) ready.push({ p, abs, cur, next });
    else out.applied.push(p.path);
  }
  if (out.conflicts.length) return { ...out, error: "conflict", reasons };

  // 2) Apply, same shape as mcpFiles.commitPlan.
  const ts = new Date(now()).toISOString();
  const batchId = item.batch_id || "";
  const actor = item.actor || "agent";
  const approval = { state: "approved", by: "human", ts, inbox_id: id };
  for (const { p, abs, cur, next } of ready) {
    try {
      const before = cur.text == null ? null : cur.live ?? cur.raw;
      const crlf = cur.live == null && cur.raw != null && /\r\n/.test(cur.raw);
      const written = crlf ? next.replace(/\n/g, "\r\n") : next;
      const baseHash = before != null ? await putBlob(vaultRoot, before) : "";
      const newHash = await putBlob(vaultRoot, written);
      if (cur.live != null && liveNote) await liveNote.set(abs, next);
      else await atomicWrite(abs, written);
      await j.append(vaultRoot, {
        batch_id: batchId,
        actor,
        kind: "note",
        tool: item.payload?.tool || p.op || "approval",
        op: p.op || (p.created ? "create" : "edit"),
        path: toPosix(path.relative(vaultRoot, abs)),
        created: before == null,
        version: "",
        before_sha1: before == null ? "" : sha1(before),
        after_sha1: sha1(next),
        base_hash: baseHash,
        new_hash: newHash,
        approval,
      });
      out.applied.push(p.path);
    } catch (error) {
      noteFailure(error, "approval-apply");
      return { ...out, error: `write_failed: ${error?.message || error}` };
    }
  }
  const resolved = inbox.resolveItem(vaultRoot, id, { state: "approved", by: who, now: now() });
  return { ok: true, applied: out.applied, conflicts: [], item: resolved };
}

module.exports = { resolveApproval, payloadPlan, proposedText, currentOf, INLINE_TEXT_MAX };
