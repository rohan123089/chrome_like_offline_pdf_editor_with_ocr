/**
 * Agent engines (electron/agentHost.cjs): Ollama tool loop against a fake Ollama and the real
 * in-process MCP tool layer, and the Claude / Cursor / Codex CLI runners against a fake CLI.
 * Run: node tests/agent-host-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const FAKE = path.join(HERE, "fixtures", "fake-agent-cli.cjs");
const { createAgentHost, isChatModel, pickChatModel, slimToolList, parseToolCallText, invalidPathArg, parseClaudeAgentLine, parseCursorAgentLine, parseCodexLine, planFromToolResultText, MODE_PERMISSIONS } = requireCjs("../electron/agentHost.cjs");
const { createMcpHost } = requireCjs("../electron/mcpServer.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("agent-host");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-host-"));
const vault = path.join(tmp, "vault");
fs.mkdirSync(vault, { recursive: true });
fs.writeFileSync(path.join(vault, "Adrenal.md"), "# Adrenal\nCortisol notes.\n");

const { createHostTools: createHostToolsFor0 } = requireCjs("../electron/agentHost.cjs");
const createHostToolsFor = (opened) => createHostToolsFor0(opened.client);

// ---------- fake Ollama ----------

/** script(body, n) → { content?, tool_calls? } for the n-th /api/chat call. */
function fakeOllama(script, tagNames = ["qwen3:8b", "llama3.1"]) {
  const seen = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/api/version") return res.end(JSON.stringify({ version: "0.0.0" }));
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: tagNames.map((name) => ({ name })) }));
    if (req.url === "/api/chat" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw);
        seen.push(body);
        const out = script(body, seen.length);
        if (out.status) {
          res.writeHead(out.status, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: out.error }));
        }
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        const text = out.content || "";
        if (out.thinking) res.write(`${JSON.stringify({ message: { role: "assistant", content: "", thinking: out.thinking }, done: false })}\n`);
        for (const piece of text.match(/.{1,6}/gs) || []) res.write(`${JSON.stringify({ message: { role: "assistant", content: piece }, done: false })}\n`);
        res.write(`${JSON.stringify({ message: { role: "assistant", content: "", tool_calls: out.tool_calls }, done: true, load_duration: 2e9, prompt_eval_count: 321, prompt_eval_duration: 4e9, eval_count: 40, eval_duration: 2e9, total_duration: 8e9 })}\n`);
        res.end();
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}

const noOllamaCheck = { ensureOllama: async () => ({ running: true, started: false, installed: true }), findOllama: () => ({ file: "ollama" }) };

// ---------- real MCP host (never started on HTTP unless a test enables it) ----------

const userData = path.join(tmp, "userData");
const rendererCalls = [];
const mcp = createMcpHost({
  userDataDir: userData,
  exePath: "",
  version: "9.9.9",
  bridgeScript: path.join(ROOT, "mcp", "stdio-bridge.cjs"),
  bridgeExe: process.execPath,
  renderer: async (method, params) => {
    rendererCalls.push({ method, params });
    if (method === "status") return { activePdf: null, tabs: [], notes: [] };
    throw new Error(`fake editor: ${method}`);
  },
});
mcp.setHomeRoots([vault]);

const registerCalls = [];
const fakeRegister = async (target, stdio) => {
  registerCalls.push({ target, stdio });
  return { ok: true, message: `registered ${target}` };
};
const cliDeps = (style, mode, extra = {}) => ({
  getHost: () => mcp,
  userDataDir: userData,
  defaultWorkspace: path.join(tmp, "workspace"),
  registerAgent: fakeRegister,
  findClaude: () => FAKE,
  findCursorAgent: () => FAKE,
  findCodex: () => FAKE,
  findCursorApp: () => "",
  claudeSignedIn: async () => process.env.FAKE_AGENT_SIGNED_IN !== "0",
  ...extra,
});
function withFake(style, mode, fn) {
  return async () => {
    const prev = { s: process.env.FAKE_AGENT_STYLE, m: process.env.FAKE_AGENT_MODE };
    process.env.FAKE_AGENT_STYLE = style;
    process.env.FAKE_AGENT_MODE = mode;
    try {
      await fn();
    } finally {
      process.env.FAKE_AGENT_STYLE = prev.s ?? "";
      process.env.FAKE_AGENT_MODE = prev.m ?? "";
      delete process.env.FAKE_AGENT_SIGNED_IN;
    }
  };
}

// ---------- parsers ----------

await test("parsers: claude line shapes", () => {
  assertEq(parseClaudeAgentLine(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "hi" } } }))[0].delta, "hi");
  const tool = parseClaudeAgentLine(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "mcp__kula__md_read", input: { path: "x" } }] } }))[0].tool;
  assertEq(tool.name, "md_read");
  assertEq(tool.input.path, "x");
  const res = parseClaudeAgentLine(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", is_error: true, content: "boom" }] } }))[0].toolResult;
  assertEq(res.ok, false);
  assertEq(parseClaudeAgentLine("not json").length, 0);
  const done = parseClaudeAgentLine(JSON.stringify({ type: "result", subtype: "success", result: "ok", total_cost_usd: 0.01, duration_ms: 2000, usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 90 } }));
  assertEq(done.find((r) => r.usage).usage.inputTokens, 100);
  assertEq(parseCodexLine(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 7, output_tokens: 3 } }))[0].usage.outputTokens, 3);
  assert(parseClaudeAgentLine(JSON.stringify({ type: "result", subtype: "success", result: "done", session_id: "s" })).some((r) => r.final === "done"));
});

await test("planFromToolResultText: dryRun batch becomes a Confirm plan", () => {
  const plan = planFromToolResultText(JSON.stringify({ dryRun: true, changed: true, batchId: "abc123", path: "Notes/A.md", diff: "+ hi\n" }));
  assertEq(plan.type, "plan");
  assertEq(plan.batchId, "abc123");
  assert(plan.steps[0].includes("A.md"));
  assertEq(planFromToolResultText(JSON.stringify({ dryRun: true, changed: false, batchId: "x" })), null);
  assertEq(planFromToolResultText("not json"), null);
});

await test("parsers: cursor and codex line shapes", () => {
  const started = parseCursorAgentLine(JSON.stringify({ type: "tool_call", subtype: "started", call_id: "c", tool_call: { mcpToolCall: { args: { name: "md_find_files", args: { query: "a" } } } } }))[0].tool;
  assertEq(started.name, "md_find_files");
  assert(parseCursorAgentLine(JSON.stringify({ type: "result", is_error: true, result: "bad" })).some((r) => r.error === "bad"));
  assertEq(parseCodexLine(JSON.stringify({ type: "thread.started", thread_id: "t" }))[0].session, "t");
  assertEq(parseCodexLine(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "yo" } }))[0].message, "yo");
  assertEq(parseCodexLine(JSON.stringify({ type: "item.started", item: { id: "i", type: "mcp_tool_call", tool: "md_read" } }))[0].tool.name, "md_read");
});

// ---------- Ollama ----------

await test("ollama: tool loop calls an injected tools.invoke and streams the final answer", async () => {
  const fake = await fakeOllama((body, n) =>
    n === 1
      ? { content: "", tool_calls: [{ function: { name: "md_read", arguments: { path: "Adrenal.md" } } }] }
      : { content: "Cortisol is in the notes." },
  );
  try {
    const invoked = [];
    const tools = {
      list: async () => [{ name: "md_read", description: "Read a note", inputSchema: { type: "object", properties: { path: { type: "string" } } } }],
      invoke: async (name, args) => {
        invoked.push({ name, args });
        return { text: "# Adrenal\nCortisol notes.", isError: false };
      },
    };
    const events = [];
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "What does Adrenal say?", tools, onEvent: (e) => events.push(e), system: "SYS" });
    assertEq(out.text, "Cortisol is in the notes.");
    assertEq(out.model, "qwen3:8b", "first installed model is the default");
    assertEq(invoked.length, 1);
    assertEq(invoked[0].args.path, "Adrenal.md");
    assertEq(fake.seen[0].tools[0].function.name, "md_read");
    assertEq(fake.seen[0].messages[0].content, "SYS");
    const second = fake.seen[1].messages;
    assertEq(second.at(-1).role, "tool");
    assertEq(second.at(-1).tool_name, "md_read");
    assert(second.at(-1).content.includes("Cortisol"), "tool result fed back");
    assert(events.some((e) => e.type === "tool" && e.name === "md_read"));
    assert(events.some((e) => e.type === "tool-result" && e.ok));
    assertEq(events.filter((e) => e.type === "delta").map((e) => e.text).join(""), "Cortisol is in the notes.");
    assertEq(out.messages.at(-1).content, "Cortisol is in the notes.");
  } finally {
    fake.server.close();
  }
});

await test("ollama: unknown tool, bad arguments and tool errors go back to the model, not out as a crash", async () => {
  const fake = await fakeOllama((body, n) =>
    n === 1
      ? { tool_calls: [{ function: { name: "nope", arguments: {} } }, { function: { name: "boom", arguments: "{\"a\":1}" } }] }
      : { content: "ok" },
  );
  try {
    const tools = {
      list: async () => [{ name: "boom", description: "", inputSchema: { type: "object", properties: {} } }],
      invoke: async () => {
        throw new Error("kaput");
      },
    };
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "go", model: "llama3.1", tools, system: "" });
    assertEq(out.text, "ok");
    const toolMsgs = fake.seen[1].messages.filter((m) => m.role === "tool");
    assert(toolMsgs[0].content.includes("[not_found]"), toolMsgs[0].content);
    assert(toolMsgs[1].content.includes("kaput"), toolMsgs[1].content);
    assertEq(fake.seen[0].model, "llama3.1");
    assertEq(fake.seen[0].messages[0].role, "user", "empty system prompt is left out");
  } finally {
    fake.server.close();
  }
});

await test("ollama: stops after maxSteps, and a model without tool support gets a clear message", async () => {
  const loop = await fakeOllama(() => ({ tool_calls: [{ function: { name: "t", arguments: {} } }] }));
  try {
    const tools = { list: async () => [{ name: "t", description: "", inputSchema: { type: "object", properties: {} } }], invoke: async () => ({ text: "x" }) };
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: loop.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "go", tools, maxSteps: 3, system: "" });
    assertEq(out.truncated, true);
    assertEq(loop.seen.length, 3);
  } finally {
    loop.server.close();
  }
  const bad = await fakeOllama(() => ({ status: 400, error: "registry.ollama.ai/library/gemma does not support tools" }));
  try {
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: bad.url });
    let msg = "";
    await agent.runOllamaAgentTurn({ prompt: "go", model: "gemma", tools: { list: async () => [], invoke: async () => ({}) }, system: "" }).catch((e) => (msg = e.message));
    assert(/can't use tools/.test(msg), msg);
  } finally {
    bad.server.close();
  }
});

await test("ollama: not installed / not running is an error that says so; Stop aborts", async () => {
  const agent = createAgentHost({ ensureOllama: async () => ({ running: false, installed: false }), findOllama: () => null });
  let msg = "";
  await agent.runOllamaAgentTurn({ prompt: "hi", tools: { list: async () => [], invoke: async () => ({}) } }).catch((e) => (msg = e.message));
  assert(/isn't installed/.test(msg), msg);

  const fake = await fakeOllama(() => ({ content: "never" }));
  try {
    const controller = new AbortController();
    controller.abort();
    const live = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    let name = "";
    await live.runOllamaAgentTurn({ prompt: "hi", tools: { list: async () => [], invoke: async () => ({}) }, signal: controller.signal, system: "" }).catch((e) => (name = e.name));
    assertEq(name, "AbortError");
  } finally {
    fake.server.close();
  }
});

await test("ollama + real MCP tool layer: lists Kula's tools and calls one in-process, honoring read mode", async () => {
  const fake = await fakeOllama((body, n) => {
    if (n === 1) return { tool_calls: [{ function: { name: "md_find_files", arguments: { query: "adrenal" } } }] };
    if (n === 2) return { tool_calls: [{ function: { name: "md_append", arguments: { path: path.join(vault, "Adrenal.md"), text: "\nsneaky" } } }] };
    return { content: "done" };
  });
  try {
    const events = [];
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url, getHost: () => mcp });
    const out = await agent.runOllamaAgentTurn({ prompt: "find adrenal", model: "qwen3:8b", onEvent: (e) => events.push(e), mode: "read" });
    assertEq(out.text, "done");
    const names = fake.seen[0].tools.map((t) => t.function.name);
    assert(names.includes("md_find_files") && names.includes("md_read") && names.includes("pdf_read_text"), `tools: ${names.length}`);
    assert(fake.seen[0].messages[0].content.includes("Read-only"), "system prompt carries the mode");
    const found = fake.seen[1].messages.at(-1).content;
    assert(found.includes("Adrenal"), `md_find_files result: ${found}`);
    const results = events.filter((e) => e.type === "tool-result");
    assertEq(results[0].ok, true);
    assertEq(results[1].ok, false, "write is refused in read mode");
    assert(/permission|Write|can't do that/i.test(fake.seen[2].messages.at(-1).content), fake.seen[2].messages.at(-1).content);
    assert(!fs.readFileSync(path.join(vault, "Adrenal.md"), "utf8").includes("sneaky"), "note untouched");
    const conn = mcp.store.list().find((c) => c.app === "agent");
    assertEq(conn.name, "Kula Agent");
    assertEq(conn.permissions.write, false);
    assertEq(JSON.stringify(MODE_PERMISSIONS.edit), JSON.stringify({ read: true, write: true, annotate: true, images: true }));
  } finally {
    fake.server.close();
  }
});

await test("ollama + real MCP tool layer: edit mode allows a write", async () => {
  const fake = await fakeOllama((body, n) =>
    n === 1 ? { tool_calls: [{ function: { name: "md_append", arguments: { path: path.join(vault, "Adrenal.md"), text: "\nAdded by agent." } } }] } : { content: "appended" },
  );
  try {
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url, getHost: () => mcp });
    const out = await agent.runOllamaAgentTurn({ prompt: "append", model: "qwen3:8b", mode: "edit" });
    assertEq(out.text, "appended");
    assert(fs.readFileSync(path.join(vault, "Adrenal.md"), "utf8").includes("Added by agent."), "note changed");
    assertEq(mcp.store.list().find((c) => c.app === "agent").permissions.write, true);
  } finally {
    fake.server.close();
  }
});

// ---------- detect ----------

await test("detect: reports ollama models, claude sign-in, cursor agent/app and codex", async () => {
  const fake = await fakeOllama(() => ({}));
  try {
    process.env.FAKE_AGENT_STYLE = "claude";
    const agent = createAgentHost(cliDeps("claude", "ok", { ...noOllamaCheck, ollamaUrl: fake.url, findCursorAgent: () => "", findCursorApp: () => "C:\\x\\Cursor.exe" }));
    const d = await agent.detect();
    assertEq(d.ollama.running, true);
    assertEq(d.ollama.models.length, 2);
    assertEq(d.claude.found, true);
    assertEq(d.claude.signedIn, true);
    assert(d.claude.version.includes("1.2.3"), d.claude.version);
    assertEq(d.cursor.agent.found, false);
    assertEq(d.cursor.app.found, true);
    assertEq(d.codex.found, true);
  } finally {
    fake.server.close();
  }
  const none = createAgentHost({ findOllama: () => null, ollamaUrl: "http://127.0.0.1:1", findClaude: () => "", findCursorAgent: () => "", findCodex: () => "", findCursorApp: () => "" });
  const d = await none.detect();
  assertEq(d.ollama.running, false);
  assertEq(d.ollama.installed, false);
  assertEq(d.claude.found, false);
  assertEq(d.claude.signedIn, null);
  assertEq(d.codex.found, false);
});

// ---------- Claude / Cursor / Codex ----------

await test("claude: registers once, runs with tools/MCP on, resumes sessions, streams tool events", withFake("claude", "ok", async () => {
  registerCalls.length = 0;
  const agent = createAgentHost(cliDeps());
  const events = [];
  const out = await agent.runClaudeAgentTurn({ prompt: "hello kula", mode: "read", onEvent: (e) => events.push(e) });
  assertEq(out.text, "Echo: hello kula");
  assertEq(out.sessionId, "sess-claude-1");
  assert(events.some((e) => e.type === "tool" && e.name === "editor_status"));
  assert(events.some((e) => e.type === "tool-result" && e.ok));
  assertEq(events.filter((e) => e.type === "delta").map((e) => e.text).join(""), "Echo: hello kula");
  assertEq(registerCalls.filter((c) => c.target === "claude-cli").length, 1);
  await agent.runClaudeAgentTurn({ prompt: "again", mode: "read" });
  assertEq(registerCalls.filter((c) => c.target === "claude-cli").length, 1, "second run doesn't re-register");
  assert(registerCalls[0].stdio.env.OPE_CLIENT_ID, "agent connection credentials passed to the CLI setup");
  const state = JSON.parse(fs.readFileSync(path.join(userData, "agent-host.json"), "utf8"));
  assert(state.registered["claude-cli"], "remembered on disk");
  await mcp.stop();
}));

await test("claude: arguments keep tools/MCP on (not the tools-off one-shot) and never touch OAuth", withFake("claude", "args", async () => {
  const agent = createAgentHost(cliDeps());
  const out = await agent.runClaudeAgentTurn({ prompt: "x", mode: "edit", sessionId: "abc-1", model: "sonnet" });
  const seen = JSON.parse(out.text);
  const a = seen.args;
  assert(a.includes("-p") && a.includes("stream-json"));
  assert(!a.includes("--strict-mcp-config"), "kula MCP server is allowed to load");
  assert(!a.includes("--no-session-persistence"), "sessions persist so a chat can resume");
  assertEq(a[a.indexOf("--allowedTools") + 1], "mcp__kula");
  assertEq(a[a.indexOf("--resume") + 1], "abc-1");
  assertEq(a[a.indexOf("--model") + 1], "sonnet");
  assertEq(seen.stdin, "x");
  assertEq(seen.cwd.toLowerCase(), fs.realpathSync(path.join(tmp, "workspace")).toLowerCase());
  assertEq(mcp.store.list().find((c) => c.app === "agent").permissions.write, true, "edit mode");
  await mcp.stop();
}));

await test("claude: not signed in → clear error, nothing registered or spawned", withFake("claude", "ok", async () => {
  process.env.FAKE_AGENT_SIGNED_IN = "0";
  registerCalls.length = 0;
  const agent = createAgentHost(cliDeps({}, {}, {}));
  let msg = "";
  await agent.runClaudeAgentTurn({ prompt: "hi" }).catch((e) => (msg = e.message));
  assert(/isn't signed in/.test(msg), msg);
  assertEq(registerCalls.length, 0);
}));

await test("claude: CLI failure becomes a readable error", withFake("claude", "error", async () => {
  const agent = createAgentHost(cliDeps());
  let msg = "";
  await agent.runClaudeAgentTurn({ prompt: "hi" }).catch((e) => (msg = e.message));
  assert(/isn't signed in/.test(msg), msg);
  await mcp.stop();
}));

await test("claude: Stop kills the run", withFake("claude", "slow", async () => {
  const agent = createAgentHost(cliDeps());
  const controller = new AbortController();
  const started = Date.now();
  const p = agent.runClaudeAgentTurn({ prompt: "hi", signal: controller.signal, onEvent: (e) => e.type === "delta" && controller.abort() });
  let name = "";
  await p.catch((e) => (name = e.name));
  assertEq(name, "AbortError");
  assert(Date.now() - started < 15000, "didn't wait for the fake to finish");
  await mcp.stop();
}));

await test("cursor: agent CLI with --workspace, plan mode for read, --approve-mcps, never --force", withFake("cursor", "args", async () => {
  registerCalls.length = 0;
  const agent = createAgentHost(cliDeps());
  const ws = path.join(tmp, "pack");
  const out = await agent.runCursorAgentTurn({ prompt: "plan this", mode: "read", workspace: ws });
  const a = JSON.parse(out.text).args;
  assertEq(a[a.indexOf("-p") + 1].includes("plan this"), true);
  assertEq(a[a.indexOf("--workspace") + 1], ws);
  assertEq(a[a.indexOf("--mode") + 1], "plan");
  assert(a.includes("--approve-mcps"));
  assert(!a.includes("--force") && !a.includes("-f") && !a.includes("--yolo"), "no force");
  assertEq(registerCalls.filter((c) => c.target === "cursor-file").length, 1);
  const edit = await agent.runCursorAgentTurn({ prompt: "do it", mode: "edit", workspace: ws });
  const e = JSON.parse(edit.text).args;
  assert(!e.includes("--mode") && !e.includes("--force"), `edit args: ${e.join(" ")}`);
  await mcp.stop();
}));

await test("cursor: streams tool + message events and returns the session", withFake("cursor", "ok", async () => {
  const agent = createAgentHost(cliDeps());
  const events = [];
  const out = await agent.runCursorAgentTurn({ prompt: "hello", onEvent: (e) => events.push(e) });
  assert(out.text.startsWith("Echo: ") && out.text.includes("hello"), out.text);
  assertEq(out.sessionId, "sess-cursor-1");
  assert(events.some((e) => e.type === "tool" && e.name === "editor_status"));
  await mcp.stop();
}));

await test("cursor: no agent CLI → opens Cursor on the workspace; neither → clear error", withFake("cursor", "ok", async () => {
  const opened = [];
  const agent = createAgentHost(cliDeps({}, {}, { findCursorAgent: () => "", findCursorApp: () => "C:\\Cursor.exe", openCursorApp: (w) => (opened.push(w), true) }));
  const ws = path.join(tmp, "pack2");
  const out = await agent.runCursorAgentTurn({ prompt: "hello", workspace: ws });
  assertEq(out.fallback, "cursor-app");
  assertEq(opened[0], ws);
  assertEq(out.prompt, "hello");
  const none = createAgentHost(cliDeps({}, {}, { findCursorAgent: () => "", openCursorApp: () => false }));
  let msg = "";
  await none.runCursorAgentTurn({ prompt: "x" }).catch((e) => (msg = e.message));
  assert(/Cursor isn't installed/.test(msg), msg);
  await mcp.stop();
}));

await test("codex: exec --json with prompt on stdin, read-only sandbox, registers codex-cli", withFake("codex", "args", async () => {
  registerCalls.length = 0;
  const agent = createAgentHost(cliDeps());
  const out = await agent.runCodexAgentTurn({ prompt: "look", mode: "edit" });
  const seen = JSON.parse(out.text);
  assertEq(seen.args[0], "exec");
  assert(seen.args.includes("--json"));
  assertEq(seen.args[seen.args.indexOf("--sandbox") + 1], "read-only");
  assertEq(seen.args.at(-1), "-");
  assert(seen.stdin.includes("look"));
  assertEq(registerCalls.filter((c) => c.target === "codex-cli").length, 1);
  assert(!seen.args.includes("resume"), "no session id: fresh run");
  const again = JSON.parse((await agent.runCodexAgentTurn({ prompt: "more", mode: "edit", sessionId: "019abc12-3456" })).text);
  const r = again.args.indexOf("resume");
  assert(r > 0 && again.args[r + 1] === "019abc12-3456" && again.args.at(-1) === "-", again.args.join(" "));
  assert(again.args.indexOf("--sandbox") < r, "global options come before resume");
  await mcp.stop();
}));

await test("codex: missing CLI and failed turns give readable errors; dispatcher picks the engine", withFake("codex", "error", async () => {
  const missing = createAgentHost(cliDeps({}, {}, { findCodex: () => "" }));
  let msg = "";
  await missing.runCodexAgentTurn({ prompt: "x" }).catch((e) => (msg = e.message));
  assert(/Codex isn't installed/.test(msg), msg);
  const agent = createAgentHost(cliDeps());
  await agent.runAgentTurn({ engine: "codex", prompt: "x" }).catch((e) => (msg = e.message));
  assert(/isn't signed in/.test(msg), msg);
  await mcp.stop();
}));

await test("registration failure stops the engine before it runs", withFake("claude", "ok", async () => {
  const agent = createAgentHost(cliDeps({}, {}, { registerAgent: async () => ({ ok: false, message: "Claude Code didn't add Kula." }), userDataDir: path.join(tmp, "fresh-state") }));
  let msg = "";
  await agent.runClaudeAgentTurn({ prompt: "x" }).catch((e) => (msg = e.message));
  assert(/didn't add Kula/.test(msg), msg);
  await mcp.stop();
}));

await mcp.stop();
fs.rmSync(tmp, { recursive: true, force: true });
await test("terminal agents: vault access is verified and the begin_task instructions are written into the workspace", withFake("claude", "ok", async () => {
  const ws = path.join(tmp, "instr-ws");
  fs.mkdirSync(ws, { recursive: true });
  const agent = createAgentHost(cliDeps());
  const access = await agent.checkVaultAccess();
  assertEq(access.ok, true);
  assertEq(access.hasBeginTask, true);
  const events = [];
  await agent.runClaudeAgentTurn({ prompt: "hi", mode: "read", workspace: ws, onEvent: (e) => events.push(e) });
  const md = fs.readFileSync(path.join(ws, "CLAUDE.md"), "utf8");
  assert(md.includes("begin_task"), "CLAUDE.md names begin_task");
  assert(fs.existsSync(path.join(ws, "AGENTS.md")), "AGENTS.md for Codex and Cursor");
  assert(events.some((e) => e.type === "status" && /vault/i.test(e.text)));
  const blocked = createAgentHost(cliDeps("claude", "ok", { checkVaultAccess: async () => ({ ok: false, error: "no folders" }) }));
  let msg = "";
  await blocked.runClaudeAgentTurn({ prompt: "x", workspace: ws }).catch((e) => (msg = e.message));
  assertEq(msg, "no folders");
}));

await test("warmOllama loads the model; releaseOllama unloads what is loaded", async () => {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.url === "/api/version") return res.end('{"version":"0"}');
      if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "qwen3:4b" }, { name: "llama3.2" }] }));
      if (req.url === "/api/ps") return res.end(JSON.stringify({ models: [{ name: "qwen3:4b" }] }));
      if (req.url === "/api/generate") calls.push(JSON.parse(raw));
      res.end("{}");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const agent = createAgentHost({ ollamaUrl: url, ensureOllama: async () => ({ running: true, installed: true, started: true }), findOllama: () => ({}) });
    const stages = [];
    const warm = await agent.warmOllama({ model: "llama3.2", emit: (p) => stages.push(p.stage) });
    assertEq(warm.ok, true);
    assertEq(warm.model, "llama3.2");
    assertEq(stages.join(","), "starting,loading");
    assertEq(calls[0].keep_alive, "10m");
    const freed = await agent.releaseOllama();
    assertEq(freed.released.join(), "qwen3:4b");
    assertEq(calls[1].keep_alive, 0);
    const missing = await createAgentHost({ ensureOllama: async () => ({ running: false, installed: false }), findOllama: () => null }).warmOllama();
    assertEq(missing.ok, false);
    assertEq(missing.stage, "missing");
  } finally {
    server.close();
  }
});

// ---------- speed, thinking, model choice, raw JSON tool calls ----------

await test("model choice: embedding models are never chat models or the automatic pick", () => {
  assertEq(isChatModel("qwen3-embedding:0.6b"), false);
  assertEq(isChatModel("nomic-embed-text:latest"), false);
  assertEq(isChatModel("qwen3:4b"), true);
  assertEq(pickChatModel(["qwen3-embedding:0.6b", "qwen3:4b"], ""), "qwen3:4b");
  assertEq(pickChatModel(["qwen3-embedding:0.6b", "llama3.1:8b"], "qwen3-embedding:0.6b"), "llama3.1:8b");
  assertEq(pickChatModel(["qwen3-embedding:0.6b"], ""), "");
});

await test("ollama: 'best available' skips the embedding model; asking for one by name is a clear error", async () => {
  const fake = await fakeOllama(() => ({ content: "hi" }), ["qwen3-embedding:0.6b", "qwen3:4b"]);
  try {
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "hello", tools: { list: async () => [], invoke: async () => ({}) }, system: "" });
    assertEq(out.model, "qwen3:4b");
    let msg = "";
    await agent.runOllamaAgentTurn({ prompt: "hello", model: "qwen3-embedding:0.6b", tools: { list: async () => [], invoke: async () => ({}) }, system: "" }).catch((e) => (msg = e.message));
    assert(/not a chat model/.test(msg), msg);
  } finally {
    fake.server.close();
  }
});

await test("ollama: thoughts stream as reasoning events; think and num_ctx go to Ollama; timings are reported", async () => {
  const fake = await fakeOllama(() => ({ thinking: "Calcium stabilises the membrane.", content: "Because of the membrane." }));
  try {
    const events = [];
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    const none = { list: async () => [], invoke: async () => ({}) };
    await agent.runOllamaAgentTurn({ prompt: "why", model: "qwen3:8b", think: true, numCtx: 6144, tools: none, system: "", onEvent: (e) => events.push(e) });
    assertEq(fake.seen[0].think, true);
    assertEq(fake.seen[0].options.num_ctx, 6144);
    assertEq(fake.seen[0].keep_alive, "10m");
    assert(events.some((e) => e.type === "reasoning" && /membrane/.test(e.text)), "reasoning streamed");
    const timing = events.find((e) => e.type === "timing");
    assertEq(timing.promptTokens, 321);
    assertEq(timing.loadMs, 2000);
    const usage = events.find((e) => e.type === "usage");
    assertEq(usage.inputTokens, 321);
    assertEq(usage.outputTokens, 40);
    await agent.runOllamaAgentTurn({ prompt: "why", model: "qwen3:8b", tools: none, system: "" });
    assertEq(fake.seen[1].think, false, "thinking is off unless asked");
    assertEq(fake.seen[1].options.num_ctx, 4096);
    await agent.runOllamaAgentTurn({ prompt: "why", model: "llama3.1", think: true, tools: none, system: "" });
    assertEq("think" in fake.seen[2], false, "a model without a thinking mode gets no think option");
  } finally {
    fake.server.close();
  }
});

await test("ollama: a tool call printed as text (even with the wrong key names) runs as a real call and is never shown as the answer", async () => {
  const printed = JSON.stringify({ function: "md_read", arguments: { path: "Adrenal.md" } });
  const fake = await fakeOllama((body, n) => (n === 1 ? { content: printed } : { content: "Done." }));
  try {
    const invoked = [];
    const tools = { list: async () => [{ name: "md_read", description: "Read", inputSchema: { type: "object", properties: { path: { type: "string" } } } }], invoke: async (name, args) => (invoked.push({ name, args }), { text: "# Adrenal" }) };
    const events = [];
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "read it", model: "qwen3:8b", tools, system: "", onEvent: (e) => events.push(e) });
    assertEq(invoked.length, 1);
    assertEq(invoked[0].args.path, "Adrenal.md");
    assertEq(out.text, "Done.");
    assert(!events.some((e) => e.type === "delta" && /function/.test(e.text)), "the JSON text never reaches the chat");
  } finally {
    fake.server.close();
  }
  assertEq(parseToolCallText('```json\n{"name":"md_read","parameters":{"path":"a.md"}}\n```', ["md_read"]).function.arguments.path, "a.md");
  assertEq(parseToolCallText('{"function":"nope","arguments":{}}', ["md_read"]), null);
  assertEq(parseToolCallText("Here is the answer", ["md_read"]), null);
  assertEq(parseToolCallText('{"answer": 42}', ["md_read"]), null);
});

await test("ollama: a made-up file path is refused with a hint instead of reaching the tool", async () => {
  const bad = process.platform === "win32" ? "C:\\Users\\nobody\\Documents\\EKG.pdf" : "/home/nobody/Documents/EKG.pdf";
  assert(/not_found/.test(invalidPathArg({ pdfPath: bad })));
  assertEq(invalidPathArg({ pdfPath: "Cardiology/EKG.pdf" }), "", "relative paths are the tool's business");
  const real = path.join(tmp, "real.pdf");
  fs.writeFileSync(real, "x");
  assertEq(invalidPathArg({ pdfPath: real }), "", "a real path passes");
  const fake = await fakeOllama((body, n) => (n === 1 ? { tool_calls: [{ function: { name: "link_to_pdf_page", arguments: { pdfPath: bad, title: "x" } } }] } : { content: "ok" }));
  try {
    const invoked = [];
    const tools = { list: async () => [{ name: "link_to_pdf_page", description: "", inputSchema: { type: "object", properties: {} } }], invoke: async (n) => (invoked.push(n), { text: "x" }) };
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    await agent.runOllamaAgentTurn({ prompt: "link it", model: "qwen3:8b", tools, system: "" });
    assertEq(invoked.length, 0);
    assert(/Never invent file paths/.test(fake.seen[1].messages.at(-1).content));
  } finally {
    fake.server.close();
  }
});

await test("ollama: Kula's 77 tools shrink to a small set; just-chat sends none", async () => {
  const conn = createAgentHost({ getHost: () => mcp, userDataDir: userData }).applyMode(mcp, "edit");
  const opened = await mcp.openInProcess(conn.id);
  try {
    const all = [];
    let cursor;
    do {
      const page = await opened.client.listTools(cursor ? { cursor } : undefined);
      all.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    assert(all.length > 50, `real tool count ${all.length}`);
    const list = all.map((t) => ({ name: t.name, description: t.description || "", inputSchema: t.inputSchema }));
    const read = slimToolList(list, "read");
    const edit = slimToolList(list, "edit");
    assert(read.length >= 10 && read.length <= 20, `read tools ${read.length}`);
    assert(edit.length > read.length && edit.length <= 30, `edit tools ${edit.length}`);
    const chars = JSON.stringify(edit).length;
    assert(chars < 14000, `edit tool JSON is ${chars} chars (all tools were ~58000)`);
    assert(read.some((t) => t.name === "begin_task") && read.some((t) => t.name === "md_read"));
    assert(!read.some((t) => t.name === "md_write"), "no writing tools in read mode");
    assertEq(slimToolList(list, "talk").length, 0);
  } finally {
    await opened.close();
  }
});

await test("ollama: inline <think> text goes to the thinking block, not the answer; qwen3 gets /no_think", async () => {
  const fake = await fakeOllama(() => ({ content: "<think>Calcium protects the heart.</think>Because of the membrane." }));
  try {
    const events = [];
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "why", model: "qwen3:8b", tools: { list: async () => [], invoke: async () => ({}) }, system: "", onEvent: (e) => events.push(e) });
    assertEq(out.text, "Because of the membrane.");
    assert(/protects the heart/.test(events.filter((e) => e.type === "reasoning").map((e) => e.text).join("")));
    assert(!/think/.test(events.filter((e) => e.type === "delta").map((e) => e.text).join("")));
    assert(fake.seen[0].messages.at(-1).content.endsWith("/no_think"));
    assertEq(fake.seen[0].options.num_predict, 1200);
  } finally {
    fake.server.close();
  }
});

await test("ollama: just chat sends no tools and no vault note", async () => {
  const fake = await fakeOllama(() => ({ content: "Calcium stabilises the cardiac membrane." }));
  try {
    const tools = { list: async () => [{ name: "md_read", description: "", inputSchema: { type: "object", properties: {} } }], invoke: async () => ({ text: "x" }) };
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    await agent.runOllamaAgentTurn({ prompt: "why calcium", model: "qwen3:8b", mode: "talk", tools });
    assertEq("tools" in fake.seen[0], false);
    assert(/just chat/i.test(fake.seen[0].messages[0].content));
  } finally {
    fake.server.close();
  }
});

await test("ollama: history is trimmed to the context window, newest kept", async () => {
  const fake = await fakeOllama(() => ({ content: "ok" }));
  try {
    const history = [];
    for (let i = 0; i < 12; i += 1) history.push({ role: "user", content: `question ${i} ${"x".repeat(1500)}` }, { role: "assistant", content: `answer ${i} ${"y".repeat(1500)}` });
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    await agent.runOllamaAgentTurn({ prompt: "next", model: "llama3.1", history, numCtx: 4096, tools: { list: async () => [], invoke: async () => ({}) } });
    const sent = fake.seen[0].messages;
    const chars = sent.reduce((n, m) => n + m.content.length, 0);
    assert(chars < 4096 * 3.3, `prompt is ${chars} chars`);
    assertEq(sent[1].role, "user", "history starts with a user message");
    assert(sent.some((m) => m.content.startsWith("answer 11")), "newest turn kept");
    assert(!sent.some((m) => m.content.startsWith("question 0 ")), "oldest turn dropped");
  } finally {
    fake.server.close();
  }
});

await test("claude: an expired sign-in carries the claude-auth code and a plain fix", async () => {
  const claudeHost = requireCjs("../electron/claudeCodeHost.cjs");
  const expired = "Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again, or use `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN for unattended jobs";
  assert(claudeHost.isAuthProblem(expired));
  assert(/expired/.test(claudeHost.friendlyError(expired)), claudeHost.friendlyError(expired));
  assert(!claudeHost.isAuthProblem("usage limit reached"));
  const agent = createAgentHost(cliDeps());
  process.env.FAKE_AGENT_SIGNED_IN = "0";
  let err = null;
  await agent.runClaudeAgentTurn({ prompt: "hi" }).catch((e) => (err = e));
  delete process.env.FAKE_AGENT_SIGNED_IN;
  assertEq(err?.code, "claude-auth");
});

await test("claude sign-in: opens a real terminal that runs logout then login, per platform", () => {
  const { planSignIn } = requireCjs("../electron/claudeSignIn.cjs");
  const win = planSignIn("win32", "C:\\Users\\r\\.local\\bin\\claude.exe")[0];
  assertEq(win.cmd, "cmd.exe");
  assert(win.args.join(" ").includes("auth logout") && win.args.join(" ").includes("auth login") && win.args.includes("/k"), win.args.join(" "));
  assert(/Terminal/.test(planSignIn("darwin", "/usr/local/bin/claude")[0].args.join(" ")));
  assertEq(planSignIn("linux", "/usr/bin/claude", (c) => c === "xterm")[0].cmd, "xterm");
  assertEq(planSignIn("linux", "/usr/bin/claude", () => false).length, 0);
});

// ---------- layered answers: find with code, let the model only write ----------

await test("layers: questions are sorted by rules into locate / explain / other", () => {
  const { classify, searchTerms } = requireCjs("../electron/answerLayers.cjs");
  const c = (q) => classify(q);
  assertEq(c("where is my most recent resume").intent, "locate");
  assertEq(c("where is my most recent resume").recent, true);
  assertEq(c("I'm looking for a note on adrenal crisis").intent, "locate");
  assertEq(c("find my latest pdf on EKG").kind, "pdfs");
  assertEq(c("open my cardiology note").open, true);
  assertEq(c("what is hyperkalemia").intent, "explain");
  assertEq(c("why do you give calcium blockers for sinus tachycardia but calcium for hyperkalemia").intent, "explain");
  assertEq(c("explain the RAAS system").intent, "explain");
  assertEq(c("rewrite my hyperkalemia note").intent, "other");
  assertEq(c("hello there").intent, "other");
  assertEq(searchTerms("my most recent resume").join(), "resume");
});

await test("layers: 'where is my most recent resume' is answered by code alone, newest first, with no model call", async () => {
  const dir = path.join(vault, "Layers1");
  fs.mkdirSync(dir, { recursive: true });
  const old = path.join(dir, "Resume 2024.md");
  const fresh = path.join(dir, "Resume 2026.md");
  fs.writeFileSync(old, "# Resume 2024\nOld.\n");
  fs.writeFileSync(fresh, "# Resume 2026\nNew.\n");
  fs.utimesSync(old, new Date("2024-03-01"), new Date("2024-03-01"));
  fs.utimesSync(fresh, new Date("2026-11-20"), new Date("2026-11-20"));
  const fake = await fakeOllama(() => ({ content: "SHOULD NOT BE CALLED" }), ["qwen3:4b"]);
  const conn = createAgentHost({ getHost: () => mcp, userDataDir: userData }).applyMode(mcp, "read");
  const opened = await mcp.openInProcess(conn.id);
  try {
    const events = [];
    const agent = createAgentHost({ ...noOllamaCheck, getHost: () => mcp, userDataDir: userData, ollamaUrl: fake.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "where is my most recent resume", layers: true, tools: createHostToolsFor(opened), onEvent: (e) => events.push(e) });
    assertEq(fake.seen.length, 0, "no model call for a file lookup");
    assert(/Resume 2026\.md/.test(out.text.split("\n\n")[0]), out.text);
    assert(out.text.indexOf("Resume 2026") < out.text.indexOf("Resume 2024") || !out.text.includes("Resume 2024"), "newest listed first");
    assert(/Nov 20, 2026|Nov 19, 2026/.test(out.text), out.text);
    assert(events.some((e) => e.type === "tool" && e.name === "md_find_files"), "the search shows as a step");
    assertEq(out.layered, "locate");
  } finally {
    await opened.close();
    fake.server.close();
  }
});

await test("layers: 'what is X' pulls the vault's own text, the model only writes from it and the sources are listed", async () => {
  const dir = path.join(vault, "Layers2");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "Hyperkalemia.md"), "# Hyperkalemia\nHigh potassium. Calcium gluconate stabilises the cardiac membrane first, then insulin and glucose shift potassium into cells.\n");
  const fake = await fakeOllama(() => ({ content: "Calcium protects the heart first [1]." }), ["qwen3:4b"]);
  const conn = createAgentHost({ getHost: () => mcp, userDataDir: userData }).applyMode(mcp, "read");
  const opened = await mcp.openInProcess(conn.id);
  try {
    const agent = createAgentHost({ ...noOllamaCheck, getHost: () => mcp, userDataDir: userData, ollamaUrl: fake.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "what is hyperkalemia", layers: true, tools: createHostToolsFor(opened) });
    assertEq(fake.seen.length, 1, "one model call, to write the answer");
    assertEq("tools" in fake.seen[0], false, "the model gets no tools");
    const user = fake.seen[0].messages.at(-1).content;
    assert(/Calcium gluconate stabilises/.test(user) && /\[1\] Hyperkalemia\.md/.test(user), user);
    assert(/Sources:\n\[1\] .*Hyperkalemia\.md/.test(out.text), out.text);
    assertEq(out.layered, "explain");
  } finally {
    await opened.close();
    fake.server.close();
  }
});

await test("layers: nothing in the vault is said plainly, then the model answers from its own knowledge, labelled", async () => {
  const fake = await fakeOllama(() => ({ content: "A zorblax is a made-up word." }), ["qwen3:4b"]);
  const conn = createAgentHost({ getHost: () => mcp, userDataDir: userData }).applyMode(mcp, "read");
  const opened = await mcp.openInProcess(conn.id);
  try {
    const events = [];
    const agent = createAgentHost({ ...noOllamaCheck, getHost: () => mcp, userDataDir: userData, ollamaUrl: fake.url });
    const out = await agent.runOllamaAgentTurn({ prompt: "what is a zorblax", layers: true, tools: createHostToolsFor(opened), onEvent: (e) => events.push(e) });
    assert(out.text.startsWith("Nothing in your vault on"), out.text);
    assert(/own knowledge, not your notes/.test(out.text) && /made-up word/.test(out.text), out.text);
    assert(/general knowledge/.test(fake.seen[0].messages[0].content));
    assert(!/Excerpts:/.test(fake.seen[0].messages.at(-1).content));
  } finally {
    await opened.close();
    fake.server.close();
  }
});

await test("layers: edit requests and unclear text still go to the normal tool loop", async () => {
  const fake = await fakeOllama(() => ({ content: "ok" }), ["qwen3:4b"]);
  try {
    const agent = createAgentHost({ ...noOllamaCheck, ollamaUrl: fake.url });
    await agent.runOllamaAgentTurn({ prompt: "rewrite my hyperkalemia note", layers: true, tools: { list: async () => [{ name: "md_read", description: "", inputSchema: { type: "object", properties: {} } }], invoke: async () => ({ text: "x" }) }, system: "" });
    assert(Array.isArray(fake.seen[0].tools) && fake.seen[0].tools.length === 1, "tools were offered");
  } finally {
    fake.server.close();
  }
});

finish();
