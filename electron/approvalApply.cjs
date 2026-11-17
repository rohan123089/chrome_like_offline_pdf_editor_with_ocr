/**
 * Resolving approvals-inbox items (Electron-free so tests can run it directly).
 * - kind "rule": rulesStore.setRuleStatus as the human (it resolves the inbox item itself).
 * - kind "batch" approved: every plan must still match its base (sha256 of the LF text the AI
 *   computed from; a created plan needs the file to still be absent). Any mismatch → conflicts,
 *   nothing written. Otherwise each note is written like mcpFiles.commitPlan does it: .versions
 *   snapshot, before/after blobs, liveNote for a note open in the app, a journal line under the
 *   ORIGINAL batch id with the AI actor and approval { state: "approved", by: "human", ts }.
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
 * Resolve one inbox item.
 * @param {string} vaultRoot
 * @param {string} id
 * @param {{ state: "approved"|"rejected", by?: object, liveNote?: object|null, journal?: object|null, now?: () => number }} opts
 * @returns {Promise<{ ok: boolean, applied: string[], conflicts: string[], error?: string, item?: object }>}
 */
async function resolveApproval(vaultRoot, id, { state, by = null, liveNote = null, journal = null, now = () => Date.now() } = {}) {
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

  if (item.kind !== "batch") return { ...out, error: "unknown_kind" };
  const plans = Array.isArray(item.payload?.plans) ? item.payload.plans : [];
  if (!plans.length) return { ...out, error: "empty" };

  // 1) Check every plan before writing anything.
  const ready = [];
  for (const p of plans) {
    const abs = absIn(vaultRoot, p.path);
    if (!abs) return { ...out, error: "outside_vault" };
    const cur = await currentOf(abs, liveNote);
    const next = await proposedText(vaultRoot, p);
    if (next == null) return { ...out, error: "missing_proposed_text" };
    const stale = p.created ? cur.text != null : cur.text == null || sha256(cur.text) !== p.base_hash;
    if (stale) out.conflicts.push(p.path);
    ready.push({ p, abs, cur, next: lf(next) });
  }
  if (out.conflicts.length) return { ...out, error: "conflict" };

  // 2) Apply, same shape as mcpFiles.commitPlan.
  const ts = new Date(now()).toISOString();
  const batchId = item.batch_id || "";
  const actor = item.actor || "agent";
  const approval = { state: "approved", by: "human", ts, inbox_id: id };
  for (const { p, abs, cur, next } of ready) {
    try {
      const before = cur.text == null ? null : cur.live ?? cur.raw;
      const version = before != null ? await j.writeVersion(vaultRoot, abs, before, { batchId, actor }) : null;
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
        version: version?.rel || "",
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
