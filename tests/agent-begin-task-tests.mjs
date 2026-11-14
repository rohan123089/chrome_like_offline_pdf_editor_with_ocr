/**
 * Kula Agent Wave A2: starter rules + begin_task / rules_version stub.
 * Run: node tests/agent-begin-task-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import {
  TASK_ID_RE,
  STARTER_RULES_DIRNAME,
  beginTask,
  computeRulesVersion,
  defaultStarterRulesDir,
  filterApprovedRules,
  loadRulesFromDir,
  makeTaskId,
  matchRulesForContext,
  parseRuleMarkdown,
} from "../js/core/agentTask.js";

const { test, finish, assert, assertEq } = createNodeHarness("agent-begin-task");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const starterDir = defaultStarterRulesDir(ROOT);

await test("starter pack: approved rule templates on disk", () => {
  assert(fs.existsSync(starterDir), starterDir);
  const names = fs.readdirSync(starterDir).filter((f) => f.endsWith(".md")).sort();
  assert(names.length >= 6, `expected ≥6 templates, got ${names.length}`);
  assert(names.includes("collaborate-ask-user.md"), "collaborate rule present");
  const rules = loadRulesFromDir(starterDir);
  assertEq(filterApprovedRules(rules).length, names.length, "all approved");
  for (const r of rules) {
    assertEq(r.kind, "rule");
    assert(r.id, "id");
    assert(r.raw.includes("---"), "frontmatter");
  }
});

await test("parseRuleMarkdown reads scope, applies_to, and status", () => {
  const text = fs.readFileSync(path.join(starterDir, "study-md-shape.md"), "utf8");
  const r = parseRuleMarkdown("study-md-shape.md", text, "Rules/study-md-shape.md");
  assertEq(r.id, "study-md-shape");
  assertEq(r.status, "approved");
  assertEq(r.scope, "task");
  assert(r.applies_to.includes("Study.md"));
});

await test("rules_version is stable for the same rule set and changes when content changes", () => {
  const rules = loadRulesFromDir(starterDir);
  const active = matchRulesForContext(rules, {});
  const v1 = computeRulesVersion(active);
  const v2 = computeRulesVersion(active);
  assertEq(v1, v2, "stable hash");
  assertEq(v1.length, 64, "sha256 hex");
  const bumped = active.map((r) =>
    r.id === "no-delete-quarantine" ? { ...r, raw: r.raw + "\n" } : r,
  );
  assert(computeRulesVersion(bumped) !== v1, "content change changes hash");
});

await test("begin_task returns task_id, rules_version, and global rule ids", () => {
  const fixed = "kula_task_20261113_abcdefgh";
  const out = beginTask({
    rulesDir: starterDir,
    makeId: () => fixed,
    goal: "Tighten the Endocrine Study.md summary",
  });
  assertEq(out.task_id, fixed);
  assert(TASK_ID_RE.test(out.task_id));
  assertEq(out.needs_goal, false);
  assertEq(out.goal, "Tighten the Endocrine Study.md summary");
  assert(out.rules_version, "rules_version");
  assert(out.rule_ids.includes("no-delete-quarantine"));
  assert(!out.rule_ids.includes("study-md-shape"), "scoped rule omitted without context");
});

await test("makeTaskId shape; needs_goal when goal omitted", () => {
  const id = makeTaskId(() => Date.UTC(2026, 10, 13));
  assert(/^kula_task_20261113_[a-z0-9]+$/.test(id), id);
  const out = beginTask({ rulesDir: starterDir, makeId: () => id });
  assertEq(out.needs_goal, true);
  assertEq(out.goal, null);
});

await test("study-md rule matches Study context", () => {
  const rules = loadRulesFromDir(starterDir);
  const matched = matchRulesForContext(rules, { openPath: "Medical School/Endocrine/Lecture-Study.md" });
  assert(matched.some((r) => r.id === "study-md-shape"));
});

await test("install path constant matches shipped folder", () => {
  assert(fs.existsSync(path.join(ROOT, STARTER_RULES_DIRNAME)));
});

finish();
