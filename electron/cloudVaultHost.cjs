/**
 * Kula's online copy: setup, folder choices, backing up, storage numbers, and Claude's suggested edits,
 * for the Settings page. All the real work is in electron/cloudVault/*; this file only holds the person's
 * settings (keys sealed with the OS secure store) and exposes it to the window.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const keysLib = require("./cloudVault/keys.cjs");
const { createClient } = require("./cloudVault/client.cjs");
const { runSync, walk } = require("./cloudVault/sync.cjs");
const F = require("./cloudVault/files.cjs");
const { applyPending, diskApplier } = require("./cloudVault/apply.cjs");
const { deployKulaMcp } = require("./cloudVault/deploy.cjs");
const { isIgnored } = require("./kulaIgnore.cjs");

const FREE_BYTES = 10 * 1e9;
const EVERY_MS = 10 * 60 * 1000;

function createCloudVaultHost({ userDataDir, getVaultRoots, safeStorage, notify = () => {}, makeClient = createClient, deploy = deployKulaMcp }) {
  const dir = path.join(userDataDir, "cloud-vault");
  const cfgFile = path.join(dir, "config.json");
  let running = null, timer = null, lastResult = null, lastError = "";

  const canSeal = () => Boolean(safeStorage?.isEncryptionAvailable?.());
  const seal = (s) => safeStorage.encryptString(s).toString("base64");
  const unseal = (b) => safeStorage.decryptString(Buffer.from(b, "base64"));
  const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile, "utf8")); } catch { return { folders: {} }; } };
  const writeCfg = (c) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cfgFile + ".tmp", JSON.stringify(c, null, 2)); fs.renameSync(cfgFile + ".tmp", cfgFile); };
  const configured = (c = readCfg()) => Boolean(c.url && c.tokenEnc && c.masterEnc);
  const vaultRoot = (c = readCfg()) => c.vaultRoot || getVaultRoots()?.[0] || "";
  const keys = (c = readCfg()) => keysLib.deriveAll(Buffer.from(unseal(c.masterEnc), "base64"));
  const client = (c = readCfg()) => makeClient({ url: c.url, token: unseal(c.tokenEnc) });
  const readState = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8")); } catch { return { files: {} }; } };

  /** 24 random letters and digits in groups of four (about 119 bits). Easy to read out, hard to guess. */
  const makePassphrase = () => {
    const a = "abcdefghjkmnpqrstuvwxyz23456789";
    return Array.from({ length: 6 }, () => Array.from({ length: 4 }, () => a[crypto.randomInt(a.length)]).join("")).join("-");
  };

  async function setup({ apiToken, accountId, passphrase, onProgress }) {
    if (!canSeal()) throw new Error("This computer's secure key storage isn't available, so keys can't be kept safely. Sign in to Windows with a password and try again.");
    const typed = String(passphrase || "").trim();
    if (typed && typed.length < 16) throw new Error("Pick a passphrase of at least 16 characters, or leave it blank and Kula will make a strong one. You'll use it once to connect Claude.");
    const pass = typed || makePassphrase();
    const cfg = readCfg();
    const fresh = !cfg.masterEnc;
    const master = fresh ? keysLib.newMaster() : Buffer.from(unseal(cfg.masterEnc), "base64");
    const k = keysLib.deriveAll(master);
    const ingestToken = crypto.randomBytes(32).toString("base64url");
    const { url } = await deploy({
      userDataDir, apiToken, accountId, onProgress,
      secrets: { INGEST_TOKEN: ingestToken, OWNER_PASSPHRASE: pass, ...keysLib.workerSecrets(k) },
    });
    const next = { ...cfg, url, tokenEnc: seal(ingestToken), masterEnc: cfg.masterEnc || seal(master.toString("base64")), folders: cfg.folders || {}, enabled: true };
    next.vaultRoot = next.vaultRoot || getVaultRoots()?.[0] || "";
    writeCfg(next);
    const st = await client(next).status();
    if (!st.keysSet || !st.filesBucket) throw new Error("It went online but isn't fully ready yet. Wait a minute and press Back up now.");
    startTimer();
    return { url, recoveryKey: fresh ? keysLib.toRecovery(master) : null, passphrase: typed ? null : pass };
  }

  /** Use a recovery key from another device (new computer / phone): same key, so the same online copy. */
  function useRecoveryKey({ recoveryKey, url, ingestToken }) {
    const master = keysLib.fromRecovery(recoveryKey);
    const cfg = readCfg();
    writeCfg({ ...cfg, masterEnc: seal(master.toString("base64")), url: url || cfg.url, tokenEnc: ingestToken ? seal(ingestToken) : cfg.tokenEnc });
    return { ok: true };
  }

  const revealRecovery = () => keysLib.toRecovery(Buffer.from(unseal(readCfg().masterEnc), "base64"));

  /** Top-level folders of the vault with sizes, and which are private. */
  async function folders() {
    const c = readCfg(); const root = vaultRoot(c);
    if (!root || !fs.existsSync(root)) return { root, folders: [] };
    const out = [];
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || isIgnored(path.join(root, e.name), root, { isDir: true })) continue;
      const files = []; walk(path.join(root, e.name), root, files);
      let bytes = 0; for (const f of files) { try { bytes += fs.statSync(f).size; } catch {} }
      const priv = fs.existsSync(path.join(root, e.name, ".kula-private"));
      out.push({ name: e.name, files: files.length, bytes, private: priv, ...(c.folders[e.name] || { store: false, readable: false }) });
    }
    out.sort((a, b) => b.bytes - a.bytes);
    return { root, folders: out };
  }

  function setFolder({ name, store, readable }) {
    const c = readCfg(); const root = vaultRoot(c);
    if (fs.existsSync(path.join(root, name, ".kula-private"))) throw new Error("That folder is marked private and never goes online.");
    if (!store && !readable) delete c.folders[name]; else c.folders[name] = { store: Boolean(store || readable), readable: Boolean(readable) };
    writeCfg(c);
    return c.folders[name] || { store: false, readable: false };
  }

  function setEnabled(on) { const c = readCfg(); c.enabled = Boolean(on); writeCfg(c); on ? startTimer() : stopTimer(); return c.enabled; }

  async function syncNow() {
    if (running) return running;
    const c = readCfg();
    if (!configured(c)) throw new Error("Not set up yet.");
    lastError = "";
    running = (async () => {
      try {
        const res = await runSync({
          vaultRoot: vaultRoot(c), stateDir: dir, client: client(c), keys: keys(c), folders: c.folders,
          onProgress: (p) => notify("cloud-vault-progress", p),
        });
        lastResult = { ...res, at: Date.now() };
        const c2 = readCfg(); c2.lastSync = lastResult.at; writeCfg(c2);
        return lastResult;
      } catch (e) { lastError = String(e.message || e); throw e; }
      finally { running = null; notify("cloud-vault-progress", { phase: "idle" }); }
    })();
    return running;
  }

  async function status() {
    const c = readCfg();
    const base = { configured: configured(c), enabled: c.enabled !== false, url: c.url || "", vaultRoot: vaultRoot(c), lastSync: c.lastSync || 0, syncing: Boolean(running), error: lastError, lastResult, canSeal: canSeal() };
    if (!base.configured) return base;
    try {
      const cl = client(c);
      const [readable, usage, manifest] = await Promise.all([cl.status(), cl.usage(), F.loadManifest(cl, keys(c))]);
      return { ...base, readable, usedBytes: usage.files.bytes, freeBytes: FREE_BYTES, breakdown: F.breakdown(manifest), online: true };
    } catch (e) { return { ...base, online: false, error: lastError || `Can't reach your online copy right now (${String(e.message || e).slice(0, 80)}).` }; }
  }

  /** For the "saved" pill: is this file's current version online? */
  function fileState(absPath) {
    const c = readCfg();
    if (!configured(c) || c.enabled === false) return "off";
    const root = path.resolve(vaultRoot(c)); const abs = path.resolve(absPath || "");
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (!rel || rel.startsWith("..")) return "off";
    const cfg = c.folders[rel.split("/")[0]];
    if (!cfg?.store) return "off";
    const e = readState().files[rel];
    try { const st = fs.statSync(abs); return e && e.fileId && e.mtime === Math.round(st.mtimeMs) && e.size === st.size ? "online" : "waiting"; } catch { return "waiting"; }
  }

  const suggestions = () => client().pending();
  async function decide(id, apply) {
    const c = readCfg(); const cl = client(c);
    const item = (await cl.pending()).find((p) => p.id === id);
    if (!item) throw new Error("That suggestion is already gone.");
    if (!apply) { await cl.ack(id, "rejected", "Skipped"); return { ok: true }; }
    const readable = Object.entries(c.folders).filter(([, v]) => v.readable).map(([k]) => k);
    const r = await applyPending({ pending: async () => [item], ack: (i, s, m) => cl.ack(i, s, m) }, diskApplier(vaultRoot(c), readable));
    if (r.applied) syncNow().catch(() => {});
    return r;
  }

  function startTimer() {
    stopTimer();
    if (readCfg().enabled === false || !configured()) return;
    timer = setInterval(() => syncNow().catch(() => {}), EVERY_MS);
    timer.unref?.();
    setTimeout(() => syncNow().catch(() => {}), 45_000).unref?.();
  }
  function stopTimer() { if (timer) clearInterval(timer); timer = null; }

  return { setup, useRecoveryKey, revealRecovery, folders, setFolder, setEnabled, syncNow, status, fileState, suggestions, decide, startTimer, stopTimer, isConfigured: () => configured() };
}

function registerCloudVault({ app, ipcMain, safeStorage, getVaultRoots, BrowserWindow }) {
  const send = (channel, payload) => { for (const w of BrowserWindow.getAllWindows()) { try { if (!w.isDestroyed()) w.webContents.send(channel, payload); } catch {} } };
  const host = createCloudVaultHost({ userDataDir: app.getPath("userData"), getVaultRoots, safeStorage, notify: send });
  const h = (name, fn) => ipcMain.handle(`cloud-vault-${name}`, async (_e, p) => fn(p || {}));
  h("status", () => host.status());
  h("folders", () => host.folders());
  h("set-folder", (p) => host.setFolder(p));
  h("set-enabled", (p) => host.setEnabled(p.on));
  h("setup", (p) => host.setup({ ...p, onProgress: (line) => send("cloud-vault-setup-progress", line) }));
  h("sync", () => host.syncNow());
  h("recovery", () => host.revealRecovery());
  h("use-recovery", (p) => host.useRecoveryKey(p));
  h("suggestions", () => host.suggestions());
  h("decide", (p) => host.decide(p.id, p.apply));
  h("file-state", (p) => host.fileState(p.path));
  app.whenReady?.().then(() => host.startTimer()).catch(() => {});
  return host;
}

module.exports = { createCloudVaultHost, registerCloudVault };
