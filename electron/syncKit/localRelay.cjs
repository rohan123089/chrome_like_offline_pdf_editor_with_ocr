/**
 * File-backed Sync Kit relay (W2 HTTP + W3 WebSocket).
 * Listens on LAN; requires a Bearer token on every workspace request / WS.
 * Relays opaque encrypted boxes only — never sees plaintext.
 */

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { WebSocketServer } = require("ws");

function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces || {})) {
    for (const a of list || []) {
      if (a.family === "IPv4" && !a.internal) out.push(a.address);
    }
  }
  return out;
}

/** Filesystem-safe id: no dots-only / `..` segments (those escaped rootDir). */
function safeId(s) {
  const raw = String(s || "").trim();
  if (!raw || raw === "." || raw === "..") throw new Error("Invalid id.");
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.includes("..")) throw new Error("Invalid id.");
  return cleaned;
}

function createLocalRelay({ rootDir, host = "0.0.0.0", port = 0, token } = {}) {
  if (!rootDir) throw new Error("rootDir required");
  fs.mkdirSync(rootDir, { recursive: true });
  const accessToken = token || crypto.randomBytes(24).toString("base64url");

  function blobPath(workspaceId, blobId) {
    return path.join(rootDir, safeId(workspaceId), "blobs", `${safeId(blobId)}.json`);
  }
  function metaPath(workspaceId) {
    return path.join(rootDir, safeId(workspaceId), "meta.json");
  }
  function ydocPath(workspaceId, fileId) {
    return path.join(rootDir, safeId(workspaceId), "ydocs", `${safeId(fileId)}.json`);
  }

  async function readBody(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks);
  }

  function send(res, status, body, type = "application/json") {
    const buf = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { "content-type": type, "access-control-allow-origin": "*" });
    res.end(buf);
  }

  function tokenFromReq(req, url) {
    const header = String(req.headers.authorization || "");
    const m = /^Bearer\s+(.+)$/i.exec(header);
    if (m) return m[1];
    return url?.searchParams?.get("token") || "";
  }

  function authorized(req, url) {
    return tokenFromReq(req, url) === accessToken;
  }

  /** workspaceId → Map(fileId → Set<ws>) */
  const rooms = new Map();

  function roomKey(workspaceId, fileId) {
    return `${safeId(workspaceId)}::${safeId(fileId)}`;
  }

  function joinRoom(workspaceId, fileId, ws) {
    const key = roomKey(workspaceId, fileId);
    let set = rooms.get(key);
    if (!set) {
      set = new Set();
      rooms.set(key, set);
    }
    set.add(ws);
    ws.__roomKey = key;
  }

  function leaveRoom(ws) {
    const key = ws.__roomKey;
    if (!key) return;
    const set = rooms.get(key);
    if (!set) return;
    set.delete(ws);
    if (!set.size) rooms.delete(key);
  }

  function broadcast(workspaceId, fileId, data, except) {
    const set = rooms.get(roomKey(workspaceId, fileId));
    if (!set) return;
    for (const peer of set) {
      if (peer === except || peer.readyState !== 1) continue;
      try {
        peer.send(data);
      } catch {
        /* peer gone */
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET,PUT,OPTIONS",
          "access-control-allow-headers": "content-type, authorization",
        });
        res.end();
        return;
      }
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts[0] !== "v1" || parts[1] !== "workspaces" || !parts[2]) {
        if (req.method === "GET" && url.pathname === "/health") {
          return send(res, 200, { ok: true, role: "kula-sync-kit-relay", ws: true });
        }
        return send(res, 404, { error: "not-found" });
      }
      if (!authorized(req, url)) return send(res, 401, { error: "unauthorized" });
      const workspaceId = decodeURIComponent(parts[2]);
      if (parts[3] === "meta" && !parts[4]) {
        if (req.method === "PUT") {
          const body = await readBody(req);
          JSON.parse(body.toString("utf8"));
          fs.mkdirSync(path.dirname(metaPath(workspaceId)), { recursive: true });
          fs.writeFileSync(metaPath(workspaceId), body);
          return send(res, 204, "");
        }
        if (req.method === "GET") {
          if (!fs.existsSync(metaPath(workspaceId))) return send(res, 404, { error: "missing-meta" });
          return send(res, 200, fs.readFileSync(metaPath(workspaceId)));
        }
      }
      if (parts[3] === "blobs" && parts[4] && !parts[5]) {
        const blobId = decodeURIComponent(parts[4]);
        const p = blobPath(workspaceId, blobId);
        if (req.method === "PUT") {
          const body = await readBody(req);
          JSON.parse(body.toString("utf8"));
          fs.mkdirSync(path.dirname(p), { recursive: true });
          fs.writeFileSync(p, body);
          return send(res, 204, "");
        }
        if (req.method === "GET") {
          if (!fs.existsSync(p)) return send(res, 404, { error: "missing-blob" });
          return send(res, 200, fs.readFileSync(p));
        }
      }
      // Encrypted Yjs snapshot (offline catch-up): /v1/workspaces/:id/ydocs/:fileId
      if (parts[3] === "ydocs" && parts[4] && !parts[5]) {
        const fileId = decodeURIComponent(parts[4]);
        const p = ydocPath(workspaceId, fileId);
        if (req.method === "PUT") {
          const body = await readBody(req);
          JSON.parse(body.toString("utf8"));
          fs.mkdirSync(path.dirname(p), { recursive: true });
          fs.writeFileSync(p, body);
          return send(res, 204, "");
        }
        if (req.method === "GET") {
          if (!fs.existsSync(p)) return send(res, 404, { error: "missing-ydoc" });
          return send(res, 200, fs.readFileSync(p));
        }
      }
      send(res, 404, { error: "not-found" });
    } catch (error) {
      send(res, 500, { error: String(error?.message || error) });
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const parts = url.pathname.split("/").filter(Boolean);
      // /v1/workspaces/:wsId/ydocs/:fileId/ws
      if (
        parts[0] !== "v1" ||
        parts[1] !== "workspaces" ||
        !parts[2] ||
        parts[3] !== "ydocs" ||
        !parts[4] ||
        parts[5] !== "ws"
      ) {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }
      if (!authorized(req, url)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      const workspaceId = decodeURIComponent(parts[2]);
      const fileId = decodeURIComponent(parts[4]);
      wss.handleUpgrade(req, socket, head, (ws) => {
        joinRoom(workspaceId, fileId, ws);
        ws.on("message", (raw) => {
          const text = typeof raw === "string" ? raw : Buffer.from(raw).toString("utf8");
          if (text.length > 2 * 1024 * 1024) return;
          broadcast(workspaceId, fileId, text, ws);
        });
        ws.on("close", () => leaveRoom(ws));
        ws.on("error", () => leaveRoom(ws));
        try {
          ws.send(JSON.stringify({ t: "ready", peers: (rooms.get(roomKey(workspaceId, fileId))?.size || 1) - 1 }));
        } catch {
          /* ignore */
        }
      });
    } catch {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
    }
  });

  let listening = null;

  function start() {
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        const addr = server.address();
        const boundPort = typeof addr === "object" && addr ? addr.port : port;
        const lans = lanAddresses();
        const urls = [`http://127.0.0.1:${boundPort}`, ...lans.map((ip) => `http://${ip}:${boundPort}`)];
        listening = { host, port: boundPort, urls, primaryUrl: urls[1] || urls[0], token: accessToken };
        resolve(listening);
      });
    });
  }

  function stop() {
    return new Promise((resolve) => {
      for (const set of rooms.values()) {
        for (const ws of set) {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
        }
      }
      rooms.clear();
      wss.close(() => {
        server.close(() => resolve());
      });
    });
  }

  return { start, stop, server, wss, getInfo: () => listening, lanAddresses, token: accessToken, _rooms: rooms };
}

module.exports = { createLocalRelay, lanAddresses, safeId };
