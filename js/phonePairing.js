/**
 * One QR for the phone: online-copy pairing (`kula-cloud-v1`) and Live pairing (`kula-live-v1`)
 * joined into a single `kula-phone-v1` text, so Satchel sets up both with one scan.
 *
 * Format (plain lines, same as the two single codes):
 *   kula-phone-v1
 *   kula-cloud-v1 ...lines...
 *   ~~~
 *   kula-live-v1 ...lines...
 *
 * Satchel's parser (`PairingScan.kt`) accepts this and either single code on its own.
 * Keep both in step; tests/phone-pairing-tests.mjs and PairingScanTest.kt use the same sample.
 */

export const PHONE_PAIR_VERSION = "kula-phone-v1";
export const PHONE_PAIR_SEPARATOR = "~~~";

function cleanLines(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** @param {{cloud?: string|null, live?: string|null}} parts @returns {string} */
export function combinePhonePairing({ cloud, live } = {}) {
  const chunks = [];
  const c = cleanLines(cloud);
  const l = cleanLines(live);
  if (c.length) {
    if (!/^kula-cloud-v1$/i.test(c[0])) throw new Error("Online-copy pairing text is not kula-cloud-v1.");
    chunks.push(c.join("\n"));
  }
  if (l.length) {
    if (!/^kula-live-v1$/i.test(l[0])) throw new Error("Live pairing text is not kula-live-v1.");
    chunks.push(l.join("\n"));
  }
  if (!chunks.length) throw new Error("Nothing to pair yet. Set up the online copy first.");
  return [PHONE_PAIR_VERSION, chunks.join(`\n${PHONE_PAIR_SEPARATOR}\n`)].join("\n");
}

/** @returns {{cloud: string|null, live: string|null}} */
export function splitPhonePairing(payload) {
  const lines = cleanLines(payload);
  if (lines.length && /^kula-phone-v1$/i.test(lines[0])) lines.shift();
  const out = { cloud: null, live: null };
  let chunk = [];
  const flush = () => {
    if (!chunk.length) return;
    const head = chunk[0].toLowerCase();
    if (head === "kula-cloud-v1") out.cloud = chunk.join("\n");
    else if (head === "kula-live-v1") out.live = chunk.join("\n");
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
  return /^kula-phone-v1$/i.test(cleanLines(payload)[0] || "");
}
