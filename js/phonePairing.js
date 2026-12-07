/**
 * One QR for the phone: online-copy pairing (`kula-cloud-v1`), Live pairing (`kula-live-v1`) and the
 * Syncthing hint (`kula-sync-v1`) joined into a single text, so Satchel sets up everything with one scan.
 *
 * Format (plain lines, same as the single codes):
 *   kula-phone-v1            (kula-phone-v2 when a kula-sync-v1 block is included)
 *   kula-cloud-v1 ...lines...
 *   ~~~
 *   kula-live-v1 ...lines...
 *   ~~~
 *   kula-sync-v1             Syncthing: laptop device id, folder id, laptop name
 *
 * Satchel's parser (`PairingScan.kt`) accepts this and each single code on its own.
 * Keep both in step; tests/phone-pairing-tests.mjs and PairingScanTest.kt use the same sample.
 */

export const PHONE_PAIR_VERSION = "kula-phone-v1";
/** Header used only when the code also carries the Syncthing block (an older Satchel refuses it with "update"). */
export const PHONE_PAIR_VERSION_SYNC = "kula-phone-v2";
export const PHONE_PAIR_SEPARATOR = "~~~";

function cleanLines(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Syncthing block text from a laptop device id (the folder id is the vault's "organized"). */
export function syncPairingText({ deviceId, folderId = "organized", name = "Laptop" } = {}) {
  const id = String(deviceId || "").trim().toUpperCase();
  if (!/^([A-Z2-7]{7}-){7}[A-Z2-7]{7}$/.test(id)) throw new Error("Turn file sync on first, so this PC has a Syncthing ID.");
  const label = String(name || "Laptop").replace(/[\r\n]+/g, " ").trim() || "Laptop";
  return ["kula-sync-v1", id, String(folderId || "organized").trim(), label].join("\n");
}

/** @param {{cloud?: string|null, live?: string|null, sync?: string|null}} parts @returns {string} */
export function combinePhonePairing({ cloud, live, sync } = {}) {
  const chunks = [];
  const c = cleanLines(cloud);
  const l = cleanLines(live);
  const sy = cleanLines(sync);
  if (c.length) {
    if (!/^kula-cloud-v1$/i.test(c[0])) throw new Error("Online-copy pairing text is not kula-cloud-v1.");
    chunks.push(c.join("\n"));
  }
  if (l.length) {
    if (!/^kula-live-v1$/i.test(l[0])) throw new Error("Live pairing text is not kula-live-v1.");
    chunks.push(l.join("\n"));
  }
  if (sy.length) {
    if (!/^kula-sync-v1$/i.test(sy[0])) throw new Error("File sync pairing text is not kula-sync-v1.");
    chunks.push(sy.join("\n"));
  }
  if (!chunks.length) throw new Error("Nothing to pair yet. Turn on file sync, the online copy or live editing first.");
  return [sy.length ? PHONE_PAIR_VERSION_SYNC : PHONE_PAIR_VERSION, chunks.join(`\n${PHONE_PAIR_SEPARATOR}\n`)].join("\n");
}

/** @returns {{cloud: string|null, live: string|null, sync: string|null}} */
export function splitPhonePairing(payload) {
  const lines = cleanLines(payload);
  if (lines.length && /^kula-phone-v[12]$/i.test(lines[0])) lines.shift();
  const out = { cloud: null, live: null, sync: null };
  let chunk = [];
  const flush = () => {
    if (!chunk.length) return;
    const head = chunk[0].toLowerCase();
    if (head === "kula-cloud-v1") out.cloud = chunk.join("\n");
    else if (head === "kula-live-v1") out.live = chunk.join("\n");
    else if (head === "kula-sync-v1") out.sync = chunk.join("\n");
    chunk = [];
  };
  for (const line of lines) {
    if (line === PHONE_PAIR_SEPARATOR) flush();
    else chunk.push(line);
  }
  flush();
  return out;
}

export function isPhonePairing(payload) {
  return /^kula-phone-v[12]$/i.test(cleanLines(payload)[0] || "");
}
