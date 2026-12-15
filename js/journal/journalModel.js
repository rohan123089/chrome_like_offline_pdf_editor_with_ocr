/** Pure journal model for the History UI (no DOM). */

export const LAST_SEEN_KEY = "kula.journal.lastSeen.v1";

export function normalizeActor(actor) {
  if (actor && typeof actor === "object") {
    const client = String(actor.client || "").trim();
    const kind = actor.kind === "human" ? "human" : actor.kind === "ai" ? "ai" : actor.kind === "external" ? "external" : client ? "ai" : "human";
    return { kind, client, label: kind === "human" ? "You" : client || kind };
  }
  const s = String(actor || "").trim();
  if (!s) return { kind: "external", client: "", label: "Unknown" };
  const client = s.replace(/\s*\([^)]*\)\s*$/, "").trim() || s;
  return { kind: "ai", client, label: client };
}

const hasHashes = (e) =>
  e.created === true ||
  Boolean((e.before_sha256 || e.before_sha1 || e.base_hash) && (e.after_sha256 || e.after_sha1 || e.new_hash));

export function groupBatches(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const undoneIds = new Set(list.filter((e) => e && e.undo_of).map((e) => e.undo_of));
  const map = new Map();
  for (const e of list) {
    if (!e) continue;
    const id = e.batch_id || e.id || `${e.ts}:${e.path}`;
    let b = map.get(id);
    if (!b) {
      const a = normalizeActor(e.actor);
      b = { batchId: id, ts: 0, actor: a, client: a.client, tool: e.tool || "", taskId: e.task_id || "", paths: [], ops: [], entries: [], undone: false, undoable: false };
      map.set(id, b);
    }
    b.entries.push(e);
    b.ts = Math.max(b.ts, entryTs(e));
    if (e.tool && !b.tool) b.tool = e.tool;
    if (e.task_id && !b.taskId) b.taskId = e.task_id;
    if (e.path && !b.paths.includes(e.path)) b.paths.push(e.path);
    if (e.op && !b.ops.includes(e.op)) b.ops.push(e.op);
  }
  const out = [...map.values()];
  for (const b of out) {
    b.undone = undoneIds.has(b.batchId);
    b.isUndo = b.entries.every((e) => e.undo_of);
    b.undoable = !b.undone && !b.isUndo && b.entries.some(hasHashes);
  }
  return out.sort((x, y) => y.ts - x.ts);
}

export function filterBatches(batches, { client, actorKind, taskId, sinceTs, text } = {}) {
  const needle = String(text || "").trim().toLowerCase();
  return (batches || []).filter((b) => {
    if (client && b.client !== client) return false;
    if (actorKind && b.actor.kind !== actorKind) return false;
    if (taskId && b.taskId !== taskId) return false;
    if (sinceTs && !(b.ts > sinceTs)) return false;
    if (needle) {
      const hay = [b.client, b.tool, b.taskId, ...b.paths, ...b.entries.map((e) => e.reason || e.summary || "")].join("\n").toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

export function findCollisions(entries, { windowMs = 60 * 60 * 1000 } = {}) {
  const byPath = new Map();
  for (const e of entries || []) {
    if (!e || !e.path || e.undo_of) continue;
    const a = normalizeActor(e.actor);
    const key = a.kind === "human" ? "human" : a.client || a.label;
    if (!byPath.has(e.path)) byPath.set(e.path, []);
    byPath.get(e.path).push({ ts: entryTs(e), key, label: a.label });
  }
  const out = [];
  for (const [path, rows] of byPath) {
    rows.sort((x, y) => x.ts - y.ts);
    let found = null;
    for (let i = 0; i < rows.length && !found; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        if (rows[j].ts - rows[i].ts > windowMs) break;
        if (rows[j].key !== rows[i].key) {
          const inWin = rows.filter((r) => r.ts >= rows[i].ts && r.ts <= rows[i].ts + windowMs);
          found = { path, actors: [...new Set(inWin.map((r) => r.label))], firstTs: inWin[0].ts, lastTs: inWin[inWin.length - 1].ts };
          break;
        }
      }
    }
    if (found) out.push(found);
  }
  return out.sort((x, y) => y.lastTs - x.lastTs);
}

/** Journal ts is an ISO string (journal.cjs); tests and older callers may pass epoch ms. */
export function entryTs(e) {
  const v = e?.ts;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = Number(v);
  if (v !== "" && v != null && Number.isFinite(n)) return n;
  const d = Date.parse(String(v || ""));
  return Number.isFinite(d) ? d : 0;
}

export function pathHistory(entries, relPath) {
  return (entries || [])
    .filter((e) => e && e.path === relPath)
    .map((e) => ({
      id: e.id, batchId: e.batch_id, ts: entryTs(e), actor: normalizeActor(e.actor), op: e.op || "",
      tool: e.tool || "", reason: e.reason || e.summary || "", diff: e.diff || "", undoOf: e.undo_of || "", entry: e,
    }))
    .sort((a, b) => a.ts - b.ts);
}

/** Default window for merging consecutive human autosaves in the Docs-style version list. */
export const COALESCE_MS = 2 * 60 * 1000;

/**
 * Docs-style version rows for one note (newest first).
 * Each row is a point-in-time after a write (`new_hash`). Consecutive human edits within
 * `windowMs` coalesce into one "Editing" row pointing at the latest hash in the burst.
 * AI / restore / other ops stay one row each.
 */
export function coalesceVersions(entries, relPath, { windowMs = COALESCE_MS } = {}) {
  const rows = pathHistory(entries, relPath).filter((r) => {
    const e = r.entry || {};
    return Boolean(e.new_hash) || e.created === true || Boolean(e.base_hash) || Boolean(e.version);
  });
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const e = r.entry || {};
    const human = r.actor.kind === "human" && !r.undoOf && r.op !== "restore";
    if (human && out.length) {
      const prev = out[out.length - 1];
      if (prev.coalesced && prev.actor.kind === "human" && r.ts - prev._firstTs <= windowMs) {
        prev.ts = r.ts;
        prev.batchId = r.batchId;
        prev.hash = e.new_hash || prev.hash;
        prev.baseHash = e.base_hash || prev.baseHash;
        prev.count += 1;
        prev.entry = e;
        prev.id = r.id || prev.id;
        continue;
      }
    }
    out.push({
      id: r.id || `${r.batchId}:${r.ts}`,
      batchId: r.batchId,
      ts: r.ts,
      _firstTs: r.ts,
      actor: r.actor,
      op: r.op || "change",
      tool: r.tool || "",
      reason: r.reason || "",
      undoOf: r.undoOf || "",
      hash: e.new_hash || "",
      baseHash: e.base_hash || "",
      version: e.version || "",
      created: Boolean(e.created),
      coalesced: Boolean(human),
      count: 1,
      entry: e,
      restorable: Boolean(e.new_hash) || Boolean(e.base_hash) || Boolean(e.version),
    });
  }
  for (const row of out) delete row._firstTs;
  return out.reverse();
}

export function readLastSeen(storage) {
  try {
    const n = Number(storage?.getItem(LAST_SEEN_KEY));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch { return 0; }
}

export function writeLastSeen(storage, ts) {
  try { storage?.setItem(LAST_SEEN_KEY, String(Number(ts) || Date.now())); return !!storage; } catch { return false; }
}

/* ---------- approvals ---------- */
const tsMs = (v) => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const n = Date.parse(String(v || ""));
  return Number.isFinite(n) ? n : 0;
};
/** ts may be epoch ms or an ISO string (created_ts). */
export const approvalTs = (item) => tsMs(item?.ts ?? item?.created_ts);

export function approvalKindLabel(item) {
  if (!item) return "Change";
  if (item.kind === "rule") return "Rule proposal";
  const text = `${item.title || ""} ${item.reason || ""}`.toLowerCase();
  if (item.kind === "vault_op") {
    const op = String(item.payload?.op || "").toLowerCase();
    if (op === "quarantine" || /\bquarantine\b/.test(text)) return "Quarantine";
    return "Rename/move";
  }
  if (/\bquarantine\b/.test(text)) return "Quarantine";
  if (/\b(rename|renamed|move|moved|moving)\b/.test(text)) return "Rename/move";
  if (item.kind === "batch") {
    const paths = (item.paths || []).map((p) => String(p).replace(/\\/g, "/"));
    const rules = paths.length > 0 && paths.every((p) => /^Rules\//i.test(p)) || /\brules?\b/.test(text);
    return rules ? "AI change to rules" : "AI note edit";
  }
  return "Change";
}

/** Pending first, then newest first within each group. Does not mutate. */
export function sortApprovals(items) {
  const rank = (i) => (i.state && i.state !== "pending" ? 1 : 0);
  return [...(items || [])].filter(Boolean).sort((a, b) => rank(a) - rank(b) || approvalTs(b) - approvalTs(a) || String(b.id).localeCompare(String(a.id)));
}

export function pendingCount(items) {
  return (items || []).filter((i) => i && (i.state || "pending") === "pending").length;
}

const normPath = (p) => String(p || "").replace(/\\/g, "/");

/** "Notes/Cardio/heart.md" → { name: "heart.md", dir: "Notes/Cardio" }. */
export function splitPath(p) {
  const s = normPath(p).replace(/\/+$/, "");
  const i = s.lastIndexOf("/");
  return i < 0 ? { name: s, dir: "" } : { name: s.slice(i + 1), dir: s.slice(0, i) };
}

/** Last two folders of a path, so long vault paths stay readable: "a/b/c/d" → "…/c/d". */
export function shortDir(dir, keep = 2) {
  const parts = normPath(dir).split("/").filter(Boolean);
  if (parts.length <= keep) return parts.join("/");
  return `…/${parts.slice(-keep).join("/")}`;
}

/**
 * Group pending approvals so they can be scanned and cleared in bulk: moves/renames by their
 * destination folder, quarantines together, note edits and rules in their own groups.
 * Returns [{ key, title, items }] in first-seen order of the (already sorted) items.
 */
export function groupApprovals(items) {
  const groups = new Map();
  for (const it of items || []) {
    if (!it) continue;
    const label = approvalKindLabel(it);
    let key = label;
    let title = label;
    if (label === "Rename/move") {
      const dir = it.kind === "vault_op" && it.to ? splitPath(it.to).dir : splitPath((it.paths || [])[1] || (it.paths || [])[0] || "").dir;
      key = `move:${dir}`;
      title = dir ? `Rename / move into ${shortDir(dir, 3)}` : "Rename / move to the vault root";
    } else if (label === "AI note edit") title = "AI note edits";
    else if (label === "Rule proposal") title = "Rule proposals";
    else if (label === "AI change to rules") title = "AI changes to rules";
    else if (label === "Quarantine") title = "Move to quarantine";
    if (!groups.has(key)) groups.set(key, { key, title, items: [] });
    groups.get(key).items.push(it);
  }
  return [...groups.values()];
}

/** A plain-words explanation for an approval that could not be applied, plus what to do. */
export function conflictHelp(res, item) {
  const r = (res?.reasons && res.reasons[0]) || {};
  const name = splitPath(r.path || (res?.conflicts || [])[0] || "").name || "that file";
  if (r.reason === "missing") return { text: `${name} is no longer where the AI expected it, and nothing is at the new place either, so there is nothing to apply. It was probably moved or deleted since.`, fix: "reject" };
  if (r.reason === "exists" && item?.kind === "vault_op") return { text: `A file named ${name} already exists at the destination, so Kula won't overwrite it.`, fix: "reject" };
  if (r.reason === "exists") return { text: `${name} was created by someone else since the AI proposed it.`, fix: "force" };
  return { text: `You edited ${name} after the AI proposed this, in the same spot, so the two edits can't be combined automatically.`, fix: "force" };
}

const TOOL_LABELS = {
  md_write: "Wrote the note", md_edit: "Edited text", md_append: "Added to the end", md_prepend: "Added to the top",
  md_insert: "Inserted text", md_replace: "Replaced text", md_batch: "Edited several places", md_write_many: "Wrote several notes",
  md_set_property: "Changed a property", md_move: "Moved the note", md_rename: "Renamed the note", md_delete: "Deleted the note",
  quarantine: "Moved to quarantine", file_write: "Saved the file", json_set: "Changed a setting",
  create: "Created the note", edit: "Edited", restore: "Restored an earlier version", move: "Moved the note", rename: "Renamed the note",
  save: "Saved", change: "Changed",
};

/** Plain-words label for a journal tool/op name ("md_edit" → "Edited text"). */
export function toolLabel(name, { created = false } = {}) {
  const key = String(name || "").toLowerCase();
  if (created && (key === "md_write" || key === "create" || !key)) return "Created the note";
  if (TOOL_LABELS[key]) return TOOL_LABELS[key];
  const words = key.replace(/^md_/, "").replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Changed";
}
