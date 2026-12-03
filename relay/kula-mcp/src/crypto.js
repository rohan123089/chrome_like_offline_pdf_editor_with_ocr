/**
 * Worker-side crypto. The Worker is given two derived keys as secrets (CONTENT_KEY, SEARCH_KEY).
 * It never receives the file key, so encrypted file storage stays unreadable to it.
 * Sealed layout (must match electron/cloudVault/seal.cjs): iv(12) | AES-256-GCM ciphertext | tag(16).
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64 = {
  toBytes(s) { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; },
  fromBytes(u) { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); },
};

const keyCache = new Map();
async function aesKey(b64key) {
  if (!b64key) throw new Error("This Worker has no CONTENT_KEY yet. Finish setup in Kula (Settings > Reach from anywhere).");
  let k = keyCache.get("a" + b64key);
  if (!k) { k = await crypto.subtle.importKey("raw", b64.toBytes(b64key), "AES-GCM", false, ["decrypt"]); keyCache.set("a" + b64key, k); }
  return k;
}
async function hmacKey(b64key) {
  if (!b64key) throw new Error("This Worker has no SEARCH_KEY yet. Finish setup in Kula (Settings > Reach from anywhere).");
  let k = keyCache.get("h" + b64key);
  if (!k) { k = await crypto.subtle.importKey("raw", b64.toBytes(b64key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); keyCache.set("h" + b64key, k); }
  return k;
}

export async function open(contentKey, sealed, aad) {
  const u = sealed instanceof Uint8Array ? sealed : new Uint8Array(sealed);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.subarray(0, 12), additionalData: enc.encode(aad) }, await aesKey(contentKey), u.subarray(12));
  return dec.decode(pt);
}

/** Same as Node's createHmac("sha256", key).update(msg) -> first `bytes` bytes as hex. */
export async function hmacHex(searchKey, msg, bytes = 8) {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(searchKey), enc.encode(msg)));
  return [...sig.subarray(0, bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
