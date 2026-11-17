/**
 * MCP tools for the change journal and vault rules: journal_history, journal_undo, rules_list,
 * rules_propose, approvals_list. The tools are registered on a fake MCP server and their handlers
 * are called directly with a real connection store, a temp vault (.obsidian) and the real file layer.
 * Run: node tests/mcp-journal-rules-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const { createConnectionStore } = requireCjs("../electron/mcpConnections.cjs");
const { createMcpFiles } = requireCjs("../electron/mcpFiles.cjs");
const { registerTools } = requireCjs("../electron/mcpTools.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("mcp-journal-rules");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-journal-rules-"));
const vault = path.join(tmp, "Vault");
const adrenal = path.join(vault, "Medical School", "Adrenal.md");
const ORIGINAL = "# Adrenal\n\nThe original text.\n";
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
fs.mkdirSync(path.dirname(adrenal), { recursive: true });
fs.writeFileSync(adrenal, ORIGINAL);

// A fake MCP server that records each tool's handler so the tests can call it directly.
const handlers = new Map();
const server = {
  registerTool(name, _config, handler) {
    handlers.set(name, handler);
  },
};

const store = createConnectionStore({ file: path.join(tmp, "connections.json"), now: () => Date.now() });
const conn = store.create({ name: "Test client", permissions: { read: true, write: true, annotate: true, images: true }, folders: [] });
const notices = [];
const files = createMcpFiles({ getRoots: () => [vault], backupDir: path.join(tmp, "backups"), device: "TEST PC" });

registerTools(server, {
  connectionId: conn.id,
  store,
  files,
  renderer: async () => ({}),
  isPaused: () => false,
  notify: (event) => notices.push(event),
  clientName: () => "test",
});

/** Calls a registered tool; returns { isError, text, json }. */
async function call(name, args = {}) {
  const handler = handlers.get(name);
  assert(handler, `tool not registered: ${name}`);
  const res = await handler(args);
  const txt = res?.content?.[0]?.text ?? "";
  let json = null;
  try {
    json = JSON.parse(txt);
  } catch {
    json = null;
  }
  return { isError: Boolean(res?.isError), text: txt, json };
}

const expectOk = (r, msg) => assert(!r.isError && r.json, `${msg}: ${r.text}`);

// ---------- registration ----------

await test("all five tools are registered", () => {
  for (const name of ["journal_history", "journal_undo", "rules_list", "rules_propose", "approvals_list"]) {
    assert(handlers.has(name), `missing ${name}`);
  }
});

// ---------- rules ----------

await test("rules_list returns the starter pack (approved) with a rulesVersion", async () => {
  const r = await call("rules_list", {});
  expectOk(r, "rules_list");
  assert(/^[0-9a-f]{64}$/.test(r.json.rulesVersion), `rulesVersion: ${r.json.rulesVersion}`);
  assert(r.json.rules.length >= 6, `starter rules: ${r.json.rules.length}`);
  assert(r.json.rules.every((x) => x.status === "approved" && x.path.startsWith("rules-starter/")), "starter rules are approved");
  assert(r.json.rules.some((x) => typeof x.body === "string" && x.body.length > 0), "bodies included");
  assertEq(r.json.proposed, 0, "no proposed rules yet");
  const again = await call("rules_list", {});
  assertEq(again.json.rulesVersion, r.json.rulesVersion, "rulesVersion is stable");
});

await test("rules_list with a path filters to the rules that match that note", async () => {
  const r = await call("rules_list", { path: "Medical School/Adrenal.md" });
  expectOk(r, "rules_list path");
  assert(r.json.rules.every((x) => x.status === "approved"), "approved only");
  assert(r.json.rules.some((x) => x.id === "study-md-shape" || x.scope === "global"), "global rules apply");
});

let proposedInboxId = "";
await test("rules_propose writes Rules/<slug>.md as proposed and adds an inbox item", async () => {
  const r = await call("rules_propose", {
    slug: "test-rule",
    title: "Test rule",
    body: "Always cite the lecture.",
    applies_to: ["Medical School/"],
    reason: "testing the proposal path",
  });
  expectOk(r, "rules_propose");
  assertEq(r.json.slug, "test-rule");
  assertEq(r.json.path, "Rules/test-rule.md");
  assertEq(r.json.renamed, false);
  assert(r.json.inboxId, "inboxId returned");
  assert(/not apply until the user approves/.test(r.json.next), r.json.next);
  proposedInboxId = r.json.inboxId;
  const written = fs.readFileSync(path.join(vault, "Rules", "test-rule.md"), "utf8");
  assert(/^status: proposed$/m.test(written), "status proposed in frontmatter");
  assert(/source: ai-proposed/.test(written), "source ai-proposed");
  assert(written.includes("Always cite the lecture."), "body written");
});

await test("rules_propose renames a taken slug instead of overwriting", async () => {
  const r = await call("rules_propose", { slug: "test-rule", title: "Again", body: "Second.", reason: "dup" });
  expectOk(r, "rules_propose dup");
  assertEq(r.json.slug, "test-rule-v2");
  assertEq(r.json.renamed, true);
  assert(fs.readFileSync(path.join(vault, "Rules", "test-rule.md"), "utf8").includes("Always cite"), "original untouched");
});

await test("approvals_list shows the proposal (no payload) and pending is the default", async () => {
  const r = await call("approvals_list", {});
  expectOk(r, "approvals_list");
  assertEq(r.json.state, "pending");
  const item = r.json.items.find((x) => x.id === proposedInboxId);
  assert(item, "proposal listed as pending");
  assertEq(item.kind, "rule");
  assertEq(item.state, "pending");
  assert(!("payload" in item), "payload left out");
  const approved = await call("approvals_list", { state: "approved" });
  assert(!approved.json.items.some((x) => x.id === proposedInboxId), "not in approved");
});

await test("a proposed rule does not apply: rules_list counts it and leaves it out", async () => {
  const r = await call("rules_list", {});
  expectOk(r, "rules_list after propose");
  assertEq(r.json.proposed, 2, "both proposals counted");
  assert(!r.json.rules.some((x) => x.id === "test-rule" || x.id === "test-rule-v2"), "proposals not listed as applying");
});

// ---------- journal history and undo ----------

let batchId = "";
await test("md_write then journal_history shows the entry with its batch id", async () => {
  const w = await call("md_write", { path: "Medical School/Adrenal.md", content: "# Adrenal\n\nEdited by the AI.\n", dryRun: false });
  expectOk(w, "md_write");
  batchId = w.json.batchId;
  assert(batchId, "md_write returned a batchId");
  const h = await call("journal_history", { path: "Medical School/Adrenal.md" });
  expectOk(h, "journal_history");
  assertEq(h.json.path, "Medical School/Adrenal.md");
  const hit = h.json.entries.find((e) => e.batch_id === batchId);
  assert(hit, `entry for batch ${batchId}: ${JSON.stringify(h.json.entries)}`);
  assertEq(hit.path, "Medical School/Adrenal.md");
  assertEq(hit.device, "TEST_PC", "device name is folder-safe");
  assert(h.json.entries.every((e, i, all) => i === 0 || String(all[i - 1].ts) <= String(e.ts)), "oldest first");
  assert(h.json.entries.length <= 200, "capped");
});

await test("journal_undo restores the note's text", async () => {
  const u = await call("journal_undo", { batchId });
  expectOk(u, "journal_undo");
  assert(u.json.restored.some((p) => p.endsWith(path.join("Medical School", "Adrenal.md"))), `restored: ${u.text}`);
  assertEq(u.json.conflicts.length, 0, "no conflicts");
  assertEq(fs.readFileSync(adrenal, "utf8"), ORIGINAL, "text back to the original");
  assert(notices.some((n) => n.type === "note-changed" && /undid/.test(n.message)), "UI notified");
  const again = await call("journal_undo", { batchId });
  assert(again.isError, "a second undo is refused");
});

await test("journal_undo leaves a note alone when it changed since, until resolve: 'restore'", async () => {
  const w = await call("md_write", { path: "Medical School/Adrenal.md", content: "# Adrenal\n\nAI version.\n" });
  expectOk(w, "md_write 2");
  const id = w.json.batchId;
  fs.writeFileSync(adrenal, "# Adrenal\n\nThe user changed it after.\n");
  const blocked = await call("journal_undo", { batchId: id });
  expectOk(blocked, "journal_undo conflict");
  assert(blocked.json.conflicts.some((p) => p.endsWith("Adrenal.md")), `conflicts: ${blocked.text}`);
  assertEq(blocked.json.restored.length, 0, "nothing restored");
  assert(/Ask the user before calling again with resolve: 'restore'/.test(blocked.json.next), blocked.json.next);
  assert(!blocked.text.includes("AI version") && !blocked.text.includes("The user changed"), "no full note texts in the result");
  assertEq(fs.readFileSync(adrenal, "utf8"), "# Adrenal\n\nThe user changed it after.\n", "user's text kept");
  const forced = await call("journal_undo", { batchId: id, resolve: "restore" });
  expectOk(forced, "journal_undo restore");
  assertEq(forced.json.conflicts.length, 0, "forced restore has no conflicts");
  assertEq(fs.readFileSync(adrenal, "utf8"), ORIGINAL, "restored to before the AI write");
});

await test("journal_history rejects a path outside the reachable folders", async () => {
  const r = await call("journal_history", { path: path.join(tmp, "elsewhere", "Note.md") });
  assert(r.isError, "refused");
});

// ---------- done ----------

store.flush();
fs.rmSync(tmp, { recursive: true, force: true });
finish();
