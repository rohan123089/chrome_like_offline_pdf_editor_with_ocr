/**
 * Sync Kit Cloudflare relay — same HTTP + WebSocket contract as electron/syncKit/localRelay.cjs.
 * Opaque ciphertext only. One Durable Object instance per workspace id.
 */

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,PUT,OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
};

function json(status, body, extra = {}) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(payload, {
    status,
    headers: { "content-type": "application/json", ...CORS, ...extra },
  });
}

function empty(status) {
  return new Response(null, { status, headers: { ...CORS } });
}

function tokenFrom(request, url) {
  const header = String(request.headers.get("authorization") || "");
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (m) return m[1];
  return url.searchParams.get("token") || "";
}

/**
 * Fail closed: without a RELAY_TOKEN secret the relay refuses workspace traffic, so a deployed
 * Worker is never an open storage bucket by accident. Set ALLOW_OPEN_RELAY=1 (wrangler var) to opt out.
 */
function isOpenRelay(env) {
  return !String(env.RELAY_TOKEN || "").trim() && String(env.ALLOW_OPEN_RELAY || "") === "1";
}

/**
 * Workspace-scoped token: HMAC-SHA256(RELAY_TOKEN, "kula-ws:" + workspaceId), hex.
 * Invites carry this instead of the relay password, so a guest can reach only the workspace
 * they were invited to and can never learn the password that lets someone create new ones.
 * Must match deriveWorkspaceToken() in electron/syncKit/crypto.cjs.
 */
export async function deriveWorkspaceToken(master, workspaceId) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(master), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`kula-ws:${workspaceId}`)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Master password, or the token derived for this one workspace. */
async function authorized(request, url, env, workspaceId) {
  const required = String(env.RELAY_TOKEN || "").trim();
  if (!required) return isOpenRelay(env);
  const given = tokenFrom(request, url);
  if (!given) return false;
  if (sameText(given, required)) return true;
  return sameText(given, await deriveWorkspaceToken(required, workspaceId));
}

function safeId(s) {
  const raw = String(s || "").trim();
  if (!raw || raw === "." || raw === "..") throw new Error("Invalid id.");
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.includes("..")) throw new Error("Invalid id.");
  return cleaned;
}

function roomTag(fileId) {
  return `ydoc:${safeId(fileId)}`;
}

/** Per-workspace Durable Object: meta, blobs, ydoc snapshots, WS fan-out. */
export class WorkspaceRelay {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return empty(204);

    const parts = url.pathname.split("/").filter(Boolean);
    // Stub path after worker strips /v1/workspaces/:id → remaining: meta | blobs/:id | ydocs/:id | ydocs/:id/ws
    // Auth happens in the Worker before a request reaches this object.

    if (request.headers.get("Upgrade") === "websocket") {
      return this.handleWs(request, url, parts);
    }

    try {
      if (parts[0] === "meta" && !parts[1]) {
        if (request.method === "PUT") {
          const text = await request.text();
          JSON.parse(text);
          await this.ctx.storage.put("meta", text);
          return empty(204);
        }
        if (request.method === "GET") {
          const text = await this.ctx.storage.get("meta");
          if (text == null) return json(404, { error: "missing-meta" });
          return new Response(typeof text === "string" ? text : JSON.stringify(text), {
            status: 200,
            headers: { "content-type": "application/json", ...CORS },
          });
        }
      }

      if (parts[0] === "blobs" && parts[1] && !parts[2]) {
        const key = `blob:${safeId(decodeURIComponent(parts[1]))}`;
        if (request.method === "PUT") {
          const text = await request.text();
          JSON.parse(text);
          await this.ctx.storage.put(key, text);
          return empty(204);
        }
        if (request.method === "GET") {
          const text = await this.ctx.storage.get(key);
          if (text == null) return json(404, { error: "missing-blob" });
          return new Response(typeof text === "string" ? text : JSON.stringify(text), {
            status: 200,
            headers: { "content-type": "application/json", ...CORS },
          });
        }
      }

      if (parts[0] === "ydocs" && parts[1] && !parts[2]) {
        const key = `ydoc:${safeId(decodeURIComponent(parts[1]))}`;
        if (request.method === "PUT") {
          const text = await request.text();
          JSON.parse(text);
          await this.ctx.storage.put(key, text);
          return empty(204);
        }
        if (request.method === "GET") {
          const text = await this.ctx.storage.get(key);
          if (text == null) return json(404, { error: "missing-ydoc" });
          return new Response(typeof text === "string" ? text : JSON.stringify(text), {
            status: 200,
            headers: { "content-type": "application/json", ...CORS },
          });
        }
      }

      return json(404, { error: "not-found" });
    } catch (err) {
      return json(500, { error: String(err?.message || err) });
    }
  }

  handleWs(request, url, parts) {
    // ydocs/:fileId/ws
    if (parts[0] !== "ydocs" || !parts[1] || parts[2] !== "ws") {
      return json(404, { error: "not-found" });
    }
    const fileId = decodeURIComponent(parts[1]);
    const tag = roomTag(fileId);
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [tag]);
    const peers = Math.max(0, this.ctx.getWebSockets(tag).length - 1);
    try {
      server.send(JSON.stringify({ t: "ready", peers }));
    } catch {
      /* ignore */
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const tags = this.ctx.getTags(ws) || [];
    const tag = tags[0];
    if (!tag) return;
    const text = typeof message === "string" ? message : new TextDecoder().decode(message);
    if (text.length > 2 * 1024 * 1024) return;
    for (const peer of this.ctx.getWebSockets(tag)) {
      if (peer === ws) continue;
      try {
        peer.send(text);
      } catch {
        /* peer gone */
      }
    }
  }

  async webSocketClose() {
    /* hibernation cleans up */
  }

  async webSocketError() {
    /* ignore */
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return empty(204);

    if (request.method === "GET" && url.pathname === "/health") {
      const secured = Boolean(String(env.RELAY_TOKEN || "").trim());
      return json(200, { ok: true, role: "kula-sync-kit-relay", ws: true, host: "cloudflare", secured, open: isOpenRelay(env) });
    }

    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "v1" || parts[1] !== "workspaces" || !parts[2]) {
      return json(404, { error: "not-found" });
    }

    let workspaceId;
    try {
      workspaceId = safeId(decodeURIComponent(parts[2]));
    } catch {
      return json(400, { error: "bad-workspace-id" });
    }

    if (!(await authorized(request, url, env, workspaceId))) {
      const needsSetup = !String(env.RELAY_TOKEN || "").trim();
      return json(401, { error: needsSetup ? "relay-needs-token" : "unauthorized" });
    }

    const id = env.RELAY.idFromName(workspaceId);
    const stub = env.RELAY.get(id);
    const rest = parts.slice(3).join("/");
    const forwardUrl = new URL(request.url);
    forwardUrl.pathname = rest ? `/${rest}` : "/";
    return stub.fetch(new Request(forwardUrl.toString(), request));
  },
};
