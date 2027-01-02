/**
 * "Sign in with Cloudflare": opens Cloudflare's own page in the person's browser and gets a short-lived pass back
 * (OAuth 2, authorization code with PKCE; a desktop app has no secret to keep). Kula never sees the password.
 * The pass is held in memory while things are connected, then handed back with revoke(). It is never saved.
 * Settings are in signin.json; the phone app has the same ones (CloudflareSignIn.kt, checked by tests/cloud-account-tests.cjs).
 */
const crypto = require("node:crypto");
const http = require("node:http");
const CONFIG = require("./signin.json");

const available = (cfg = CONFIG) => Boolean(cfg.clientId);
const redirectUri = (cfg = CONFIG) => `http://127.0.0.1:${cfg.redirectPort}${cfg.redirectPath}`;
const challenge = (verifier) => crypto.createHash("sha256").update(verifier).digest("base64url");

function authorizeUrl({ cfg = CONFIG, state, verifier }) {
  const u = new URL(cfg.authorizeUrl);
  for (const [k, v] of Object.entries({
    response_type: "code", client_id: cfg.clientId, redirect_uri: redirectUri(cfg), scope: cfg.scopes.join(" "),
    state, code_challenge: challenge(verifier), code_challenge_method: "S256",
  })) u.searchParams.set(k, v);
  return u.toString();
}

const page = (title, text) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Kula</title>
<style>body{font:17px/1.5 Georgia,serif;background:#faf7f0;color:#26231e;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:22rem;padding:2rem}h1{font-size:1.5rem;margin:0 0 .4rem}p{margin:0}</style><main><h1>${title}</h1><p>${text}</p></main>`;

/** Waits on this computer only for Cloudflare to send the browser back. */
function waitForCode({ cfg = CONFIG, state, timeoutMs, onReady, signal }) {
  return new Promise((resolve, reject) => {
    let timer;
    const stop = (fn, v) => { clearTimeout(timer); server.close(); server.closeAllConnections?.(); fn(v); };
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, redirectUri(cfg));
      const say = (code, t, x) => { res.writeHead(code, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", connection: "close" }); res.end(page(t, x)); };
      if (req.method !== "GET" || u.pathname !== cfg.redirectPath) return say(404, "Nothing here", "Go back to Kula.");
      if (u.searchParams.get("state") !== state) return say(400, "That sign-in didn't match", "Go back to Kula and press Sign in again."); // not ours: keep waiting
      const err = u.searchParams.get("error"), code = u.searchParams.get("code");
      if (err || !code) {
        say(200, "Not signed in", "You can close this tab and go back to Kula.");
        res.on("finish", () => stop(reject, new Error(err === "access_denied" ? "You pressed Cancel on Cloudflare's page, so nothing was connected." : `Cloudflare didn't sign you in (${String(u.searchParams.get("error_description") || err || "no code").slice(0, 160)}).`)));
        return;
      }
      say(200, "You're signed in", "Close this tab and go back to Kula to finish.");
      res.on("finish", () => stop(resolve, code));
    });
    server.on("error", (e) => reject(e.code === "EADDRINUSE" ? new Error("Another sign-in is still open. Finish or close it, then try again.") : e));
    timer = setTimeout(() => stop(reject, new Error("Nobody finished signing in, so Kula stopped waiting. Press Sign in to try again.")), timeoutMs);
    signal?.addEventListener("abort", () => stop(reject, new Error("Sign-in cancelled.")), { once: true });
    server.listen(cfg.redirectPort, "127.0.0.1", onReady);
  });
}

/** @returns {Promise<string>} a short-lived access token */
async function signIn({ openBrowser, cfg = CONFIG, fetchImpl = globalThis.fetch, timeoutMs = 5 * 60_000, signal }) {
  if (!available(cfg)) throw new Error("Signing in with Cloudflare isn't switched on in this version of Kula yet.");
  const state = crypto.randomBytes(24).toString("base64url"), verifier = crypto.randomBytes(48).toString("base64url");
  const code = await waitForCode({ cfg, state, timeoutMs, signal, onReady: () => openBrowser(authorizeUrl({ cfg, state, verifier })) });
  let res, j;
  try {
    res = await fetchImpl(cfg.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(cfg), client_id: cfg.clientId, code_verifier: verifier }).toString() });
    j = await res.json().catch(() => ({}));
  } catch { throw new Error("Couldn't reach Cloudflare to finish signing in. Check your internet and try again."); }
  if (!res.ok || !j.access_token) throw new Error(`Cloudflare didn't finish the sign-in (${String(j.error_description || j.error || res.status).slice(0, 160)}). Try again.`);
  return j.access_token;
}

/** Hands the pass back. Best effort: it also runs out by itself. */
async function revoke(token, { cfg = CONFIG, fetchImpl = globalThis.fetch } = {}) {
  try { await fetchImpl(cfg.revokeUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, client_id: cfg.clientId }).toString() }); } catch { /* expires on its own */ }
}

module.exports = { CONFIG, available, redirectUri, authorizeUrl, challenge, signIn, revoke };
