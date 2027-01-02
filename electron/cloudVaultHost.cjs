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
const signin = require("./cloudVault/cfSignIn.cjs");
const account = require("./cloudVault/account.cjs");
const { deployDirect, updateDirect, deployRelayDirect } = require("./cloudVault/deployDirect.cjs");
const { waitForToken, tokenPageUrl, keepOffHistory } = require("./cloudVault/tokenPickup.cjs");
const { registerAntigravityOnline } = require("./mcpCli.cjs");
const { isIgnored } = require("./kulaIgnore.cjs");

const FREE_BYTES = 10 * 1e9;
const EVERY_MS = 10 * 60 * 1000;
const CARDS_EVERY_MS = 60 * 1000; // safety net; changes normally travel at once (file watcher and the live signal)
const NOTES_EVERY_MS = 5 * 60 * 1000; // notes in the other folders; a change here, or word from another device, goes sooner
const NOTES_SETTLE_MS = 4000;
const SIGNED_IN_MS = 10 * 60 * 1000; // a sign-in left half finished is handed back after this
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

function createCloudVaultHost({ userDataDir, getVaultRoots, safeStorage, notify = () => {}, makeClient = createClient, deploy = deployKulaMcp, deployNew = deployDirect, updateOnline = updateDirect, deployRelay = deployRelayDirect, live = null, clipboard = null, openBrowser = () => {}, signIn = signin.signIn, revoke = signin.revoke, cloudflare = account.cloudflare, inWorker = false, settle = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const dir = path.join(userDataDir, "cloud-vault");
  const cfgFile = path.join(dir, "config.json");
  let running = null, timer = null, lastResult = null, lastError = "";
  let cardsRunning = null, cardsTimer = null, cardsLast = null, cardsError = "";
  let cardsAgain = false, cardsSoonTimer = null, cardsLiveTimer = null, watchers = [], onCardsPublished = () => {}, partialPush = false, partialAsked = 0, liveDay = "", liveCount = 0;

  let notesRunning = null, notesAgain = false, notesTimer = null, notesSoonTimer = null, notesLast = null, notesError = "";
  let session = null, signingIn = null; // the Cloudflare pass, in memory only, while an account is being connected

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

  async function setup({ apiToken, accountId, passphrase, onProgress, build = deploy }) {
    if (!canSeal()) throw new Error("This computer's secure key storage isn't available, so keys can't be kept safely. On Windows sign in with a password; on Mac unlock your login keychain, then try again.");
    const typed = String(passphrase || "").trim();
    if (typed && typed.length < 16) throw new Error("Pick a passphrase of at least 16 characters, or leave it blank and Kula will make a strong one. You'll use it once to connect Claude.");
    remote = null; partialAsked = 0;
    const pass = typed || makePassphrase();
    const cfg = readCfg();
    const fresh = !cfg.masterEnc;
    const master = fresh ? keysLib.newMaster() : Buffer.from(unseal(cfg.masterEnc), "base64");
    const k = keysLib.deriveAll(master);
    // Updating keeps the key the phone and other computers already use, or they would all be disconnected.
    const ingestToken = cfg.tokenEnc ? unseal(cfg.tokenEnc) : crypto.randomBytes(32).toString("base64url");
    const { url } = await build({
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

  // ---- the person's account (their own Cloudflare account) ----

  async function dropSession() { const s = session; session = null; clearTimeout(s?.timer); if (s?.revocable) await revoke(s.token); }

  /**
   * Step 1. Sign in (or use a pasted token) and see what is there.
   * With neither, Kula opens Cloudflare's "make a token" page already filled in, and picks the token up when it is copied.
   * next: "pick"    several Cloudflare accounts: call again with accountId
   *       "new"     nothing yet: choose a Kula password and Kula builds it
   *       "protect" this computer has the online copy: choose a Kula password so other devices can join
   *       "join"    set up on another device: type the Kula password
   *       "older"   made before accounts existed, on another computer: that one has to connect first
   *       "other"   this computer already uses a different online copy
   */
  async function accountStart({ apiToken, accountId } = {}) {
    if (!canSeal()) throw new Error("This computer's secure key storage isn't available, so keys can't be kept safely. On Windows sign in with a password; on Mac unlock your login keychain, then try again.");
    if (!(accountId && session)) {
      await dropSession();
      signingIn?.abort(); const ac = signingIn = new AbortController();
      const typed = String(apiToken || "").trim();
      const oauth = !typed && signin.available();
      const token = typed || (oauth ? await signIn({ openBrowser, signal: ac.signal }) : await waitForToken({ clipboard, open: () => openBrowser(tokenPageUrl()), signal: ac.signal }));
      session = { token, revocable: oauth, timer: setTimeout(() => { dropSession(); }, SIGNED_IN_MS) };
      session.timer.unref?.();
    }
    const s = session, cf = cloudflare({ token: s.token });
    try {
      s.accounts ||= await cf.accounts();
      if (!s.accounts.length) throw new Error("That sign-in can't see a Cloudflare account. Try again, and choose your account on Cloudflare's page.");
      const acct = accountId ? s.accounts.find((a) => a.id === accountId) : s.accounts.length === 1 ? s.accounts[0] : null;
      if (!acct) return { next: "pick", accounts: s.accounts };
      s.acct = acct; s.note = await cf.readNote(acct.id);
      const c = readCfg(), here = String(c.url || "").replace(/\/+$/, "");
      const mine = configured(c) && await cf.hasScript(acct.id, workerOf(here)); // is this computer's online copy in this account?
      if (s.note) s.next = !configured(c) ? "join" : here === s.note.url ? "protect" : "other";
      else s.next = configured(c) ? (mine ? "protect" : "other") : (await cf.hasOlderCopy(acct.id)) ? "older" : "new";
      const out = { next: s.next, accountName: acct.name, again: Boolean(s.note) && s.next === "protect" };
      if (s.next === "older" || s.next === "other") await dropSession();
      return out;
    } catch (e) { await dropSession(); throw e; }
  }

  const workerOf = (url) => { try { return new URL(url).hostname.split(".")[0]; } catch { return ""; } };

  /**
   * Step 2. Does everything that is left. Without a password Kula makes one and hands it back to show.
   * { needs: "storage" } = the person has to switch on file storage at Cloudflare; call again after.
   */
  async function accountFinish({ password, onProgress }) {
    const s = session;
    if (!s?.acct) throw new Error("That sign-in ran out. Press Sign in again.");
    const cf = cloudflare({ token: s.token }); let out = {};
    if (s.next === "join") {
      const parts = (await account.unlock(s.note, password)).split(/\r?\n~~~\r?\n/).map((t) => t.replace(/^kula-phone-v\d+\r?\n/i, ""));
      const l = parts.find((t) => /^kula-cloud-v1\n/i.test(t))?.split("\n");
      if (!l || l.length < 4 || !/^https:\/\//i.test(l[2])) throw new Error("Your account's saved details look damaged. Connect it again from your first device.");
      await client2(l[2], l[3]).status().catch((e) => { throw new Error(`Found your account, but its online copy didn't answer (${String(e.message || e).slice(0, 80)}). Try again in a minute.`); });
      useRecoveryKey({ recoveryKey: l[1], url: l[2].replace(/\/+$/, ""), ingestToken: l[3] });
      rememberWorker(l[2]);
      const l2 = parts.find((t) => /^kula-live-v1\n/i.test(t));
      if (l2) try { await live?.accept(l2); } catch { /* everything else still syncs, only on the timers */ }
    } else {
      const made = !password;
      if (made) password = s.password ||= makePassphrase().split("-").slice(0, 4).join("-"); // 16 letters and digits, about 79 bits
      if (String(password).length < account.MIN_PASSWORD) throw new Error(`Use at least ${account.MIN_PASSWORD} characters for your Kula password.`);
      if (s.next === "new" && !configured()) {
        try { s.out = await setup({ apiToken: s.token, accountId: s.acct.id, onProgress, build: (o) => deployNew({ ...o, name: (s.name ||= "kula-mcp-" + crypto.randomBytes(5).toString("hex")) }) }); }
        catch (e) { if (e.needs) return { needs: e.needs }; throw e; }
        rememberWorker(s.out.url);
      } else if (s.next === "protect" && !s.updated) {
        // The online part may be older than this Kula. Its secrets stay, so Claude and other devices stay connected.
        onProgress?.("Updating your online copy…");
        try { await updateOnline({ apiToken: s.token, accountId: s.acct.id, name: workerOf(readCfg().url) }); s.updated = true; partialAsked = 0; }
        catch (e) { out.warning = `Connected, but the online part couldn't be updated (${String(e.message || e).slice(0, 120)}). Syncing still works.`; }
      }
      out = { ...s.out, ...out, password: made ? password : null };
      if (live && !live.ready()) {
        onProgress?.("Turning on instant updates…");
        try { await live.use(await deployRelay({ apiToken: s.token, accountId: s.acct.id })); }
        catch (e) { out.warning ||= `Set up, but instant updates couldn't be switched on (${String(e.message || e).slice(0, 120)}). Your devices still sync, every few minutes.`; }
      }
      const liveText = live?.ready() ? await Promise.resolve(live.pairing()).catch(() => "") : "";
      onProgress?.("Saving your account…");
      const pairing = ["kula-phone-v1", pairingPayload(), ...(/^kula-live-v1\n/i.test(liveText || "") ? ["~~~", liveText] : [])].join("\n");
      await cf.writeNote(s.acct.id, await account.lock({ pairing, url: String(readCfg().url).replace(/\/+$/, ""), password }));
    }
    keepOffHistory(password); keepOffHistory(out.passphrase); keepOffHistory(out.recoveryKey);
    const c = readCfg();
    writeCfg({ ...c, enabled: true, vaultRoot: vaultRoot(c), account: { name: s.acct.name, at: Date.now(), pwEnc: seal(password), joined: s.next === "join" || Boolean(c.account?.joined) } });
    await dropSession();
    remote = null; startTimer();
    return { ok: true, accountName: s.acct.name, ...out };
  }
  /** For setting up another device later. Shown only when asked for. */
  const accountPassword = () => { const p = readCfg().account?.pwEnc; if (!p) return ""; const t = unseal(p); keepOffHistory(t); return t; };
  async function accountCancel() { signingIn?.abort(); signingIn = null; await dropSession(); return true; }
  const client2 = (url, token) => makeClient({ url, token });

  /** So a later "Update the online copy" from this computer (deploy.cjs) updates this one instead of making a second. */
  function rememberWorker(url) {
    const m = /^https:\/\/(kula-mcp-[a-f0-9]{10})\./i.exec(String(url || "")); if (!m) return;
    const work = path.join(userDataDir, "kula-mcp-worker"); fs.mkdirSync(work, { recursive: true });
    fs.writeFileSync(path.join(work, "wrangler.toml"), `name = "${m[1].toLowerCase()}"\n`);
  }

  /** Folders whose notes sync: the ones the person backs up, or all of them if they never chose. A device that joined follows the first one. */
  function noteFolders(c, root) {
    const off = excludedList(c);
    const open = (n) => !isExcludedPath(n, off) && !fs.existsSync(path.join(root, n, ".kula-private"));
    const picked = Object.entries(c.folders || {}).filter(([n, f]) => f.store && open(n)).map(([n]) => n);
    if (picked.length) return picked;
    if (c.account?.joined) return undefined;
    return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && open(e.name) && !isIgnored(path.join(root, e.name), root, { isDir: true })).map((e) => e.name);
  }

  /** Every note in those folders, the same on every signed-in device. Works like the cards; PDFs and photos don't travel this way. */
  function notesNow() {
    if (notesRunning) { notesAgain = true; return notesRunning; }
    const c = readCfg(), root = vaultRoot(c);
    if (!configured(c) || !c.account || c.enabled === false || !root || !fs.existsSync(root)) return Promise.resolve({ skipped: true });
    notesRunning = (async () => {
      const file = path.join(dir, "note-sync.json"), state = cardSync.loadState(file);
      try {
        if (state.root && state.root !== root) Object.assign(state, { mine: {}, seen: {}, ledger: {}, shaCache: {} });
        state.root = root;
        const res = await cardSync.runCardSync({ root, client: client(c), keys: keys(c), state, track: cardSync.notesTrack(noteFolders(c, root)), keepOff: excludedList(c) });
        if (res.published) onCardsPublished();
        notesLast = { ...res, changed: undefined, gone: undefined, at: Date.now() }; notesError = "";
        if (res.downloaded || res.removed || res.conflicts || res.merged) notify("keep-files-changed", { source: "online-copy", ...notesLast });
        return notesLast;
      } catch (e) { notesError = String(e?.message || e); throw e; }
      finally { cardSync.saveState(file, state); notesRunning = null; if (notesAgain) { notesAgain = false; notesSoon(1000); } }
    })();
    return notesRunning;
  }
  function notesSoon(ms = NOTES_SETTLE_MS) {
    clearTimeout(notesSoonTimer);
    notesSoonTimer = setTimeout(() => notesNow().catch(() => {}), ms);
    notesSoonTimer.unref?.();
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
    if (readCfg().account && process.platform !== "linux") {
      // Anything that isn't a note is dropped at once, so a big download in the vault costs nothing here.
      try {
        const w = fs.watch(root, { recursive: true }, (_e, f) => { const rel = f ? String(f).split(path.sep).join("/") : ""; if (/\.md$/i.test(rel) && !cardSync.ROOTS.includes(rel.split("/")[0]) && !/^[._]/.test(rel)) notesSoon(); });
        w.on("error", () => { try { w.close(); } catch {} }); w.unref?.(); watchers.push(w);
      } catch { /* the timer covers it */ }
    }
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
  function unwatchCards() { for (const w of watchers) { try { w.close(); } catch {} } watchers = []; clearTimeout(cardsSoonTimer); clearTimeout(cardsLiveTimer); clearTimeout(notesSoonTimer); }

  let remote = null; // last online status, see status()
  async function status() {
    const c = readCfg();
    const base = { configured: configured(c), enabled: c.enabled !== false, url: c.url || "", vaultRoot: vaultRoot(c), lastSync: c.lastSync || 0, syncing: Boolean(running), error: lastError, cards: cardsLast, cardsError, account: c.account ? { name: c.account.name, at: c.account.at, canShow: Boolean(c.account.pwEnc) } : null, notes: notesLast, notesError, canSignIn: signin.available(), lastResult, canSeal: canSeal() };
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
    notesTimer = setInterval(() => notesNow().catch(() => {}), NOTES_EVERY_MS);
    notesTimer.unref?.();
    setTimeout(() => notesNow().catch(() => {}), 12_000).unref?.();
    watchCards();
  }
  function stopTimer() { if (timer) clearInterval(timer); timer = null; if (cardsTimer) clearInterval(cardsTimer); cardsTimer = null; if (notesTimer) clearInterval(notesTimer); notesTimer = null; unwatchCards(); }

  const onlineMcpUrl = () => {
    const c = readCfg();
    if (!configured(c)) return "";
    return `${String(c.url || "").replace(/\/+$/, "")}/mcp`;
  };

  return { accountStart, accountFinish, accountCancel, accountPassword, notesNow, notesSoon, setup, useRecoveryKey, revealRecovery, pairingPayload, onlineMcpUrl, folders, setFolder, setExcluded, setEnabled, syncNow, cardsNow, cardsSoon, onCardsPublished: (fn) => { onCardsPublished = fn; }, status, fileState, suggestions, decide, startTimer, stopTimer, isConfigured: () => configured() };
}

function registerCloudVault({ app, ipcMain, safeStorage, getVaultRoots, BrowserWindow, openBrowser, clipboard, live }) {
  const send = (channel, payload) => { for (const w of BrowserWindow.getAllWindows()) { try { if (!w.isDestroyed()) w.webContents.send(channel, payload); } catch {} } };
  const host = createCloudVaultHost({ userDataDir: app.getPath("userData"), getVaultRoots, safeStorage, notify: send, inWorker: true, openBrowser, clipboard, live });
  const h = (name, fn) => ipcMain.handle(`cloud-vault-${name}`, async (_e, p) => fn(p || {}));
  h("status", () => host.status());
  h("folders", () => host.folders());
  // One channel for both: { name, excluded } keeps a folder off the online copy; { name, store, readable } picks what goes online.
  h("set-folder", (p) => (p.excluded !== undefined ? host.setExcluded({ name: p.name, on: Boolean(p.excluded) }) : host.setFolder(p)));
  h("set-enabled", (p) => host.setEnabled(p.on));
  h("check-token", (p) => checkToken(p));
  h("setup", (p) => host.setup({ ...p, onProgress: (line) => send("cloud-vault-setup-progress", line) }));
  h("account-start", (p) => host.accountStart(p));
  h("account-finish", (p) => host.accountFinish({ ...p, onProgress: (line) => send("cloud-vault-setup-progress", line) }));
  h("account-cancel", () => host.accountCancel());
  h("account-password", () => host.accountPassword());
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
