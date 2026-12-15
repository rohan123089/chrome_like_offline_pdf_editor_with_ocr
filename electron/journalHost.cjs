/**
 * J2/J3 IPC for the History UI: `journal-*` channels behind window.electronAPI.journal.
 * Not wired here; main.cjs calls registerJournalIpc(ipcMain, { getVaultRoots }) and preload
 * exposes preloadApi(ipcRenderer) as `journal`.
 *
 * Channels (payload → return):
 * - journal-changes        { since?, limit?, vaultRoot? } → { entries[], truncated, devices[] } newest first
 * - journal-history        { path }                       → { vaultRoot, path, entries[] } oldest first
 * - journal-undo-batch     { batchId, resolve?, vaultRoot?, path? }
 *                          → { ok, batchId, restored[], conflicts[{ path, current, before, after }], skipped[], vaultRoot, error? }
 * - journal-blob           { path | vaultRoot, hash }     → text or null
 * - journal-version-text   { path, hash? | batchId?, which? } → { text, hash, which, batchId, path, error? }
 * - journal-restore-version { path, hash? | batchId?, which? } → { ok, path, batchId, error?, mtimeMs? }
 * - journal-health         ()                             → { failures, lastError, lastFailureTs }
 * - journal-last-ai-batch  { vaultRoot? }                 → { batchId, ts, actor, device, paths[], entries[], vaultRoot } or null
 * - journal-approvals      { state? = "pending", vaultRoot? }
 *                          → { items: [{ ...inbox item without payload, vaultRoot,
 *                                        diffs?: [{ path, created, diff, conflict }] (batch), body?: string (rule) }] }
 * - journal-resolve-approval { id, vaultRoot?, state: "approved"|"rejected" }
 *                          → { ok, applied: [paths], conflicts: [paths], vaultRoot, error? }
 * - journal-get-policy     ()                             → "risky" | "edits"
 * - journal-set-policy     "risky" | "edits"              → "risky" | "edits"
 *
 * Undo and approve go through deps.getLiveNote() so a note open in the editor is changed there
 * (the editor never keeps, and autosaves over, the old text).
 */

const fs = require("node:fs");
const path = require("node:path");

// Lazy so preload can require this file for preloadApi without loading the journal modules.
const mods = () => ({ ...require("./journal.cjs"), ...require("./vaultWrite.cjs"), ...require("./journalUndo.cjs") });
const approvalMods = () => ({ inbox: require("./approvalInbox.cjs"), apply: require("./approvalApply.cjs"), tiers: require("./approvalTiers.cjs") });
const HUMAN_UI = { kind: "human", client: "app-ui", session: "" };
const vaultRootFor = (p) => mods().vaultRootFor(p);

const CHANGES_MAX = 500;
const toPosix = (p) => String(p).split(path.sep).join("/");
const keyOf = (p) => path.resolve(String(p)).toLowerCase();

/** The vault (folder with .obsidian) at or above an absolute path, or "". */
async function vaultAt(p) {
  if (typeof p !== "string" || !path.isAbsolute(p)) return "";
  return vaultRootFor(path.join(p, "_"));
}

/** Vaults for the given roots (pinned folders resolve to the vault around/at them), deduped. */
async function vaultsOf(roots) {
  const out = [];
  for (const r of roots || []) {
    const p = typeof r === "string" ? r : r?.path;
    const v = await vaultAt(p);
    if (v && !out.some((x) => keyOf(x) === keyOf(v))) out.push(v);
  }
  return out;
}

/**
 * @param {{
 *   getVaultRoots: () => Array<string|{ path: string }> | Promise<Array<string|{ path: string }>>,
 *   getLiveNote?: () => ({ get: (abs: string) => Promise<string|null>, set: (abs: string, text: string) => Promise<any> } | null),
 *   getApprovalPolicy?: () => string,
 *   setApprovalPolicy?: (policy: string) => any,
 * }} deps
 */
function createJournalApi({ getVaultRoots = () => [], getLiveNote = () => null, getApprovalPolicy = null, setApprovalPolicy = null } = {}) {
  const { readMerged, getBlob, health, getJournal, undoBatch, batchEntries, historyFor, lastAiBatch, unifiedDiff, versionText, restoreVersion } = mods();
  const liveNow = () => {
    try {
      return getLiveNote?.() || null;
    } catch {
      return null;
    }
  };
  async function allVaults() {
    return vaultsOf(await Promise.resolve(getVaultRoots()).catch(() => []));
  }

  /** Vaults a request is about: its vaultRoot, the vault around its path, else every known vault. */
  async function targetVaults({ vaultRoot = "", path: p = "" } = {}) {
    if (vaultRoot) {
      const v = await vaultAt(vaultRoot);
      return v ? [v] : [];
    }
    if (p) {
      const v = await vaultRootFor(p);
      return v ? [v] : [];
    }
    return allVaults();
  }

  async function changes({ since = "", limit = 100, vaultRoot = "" } = {}) {
    const max = Math.max(1, Math.min(CHANGES_MAX, Number(limit) || 100));
    const vaults = await targetVaults({ vaultRoot });
    const entries = [];
    const devices = new Set();
    let truncated = false;
    for (const v of vaults) {
      const res = await readMerged(v, { since, limit: max, order: "desc" });
      truncated = truncated || res.truncated;
      for (const d of res.devices) devices.add(d);
      for (const e of res.entries) entries.push({ ...e, vaultRoot: v });
    }
    entries.sort((a, b) => (Date.parse(b.ts || "") || 0) - (Date.parse(a.ts || "") || 0));
    if (entries.length > max) {
      entries.length = max;
      truncated = true;
    }
    return { entries, truncated, devices: [...devices].sort() };
  }

  async function history({ path: p = "" } = {}) {
    if (typeof p !== "string" || !path.isAbsolute(p)) return { vaultRoot: "", path: String(p || ""), entries: [] };
    const vaultRoot = await vaultRootFor(p);
    if (!vaultRoot) return { vaultRoot: "", path: p, entries: [] };
    const rel = toPosix(path.relative(vaultRoot, p));
    return { vaultRoot, path: rel, entries: await historyFor(vaultRoot, rel) };
  }

  async function undo({ batchId = "", resolve = "", vaultRoot = "", path: p = "" } = {}) {
    const id = String(batchId || "");
    const empty = { ok: false, batchId: id, restored: [], conflicts: [], skipped: [], vaultRoot: "" };
    if (!id) return { ...empty, error: "not_found" };
    for (const v of await targetVaults({ vaultRoot, path: p })) {
      if (!(await batchEntries(v, id)).entries.length) continue;
      const res = await undoBatch(v, id, { resolve: resolve === "restore" ? "restore" : "", journal: getJournal(), liveNote: liveNow() });
      return { ...res, vaultRoot: v };
    }
    return { ...empty, error: "not_found" };
  }

  async function blob({ path: p = "", vaultRoot = "", hash = "" } = {}) {
    const [v] = await targetVaults({ vaultRoot, path: p });
    if (!v) return null;
    return getBlob(v, String(hash || ""));
  }

  /** Docs-style snapshot: full text for a blob hash or a batch's before/after image. */
  async function version({ path: p = "", hash = "", batchId = "", which = "after", vaultRoot = "" } = {}) {
    const [v] = await targetVaults({ vaultRoot, path: p });
    if (!v) return { text: null, hash: "", which: which === "before" ? "before" : "after", batchId: "", path: "", error: "no_vault" };
    const rel = p && path.isAbsolute(p) ? toPosix(path.relative(v, p)) : toPosix(p || "");
    return versionText(v, { hash, batchId, path: rel.startsWith("..") ? "" : rel, which });
  }

  /** Write a historical snapshot into the note (live editor if open). */
  async function restore({ path: p = "", hash = "", batchId = "", which = "after", vaultRoot = "" } = {}) {
    if (typeof p !== "string" || !path.isAbsolute(p)) return { ok: false, path: "", batchId: "", error: "bad_path" };
    const v = vaultRoot ? (await vaultAt(vaultRoot)) || (await vaultRootFor(p)) : await vaultRootFor(p);
    if (!v) return { ok: false, path: "", batchId: "", error: "no_vault" };
    return restoreVersion(v, p, {
      hash,
      batchId,
      which,
      actor: HUMAN_UI,
      journal: getJournal(),
      liveNote: liveNow(),
    });
  }

  async function lastAi({ vaultRoot = "" } = {}) {
    let best = null;
    for (const v of await targetVaults({ vaultRoot })) {
      const hit = await lastAiBatch(v);
      if (hit && (!best || (Date.parse(hit.ts) || 0) > (Date.parse(best.ts) || 0))) best = { ...hit, vaultRoot: v };
    }
    return best;
  }

  /** Pending (or other state) approval items with diffs (batch) or the rule text (rule). */
  async function approvals({ state = "pending", vaultRoot = "" } = {}) {
    const { inbox, apply } = approvalMods();
    const wanted = ["pending", "approved", "rejected", "all"].includes(state) ? state : "pending";
    const live = liveNow();
    const items = [];
    for (const v of await targetVaults({ vaultRoot })) {
      for (const it of inbox.listItems(v, { state: wanted })) {
        const { payload, ...rest } = it;
        const row = { ...rest, vaultRoot: v };
        if (it.kind === "batch" && Array.isArray(payload?.plans)) {
          row.diffs = [];
          for (const p of payload.plans) {
            const abs = path.join(v, ...String(p.path || "").split("/"));
            const cur = await apply.currentOf(abs, live);
            const next = (await apply.proposedText(v, p)) ?? "";
            const conflict = it.state === "pending" && (p.created ? cur.text != null : cur.text == null || mods().sha256(cur.text) !== p.base_hash);
            row.diffs.push({ path: p.path, created: Boolean(p.created), conflict, diff: unifiedDiff(cur.text ?? "", next.replace(/\r\n?/g, "\n"), p.path) });
          }
        } else if (it.kind === "vault_op" && payload) {
          const norm = (x) => String(x || "").replace(/\\/g, "/");
          row.op = String(payload.op || "").toLowerCase();
          row.from = norm(payload.from);
          row.to = norm(payload.to);
          if (it.state === "pending") {
            const exists = async (rel) => {
              const abs = rel ? path.join(v, ...norm(rel).split("/")) : "";
              return abs ? Boolean(await fs.promises.stat(abs).catch(() => null)) : false;
            };
            const fromOk = await exists(payload.from);
            const toOk = row.op === "quarantine" ? false : await exists(payload.to);
            row.opStatus = !fromOk ? (toOk ? "done" : "missing") : toOk ? "blocked" : "ready";
          }
        } else if (it.kind === "rule" && payload?.slug) {
          const file = path.join(v, "Rules", `${payload.slug}.md`);
          row.body = await fs.promises.readFile(file, "utf8").catch(() => "");
          row.slug = payload.slug;
        }
        items.push(row);
      }
    }
    items.sort((a, b) => String(b.created_ts).localeCompare(String(a.created_ts)) || String(b.id).localeCompare(String(a.id)));
    return { items };
  }

  /** Approve or reject one item (the human, from the app). */
  async function resolveApproval({ id = "", vaultRoot = "", state = "", force = false } = {}) {
    const { inbox, apply } = approvalMods();
    const empty = { ok: false, applied: [], conflicts: [], vaultRoot: "" };
    if (state !== "approved" && state !== "rejected") return { ...empty, error: "bad_state" };
    for (const v of await targetVaults({ vaultRoot })) {
      if (!inbox.getItem(v, String(id || ""))) continue;
      const res = await apply.resolveApproval(v, String(id), { state, by: HUMAN_UI, liveNote: liveNow(), journal: getJournal(), force: Boolean(force) });
      const { item: _item, ...rest } = res;
      return { ...rest, vaultRoot: v };
    }
    return { ...empty, error: "not_found" };
  }

  function getPolicy() {
    const { tiers } = approvalMods();
    try {
      return tiers.normalizePolicy(getApprovalPolicy?.());
    } catch {
      return tiers.DEFAULT_POLICY;
    }
  }

  async function setPolicy(policy) {
    const { tiers } = approvalMods();
    if (!tiers.POLICIES.includes(String(policy || ""))) throw new Error('Approval policy must be "risky" or "edits".');
    if (!setApprovalPolicy) throw new Error("The approval setting isn't available yet.");
    await setApprovalPolicy(String(policy));
    return getPolicy();
  }

  return {
    changes,
    history,
    undoBatch: undo,
    blob,
    versionText: version,
    restoreVersion: restore,
    health: () => health(),
    lastAiBatch: lastAi,
    approvals,
    resolveApproval,
    getPolicy,
    setPolicy,
  };
}

/**
 * Register the journal-* IPC handlers.
 * @param {{ handle: (channel: string, fn: Function) => void }} ipcMain
 * @param {{ getVaultRoots: Function, getLiveNote?: Function, getApprovalPolicy?: Function, setApprovalPolicy?: Function }} deps
 */
function registerJournalIpc(ipcMain, deps = {}) {
  const api = createJournalApi(deps);
  ipcMain.handle("journal-changes", (_e, args) => api.changes(args || {}));
  ipcMain.handle("journal-history", (_e, args) => api.history(args || {}));
  ipcMain.handle("journal-undo-batch", (_e, args) => api.undoBatch(args || {}));
  ipcMain.handle("journal-blob", (_e, args) => api.blob(args || {}));
  ipcMain.handle("journal-version-text", (_e, args) => api.versionText(args || {}));
  ipcMain.handle("journal-restore-version", (_e, args) => api.restoreVersion(args || {}));
  ipcMain.handle("journal-health", () => api.health());
  ipcMain.handle("journal-last-ai-batch", (_e, args) => api.lastAiBatch(args || {}));
  ipcMain.handle("journal-approvals", (_e, args) => api.approvals(args || {}));
  ipcMain.handle("journal-resolve-approval", (_e, args) => api.resolveApproval(args || {}));
  ipcMain.handle("journal-get-policy", () => api.getPolicy());
  ipcMain.handle("journal-set-policy", (_e, policy) => api.setPolicy(policy));
  return api;
}

/** For preload: `journal: require("./journalHost.cjs").preloadApi(ipcRenderer)`. */
function preloadApi(ipcRenderer) {
  return {
    changes: (opts = {}) => ipcRenderer.invoke("journal-changes", opts),
    history: (opts = {}) => ipcRenderer.invoke("journal-history", opts),
    undoBatch: (opts = {}) => ipcRenderer.invoke("journal-undo-batch", opts),
    blob: (opts = {}) => ipcRenderer.invoke("journal-blob", opts),
    versionText: (opts = {}) => ipcRenderer.invoke("journal-version-text", opts),
    restoreVersion: (opts = {}) => ipcRenderer.invoke("journal-restore-version", opts),
    health: () => ipcRenderer.invoke("journal-health"),
    lastAiBatch: (opts = {}) => ipcRenderer.invoke("journal-last-ai-batch", opts),
    approvals: (opts = {}) => ipcRenderer.invoke("journal-approvals", opts),
    resolveApproval: (opts = {}) => ipcRenderer.invoke("journal-resolve-approval", opts),
    getPolicy: () => ipcRenderer.invoke("journal-get-policy"),
    setPolicy: (policy) => ipcRenderer.invoke("journal-set-policy", policy),
  };
}

module.exports = { registerJournalIpc, createJournalApi, preloadApi };
