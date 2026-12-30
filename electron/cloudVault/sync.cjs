/**
 * The cloud vault sync: for each folder the person turned on, keep (a) an encrypted copy of every file
 * ("store") and/or (b) a searchable copy of notes and PDF text for Claude ("readable").
 * Electron-free so Kula's Settings page, the command-line tool and the tests all call the same code.
 * Safe to run any time: unchanged files cost nothing, an interrupted run resumes, and a run that would
 * wipe most of the cloud copy (vault folder missing, drive unplugged) stops instead.
 */
const fs = require("node:fs");
const path = require("node:path");
const { isIgnored } = require("../kulaIgnore.cjs");
const F = require("./files.cjs");
const { buildRecord, recordId } = require("./readable.cjs");
const { extractPdfText, joinPages } = require("./pdfText.cjs");
const { isExcludedPath } = require("./excluded.cjs");
const { createBudget, isMachineText } = require("./writeBudget.cjs");

const JUNK = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);
const BAK = /\.kula-bak-\d+$/;
const TEXT_EXT = /\.(md|txt)$/i;
const NOTE_MAX = 5 * 1024 * 1024;
const BATCH_RECORDS = 6, BATCH_BYTES = 900_000;

function walk(dir, root, out) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  if (ents.some((e) => e.isFile() && e.name === ".kula-private")) return;
  for (const e of ents) {
    const abs = path.join(dir, e.name);
    if (JUNK.has(e.name.toLowerCase()) || BAK.test(e.name) || isIgnored(abs, root, { isDir: e.isDirectory() })) continue;
    if (e.isDirectory()) walk(abs, root, out);
    else if (e.isFile()) out.push(abs);
  }
}

/**
 * @param {{vaultRoot:string, stateDir:string, client:any, keys:any,
 *   folders:Record<string,{store?:boolean,readable?:boolean}>, excluded?:string[], log?:(s:string)=>void,
 *   onProgress?:(p:any)=>void, force?:boolean}} o
 */
async function runSync(o) {
  const { vaultRoot, stateDir, client, keys, folders, excluded = [], log = () => {}, onProgress = () => {}, force = false } = o;
  const root = path.resolve(vaultRoot);
  const stateFile = path.join(stateDir, "state.json");
  let state = { files: {} };
  try { state = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}
  const saveState = () => { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(stateFile + ".tmp", JSON.stringify(state)); fs.renameSync(stateFile + ".tmp", stateFile); };

  // 1. what's on disk now, in the folders that are switched on
  const local = new Map(); // rel -> {abs, st, cfg}
  const missing = new Set(); // switched-on folders that aren't on disk right now (drive unplugged, renamed)
  for (const [name, cfg] of Object.entries(folders)) {
    if (!cfg.store && !cfg.readable) continue;
    if (isExcludedPath(name, excluded)) { log(`Folder "${name}" is kept off the online copy, skipping it.`); continue; } // never uploaded
    const dir = path.join(root, name);
    if (!fs.existsSync(dir)) { log(`Folder "${name}" not found, leaving its cloud copy alone.`); missing.add(name); continue; }
    const files = []; walk(dir, root, files);
    for (const abs of files) {
      let st; try { st = fs.statSync(abs); } catch { continue; }
      local.set(path.relative(root, abs).split(path.sep).join("/"), { abs, st, cfg });
    }
  }

  // 2. safety: don't let a missing drive look like "delete everything"
  const known = Object.keys(state.files);
  const heldBack = (r) => missing.has(r.split("/")[0]);
  const gone = known.filter((r) => !local.has(r) && !heldBack(r));
  // Files under an excluded folder are always removed from the online copy; that is not a sign of an unplugged drive.
  const missingNow = gone.filter((r) => !isExcludedPath(r, excluded));
  if (!force && known.length >= 20 && missingNow.length > known.length * 0.5) {
    throw new Error(`Stopping: ${missingNow.length} of ${known.length} files already in the cloud look missing here. If your drive is unplugged, reconnect it. If you really removed them, run again with force.`);
  }

  const manifest = await F.loadManifest(client, keys);
  const remoteReadable = await client.manifest();
  const total = local.size;
  const r = { scanned: total, storedNew: 0, storedBytes: 0, readableSent: 0, removed: 0, skipped: 0, errors: [], pdfNeedsOcr: [], truncated: [], readableWaiting: 0 };
  let done = 0, batch = [], batchBytes = 0, dirty = 0;
  const replaced = []; // older versions of files that changed; their chunks are dropped once nothing references them

  // Cloudflare allows a fixed number of writes a day. Stop before it, and stop at the first refused push instead of
  // retrying for every file. Whatever is left goes on a later run, because the online list won't have it.
  const budget = createBudget(state.writes);
  let paused = false, refused = false; // paused: take on no more; refused: Cloudflare said no, so don't ask again this run
  const push = async (records, remove) => { const res = await client.pushRecords(records, remove); budget.learn(res); state.writes = budget.saved(); return res || {}; };
  const flush = async () => {
    if (!batch.length) return;
    const sending = batch; batch = []; batchBytes = 0;
    if (refused) { r.readableWaiting += sending.length; return; }
    try {
      const late = (await push(sending)).deferred?.length || 0;
      r.readableSent += sending.length - late;
      if (late) { r.readableWaiting += late; paused = refused = true; }
    } catch (e) {
      paused = refused = true; r.readableWaiting += sending.length;
      r.errors.push({ path: "Search copy", error: String(e.message || e) });
      log(`Search copy paused until the next backup: ${e.message || e}`);
    }
  };
  const queue = async (rec) => {
    const sz = rec.encBody.length + rec.toks.length;
    if (batch.length && (batch.length >= BATCH_RECORDS || batchBytes + sz > BATCH_BYTES)) await flush();
    batch.push(rec); batchBytes += sz;
  };

  // 3. each file
  // Newest first, so today's notes never wait behind a big old folder.
  for (const [rel, { abs, st, cfg }] of [...local].sort((a, b) => b[1].st.mtimeMs - a[1].st.mtimeMs)) {
    onProgress({ phase: "files", done, total, current: rel, bytesUp: r.storedBytes });
    const prev = state.files[rel] || {};
    const unchanged = prev.mtime === Math.round(st.mtimeMs) && prev.size === st.size;
    try {
      if (cfg.store) {
        if (unchanged && prev.fileId && manifest.entries[rel]?.id === prev.fileId) { /* already stored */ }
        else {
          const sha = await F.sha256File(abs);
          const id = F.fileIdFor(keys, sha);
          const same = Object.values(manifest.entries).find((e) => e.id === id);
          if (!same) {
            await F.uploadFile(client, keys, abs, id, st.size, (n) => { r.storedBytes += n; onProgress({ phase: "files", done, total, current: rel, bytesUp: r.storedBytes }); });
            r.storedNew++;
          }
          const old = manifest.entries[rel];
          if (old && old.id !== id) replaced.push(old);
          manifest.entries[rel] = { id, size: st.size, mtime: Math.round(st.mtimeMs), chunks: F.chunkCount(st.size), sha };
          prev.fileId = id;
          if (++dirty >= 25) { await F.saveManifest(client, keys, manifest); dirty = 0; }
        }
      } else if (manifest.entries[rel]) { delete manifest.entries[rel]; dirty++; }

      if (cfg.readable && !isMachineText(rel)) {
        // Canvas downloads sometimes keep a .pdf name on a Word/video file; those have no PDF text to read and are not errors.
        const looksPdf = (() => { if (!/\.pdf$/i.test(rel)) return false; try { const fd = fs.openSync(abs, "r"); const b = Buffer.alloc(1024); const n = fs.readSync(fd, b, 0, 1024, 0); fs.closeSync(fd); return b.subarray(0, n).includes("%PDF"); } catch { return true; } })();
        const isPdf = looksPdf, isText = TEXT_EXT.test(rel);
        if ((isPdf || isText) && st.size <= (isPdf ? 200 * 1024 * 1024 : NOTE_MAX)) {
          const id = await recordId(keys, rel);
          if (unchanged && prev.rhash && remoteReadable[id] === prev.rhash) { r.skipped++; }
          else if (paused) { r.readableWaiting++; delete prev.rhash; } // no hash = look at it again next run
          else {
            let body;
            if (isPdf) {
              const t = await extractPdfText(abs);
              body = joinPages(t.pages);
              if (t.needsOcr) r.pdfNeedsOcr.push({ path: rel, pages: t.needsOcr, of: t.pageCount });
            } else body = fs.readFileSync(abs, "utf8");
            const rec = await buildRecord(keys, rel, body, { kind: isPdf ? "pdf" : "md", mtime: st.mtimeMs, size: st.size });
            if (rec.truncated) r.truncated.push(rel);
            const cost = budget.cost(rec, !remoteReadable[id]);
            if (remoteReadable[id] === rec.hash) { r.skipped++; prev.rhash = rec.hash; } // saved again without a change
            else if (!budget.fits(cost)) { paused = true; r.readableWaiting++; delete prev.rhash; }
            else { budget.spend(cost); await queue(rec); prev.rhash = rec.hash; }
          }
        }
      }
      prev.mtime = Math.round(st.mtimeMs); prev.size = st.size;
      state.files[rel] = prev;
    } catch (e) {
      r.errors.push({ path: rel, error: String(e.message || e) });
      log(`Problem with ${rel}: ${e.message || e}`);
    }
    done++;
    if (done % 50 === 0) saveState();
  }
  await flush();

  // 4. things that are gone (or whose folder was switched off)
  const removeIds = [], orphanChunks = [], relOf = new Map();
  // Anything the manifest still holds under an excluded folder goes too, even if local state forgot it.
  for (const rel of Object.keys(manifest.entries)) if (isExcludedPath(rel, excluded) && !gone.includes(rel)) gone.push(rel);
  for (const rel of gone) {
    const id = await recordId(keys, rel);
    if (remoteReadable[id]) {
      const cost = budget.removeCost(rel);
      // Over budget: leave it listed as known, so the next run finds it gone again. Excluded folders never wait here.
      if (!isExcludedPath(rel, excluded) && (paused || !budget.fits(cost))) { r.readableWaiting++; continue; }
      budget.spend(cost); removeIds.push(id); relOf.set(id, rel);
    }
    const e = manifest.entries[rel];
    delete manifest.entries[rel]; delete state.files[rel]; r.removed++;
    if (e && !Object.values(manifest.entries).some((x) => x.id === e.id)) orphanChunks.push(...F.chunkNames(e.id, e.size));
    dirty++;
  }
  const stillUsed = new Set(Object.values(manifest.entries).map((e) => e.id));
  for (const e of replaced) if (!stillUsed.has(e.id)) orphanChunks.push(...F.chunkNames(e.id, e.size));
  if (removeIds.length) for (let i = 0; i < removeIds.length; i += 200) {
    const res = await push([], removeIds.slice(i, i + 200));
    for (const id of res.deferredRemove || []) { state.files[relOf.get(id)] = {}; r.readableWaiting++; }
  }
  if (dirty) await F.saveManifest(client, keys, manifest);
  for (let i = 0; i < orphanChunks.length; i += 500) await client.deleteBlobs(orphanChunks.slice(i, i + 500));
  state.writes = budget.saved();
  saveState();
  // Heartbeat: the Worker's "last push" time only moves when records are pushed, so a healthy run that found nothing
  // new used to look like a stall (status showed days-old "last push"). An empty push just stamps the time.
  if (!r.readableSent && !removeIds.length && !r.errors.some((e) => e.path === "Search copy")) { try { await client.pushRecords([], []); } catch (e) { log(`Heartbeat failed: ${e.message || e}`); } }
  onProgress({ phase: "done", done: total, total, bytesUp: r.storedBytes });
  return r;
}

module.exports = { runSync, walk };
