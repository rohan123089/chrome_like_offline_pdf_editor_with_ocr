/**
 * Vault Rules store: <vault>/Rules/*.md with frontmatter. Pure Node, no Electron.
 * rulesVersion matches js/core/agentTask.js computeRulesVersion (sha256 over rules sorted by
 * path, payload `${id}\t${path}\n${raw}` joined by "\n---\n") when rule.path is the same:
 * vault rules use "Rules/<file>.md", starter rules use "<starterDirBasename>/<file>.md"
 * (e.g. "rules-starter/x.md", as agentTask's loadRulesFromDir does).
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { recordWrite } = require("./vaultWrite.cjs");
const { isHumanActor } = require("./approvalTiers.cjs");
const inbox = require("./approvalInbox.cjs");

const RULES_DIR = "Rules";
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,80}$/;

const unq = (s) => String(s).trim().replace(/^(["'])(.*)\1$/, "$2");

function splitFrontmatter(text) {
  const t = String(text).replace(/^﻿/, "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(t);
  return m ? { fm: m[1], body: t.slice(m[0].length) } : { fm: "", body: t };
}

/** Tolerant YAML-ish: scalars, [a, b] inline lists, "- x" block lists. */
function parseFrontmatter(fm) {
  const meta = {};
  let listKey = null;
  for (const line of String(fm).split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) {
      meta[listKey].push(unq(item[1]));
      continue;
    }
    const kv = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    const v = kv[2].trim();
    listKey = null;
    if (v === "") {
      meta[key] = [];
      listKey = key;
    } else if (v.startsWith("[") && v.endsWith("]")) {
      meta[key] = v.slice(1, -1).split(",").map(unq).filter(Boolean);
    } else meta[key] = unq(v);
  }
  return meta;
}

function parseRule(relPath, text, defaults) {
  const { fm, body } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  const stem = path.basename(relPath, ".md");
  let applies = meta.applies_to;
  if (typeof applies === "string") applies = applies ? [applies] : [];
  if (!Array.isArray(applies)) applies = [];
  const d = defaults || {};
  return {
    id: String(meta.id || meta.slug || stem).trim() || stem,
    slug: stem,
    path: relPath.replace(/\\/g, "/"),
    title: String(meta.title || (/^#\s+(.+)$/m.exec(body) || [])[1] || stem).trim(),
    kind: String(meta.kind || "rule").trim().toLowerCase(),
    scope: String(meta.scope || "global").trim(),
    applies_to: applies.map(String),
    status: String(d.status || meta.status || "proposed").toLowerCase(),
    source: String(d.source || meta.source || "human").toLowerCase(),
    updated: String(meta.updated || ""),
    body: body.trim(),
    raw: text,
  };
}

function readDir(dir, relBase, defaults) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort((a, b) => a.localeCompare(b))
    .map((f) => parseRule(`${relBase}/${f}`, fs.readFileSync(path.join(dir, f), "utf8"), defaults));
}

/**
 * Vault Rules/ if the folder exists, else the starter pack (approved, source "starter").
 * Vault rules are returned with every status; use matchRules for the approved subset.
 */
function loadRules(vaultRoot, { starterDir = "" } = {}) {
  // Starter pack always applies; a vault Rules/<slug>.md with the same slug replaces it (approved or not),
  // so the first AI proposal can't silently switch the starter rules off.
  const dir = vaultRoot ? path.join(vaultRoot, RULES_DIR) : "";
  const vault = dir && fs.existsSync(dir) ? readDir(dir, RULES_DIR, null) : [];
  const starter = starterDir && fs.existsSync(starterDir) ? readDir(starterDir, path.basename(starterDir), { status: "approved", source: "starter" }) : [];
  const taken = new Set(vault.map((r) => String(r.slug || r.id).toLowerCase()));
  return [...vault, ...starter.filter((r) => !taken.has(String(r.slug || r.id).toLowerCase()))];
}

function globToRe(g) {
  const re = g
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*")
    .replace(/\?/g, "[^/]");
  return new RegExp("^" + re + "$", "i");
}

function entryMatches(entry, ctx) {
  const e = String(entry).trim();
  if (!e) return false;
  const low = e.toLowerCase();
  const np = String(ctx.path || "").replace(/\\/g, "/").replace(/^\.?\//, "");
  const npl = np.toLowerCase();
  const noteType = String(ctx.noteType || "").toLowerCase();
  const tags = new Set([...(ctx.tags || []), ...(ctx.taskTags || [])].map((t) => String(t).replace(/^#/, "").toLowerCase()));
  if (e === "*" || e === "**") return true;
  if (/[*?]/.test(e)) return globToRe(e.replace(/\\/g, "/")).test(np);
  if (/^type[:/]/.test(low)) return noteType === low.replace(/^type[:/]/, "") || tags.has(low);
  if (/^(tag:|#)/.test(low)) return tags.has(low.replace(/^(tag:|#)/, ""));
  if (e.endsWith("/")) return npl.startsWith(low);
  if (npl === low || npl.startsWith(low + "/") || npl.split("/").pop() === low) return true;
  return noteType === low || tags.has(low);
}

/**
 * Approved rules that apply. scope "global" or empty applies_to = always (same as begin_task); "*" in applies_to
 * also = always (begin_task's substring matcher does not treat "*" specially, so
 * collaborate-ask-user matches here but not in begin_task).
 */
function matchRules(rules, ctx = {}) {
  return (rules || []).filter((r) => r.status === "approved" && (!r.kind || r.kind === "rule") && (r.scope === "global" || !r.applies_to.length || r.applies_to.some((e) => entryMatches(e, ctx))));
}

/** sha256, order-independent; same payload shape as agentTask.computeRulesVersion. */
function rulesVersion(rules) {
  const list = [...(rules || [])].sort((a, b) => a.path.localeCompare(b.path));
  const payload = list.map((r) => `${r.id}\t${r.path}\n${r.raw}`).join("\n---\n");
  return crypto.createHash("sha256").update(payload).digest("hex");
}

const yamlList = (a) => `[${a.map((x) => JSON.stringify(String(x))).join(", ")}]`;

/**
 * Write Rules/<slug>.md as proposed + journal + Tier-3 inbox item. Never overwrites an
 * existing file: a taken slug becomes <slug>-v2, -v3, ...
 */
async function proposeRule(vaultRoot, { slug, title = "", scope = "global", applies_to = [], body = "", actor = "ai", reason = "", journal = null, now } = {}) {
  const base = String(slug || title || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!SLUG_RE.test(base)) throw new Error("invalid rule slug");
  const dir = path.join(vaultRoot, RULES_DIR);
  fs.mkdirSync(dir, { recursive: true });
  let finalSlug = base;
  for (let n = 2; fs.existsSync(path.join(dir, `${finalSlug}.md`)); n++) finalSlug = `${base}-v${n}`;
  const abs = path.join(dir, `${finalSlug}.md`);
  const day = new Date(now ? now() : Date.now()).toISOString().slice(0, 10);
  const text = [
    "---",
    `id: ${finalSlug}`,
    `title: ${JSON.stringify(title || finalSlug)}`,
    `scope: ${scope}`,
    `applies_to: ${yamlList(applies_to || [])}`,
    "status: proposed",
    "source: ai-proposed",
    `updated: ${day}`,
    "---",
    "",
    String(body).trim(),
    "",
  ].join("\n");
  fs.writeFileSync(abs, text, { flag: "wx" });
  const rec = await recordWrite({ vaultRoot, absPath: abs, before: null, after: text, created: true, op: "create", actor, tool: "rules_propose", client: "rules", journal, now });
  const item = inbox.addItem(vaultRoot, {
    kind: "rule",
    tier: 3,
    title: `Rule proposed: ${title || finalSlug}`,
    paths: [`${RULES_DIR}/${finalSlug}.md`],
    batchId: rec ? rec.batchId : "",
    actor,
    reason,
    payload: { slug: finalSlug, requestedSlug: base },
  });
  return { slug: finalSlug, path: `${RULES_DIR}/${finalSlug}.md`, renamed: finalSlug !== base, inboxId: item.id, batchId: rec ? rec.batchId : "" };
}

/** Human only. Edits status in place, journals before/after, resolves the inbox item. */
async function setRuleStatus(vaultRoot, slug, status, { actor, journal = null, now } = {}) {
  if (!isHumanActor(actor)) return { ok: false, error: "forbidden", message: "only a human can approve or reject rules" };
  if (status !== "approved" && status !== "rejected") return { ok: false, error: "bad_status" };
  if (!SLUG_RE.test(String(slug || ""))) return { ok: false, error: "bad_slug" };
  const abs = path.join(vaultRoot, RULES_DIR, `${slug}.md`);
  if (!fs.existsSync(abs)) return { ok: false, error: "not_found" };
  const before = fs.readFileSync(abs, "utf8");
  const day = new Date(now ? now() : Date.now()).toISOString().slice(0, 10);
  const m = /^(---\r?\n)([\s\S]*?)(\r?\n---)/.exec(before);
  let after;
  if (!m) {
    after = `---\nid: ${slug}\nstatus: ${status}\nupdated: ${day}\n---\n\n${before}`;
  } else {
    let fm = m[2];
    const setKey = (k, v) => {
      const re = new RegExp(`^${k}\\s*:.*$`, "m");
      fm = re.test(fm) ? fm.replace(re, `${k}: ${v}`) : `${fm}\n${k}: ${v}`;
    };
    setKey("status", status);
    setKey("updated", day);
    after = before.slice(0, m.index) + m[1] + fm + m[3] + before.slice(m.index + m[0].length);
  }
  fs.writeFileSync(abs, after, "utf8");
  const rec = await recordWrite({ vaultRoot, absPath: abs, before, after, created: false, op: "edit", actor, tool: "rules_set_status", client: "rules", journal, now });
  const resolved = [];
  for (const it of inbox.listItems(vaultRoot, { state: "pending", kind: "rule" })) {
    if (it.payload && it.payload.slug === slug) {
      inbox.resolveItem(vaultRoot, it.id, { state: status, by: actor });
      resolved.push(it.id);
    }
  }
  return { ok: true, slug, status, batchId: rec ? rec.batchId : "", resolvedInbox: resolved };
}

module.exports = { loadRules, matchRules, rulesVersion, proposeRule, setRuleStatus, parseRule, parseFrontmatter, splitFrontmatter, RULES_DIR };
