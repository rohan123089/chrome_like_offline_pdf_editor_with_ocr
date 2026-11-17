/**
 * S3 stubs: approval tiers, vault Rules store, persisted approvals inbox.
 * Run: node tests/approval-rules-tests.mjs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const { createJournal, JOURNAL_DIR } = requireCjs("../electron/journal.cjs");
const tiers = requireCjs("../electron/approvalTiers.cjs");
const inbox = requireCjs("../electron/approvalInbox.cjs");
const rs = requireCjs("../electron/rulesStore.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("approval-rules");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "approval-rules-"));
const vault = path.join(tmp, "Vault");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
const write = (p, t) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, t);
};
const walk = (dir) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
    : [];
const journalLines = () =>
  walk(path.join(vault, JOURNAL_DIR))
    .filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
let clock = Date.UTC(2026, 10, 16, 9, 0, 0);
const now = () => (clock += 1000);
const journal = createJournal({ device: "approval-test", now });
const human = { kind: "human", client: "app-ui" };
const starterDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "rules-starter");

const rule = (id, extra = "", status = "approved") => `---
id: ${id}
status: ${status}
scope: ${extra ? "folder" : "global"}
${extra}---

# ${id}
Body of ${id}.
`;

await test("tiers: human is 0, apply", () => {
  const c = tiers.classifyWrite({ actor: human, op: "edit", path: "Notes/a.md" });
  assertEq(c.tier, 0);
  assertEq(c.behavior, "apply");
  assertEq(tiers.classifyWrite({ actor: { kind: "human" }, op: "rename", path: "a.md" }).tier, 0);
});

await test("tiers: AI create / own log append is 1", () => {
  assertEq(tiers.classifyWrite({ actor: "claude", op: "create", path: "Notes/new.md", created: true }).tier, 1);
  assertEq(tiers.classifyWrite({ actor: "claude", op: "append", path: "Logs/t1.md" }).tier, 1);
  assertEq(tiers.classifyWrite({ actor: "claude", op: "append", path: "ClaudeCursor Bridge/Inbox/x.md" }).tier, 1);
  assertEq(tiers.classifyWrite({ actor: "claude", op: "append", path: ".journal/inbox/x.json" }).behavior, "apply-undoable");
});

await test("tiers: AI edit existing note / PDF annotation is 2", () => {
  const c = tiers.classifyWrite({ actor: "claude", op: "edit", path: "Notes/a.md" });
  assertEq(c.tier, 2);
  assertEq(c.behavior, "approve-batch");
  assertEq(tiers.classifyWrite({ actor: { kind: "ai", client: "cursor" }, op: "pdf_highlight", path: "Books/x.pdf" }).tier, 2);
  assertEq(tiers.classifyWrite({ actor: "claude", op: "append", path: "Notes/a.md" }).tier, 2);
});

await test("tiers: rename/move/quarantine/rules/permissions are 3", () => {
  for (const op of ["rename", "move", "quarantine"]) assertEq(tiers.classifyWrite({ actor: "claude", op, path: "a.md" }).tier, 3, op);
  const r = tiers.classifyWrite({ actor: "claude", op: "create", path: "Rules/x.md", created: true });
  assertEq(r.tier, 3);
  assertEq(r.behavior, "approve-item");
  assertEq(tiers.classifyWrite({ actor: "claude", op: "edit", path: "a.md", isRule: true }).tier, 3);
  assertEq(tiers.classifyWrite({ actor: "claude", op: "edit", path: "a.md", isPermission: true }).tier, 3);
});

await test("tiers: batchTier is max, needsApproval", () => {
  const b = tiers.batchTier([
    { actor: "claude", op: "create", path: "n.md", created: true },
    { actor: "claude", op: "edit", path: "a.md" },
  ]);
  assertEq(b.tier, 2);
  assertEq(tiers.batchTier([{ actor: "claude", op: "move", path: "a.md" }, { actor: "claude", op: "edit", path: "b.md" }]).tier, 3);
  assertEq(tiers.batchTier([]).tier, 0);
  assertEq(tiers.needsApproval(1), false);
  assertEq(tiers.needsApproval(2), true);
  assertEq(tiers.needsApproval(3), true);
});

await test("rules: no Rules/ folder falls back to starter pack (approved, source starter)", () => {
  const rules = rs.loadRules(vault, { starterDir });
  assert(rules.length >= 5, `got ${rules.length}`);
  assert(rules.every((r) => r.status === "approved" && r.source === "starter"));
  assert(rules.some((r) => r.id === "no-delete-quarantine"));
  assertEq(rs.loadRules(vault).length, 0);
  assertEq(rs.matchRules(rules, { path: "x.md" }).length, 5); // 4 scope-global + "*"
  assertEq(rs.matchRules(rules, { path: "Study.md" }).length, 6);
});

await test("rules: load + match by folder / type / tag / glob; proposed never match", () => {
  write(path.join(vault, "Rules", "global.md"), rule("global-r"));
  write(path.join(vault, "Rules", "study.md"), rule("study-r", 'applies_to: ["Medical School/", type/study]\n'));
  write(path.join(vault, "Rules", "tagged.md"), rule("tag-r", "applies_to:\n  - '#exam'\n  - docs/**/*.md\n"));
  write(path.join(vault, "Rules", "prop.md"), rule("prop-r", "", "proposed"));
  write(path.join(vault, "Rules", "rej.md"), rule("rej-r", "", "rejected"));
  write(path.join(vault, "Rules", "crlf.md"), "---\r\nid: crlf-r\r\nscope: folder\r\nstatus: approved\r\napplies_to: [Daily/]\r\n---\r\nhello\r\n");
  const all = rs.loadRules(vault, { starterDir });
  const rules = all.filter((r) => r.source !== "starter");
  assertEq(rules.length, 6);
  assert(all.some((r) => r.source === "starter"), "starter pack still loads beside vault Rules/");
  const ids = (ctx) => rs.matchRules(rules, ctx).map((r) => r.id).sort();
  assertEq(ids({ path: "Other/n.md" }).join(","), "global-r");
  assertEq(ids({ path: "Medical School/a.md" }).join(","), "global-r,study-r");
  assertEq(ids({ path: "Other/n.md", noteType: "study" }).join(","), "global-r,study-r");
  assertEq(ids({ path: "Other/n.md", tags: ["exam"] }).join(","), "global-r,tag-r");
  assertEq(ids({ path: "Other/n.md", taskTags: ["#exam"] }).join(","), "global-r,tag-r");
  assertEq(ids({ path: "docs/a/b.md" }).join(","), "global-r,tag-r");
  assertEq(ids({ path: "Daily/2026.md" }).join(","), "crlf-r,global-r");
  assert(!ids({ path: "Medical School/a.md" }).includes("prop-r"));
});

await test("rulesVersion: stable under reorder, changes with content, matches begin_task payload", async () => {
  const rules = rs.loadRules(vault, { starterDir });
  const a = rs.rulesVersion(rules);
  assertEq(rs.rulesVersion([...rules].reverse()), a);
  assertEq(a.length, 64);
  const changed = rules.map((r, i) => (i === 0 ? { ...r, raw: r.raw + "\nmore" } : r));
  assert(rs.rulesVersion(changed) !== a);
  // compatible with js/core/agentTask.js for starter rules
  const { beginTask } = await import("../js/core/agentTask.js");
  const bt = beginTask({ rulesDir: starterDir });
  const starter = rs.loadRules(path.join(tmp, "nope"), { starterDir });
  assert(bt.rules.length >= 3, "begin_task loaded starter");
  const same = starter.filter((r) => bt.rule_ids.includes(r.id));
  assertEq(same.length, bt.rules.length);
  assertEq(rs.rulesVersion(same), bt.rules_version); // identical payload for the same rule set
});

await test("inbox: add/list/resolve one file per item, atomic, keeps file", () => {
  const v2 = path.join(tmp, "V2");
  assertEq(inbox.listItems(v2).length, 0);
  const a = inbox.addItem(v2, { kind: "batch", tier: 2, title: "t", paths: ["a.md"], batchId: "b1", actor: "claude", reason: "r", payload: { x: 1 } });
  const b = inbox.addItem(v2, { kind: "rule", tier: 3, title: "t2" });
  assert(fs.existsSync(path.join(v2, ".journal", "inbox", `${a.id}.json`)));
  assertEq(fs.readdirSync(path.join(v2, ".journal", "inbox")).filter((f) => f.endsWith(".tmp")).length, 0);
  assertEq(inbox.listItems(v2, { state: "pending" }).length, 2);
  const r = inbox.resolveItem(v2, a.id, { state: "rejected", by: human });
  assertEq(r.state, "rejected");
  assert(r.resolved_ts);
  assertEq(inbox.listItems(v2, { state: "pending" }).length, 1);
  assertEq(inbox.listItems(v2, { state: "rejected" })[0].id, a.id);
  assertEq(inbox.listItems(v2).length, 2);
  assertEq(inbox.resolveItem(v2, "missing", { state: "approved" }), null);
  assert(b.id !== a.id);
});

await test("proposeRule: writes proposed file, journals, adds tier-3 inbox item", async () => {
  const before = journalLines().length;
  const out = await rs.proposeRule(vault, { slug: "keep-headings", title: "Keep headings", scope: "folder", applies_to: ["Notes/"], body: "Do not rename headings.", actor: "claude", reason: "saw churn", journal, now });
  assertEq(out.slug, "keep-headings");
  const text = fs.readFileSync(path.join(vault, "Rules", "keep-headings.md"), "utf8");
  assert(/status: proposed/.test(text) && /source: ai-proposed/.test(text));
  const lines = journalLines();
  assertEq(lines.length, before + 1);
  const l = lines[lines.length - 1];
  assertEq(l.path, "Rules/keep-headings.md");
  assertEq(l.op, "create");
  assertEq(l.actor, "claude");
  const items = inbox.listItems(vault, { state: "pending", kind: "rule" });
  assertEq(items.length, 1);
  assertEq(items[0].tier, 3);
  assertEq(items[0].payload.slug, "keep-headings");
  assertEq(items[0].reason, "saw churn");
  const loaded = rs.loadRules(vault).find((r) => r.id === "keep-headings");
  assertEq(loaded.status, "proposed");
  assertEq(loaded.source, "ai-proposed");
  assert(!rs.matchRules(rs.loadRules(vault), { path: "Notes/a.md" }).some((r) => r.id === "keep-headings"));
});

await test("proposeRule: never overwrites an existing rule (-v2)", async () => {
  const orig = fs.readFileSync(path.join(vault, "Rules", "global.md"), "utf8");
  const out = await rs.proposeRule(vault, { slug: "global", title: "G", body: "new", actor: "claude", journal, now });
  assertEq(out.slug, "global-v2");
  assertEq(out.renamed, true);
  assertEq(fs.readFileSync(path.join(vault, "Rules", "global.md"), "utf8"), orig);
});

await test("setRuleStatus: AI cannot approve", async () => {
  for (const actor of ["claude", { kind: "ai", client: "cursor" }, null]) {
    const r = await rs.setRuleStatus(vault, "keep-headings", "approved", { actor, journal, now });
    assertEq(r.ok, false);
    assertEq(r.error, "forbidden");
  }
  assert(/status: proposed/.test(fs.readFileSync(path.join(vault, "Rules", "keep-headings.md"), "utf8")));
});

await test("setRuleStatus: human approve flips status, journals before/after, resolves inbox, then matches", async () => {
  const p = path.join(vault, "Rules", "keep-headings.md");
  const beforeText = fs.readFileSync(p, "utf8");
  const n = journalLines().length;
  const r = await rs.setRuleStatus(vault, "keep-headings", "approved", { actor: human, journal, now });
  assertEq(r.ok, true);
  const after = fs.readFileSync(p, "utf8");
  assert(/status: approved/.test(after) && !/status: proposed/.test(after));
  assert(/source: ai-proposed/.test(after), "other frontmatter preserved");
  assert(after.includes("Do not rename headings."));
  const lines = journalLines();
  assertEq(lines.length, n + 1);
  const l = lines[lines.length - 1];
  assertEq(l.op, "edit");
  assertEq(l.actor.kind, "human");
  assert(l.before_sha1 && l.after_sha1 && l.before_sha1 !== l.after_sha1);
  assertEq(inbox.listItems(vault, { state: "pending", kind: "rule", }).filter((i) => i.payload.slug === "keep-headings").length, 0);
  assertEq(inbox.listItems(vault, { state: "approved" }).length, 1);
  assert(beforeText !== after);
  assert(rs.matchRules(rs.loadRules(vault), { path: "Notes/a.md" }).some((x) => x.id === "keep-headings"));
});

await test("setRuleStatus: reject + missing rule", async () => {
  const r = await rs.setRuleStatus(vault, "global-v2", "rejected", { actor: human, journal, now });
  assertEq(r.ok, true);
  assertEq(rs.loadRules(vault).find((x) => x.id === "global-v2").status, "rejected");
  assertEq((await rs.setRuleStatus(vault, "nope", "approved", { actor: human, journal, now })).error, "not_found");
});

fs.rmSync(tmp, { recursive: true, force: true });
finish();
