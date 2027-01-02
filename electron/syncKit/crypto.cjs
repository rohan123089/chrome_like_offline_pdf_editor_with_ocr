/**
 * Sync Kit crypto (W2): workspace AES-256-GCM + invite-safe key encoding.
 * Device Ed25519 identity is reserved for W3 signed updates; W2 uses the workspace key only.
 */

const crypto = require("node:crypto");

const PROTOCOL = 1;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;

function randomKey() {
  return crypto.randomBytes(KEY_BYTES);
}

function keyToB64url(key) {
  return Buffer.from(key).toString("base64url");
}

function keyFromB64url(s) {
  const buf = Buffer.from(String(s || ""), "base64url");
  if (buf.length !== KEY_BYTES) throw new Error("Invalid workspace key.");
  return buf;
}

/** Encrypt plaintext → { nonceB64, cipherB64 } (AES-256-GCM). */
function encrypt(key, plaintext) {
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    nonceB64: nonce.toString("base64url"),
    cipherB64: Buffer.concat([body, tag]).toString("base64url"),
  };
}

/** Decrypt { nonceB64, cipherB64 } → Buffer. */
function decrypt(key, { nonceB64, cipherB64 }) {
  const nonce = Buffer.from(String(nonceB64 || ""), "base64url");
  const packed = Buffer.from(String(cipherB64 || ""), "base64url");
  if (nonce.length !== NONCE_BYTES) throw new Error("Bad nonce.");
  if (packed.length < 16) throw new Error("Bad ciphertext.");
  const data = packed.subarray(0, packed.length - 16);
  const tag = packed.subarray(packed.length - 16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

function encryptJson(key, obj) {
  return encrypt(key, Buffer.from(JSON.stringify(obj), "utf8"));
}

function decryptJson(key, box) {
  return JSON.parse(decrypt(key, box).toString("utf8"));
}

/** Short code both people can compare (first 8 hex of SHA-256 of key). */
function verificationCode(key) {
  return crypto.createHash("sha256").update(key).digest("hex").slice(0, 8).toUpperCase();
}

/**
 * Token a guest gets in an invite instead of the relay password (see relay/cloudflare/src/index.js).
 * The relay accepts it for this workspace id only.
 */
function deriveWorkspaceToken(relayPassword, workspaceId) {
  return crypto.createHmac("sha256", String(relayPassword)).update(`kula-ws:${workspaceId}`).digest("hex");
}

module.exports = {
  deriveWorkspaceToken,
  PROTOCOL,
  KEY_BYTES,
  randomKey,
  keyToB64url,
  keyFromB64url,
  encrypt,
  decrypt,
  encryptJson,
  decryptJson,
  verificationCode,
};
