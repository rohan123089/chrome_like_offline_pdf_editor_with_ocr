// Smoke test of the tool layer against an in-memory fake of KulaMirror's surface (no Cloudflare needed).
import { TOOLS, callTool } from "../src/tools.js";
import { handleMcp } from "../src/mcp.js";
import assert from "node:assert/strict";

const calls = [];
const fake = new Proxy({}, { get: (_, k) => async (...a) => { calls.push([k, a]); return k === "read" ? null : k === "status" ? { notes: 1, pdfs: 0, lastPush: Date.now() - 120000, pendingChanges: 0 } : []; } });

assert.ok(TOOLS.length >= 8 && TOOLS.every((t) => t.name.startsWith("kula_") && t.inputSchema));
const req = (b) => new Request("https://x/mcp", { method: "POST", body: JSON.stringify(b) });
let r = await (await handleMcp(req({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }), fake)).json();
assert.equal(r.result.serverInfo.name, "kula");
assert.match(r.result.instructions, /The time now is/, "initialize tells the agent the date");
const nowRes = JSON.parse((await callTool("kula_now", { timezone: "America/Chicago" }, fake)).content[0].text);
assert.equal(nowRes.timezone, "America/Chicago");
assert.ok(nowRes.iso && nowRes.local);
assert.equal(JSON.parse((await callTool("kula_now", { timezone: "Not/AZone" }, fake)).content[0].text).timezone, "UTC");
r = await (await handleMcp(req({ jsonrpc: "2.0", id: 2, method: "tools/list" }), fake)).json();
assert.equal(r.result.tools.length, TOOLS.length);
assert.equal((await handleMcp(req({ jsonrpc: "2.0", method: "notifications/initialized" }), fake)).status, 202);
const miss = await callTool("kula_read", { path: "nope.md" }, fake);
assert.equal(miss.isError, true);
const st = await callTool("kula_status", {}, fake);
assert.match(st.content[0].text, /2 min/);
assert.equal((await handleMcp(new Request("https://x/mcp"), fake)).status, 405);
console.log("tool layer ok");

// sign-in attempt limit
import { evaluate, record, MAX_FAILS, WINDOW_MS } from "../src/lockout.js";
let fails = [], t = 1_000_000;
for (let i = 0; i < MAX_FAILS - 1; i++) { fails = record(fails, t + i * 1000); assert.equal(evaluate(fails, t + i * 1000).locked, false, "not locked before the limit"); }
fails = record(fails, t + 10_000);
let ev = evaluate(fails, t + 11_000);
assert.equal(ev.locked, true); assert.ok(ev.retryInMs > WINDOW_MS - 3000 && ev.retryInMs <= WINDOW_MS);
assert.equal(evaluate(fails, t + 10_000 + WINDOW_MS + 1).locked, false, "unlocks after the window");
assert.equal(evaluate(record(fails, t + 20_000), t + 20_000).locked, true);
assert.equal(record(Array.from({ length: 50 }, (_, i) => t + i), t + 60).length <= 20, true, "stored list stays small");
// proposals can't aim at Kula's own settings or hidden folders
import { isProtectedPath } from "../src/tokenize.js";
assert.equal(isProtectedPath("agent/rules/x.md"), true); assert.equal(isProtectedPath("Med/a.md"), false);
console.log("sign-in limit + protected paths ok");
// folders kept off the online copy: records under them are refused, proposals under them are blocked
import { cleanHashes, splitRecords, proposalBlocked } from "../src/excluded.js";
const H1 = "0123456789abcdef", H2 = "fedcba9876543210";
assert.deepEqual(cleanHashes([H1, H1, "bad", 7, null, H2]), [H1, H2]);
assert.deepEqual(cleanHashes("nope"), []);
const sp = splitRecords([{ id: "a", dirs: [H1, "aaaaaaaaaaaaaaaa"] }, { id: "b", dirs: ["bbbbbbbbbbbbbbbb"] }, { id: "c" }], [H1]);
assert.deepEqual(sp.keep.map((r) => r.id), ["b", "c"]); assert.deepEqual(sp.refused.map((r) => r.id), ["a"]);
assert.equal(proposalBlocked(H1, [H1, H2]), true); assert.equal(proposalBlocked("aaaaaaaaaaaaaaaa", [H1]), false); assert.equal(proposalBlocked(H1, []), false);
console.log("excluded folders ok");

// freshness warnings, outline, path cleaning
import { staleWarning, statusExtras, outline, frontmatter, cleanPath, ageMinutes } from "../src/helpers.js";
const now = 10_000_000_000;
assert.equal(staleWarning(now - 5 * 60000, now), null, "fresh copy: no warning");
assert.match(staleWarning(now - 9000 * 60000, now), /6 days ago/);
assert.match(staleWarning(null, now), /never pushed/);
assert.equal(statusExtras({ lastPush: now - 60000, pendingChanges: 0 }, now).stale, false);
const se = statusExtras({ lastPush: now - 9000 * 60000, pendingChanges: 3, oldestPending: now - 3000 * 60000 }, now);
assert.equal(se.stale, true); assert.match(se.pendingNote, /3 proposed/); assert.equal(ageMinutes(null), null);
const note = "---\ntags: [a]\nstatus: active\n---\n# One\n```\n# not a heading\n```\n## Two ##\ntext\n";
assert.deepEqual(outline(note).map((h) => [h.level, h.heading, h.line]), [[1, "One", 5], [2, "Two", 9]]);
assert.equal(note.slice(outline(note)[1].offset, outline(note)[1].offset + 6), "## Two");
assert.equal(frontmatter(note).status, "active");
assert.equal(cleanPath("\\Topics\\Micro\\a.md"), "Topics/Micro/a.md"); assert.equal(cleanPath("./x.md"), "x.md");
// a stale mirror puts a warning line in front of read results, and only read results
const old = new Proxy({}, { get: (_, k) => async () => (k === "status" ? { notes: 1, pdfs: 0, lastPush: Date.now() - 9000 * 60000, pendingChanges: 0 } : k === "read" ? { path: "a.md", text: "hi" } : []) });
let rr = await callTool("kula_read", { path: "a.md" }, old);
assert.equal(rr.content.length, 2); assert.match(rr.content[0].text, /ago/);
rr = await callTool("kula_status", {}, old); assert.equal(rr.content.length, 1);
rr = await callTool("kula_read_many", { paths: ["a.md", "b.md"] }, old); assert.match(rr.content[1].text, /a\.md/);
rr = await callTool("kula_read_many", { paths: [] }, old); assert.equal(rr.isError, true);
console.log("freshness, outline and read_many ok");
