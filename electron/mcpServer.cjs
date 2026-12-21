/**
 * AI Access: an MCP server (Streamable HTTP) on 127.0.0.1 inside the app.
 * - Off until the user turns it on. Only loopback; any request carrying an Origin header (a web
 *   page) is refused and the Host header must be the loopback address, which blocks DNS rebinding.
 * - Every request carries a connection's secret (Authorization: Bearer, or X-OPE-Client-Id +
 *   X-OPE-Secret). Each MCP session belongs to the connection that opened it.
 * - Keeps the same port across restarts (URL-based clients store it) and writes
 *   userData/mcp.json { port, pid, exePath, enabled } — never secrets — for the stdio bridge.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { isInitializeRequest } = require("@modelcontextprotocol/sdk/types.js");
const { createConnectionStore } = require("./mcpConnections.cjs");
const { createMcpFiles } = require("./mcpFiles.cjs");
const { registerTools, INSTRUCTIONS } = require("./mcpTools.cjs");
const { claudeCommandText, codexTomlBlock, cursorServer, antigravityServer } = require("./mcpCli.cjs");
const { normalizePolicy } = require("./approvalTiers.cjs");

const DEFAULT_PORT = 47821;
const PORT_TRIES = 10;
const BODY_MAX = 8 * 1024 * 1024;
const SESSION_IDLE_MS = 60 * 60 * 1000;
const ACTIVE_WINDOW_MS = 5 * 60 * 1000;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

function rpcError(res, status, message, code = -32001) {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > BODY_MAX) {
        reject(Object.assign(new Error("Request too large."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * @param {{
 *   userDataDir: string,
 *   exePath: string,
 *   version: string,
 *   bridgeScript: string,      // mcp/stdio-bridge.cjs as the client should run it
 *   bridgeExe: string,         // the program that runs it (the app's exe, with ELECTRON_RUN_AS_NODE=1)
 *   renderer: (method: string, params?: any) => Promise<any>,
 *   liveNote?: any,
 *   notify?: (event: any) => void,
 *   encrypt?: (s: string) => Buffer, decrypt?: (b: Buffer) => string, canEncrypt?: () => boolean,
 * }} opts
 */
function createMcpHost(opts) {
  const appRoot = path.resolve(opts.appRoot || path.join(__dirname, ".."));
  const settingsFile = path.join(opts.userDataDir, "mcp-settings.json");
  const discoveryFile = path.join(opts.userDataDir, "mcp.json");
  const settings = {
    enabled: false,
    paused: false,
    port: DEFAULT_PORT,
    extraRoots: [],
    homeRoots: [],
    excludedFolders: [],
    privacyZones: null,
    approvalPolicy: "risky",
    ...readJson(settingsFile, {}),
  };
  settings.approvalPolicy = normalizePolicy(settings.approvalPolicy);
  const privacyZones = require("./privacyZones.cjs");
  settings.privacyZones = privacyZones.normalizeZones(settings.privacyZones);
  const store = createConnectionStore({
    file: path.join(opts.userDataDir, "mcp-connections.json"),
    encrypt: opts.encrypt,
    decrypt: opts.decrypt,
    canEncrypt: opts.canEncrypt,
  });
  const files = createMcpFiles({
    getRoots: () => [...(settings.homeRoots || []).map((p) => ({ path: p, kind: "pinned" })), ...(settings.extraRoots || []).map((p) => ({ path: p, kind: "added" }))],
    getExcluded: () => settings.excludedFolders || [],
    backupDir: path.join(opts.userDataDir, "mcp-backups"),
    liveNote: opts.liveNote,
    getApprovalPolicy: () => settings.approvalPolicy,
    getAgentTask: typeof opts.getAgentTask === "function" ? opts.getAgentTask : () => ({}),
    ensureAgentSession: typeof opts.ensureAgentSession === "function" ? opts.ensureAgentSession : null,
    getPrivacyZones: () => settings.privacyZones,
  });
  /** sessionId → { transport, server, connectionId, clientName, lastAt } */
  const sessions = new Map();
  let httpServer = null;
  let listeningPort = 0;
  let startError = "";
  let sweepTimer = null;
  const notify = (event) => {
    try {
      opts.notify?.(event);
    } catch {
      /* window gone */
    }
  };

  function saveSettings() {
    writeJson(settingsFile, {
      enabled: settings.enabled,
      paused: settings.paused,
      port: settings.port,
      extraRoots: settings.extraRoots,
      homeRoots: settings.homeRoots,
      excludedFolders: settings.excludedFolders,
      privacyZones: settings.privacyZones,
      approvalPolicy: settings.approvalPolicy,
    });
  }

  function writeDiscovery() {
    try {
      writeJson(discoveryFile, {
        app: "Kula",
        version: opts.version,
        enabled: Boolean(settings.enabled && listeningPort),
        port: listeningPort || settings.port,
        url: listeningPort ? `http://127.0.0.1:${listeningPort}/mcp` : "",
        pid: process.pid,
        exePath: opts.exePath,
        updatedAt: new Date().toISOString(),
      });
    } catch {
      /* best effort */
    }
  }

  function url() {
    return `http://127.0.0.1:${listeningPort || settings.port}/mcp`;
  }

  function hostOk(req) {
    const host = String(req.headers.host || "").toLowerCase();
    const port = listeningPort;
    return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
  }

  function credentials(req) {
    const auth = String(req.headers.authorization || "");
    const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() || "";
    return {
      bearer,
      clientId: String(req.headers["x-ope-client-id"] || "").trim(),
      secret: String(req.headers["x-ope-secret"] || "").trim(),
    };
  }

  async function newSession(connection) {
    const server = new McpServer({ name: "kula", title: "Kula", version: opts.version }, { instructions: `${INSTRUCTIONS}\n\n${require("./clock.cjs").clockLine()} (This is the time when this connection started; call current_time for the live clock.)` });
    const entry = { transport: null, server, connectionId: connection.id, clientName: "", lastAt: Date.now() };
    registerTools(server, {
      connectionId: connection.id,
      store,
      files,
      appRoot,
      snipStage: opts.snipStage || null,
      renderer: opts.renderer,
      isPaused: () => settings.paused,
      notify,
      clientName: () => entry.clientName,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (id) => {
        sessions.set(id, entry);
        notify({ type: "status" });
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
      notify({ type: "status" });
    };
    entry.transport = transport;
    await server.connect(transport);
    return entry;
  }

  async function handleMcp(req, res) {
    if (req.headers.origin) return rpcError(res, 403, "Requests from web pages aren't allowed.");
    if (!hostOk(req)) return rpcError(res, 403, "Wrong host.");
    if (!settings.enabled) return rpcError(res, 503, "AI Access is turned off in the PDF Editor (Settings → AI Access).");
    const auth = store.authenticate(credentials(req));
    if (!auth.ok) return rpcError(res, 401, auth.message);
    const connection = auth.connection;
    let body;
    if (req.method === "POST") {
      try {
        const raw = await readBody(req);
        body = raw ? JSON.parse(raw) : undefined;
      } catch (error) {
        return rpcError(res, error?.status || 400, error?.status ? error.message : "The request wasn't valid JSON.", -32700);
      }
    }
    const sid = String(req.headers["mcp-session-id"] || "");
    req.auth = { token: "", clientId: connection.id, scopes: [], extra: { connectionName: connection.name } };
    if (sid) {
      const entry = sessions.get(sid);
      if (!entry) return rpcError(res, 404, "Session not found. Reconnect.", -32001);
      if (entry.connectionId !== connection.id) return rpcError(res, 403, "This session belongs to another connection.");
      entry.lastAt = Date.now();
      await entry.transport.handleRequest(req, res, body);
      return;
    }
    if (req.method !== "POST" || !(Array.isArray(body) ? body.some(isInitializeRequest) : isInitializeRequest(body))) {
      return rpcError(res, 400, "Start with an initialize request.", -32000);
    }
    const entry = await newSession(connection);
    const init = Array.isArray(body) ? body.find(isInitializeRequest) : body;
    entry.clientName = String(init?.params?.clientInfo?.title || init?.params?.clientInfo?.name || "").slice(0, 80);
    // The Settings self-test shouldn't show up as the AI app having been used.
    if (!req.headers["x-ope-self-test"]) store.touch(connection.id, entry.clientName);
    await entry.transport.handleRequest(req, res, body);
  }

  async function onRequest(req, res) {
    const pathname = String(req.url || "").split("?")[0];
    try {
      if (pathname === "/health" && req.method === "GET") {
        if (req.headers.origin || !hostOk(req)) return rpcError(res, 403, "Not allowed.");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ app: "Kula", version: opts.version, enabled: settings.enabled, paused: settings.paused }));
        return;
      }
      if (pathname === "/mcp") {
        await handleMcp(req, res);
        return;
      }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
    } catch (error) {
      rpcError(res, 500, `Internal error: ${error?.message || error}`, -32603);
    }
  }

  function listenOn(port) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        onRequest(req, res);
      });
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve(server);
      });
    });
  }

  async function start() {
    if (httpServer || !settings.enabled) {
      writeDiscovery();
      return status();
    }
    startError = "";
    const first = Number(settings.port) || DEFAULT_PORT;
    const tries = [...Array.from({ length: PORT_TRIES }, (_, i) => first + i), 0];
    for (const port of tries) {
      try {
        httpServer = await listenOn(port);
        listeningPort = httpServer.address().port;
        break;
      } catch (error) {
        if (error?.code !== "EADDRINUSE" && error?.code !== "EACCES") {
          startError = error?.message || String(error);
          break;
        }
      }
    }
    if (!httpServer) {
      startError ||= "No free port.";
    } else if (listeningPort !== settings.port) {
      settings.port = listeningPort;
      saveSettings();
    }
    clearInterval(sweepTimer);
    sweepTimer = setInterval(sweep, 5 * 60 * 1000);
    sweepTimer.unref?.();
    writeDiscovery();
    notify({ type: "status" });
    return status();
  }

  async function stop() {
    clearInterval(sweepTimer);
    for (const entry of sessions.values()) await entry.transport.close().catch(() => {});
    sessions.clear();
    if (httpServer) {
      const server = httpServer;
      httpServer = null;
      listeningPort = 0;
      await new Promise((resolve) => server.close(() => resolve()));
      server.closeAllConnections?.();
    }
    writeDiscovery();
    notify({ type: "status" });
  }

  function sweep() {
    const cutoff = Date.now() - SESSION_IDLE_MS;
    for (const [id, entry] of sessions) {
      if (entry.lastAt < cutoff) {
        sessions.delete(id);
        entry.transport.close().catch(() => {});
      }
    }
  }

  function activeConnections() {
    const cutoff = Date.now() - ACTIVE_WINDOW_MS;
    return store
      .list()
      .filter((c) => c.lastUsedAt >= cutoff)
      .map((c) => ({ id: c.id, name: c.name, clientName: c.clientName, lastUsedAt: c.lastUsedAt }));
  }

  function status() {
    return {
      enabled: Boolean(settings.enabled),
      paused: Boolean(settings.paused),
      running: Boolean(httpServer),
      port: listeningPort || settings.port,
      url: url(),
      error: startError,
      sessions: sessions.size,
      active: activeConnections(),
    };
  }

  async function update(patch = {}) {
    if ("paused" in patch) settings.paused = Boolean(patch.paused);
    if ("extraRoots" in patch && Array.isArray(patch.extraRoots)) {
      settings.extraRoots = patch.extraRoots.filter((p) => typeof p === "string" && path.isAbsolute(p)).map((p) => path.resolve(p));
    }
    if ("excludedFolders" in patch && Array.isArray(patch.excludedFolders)) {
      const seen = new Set();
      settings.excludedFolders = patch.excludedFolders
        .filter((p) => typeof p === "string" && path.isAbsolute(p))
        .map((p) => path.resolve(p))
        .filter((p) => !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase()));
    }
    if ("privacyZones" in patch) {
      settings.privacyZones = privacyZones.normalizeZones(patch.privacyZones);
    }
    if ("enabled" in patch) settings.enabled = Boolean(patch.enabled);
    if ("approvalPolicy" in patch) settings.approvalPolicy = normalizePolicy(patch.approvalPolicy);
    saveSettings();
    if (settings.enabled && !httpServer) await start();
    if (!settings.enabled && httpServer) await stop();
    notify({ type: "status" });
    return status();
  }

  /** "risky" (default: only Tier 3 waits) or "edits" (AI edits to existing notes wait too). */
  function getApprovalPolicy() {
    return settings.approvalPolicy;
  }

  function setApprovalPolicy(policy) {
    const next = normalizePolicy(policy);
    if (next !== settings.approvalPolicy) {
      settings.approvalPolicy = next;
      saveSettings();
      notify({ type: "status" });
    }
    return next;
  }

  function setHomeRoots(list) {
    const next = (Array.isArray(list) ? list : []).filter((p) => typeof p === "string" && path.isAbsolute(p)).map((p) => path.resolve(p));
    if (JSON.stringify(next) === JSON.stringify(settings.homeRoots)) return;
    settings.homeRoots = next;
    saveSettings();
  }

  /**
   * An in-process MCP client wired straight to the same tool layer the HTTP server uses (same
   * permission, pause, folder and journal checks), without sockets or a secret. For Kula's own
   * agent (agentHost). Works even while the HTTP server is off.
   * @returns {Promise<{ client: import("@modelcontextprotocol/sdk/client/index.js").Client, close: () => Promise<void> }>}
   */
  async function openInProcess(connectionId) {
    const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
    const { InMemoryTransport } = require("@modelcontextprotocol/sdk/inMemory.js");
    if (!store.find(connectionId)) throw new Error("That connection no longer exists.");
    const server = new McpServer({ name: "kula", title: "Kula", version: opts.version }, { instructions: `${INSTRUCTIONS}\n\n${require("./clock.cjs").clockLine()} (This is the time when this connection started; call current_time for the live clock.)` });
    registerTools(server, {
      connectionId,
      store,
      files,
      appRoot,
      snipStage: opts.snipStage || null,
      renderer: opts.renderer,
      isPaused: () => settings.paused,
      notify,
      clientName: () => "Kula Agent",
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "kula-agent", version: opts.version || "0" });
    await server.connect(serverSide);
    await client.connect(clientSide);
    return {
      client,
      close: async () => {
        await client.close().catch(() => {});
        await server.close().catch(() => {});
      },
    };
  }

  /** Signs in as `id` against this server, like a client would, and explains what went wrong. */
  async function test(id) {
    const conn = store.find(id);
    if (!conn) return { ok: false, message: "That connection no longer exists." };
    const lastFailure = conn.lastFailure;
    const recentFail = lastFailure && Date.now() - lastFailure.at < 10 * 60 * 1000 && lastFailure.at > (conn.lastUsedAt || 0) ? lastFailure : null;
    const seen = conn.lastUsedAt ? { lastUsedAt: conn.lastUsedAt, clientName: conn.clientName } : null;
    if (!settings.enabled) return { ok: false, seen, message: "AI Access is turned off. Turn it on above." };
    if (!httpServer) return { ok: false, seen, message: `The AI Access server isn't running${startError ? ` (${startError})` : ""}.` };
    if (conn.expired) return { ok: false, seen, message: "This connection has expired. Change its expiry to keep using it." };
    let secret;
    try {
      secret = store.reveal(id);
    } catch (error) {
      return { ok: false, seen, message: error.message };
    }
    try {
      const res = await fetch(url(), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${secret}`, "x-ope-self-test": "1" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "AI Access self-test", version: opts.version } },
        }),
      });
      const sid = res.headers.get("mcp-session-id");
      if (sid) {
        await fetch(url(), { method: "DELETE", headers: { authorization: `Bearer ${secret}`, "mcp-session-id": sid } }).catch(() => {});
      }
      if (!res.ok) return { ok: false, seen, message: `The server answered ${res.status}.` };
    } catch (error) {
      return { ok: false, seen, message: `Couldn't reach the server (${error?.message || error}).` };
    }
    if (recentFail) {
      const why = {
        "bad-secret": "the AI app is using an old secret. Paste the current one into it.",
        mismatch: "the AI app has a Client ID and secret from different connections.",
        expired: "the connection had expired.",
      }[recentFail.reason] || "its key was refused.";
      return { ok: false, seen, server: true, message: `The server works, but the AI app's last try failed: ${why}` };
    }
    if (!seen) return { ok: false, seen, server: true, message: "The server works. The AI app hasn't called in yet — restart it (fully quit and reopen), then ask it to use the PDF Editor." };
    return { ok: true, seen, server: true, message: `Working. Last used ${new Date(seen.lastUsedAt).toLocaleString()}${seen.clientName ? ` by ${seen.clientName}` : ""}.` };
  }

  /** Everything the "Connect an AI" wizard shows for one connection. */
  function setup(id) {
    const conn = store.find(id);
    if (!conn) throw new Error("That connection no longer exists.");
    const secret = store.reveal(id);
    const serverName = "kula";
    const env = { ELECTRON_RUN_AS_NODE: "1", OPE_CLIENT_ID: conn.clientId, OPE_SECRET: secret };
    const stdio = { command: opts.bridgeExe, args: [opts.bridgeScript], env };
    const httpCfg = { url: url(), headers: { Authorization: `Bearer ${secret}` } };
    const q = (s) => `"${String(s).replace(/"/g, '\\"')}"`;
    const cursorConfig = Buffer.from(JSON.stringify(httpCfg)).toString("base64");
    return {
      clientId: conn.clientId,
      secret,
      url: url(),
      stdio,
      claudeDesktopJson: JSON.stringify({ mcpServers: { [serverName]: stdio } }, null, 2),
      cursorDeepLink: `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(serverName)}&config=${encodeURIComponent(cursorConfig)}`,
      cursorJson: JSON.stringify({ mcpServers: { [serverName]: cursorServer(stdio) } }, null, 2),
      antigravityJson: JSON.stringify({ mcpServers: { [serverName]: antigravityServer(stdio) } }, null, 2),
      claudeCode: claudeCommandText(stdio),
      codexToml: codexTomlBlock(stdio),
      chatgptTunnel: [
        `$env:ELECTRON_RUN_AS_NODE = "1"`,
        `$env:OPE_CLIENT_ID = ${q(conn.clientId)}`,
        `$env:OPE_SECRET = ${q(secret)}`,
        `tunnel-client init --sample sample_mcp_stdio_local --profile pdf-editor --tunnel-id YOUR_TUNNEL_ID --mcp-command '"${opts.bridgeExe}" "${opts.bridgeScript}"'`,
        "tunnel-client run --profile pdf-editor",
      ].join("\n"),
    };
  }

  return {
    start,
    stop,
    status,
    update,
    setHomeRoots,
    getApprovalPolicy,
    setApprovalPolicy,
    test,
    setup,
    openInProcess,
    store,
    files,
    get settings() {
      return { ...settings };
    },
  };
}

module.exports = { createMcpHost, DEFAULT_PORT };
