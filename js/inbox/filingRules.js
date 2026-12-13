/**
 * Learned filing rules: where this kind of capture usually goes, written as plain notes in
 * `Rules/Filing/` (separate from the rules that govern AI edits). Pure helpers plus small ops-based
 * readers and writers; every write goes through the vault ops, so it is journaled.
 *
 * A rule note:
 *   type: filing-rule      status: proposed | approved | off
 *   trait: host:youtube.com | label:recipe      (what the capture looks like)
 *   action: dest | note | folder | keep         target: Reading list | Notes/x.md | Medical School | ""
 *   examples: 2            rejects: 0
 * A decision makes or updates a `proposed` rule. At two examples Kula asks "Remember this?"; only a yes
 * makes it `approved`. Only approved rules suggest anything. Nothing is written silently into `approved`.
 */
import { hostOf } from "../capture/linkPreview.js";
import { readFrontmatter, setFields } from "../capture/frontmatter.js";

export const FILING_DIR = "Rules/Filing";
export const ASK_AT = 2;
const LEARN_ACTIONS = new Set(["dest", "note", "folder", "keep"]);

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
export const filingRel = (trait, action, target) => `${FILING_DIR}/${slug(trait)}-to-${slug(action === "keep" ? "keep" : target)}.md`;

/** The traits of a capture, most specific first. Plain notes with no label have none worth learning. */
export function traitsOf(info) {
  const out = [];
  const host = info.url ? hostOf(info.url) : "";
  if (host) out.push(`host:${host.replace(/^www\./, "")}`);
  for (const l of info.labels || []) out.push(`label:${String(l).toLowerCase()}`);
  return out;
}

export function parseFilingRule(rel, text) {
  const { fm } = readFrontmatter(text);
  if (String(fm.type || "") !== "filing-rule") return null;
  return {
    rel,
    trait: String(fm.trait || ""),
    action: String(fm.action || ""),
    target: String(fm.target || ""),
    status: ["approved", "off", "proposed"].includes(String(fm.status)) ? String(fm.status) : "proposed",
    examples: Number(fm.examples) || 0,
    rejects: Number(fm.rejects) || 0,
  };
}

export function ruleNoteText(rule) {
  const q = (v) => JSON.stringify(String(v ?? ""));
  return [
    "---",
    "type: filing-rule",
    `status: ${rule.status}`,
    `trait: ${q(rule.trait)}`,
    `action: ${rule.action}`,
    `target: ${q(rule.target)}`,
    `examples: ${rule.examples}`,
    `rejects: ${rule.rejects}`,
    "---",
    "",
    `# ${describeRule(rule)}`,
    "",
    "Learned from your Inbox choices. Set `status: off` to stop it, or delete this note.",
    "",
  ].join("\n");
}

export function describeTrait(trait) {
  const [k, ...v] = trait.split(":");
  const val = v.join(":");
  return k === "host" ? `Links from ${val}` : k === "label" ? `Captures labelled #${val}` : trait;
}

export function describeRule(rule) {
  const to = rule.action === "keep" ? "Keep" : rule.target;
  return `${describeTrait(rule.trait)} go to ${to}`;
}

/** An approved rule that fits this capture and has not been rejected more than accepted. */
export function matchingRules(info, rules) {
  const traits = traitsOf(info);
  return rules
    .filter((r) => r.status === "approved" && traits.includes(r.trait) && r.rejects <= r.examples)
    .sort((a, b) => traits.indexOf(a.trait) - traits.indexOf(b.trait) || b.examples - a.examples);
}

/**
 * Turn matching rules into suggestions, above the built-in ones. `resolve` maps (action, target) to the thing
 * the screen can act on, or null when it is gone (a deleted note or folder): that rule suggests nothing.
 */
export function ruleSuggestions(info, rules, resolve) {
  const out = [];
  for (const r of matchingRules(info, rules)) {
    const value = r.action === "keep" ? "" : resolve(r.action, r.target);
    if (r.action !== "keep" && !value) continue;
    out.push({
      action: r.action,
      value,
      label: r.action === "keep" ? "Keep it" : r.action === "dest" ? r.target : r.action === "note" ? `Add to ${r.target.replace(/\.md$/i, "")}` : `File in ${r.target}`,
      reason: `Your rule: ${describeRule(r).toLowerCase()} (${r.examples} times).`,
      score: 0.95 - Math.min(0.1, r.rejects * 0.05),
      rule: r.rel,
    });
  }
  return out;
}

/**
 * Remember one decision. Makes or updates the proposed rule for the capture's best trait, and counts a reject
 * against any approved rule that matched but was not chosen. Never throws: learning must not break filing.
 * @returns {{ rule: object|null, ask: boolean }} ask is true when a proposed rule just reached ASK_AT
 */
export async function recordDecision(ops, rules, info, { action, target = "" }) {
  const result = { rule: null, ask: false };
  try {
    for (const r of matchingRules(info, rules)) {
      if (r.action === action && r.target === target) continue;
      const next = { ...r, rejects: r.rejects + 1 };
      await writeRule(ops, next, "filing rule: not chosen");
      Object.assign(r, next);
    }
    if (!LEARN_ACTIONS.has(action)) return result;
    const trait = traitsOf(info)[0];
    if (!trait) return result;
    const rel = filingRel(trait, action, target);
    let rule = rules.find((r) => r.rel === rel);
    if (rule) {
      rule.examples += 1;
    } else {
      rule = { rel, trait, action, target, status: "proposed", examples: 1, rejects: 0 };
      rules.push(rule);
    }
    await writeRule(ops, rule, "filing rule: learned from a choice");
    result.rule = rule;
    result.ask = rule.status === "proposed" && rule.examples >= ASK_AT;
  } catch {
    /* the capture is already filed; a rule that can't be saved is just not learned */
  }
  return result;
}

async function writeRule(ops, rule, reason) {
  if (await ops.exists(rule.rel)) {
    const before = await ops.readText(rule.rel);
    const next = setFields(before, { status: rule.status, examples: rule.examples, rejects: rule.rejects });
    if (next !== before) await ops.writeText(rule.rel, next, { reason });
  } else {
    await ops.createFile(rule.rel, ruleNoteText(rule), { reason });
  }
}

/** Yes on "Remember this?", or the on/off switch in the rules list. */
export async function setFilingStatus(ops, rule, status) {
  rule.status = status;
  await writeRule(ops, rule, `filing rule: ${status}`);
}

/** Delete = move to quarantine; nothing is destroyed. */
export async function removeFilingRule(ops, rule) {
  await ops.quarantine(rule.rel, { reason: "filing rule: removed" });
}
