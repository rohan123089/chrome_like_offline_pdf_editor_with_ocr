/**
 * Google Drive files for any number of accounts: list, open, edit, move. Plain REST, no Electron, so tests run it
 * against a fake server. Separate from js/core/googleDrive.js, which is the older app-folder backup.
 *
 * Opening downloads a working copy. When that copy changes, flush() sends it back, but only if Drive still has the
 * version we started from; otherwise the edit goes up as a second file, so neither side is overwritten.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const FOLDER = "application/vnd.google-apps.folder";
const SHORTCUT = "application/vnd.google-apps.shortcut";
const FIELDS = "id,name,trashed,mimeType,modifiedTime,size,md5Checksum,webViewLink,parents,ownedByMe,capabilities(canEdit,canTrash,canMoveItemWithinDrive,canAddChildren),shortcutDetails(targetId,targetMimeType)";
const DAY = 86400000;

const md5File = async (file) => {
  const hash = crypto.createHash("md5");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};
const safeName = (name) => String(name || "").replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 140).replace(/[. ]+$/, "") || "Untitled";
const quote = (s) => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const isGoogleDoc = (m) => /^application\/vnd\.google-apps\./.test(m || "");

function createDriveFiles({ cacheDir, getToken, base = "https://www.googleapis.com", fetchFn = fetch, onChange = () => {} }) {
  const open = new Map(); // key -> { meta, dir, timer }
  const flushing = new Map();

  async function call(accountId, url, opts = {}, retry = true) {
    const token = await getToken(accountId, { fresh: !retry });
    const res = await fetchFn(url.startsWith("http") ? url : base + url, { ...opts, headers: { ...opts.headers, Authorization: `Bearer ${token}` } });
    if (res.status === 401 && retry) return call(accountId, url, opts, false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err = new Error(body.error?.message || `Google Drive error ${res.status}`);
      err.status = res.status;
      err.reason = body.error?.errors?.[0]?.reason || "";
      throw err;
    }
    return res;
  }
  const json = async (...args) => (await call(...args)).json();
  const fileUrl = (id, extra = "") => `/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true${extra}`;
  const getMeta = (accountId, id) => json(accountId, fileUrl(id, `&fields=${encodeURIComponent(FIELDS)}`));

  function clean(f) {
    const viaShortcut = f.mimeType === SHORTCUT && f.shortcutDetails?.targetId;
    const mimeType = viaShortcut ? f.shortcutDetails.targetMimeType : f.mimeType;
    return {
      id: viaShortcut ? f.shortcutDetails.targetId : f.id,
      name: f.name, mimeType, folder: mimeType === FOLDER, googleDoc: mimeType !== FOLDER && isGoogleDoc(mimeType),
      modified: f.modifiedTime || "", size: Number(f.size) || 0, link: f.webViewLink || "", shortcut: Boolean(viaShortcut),
      canEdit: Boolean(f.capabilities?.canEdit), canTrash: Boolean(f.capabilities?.canTrash), canMove: !viaShortcut && Boolean(f.capabilities?.canMoveItemWithinDrive),
    };
  }

  async function list(accountId, { view = "folder", folderId = "root", query = "", pageToken = "", foldersOnly = false } = {}) {
    const q = ["trashed=false"];
    let orderBy = "folder,name_natural";
    if (query) { q.push(`fullText contains '${quote(query)}'`); orderBy = ""; }
    else if (view === "shared") q.push("sharedWithMe=true");
    else if (view === "recent") { q.push(`mimeType!='${FOLDER}'`); orderBy = "viewedByMeTime desc"; }
    else q.push(`'${quote(folderId)}' in parents`);
    if (foldersOnly) q.push(`mimeType='${FOLDER}'`);
    const p = new URLSearchParams({ q: q.join(" and "), pageSize: "100", fields: `nextPageToken,files(${FIELDS})`, supportsAllDrives: "true", includeItemsFromAllDrives: "true" });
    if (orderBy) p.set("orderBy", orderBy);
    if (pageToken) p.set("pageToken", pageToken);
    const data = await json(accountId, `/drive/v3/files?${p}`);
    return { files: (data.files || []).map(clean), nextPageToken: data.nextPageToken || "" };
  }

  // ---- working copies ----
  const keyOf = (accountId, id) => crypto.createHash("sha1").update(`${accountId}/${id}`).digest("hex").slice(0, 20);
  const readMeta = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, "about.json"), "utf8")); } catch { return null; } };
  const saveMeta = (dir, meta) => {
    const tmp = path.join(dir, "about.tmp");
    fs.writeFileSync(tmp, JSON.stringify(meta));
    fs.renameSync(tmp, path.join(dir, "about.json"));
  };
  const copyPath = (dir, meta) => path.join(dir, meta.file);

  async function download(accountId, meta, to, { pdf = false } = {}) {
    const url = pdf
      ? `/drive/v3/files/${encodeURIComponent(meta.id)}/export?mimeType=application/pdf`
      : fileUrl(meta.id, "&alt=media");
    const tmp = `${to}.part`;
    try {
      const res = await call(accountId, url);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
      const md5 = await md5File(tmp);
      if (!pdf && meta.md5Checksum && md5 !== meta.md5Checksum) throw new Error("The download was incomplete. Try again.");
      if (fs.existsSync(to)) fs.chmodSync(to, 0o644); // Windows won't replace a read-only file
      fs.renameSync(tmp, to);
      return md5;
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      if (err.reason === "exportSizeLimitExceeded") throw new Error("Google can't turn this one into a PDF because it's too big. Open it in the browser instead.");
      throw err;
    }
  }

  function watch(key, dir, meta) {
    const file = copyPath(dir, meta);
    const old = open.get(key);
    if (old) fs.unwatchFile(old.file);
    const entry = { dir, file, timer: null };
    open.set(key, entry);
    // Polling, not fs.watch: Kula saves by replacing the file, which ends an fs.watch on Windows.
    fs.watchFile(file, { interval: 1500, persistent: false }, () => {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => flush(key).catch(() => {}), 1200);
    });
  }

  async function openFile(accountId, id) {
    const key = keyOf(accountId, id), dir = path.join(cacheDir, key);
    // Unsent edits from last time go first, so a fresh download can't replace them.
    let have = readMeta(dir);
    if (have) { await flush(key); have = readMeta(dir); }
    if (have?.pending) return { path: copyPath(dir, have), name: have.name, editable: true, pending: true };
    const remote = await getMeta(accountId, id);
    if (remote.mimeType === FOLDER) throw new Error("That's a folder.");
    const pdf = isGoogleDoc(remote.mimeType);
    const editable = !pdf && Boolean(remote.capabilities?.canEdit);
    const file = pdf ? `${safeName(remote.name)}.pdf` : safeName(remote.name);
    const same = have && have.file === file && fs.existsSync(copyPath(dir, have)) && (pdf ? have.modified === remote.modifiedTime : have.base === remote.md5Checksum);
    fs.mkdirSync(dir, { recursive: true });
    const base = same ? have.base : await download(accountId, remote, path.join(dir, file), { pdf });
    const meta = { accountId, id, name: remote.name, file, mimeType: remote.mimeType, base, modified: remote.modifiedTime, editable, parents: remote.parents || [], opened: Date.now(), pending: false };
    saveMeta(dir, meta);
    watch(key, dir, meta);
    if (!editable) fs.chmodSync(path.join(dir, file), 0o444); // view only: a save must fail out loud, not vanish
    return { path: path.join(dir, file), name: file, editable, googleDoc: pdf, link: remote.webViewLink || "" };
  }

  function flush(key) {
    const run = (flushing.get(key) || Promise.resolve()).catch(() => {}).then(() => flushNow(key));
    flushing.set(key, run);
    return run.finally(() => { if (flushing.get(key) === run) flushing.delete(key); });
  }
  async function flushNow(key) {
    const dir = path.join(cacheDir, key), meta = readMeta(dir);
    if (!meta || !fs.existsSync(copyPath(dir, meta))) return { state: "same" };
    if (!meta.editable) {
      if (!open.has(key) || (await md5File(copyPath(dir, meta))) === meta.base) return { state: "same" };
      onChange({ accountId: meta.accountId, id: meta.id, name: meta.name, state: "viewonly" });
      return { state: "viewonly" };
    }
    const bytes = fs.readFileSync(copyPath(dir, meta)); // one read, so what is hashed is what is sent
    const mine = crypto.createHash("md5").update(bytes).digest("hex");
    if (mine === meta.base) { if (meta.pending) saveMeta(dir, { ...meta, pending: false }); return { state: "same" }; }
    const tell = (state, extra = {}) => { onChange({ accountId: meta.accountId, id: meta.id, name: meta.name, state, ...extra }); return { state, ...extra }; };
    if (!meta.pending) saveMeta(dir, { ...meta, pending: true });
    try {
      const remote = await getMeta(meta.accountId, meta.id).catch((err) => { if (err.status === 404) return null; throw err; });
      const type = { "Content-Type": meta.mimeType || "application/octet-stream" };
      if (remote && !remote.trashed && remote.md5Checksum === meta.base && remote.capabilities?.canEdit) {
        const done = await json(meta.accountId, `/upload/drive/v3/files/${encodeURIComponent(meta.id)}?uploadType=media&supportsAllDrives=true&fields=md5Checksum,modifiedTime`, { method: "PATCH", headers: type, body: bytes });
        saveMeta(dir, { ...meta, base: done.md5Checksum || mine, modified: done.modifiedTime, pending: false });
        return tell("saved");
      }
      const ext = path.extname(meta.name);
      const name = `${path.basename(meta.name, ext)} (edited in Kula)${ext}`;
      const made = await upload(meta.accountId, { name, mimeType: meta.mimeType, bytes, parents: meta.parents });
      // From here on this working copy belongs to the new file.
      saveMeta(dir, { ...meta, id: made.id, name, base: mine, parents: made.parents || [], pending: false });
      return tell("conflict", { savedAs: name });
    } catch (err) {
      return tell("waiting", { error: err.message });
    }
  }

  async function upload(accountId, { name, mimeType, bytes, parents }) {
    const send = (where) => {
      const mark = `kula${crypto.randomBytes(12).toString("hex")}`;
      const about = JSON.stringify({ name, ...(where?.length ? { parents: where } : {}) });
      const body = Buffer.concat([
        Buffer.from(`--${mark}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${about}\r\n--${mark}\r\nContent-Type: ${mimeType || "application/octet-stream"}\r\n\r\n`),
        bytes, Buffer.from(`\r\n--${mark}--`),
      ]);
      return json(accountId, "/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,md5Checksum,parents", { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${mark}` }, body });
    };
    try { return await send(parents); } catch (err) {
      // No permission to add to that folder (a shared one, say): keep the edit in My Drive.
      if (parents?.length && (err.status === 403 || err.status === 404)) return send(null);
      throw err;
    }
  }

  async function addFiles(accountId, folderId, files) {
    const out = [];
    for (const file of files) out.push(await upload(accountId, { name: path.basename(file), bytes: await fs.promises.readFile(file), parents: [folderId || "root"] }));
    return out.map((f) => f.name);
  }

  async function move(accountId, id, toFolderId) {
    const meta = await getMeta(accountId, id);
    const from = (meta.parents || []).join(",");
    await call(accountId, fileUrl(id, `&addParents=${encodeURIComponent(toFolderId)}${from ? `&removeParents=${encodeURIComponent(from)}` : ""}&fields=id`), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" });
  }

  /** Copy into a local folder; with `remove`, put the Drive original in Drive's trash once the copy is verified. */
  async function saveTo(accountId, id, folder, { remove = false } = {}) {
    const dir = path.join(cacheDir, keyOf(accountId, id));
    if (readMeta(dir)) { const r = await flush(keyOf(accountId, id)); if (r.state === "waiting") throw new Error("Your last edit hasn't reached Drive yet. Try again when you're online."); }
    const meta = await getMeta(accountId, id);
    if (meta.mimeType === FOLDER) throw new Error("Only files can be moved into Kula, not whole folders.");
    const pdf = isGoogleDoc(meta.mimeType);
    if (pdf && remove) throw new Error("Google Docs, Sheets and Slides can only be copied into Kula, as a PDF.");
    const full = safeName(meta.name) + (pdf ? ".pdf" : ""), ext = path.extname(full), stem = path.basename(full, ext);
    fs.mkdirSync(folder, { recursive: true });
    const tmp = path.join(folder, `.kula-${crypto.randomBytes(6).toString("hex")}`);
    let to;
    try {
      await download(accountId, meta, tmp, { pdf });
      for (let i = 1; ; i += 1) {
        to = path.join(folder, `${stem}${i > 1 ? ` (${i})` : ""}${ext}`);
        try { fs.copyFileSync(tmp, to, fs.constants.COPYFILE_EXCL); break; } catch (err) { if (err.code !== "EEXIST") throw err; }
      }
    } finally { fs.rmSync(tmp, { force: true }); }
    let removed = false;
    if (remove && meta.capabilities?.canTrash) {
      await call(accountId, fileUrl(id, "&fields=id"), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
      removed = true;
      forget(keyOf(accountId, id));
    }
    return { path: to, removed };
  }

  function forget(key) {
    const entry = open.get(key);
    if (entry) { clearTimeout(entry.timer); fs.unwatchFile(entry.file); open.delete(key); }
    try { for (const f of fs.readdirSync(path.join(cacheDir, key))) fs.chmodSync(path.join(cacheDir, key, f), 0o644); } catch { /* gone already */ }
    fs.rmSync(path.join(cacheDir, key), { recursive: true, force: true });
  }

  const copies = () => { try { return fs.readdirSync(cacheDir).map((key) => ({ key, meta: readMeta(path.join(cacheDir, key)) })).filter((c) => c.meta); } catch { return []; } };
  /** At startup: send edits that never made it, then drop copies nobody has opened for 30 days. */
  async function catchUp() {
    for (const { key, meta } of copies()) {
      const r = await flush(key).catch(() => ({ state: "waiting" }));
      if (r.state === "same" && Date.now() - meta.opened > 30 * DAY) forget(key);
    }
  }
  /** Names of this account's edits that Drive doesn't have yet. */
  async function unsent(accountId) {
    const out = [];
    for (const { key, meta } of copies()) if (meta.accountId === accountId && (await flush(key)).state === "waiting") out.push(meta.name);
    return out;
  }
  const dropAccount = (accountId) => copies().filter((c) => c.meta.accountId === accountId).forEach((c) => forget(c.key));
  const isCopy = (p) => { const rel = path.relative(cacheDir, path.resolve(String(p))); return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel); };
  const flushAll = () => Promise.all([...open.keys()].map((k) => flush(k).catch(() => {})));
  const stop = () => { for (const e of open.values()) { clearTimeout(e.timer); fs.unwatchFile(e.file); } open.clear(); };

  return { list, openFile, addFiles, move, saveTo, catchUp, unsent, dropAccount, isCopy, flushAll, stop };
}

module.exports = { createDriveFiles };
