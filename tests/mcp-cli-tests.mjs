/**
 * Registering Kula with Claude Code, Codex, and Cursor from inside the app.
 * Run: node tests/mcp-cli-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fixtures", "fake-mcp-cli.cjs");
const {
  claudeAddArgs,
  claudeCommandText,
  codexTomlBlock,
  upsertTomlTable,
  mergeCursorMcp,
  mergeAntigravityMcp,
  redact,
  registerClaude,
  registerCodex,
  registerCursor,
  registerAntigravity,
  registerAntigravityOnline,
} = requireCjs("../electron/mcpCli.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("mcp-cli");

const stdio = {
  command: "C:\\Program Files\\Kula\\Kula.exe",
  args: ["C:\\Program Files\\Kula\\resources\\mcp\\stdio-bridge.cjs"],
  env: { ELECTRON_RUN_AS_NODE: "1", OPE_CLIENT_ID: "ope_cid_abc123", OPE_SECRET: "ope_sk_abc123_supersecretvalue0001" },
};

function callsFrom(logFile) {
  return fs
    .readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

await test("claude add args put --transport between the env pairs and the server name", () => {
  const args = claudeAddArgs(stdio);
  assertEq(args[0], "mcp");
  assertEq(args[1], "add");
  assert(args.includes("--scope") && args[args.indexOf("--scope") + 1] === "user", args.join(" "));
  const nameAt = args.indexOf("kula");
  const transportAt = args.indexOf("--transport");
  assert(transportAt >= 0 && transportAt < nameAt, "transport before name");
  assertEq(args[transportAt + 1], "stdio");
  assertEq(args[nameAt + 1], "--");
  assertEq(args[nameAt + 2], stdio.command);
  assert(args.some((a) => a.includes(stdio.env.OPE_SECRET)), "secret is passed to the CLI");
  const shown = claudeCommandText(stdio);
  assert(shown.startsWith("claude mcp add --scope user "), shown);
  assert(shown.includes('"C:\\Program Files\\Kula\\Kula.exe"'), shown);
});

await test("redact strips the secret from command output", () => {
  assertEq(redact(`failed token ${stdio.env.OPE_SECRET} again`, stdio.env.OPE_SECRET), "failed token … again");
});

await test("claude registration removes the old user entry, then adds, and hides the secret", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-mcp-"));
  const log = path.join(dir, "log.txt");
  process.env.FAKE_MCP_LOG = log;
  process.env.FAKE_MCP_REMOVE_CODE = "1";
  process.env.FAKE_MCP_ADD_CODE = "0";
  try {
    const res = await registerClaude(stdio, { bin: FAKE });
    assert(res.ok, res.message);
    assert(!res.message.includes(stdio.env.OPE_SECRET), res.message);
    const calls = callsFrom(log);
    assertEq(calls.length, 2);
    assertEq(calls[0][1], "remove");
    assert(calls[0].includes("--scope") && calls[0].includes("user"), JSON.stringify(calls[0]));
    assertEq(calls[1][1], "add");
    assertEq(calls[1][calls[1].length - 1], stdio.args[0]);
  } finally {
    delete process.env.FAKE_MCP_LOG;
    delete process.env.FAKE_MCP_REMOVE_CODE;
    delete process.env.FAKE_MCP_ADD_CODE;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test("claude registration reports a failed add without the secret", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-mcp-"));
  process.env.FAKE_MCP_LOG = path.join(dir, "log.txt");
  process.env.FAKE_MCP_ADD_CODE = "1";
  try {
    const res = await registerClaude(stdio, { bin: FAKE });
    assert(!res.ok, res.message);
    assert(res.message.includes("didn't add Kula"), res.message);
    assert(!res.message.includes(stdio.env.OPE_SECRET), res.message);
  } finally {
    delete process.env.FAKE_MCP_LOG;
    delete process.env.FAKE_MCP_ADD_CODE;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test("missing Claude CLI is a plain message", async () => {
  const res = await registerClaude(stdio, { bin: "" });
  assert(!res.ok && /isn't installed/.test(res.message), res.message);
});

await test("codex toml table is replaced and other tables stay", () => {
  const before = ["model = \"gpt-5\"", "", "[mcp_servers.other]", "command = \"echo\"", "", "[mcp_servers.kula]", "command = \"old\"", "args = []", "", "[projects]", "trust = true", ""].join("\n");
  const block = codexTomlBlock(stdio);
  const header = "[mcp_servers.kula]";
  const next = upsertTomlTable(before, header, block.split("\n").slice(1).join("\n"));
  assert(next.includes("[mcp_servers.other]"), next);
  assert(next.includes("[projects]"), next);
  assert(!next.includes("command = \"old\""), next);
  assert(next.includes(stdio.env.OPE_SECRET), "new secret written");
  assertEq(next.match(/\[mcp_servers\.kula\]/g).length, 1);
});

await test("codex falls back to writing config.toml when the CLI add fails", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-codex-"));
  const configPath = path.join(dir, "config.toml");
  fs.writeFileSync(configPath, "model = \"x\"\n");
  process.env.FAKE_MCP_ADD_CODE = "1";
  process.env.FAKE_MCP_LOG = path.join(dir, "log.txt");
  try {
    const res = await registerCodex(stdio, {
      bin: FAKE,
      configPath,
      readFile: (p) => fs.promises.readFile(p, "utf8"),
      writeFile: (p, text) => fs.promises.writeFile(p, text, "utf8"),
    });
    assert(res.ok, res.message);
    assert(!res.message.includes(stdio.env.OPE_SECRET), res.message);
    const written = fs.readFileSync(configPath, "utf8");
    assert(written.includes("model = \"x\""), written);
    assert(written.includes("[mcp_servers.kula]"), written);
    assert(written.includes("Kula.exe") && written.includes("stdio-bridge.cjs"), written);
  } finally {
    delete process.env.FAKE_MCP_ADD_CODE;
    delete process.env.FAKE_MCP_LOG;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test("codex writes config.toml when no CLI is installed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-codex-"));
  const configPath = path.join(dir, "config.toml");
  try {
    const res = await registerCodex(stdio, {
      bin: "",
      configPath,
      readFile: (p) => fs.promises.readFile(p, "utf8"),
      writeFile: async (p, text) => {
        await fs.promises.mkdir(path.dirname(p), { recursive: true });
        await fs.promises.writeFile(p, text, "utf8");
      },
    });
    assert(res.ok, res.message);
    assert(fs.readFileSync(configPath, "utf8").includes("[mcp_servers.kula]"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test("cursor mcp.json keeps other servers and replaces kula", async () => {
  const existing = JSON.stringify({ mcpServers: { other: { url: "http://127.0.0.1:9" }, kula: { url: "old" } } }, null, 2);
  const merged = mergeCursorMcp(existing, stdio);
  assertEq(merged.error, "");
  const doc = JSON.parse(merged.text);
  assertEq(doc.mcpServers.other.url, "http://127.0.0.1:9");
  assertEq(doc.mcpServers.kula.command, stdio.command);
  assertEq(doc.mcpServers.kula.env.OPE_SECRET, stdio.env.OPE_SECRET);
  const bad = mergeCursorMcp("{", stdio);
  assert(bad.error && !bad.text, bad.error);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-cursor-"));
  const configPath = path.join(dir, "mcp.json");
  fs.writeFileSync(configPath, "{ not json");
  try {
    const refused = await registerCursor(stdio, {
      configPath,
      readFile: (p) => fs.promises.readFile(p, "utf8"),
      writeFile: (p, text) => fs.promises.writeFile(p, text, "utf8"),
    });
    assert(!refused.ok, refused.message);
    assertEq(fs.readFileSync(configPath, "utf8"), "{ not json");
    fs.writeFileSync(configPath, existing);
    const ok = await registerCursor(stdio, {
      configPath,
      readFile: (p) => fs.promises.readFile(p, "utf8"),
      writeFile: (p, text) => fs.promises.writeFile(p, text, "utf8"),
    });
    assert(ok.ok, ok.message);
    assertEq(JSON.parse(fs.readFileSync(configPath, "utf8")).mcpServers.kula.args[0], stdio.args[0]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test("antigravity mcp_config.json keeps other servers, adds local kula and online kula-online separately", async () => {
  const existing = JSON.stringify({ mcpServers: { other: { url: "https://example.com/mcp" } } }, null, 2);
  const bad = mergeAntigravityMcp("{", stdio);
  assert(bad.error && !bad.text, bad.error);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-ag-"));
  const configPath = path.join(dir, "mcp_config.json");
  const io = {
    configPath,
    readFile: (p) => fs.promises.readFile(p, "utf8"),
    writeFile: async (p, text) => {
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      await fs.promises.writeFile(p, text, "utf8");
    },
  };
  try {
    fs.writeFileSync(configPath, "{ not json");
    const refused = await registerAntigravity(stdio, io);
    assert(!refused.ok, refused.message);
    assertEq(fs.readFileSync(configPath, "utf8"), "{ not json");

    fs.writeFileSync(configPath, existing);
    const localOk = await registerAntigravity(stdio, io);
    assert(localOk.ok, localOk.message);

    const badUrl = await registerAntigravityOnline("http://insecure.example/mcp", io);
    assert(!badUrl.ok, badUrl.message);

    const onlineOk = await registerAntigravityOnline("https://kula-mcp-abc.example.workers.dev/mcp", io);
    assert(onlineOk.ok, onlineOk.message);

    const doc = JSON.parse(fs.readFileSync(configPath, "utf8"));
    assertEq(doc.mcpServers.other.url, "https://example.com/mcp");
    assertEq(doc.mcpServers.kula.command, stdio.command);
    assertEq(doc.mcpServers.kula.env.OPE_SECRET, stdio.env.OPE_SECRET);
    assertEq(doc.mcpServers["kula-online"].serverUrl, "https://kula-mcp-abc.example.workers.dev/mcp");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

finish();
