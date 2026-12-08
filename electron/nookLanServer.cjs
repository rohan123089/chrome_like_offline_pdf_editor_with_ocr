/**
 * Tiny plain-HTTP LAN server for Nook Wi-Fi pull (Phase 2).
 * Serves the local Kula library mirror: /status, /index.json, /{folder}/list.json, /{folder}/{file}.
 * Auth: Authorization: Bearer <token> or ?token= (home LAN; AES deferred).
 */

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { URL } = require("node:url");

const DEFAULT_PORT = 18765;

let server = null;
let servingRoot = "";
let servingToken = "";
let servingPort = DEFAULT_PORT;

/** Last "I now hold these folders" report from the Nook: { at, have: [folder ids], from }. */
let lastAck = null;
let ackHandler = null;

function setAckHandler(fn) {
  ackHandler = typeof fn === "function" ? fn : null;
}

function getLastAck() {
  return lastAck;
}

function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces || {})) {
    for (const info of ifaces[name] || []) {
      const family = info.family === "IPv4" || info.family === 4;
      if (family && !info.internal && info.address) {
        out.push(info.address);
      }
    }
  }
  return out;
}

function statusPayload() {
  const port = servingPort;
  const addrs = lanAddresses();
  return {
    running: Boolean(server),
    port,
    token: servingToken,
    root: servingRoot,
    urls: addrs.map((a) => `http://${a}:${port}`),
    hosts: addrs,
  };
}

function unauthorized(res) {
  res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Unauthorized");
}

function notFound(res) {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
}

function badRequest(res, msg) {
  res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(msg || "Bad request");
}

function checkToken(req, url) {
  const want = String(servingToken || "");
  if (!want) return false;
  const auth = String(req.headers.authorization || "");
  if (auth === `Bearer ${want}`) return true;
  if (url.searchParams.get("token") === want) return true;
  return false;
}

function safeResolve(root, relParts) {
  const rootAbs = path.resolve(root);
  const parts = (relParts || []).filter(Boolean);
  for (const p of parts) {
    if (p === ".." || p === "." || p.includes("\\") || p.includes("\0")) return null;
  }
  const full = path.resolve(rootAbs, ...parts);
  if (full !== rootAbs && !full.startsWith(rootAbs + path.sep)) return null;
  return full;
}

function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".html" || ext === ".htm") return "text/html; charset=utf-8";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  return "application/octet-stream";
}

function sendFile(res, filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    notFound(res);
    return;
  }
  const data = fs.readFileSync(filePath);
  res.writeHead(200, {
    "Content-Type": contentTypeFor(filePath),
    "Content-Length": data.length,
    "Cache-Control": "no-store",
  });
  res.end(data);
}

function sendJson(res, obj, code = 200) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function listItemFiles(itemDir) {
  if (!fs.existsSync(itemDir) || !fs.statSync(itemDir).isDirectory()) return [];
  return fs
    .readdirSync(itemDir)
    .filter((name) => {
      if (!name || name === "state.json") return false;
      if (name === "meta.json" || name === "cover.png") return true;
      if (/^ch-\d+\.html$/i.test(name)) return true;
      if (/^(diag|img)-\d+\.png$/i.test(name)) return true;
      return false;
    })
    .sort();
}

function handleRequest(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method not allowed");
    return;
  }

  let url;
  try {
    url = new URL(req.url || "/", `http://127.0.0.1:${servingPort}`);
  } catch {
    badRequest(res, "Bad URL");
    return;
  }

  if (!checkToken(req, url)) {
    unauthorized(res);
    return;
  }

  const pathname = decodeURIComponent(url.pathname || "/");
  const parts = pathname.split("/").filter(Boolean);

  if (parts.length === 0 || (parts.length === 1 && parts[0] === "status")) {
    let itemCount = 0;
    try {
      const index = JSON.parse(fs.readFileSync(path.join(servingRoot, "index.json"), "utf8"));
      itemCount = Array.isArray(index.items) ? index.items.length : 0;
    } catch {
      /* empty */
    }
    sendJson(res, { ok: true, items: itemCount, port: servingPort });
    return;
  }

  // The Nook reports which Library folders it holds after a successful pull.
  if (parts.length === 1 && parts[0] === "ack") {
    const have = String(url.searchParams.get("have") || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^[\w.-]+$/.test(s));
    lastAck = { at: new Date().toISOString(), have, from: req.socket?.remoteAddress || "" };
    try {
      ackHandler?.(lastAck);
    } catch {
      /* ignore */
    }
    sendJson(res, { ok: true, items: have.length });
    return;
  }

  if (parts.length === 1 && parts[0] === "index.json") {
    sendFile(res, path.join(servingRoot, "index.json"));
    return;
  }

  if (parts.length === 2 && parts[1] === "list.json") {
    const itemDir = safeResolve(servingRoot, [parts[0]]);
    if (!itemDir) {
      badRequest(res, "Bad path");
      return;
    }
    sendJson(res, { folder: parts[0], files: listItemFiles(itemDir) });
    return;
  }

  if (parts.length === 2) {
    const filePath = safeResolve(servingRoot, parts);
    if (!filePath) {
      badRequest(res, "Bad path");
      return;
    }
    // Never serve reading state over the wire as a write target; GET of existing is fine but
    // we simply don't advertise it in list.json.
    sendFile(res, filePath);
    return;
  }

  notFound(res);
}

function startLanServer({ root, port, token } = {}) {
  const nextRoot = path.resolve(String(root || ""));
  if (!nextRoot || !fs.existsSync(nextRoot)) {
    throw new Error("Library mirror folder is missing.");
  }
  const nextPort = Number(port) > 0 ? Number(port) : DEFAULT_PORT;
  const nextToken = String(token || "").trim();
  if (!nextToken) throw new Error("Pairing code is missing.");

  if (server) {
    if (servingRoot === nextRoot && servingPort === nextPort && servingToken === nextToken) {
      return statusPayload();
    }
    stopLanServer();
  }

  servingRoot = nextRoot;
  servingPort = nextPort;
  servingToken = nextToken;

  server = http.createServer((req, res) => {
    try {
      handleRequest(req, res);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(err?.message || "Server error");
    }
  });

  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server = null;
      reject(err);
    };
    server.once("error", onError);
    server.listen(nextPort, "0.0.0.0", () => {
      server.removeListener("error", onError);
      resolve(statusPayload());
    });
  });
}

function stopLanServer() {
  if (!server) return statusPayload();
  try {
    server.close();
  } catch {
    /* ignore */
  }
  server = null;
  return statusPayload();
}

function getLanStatus() {
  return statusPayload();
}

module.exports = {
  DEFAULT_PORT,
  startLanServer,
  stopLanServer,
  getLanStatus,
  lanAddresses,
  setAckHandler,
  getLastAck,
};
