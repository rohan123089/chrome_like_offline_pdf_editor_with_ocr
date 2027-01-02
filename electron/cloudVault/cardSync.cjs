/**
 * Card sync over the online copy: keeps Keep/, Inbox/, Todo/ and Read/ the same on every paired device, whether or not
 * Syncthing is up. It runs next to Syncthing, never instead of it: both end at the same file contents, so
 * whichever channel delivers first wins and the other finds nothing left to do.
 *
 * How (the phone app, satchel/format .../cloud/CardSync.kt, does exactly the same):
 *  - Each device owns one sealed "ledger" blob (slot 0..7) listing its files: path -> { sha, mtime, size } or { gone }.
 *    Only its owner ever writes it, so two devices can never overwrite each other.
 *  - A file's bytes are one sealed blob named from the file's sha, so identical content is stored once.
 *  - A round reads the other ledgers, decides per file with plan(), downloads what is newer, then writes its own ledger.
 *  - `base` remembers the content both sides last agreed on. That tells "I changed it" from "they changed it".
 *  - Each ledger entry carries `hist`, the versions it replaced, so an edit made on top of ours can be told from an
 *    edit made at the same moment as ours (without it, two devices saving at once swap versions forever).
 *  - Both changed it: different lines are combined (merge3). If the same line changed twice, the newer edit wins and
 *    the other copy is kept in _Quarantine/sync-conflicts/.
 *  - If most files vanish at once (folder unlinked, drive unplugged) the round stops instead of telling everyone to delete.
 *  - Deleted on one side and unchanged on the other: the file moves to _Quarantine/sync-deleted/ (never erased).
 * Two tracks use this: the cards (always on) and the notes in the person's other folders (`notesTrack`, once an account
 * is connected). They keep separate ledgers, so an app that only knows cards never sees, or deletes, the notes.
 * Nothing here needs the Worker to change: ledgers and files are ordinary blobs with hex names.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { seal, open } = require("./seal.cjs");
const { merge3 } = require("./merge3.cjs");
const { isIgnored } = require("../kulaIgnore.cjs");

const SLOTS = 8;
const ROOTS = ["Keep", "Inbox", "Todo", "Read"];
const HIST_MAX = 12;
const THIN_MS = 10 * 60 * 1000;
const MAX_BYTES = 3 * 1024 * 1024;
const EXT = /\.(md|png|jpe?g|webp|gif)$/i;
const TOMBSTONE_MS = 30 * 24 * 3600 * 1000;
const SALT = Buffer.from("kula-cardsync/v1");

const hex32 = (keys, label) => crypto.createHmac("sha256", keys.files).update(label).digest("hex").slice(0, 32);
const ledgerId = (keys, slot, prefix = CARDS.prefix) => hex32(keys, `${prefix}:${slot}`);
const fileId = (keys, sha) => hex32(keys, "cardsync-file:" + sha);
const fileKey = (keys, id) => Buffer.from(crypto.hkdfSync("sha256", keys.files, SALT, id, 32));
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/** Which paths travel. Everything else (PDFs, voice, dot-files, Syncthing's own conflict copies) stays out. */
function inScope(rel) {
  const parts = rel.split("/");
  if (parts.length < 2 || !ROOTS.includes(parts[0]) || !EXT.test(rel)) return false;
  if (parts.some((x) => x.startsWith(".") || x.startsWith("~"))) return false;
  if (/\.sync-conflict-|\.kula-sync-|\.tmp$/i.test(rel)) return false;
  return true;
}

const CARDS = { name: "cards", prefix: "cardsync-ledger", inScope, scan: (root) => scanLocal(root) };

/** Old AI-tool backups and leftovers: thousands of files nobody reads on a phone. Named here, not only in .kulaignore, so the phone agrees. */
const BACKUP_DIR = /^(cursor-backup|agent-transcripts|_backups|_quarantine$|node_modules$|dist$|win-unpacked$)/i;
/** Is this a note in one of `folders`? Cards have their own track. Same rule as CardSync.noteInScope on the phone. */
function noteInScope(rel, folders) {
  const parts = rel.split("/");
  if (parts.length < 2 || !folders.includes(parts[0]) || ROOTS.includes(parts[0]) || !/\.md$/i.test(rel)) return false;
  if (parts.some((x) => !x || x.startsWith(".") || x.startsWith("~") || BACKUP_DIR.test(x))) return false;
  return !/\.sync-conflict-|\.kula-sync-|\.tmp$/i.test(rel);
}
/** The notes in `folders`. Leave `folders` out on a device that has no choice of its own: it then follows the others. */
const notesTrack = (folders) => ({
  name: "notes", prefix: "notesync-ledger", folders,
  inScope: (rel) => noteInScope(rel, folders || []),
  scan: (root) => scanNotes(root, folders || []),
});

function scanNotes(root, folders) {
  const out = {};
  const walk = (dirAbs, relDir) => {
    let ents = [];
    try { ents = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
    if (ents.some((e) => e.isFile() && e.name === ".kula-private")) return;
    for (const e of ents) {
      const rel = `${relDir}/${e.name}`, abs = path.join(dirAbs, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith(".") && !BACKUP_DIR.test(e.name) && !isIgnored(abs, root, { isDir: true })) walk(abs, rel); continue; }
      if (!e.isFile() || !noteInScope(rel, folders) || isIgnored(abs, root, { isDir: false })) continue;
      let st; try { st = fs.statSync(abs); } catch { continue; }
      if (st.size <= MAX_BYTES) out[rel] = { abs, size: st.size, mtime: Math.round(st.mtimeMs) };
    }
  };
  for (const f of folders) if (!ROOTS.includes(f)) walk(path.join(root, f), f);
  return out;
}

/**
 * Pure decision for every path.
 *   local  rel -> { sha, mtime }       what is on this device now
 *   mine   rel -> sha                  the content this device last published or put in place (local is "unchanged" while equal)
 *   seen   rel -> sha                  the remote content this device last dealt with (remote is "unchanged" while equal)
 *   remote rel -> { sha, mtime, gone, hist } freshest entry from the other devices
 * Returns { download, conflict: [{ rel, remoteWins }], dropLocal, settle: { rel: sha } }.
 */
function plan({ local, mine, seen, remote }) {
  const out = { download: [], conflict: [], dropLocal: [], settle: {} };
  for (const rel of Object.keys(remote).sort()) {
    const L = local[rel], R = remote[rel];
    // Did they know about our version when they made theirs? (No hist: an older app, assume yes.)
    const knewOurs = !L || !R.hist || L.sha === seen[rel] || L.sha === R.sha || R.hist.includes(L.sha);
    if (R.gone) {
      if (L && L.sha === mine[rel] && knewOurs) out.dropLocal.push(rel);
      continue;
    }
    if (L && L.sha === R.sha) { out.settle[rel] = R.sha; continue; }
    if (seen[rel] === R.sha) continue; // nothing new from them: if we changed or deleted it, our ledger says so
    if (!L || (L.sha === mine[rel] && knewOurs)) { out.download.push(rel); continue; } // new there, or only they changed it (an edit beats our delete)
    const remoteWins = R.mtime > L.mtime || (R.mtime === L.mtime && R.sha > L.sha);
    out.conflict.push({ rel, remoteWins });
  }
  return out;
}

/** Freshest entry per path across the other devices' ledgers. A delete only beats a live entry that is older. */
function mergeRemote(ledgers) {
  const merged = {};
  for (const led of ledgers) {
    for (const [rel, e] of Object.entries(led.files || {})) {
      const cur = merged[rel];
      if (!cur || e.mtime > cur.mtime || (e.mtime === cur.mtime && !e.gone && cur.gone)) merged[rel] = e;
    }
  }
  return merged;
}

function scanLocal(root) {
  const out = {};
  const walk = (dirAbs, relDir) => {
    let ents = [];
    try { ents = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isDirectory()) { walk(path.join(dirAbs, e.name), rel); continue; }
      if (!e.isFile() || !inScope(rel)) continue;
      const abs = path.join(dirAbs, e.name);
      let st; try { st = fs.statSync(abs); } catch { continue; }
      if (st.size > MAX_BYTES) continue;
      out[rel] = { abs, size: st.size, mtime: Math.round(st.mtimeMs) };
    }
  };
  for (const r of ROOTS) walk(path.join(root, r), r);
  return out;
}

/** The first top-level folder that lost more than half of at least ten notes since last time, or "". */
function thinFolder(ledger, found) {
  const had = {}, have = {};
  for (const [rel, e] of Object.entries(ledger || {})) if (!e.gone) had[rel.split("/")[0]] = (had[rel.split("/")[0]] || 0) + 1;
  for (const rel of Object.keys(found)) have[rel.split("/")[0]] = (have[rel.split("/")[0]] || 0) + 1;
  return Object.keys(had).sort().find((f) => had[f] >= 10 && (have[f] || 0) < had[f] * 0.5) || "";
}

/** Newest first, no repeats, capped. */
const joinHist = (cur, ...lists) => [...new Set(lists.flat().filter((x) => x && x !== cur))].slice(0, HIST_MAX);
const isText = (rel) => /\.md$/i.test(rel);

const empty = () => ({ v: 2, uuid: crypto.randomUUID(), slot: -1, mine: {}, seen: {}, ledger: {}, uploaded: {}, shaCache: {} });

function readLedger(keys, slot, buf, prefix = CARDS.prefix) {
  const j = JSON.parse(open(keys.files, buf, `${prefix}:${slot}`).toString("utf8"));
  return { uuid: j.uuid, updated: j.updated || 0, files: j.files || {}, folders: Array.isArray(j.folders) ? j.folders : null };
}
async function fetchLedger(client, keys, slot, prefix = CARDS.prefix) {
  const buf = await client.getBlobOrNull(ledgerId(keys, slot, prefix));
  return buf ? readLedger(keys, slot, buf, prefix) : null;
}

/** Finds this device's slot: its own ledger if it has one, else the first free one (starting from a spot made from its id). */
async function claimSlot(client, keys, st, prefix) {
  if (st.slot >= 0) {
    const mine = await fetchLedger(client, keys, st.slot, prefix).catch(() => null);
    if (!mine || mine.uuid === st.uuid) return st.slot;
    st.slot = -1; // somebody else holds it (the online copy was reset): find another
  }
  const start = parseInt(sha256(Buffer.from(st.uuid)).slice(0, 8), 16) % SLOTS;
  for (let i = 0; i < SLOTS; i++) {
    const slot = (start + i) % SLOTS;
    const led = await fetchLedger(client, keys, slot, prefix);
    if (!led || led.uuid === st.uuid) { st.slot = slot; return slot; }
  }
  throw new Error("Eight devices already use this online copy.");
}

function writeAtomic(abs, buf, mtime) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.kula-sync-${process.pid}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, abs);
  if (mtime) { try { fs.utimesSync(abs, mtime / 1000, mtime / 1000); } catch { /* the sha already tells the two sides apart */ } }
}
function stash(root, sub, rel, buf, now) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  const abs = path.join(root, "_Quarantine", sub, `${stamp}__${rel.replace(/\//g, "__")}`);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
}

/**
 * One round. `state` is the object kept between rounds (load/save it with JSON); it is changed in place.
 * `readable`: which of the folders Claude may read. It travels in the ledger so the phone, which has no folder settings,
 * never makes a folder searchable that the laptop keeps closed.
 * Returns { uploaded, downloaded, conflicts, removed } for the Settings page.
 */
async function runCardSync({ root, client, keys, state, readable = [], track = CARDS, keepOff = [], now = Date.now() }) {
  const st = state;
  const res = { uploaded: 0, downloaded: 0, conflicts: 0, merged: 0, removed: 0, published: false, changed: [], gone: [] };
  const slot = await claimSlot(client, keys, st, track.prefix);

  // 1. what the other devices say
  const ledgers = [];
  for (let s = 0; s < SLOTS; s++) {
    if (s === slot) continue;
    const led = await fetchLedger(client, keys, s, track.prefix).catch(() => null);
    if (led) ledgers.push(led);
  }
  const chosen = track.folders; // this device's own choice of folders, if it has one
  if (track.name === "notes" && !chosen) {
    const from = ledgers.filter((l) => l.folders).sort((a, b) => b.updated - a.updated)[0];
    if (!from) return { ...res, waiting: true }; // nobody has said which folders yet
    track = notesTrack(from.folders.filter((f) => !keepOff.some((x) => x.toLowerCase() === String(f).toLowerCase())));
  }
  const remote = mergeRemote(ledgers);
  // Out of scope here (a folder this device keeps to itself, or an odd path): not ours to fetch, and never "deleted".
  for (const rel of Object.keys(remote)) if (!track.inScope(rel)) delete remote[rel];
  let left = false;
  for (const rel of Object.keys(st.ledger || {})) if (!track.inScope(rel)) { left = true; delete st.ledger[rel]; delete st.mine[rel]; delete st.seen[rel]; }

  // 2. what is here (hash only files that changed since last time)
  const found = track.scan(root);
  const local = {};
  for (const [rel, f] of Object.entries(found)) {
    const c = st.shaCache[rel];
    const sha = c && c.mtime === f.mtime && c.size === f.size ? c.sha : sha256(fs.readFileSync(f.abs));
    st.shaCache[rel] = { sha, mtime: f.mtime, size: f.size };
    local[rel] = { sha, mtime: f.mtime, size: f.size, abs: f.abs };
  }
  // Most cards gone at once usually means the folder is gone, not that someone deleted everything. An empty folder is
  // never believed; a half-empty one is believed only if it still looks that way ten minutes later.
  const had = Object.values(st.ledger || {}).filter((e) => !e.gone).length, have = Object.keys(found).length;
  if (had >= 10 && have < had * 0.5) {
    st.thinSince ||= now;
    if (!have || now - st.thinSince < THIN_MS) throw new Error(`Stopping: ${had - have} of ${had} cards are missing from this device. Check that the vault folder is still there.`);
  } else if (track.name === "notes" && thinFolder(st.ledger, found)) {
    // One whole folder gone (moved away, drive unplugged) gets the same ten minutes before the others are told.
    st.thinSince ||= now;
    if (now - st.thinSince < THIN_MS) throw new Error(`Waiting: most notes in "${thinFolder(st.ledger, found)}" are missing from this device. If you moved or deleted them, this carries on by itself in ten minutes.`);
  } else st.thinSince = 0;
  for (const rel of Object.keys(st.shaCache)) if (!found[rel]) delete st.shaCache[rel];

  // 3. decide, then act
  // They hold exactly what we published and we have since deleted it: nothing new from them, so our delete stands.
  for (const [rel, R] of Object.entries(remote)) if (!local[rel] && !R.gone && R.sha === st.mine[rel]) st.seen[rel] = R.sha;
  const p = plan({ local, mine: st.mine, seen: st.seen, remote });
  const fetchSha = async (sha) => {
    const id = fileId(keys, sha);
    const sealed = await client.getBlobOrNull(id);
    if (!sealed) return null; // the other device hasn't finished uploading it yet: next round
    const buf = open(fileKey(keys, id), sealed, id);
    return sha256(buf) === sha ? buf : null;
  };
  const fetchFile = (rel) => fetchSha(remote[rel].sha);
  const history = {}; // rel -> versions the file now on disk replaces
  const stampOf = {}; // rel -> the time to publish for a file that came from the others
  /** Changed since we hashed it (someone is typing)? Then leave it for the next round. */
  const untouched = (rel) => {
    const L = local[rel];
    try { return L ? sha256(fs.readFileSync(L.abs)) === L.sha : !fs.existsSync(path.join(root, rel)); } catch { return false; }
  };
  /** Our edit and theirs combined, or null if they touched the same lines. Both devices would work out the same text. */
  const combine = async (rel, theirs) => {
    if (!isText(rel)) return null;
    const L = local[rel], R = remote[rel], prev = st.ledger[rel];
    const ours = joinHist(L.sha, L.sha === st.mine[rel] ? [] : [st.mine[rel]], prev?.hist || []);
    const baseSha = ours.find((x) => x === R.sha || (R.hist || []).includes(x));
    const base = baseSha ? await fetchSha(baseSha) : null; // a dropped connection ends the round: without the base, one of the two edits would be set aside
    if (!base) return null;
    const mineText = fs.readFileSync(L.abs, "utf8"), theirText = theirs.toString("utf8");
    return L.sha < R.sha ? merge3(base.toString("utf8"), mineText, theirText) : merge3(base.toString("utf8"), theirText, mineText);
  };
  const put = (rel, buf, mtime) => {
    const abs = path.join(root, rel);
    writeAtomic(abs, buf, mtime);
    const stt = fs.statSync(abs);
    local[rel] = { sha: sha256(buf), mtime: Math.round(stt.mtimeMs), size: buf.length, abs };
    st.shaCache[rel] = { sha: local[rel].sha, mtime: local[rel].mtime, size: buf.length };
    st.mine[rel] = local[rel].sha;
    st.seen[rel] = remote[rel].sha;
  };
  for (const rel of p.download) {
    const buf = await fetchFile(rel);
    if (!buf || !untouched(rel)) continue;
    put(rel, buf, remote[rel].mtime); res.downloaded++; res.changed.push(rel);
    history[rel] = joinHist(remote[rel].sha, remote[rel].hist || [], st.ledger[rel]?.hist || []);
    stampOf[rel] = remote[rel].mtime;
  }
  for (const c of p.conflict) {
    const buf = await fetchFile(c.rel);
    if (!buf || !untouched(c.rel)) continue;
    const L = local[c.rel], R = remote[c.rel];
    const both = joinHist("", [R.sha, L.sha], [st.mine[c.rel]], R.hist || [], st.ledger[c.rel]?.hist || []);
    const merged = await combine(c.rel, buf);
    if (merged !== null) {
      const out = Buffer.from(merged, "utf8");
      const at = Math.max(L.mtime, R.mtime) + 1;
      put(c.rel, out, at); res.merged++;
      const was = st.ledger[c.rel]; // kept even if this round breaks off, so the others learn that this text already holds theirs
      if (was) st.ledger[c.rel] = { ...was, hist: joinHist(was.sha, [R.sha], was.hist || []) };
      res.changed.push(c.rel);
      history[c.rel] = joinHist(local[c.rel].sha, both); stampOf[c.rel] = at;
      continue;
    }
    res.conflicts++;
    history[c.rel] = joinHist(c.remoteWins ? R.sha : L.sha, both);
    if (c.remoteWins) {
      stash(root, "sync-conflicts", c.rel, fs.readFileSync(L.abs), now);
      put(c.rel, buf, R.mtime); res.changed.push(c.rel);
      stampOf[c.rel] = R.mtime;
    } else {
      stash(root, "sync-conflicts", c.rel, buf, now);
      st.seen[c.rel] = remote[c.rel].sha; // our edit stays and goes out as the newer one
    }
  }
  for (const rel of p.dropLocal) {
    if (!untouched(rel)) continue;
    stash(root, "sync-deleted", rel, fs.readFileSync(local[rel].abs), now);
    fs.unlinkSync(local[rel].abs);
    delete local[rel]; delete st.mine[rel]; delete st.shaCache[rel]; st.seen[rel] = remote[rel].sha; res.removed++; res.gone.push(rel);
  }
  for (const [rel, sha] of Object.entries(p.settle)) { st.mine[rel] = sha; st.seen[rel] = sha; history[rel] = joinHist(sha, st.ledger[rel]?.sha === sha ? st.ledger[rel].hist || [] : [st.ledger[rel]?.sha], remote[rel].hist || []); }

  // 4. our own ledger: every file we hold, plus a delete note for a file we had published and no longer have
  const prevFiles = st.ledger || {};
  const files = {};
  for (const [rel, f] of Object.entries(local)) {
    const prev = prevFiles[rel];
    const revived = remote[rel]?.gone && f.sha !== st.mine[rel]; // we kept a file they deleted: ours is the newer decision
    const kept = prev && !prev.gone && prev.sha === f.sha;
    let mtime = revived ? Math.max(f.mtime, now) : stampOf[rel] ?? f.mtime;
    if (kept && !revived) mtime = prev.mtime;
    // A new version must read as newer than the one it replaces, even if the file kept an old date.
    else if (prev && stampOf[rel] === undefined && mtime <= prev.mtime) mtime = Math.max(now, prev.mtime + 1);
    const hist = history[rel] || (kept ? prev.hist || [] : joinHist(f.sha, [prev?.sha], prev?.hist || []));
    files[rel] = { sha: f.sha, mtime, size: f.size, hist };
    if (!kept && !res.changed.includes(rel)) res.changed.push(rel);
  }
  for (const [rel, e] of Object.entries(prevFiles)) {
    if (files[rel]) continue;
    if (e.gone) { if (now - e.mtime < TOMBSTONE_MS) files[rel] = e; }
    else if (fs.existsSync(path.join(root, rel))) { delete st.mine[rel]; delete st.seen[rel]; } // still here, only no longer shared (made private, or too big): say nothing
    else { files[rel] = { sha: e.sha, mtime: now, gone: true, hist: joinHist("", [e.sha], e.hist || []) }; if (!res.gone.includes(rel)) res.gone.push(rel); } // it was ours and is gone now (the other side's delete already went to sync-deleted)
  }

  // 5. upload what is new, then publish the ledger (files first, so nobody reads a ledger that points at nothing)
  for (const [rel, e] of Object.entries(files)) {
    if (e.gone || st.uploaded[e.sha]) continue;
    const id = fileId(keys, e.sha);
    const buf = fs.readFileSync(local[rel].abs);
    if (sha256(buf) !== e.sha) { delete files[rel]; continue; } // changed while we looked: next round
    await client.putBlob(id, seal(fileKey(keys, id), buf, id));
    st.uploaded[e.sha] = 1; res.uploaded++;
  }
  const open4 = [...readable].sort().join(",");
  const folders4 = chosen ? [...chosen].sort().join("/") : "";
  if (JSON.stringify(files) !== JSON.stringify(prevFiles) || open4 !== (st.readable || "") || folders4 !== (st.folders || "") || left) {
    const body = JSON.stringify({ uuid: st.uuid, updated: now, files, readable: [...readable].sort(), ...(chosen ? { folders: [...chosen].sort() } : {}) });
    await client.putBlob(ledgerId(keys, slot, track.prefix), seal(keys.files, Buffer.from(body), `${track.prefix}:${slot}`));
    res.published = true; st.readable = open4; st.folders = folders4;
  }
  // Only now: a round that broke off before this must not make an offline edit look sent.
  for (const rel of Object.keys(files)) {
    if (files[rel].gone) delete st.mine[rel];
    else st.mine[rel] = files[rel].sha;
  }
  st.ledger = files;
  return res;
}

function loadState(file) { try { return { ...empty(), ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { return empty(); } }
function saveState(file, st) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + ".tmp", JSON.stringify(st)); fs.renameSync(file + ".tmp", file); }

module.exports = { plan, mergeRemote, inScope, scanLocal, runCardSync, loadState, saveState, ledgerId, fileId, fileKey, SLOTS, ROOTS, MAX_BYTES, CARDS, notesTrack, noteInScope };
