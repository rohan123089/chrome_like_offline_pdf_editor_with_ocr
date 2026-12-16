/**
 * Times Kula's Ollama agent on this computer: node scripts/ollama-profile.cjs [model]
 * Env: PROFILE_FULL=1 adds the all-tools case; PROFILE_ONLY=<text> runs only matching cases.
 * Runs the same question with the small tool set vs all tools, thinking off vs on, at two context sizes,
 * and prints load / reading / writing times plus how much of the model sits on the graphics card.
 * Needs Ollama running. Uses an empty throwaway vault; changes nothing.
 */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAgentHost } = require("../electron/agentHost.cjs");
const { createMcpHost } = require("../electron/mcpServer.cjs");

const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-prof-"));
fs.writeFileSync(path.join(tmp, "Hyperkalemia.md"), "# Hyperkalemia\nCalcium gluconate stabilises the cardiac membrane. Peaked T waves, wide QRS.\n");
const mcp = createMcpHost({ userDataDir: tmp, exePath: "", version: "0", bridgeScript: path.join(root, "mcp", "stdio-bridge.cjs"), bridgeExe: process.execPath, renderer: async () => ({}) });
mcp.setHomeRoots([tmp]);
const url = "http://127.0.0.1:11434";

async function ps() {
  const j = await fetch(`${url}/api/ps`).then((r) => r.json()).catch(() => ({ models: [] }));
  const m = (j.models || [])[0];
  return m ? `${Math.round((100 * (m.size_vram || 0)) / (m.size || 1))}% on GPU, ctx ${m.context_length || "?"}, ${(m.size / 2 ** 30).toFixed(1)} GB` : "not loaded";
}

(async () => {
  const tags = await fetch(`${url}/api/tags`).then((r) => r.json());
  const model = process.argv[2] || (tags.models || []).map((m) => m.name).find((n) => /^qwen3:4b/.test(n)) || "";
  console.log("models:", (tags.models || []).map((m) => m.name).join(", "), "\nusing:", model);
  const agent = createAgentHost({ getHost: () => mcp, userDataDir: tmp });
  const cases = [
    { name: "just chat, no tools, think off", mode: "talk", numCtx: 4096 },
    { name: "small tool set, think off, ctx 4096", mode: "read", numCtx: 4096 },
    { name: "small tool set, think off, ctx 6144", mode: "read", numCtx: 6144 },
    { name: "small tool set, think ON, ctx 4096", mode: "read", numCtx: 4096, think: true },
    ...(process.env.PROFILE_FULL ? [{ name: "ALL 77 tools (old behaviour), think off, ctx 4096", mode: "read", numCtx: 4096, fullTools: true }] : []),
  ].filter((c) => !process.env.PROFILE_ONLY || c.name.includes(process.env.PROFILE_ONLY));
  for (const c of cases) {
    const ev = [];
    const t0 = Date.now();
    let out = "";
    try {
      const r = await agent.runOllamaAgentTurn({ prompt: "Why do we give calcium for hyperkalemia? Check my Hyperkalemia note.", model, mode: c.mode, numCtx: c.numCtx, think: c.think, fullTools: c.fullTools, onEvent: (e) => ev.push(e), maxSteps: 4 });
      out = r.text.replace(/\s+/g, " ").slice(0, 120);
    } catch (e) {
      out = `ERROR ${e.message}`;
    }
    const usage = ev.find((e) => e.type === "usage") || {};
    const tools = ev.filter((e) => e.type === "tool").map((e) => e.name).join(",");
    console.log(`\n## ${c.name}\nwall ${((Date.now() - t0) / 1000).toFixed(1)}s | prompt tokens ${usage.inputTokens} | out tokens ${usage.outputTokens} | load ${(usage.loadMs / 1000).toFixed(1)}s | reading ${(usage.promptMs / 1000).toFixed(1)}s | writing ${(usage.outMs / 1000).toFixed(1)}s | tools offered ${usage.toolCount}\ncalled: ${tools || "none"} | memory: ${await ps()}\nanswer: ${out}`);
  }
  process.exit(0);
})();
