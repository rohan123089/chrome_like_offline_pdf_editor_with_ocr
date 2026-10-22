#!/usr/bin/env node
/**
 * The packaged app, the way Claude Desktop / Codex start it: the AI app runs the bridge with the
 * app's own exe (ELECTRON_RUN_AS_NODE=1); the editor isn't running, so the bridge starts it in the
 * background and the first request is answered once it's ready.
 * Uses its own profile (OPE_E2E_USER_DATA), so a copy of the app already open is untouched.
 * Run after `npm run build:app`: node tests/packaged-ai-access-autolaunch.cjs
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createConnectionStore } = require("../electron/mcpConnections.cjs");

const ROOT = path.join(__dirname, "..");
const EXE = path.join(ROOT, "dist", "win-unpacked", "Offline PDF Editor.exe");
const BRIDGE = path.join(ROOT, "dist", "win-unpacked", "resources", "app.asar.unpacked", "mcp", "stdio-bridge.cjs");

async function main() {
  if (!fs.existsSync(EXE) || !fs.existsSync(BRIDGE)) {
    console.log("No packaged build (run npm run build:app).");
    process.exitCode = 1;
    return;
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ope-autolaunch-"));
  fs.writeFileSync(path.join(profile, "mcp-settings.json"), JSON.stringify({ enabled: true, port: 47941, extraRoots: [] }));
  const store = createConnectionStore({ file: path.join(profile, "mcp-connections.json") });
  const conn = store.create({ name: "Autolaunch check" });
  store.flush();

  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1", OPE_USER_DATA: profile, OPE_E2E_USER_DATA: profile, OPE_CLIENT_ID: conn.clientId, OPE_SECRET: conn.secret, OPE_EXE: EXE };
  const started = Date.now();
  const child = spawn(EXE, [BRIDGE], { env, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (err += c));
  const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
  const reply = async (id, until) => {
    while (Date.now() < until) {
      const line = out.split("\n").find((l) => l.includes(`"id":${id}`));
      if (line) return JSON.parse(line);
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  };
  let failed = 0;
  try {
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "autolaunch-check", version: "1" } } });
    const init = await reply(1, Date.now() + 90000);
    const okInit = Boolean(init?.result?.serverInfo);
    console.log(`${okInit ? "  ✔" : "  ✖"} the bridge started the app and connected (${Date.now() - started} ms)${okInit ? "" : ` — ${JSON.stringify(init)} ${err}`}`);
    if (!okInit) failed += 1;
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "editor_status", arguments: {} } });
    const st = await reply(2, Date.now() + 30000);
    const text = st?.result?.content?.[0]?.text || "";
    const okStatus = Boolean(text) && !st.result.isError && "activePdf" in JSON.parse(text);
    console.log(`${okStatus ? "  ✔" : "  ✖"} the background window answers editor_status${okStatus ? "" : ` — ${JSON.stringify(st)}`}`);
    if (!okStatus) failed += 1;
  } finally {
    child.stdin.end();
    await new Promise((r) => setTimeout(r, 1500));
    let pid = 0;
    try {
      pid = JSON.parse(fs.readFileSync(path.join(profile, "mcp.json"), "utf8")).pid;
    } catch {
      /* never started */
    }
    if (pid) {
      try {
        execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
      } catch {
        /* already gone */
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch {
      /* locked briefly on Windows */
    }
  }
  console.log(`\n═══ packaged-ai-access-autolaunch: ${2 - failed} passed, ${failed} failed ═══`);
  process.exitCode = failed ? 1 : 0;
}

main();
