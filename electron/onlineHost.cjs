/**
 * "Online" accounts in Home's left bar: any number of Google Drive and Claude accounts.
 *  - Google: Google's own sign-in in the browser, then the Drive API (driveFiles.cjs). Refresh tokens are kept with
 *    safeStorage and never reach the page.
 *  - Claude: there is no API for personal artifacts, so each account is an ordinary claude.ai page with its own
 *    separate sign-in. Kula adds no script to it and makes no requests of its own. It only reads the address and title
 *    of the page the person opened, to file an artifact note.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createDriveFiles } = require("./driveFiles.cjs");

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const SCOPES = `${DRIVE_SCOPE} https://www.googleapis.com/auth/userinfo.email`;
const CLAUDE_HOME = "https://claude.ai/";
const STAY = /^https:\/\/([\w-]+\.)*(claude\.ai|claude\.com|anthropic\.com)(\/|$)/i;

function registerOnline({ app, ipcMain, dialog, shell, safeStorage, session, WebContentsView, getMainWindow, insideHomeRoot, googleSignIn, postGoogleToken, test = null }) {
  const store = path.join(app.getPath("userData"), "online-accounts.json");
  let data = { accounts: [], fileArtifacts: true };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(store, "utf8")) }; } catch { /* first run */ }
  const save = () => {
    const tmp = `${store}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, store);
  };
  const lock = (s) => (safeStorage.isEncryptionAvailable() ? { enc: true, v: safeStorage.encryptString(s).toString("base64") } : { enc: false, v: Buffer.from(s).toString("base64") });
  const unlock = (b) => (b.enc ? safeStorage.decryptString(Buffer.from(b.v, "base64")) : Buffer.from(b.v, "base64").toString("utf8"));
  const find = (id, kind) => {
    const a = data.accounts.find((x) => x.id === id && (!kind || x.kind === kind));
    if (!a) throw new Error("That account isn't in Kula any more.");
    return a;
  };
  const publicList = () => ({ accounts: data.accounts.map(({ id, kind, label, expired }) => ({ id, kind, label, expired: Boolean(expired) })), fileArtifacts: data.fileArtifacts });
  const send = (channel, payload) => { const w = getMainWindow(); if (w && !w.isDestroyed()) w.webContents.send(channel, payload); };
  const changed = () => { save(); send("online-accounts", publicList()); };

  /* ---------- Google ---------- */
  const tokens = new Map();
  const renewing = new Map();
  async function getToken(id, { fresh = false } = {}) {
    const have = tokens.get(id);
    if (!fresh && have && have.until > Date.now()) return have.token;
    if (renewing.has(id)) return renewing.get(id);
    const run = (async () => {
      const a = find(id, "google");
      try {
        const t = await postGoogleToken({ client_id: a.clientId, client_secret: unlock(a.secret), refresh_token: unlock(a.refresh), grant_type: "refresh_token" });
        tokens.set(id, { token: t.access_token, until: Date.now() + ((t.expires_in || 3600) - 120) * 1000 });
        if (a.expired) { a.expired = false; changed(); }
        return t.access_token;
      } catch (err) {
        if (err.code !== "invalid_grant") throw err;
        if (!a.expired) { a.expired = true; changed(); }
        throw Object.assign(new Error(`Google needs you to sign in to ${a.label} again.`), { code: "expired" });
      }
    })().finally(() => renewing.delete(id));
    renewing.set(id, run);
    return run;
  }
  const drive = createDriveFiles({
    cacheDir: path.join(app.getPath("userData"), "online-files"), getToken,
    ...(test?.googleBase ? { base: test.googleBase } : {}),
    onChange: (e) => send("online-file", e),
  });

  async function addGoogle({ clientId, clientSecret } = {}) {
    if (!clientId || !clientSecret) throw Object.assign(new Error("Add your Google Client ID and secret in Account first."), { code: "setup" });
    let refresh = "";
    const t = await googleSignIn({ clientId, clientSecret, scope: SCOPES, chooseAccount: true, onRefreshToken: (r) => { refresh = r; } });
    if (!String(t.scope || "").split(" ").includes(DRIVE_SCOPE)) throw new Error("Google Drive wasn't ticked on Google's page, so Kula can't see your files. Try again and tick it.");
    if (!refresh) throw new Error("Google didn't keep the sign-in. Try again.");
    const res = await fetch(`${test?.googleBase || "https://www.googleapis.com"}/oauth2/v2/userinfo`, { headers: { Authorization: `Bearer ${t.access_token}` } });
    const email = (await res.json().catch(() => ({}))).email;
    if (!email) throw new Error("Couldn't read which Google account that was. Try again.");
    let a = data.accounts.find((x) => x.kind === "google" && x.label.toLowerCase() === email.toLowerCase());
    if (!a) { a = { id: crypto.randomUUID(), kind: "google", label: email }; data.accounts.push(a); }
    Object.assign(a, { clientId, secret: lock(clientSecret), refresh: lock(refresh), expired: false });
    tokens.set(a.id, { token: t.access_token, until: Date.now() + ((t.expires_in || 3600) - 120) * 1000 });
    changed();
    return a.id;
  }

  /* ---------- Claude ---------- */
  const views = new Map(); // account id -> WebContentsView
  let shown = null;
  let vault = "";
  const claudeHome = test?.claudeHome || CLAUDE_HOME;
  const stays = (url) => STAY.test(url) || Boolean(test?.claudeHome && url.startsWith(test.claudeHome));
  const outside = (url) => { if (/^https:/i.test(url)) shell.openExternal(url).catch(() => {}); };
  const state = (id) => {
    const wc = views.get(id)?.webContents;
    return wc ? { id, url: wc.getURL(), title: wc.getTitle(), back: wc.navigationHistory.canGoBack(), loading: wc.isLoading() } : null;
  };

  function claudeView(id) {
    if (views.has(id)) return views.get(id);
    const a = find(id, "claude");
    const ses = session.fromPartition(`persist:claude-${a.id}`);
    ses.setPermissionRequestHandler((_wc, permission, done) => done(["clipboard-sanitized-write", "fullscreen"].includes(permission)));
    ses.removeAllListeners("will-download");
    ses.on("will-download", (_e, item) => {
      const inbox = vault ? path.join(vault, "Inbox") : app.getPath("downloads");
      item.setSaveDialogOptions({ defaultPath: path.join(fs.existsSync(inbox) ? inbox : app.getPath("downloads"), path.basename(item.getFilename())) });
      item.once("done", (_ev, how) => how === "completed" && send("online-file", { name: path.basename(item.getSavePath()), state: "downloaded" }));
    });
    const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const wc = view.webContents;
    const guard = (e) => { if (e.isMainFrame !== false && !stays(e.url)) { e.preventDefault(); if (/^https:\/\/accounts\.google\.com\//i.test(e.url)) send("online-claude-google", { id }); else outside(e.url); } };
    wc.on("will-navigate", guard);
    wc.on("will-redirect", guard);
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\/accounts\.google\.com\//i.test(url)) send("online-claude-google", { id });
      else if (stays(url)) wc.loadURL(url).catch(() => {});
      else outside(url);
      return { action: "deny" };
    });
    const tell = () => { send("online-claude", state(id)); noteSoon(id); };
    for (const ev of ["did-navigate", "did-navigate-in-page", "page-title-updated", "did-stop-loading", "did-start-loading"]) wc.on(ev, tell);
    wc.on("did-fail-load", (_e, code, text, _url, main) => { if (main && code !== -3) send("online-claude", { ...state(id), error: text || "Couldn't load the page." }); });
    views.set(id, view);
    wc.loadURL(claudeHome).catch(() => {});
    return view;
  }

  // File a note for an artifact the person opened, once its page title has settled.
  const waiting = new Map();
  const filed = new Set();
  function noteSoon(id) {
    clearTimeout(waiting.get(id));
    if (!data.fileArtifacts || !vault) return;
    waiting.set(id, setTimeout(async () => {
      const s = state(id);
      if (!s || s.loading) return;
      try {
        const notes = await import("./artifactNotes.mjs");
        const link = test?.claudeHome ? s.url.replace(test.claudeHome, CLAUDE_HOME) : s.url;
        const artifact = notes.artifactId(link), title = notes.cleanTitle(s.title);
        if (!artifact || !title || /^(claude|loading.*|artifact)$/i.test(title) || filed.has(`${vault}|${artifact}`)) return;
        const root = path.join(vault, "Artifacts");
        const r = notes.save(root, { url: link, title, updated: null });
        filed.add(`${vault}|${artifact}`);
        if (r?.status !== "added") return;
        notes.writeIndex(root);
        send("online-file", { name: title, state: "filed", path: r.file });
      } catch (err) { console.error("[online] artifact note failed", err); }
    }, 1500));
  }

  function hide() {
    if (!shown) return;
    const view = views.get(shown);
    const w = getMainWindow();
    if (view && w && !w.isDestroyed()) w.contentView.removeChildView(view);
    shown = null;
  }
  function show({ id, bounds, vaultPath }) {
    vault = insideHomeRoot(vaultPath) ? path.resolve(vaultPath) : "";
    const view = claudeView(id), w = getMainWindow();
    if (shown !== id) { hide(); w.contentView.addChildView(view); shown = id; }
    const n = (v) => Math.max(0, Math.round(Number(v) || 0));
    view.setBounds({ x: n(bounds?.x), y: n(bounds?.y), width: n(bounds?.width), height: n(bounds?.height) });
    return state(id);
  }

  function addClaude({ label } = {}) {
    const base = String(label || "").trim().slice(0, 60) || "Claude";
    let name = base;
    for (let i = 2; data.accounts.some((a) => a.kind === "claude" && a.label === name); i += 1) name = `${base} ${i}`;
    const a = { id: crypto.randomUUID(), kind: "claude", label: name };
    data.accounts.push(a);
    changed();
    return a.id;
  }

  async function remove({ id, force }) {
    const a = find(id);
    if (a.kind === "google") {
      const unsent = force ? [] : await drive.unsent(id);
      if (unsent.length) return { unsent };
      drive.dropAccount(id);
      tokens.delete(id); // The grant is not revoked: Google ties it to the whole app, so that would also stop Drive sync.
    } else {
      if (shown === id) hide();
      views.get(id)?.webContents.close();
      views.delete(id);
      await session.fromPartition(`persist:claude-${id}`).clearStorageData();
    }
    data.accounts = data.accounts.filter((x) => x.id !== id);
    changed();
    return { removed: true };
  }

  /* ---------- bridge ---------- */
  const inVault = (folder) => { if (!insideHomeRoot(folder)) throw new Error("Pick a folder that's on Kula's Home."); return folder; };
  const actions = {
    accounts: publicList,
    addGoogle, addClaude, remove,
    rename: ({ id, label }) => { const a = find(id, "claude"); a.label = String(label || "").trim().slice(0, 60) || a.label; changed(); },
    setFileArtifacts: ({ on }) => { data.fileArtifacts = Boolean(on); changed(); },
    list: ({ id, ...q }) => drive.list(find(id, "google").id, q),
    open: ({ id, fileId }) => drive.openFile(find(id, "google").id, fileId),
    move: ({ id, fileId, folderId }) => drive.move(find(id, "google").id, fileId, folderId),
    saveTo: ({ id, fileId, folder, remove: gone }) => drive.saveTo(find(id, "google").id, fileId, inVault(folder), { remove: Boolean(gone) }),
    addFiles: async ({ id, folderId, from }) => {
      find(id, "google");
      const files = test?.pickFiles || (await dialog.showOpenDialog(getMainWindow(), { title: "Add to Google Drive", properties: ["openFile", "multiSelections"], ...(insideHomeRoot(from) ? { defaultPath: from } : {}) })).filePaths;
      return files.length ? drive.addFiles(id, folderId, files) : [];
    },
    browse: ({ url }) => outside(String(url)),
    claudeShow: show,
    claudeHide: hide,
    claudeGo: ({ id, to }) => {
      const wc = claudeView(id).webContents;
      if (to === "back") wc.navigationHistory.goBack();
      else if (to === "reload") wc.reload();
      else if (to === "browser") outside(wc.getURL());
      else wc.loadURL(claudeHome).catch(() => {});
    },
  };
  ipcMain.handle("online", async (event, { action, ...args } = {}) => {
    if (event.sender !== getMainWindow()?.webContents) return { ok: false, error: "Not available here." };
    try {
      if (!Object.hasOwn(actions, action)) throw new Error("Unknown action.");
      return { ok: true, value: await actions[action](args) };
    } catch (err) {
      const offline = /fetch failed|ENOTFOUND|ECONN|ETIMEDOUT/i.test(`${err.message} ${err.cause?.code || ""}`);
      return { ok: false, code: err.code || "", error: offline ? "Can't reach Google Drive. Check your connection." : err.message };
    }
  });

  setTimeout(() => drive.catchUp().catch(() => {}), 8000).unref?.();
  let flushed = false;
  app.on("before-quit", (e) => {
    if (flushed || !data.accounts.some((a) => a.kind === "google")) return;
    flushed = true;
    e.preventDefault();
    // Give the last edit a few seconds to reach Drive. If it doesn't, catchUp sends it next time.
    Promise.race([drive.flushAll(), new Promise((r) => setTimeout(r, 4000))]).finally(() => { drive.stop(); app.quit(); });
  });
  return { isWorkingCopy: drive.isCopy };
}

module.exports = { registerOnline };
