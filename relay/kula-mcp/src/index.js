/**
 * kula-mcp: always-on remote MCP for Kula.
 *   /mcp            MCP endpoint (OAuth 2.1; claude.ai, phone and Claude Code connect here)
 *   /authorize ...  one-person sign-in page (OWNER_PASSPHRASE), then standard OAuth
 *   /ingest/*       Kula pushes the mirror + pulls pending changes (Bearer INGEST_TOKEN)
 *   /health         liveness
 * Single owner, single mirror (Durable Object "main").
 */
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { handleMcp } from "./mcp.js";
export { KulaMirror } from "./mirror.js";

const mirrorStub = (env) => env.MIRROR.get(env.MIRROR.idFromName("main"));
const json = (status, body) => Response.json(body, { status });

function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

function ingestAuthorized(request, env) {
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  return !!(env.INGEST_TOKEN && m && safeEqual(m[1], env.INGEST_TOKEN));
}

/** Kula's side: push sealed notes/PDF text, store encrypted file chunks, pull + ack proposed changes. */
const BLOB_ID = /^[a-f0-9]{16,80}(\.[0-9]{1,6})?$/;

async function ingest(request, env, url) {
  if (!ingestAuthorized(request, env)) return json(401, { error: "unauthorized" });
  const m = mirrorStub(env);
  const route = url.pathname.replace(/^\/ingest\/?/, "");
  const method = request.method;

  // readable part (notes + PDF text, for Claude)
  if (route === "manifest" && method === "GET") return json(200, await m.manifest());
  if (route === "status" && method === "GET") {
    const s = await m.status();
    return json(200, { ...s, partialPush: true, keysSet: !!(env.CONTENT_KEY && env.SEARCH_KEY), filesBucket: !!env.FILES });
  }
  if (route === "files" && method === "POST") {
    const { records = [], remove = [], partial = false } = await request.json();
    if (records.length > 20) return json(413, { error: "max 20 records per request" });
    return json(200, await m.upsert(records, remove, { partial: partial === true }));
  }
  if (route === "excluded" && method === "PUT") {
    const { hashes = [] } = await request.json();
    return json(200, await m.setExcluded(hashes));
  }
  if (route === "pending" && method === "GET") return json(200, await m.pending());
  if (route === "pending/ack" && method === "POST") {
    const { id, status, result } = await request.json();
    return json(200, await m.ack(id, status, result));
  }

  // encrypted file storage (opaque chunks; the Worker never has the key for these)
  if (!env.FILES) return json(501, { error: "file storage (R2) is not enabled on this Worker" });
  if (route.startsWith("blob/")) {
    const id = route.slice(5);
    if (!BLOB_ID.test(id)) return json(400, { error: "bad blob id" });
    const key = "b/" + id;
    if (method === "PUT") {
      const len = Number(request.headers.get("content-length") || 0);
      if (!len || len > 90 * 1024 * 1024) return json(413, { error: "chunk must be 1 byte to 90 MB with a Content-Length" });
      await env.FILES.put(key, request.body);
      return json(200, { ok: true });
    }
    if (method === "GET") {
      const o = await env.FILES.get(key);
      return o ? new Response(o.body, { headers: { "content-type": "application/octet-stream", "content-length": String(o.size) } }) : json(404, { error: "missing" });
    }
    if (method === "HEAD") {
      const o = await env.FILES.head(key);
      return new Response(null, { status: o ? 200 : 404, headers: o ? { "content-length": String(o.size) } : {} });
    }
  }
  if (route === "blob-delete" && method === "POST") {
    const { ids = [] } = await request.json();
    const keys = ids.filter((i) => BLOB_ID.test(i)).slice(0, 1000).map((i) => "b/" + i);
    if (keys.length) await env.FILES.delete(keys);
    return json(200, { deleted: keys.length });
  }
  if (route === "manifest-file") {
    if (method === "GET") {
      const o = await env.FILES.get("m/manifest");
      return o ? new Response(o.body, { headers: { "content-type": "application/octet-stream" } }) : json(404, { error: "no manifest" });
    }
    if (method === "PUT") {
      const prev = await env.FILES.get("m/manifest");
      if (prev) await env.FILES.put("m/manifest.prev", prev.body);
      await env.FILES.put("m/manifest", request.body);
      return json(200, { ok: true });
    }
  }
  if (route === "usage" && method === "GET") {
    let bytes = 0, objects = 0, cursor;
    for (let page = 0; page < 20; page++) {
      const l = await env.FILES.list({ prefix: "b/", cursor, limit: 1000 });
      for (const o of l.objects) { bytes += o.size; objects++; }
      if (!l.truncated) break;
      cursor = l.cursor;
    }
    return json(200, { files: { objects, bytes } });
  }
  return json(404, { error: "not-found" });
}

/** The /mcp API handler. OAuthProvider only calls this with a valid token. */
const apiHandler = {
  async fetch(request, env) {
    return handleMcp(request, mirrorStub(env));
  },
};

const page = (body, status = 200) =>
  new Response(
    `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Kula</title>
<style>body{font:16px system-ui;background:#f6f1e7;color:#2a2622;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;padding:28px;border-radius:18px;max-width:340px;box-shadow:0 8px 30px #0002}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 14px;color:#6b6258;font-size:14px}
input,button{font:inherit;width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #d8cfc0}
button{background:#c2562f;color:#fff;border:0;margin-top:10px;cursor:pointer}</style><main>${body}</main>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const defaultHandler = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json(200, { ok: true, role: "kula-mcp", mcp: "/mcp" });
    if (url.pathname === "/.well-known/oauth-protected-resource" || url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      return json(200, {
        resource: `${url.origin}/mcp`,
        authorization_servers: [url.origin],
      });
    }
    if (url.pathname.startsWith("/ingest")) return ingest(request, env, url);

    if (url.pathname === "/authorize") {
      let oauthReq;
      try { oauthReq = await env.OAUTH_PROVIDER.parseAuthRequest(request); } catch { return page("<h1>Bad request</h1>", 400); }
      const client = await env.OAUTH_PROVIDER.lookupClient(oauthReq.clientId);
      const state = btoa(JSON.stringify(oauthReq));
      if (request.method === "GET") {
        return page(`<h1>Connect to Kula</h1><p>${esc(client?.clientName || "An app")} wants to read your notes and propose edits.</p>
<form method=post><input type=hidden name=state value="${esc(state)}"><input type=password name=passphrase placeholder="Your Kula passphrase" autofocus required>
<button>Allow</button></form>`);
      }
      const stub = mirrorStub(env);
      const gate = await stub.loginLocked();
      if (gate.locked) return page(`<h1>Too many tries</h1><p>Sign-in is paused. Try again in about ${Math.max(1, Math.ceil(gate.retryInMs / 60000))} minutes.</p>`, 429);
      const form = await request.formData();
      if (!env.OWNER_PASSPHRASE || !safeEqual(form.get("passphrase") || "", env.OWNER_PASSPHRASE)) {
        await stub.loginFailed();
        return page(`<h1>Wrong passphrase</h1><p>Go back and try again.</p>`, 401);
      }
      await stub.loginOk();
      const req = JSON.parse(atob(String(form.get("state"))));
      const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
        request: req, userId: "owner", metadata: { label: "Kula owner" }, scope: req.scope, props: { userId: "owner" },
      });
      return Response.redirect(redirectTo, 302);
    }
    return json(404, { error: "not-found" });
  },
};

export default new OAuthProvider({
  apiRoute: "/mcp",
  apiHandler,
  defaultHandler,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/token",
  clientRegistrationEndpoint: "/register",
});
