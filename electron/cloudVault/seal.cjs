/** AES-256-GCM, layout iv(12) | ciphertext | tag(16). Same as relay/kula-mcp/src/crypto.js (WebCrypto reads ct||tag). */
const crypto = require("node:crypto");

function seal(key, data, aad = "") {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(String(aad)));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]);
}

function open(key, sealed, aad = "") {
  const d = crypto.createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
  d.setAAD(Buffer.from(String(aad)));
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  return Buffer.concat([d.update(sealed.subarray(12, sealed.length - 16)), d.final()]);
}

module.exports = { seal, open };
