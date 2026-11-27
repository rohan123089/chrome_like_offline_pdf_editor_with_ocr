/**
 * Browser AES-256-GCM matching electron/syncKit/crypto.cjs box format.
 */

function b64urlToBytes(s) {
  const pad = "=".repeat((4 - (String(s).length % 4)) % 4);
  const b64 = String(s).replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes) {
  let bin = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function keyFromB64url(s) {
  const buf = b64urlToBytes(s);
  if (buf.length !== 32) throw new Error("Invalid workspace key.");
  return buf;
}

async function importKey(keyBytes, usages) {
  return crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, usages);
}

/** Encrypt → { nonceB64, cipherB64 } (tag appended inside cipherB64, same as Node). */
export async function encrypt(keyBytes, plaintext) {
  const key = await importKey(keyBytes, ["encrypt"]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const data = plaintext instanceof Uint8Array ? plaintext : new TextEncoder().encode(String(plaintext));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, data));
  return { nonceB64: bytesToB64url(nonce), cipherB64: bytesToB64url(cipher) };
}

export async function decrypt(keyBytes, { nonceB64, cipherB64 }) {
  const key = await importKey(keyBytes, ["decrypt"]);
  const nonce = b64urlToBytes(nonceB64);
  const packed = b64urlToBytes(cipherB64);
  if (nonce.length !== 12) throw new Error("Bad nonce.");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, packed);
  return new Uint8Array(plain);
}

export { bytesToB64url, b64urlToBytes };
