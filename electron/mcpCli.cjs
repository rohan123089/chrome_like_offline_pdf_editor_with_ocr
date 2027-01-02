/**
 * Register Kula with Claude Code, Codex, Cursor, and Antigravity from inside the app.
 * Claude Code and Codex are added with their own CLIs (stdio, so they start Kula
 * when it is closed). Cursor and Antigravity have no add command, so their JSON configs
 * are updated in place.
 * Electron-free so tests can call it with a fake CLI.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SERVER = "kula";
const ONLINE_SERVER = "kula-online";
const RUN_TIMEOUT_MS = 25000;

function quoteArg(s) {
  return `"${String(s).replace(/"/g, '\\"')}"`;
}

function stdioEnv(stdio) {
  const env = stdio?.env || {};
  return {
    ELECTRON_RUN_AS_NODE: "1",
    OPE_CLIENT_ID: String(env.OPE_CLIENT_ID || ""),
    OPE_SECRET: String(env.OPE_SECRET || ""),
  };
}

/** Args for `claude mcp add`, with --transport after --env so the name is not read as another env pair. */
function claudeAddArgs(stdio) {
  const env = stdioEnv(stdio);
  return [
    "mcp",
    "add",
    "--scope",
    "user",
    "--env",
    `ELECTRON_RUN_AS_NODE=${env.ELECTRON_RUN_AS_NODE}`,
    "--env",
    `OPE_CLIENT_ID=${env.OPE_CLIENT_ID}`,
    "--env",
    `OPE_SECRET=${env.OPE_SECRET}`,
    "--transport",
    "stdio",
    SERVER,
    "--",
    stdio.command,
    ...(stdio.args || []),
  ];
}

function claudeRemoveArgs() {
  return ["mcp", "remove", SERVER, "--scope", "user"];
}

function codexAddArgs(stdio) {
  const env = stdioEnv(stdio);
  return [
    "mcp",
    "add",
    SERVER,
    "--env",
    `ELECTRON_RUN_AS_NODE=${env.ELECTRON_RUN_AS_NODE}`,
    "--env",
    `OPE_CLIENT_ID=${env.OPE_CLIENT_ID}`,
    "--env",
    `OPE_SECRET=${env.OPE_SECRET}`,
    "--",
    stdio.command,
    ...(stdio.args || []),
  ];
}

function codexRemoveArgs() {
  return ["mcp", "remove", SERVER];
}

function claudeCommandText(stdio) {
  const args = claudeAddArgs(stdio);
  const dash = args.indexOf("--");
  const shown = args.map((arg, i) => (i > dash || /[\s"]/.test(arg) ? quoteArg(arg) : arg));
  return `claude ${shown.join(" ")}`;
}

function redact(text, secret) {
  const raw = String(text || "");
  if (!secret) return raw;
  return raw.split(String(secret)).join("…");
}

function tomlString(s) {
  return JSON.stringify(String(s));
}

/** The `[mcp_servers.kula]` table Codex reads from ~/.codex/config.toml. */
function codexTomlBlock(stdio) {
  const env = stdioEnv(stdio);
  return [
    `[mcp_servers.${SERVER}]`,
    `command = ${tomlString(stdio.command)}`,
    `args = [${(stdio.args || []).map(tomlString).join(", ")}]`,
    `env = { ELECTRON_RUN_AS_NODE = ${tomlString(env.ELECTRON_RUN_AS_NODE)}, OPE_CLIENT_ID = ${tomlString(env.OPE_CLIENT_ID)}, OPE_SECRET = ${tomlString(env.OPE_SECRET)} }`,
  ].join("\n");
}

/** Replace one top-level TOML table, keeping every other line. */
function upsertTomlTable(text, header, body) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let skipping = false;
  for (const line of lines) {
    if (/^\s*\[/.test(line)) skipping = line.trim() === header;
    if (!skipping) out.push(line);
  }
  while (out.length && out[out.length - 1].trim() === "") out.pop();
  const block = `${header}\n${String(body || "").trim()}\n`;
  return `${out.length ? `${out.join("\n")}\n\n` : ""}${block}`;
}

function cursorServer(stdio) {
  const env = stdioEnv(stdio);
  return { command: stdio.command, args: [...(stdio.args || [])], env };
}

function antigravityServer(stdio) {
  const env = stdioEnv(stdio);
  return { command: stdio.command, args: [...(stdio.args || [])], env };
}

function antigravityOnlineServer(mcpUrl) {
  return { serverUrl: String(mcpUrl || "").trim() };
}

function mergeJsonMcp(text, serverKey, entry, label, fileName) {
  const raw = String(text || "").replace(/^\uFEFF/, "").trim();
  let doc = {};
  if (raw) {
    try {
      doc = JSON.parse(raw);
    } catch {
      return { text: "", error: `${label}'s ${fileName} isn't valid JSON, so Kula left it alone. Fix that file, or rename it, then click Add again.` };
    }
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return { text: "", error: `${label}'s ${fileName} isn't a JSON object, so Kula left it alone.` };
  }
  if (!doc.mcpServers || typeof doc.mcpServers !== "object" || Array.isArray(doc.mcpServers)) doc.mcpServers = {};
  doc.mcpServers[serverKey] = entry;
  return { text: `${JSON.stringify(doc, null, 2)}\n`, error: "" };
}

/**
 * Merge Kula into a Cursor mcp.json document. Refuses to touch a file that is not valid JSON.
 * @returns {{ text: string, error: string }}
 */
function mergeCursorMcp(text, stdio) {
  return mergeJsonMcp(text, SERVER, cursorServer(stdio), "Cursor", "mcp.json");
}

/**
 * Merge an entry into Antigravity's ~/.gemini/config/mcp_config.json. Refuses invalid JSON.
 * @returns {{ text: string, error: string }}
 */
function mergeAntigravityMcp(text, entry, serverKey = SERVER) {
  return mergeJsonMcp(text, serverKey, entry, "Antigravity", "mcp_config.json");
}

function antigravityConfigPath() {
  return path.join(os.homedir(), ".gemini", "config", "mcp_config.json");
}

function cliCandidates(kind) {
  const out = [];
  const envName = kind === "claude" ? process.env.OPE_CLAUDE_BIN : process.env.OPE_CODEX_BIN;
  if (envName) out.push(envName);
  const exe = process.platform === "win32" ? `${kind}.exe` : kind;
  out.push(path.join(os.homedir(), ".local", "bin", exe));
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    out.push(path.join(appData, "npm", `${kind}.cmd`));
    out.push(path.join(local, "Programs", "OpenAI", "Codex", "codex.exe"));
  } else {
    out.push(`/usr/local/bin/${kind}`, `/opt/homebrew/bin/${kind}`);
  }
  for (const dir of String(process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    out.push(path.join(dir, exe));
    if (process.platform === "win32") out.push(path.join(dir, `${kind}.cmd`));
  }
  return out;
}

function findCli(kind) {
  for (const file of cliCandidates(kind)) {
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {
      /* next */
    }
  }
  return "";
}

/** How to start `file`: test fakes (.cjs) run under this Node, .cmd through cmd. */
function launcher(file, args) {
  if (/\.(c?js|mjs)$/i.test(file)) return { cmd: process.execPath, args: [file, ...args], env: { ELECTRON_RUN_AS_NODE: "1" } };
  if (/\.cmd$/i.test(file)) return { cmd: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", file, ...args], env: {} };
  return { cmd: file, args, env: {} };
}

function runCli(file, args, { timeoutMs = RUN_TIMEOUT_MS, cwd = os.homedir() } = {}) {
  const l = launcher(file, args);
  return new Promise((resolve) => {
    let out = "";
    let settled = false;
    const child = spawn(l.cmd, l.args, { cwd, windowsHide: true, env: { ...process.env, ...l.env } });
    const take = (chunk) => {
      out += chunk;
      if (out.length > 8000) out = out.slice(-8000);
    };
    const finish = (code, extra = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, out: `${out}${extra}` });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(1, "\nTimed out waiting for the command.");
    }, timeoutMs);
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    child.on("error", (err) => finish(1, err.message));
    child.on("close", (code) => finish(code ?? 1));
  });
}

function clip(text, secret) {
  return redact(text, secret).replace(/\s+/g, " ").trim().slice(0, 500);
}

async function registerClaude(stdio, { bin = findCli("claude"), run = runCli } = {}) {
  if (!bin) return { ok: false, message: "Claude Code isn't installed on this computer. Install it, then click Add again." };
  await run(bin, claudeRemoveArgs());
  const added = await run(bin, claudeAddArgs(stdio));
  if (added.code !== 0) {
    const why = clip(added.out, stdioEnv(stdio).OPE_SECRET);
    return { ok: false, message: why ? `Claude Code didn't add Kula. ${why}` : "Claude Code didn't add Kula." };
  }
  return {
    ok: true,
    message: "Added. Claude Code can use Kula in every project. Ask it what PDF you have open. It starts Kula if this app is closed.",
  };
}

async function writeCodexFile(stdio, { configPath, readFile, writeFile }) {
  let existing = "";
  try {
    existing = await readFile(configPath);
  } catch (error) {
    if (error?.code !== "ENOENT") return { ok: false, message: `Couldn't read Codex config: ${error.message}` };
  }
  const header = `[mcp_servers.${SERVER}]`;
  const body = codexTomlBlock(stdio).split("\n").slice(1).join("\n");
  await writeFile(configPath, upsertTomlTable(existing, header, body));
  return {
    ok: true,
    message: "Added. Kula is in Codex's config. Restart Codex, then ask it what PDF you have open. Codex starts Kula if this app is closed.",
  };
}

async function registerCodex(stdio, opts = {}) {
  const bin = opts.bin !== undefined ? opts.bin : findCli("codex");
  const configPath = opts.configPath || path.join(os.homedir(), ".codex", "config.toml");
  const readFile = opts.readFile || ((p) => fs.promises.readFile(p, "utf8"));
  const writeFile = opts.writeFile || (async (p, text) => {
    await fs.promises.mkdir(path.dirname(p), { recursive: true });
    await fs.promises.writeFile(p, text, "utf8");
  });
  const fileOpts = { configPath, readFile, writeFile };
  if (!bin) return writeCodexFile(stdio, fileOpts);
  const run = opts.run || runCli;
  await run(bin, codexRemoveArgs());
  const added = await run(bin, codexAddArgs(stdio));
  if (added.code === 0) {
    return {
      ok: true,
      message: "Added. Restart Codex, then ask it what PDF you have open. Codex starts Kula if this app is closed.",
    };
  }
  const written = await writeCodexFile(stdio, fileOpts);
  if (!written.ok) {
    const why = clip(added.out, stdioEnv(stdio).OPE_SECRET);
    return { ok: false, message: why ? `Codex didn't add Kula. ${why}` : "Codex didn't add Kula." };
  }
  const why = clip(added.out, stdioEnv(stdio).OPE_SECRET);
  return {
    ok: true,
    message: why
      ? `Codex's command didn't finish (${why}). Kula wrote the config instead. Restart Codex.`
      : "Codex's command didn't finish. Kula wrote the config instead. Restart Codex.",
  };
}

async function registerCursor(stdio, opts = {}) {
  const configPath = opts.configPath || path.join(os.homedir(), ".cursor", "mcp.json");
  const readFile = opts.readFile || ((p) => fs.promises.readFile(p, "utf8"));
  const writeFile = opts.writeFile || (async (p, text) => {
    await fs.promises.mkdir(path.dirname(p), { recursive: true });
    await fs.promises.writeFile(p, text, "utf8");
  });
  let existing = "";
  try {
    existing = await readFile(configPath);
  } catch (error) {
    if (error?.code !== "ENOENT") return { ok: false, message: `Couldn't read Cursor's config: ${error.message}` };
  }
  const merged = mergeCursorMcp(existing, stdio);
  if (merged.error) return { ok: false, message: merged.error };
  await writeFile(configPath, merged.text);
  return { ok: true, message: "Added. Quit Cursor completely and open it again, then ask it what PDF you have open." };
}

async function writeAntigravityEntry(entry, serverKey, okMessage, opts = {}) {
  const configPath = opts.configPath || antigravityConfigPath();
  const readFile = opts.readFile || ((p) => fs.promises.readFile(p, "utf8"));
  const writeFile = opts.writeFile || (async (p, text) => {
    await fs.promises.mkdir(path.dirname(p), { recursive: true });
    await fs.promises.writeFile(p, text, "utf8");
  });
  let existing = "";
  try {
    existing = await readFile(configPath);
  } catch (error) {
    if (error?.code !== "ENOENT") return { ok: false, message: `Couldn't read Antigravity's config: ${error.message}` };
  }
  const merged = mergeAntigravityMcp(existing, entry, serverKey);
  if (merged.error) return { ok: false, message: merged.error };
  await writeFile(configPath, merged.text);
  return { ok: true, configPath, message: okMessage };
}

async function registerAntigravity(stdio, opts = {}) {
  return writeAntigravityEntry(
    antigravityServer(stdio),
    SERVER,
    "Added to Antigravity (~/.gemini/config/mcp_config.json). Refresh MCP Servers in Antigravity (or restart it), then ask what PDF you have open.",
    opts,
  );
}

async function registerAntigravityOnline(mcpUrl, opts = {}) {
  const url = String(mcpUrl || "").trim();
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, message: "The online copy URL isn't valid yet. Set up your online copy first." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, message: "Antigravity requires an https:// URL for remote MCP servers." };
  }
  return writeAntigravityEntry(
    antigravityOnlineServer(parsed.toString()),
    ONLINE_SERVER,
    "Added kula-online to Antigravity (~/.gemini/config/mcp_config.json). Open Antigravity → Customizations → MCP Servers, click Authenticate on kula-online, and enter your Kula passphrase.",
    opts,
  );
}

function registerAgent(target, stdio, opts) {
  if (target === "claude-cli") return registerClaude(stdio, opts);
  if (target === "codex-cli") return registerCodex(stdio, opts);
  if (target === "cursor-file") return registerCursor(stdio, opts);
  if (target === "antigravity-file") return registerAntigravity(stdio, opts);
  return Promise.resolve({ ok: false, message: `Unknown setup "${target}".` });
}

module.exports = {
  SERVER,
  ONLINE_SERVER,
  claudeAddArgs,
  claudeRemoveArgs,
  claudeCommandText,
  codexAddArgs,
  codexRemoveArgs,
  codexTomlBlock,
  upsertTomlTable,
  mergeCursorMcp,
  mergeAntigravityMcp,
  cursorServer,
  antigravityServer,
  antigravityOnlineServer,
  antigravityConfigPath,
  findCli,
  redact,
  runCli,
  registerClaude,
  registerCodex,
  registerCursor,
  registerAntigravity,
  registerAntigravityOnline,
  registerAgent,
};
