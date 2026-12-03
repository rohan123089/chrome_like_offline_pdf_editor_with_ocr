/**
 * One 32-byte master key per person, made on their device. Three keys are derived from it:
 *   content  - lets the Worker open notes/PDF text when Claude asks (given to the Worker)
 *   search   - makes the keyed word hashes (given to the Worker)
 *   files    - encrypts file chunks and the file list (NEVER given to the Worker)
 * The master key is shown once as a recovery key. Lose every device and the recovery key, lose the files.
 */
const crypto = require("node:crypto");
const SALT = Buffer.from("kula-cloud-vault/v1");
const A32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const newMaster = () => crypto.randomBytes(32);
const subkey = (master, label) => Buffer.from(crypto.hkdfSync("sha256", master, SALT, label, 32));
function deriveAll(master) {
  return { content: subkey(master, "readable/content/v1"), search: subkey(master, "readable/search/v1"), files: subkey(master, "files/v1") };
}
/** The two secrets the user's Worker needs. */
const workerSecrets = (keys) => ({ CONTENT_KEY: keys.content.toString("base64"), SEARCH_KEY: keys.search.toString("base64") });

function b32(buf) {
  let bits = 0, val = 0, out = "";
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += A32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += A32[(val << (5 - bits)) & 31];
  return out;
}
function unb32(s) {
  let bits = 0, val = 0; const out = [];
  for (const ch of s) { const i = A32.indexOf(ch); if (i < 0) throw new Error("Not a valid recovery key."); val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
/** "KULA-XXXX-XXXX-..." : 32 key bytes + 2 check bytes, so a typo is caught instead of making a wrong key. */
function toRecovery(master) {
  const check = crypto.createHash("sha256").update(master).digest().subarray(0, 2);
  return "KULA-" + b32(Buffer.concat([master, check])).match(/.{1,4}/g).join("-");
}
function fromRecovery(text) {
  const raw = unb32(String(text).toUpperCase().replace(/^KULA-/, "").replace(/[^A-Z2-7]/g, ""));
  const master = raw.subarray(0, 32), check = raw.subarray(32, 34);
  const want = crypto.createHash("sha256").update(master).digest().subarray(0, 2);
  if (master.length !== 32 || !check.equals(want)) throw new Error("That recovery key doesn't check out. Look for a typo.");
  return master;
}

module.exports = { newMaster, deriveAll, workerSecrets, toRecovery, fromRecovery };
