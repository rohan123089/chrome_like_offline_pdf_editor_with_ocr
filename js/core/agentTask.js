/**
 * Kula Agent — begin_task stub and rules_version (Wave A2).
 * Electron-free so Node tests can import directly.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter, splitFrontmatter } from "../home/homeModel.js";

const TASK_ID_RE = /^kula_task_\d{8}_[a-z0-9]{6,16}$/;
const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/** Vault-relative template pack shipped with the app. */
export const STARTER_RULES_DIRNAME = "agent/rules-starter";

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function defaultStarterRulesDir(root = MODULE_ROOT) {
  return path.join(root, STARTER_RULES_DIRNAME);
}

function randomTaskSuffix(len = 10) {
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (const b of bytes) out += ID_ALPHABET[b % ID_ALPHABET.length];
  return out;
}

/** @param {() => number} [now] ms since epoch */
export function makeTaskId(now = () => Date.now()) {
  const d = new Date(now());
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `kula_task_${y}${m}${day}_${randomTaskSuffix()}`;
}

/**
 * @param {string} filePath absolute path (used for id fallback and hashing)
 * @param {string} text full file text
 * @param {string} [vaultRel] path relative to vault/rules root for stable ids in journal
 */
export function parseRuleMarkdown(filePath, text, vaultRel = "") {
  const rel = vaultRel || path.basename(filePath);
  const { fm, body } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  const stem = path.basename(filePath, path.extname(filePath));
  const id = String(meta.id || stem).trim() || stem;
  const status = String(meta.status || "").trim().toLowerCase();
  const kind = String(meta.kind || "rule").trim().toLowerCase();
  const scope = String(meta.scope || "global").trim();
  let appliesTo = meta.applies_to;
  if (typeof appliesTo === "string") appliesTo = appliesTo ? [appliesTo] : [];
  if (!Array.isArray(appliesTo)) appliesTo = [];
  return {
    id,
    path: rel.replace(/\\/g, "/"),
    status,
    kind,
    scope,
    applies_to: appliesTo.map((x) => String(x)),
    body: body.trim(),
    raw: text,
  };
}

/** @param {string} dir absolute directory with `*.md` rules */
export function loadRulesFromDir(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort((a, b) => a.localeCompare(b));
  const out = [];
  for (const name of files) {
    const abs = path.join(dir, name);
    const text = fs.readFileSync(abs, "utf8");
    const rel = path.join(path.basename(dir), name).replace(/\\/g, "/");
    out.push(parseRuleMarkdown(abs, text, rel));
  }
  return out;
}

export function filterApprovedRules(rules) {
  return (rules || []).filter((r) => r.status === "approved" && r.kind === "rule");
}

/**
 * Stub matcher: all approved rules with scope `global`, plus any whose applies_to
 * intersects context tags / folder (substring, case-insensitive).
 * @param {ReturnType<parseRuleMarkdown>[]} rules
 * @param {{ folder?: string, tags?: string[], openPath?: string }} [context]
 */
export function matchRulesForContext(rules, context = {}) {
  const approved = filterApprovedRules(rules);
  const folder = String(context.folder || context.openPath || "").toLowerCase();
  const tags = new Set((context.tags || []).map((t) => String(t).toLowerCase()));
  return approved.filter((r) => {
    if (r.scope === "global" || !r.applies_to.length) return true;
    return r.applies_to.some((needle) => {
      const n = String(needle).toLowerCase();
      if (folder && folder.includes(n)) return true;
      if (tags.has(n)) return true;
      return false;
    });
  });
}

/**
 * Hash of sorted rule paths + full file content (Task-Goal-Rules contract).
 * @param {ReturnType<parseRuleMarkdown>[]} activeRules matched approved rules
 */
export function computeRulesVersion(activeRules) {
  const list = [...(activeRules || [])].sort((a, b) => a.path.localeCompare(b.path));
  const payload = list.map((r) => `${r.id}\t${r.path}\n${r.raw}`).join("\n---\n");
  return crypto.createHash("sha256").update(payload).digest("hex");
}

/**
 * @param {{
 *   goal?: string | null,
 *   rulesDir?: string,
 *   context?: { folder?: string, tags?: string[], openPath?: string },
 *   now?: () => number,
 *   makeId?: () => string,
 * }} [opts]
 */
export function beginTask(opts = {}) {
  const rulesDir = opts.rulesDir || defaultStarterRulesDir();
  const allRules = loadRulesFromDir(rulesDir);
  const active = matchRulesForContext(allRules, opts.context);
  const rules_version = computeRulesVersion(active);
  const task_id = (opts.makeId || (() => makeTaskId(opts.now)))();
  const goal = opts.goal != null && String(opts.goal).trim() ? String(opts.goal).trim() : null;
  return {
    task_id,
    rules_version,
    goal,
    needs_goal: !goal,
    rule_ids: active.map((r) => r.id),
    rules: active,
  };
}

export { TASK_ID_RE };
