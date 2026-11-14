/**
 * Agent change journal (Electron-free so tests can run it directly).
 * - `.journal/<device>/<YYYY-MM-DD>.jsonl` in the vault: one JSON line per apply (LOCKED path).
 * - `.versions/<vault-relative path>/<UTC>-<batch_id>.md`: the note as it was before an apply,
 *   with frontmatter (path, batch_id, actor, ts). Undo for notes restores from these.
 * - Pending map for dryRun: a planned change waits here (nothing on disk) until it's applied.
 * Agent/MCP append via mcpFiles; note editor / Study / recorder append via vaultWrite.cjs
 * (same createJournal.append — do not invent a second sidecar).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const JOURNAL_DIR = ".journal";
const VERSIONS_DIR = ".versions";
const PENDING_TTL_MS = 15 * 60 * 1000;
const PENDING_MAX = 50;
const DIFF_CONTEXT = 3;
const DIFF_MAX_CHARS = 20000;
const LCS_MAX_CELLS = 4_000_000;

const toPosix = (p) => String(p).split(path.sep).join("/");

function newBatchId() {
  return crypto.randomBytes(6).toString("hex");
}

/** Folder-safe device name (the journal keeps one folder per device so sync never collides). */
function deviceName(raw) {
  const s = String(raw || os.hostname() || "device").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 60);
  return s || "device";
}

/** 2026-11-13T19:20:00.123Z → 2026-11-13T19-20-00-123Z (safe in Windows file names, sorts by time). */
function stampOf(ts) {
  return new Date(ts).toISOString().replace(/[:.]/g, "-");
}

function sha1(data) {
  return crypto.createHash("sha1").update(data).digest("hex");
}

/** Frontmatter value on one line (JSON strings are valid YAML). */
const fmValue = (v) => JSON.stringify(String(v ?? ""));

/** Header + the note's text exactly as it was (CRLF kept). */
function versionFile({ relPath, batchId, actor, ts }, body) {
  const head = ["---", `path: ${fmValue(relPath)}`, `batch_id: ${fmValue(batchId)}`, `actor: ${fmValue(actor)}`, `ts: ${fmValue(new Date(ts).toISOString())}`, "---", ""].join("\n");
  return `${head}${body}`;
}

/** { meta: { path, batch_id, actor, ts }, body } from a .versions file's text. */
function parseVersion(raw) {
  const text = String(raw).replace(/^\uFEFF/, "");
  if (!text.startsWith("---\n")) return { meta: {}, body: text };
  const end = text.indexOf("\n---\n", 3);
  if (end < 0) return { meta: {}, body: text };
  const meta = {};
  for (const line of text.slice(4, end).split("\n")) {
    const m = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    try {
      meta[m[1]] = JSON.parse(m[2]);
    } catch {
      meta[m[1]] = m[2];
    }
  }
  return { meta, body: text.slice(end + 5) };
}

/** Line diff of two texts as one unified-style hunk (changed middle + a few context lines). */
function unifiedDiff(before, after, label = "note") {
  const a = String(before ?? "").split("\n");
  const b = String(after ?? "").split("\n");
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre += 1;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf += 1;
  if (pre === a.length && pre === b.length) return "";
  const midA = a.slice(pre, a.length - suf);
  const midB = b.slice(pre, b.length - suf);
  const ops = [];
  if (midA.length * midB.length <= LCS_MAX_CELLS) {
    // LCS table over the changed middle only.
    const w = midB.length + 1;
    const t = new Uint32Array((midA.length + 1) * w);
    for (let i = midA.length - 1; i >= 0; i -= 1) {
      for (let j = midB.length - 1; j >= 0; j -= 1) {
        t[i * w + j] = midA[i] === midB[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        ops.push([" ", midA[i]]);
        i += 1;
        j += 1;
      } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) ops.push(["-", midA[i++]]);
      else ops.push(["+", midB[j++]]);
    }
    while (i < midA.length) ops.push(["-", midA[i++]]);
    while (j < midB.length) ops.push(["+", midB[j++]]);
  } else {
    for (const l of midA) ops.push(["-", l]);
    for (const l of midB) ops.push(["+", l]);
  }
  const ctxBefore = a.slice(Math.max(0, pre - DIFF_CONTEXT), pre).map((l) => [" ", l]);
  const ctxAfter = a.slice(a.length - suf, a.length - suf + DIFF_CONTEXT).map((l) => [" ", l]);
  const all = [...ctxBefore, ...ops, ...ctxAfter];
  const startA = pre - ctxBefore.length + 1;
  const oldN = all.filter(([k]) => k !== "+").length;
  const newN = all.filter(([k]) => k !== "-").length;
  const out = [`--- ${label}`, `+++ ${label} (proposed)`, `@@ -${startA},${oldN} +${startA},${newN} @@`, ...all.map(([k, l]) => `${k}${l}`)].join("\n");
  return out.length > DIFF_MAX_CHARS ? `${out.slice(0, DIFF_MAX_CHARS)}\n… (diff truncated)` : out;
}

/**
 * @param {{ device?: string, now?: () => number }} [opts]
 */
function createJournal(opts = {}) {
  const now = opts.now || (() => Date.now());
  const device = deviceName(opts.device);
  /** batch id → { batchId, owner, actor, ts, plans, tool } */
  const pending = new Map();

  /** Append one line to the vault's journal for today. Never throws (history must not block an edit). */
  async function append(vaultRoot, entry) {
    if (!vaultRoot) return null;
    const { ts: given, ...rest } = entry;
    const line = { ts: new Date(given || now()).toISOString(), device, ...rest };
    try {
      const dir = path.join(vaultRoot, JOURNAL_DIR, device);
      await fs.promises.mkdir(dir, { recursive: true });
      const file = path.join(dir, `${line.ts.slice(0, 10)}.jsonl`);
      await fs.promises.appendFile(file, `${JSON.stringify(line)}\n`, "utf8");
      return file;
    } catch {
      return null;
    }
  }

  /** Copy `body` (the note before the change) into .versions; returns { file, rel } or null. */
  async function writeVersion(vaultRoot, absNote, body, { batchId, actor }) {
    if (!vaultRoot) return null;
    try {
      const ts = now();
      const relPath = toPosix(path.relative(vaultRoot, absNote));
      const dir = path.join(vaultRoot, VERSIONS_DIR, ...relPath.split("/"));
      await fs.promises.mkdir(dir, { recursive: true });
      const file = path.join(dir, `${stampOf(ts)}-${batchId}.md`);
      await fs.promises.writeFile(file, versionFile({ relPath, batchId, actor, ts }, body), "utf8");
      return { file, rel: toPosix(path.relative(vaultRoot, file)), relPath };
    } catch {
      return null;
    }
  }

  async function readVersion(file) {
    return parseVersion(await fs.promises.readFile(file, "utf8"));
  }

  function sweep() {
    const cutoff = now() - PENDING_TTL_MS;
    for (const [id, p] of pending) if (p.ts < cutoff) pending.delete(id);
    while (pending.size > PENDING_MAX) pending.delete(pending.keys().next().value);
  }

  /** Park a planned change; returns its batch id. */
  function putPending({ batchId = newBatchId(), owner = "", actor = "", tool = "", plans }) {
    sweep();
    pending.set(batchId, { batchId, owner, actor, tool, ts: now(), plans });
    return batchId;
  }

  function getPending(batchId) {
    sweep();
    return pending.get(String(batchId || "")) || null;
  }

  /**
   * Read recent journal lines under a vault (this device's folder, newest day files first).
   * @param {string} vaultRoot
   * @param {{ since?: string|number, limit?: number, pathContains?: string }} [opts]
   */
  async function list(vaultRoot, { since = "", limit = 100, pathContains = "" } = {}) {
    if (!vaultRoot) return { device, entries: [], truncated: false };
    const dir = path.join(vaultRoot, JOURNAL_DIR, device);
    let files = [];
    try {
      files = (await fs.promises.readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/i.test(f)).sort().reverse();
    } catch {
      return { device, entries: [], truncated: false };
    }
    const sinceMs = since ? Date.parse(String(since)) : 0;
    const sinceOk = Number.isFinite(sinceMs) ? sinceMs : 0;
    const needle = String(pathContains || "").toLowerCase();
    const max = Math.max(1, Math.min(500, Number(limit) || 100));
    const entries = [];
    let truncated = false;
    for (const f of files) {
      const raw = await fs.promises.readFile(path.join(dir, f), "utf8").catch(() => "");
      const lines = raw.split("\n").filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        let row;
        try {
          row = JSON.parse(lines[i]);
        } catch {
          continue;
        }
        const ts = Date.parse(row.ts || "");
        if (sinceOk && Number.isFinite(ts) && ts < sinceOk) continue;
        if (needle && !String(row.path || "").toLowerCase().includes(needle) && !String(row.summary || "").toLowerCase().includes(needle)) continue;
        entries.push(row);
        if (entries.length >= max) {
          truncated = true;
          break;
        }
      }
      if (truncated) break;
    }
    return { device, vault: vaultRoot, entries, truncated };
  }

  return {
    device,
    append,
    writeVersion,
    readVersion,
    list,
    putPending,
    getPending,
    dropPending: (id) => pending.delete(String(id || "")),
    pendingCount: () => pending.size,
  };
}

module.exports = { createJournal, newBatchId, deviceName, unifiedDiff, parseVersion, versionFile, stampOf, sha1, JOURNAL_DIR, VERSIONS_DIR };
