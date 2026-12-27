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
const cardSync = require("./cloudVault/cardSync.cjs");
const F = require("./cloudVault/files.cjs");
const { applyPending, applyGroup, diskApplier } = require("./cloudVault/apply.cjs");
const { effectiveExcluded, isExcludedPath, cleanExcluded } = require("./cloudVault/excluded.cjs");
const { recordId, dirHash, buildRecord } = require("./cloudVault/readable.cjs");
const { deployKulaMcp } = require("./cloudVault/deploy.cjs");
const { checkToken } = require("./cloudVault/preflight.cjs");
const { registerAntigravityOnline } = require("./mcpCli.cjs");
const { isIgnored } = require("./kulaIgnore.cjs");

const FREE_BYTES = 10 * 1e9;
const EVERY_MS = 10 * 60 * 1000;
const CARDS_EVERY_MS = 60 * 1000; // safety net; changes normally travel at once (file watcher and the live signal)
const CARDS_SETTLE_MS = 700; // let an autosave finish before sending
/** Searchable updates cost Cloudflare writes (about 35 each, 100,000 a day free), so live ones have their own daily limit. */
const LIVE_RECORDS_PER_DAY = 800;
/** Where Claude and the other agents may add and edit without asking. Deleting, moving and `_` files still ask. */
const AGENT_FOLDERS = ["Inbox", "Todo", "Keep"];
const AGENT_OPS = ["create", "append", "replace_section"];
function agentMayApply(it) {
  const parts = String(it?.path || "").split("\\").join("/").replace(/^\/+/, "").split("/");
  return AGENT_OPS.includes(it?.op) && parts.length >= 2 && AGENT_FOLDERS.includes(parts[0]) && !parts.some((x) => !x || x === "." || x === ".." || /^[._]/.test(x));
}

function createCloudVaultHost({ userDataDir, getVaultRoots, safeStorage, notify = () => {}, makeClient = createClient, deploy = deployKulaMcp, inWorker = false, settle = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const dir = path.join(userDataDir, "cloud-vault");
  const cfgFile = path.join(dir, "config.json");
  let running = null, timer = null, lastResult = null, lastError = "";
  let cardsRunning = null, cardsTimer = null, cardsLast = null, cardsError = "";
  let cardsAgain = false, cardsSoonTimer = null, cardsLiveTimer = null, watchers = [], onCardsPublished = () => {}, partialPush = false, partialAsked = 0, liveDay = "", liveCount = 0;

  const canSeal = () => Boolean(safeStorage?.isEncryptionAvailable?.());
  const seal = (s) => safeStorage.encryptString(s).toString("base64");
  const unseal = (b) => safeStorage.decryptString(Buffer.from(b, "base64"));
  const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile, "utf8")); } catch { return { folders: {} }; } };
  const writeCfg = (c) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cfgFile + ".tmp", JSON.stringify(c, null, 2)); fs.renameSync(cfgFile + ".tmp", cfgFile); };
  const configured = (c = readCfg()) => Boolean(c.url && c.tokenEnc && c.masterEnc);
  const vaultRoot = (c = readCfg()) => c.vaultRoot || getVaultRoots()?.[0] || "";
  const keys = (c = readCfg()) => keysLib.deriveAll(Buffer.from(unseal(c.masterEnc), "base64"));
  const client = (c = readCfg()) => makeClient({ url: c.url, token: unseal(c.tokenEnc) });
  const excludedList = (c = readCfg()) => effectiveExcluded(c);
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
    remote = null; partialAsked = 0;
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
    // A brand-new key (or the worker itself) can take up to a minute to reach every Cloudflare server, so the first
    // checks may answer 401 or "not ready". Keep trying for about a minute before giving up.
    let st = null, lastErr = null;
    for (let i = 0; i < 13; i++) {
      try { st = await client(next).status(); lastErr = null; if (st.keysSet && st.filesBucket) break; } catch (e) { lastErr = e; }
      if (i < 12) { onProgress?.(`Waiting for Cloudflare to finish (${i + 1}/12)…`); await settle(5000); }
    }
    if (lastErr && !(st?.keysSet && st?.filesBucket)) throw new Error(`Your online copy was built, but Kula's first check of it was refused (${String(lastErr.message || lastErr).slice(0, 120)}). It was saved, so wait a minute and press Back up now. If it still fails, run Update… once more.`);
    if (!st?.keysSet || !st?.filesBucket) throw new Error("It went online but isn't fully ready yet. Wait a minute and press Back up now.");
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

  /**
   * Multiline pairing text for Satchel / another PC (`kula-cloud-v1`).
   * Recovery + Worker base URL + ingest token (not the Claude /mcp passphrase).
   */
  function pairingPayload() {
    const c = readCfg();
    if (!configured(c)) throw new Error("Not set up yet.");
    return ["kula-cloud-v1", revealRecovery(), String(c.url || "").replace(/\/+$/, ""), unseal(c.tokenEnc)].join("\n");
  }

  /** Top-level folders of the vault with sizes, and which are private. */
  async function folders() {
    const c = readCfg(); const root = vaultRoot(c);
    if (!root || !fs.existsSync(root)) return { root, folders: [] };
    const out = []; const state = readState();
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || isIgnored(path.join(root, e.name), root, { isDir: true })) continue;
      const files = []; walk(path.join(root, e.name), root, files);
      let bytes = 0; for (const f of files) { try { bytes += fs.statSync(f).size; } catch {} }
      const priv = fs.existsSync(path.join(root, e.name, ".kula-private"));
      const excl = isExcludedPath(e.name, excludedList(c));
      const mirrored = Object.keys(state.files).filter((r) => r.split("/")[0].toLowerCase() === e.name.toLowerCase()).length;
      out.push({ name: e.name, files: files.length, bytes, private: priv, excluded: excl, mirrored, ...(excl ? { store: false, readable: false } : c.folders[e.name] || { store: false, readable: false }) });
    }
    out.sort((a, b) => b.bytes - a.bytes);
    return { root, folders: out };
  }

  function setFolder({ name, store, readable }) {
    const c = readCfg(); const root = vaultRoot(c);
    if (fs.existsSync(path.join(root, name, ".kula-private"))) throw new Error("That folder is marked private and never goes online.");
    if ((store || readable) && isExcludedPath(name, excludedList(c))) throw new Error("That folder is kept off the online copy. Turn that off in \"Keep these folders off the online copy\" first.");
    if (!store && !readable) delete c.folders[name]; else c.folders[name] = { store: Boolean(store || readable), readable: Boolean(readable) };
    writeCfg(c);
    return c.folders[name] || { store: false, readable: false };
  }

  /**
   * Turn "keep this folder off the online copy" on or off. Stored in Kula's own settings, not the vault.
   * Turning it on also removes what is already online from that folder (the Settings page asks first and
   * shows the count from `folders()`). Files on this computer are never touched.
   * @returns {Promise<{excluded:boolean, removed:number, offline?:string}>}
   */
  async function setExcluded({ name, on }) {
    const nm = String(name || "").trim();
    if (!nm || nm.includes("/") || nm.includes("\\") || nm.startsWith(".")) throw new Error("Pick a folder from the list.");
    remote = null;
    const c = readCfg();
    const list = excludedList(c).filter((n) => n.toLowerCase() !== nm.toLowerCase());
    if (!on) { c.excluded = list; writeCfg(c); return { excluded: false, removed: 0 }; }
    c.excluded = cleanExcluded([...list, nm]);
    for (const k of Object.keys(c.folders || {})) if (k.toLowerCase() === nm.toLowerCase()) delete c.folders[k];
    writeCfg(c); // saved first: even if the purge below can't reach the Worker, the next backup finishes the job
    if (!configured(c)) return { excluded: true, removed: 0 };
    try { return { excluded: true, removed: await purgeFolder(nm, c) }; }
    catch (e) { return { excluded: true, removed: 0, offline: `Saved, but couldn't remove the online copy right now (${String(e.message || e).slice(0, 80)}). It will be removed at the next backup.` }; }
  }

  /** Remove everything already online from one top-level folder: file chunks, readable records, the Worker's own index. */
  async function purgeFolder(name, c = readCfg()) {
    if (running) await running.catch(() => {});
    const cl = client(c), k = keys(c);
    const st = readState();
    const manifest = await F.loadManifest(cl, k);
    const under = (rel) => isExcludedPath(rel, [name]);
    const rels = [...new Set([...Object.keys(st.files), ...Object.keys(manifest.entries)].filter(under))];
    // 1. the Worker's own copy (readable notes and PDF text), by folder, so it also catches what local state forgot
    await cl.setExcluded(excludedList(c).map((n) => dirHash(k, n)));
    const ids = []; for (const rel of rels) ids.push(await recordId(k, rel));
    for (let i = 0; i < ids.length; i += 200) await cl.pushRecords([], ids.slice(i, i + 200));
    // 2. the stored files and their chunks
    const gone = [];
    for (const rel of rels) { const e = manifest.entries[rel]; if (e) { gone.push(e); delete manifest.entries[rel]; } }
    const still = new Set(Object.values(manifest.entries).map((e) => e.id));
    const chunks = []; for (const e of gone) if (!still.has(e.id)) chunks.push(...F.chunkNames(e.id, e.size));
    if (gone.length) await F.saveManifest(cl, k, manifest);
    for (let i = 0; i < chunks.length; i += 500) await cl.deleteBlobs(chunks.slice(i, i + 500));
    for (const rel of rels) delete st.files[rel];
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(st));
    return rels.length;
  }

  function setEnabled(on) { remote = null; const c = readCfg(); c.enabled = Boolean(on); writeCfg(c); on ? startTimer() : stopTimer(); return c.enabled; }

  function runInWorker(data, onProgress) {
    return new Promise((resolve, reject) => {
      let started = false, w;
      try { w = new (require("node:worker_threads").Worker)(path.join(__dirname, "cloudVault", "syncWorker.cjs"), { workerData: data }); }
      catch (e) { e.workerStart = true; return reject(e); }
      w.on("message", (m) => {
        started = true;
        if (m.type === "progress") onProgress(m.p);
        else if (m.type === "done") resolve(m.result);
        else reject(new Error(m.message));
      });
      w.on("error", (e) => { if (!started) e.workerStart = true; reject(e); });
      w.on("exit", (code) => { if (code !== 0) reject(Object.assign(new Error(`backup stopped (${code})`), { workerStart: !started })); });
    });
  }

  async function syncNow() {
    if (running) return running;
    const c = readCfg();
    if (!configured(c)) throw new Error("Not set up yet.");
    lastError = ""; remote = null;
    running = (async () => {
      try {
        const cl = client(c), k = keys(c);
        await cl.setExcluded?.(excludedList(c).map((n) => dirHash(k, n))); // the Worker refuses these too
        const onProgress = (p) => notify("cloud-vault-progress", p);
        const job = { vaultRoot: vaultRoot(c), stateDir: dir, folders: c.folders, excluded: excludedList(c) };
        let res;
        try {
          // On its own thread, so a big backup never makes the app or Settings lag.
          res = inWorker
            ? await runInWorker({ ...job, url: c.url, token: unseal(c.tokenEnc), masterB64: unseal(c.masterEnc) }, onProgress)
            : await runSync({ ...job, client: cl, keys: k, onProgress });
        } catch (e) {
          if (!e.workerStart) throw e;
          res = await runSync({ ...job, client: cl, keys: k, onProgress }); // the thread couldn't start: do it here instead
        }
        lastResult = { ...res, at: Date.now() };
        const c2 = readCfg(); c2.lastSync = lastResult.at; writeCfg(c2);
        return lastResult;
      } catch (e) { lastError = String(e.message || e); throw e; }
      finally { running = null; remote = null; notify("cloud-vault-progress", { phase: "idle" }); }
    })();
    return running;
  }

  /**
   * Keep, Inbox and Todo cards, kept the same on every paired device through the online copy. Syncthing does the same job
   * when it is up; both end with the same files, so running both costs nothing and either one covers for the other.
   */
  function cardsNow() {
    if (cardsRunning) { cardsAgain = true; return cardsRunning; } // something changed meanwhile: go round once more
    const c = readCfg();
    if (!configured(c) || c.enabled === false) return Promise.resolve({ skipped: true });
    const root = vaultRoot(c);
    if (!root) return Promise.resolve({ skipped: true });
    cardsRunning = (async () => {
      const file = path.join(dir, "card-sync.json");
      const state = cardSync.loadState(file);
      try {
        if (state.root && state.root !== root) Object.assign(state, { mine: {}, seen: {}, ledger: {}, shaCache: {} }); // another vault: start fresh
        state.root = root;
        const cl = client(c), k = keys(c);
        await applyAgentEdits(c, cl).catch(() => {}); // offline or refused: the cards still sync
        // An older online copy can't take single notes. Asking costs a full count, so a "no" is only asked again hourly.
        if (!partialPush && Date.now() - partialAsked > 3600_000) { partialPush = Boolean((await cl.status()).partialPush); partialAsked = Date.now(); }
        const readable = partialPush ? cardSync.ROOTS.filter((r) => c.folders[r]?.readable && !isExcludedPath(r, excludedList(c))) : [];
        const res = await cardSync.runCardSync({ root, client: cl, keys: k, state, readable });
        cardSync.saveState(file, state);
        if (res.published) onCardsPublished();
        await pushLive(cl, k, root, readable, res).catch(() => {}); // the ten-minute backup covers a miss
        cardsLast = { ...res, at: Date.now() }; cardsError = "";
        if (res.downloaded || res.removed || res.conflicts || res.merged) notify("keep-files-changed", { source: "online-copy", ...res });
        return cardsLast;
      } catch (e) { cardSync.saveState(file, state); cardsError = String(e?.message || e); throw e; }
      finally { cardsRunning = null; if (cardsAgain) { cardsAgain = false; cardsSoon(50); } }
    })();
    return cardsRunning;
  }

  /** Changed cards go into the searchable copy right away, so Claude can find them without waiting for the backup. */
  async function pushLive(cl, k, root, readable, res) {
    const ok = (rel) => /\.md$/i.test(rel) && readable.includes(rel.split("/")[0]);
    const records = [], remove = [];
    for (const rel of res.changed.filter(ok)) {
      try {
        const abs = path.join(root, rel); const st = fs.statSync(abs);
        records.push(await buildRecord(k, rel, fs.readFileSync(abs, "utf8"), { kind: "md", mtime: st.mtimeMs, size: st.size }));
      } catch { /* gone again: the next round says so */ }
    }
    for (const rel of res.gone.filter(ok)) remove.push(await recordId(k, rel));
    const day = new Date().toISOString().slice(0, 10);
    if (day !== liveDay) { liveDay = day; liveCount = 0; }
    if (liveCount + records.length + remove.length > LIVE_RECORDS_PER_DAY) return;
    liveCount += records.length + remove.length;
    for (let i = 0; i < Math.max(records.length, 1); i += 6) {
      if (records.length || remove.length) await cl.pushSome(records.slice(i, i + 6), i ? [] : remove);
    }
  }

  /** Edits from Claude and other agents inside Inbox, Todo and Keep land without asking; each one is in History with Undo. */
  async function applyAgentEdits(c, cl) {
    if (c.agentEdits === false) return { applied: 0 };
    const all = await cl.pending();
    const seen = new Set(); let applied = 0;
    for (const p of all) {
      if (seen.has(p.group || p.id)) continue;
      seen.add(p.group || p.id);
      const items = p.group ? all.filter((x) => x.group === p.group).sort((a, b) => a.id - b.id) : [p];
      if (!items.every((x) => agentMayApply(x) && c.folders[x.path.split("/")[0]]?.readable)) continue;
      const r = await applyItems(c, cl, items);
      applied += r.applied || 0;
    }
    if (applied) notify("keep-files-changed", { source: "agent", applied });
    return { applied };
  }

  /** Sync the cards shortly; many calls in a row make one round. */
  function cardsSoon(ms = CARDS_SETTLE_MS) {
    // Typing keeps pushing its own send back, but never holds up something another device is telling us about.
    const live = ms < CARDS_SETTLE_MS;
    clearTimeout(live ? cardsLiveTimer : cardsSoonTimer);
    const t = setTimeout(() => cardsNow().catch(() => {}), ms);
    t.unref?.();
    if (live) cardsLiveTimer = t; else cardsSoonTimer = t;
  }
  function watchCards() {
    unwatchCards();
    const root = vaultRoot(); if (!root) return;
    // Windows and Mac watch whole folders themselves. Node's stand-in on Linux goes deaf to a file once sync has replaced it,
    // so there only the top level is watched (the timer covers sub-folders).
    for (const r of cardSync.ROOTS) {
      try {
        const w = fs.watch(path.join(root, r), { recursive: process.platform !== "linux" }, (_e, f) => { if (!f || cardSync.inScope(`${r}/${String(f).split(path.sep).join("/")}`)) cardsSoon(); });
        w.on("error", () => { try { w.close(); } catch {} }); // folder removed: the timer still covers it
        w.unref?.(); watchers.push(w);
      } catch { /* folder not there yet */ }
    }
  }
  function unwatchCards() { for (const w of watchers) { try { w.close(); } catch {} } watchers = []; clearTimeout(cardsSoonTimer); clearTimeout(cardsLiveTimer); }

  let remote = null; // last online status, see status()
  async function status() {
    const c = readCfg();
    const base = { configured: configured(c), enabled: c.enabled !== false, url: c.url || "", vaultRoot: vaultRoot(c), lastSync: c.lastSync || 0, syncing: Boolean(running), error: lastError, cards: cardsLast, cardsError, lastResult, canSeal: canSeal() };
    if (!base.configured) return base;
    try {
      // The three online calls are slow (the file list is downloaded and decrypted), so reuse them for a minute; any backup, switch or set-up clears this.
      if (!remote || Date.now() - remote.at > 60_000) {
        const cl = client(c);
        const [readable, usage, manifest] = await Promise.all([cl.status(), cl.usage(), F.loadManifest(cl, keys(c))]);
        remote = { at: Date.now(), readable, usage, manifest };
      }
      const { readable, usage, manifest } = remote;
      return { ...base, excluded: excludedList(c), workerNeedsUpdate: readable.excludedFolders === undefined, readable, usedBytes: usage.files.bytes, freeBytes: FREE_BYTES, breakdown: F.breakdown(manifest), online: true };
    } catch (e) { return { ...base, online: false, error: lastError || `Can't reach your online copy right now (${String(e.message || e).slice(0, 80)}).` }; }
  }

  /** For the "saved" pill: is this file's current version online? */
  function fileState(absPath) {
    const c = readCfg();
    if (!configured(c) || c.enabled === false) return "off";
    const root = path.resolve(vaultRoot(c)); const abs = path.resolve(absPath || "");
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (!rel || rel.startsWith("..")) return "off";
    if (isExcludedPath(rel, excludedList(c))) return "off";
    const cfg = c.folders[rel.split("/")[0]];
    if (!cfg?.store) return "off";
    const e = readState().files[rel];
    try { const st = fs.statSync(abs); return e && e.fileId && e.mtime === Math.round(st.mtimeMs) && e.size === st.size ? "online" : "waiting"; } catch { return "waiting"; }
  }

  const suggestions = () => client().pending();
  async function decide(id, apply) {
    const c = readCfg(); const cl = client(c);
    const all = await cl.pending();
    const item = all.find((p) => p.id === id);
    if (!item) throw new Error("That suggestion is already gone.");
    // A group (kula_propose_batch) is accepted or skipped as one.
    const items = item.group ? all.filter((p) => p.group === item.group).sort((a, b) => a.id - b.id) : [item];
    if (!apply) { for (const x of items) await cl.ack(x.id, "rejected", "Skipped"); return { ok: true }; }
    const r = await applyItems(c, cl, items);
    if (r.applied) syncNow().catch(() => {});
    return r;
  }

  async function applyItems(c, cl, items) {
    const [item] = items;
    const excluded = excludedList(c);
    const readable = Object.entries(c.folders).filter(([k, v]) => v.readable && !isExcludedPath(k, excluded)).map(([k]) => k);
    const applier = diskApplier(vaultRoot(c), readable, { excluded });
    let r;
    if (items.length > 1) {
      const { undoBatch } = require("./journalUndo.cjs");
      r = await applyGroup(items, applier, (batchId) => undoBatch(vaultRoot(c), batchId), (i, s, m) => cl.ack(i, s, m));
    } else {
      r = await applyPending({ pending: async () => [item], ack: (i, s, m) => cl.ack(i, s, m) }, applier);
    }
    return r;
  }

  function startTimer() {
    stopTimer();
    if (readCfg().enabled === false || !configured()) return;
    timer = setInterval(() => syncNow().catch(() => {}), EVERY_MS);
    timer.unref?.();
    setTimeout(() => syncNow().catch(() => {}), 45_000).unref?.();
    cardsTimer = setInterval(() => cardsNow().catch(() => {}), CARDS_EVERY_MS);
    cardsTimer.unref?.();
    setTimeout(() => cardsNow().catch(() => {}), 8_000).unref?.();
    watchCards();
  }
  function stopTimer() { if (timer) clearInterval(timer); timer = null; if (cardsTimer) clearInterval(cardsTimer); cardsTimer = null; unwatchCards(); }

  const onlineMcpUrl = () => {
    const c = readCfg();
    if (!configured(c)) return "";
    return `${String(c.url || "").replace(/\/+$/, "")}/mcp`;
  };

  return { setup, useRecoveryKey, revealRecovery, pairingPayload, onlineMcpUrl, folders, setFolder, setExcluded, setEnabled, syncNow, cardsNow, cardsSoon, onCardsPublished: (fn) => { onCardsPublished = fn; }, status, fileState, suggestions, decide, startTimer, stopTimer, isConfigured: () => configured() };
}

function registerCloudVault({ app, ipcMain, safeStorage, getVaultRoots, BrowserWindow }) {
  const send = (channel, payload) => { for (const w of BrowserWindow.getAllWindows()) { try { if (!w.isDestroyed()) w.webContents.send(channel, payload); } catch {} } };
  const host = createCloudVaultHost({ userDataDir: app.getPath("userData"), getVaultRoots, safeStorage, notify: send, inWorker: true });
  const h = (name, fn) => ipcMain.handle(`cloud-vault-${name}`, async (_e, p) => fn(p || {}));
  h("status", () => host.status());
  h("folders", () => host.folders());
  // One channel for both: { name, excluded } keeps a folder off the online copy; { name, store, readable } picks what goes online.
  h("set-folder", (p) => (p.excluded !== undefined ? host.setExcluded({ name: p.name, on: Boolean(p.excluded) }) : host.setFolder(p)));
  h("set-enabled", (p) => host.setEnabled(p.on));
  h("check-token", (p) => checkToken(p));
  h("setup", (p) => host.setup({ ...p, onProgress: (line) => send("cloud-vault-setup-progress", line) }));
  h("sync", () => host.syncNow());
  h("cards-now", () => host.cardsNow());
  h("recovery", () => host.revealRecovery());
  h("pairing-payload", () => host.pairingPayload());
  h("use-recovery", (p) => host.useRecoveryKey(p));
  h("suggestions", () => host.suggestions());
  h("decide", (p) => host.decide(p.id, p.apply));
  h("file-state", (p) => host.fileState(p.path));
  h("register-antigravity", () => {
    const mcpUrl = host.onlineMcpUrl();
    if (!mcpUrl) return { ok: false, message: "Set up your online copy first." };
    return registerAntigravityOnline(mcpUrl);
  });
  app.whenReady?.().then(() => host.startTimer()).catch(() => {});
  return host;
}

module.exports = { agentMayApply, createCloudVaultHost, registerCloudVault };
