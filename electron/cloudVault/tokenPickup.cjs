/**
 * One-click set-up without registering Kula at Cloudflare: open Cloudflare's "create token" page with the permissions
 * already filled in, and notice when the person presses Copy there.
 *
 * The clipboard is looked at only while that page is being waited for. Whatever was on it before is ignored, and so is
 * anything that isn't shaped like a Cloudflare token or looks like another service's key: those are never sent anywhere.
 */
const PERMISSIONS = [["workers_scripts", "edit"], ["workers_kv_storage", "edit"], ["workers_r2", "edit"], ["account_settings", "read"]];

function tokenPageUrl() {
  const u = new URL("https://dash.cloudflare.com/profile/api-tokens");
  u.searchParams.set("permissionGroupKeys", JSON.stringify(PERMISSIONS.map(([key, type]) => ({ key, type }))));
  u.searchParams.set("accountId", "*"); u.searchParams.set("zoneId", "all"); u.searchParams.set("name", "Kula set-up");
  return u.toString();
}

const OTHERS = /^(gh[a-z]_|github_|glpat-|sk-|pk_|rk_|sk_|xox|AKIA|ASIA|AIza|ya29|npm_|pypi-|hf_|eyJ|KULA-)/i;
/** A Cloudflare token: 40 letters, digits, - and _ (older), or the same with a short "cf…_" start (newer). */
function looksLikeToken(text) {
  const t = String(text || "").trim();
  if (OTHERS.test(t) || /^[a-f0-9]+$/i.test(t)) return false; // hex: a checksum or commit, not a token
  if (/^cf[a-z]{1,4}_[A-Za-z0-9_-]{30,90}$/.test(t)) return true;
  return /^[A-Za-z0-9_-]{40}$/.test(t) && /[a-z]/.test(t) && /[A-Z]/.test(t) && /\d/.test(t);
}

// Things Kula's clipboard history must not keep or send to other devices. In memory only.
const secrets = new Set(); let waiting = null;
const keepOffHistory = (text) => { if (text) secrets.add(String(text).trim()); };
const isSecret = (text) => { const t = String(text || "").trim(); return secrets.has(t) || (waiting !== null && t !== waiting && looksLikeToken(t)); };

/** Resolves with the token once it is copied, and takes it off the clipboard again. */
function waitForToken({ clipboard, open, signal, timeoutMs = 15 * 60_000, everyMs = 600 }) {
  return new Promise((resolve, reject) => {
    if (!clipboard) return reject(new Error("Paste a Cloudflare token to continue."));
    const read = () => { try { return clipboard.readText().trim(); } catch { return ""; } };
    const before = read(), started = Date.now(); waiting = before;
    const stop = (fn, v) => { clearInterval(timer); waiting = null; fn(v); };
    const timer = setInterval(() => {
      const t = read();
      if (t !== before && looksLikeToken(t)) { keepOffHistory(t); try { clipboard.clear(); } catch {} return stop(resolve, t); }
      if (Date.now() - started > timeoutMs) stop(reject, new Error("Nothing was copied from Cloudflare, so Kula stopped waiting. Press Try again."));
    }, everyMs);
    signal?.addEventListener("abort", () => stop(reject, new Error("Set-up cancelled.")), { once: true });
    Promise.resolve().then(open).catch(() => stop(reject, new Error("Couldn't open your browser.")));
  });
}
module.exports = { PERMISSIONS, tokenPageUrl, looksLikeToken, waitForToken, keepOffHistory, isSecret };
