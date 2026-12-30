/**
 * The person's account is their own Cloudflare account. One small locked note in it tells a new device where the online
 * copy is and gives it the keys. The note is locked with the Kula password, so Cloudflare (or anyone who gets into the
 * Cloudflare account) can't open the files with it. CloudflareSignIn.kt on the phone reads the same note.
 *
 *   store  a key-value store called KULA_ACCOUNT
 *   key    "account"
 *   value  { v:1, url, kdf:"pbkdf2-sha256", iter, salt, box }   box = pairing text (js/phonePairing.js), AES-GCM
 */
const crypto = require("node:crypto");
const { seal, open } = require("./seal.cjs");

const STORE = "KULA_ACCOUNT", KEY = "account", AAD = "kula-account/v1", ITER = 600_000, MIN_PASSWORD = 10;
const API = "https://api.cloudflare.com/client/v4";

const kek = (password, salt, iter) => new Promise((ok, no) => crypto.pbkdf2(String(password).normalize("NFC"), salt, iter, 32, "sha256", (e, k) => (e ? no(e) : ok(k))));

async function lock({ pairing, url, password, iter = ITER }) {
  if (String(password || "").length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters for your Kula password.`);
  const salt = crypto.randomBytes(16);
  const box = seal(await kek(password, salt, iter), Buffer.from(pairing, "utf8"), AAD);
  return { v: 1, url, kdf: "pbkdf2-sha256", iter, salt: salt.toString("base64"), box: box.toString("base64") };
}

async function unlock(note, password) {
  if (note?.v !== 1 || note.kdf !== "pbkdf2-sha256") throw new Error("Your account was set up by a newer Kula. Update Kula on this device first.");
  // The note comes from outside: a silly number here must not hang the app or weaken the lock.
  if (!(note.iter >= 100_000 && note.iter <= 5_000_000)) throw new Error("Your account's saved details look damaged.");
  let text;
  try { text = open(await kek(password, Buffer.from(note.salt, "base64"), note.iter), Buffer.from(note.box, "base64"), AAD).toString("utf8"); }
  catch { throw new Error("That isn't your Kula password. Try again."); }
  return text;
}

/** Cloudflare's own API with a signed-in pass (or a pasted token). */
function cloudflare({ token, fetchImpl = globalThis.fetch }) {
  async function raw(method, p, { body, headers } = {}) {
    let res;
    try { res = await fetchImpl(API + p, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body, signal: AbortSignal.timeout(90_000) }); }
    catch { throw new Error("Couldn't reach Cloudflare. Check your internet and try again."); }
    return res;
  }
  async function api(method, p, obj, extra) {
    const res = await raw(method, p, extra || (obj === undefined ? {} : { body: JSON.stringify(obj), headers: { "content-type": "application/json" } }));
    const j = await res.json().catch(() => ({}));
    if (res.ok && j.success !== false) return j.result;
    const codes = (j.errors || []).map((e) => e.code), why = (j.errors || []).map((e) => e.message).join("; ") || String(res.status);
    throw Object.assign(new Error(`Cloudflare said no (${why.slice(0, 200)}).`), { status: res.status, codes });
  }
  async function pages(p) {
    const out = [];
    for (let page = 1; page <= 20; page++) {
      const l = (await api("GET", `${p}${p.includes("?") ? "&" : "?"}per_page=50&page=${page}`)) || [];
      out.push(...l);
      if (l.length < 50) break;
    }
    return out;
  }
  const store = async (acct, title) => (await pages(`/accounts/${acct}/storage/kv/namespaces`)).find((n) => n.title === title)?.id || "";
  return {
    raw, api, store,
    accounts: async () => (await pages("/accounts")).map((a) => ({ id: a.id, name: a.name })),
    async readNote(acct) {
      const id = await store(acct, STORE); if (!id) return null;
      const res = await raw("GET", `/accounts/${acct}/storage/kv/namespaces/${id}/values/${KEY}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Couldn't read your account from Cloudflare (${res.status}). Try again.`);
      try { return JSON.parse(await res.text()); } catch { throw new Error("Your account's saved details look damaged."); }
    },
    async writeNote(acct, note) {
      const id = (await store(acct, STORE)) || (await api("POST", `/accounts/${acct}/storage/kv/namespaces`, { title: STORE })).id;
      await api("PUT", `/accounts/${acct}/storage/kv/namespaces/${id}/values/${KEY}`, undefined, { body: JSON.stringify(note), headers: { "content-type": "text/plain" } });
    },
    hasScript: async (acct, name) => Boolean(name) && ((await api("GET", `/accounts/${acct}/workers/scripts`)) || []).some((s) => s.id === name),
    /** An online copy made before accounts existed: its keys are only on the device that made it. */
    hasOlderCopy: async (acct) => ((await api("GET", `/accounts/${acct}/workers/scripts`)) || []).some((s) => /^kula-mcp(-[a-f0-9]{10})?$/.test(s.id)),
  };
}

module.exports = { STORE, KEY, MIN_PASSWORD, lock, unlock, cloudflare };
