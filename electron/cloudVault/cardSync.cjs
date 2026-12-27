/**
 * Card sync over the online copy: keeps Keep/, Inbox/ and Todo/ the same on every paired device, whether or not
 * Syncthing is up. It runs next to Syncthing, never instead of it: both end at the same file contents, so
 * whichever channel delivers first wins and the other finds nothing left to do.
 *
 * How (the phone app, satchel/format .../cloud/CardSync.kt, does exactly the same):
 *  - Each device owns one sealed "ledger" blob (slot 0..7) listing its files: path -> { sha, mtime, size } or { gone }.
 *    Only its owner ever writes it, so two devices can never overwrite each other.
 *  - A file's bytes are one sealed blob named from the file's sha, so identical content is stored once.
 *  - A round reads the other ledgers, decides per file with plan(), downloads what is newer, then writes its own ledger.
 *  - `base` remembers the content both sides last agreed on. That tells "I changed it" from "they changed it".
 *  - Both changed it: the newer edit wins and the other copy is kept in _Quarantine/sync-conflicts/.
 *  - Deleted on one side and unchanged on the other: the file moves to _Quarantine/sync-deleted/ (never erased).
 * Nothing here needs the Worker to change: ledgers and files are ordinary blobs with hex names.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { seal, open } = require("./seal.cjs");

const SLOTS = 8;
const ROOTS = ["Keep", "Inbox", "Todo"];
const MAX_BYTES = 3 * 1024 * 1024;
const EXT = /\.(md|png|jpe?g|webp|gif)$/i;
const TOMBSTONE_MS = 30 * 24 * 3600 * 1000;
const SALT = Buffer.from("kula-cardsync/v1");

const hex32 = (keys, label) => crypto.createHmac("sha256", keys.files).update(label).digest("hex").slice(0, 32);
const ledgerId = (keys, slot) => hex32(keys, "cardsync-ledger:" + slot);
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

/**
 * Pure decision for every path.
 *   local  rel -> { sha, mtime }       what is on this device now
 *   mine   rel -> sha                  the content this device last published or put in place (local is "unchanged" while equal)
 *   seen   rel -> sha                  the remote content this device last dealt with (remote is "unchanged" while equal)
 *   remote rel -> { sha, mtime, gone } freshest entry from the other devices
 * Returns { download, conflict: [{ rel, remoteWins }], dropLocal, settle: { rel: sha } }.
 */
function plan({ local, mine, seen, remote }) {
  const out = { download: [], conflict: [], dropLocal: [], settle: {} };
  for (const rel of Object.keys(remote).sort()) {
    const L = local[rel], R = remote[rel];
    if (R.gone) {
      if (L && L.sha === mine[rel]) out.dropLocal.push(rel);
      continue;
    }
    if (L && L.sha === R.sha) { out.settle[rel] = R.sha; continue; }
    if (seen[rel] === R.sha) continue; // nothing new from them: if we changed or deleted it, our ledger says so
    if (!L || L.sha === mine[rel]) { out.download.push(rel); continue; } // new there, or only they changed it (an edit beats our delete)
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

const empty = () => ({ v: 2, uuid: crypto.randomUUID(), slot: -1, mine: {}, seen: {}, ledger: {}, uploaded: {}, shaCache: {} });

function readLedger(keys, slot, buf) {
  const j = JSON.parse(open(keys.files, buf, "cardsync-ledger:" + slot).toString("utf8"));
  return { uuid: j.uuid, updated: j.updated || 0, files: j.files || {} };
}
async function fetchLedger(client, keys, slot) {
  const buf = await client.getBlobOrNull(ledgerId(keys, slot));
  return buf ? readLedger(keys, slot, buf) : null;
}

/** Finds this device's slot: its own ledger if it has one, else the first free one (starting from a spot made from its id). */
async function claimSlot(client, keys, st) {
  if (st.slot >= 0) {
    const mine = await fetchLedger(client, keys, st.slot).catch(() => null);
    if (!mine || mine.uuid === st.uuid) return st.slot;
    st.slot = -1; // somebody else holds it (the online copy was reset): find another
  }
  const start = parseInt(sha256(Buffer.from(st.uuid)).slice(0, 8), 16) % SLOTS;
  for (let i = 0; i < SLOTS; i++) {
    const slot = (start + i) % SLOTS;
    const led = await fetchLedger(client, keys, slot);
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
 * Returns { uploaded, downloaded, conflicts, removed } for the Settings page.
 */
async function runCardSync({ root, client, keys, state, now = Date.now() }) {
  const st = state;
  const res = { uploaded: 0, downloaded: 0, conflicts: 0, removed: 0 };
  const slot = await claimSlot(client, keys, st);

  // 1. what the other devices say
  const ledgers = [];
  for (let s = 0; s < SLOTS; s++) {
    if (s === slot) continue;
    const led = await fetchLedger(client, keys, s).catch(() => null);
    if (led) ledgers.push(led);
  }
  const remote = mergeRemote(ledgers);

  // 2. what is here (hash only files that changed since last time)
  const found = scanLocal(root);
  const local = {};
  for (const [rel, f] of Object.entries(found)) {
    const c = st.shaCache[rel];
    const sha = c && c.mtime === f.mtime && c.size === f.size ? c.sha : sha256(fs.readFileSync(f.abs));
    st.shaCache[rel] = { sha, mtime: f.mtime, size: f.size };
    local[rel] = { sha, mtime: f.mtime, size: f.size, abs: f.abs };
  }
  for (const rel of Object.keys(st.shaCache)) if (!found[rel]) delete st.shaCache[rel];

  // 3. decide, then act
  const p = plan({ local, mine: st.mine, seen: st.seen, remote });
  const fetchFile = async (rel) => {
    const R = remote[rel];
    const id = fileId(keys, R.sha);
    const sealed = await client.getBlobOrNull(id);
    if (!sealed) return null; // the other device hasn't finished uploading it yet: next round
    const buf = open(fileKey(keys, id), sealed, id);
    return sha256(buf) === R.sha ? buf : null;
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
    if (!buf) continue;
    put(rel, buf, remote[rel].mtime); res.downloaded++;
  }
  for (const c of p.conflict) {
    const buf = await fetchFile(c.rel);
    if (!buf) continue;
    res.conflicts++;
    if (c.remoteWins) {
      stash(root, "sync-conflicts", c.rel, fs.readFileSync(local[c.rel].abs), now);
      put(c.rel, buf, remote[c.rel].mtime);
    } else {
      stash(root, "sync-conflicts", c.rel, buf, now);
      st.seen[c.rel] = remote[c.rel].sha; // our edit stays and goes out as the newer one
    }
  }
  for (const rel of p.dropLocal) {
    stash(root, "sync-deleted", rel, fs.readFileSync(local[rel].abs), now);
    fs.unlinkSync(local[rel].abs);
    delete local[rel]; delete st.mine[rel]; delete st.shaCache[rel]; st.seen[rel] = remote[rel].sha; res.removed++;
  }
  for (const [rel, sha] of Object.entries(p.settle)) { st.mine[rel] = sha; st.seen[rel] = sha; }

  // 4. our own ledger: every file we hold, plus a delete note for a file we had published and no longer have
  const prevFiles = st.ledger || {};
  const files = {};
  for (const [rel, f] of Object.entries(local)) {
    const prev = prevFiles[rel];
    const revived = remote[rel]?.gone && f.sha !== st.mine[rel]; // we kept a file they deleted: ours is the newer decision
    files[rel] = { sha: f.sha, mtime: revived ? Math.max(f.mtime, now) : f.mtime, size: f.size };
    if (prev && !prev.gone && prev.sha === f.sha && !revived) files[rel].mtime = prev.mtime;
  }
  for (const [rel, e] of Object.entries(prevFiles)) {
    if (files[rel]) continue;
    if (e.gone) { if (now - e.mtime < TOMBSTONE_MS) files[rel] = e; }
    else files[rel] = { sha: e.sha, mtime: now, gone: true }; // it was ours and is gone now (the other side's delete already went to sync-deleted)
  }
  for (const rel of Object.keys(files)) {
    if (files[rel].gone) { delete st.mine[rel]; }
    else st.mine[rel] = files[rel].sha;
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
  if (JSON.stringify(files) !== JSON.stringify(prevFiles)) {
    const body = JSON.stringify({ uuid: st.uuid, updated: now, files });
    await client.putBlob(ledgerId(keys, slot), seal(keys.files, Buffer.from(body), "cardsync-ledger:" + slot));
  }
  st.ledger = files;
  return res;
}

function loadState(file) { try { return { ...empty(), ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { return empty(); } }
function saveState(file, st) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + ".tmp", JSON.stringify(st)); fs.renameSync(file + ".tmp", file); }

module.exports = { plan, mergeRemote, inScope, scanLocal, runCardSync, loadState, saveState, ledgerId, fileId, fileKey, SLOTS, ROOTS, MAX_BYTES };
