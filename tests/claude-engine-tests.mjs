/**
 * "Claude (Claude Code)" AI engine: the main-process runner against a fake Claude Code CLI
 * (tests/fixtures/fake-claude.cjs), the page-side engine with a fake bridge, and how the engine
 * list picks Claude or falls back.
 * Run: node tests/claude-engine-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import { AI_ENGINES, resolveEngine, runAiAction, sendsTextOnline } from "../js/core/ai.js";
import { claudeAvailability, claudeDesktopConnected, claudeUnavailableText, makeClaudeEngine } from "../js/core/aiEngines/claude.js";

const requireCjs = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fixtures", "fake-claude.cjs");
const { runClaude, parseStreamLine, friendlyError, detectClaude } = requireCjs("../electron/claudeCodeHost.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("claude-engine");

async function withMode(mode, fn) {
  const before = process.env.FAKE_CLAUDE_MODE;
  process.env.FAKE_CLAUDE_MODE = mode;
  try {
    return await fn();
  } finally {
    if (before == null) delete process.env.FAKE_CLAUDE_MODE;
    else process.env.FAKE_CLAUDE_MODE = before;
  }
}

async function rejection(promise) {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  return null;
}

// ---------- stream parsing ----------

await test("parseStreamLine: text deltas, assistant messages, results and junk", () => {
  assertEq(parseStreamLine(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } } })).delta, "Hi");
  assertEq(parseStreamLine(JSON.stringify({ type: "stream_event", event: { type: "message_start" } })).delta, undefined);
  assertEq(parseStreamLine(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "A" }, { type: "tool_use" }, { type: "text", text: "B" }] } })).message, "AB");
  assertEq(parseStreamLine(JSON.stringify({ type: "result", subtype: "success", result: "done" })).final, "done");
  assertEq(parseStreamLine(JSON.stringify({ type: "result", subtype: "error_max_turns" })).error, "error_max_turns");
  assertEq(parseStreamLine(JSON.stringify({ type: "result", is_error: true, result: "boom" })).error, "boom");
  assertEq(JSON.stringify(parseStreamLine("not json")), "{}");
});

await test("friendlyError: sign-in and usage limits in plain words", () => {
  assert(/isn't signed in/.test(friendlyError("Invalid API key · Please run /login")), "sign-in");
  assert(/usage limit/.test(friendlyError("Claude AI usage limit reached|1760000000")), "limit");
  assertEq(friendlyError(""), "Claude Code stopped without an answer.");
});

// ---------- runner with the fake CLI ----------

await test("runClaude streams the reply and resolves with the whole text", () =>
  withMode("ok", async () => {
    const deltas = [];
    const text = await runClaude({ system: "Be brief.", user: "hello there", file: FAKE, onDelta: (d) => deltas.push(d) });
    assertEq(text, "Echo: hello there");
    assertEq(deltas.join(""), "Echo: hello there", "deltas add up to the reply");
    assertEq(deltas.length, 2, "assistant message not double-counted");
  }));

await test("runClaude: prompt on stdin, system prompt from a file, tools and MCP off, empty temp folder", () =>
  withMode("args", async () => {
    const out = JSON.parse(await runClaude({ system: "SYS ✓", user: "the page text", model: "haiku", file: FAKE }));
    for (const flag of ["-p", "--strict-mcp-config", "--no-session-persistence", "--include-partial-messages"]) assert(out.args.includes(flag), `has ${flag}`);
    const t = out.args.indexOf("--tools");
    assert(t >= 0 && out.args[t + 1] === "", "--tools with an empty list");
    assertEq(out.args[out.args.indexOf("--output-format") + 1], "stream-json");
    assertEq(out.args[out.args.indexOf("--model") + 1], "haiku");
    assertEq(out.system, "SYS ✓");
    assertEq(out.stdin, "the page text");
    assert(path.basename(out.cwd).startsWith("ope-claude-"), out.cwd);
    assert(!out.args.join(" ").includes("the page text"), "document text isn't on the command line");
    let gone = false;
    for (let i = 0; i < 40 && !gone; i += 1) {
      gone = !fs.existsSync(out.cwd);
      if (!gone) await new Promise((r) => setTimeout(r, 50));
    }
    assert(gone, "temp folder removed");
    const other = JSON.parse(await runClaude({ user: "x", model: "gpt-4o", file: FAKE }));
    assert(!other.args.includes("--model"), "unknown model names are ignored");
  }));

await test("runClaude: a reply with only a result line still reaches onDelta once", () =>
  withMode("nostream", async () => {
    const deltas = [];
    assertEq(await runClaude({ user: "q", file: FAKE, onDelta: (d) => deltas.push(d) }), "Echo: q");
    assertEq(deltas.join("|"), "Echo: q");
  }));

await test("runClaude: not signed in comes back as a readable error", () =>
  withMode("error", async () => {
    const err = await rejection(runClaude({ user: "q", file: FAKE }));
    assert(err && /isn't signed in/.test(err.message), err?.message);
  }));

await test("runClaude: Stop kills it quickly with an AbortError", () =>
  withMode("slow", async () => {
    const controller = new AbortController();
    const deltas = [];
    const started = Date.now();
    const p = runClaude({ user: "q", file: FAKE, signal: controller.signal, onDelta: (d) => {
      deltas.push(d);
      controller.abort();
    } });
    const err = await rejection(p);
    assertEq(err?.name, "AbortError");
    assert(Date.now() - started < 10000, "stopped well before the fake finishes");
    assertEq(deltas[0], "thinking");
  }));

await test("runClaude: gives up when nothing arrives for the idle time", () =>
  withMode("slow", async () => {
    const err = await rejection(runClaude({ user: "q", file: FAKE, idleMs: 1500 }));
    assert(err && /stopped responding/.test(err.message), err?.message);
  }));

await test("runClaude and detectClaude without Claude Code installed", async () => {
  const err = await rejection(runClaude({ user: "q", file: "" }));
  assert(/isn't installed/.test(err?.message || ""), err?.message);
  const before = process.env.OPE_CLAUDE_BIN;
  process.env.OPE_CLAUDE_BIN = FAKE;
  try {
    const d = await detectClaude();
    assert(d.found && d.version.includes("Fake"), JSON.stringify(d));
  } finally {
    if (before == null) delete process.env.OPE_CLAUDE_BIN;
    else process.env.OPE_CLAUDE_BIN = before;
  }
});

// ---------- page-side engine ----------

function fakeApi({ reply = "answer", ok = true, error = "", hang = false } = {}) {
  const api = { runs: [], cancels: [] };
  api.aiClaudeRun = (payload, onDelta) => {
    api.runs.push(payload);
    if (hang) {
      return new Promise((resolve) => {
        api.finish = () => resolve({ ok: false, aborted: true });
      });
    }
    if (ok) {
      onDelta(reply.slice(0, 3));
      onDelta(reply.slice(3));
    }
    return Promise.resolve(ok ? { ok: true, text: reply } : { ok: false, error });
  };
  api.aiClaudeCancel = (id) => {
    api.cancels.push(id);
    api.finish?.();
    return Promise.resolve(true);
  };
  return api;
}

await test("Claude engine: streams tokens, passes the model, adds a JSON-only line in JSON mode", async () => {
  const api = fakeApi({ reply: '{"a":1}' });
  const engine = makeClaudeEngine({ model: "sonnet", api });
  assertEq(engine.id, "claude");
  assertEq(engine.local, false);
  const tokens = [];
  const text = await engine.chat({ system: "You write JSON.", user: "doc", json: true, onToken: (d, full) => tokens.push(full) });
  assertEq(text, '{"a":1}');
  assertEq(tokens[tokens.length - 1], '{"a":1}');
  assertEq(api.runs[0].model, "sonnet");
  assert(/only the JSON object/.test(api.runs[0].system) && api.runs[0].system.startsWith("You write JSON."), api.runs[0].system);
  assertEq(api.runs[0].user, "doc");
  await engine.chat({ system: "Plain.", user: "doc" });
  assertEq(api.runs[1].system, "Plain.");
});

await test("Claude engine: Stop cancels the run; failures and the browser build give clear errors", async () => {
  const api = fakeApi({ hang: true });
  const engine = makeClaudeEngine({ api });
  const controller = new AbortController();
  const p = engine.chat({ user: "doc", signal: controller.signal });
  controller.abort();
  const err = await rejection(p);
  assertEq(err?.name, "AbortError");
  assertEq(api.cancels[0], api.runs[0].requestId, "cancel sent for this request");
  const failing = makeClaudeEngine({ api: fakeApi({ ok: false, error: "Claude usage limit reached: try later" }) });
  assert(/usage limit/.test((await rejection(failing.chat({ user: "x" })))?.message || ""), "error passed through");
  const web = makeClaudeEngine({ api: null });
  assert(/desktop app only/.test((await rejection(web.chat({ user: "x" })))?.message || ""), "browser build");
});

// ---------- engine list ----------

const noOllama = {
  detectOllama: async () => ({ reachable: false, models: [] }),
  ensureOllamaRunning: async () => ({ running: false }),
  isOnline: () => true,
  builtin: null,
};

await test("engine list: Claude is a choice, counts as sending text online, and is picked when installed", async () => {
  assert(AI_ENGINES.includes("claude") && AI_ENGINES.includes("online") && AI_ENGINES.includes("basic"), "other engines still there");
  assert(sendsTextOnline("claude") && sendsTextOnline("online") && !sendsTextOnline("ollama") && !sendsTextOnline("basic"), "sendsTextOnline");
  const made = [];
  const deps = { ...noOllama, claudeAvailability: async () => ({ available: true }), makeClaudeEngine: (o) => (made.push(o), { id: "claude", label: "Claude", model: o.model }) };
  const r = await resolveEngine("claude", { aiClaudeModel: "opus" }, deps);
  assertEq(r.engine.id, "claude");
  assertEq(made[0].model, "opus");
});

await test("engine list: without Claude Code (or offline) it falls back to built-in, then Quick, and says so", async () => {
  const missing = { ...noOllama, claudeAvailability: async () => ({ available: false, reason: "install" }), makeClaudeEngine: () => assert(false, "not made") };
  const quick = await resolveEngine("claude", {}, missing);
  assertEq(quick.engine, null);
  assert(/isn't installed.*Quick/.test(quick.note), quick.note);
  const builtin = { status: async () => ({ downloaded: true }), makeEngine: async () => ({ id: "builtin", label: "Built-in" }) };
  const fb = await resolveEngine("claude", {}, { ...missing, builtin });
  assertEq(fb.engine.id, "builtin");
  assert(/built-in model instead/.test(fb.note), fb.note);
  const offline = await resolveEngine("claude", {}, { ...noOllama, isOnline: () => false, claudeAvailability: async () => ({ available: true }) });
  assert(/offline/.test(offline.note), offline.note);
  const unplugged = await resolveEngine("claude", {}, { ...noOllama, claudeAvailability: async () => ({ available: false, reason: "connect" }), makeClaudeEngine: () => assert(false, "not made") });
  assert(/Claude Desktop isn't connected in AI Access.*Quick/.test(unplugged.note), unplugged.note);
});

const claudeConn = (patch = {}) => ({ id: "c1", name: "Claude Desktop", app: "claude-desktop", expired: false, lastUsedAt: 1_700_000_000_000, clientName: "claude-ai", ...patch });
const desktopApi = (settings) => ({
  aiClaudeRun: async () => ({ ok: true, text: "" }),
  mcpSettings: async () => {
    if (settings instanceof Error) throw settings;
    return settings;
  },
});
const installed = async () => ({ found: true, version: "2.1.0" });

await test("availability: shown only with Claude Desktop connected through AI Access, in the desktop app, with Claude Code installed", async () => {
  const on = { enabled: true, connections: [claudeConn()] };
  const ok = await claudeAvailability({ api: desktopApi(on), detect: installed });
  assertEq(ok.available, true);
  assertEq(ok.version, "2.1.0");
  assertEq((await claudeAvailability({ api: null, detect: installed })).reason, "desktop");
  assertEq((await claudeAvailability({ api: desktopApi(on), detect: async () => ({ found: false }) })).reason, "install");
  assertEq((await claudeAvailability({ api: desktopApi(new Error("AI Access hasn't started yet.")), detect: installed })).reason, "unknown");
  assertEq((await claudeAvailability({ api: desktopApi({ enabled: false, connections: [claudeConn()] }), detect: installed })).reason, "connect");
});

await test("availability: a Claude Desktop connection counts only once it has signed in and while it hasn't expired", () => {
  assert(claudeDesktopConnected({ enabled: true, connections: [claudeConn()] }), "live connection");
  assert(!claudeDesktopConnected({ enabled: true, connections: [] }), "no connections");
  assert(!claudeDesktopConnected({ enabled: true, connections: [claudeConn({ lastUsedAt: 0 })] }), "created but never connected");
  assert(!claudeDesktopConnected({ enabled: true, connections: [claudeConn({ expired: true })] }), "expired");
  assert(!claudeDesktopConnected({ enabled: false, connections: [claudeConn()] }), "AI Access off");
  assert(!claudeDesktopConnected({ enabled: true, connections: [claudeConn({ app: "cursor", name: "Cursor", clientName: "cursor-vscode" })] }), "another app");
  assert(!claudeDesktopConnected({ enabled: true, connections: [claudeConn({ app: "claude-code", name: "Claude Code", clientName: "claude-code" })] }), "Claude Code alone isn't Claude Desktop");
  assert(claudeDesktopConnected({ enabled: true, connections: [claudeConn({ app: "", name: "Claude Desktop 2", clientName: "" })] }), "older connection without an app id");
  assert(claudeDesktopConnected({ enabled: true, connections: [claudeConn({ app: "other", name: "My Claude", clientName: "claude-ai" })] }), "recognised by Claude Desktop's client name");
  assertEq(claudeUnavailableText("connect"), "Claude Desktop isn't connected in AI Access.");
});

await test("runAiAction with Claude: a summary comes from the Claude engine", async () => {
  const api = fakeApi({ reply: "- Cortisol rises in the morning.\n- It is a glucocorticoid." });
  const res = await runAiAction({
    action: "summarize",
    text: "Cortisol is a glucocorticoid hormone. It rises in the morning and falls at night.",
    engine: "claude",
    config: {},
    deps: { ...noOllama, claudeAvailability: async () => ({ available: true }), makeClaudeEngine: (o) => makeClaudeEngine({ ...o, api }) },
  });
  assertEq(res.mode, "claude");
  assert(/Cortisol/.test(res.text || res.summary || JSON.stringify(res)), JSON.stringify(res));
  assertEq(api.runs.length >= 1, true);
});

finish();
