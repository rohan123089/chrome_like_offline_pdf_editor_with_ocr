/**
 * Keep wall host (main process). The wall lives in the page; everything that touches files happens here.
 *
 *   keep-scan          every card: Keep/*.md, Keep/_archive/*.md, and any note with `keep: true`
 *   keep-read          one card in full
 *   keep-write         changes to one or more cards: ONE journaled batch (one Undo step), stale-file check
 *   keep-archive       move a card between Keep/ and Keep/_archive/ (journaled move, nothing deleted)
 *   keep-thumb         a small preview picture, made once into <vault>/.kula/thumbs/ (rebuilt if deleted)
 *   keep-import-pick   ask for a Google Takeout folder (read only; it is never changed)
 *   keep-import-read   the note JSON files in that folder
 *   keep-import-apply  write the cards of an import as ONE journaled batch (actor "import")
 *
 * Writes of existing cards go through the same note editor Claude uses (mcpFiles), so History, Undo and
 * stale-file checks are shared. Import creates files with the journal wrapper under one batch id.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// The journal modules load only when the host is registered, so the preload script can require this file for
// preloadApi() without pulling them in (same approach as electron/journalHost.cjs).
const journalMods = () => require("../../electron/vaultWrite.cjs");
const ignoreMods = () => require("../../electron/kulaIgnore.cjs");

const TEXT_MAX = 64 * 1024; // a card longer than this is shown but must be edited in its note
const HEAD_BYTES = 1536;
const SCAN_MAX = 20000;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const THUMB_DIR = path.join(".kula", "thumbs");
const THUMB_WIDTH = 480;
const FM_KEEP = /^---\r?\n(?:[^\n]*\n)*?keep:[ \t]*true[ \t]*(?:\r?\n|$)/;

const posix = (p) => String(p).split(path.sep).join("/");
const keyOf = (p) => path.resolve(String(p)).toLowerCase();
const inside = (parent, child) => {
  const a = keyOf(parent);
  const b = keyOf(child);
  return b === a || b.startsWith(a + path.sep);
};

/** Pure: is this relative path (posix) one of the Keep folder's own cards? */
function isKeepFolderRel(rel) {
  return /^Keep\/(?:_archive\/)?[^/]+\.md$/i.test(rel);
}

/** Default picture shrinker: Electron's nativeImage. Returns a JPEG buffer or null. */
function electronResize(buffer, width) {
  const { nativeImage } = require("electron");
  const img = nativeImage.createFromBuffer(buffer);
  if (img.isEmpty()) return null;
  const size = img.getSize();
  const out = size.width > width ? img.resize({ width, quality: "good" }) : img;
  return out.toJPEG(80);
}

function registerKeep({ ipcMain, getFiles, getRoots, dialog, resize = electronResize, mkBatchId = null }) {
  const { journalVaultWrite, newBatchId } = journalMods();
  const { shouldSkipDirName } = ignoreMods();
  mkBatchId = mkBatchId || newBatchId;
  const user = { folders: [] };
  const need = () => {
    const files = getFiles();
    if (!files) throw new Error("Kula is still starting. Try again in a moment.");
    return files;
  };
  let importDir = ""; // the one Takeout folder the person picked this session
  const headCache = new Map(); // path -> { mtimeMs, size, keep }

  async function rootOf(root) {
    if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("Pick a folder first.");
    const known = (await getRoots()).map((r) => (typeof r === "string" ? r : r?.path)).filter(Boolean);
    if (!known.some((k) => inside(k, root))) throw new Error("That folder is not one Kula can use.");
    const st = await fs.promises.stat(root).catch(() => null);
    if (!st?.isDirectory()) throw new Error("That folder is not there.");
    return path.resolve(root);
  }

  async function readHead(abs) {
    const fh = await fs.promises.open(abs, "r");
    try {
      const buf = Buffer.alloc(HEAD_BYTES);
      const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
      return buf.subarray(0, bytesRead).toString("utf8");
    } finally {
      await fh.close();
    }
  }

  async function isKeepNote(abs, st) {
    const c = headCache.get(abs);
    if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return c.keep;
    const keep = FM_KEEP.test(await readHead(abs).catch(() => ""));
    headCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, keep });
    return keep;
  }

  async function readEntry(root, abs, st, linked) {
    const truncated = st.size > TEXT_MAX;
    let text;
    if (truncated) {
      const fh = await fs.promises.open(abs, "r");
      try {
        const buf = Buffer.alloc(TEXT_MAX);
        const { bytesRead } = await fh.read(buf, 0, TEXT_MAX, 0);
        text = buf.subarray(0, bytesRead).toString("utf8");
      } finally {
        await fh.close();
      }
    } else text = await fs.promises.readFile(abs, "utf8");
    return { path: abs, rel: posix(path.relative(root, abs)), linked, mtimeMs: st.mtimeMs, size: st.size, truncated, text };
  }

  /** `known`: { path: mtimeMs } of cards the page already has; those come back as { path, unchanged: true }. */
  async function scan(rootIn, known = {}) {
    const root = await rootOf(rootIn);
    const out = [];
    const seen = new Set();
    const add = async (abs, linked) => {
      if (seen.has(keyOf(abs))) return;
      const st = await fs.promises.stat(abs).catch(() => null);
      if (!st?.isFile()) return;
      if (linked && !(await isKeepNote(abs, st))) return;
      seen.add(keyOf(abs));
      if (known && known[abs] === st.mtimeMs) out.push({ path: abs, unchanged: true });
      else out.push(await readEntry(root, abs, st, linked));
    };
    // 1. the Keep folder itself, then its archive
    for (const dir of [path.join(root, "Keep"), path.join(root, "Keep", "_archive")]) {
      const names = await fs.promises.readdir(dir).catch(() => []);
      for (let i = 0; i < names.length; i += 32) {
        await Promise.all(names.slice(i, i + 32).filter((n) => /\.md$/i.test(n)).map((n) => add(path.join(dir, n), false)));
      }
    }
    // 2. any other note that says `keep: true`
    const stack = [root];
    let visited = 0;
    while (stack.length && visited < SCAN_MAX) {
      const dir = stack.pop();
      const ents = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
      const mds = [];
      for (const e of ents) {
        if (e.isDirectory()) {
          if (dir === root && e.name.toLowerCase() === "keep") continue;
          if (!shouldSkipDirName(e.name, root)) stack.push(path.join(dir, e.name));
        } else if (e.isFile() && /\.md$/i.test(e.name)) mds.push(path.join(dir, e.name));
      }
      visited += mds.length;
      for (let i = 0; i < mds.length; i += 32) await Promise.all(mds.slice(i, i + 32).map((p) => add(p, true)));
    }
    return { ok: true, root, entries: out, truncated: visited >= SCAN_MAX };
  }

  /** A card path must be a Keep card or a note that says keep: true. Returns its absolute path. */
  async function cardPath(root, p) {
    const abs = path.resolve(String(p || ""));
    if (!/\.md$/i.test(abs) || !inside(root, abs)) throw new Error("That is not a card.");
    if (isKeepFolderRel(posix(path.relative(root, abs)))) return abs;
    const st = await fs.promises.stat(abs).catch(() => null);
    if (!st?.isFile() || !(await isKeepNote(abs, st))) throw new Error("That note is not on the wall.");
    return abs;
  }

  const stale = (e) => e?.code === "stale" || /changed since you read/i.test(String(e?.message || ""));

  ipcMain.handle("keep-scan", async (_e, { root, known } = {}) => {
    try {
      return await scan(root, known);
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  ipcMain.handle("keep-read", async (_e, { root, path: p } = {}) => {
    try {
      const r = await rootOf(root);
      const abs = await cardPath(r, p);
      const st = await fs.promises.stat(abs);
      if (st.size > 2 * 1024 * 1024) return { ok: false, error: "That note is too big to edit here. Open the note." };
      return { ok: true, text: await fs.promises.readFile(abs, "utf8"), mtimeMs: st.mtimeMs };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  /** writes: [{ path, text, expectMtime? }]. One batch, so one Undo. */
  ipcMain.handle("keep-write", async (_e, { root, writes } = {}) => {
    try {
      const r = await rootOf(root);
      const list = Array.isArray(writes) ? writes : [];
      if (!list.length) return { ok: true, changed: false };
      if (list.length > 80) throw new Error("Too many cards at once.");
      const edits = [];
      for (const w of list) {
        if (typeof w?.text !== "string") throw new Error("Missing card text.");
        const abs = await cardPath(r, w.path).catch(async (err) => {
          // a brand-new card may be created inside Keep/
          const target = path.resolve(String(w.path || ""));
          if (w.create && inside(r, target) && isKeepFolderRel(posix(path.relative(r, target)))) return target;
          throw err;
        });
        edits.push({ op: "write", path: abs, content: w.text, expectMtime: w.create ? null : w.expectMtime ?? null });
      }
      if (list.some((w) => w.create)) await fs.promises.mkdir(path.join(r, "Keep"), { recursive: true });
      const res = await need().mdBatch(edits, user, { actor: "human", tool: "keep_card" });
      if (res?.pendingApproval) return { ok: true, pendingApproval: true };
      const mtimes = {};
      for (const e of edits) mtimes[e.path] = (await fs.promises.stat(e.path).catch(() => null))?.mtimeMs || 0;
      return { ok: true, changed: Boolean(res?.changed), batchId: res?.batchId || "", mtimes };
    } catch (e) {
      if (stale(e)) return { ok: false, conflict: true, error: "This card changed somewhere else. It was reloaded; try again." };
      return { ok: false, error: String(e?.message || e) };
    }
  });

  /** Move a Keep/ card into Keep/_archive/ or back. The caller writes `archived:` in the file first. */
  ipcMain.handle("keep-archive", async (_e, { root, path: p, archived } = {}) => {
    try {
      const r = await rootOf(root);
      const abs = path.resolve(String(p || ""));
      const rel = posix(path.relative(r, abs));
      if (!isKeepFolderRel(rel)) return { ok: true, moved: false, path: abs }; // a linked note stays where it is
      const inArchive = /^Keep\/_archive\//i.test(rel);
      if (Boolean(archived) === inArchive) return { ok: true, moved: false, path: abs };
      const destDir = path.join(r, "Keep", archived ? "_archive" : "");
      const to = path.join(destDir, path.basename(abs));
      if (await fs.promises.stat(to).catch(() => null)) return { ok: false, error: `"${path.basename(to)}" is already there.` };
      await fs.promises.mkdir(destDir, { recursive: true });
      // A plain move journaled the same way md_move journals it (op "move"). Nothing is deleted.
      require("../../electron/fileSave.cjs").markSelfWrite(abs);
      require("../../electron/fileSave.cjs").markSelfWrite(to);
      await fs.promises.rename(abs, to);
      const batchId = mkBatchId();
      try {
        await journalMods().getJournal().append(r, {
          batch_id: batchId,
          actor: { kind: "human", client: "app-ui", session: "" },
          kind: "note",
          tool: "keep_archive",
          op: "move",
          path: rel,
          path_from: rel,
          path_to: posix(path.relative(r, to)),
          created: false,
          approval: { state: "auto" },
        });
      } catch (error) {
        // C5: put the card back so History and disk stay aligned; surface an honest error.
        try {
          await fs.promises.rename(to, abs);
        } catch {
          return {
            ok: false,
            error: "Moved, but History couldn't record it and the card could not be put back. Check Keep/_archive.",
          };
        }
        return {
          ok: false,
          error: "Couldn't record that in History. Nothing was changed." + (error?.message ? ` (${String(error.message).slice(0, 120)})` : ""),
        };
      }
      return { ok: true, moved: true, path: to, batchId };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  ipcMain.handle("keep-thumb", async (_e, { root, path: p, image } = {}) => {
    try {
      const r = await rootOf(root);
      const card = path.resolve(String(p || ""));
      if (!inside(r, card)) return { ok: false };
      const rels = [];
      if (typeof image === "string" && image) {
        rels.push(path.resolve(r, image)); // vault-relative, as written in `image:`
        rels.push(path.resolve(path.dirname(card), image));
      }
      let src = "";
      for (const c of rels) {
        if (inside(r, c) && IMAGE_EXT.test(c) && (await fs.promises.stat(c).catch(() => null))?.isFile()) {
          src = c;
          break;
        }
      }
      if (!src) return { ok: false };
      const st = await fs.promises.stat(src);
      const key = crypto.createHash("sha1").update(`${posix(path.relative(r, src))}|${st.mtimeMs}|${st.size}|${THUMB_WIDTH}`).digest("hex").slice(0, 24);
      const thumb = path.join(r, THUMB_DIR, `${key}.jpg`);
      let bytes = await fs.promises.readFile(thumb).catch(() => null);
      let made = false;
      if (!bytes) {
        const jpeg = resize(await fs.promises.readFile(src), THUMB_WIDTH);
        if (!jpeg) return { ok: false };
        await fs.promises.mkdir(path.dirname(thumb), { recursive: true });
        await fs.promises.writeFile(thumb, jpeg);
        bytes = Buffer.from(jpeg);
        made = true;
      }
      return { ok: true, made, url: `data:image/jpeg;base64,${bytes.toString("base64")}` };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ---- a drawn sketch (PNG bytes from the sketch pad), saved beside the cards ----

  const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const SKETCH_MAX_BYTES = 8 * 1024 * 1024;

  /** Narrow on purpose: one PNG, 8 MB at most, first bytes checked, into a new folder under Keep/_attachments/. */
  ipcMain.handle("keep-save-image", async (_e, { root, bytes } = {}) => {
    try {
      const r = await rootOf(root);
      const buf = Buffer.from(bytes || []);
      if (!buf.length || buf.length > SKETCH_MAX_BYTES) throw new Error("That picture is empty or too large.");
      if (!PNG_MAGIC.every((b, i) => buf[i] === b)) throw new Error("That isn't a PNG picture.");
      const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
      const dirRel = `Keep/_attachments/${stamp}-sketch-${crypto.randomBytes(2).toString("hex")}`;
      const abs = path.join(r, ...dirRel.split("/"), "sketch.png");
      await fs.promises.mkdir(path.dirname(abs), { recursive: true });
      await fs.promises.writeFile(abs, buf, { flag: "wx" });
      return { ok: true, rel: `${dirRel}/sketch.png`, size: buf.length };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ---- photos and files for a new card (picked by the person, copied into Keep/_attachments/) ----

  const ATTACH_MAX_FILES = 20;
  const ATTACH_MAX_BYTES = 200 * 1024 * 1024;
  const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", pdf: "application/pdf", txt: "text/plain", md: "text/markdown", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", mp4: "video/mp4", zip: "application/zip" };
  const safeName = (n) => String(n || "file").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "_").slice(0, 120) || "file";

  /** kind: "photo" (pictures only) or "file". Shows the file picker, copies what was picked, returns where it went. */
  ipcMain.handle("keep-attach", async (_e, { root, kind } = {}) => {
    try {
      const r = await rootOf(root);
      const photo = kind === "photo";
      const res = await dialog.showOpenDialog({
        title: photo ? "Pick photos to keep" : "Pick files to keep",
        properties: ["openFile", "multiSelections"],
        filters: photo ? [{ name: "Pictures", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp"] }] : [{ name: "All files", extensions: ["*"] }],
      });
      if (res.canceled || !res.filePaths?.length) return { ok: false, canceled: true };
      const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
      const files = [];
      const warnings = [];
      let n = 0;
      for (const from of res.filePaths.slice(0, ATTACH_MAX_FILES)) {
        const st = await fs.promises.stat(from).catch(() => null);
        const name = safeName(path.basename(from));
        if (!st?.isFile()) {
          warnings.push(`${name}: not a file`);
          continue;
        }
        if (st.size > ATTACH_MAX_BYTES) {
          warnings.push(`${name}: too big (over 200 MB)`);
          continue;
        }
        if (photo && !IMAGE_EXT.test(name)) {
          warnings.push(`${name}: not a picture`);
          continue;
        }
        const dirRel = `Keep/_attachments/${stamp}-${++n}-${crypto.randomBytes(2).toString("hex")}`;
        const to = path.join(r, ...dirRel.split("/"), name);
        await fs.promises.mkdir(path.dirname(to), { recursive: true });
        await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
        files.push({ rel: `${dirRel}/${name}`, name, size: st.size, mime: MIME[path.extname(name).slice(1).toLowerCase()] || "" });
      }
      if (res.filePaths.length > ATTACH_MAX_FILES) warnings.push(`Only the first ${ATTACH_MAX_FILES} were taken.`);
      return { ok: true, files, warnings };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // ---- Google Takeout import (the export folder is only ever read) ----

  ipcMain.handle("keep-import-pick", async () => {
    const res = await dialog.showOpenDialog({ title: "Pick the Google Takeout folder (Keep only)", properties: ["openDirectory"] });
    if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
    importDir = path.resolve(res.filePaths[0]);
    return { ok: true, dir: importDir };
  });

  ipcMain.handle("keep-import-read", async () => {
    try {
      if (!importDir) throw new Error("Pick the Takeout folder first.");
      const sources = [];
      const stack = [importDir];
      let seen = 0;
      while (stack.length && seen < SCAN_MAX) {
        const dir = stack.pop();
        const ents = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const e of ents) {
          const abs = path.join(dir, e.name);
          if (e.isDirectory()) stack.push(abs);
          else if (/\.json$/i.test(e.name)) {
            seen++;
            try {
              const note = JSON.parse(await fs.promises.readFile(abs, "utf8"));
              if (note && typeof note === "object" && !Array.isArray(note) && ("textContent" in note || "listContent" in note || "title" in note || "isTrashed" in note)) {
                sources.push({ stem: e.name.replace(/\.json$/i, ""), dir: posix(path.relative(importDir, dir)), note });
              }
            } catch {
              /* not a note */
            }
          }
        }
      }
      return { ok: true, dir: importDir, sources };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  /** cards: [{ relPath, text, attachments: [{ from, toRel }] }] from planImport(). */
  ipcMain.handle("keep-import-apply", async (_e, { root, cards } = {}) => {
    try {
      const r = await rootOf(root);
      if (!importDir) throw new Error("Pick the Takeout folder first.");
      const batchId = mkBatchId();
      const written = [];
      const skipped = [];
      const warnings = [];
      for (const c of Array.isArray(cards) ? cards : []) {
        const abs = path.resolve(r, String(c.relPath || ""));
        if (!inside(path.join(r, "Keep"), abs) || !/\.md$/i.test(abs)) {
          skipped.push({ relPath: c.relPath, why: "not inside Keep/" });
          continue;
        }
        await fs.promises.mkdir(path.dirname(abs), { recursive: true });
        try {
          await fs.promises.writeFile(abs, String(c.text), { flag: "wx" });
        } catch (error) {
          if (error?.code === "EEXIST") {
            skipped.push({ relPath: c.relPath, why: "a card with that name is already there" });
            continue;
          }
          throw error;
        }
        await journalVaultWrite({
          vaultRoot: r,
          absPath: abs,
          before: null,
          after: String(c.text),
          created: true,
          op: "create",
          tool: "keep_import",
          actor: "import",
          reason: "Google Keep import",
          batchId,
        });
        written.push(c.relPath);
        for (const a of c.attachments || []) {
          const from = path.resolve(importDir, String(a.from || ""));
          const to = path.resolve(r, String(a.toRel || ""));
          if (!inside(importDir, from) || !inside(path.join(r, "Keep", "_attachments"), to)) {
            warnings.push(`${a.from}: not copied (outside the allowed folders)`);
            continue;
          }
          try {
            await fs.promises.mkdir(path.dirname(to), { recursive: true });
            await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
          } catch (error) {
            if (error?.code !== "EEXIST") warnings.push(`${a.from}: not copied (${error?.code || "error"})`);
          }
        }
      }
      return { ok: true, batchId, written, skipped, warnings };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  return { scan, THUMB_DIR };
}

/** The `electronAPI.keep` object (preload exposes it with one line). */
function preloadApi(ipcRenderer) {
  return {
    scan: (p) => ipcRenderer.invoke("keep-scan", p || {}),
    read: (p) => ipcRenderer.invoke("keep-read", p || {}),
    write: (p) => ipcRenderer.invoke("keep-write", p || {}),
    archive: (p) => ipcRenderer.invoke("keep-archive", p || {}),
    thumb: (p) => ipcRenderer.invoke("keep-thumb", p || {}),
    attach: (p) => ipcRenderer.invoke("keep-attach", p || {}),
    saveImage: (p) => ipcRenderer.invoke("keep-save-image", p || {}),
    importPick: () => ipcRenderer.invoke("keep-import-pick"),
    importRead: () => ipcRenderer.invoke("keep-import-read"),
    importApply: (p) => ipcRenderer.invoke("keep-import-apply", p || {}),
  };
}

module.exports = { registerKeep, preloadApi, isKeepFolderRel, THUMB_DIR, FM_KEEP };
